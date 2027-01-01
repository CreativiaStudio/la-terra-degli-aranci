import crypto from "crypto";
import { after } from "next/server";
import {
  getGoogleCalendarEventsLocal,
  saveGoogleCalendarEventsLocal,
  getStore,
  saveStore,
  extendQuickCalendarOptionLocal,
  updateQuoteScheduleLocal,
  updateAppointmentLocal,
  type GoogleCalendarAuth,
  type GoogleCalendarEvent,
  type Appointment,
} from "./localDb";
import { isDemoEntity } from "./demoRolePlay";
import {
  buildOptionGCalPairPayloads,
  getGCalOptionsTargetCalendarId,
  isGCalOptionsWriteEnabled,
  isPromotedRealEventFromOptionSlot,
  isSafeToDeleteAsOptionOnGCal,
  type ManagedGCalEntityType,
} from "./optionGuard";
import {
  getGCalAuthCloud,
  saveGCalAuthCloud,
  getGCalSyncStateCloud,
  saveGCalSyncStateCloud,
  mutateGCalSyncStateCloud,
  mutateGCalSyncStateCloudWithReport,
  patchGCalStateMirrorLocalAndR2,
  type GCalCloudSyncState,
  type GCalSyncAnomaly,
  type GCalSyncLink,
  type ManualEventOverride,
} from "./gcalCloudStore";
import {
  acquireGCalSyncLock,
  applyGCalDeltaWritesToSupabase,
  bumpCalendarRevisionInSupabase,
  consumeGCalSyncDirty,
  fetchTargetedGCalDeltaContextFromSupabase,
  isSupabasePrimaryEnabled,
  markGCalSyncDirty,
  readGCalSyncCursorMetaFromSupabase,
  readManualEventOverridesFromSupabase,
  releaseGCalSyncLock,
  resolveManualOverrideForEvent,
  saveGCalSyncCursorMetaToSupabase,
} from "./supabaseDb";
import { invalidateDataCache } from "./dataHelper";
import { invalidateGCalProjectionCache } from "./gcalProjection";
import { crystallizeAppointmentsSnapshot } from "./statsRetention";
import { logActivity, logError } from "./blackbox";

let lastGCalSuccessLogAt = 0;
const GCAL_SUCCESS_LOG_THROTTLE_MS = 5 * 60_000;
import {
  DEFAULT_UNKNOWN_CLIENT_NAME,
  extractNameFromEmail,
  isQuestionMarkUnpaidEvent,
  isUnknownOrDirtyClientName,
  normalizePhoneKey,
  parseSmartGCalEvent,
  splitCleanClientName,
} from "./gcalSmartParser";
import {
  detectClientTipoFromGCal,
  mergeCoContactIdentity,
  mergeUniqueEmails,
  mergeUniquePhones,
} from "./clientIdentityMerge";

export type LocationKey = "tutte" | "laterradegliaranci" | "villa_pagodina" | "sala_bianca" | "sala_tufo";
export type CalendarRole = "tda" | "villa_pagodina" | "other";

export interface SelectedCalendarInfo {
  id: string;
  summary: string;
  role?: CalendarRole;
  primary?: boolean;
}

export interface ParsedGCalEventInput {
  summary: string;
  description?: string;
  start: string;
  end?: string;
  gcal_id?: string;
  location?: string;
  /** Email già estratta a monte (es. da un campo strutturato dell'integrazione). */
  email?: string;
  calendarId?: string;
  calendarName?: string;
  calendarRole?: CalendarRole;
  attendees?: Array<{ email?: string; displayName?: string }>;
  updated?: string;
  etag?: string;
  extendedProperties?: {
    private?: Record<string, string>;
  };
}

/** Endpoint OAuth di Google per il refresh dell'access token. */
const GOOGLE_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const GOOGLE_CALENDAR_API_BASE = "https://www.googleapis.com/calendar/v3";

/** Campi restituiti dall'API Google Calendar usati dalla sincronizzazione bidirezionale. */
export interface GoogleCalendarApiEvent {
  id?: string;
  status?: string;
  summary?: string;
  description?: string;
  location?: string;
  updated?: string;
  etag?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
  attendees?: Array<{ email?: string; displayName?: string }>;
  extendedProperties?: {
    private?: Record<string, string>;
  };
  calendarId?: string;
  calendarName?: string;
  calendarRole?: CalendarRole;
}

const SEED_GCAL_EVENTS: GoogleCalendarEvent[] = [
  {
    id: "gcal-seed-01",
    gcal_id: "gcal_tda_20261024",
    summary: "? Esposito Ciro - 333 1248901",
    description: "Conferma senza acconto per matrimonio pranzo. Richiesta disponibilità data.",
    location: "laterradegliaranci",
    start: "2026-10-24T12:30:00",
    end: "2026-10-24T18:00:00",
    is_verbal_confirmation: true,
    event_kind: "evento",
    tipo_evento: "wedding",
    client_nome: "Esposito Ciro",
    client_telefono: "333 1248901",
    has_incomplete_data: true,
    imported_at: "2026-10-10T09:00:00Z",
  },
  {
    id: "gcal-seed-02",
    gcal_id: "gcal_vp_20261107",
    summary: "VP - Anniversario Nozze De Luca",
    description: "Confermato a Villa Pagodina. 70 ospiti circa.",
    location: "villa_pagodina",
    start: "2026-11-07T13:00:00",
    end: "2026-11-07T19:00:00",
    is_verbal_confirmation: false,
    event_kind: "evento",
    tipo_evento: "villa_pagodina",
    client_nome: "De Luca",
    has_incomplete_data: true,
    imported_at: "2026-10-10T09:00:00Z",
  },
  {
    id: "gcal-seed-03",
    gcal_id: "gcal_tufo_20261114",
    summary: "? Matrimonio Sorrentino (Sala Tufo)",
    description: "Conferma senza acconto presa da Roberto. In attesa di visita con genitori.",
    location: "sala_tufo",
    start: "2026-11-14T19:30:00",
    end: "2026-11-15T01:30:00",
    is_verbal_confirmation: true,
    event_kind: "evento",
    tipo_evento: "wedding",
    client_nome: "Sorrentino",
    has_incomplete_data: true,
    imported_at: "2026-10-10T09:00:00Z",
  },
  {
    id: "gcal-seed-04",
    gcal_id: "gcal_vp_20261121",
    summary: "VP - Comunione Russo 338 9988771",
    description: "Comunione Villa Pagodina. Caparra versata su CC.",
    location: "villa_pagodina",
    start: "2026-11-21T12:30:00",
    end: "2026-11-21T18:00:00",
    is_verbal_confirmation: false,
    event_kind: "evento",
    tipo_evento: "villa_pagodina",
    client_nome: "Russo",
    client_telefono: "338 9988771",
    has_incomplete_data: true,
    imported_at: "2026-10-10T09:00:00Z",
  },
  {
    id: "gcal-seed-05",
    gcal_id: "gcal_bianca_20261205",
    summary: "? Festa 18 Anni Ferrara (Sala Bianca)",
    description: "Conferma senza acconto sabato sera in Sala Bianca. In attesa di acconto.",
    location: "sala_bianca",
    start: "2026-12-05T20:00:00",
    end: "2026-12-06T02:00:00",
    is_verbal_confirmation: true,
    event_kind: "evento",
    tipo_evento: "privato",
    client_nome: "Ferrara",
    has_incomplete_data: true,
    imported_at: "2026-10-10T09:00:00Z",
  },
  {
    id: "gcal-seed-06",
    gcal_id: "gcal_vp_20270522",
    summary: "VP - Matrimonio Coppola (Villa Pagodina)",
    description: "Matrimonio 2027 a Villa Pagodina. Data bloccata.",
    location: "villa_pagodina",
    start: "2027-05-22T12:00:00",
    end: "2027-05-22T19:00:00",
    is_verbal_confirmation: false,
    event_kind: "evento",
    tipo_evento: "villa_pagodina",
    client_nome: "Coppola",
    has_incomplete_data: true,
    imported_at: "2026-10-10T09:00:00Z",
  },
];

/**
 * Normalizza un numero di telefono (italiano o internazionale) per il confronto (Dual-Key Matching):
 * - rimuove tutti i caratteri non numerici;
 * - rimuove `0039`, `00` internazionale e `39` se >= 11 cifre.
 */
export function normalizePhoneNumber(raw?: string): string {
  return normalizePhoneKey(raw);
}

function hashPayload(input: {
  summary: string;
  start: string;
  end: string;
  description?: string;
}): string {
  return crypto
    .createHash("sha256")
    .update(JSON.stringify([input.summary, input.start, input.end, input.description || ""]))
    .digest("hex")
    .slice(0, 16);
}

/**
 * Normalizza e classifica un evento da Google Calendar con il motore intelligente `gcalSmartParser`:
 * - Distingue appuntamenti/visite/definizioni, opzioni `?`/scadenze, eventi/matrimoni confermati, amici e note interne
 * - Estrae nome pulito cliente/coppia (mai date/causali/telefoni nel nome) con fallback `"Cliente da definire"`
 * - Estrae telefoni (italiani + internazionali + multipli), email, sottotipo evento e codice contratto
 */
export function parseGCalEvent(input: ParsedGCalEventInput): GoogleCalendarEvent {
  const summary = (input.summary || "").trim();
  const desc = (input.description || "").trim();
  const smart = parseSmartGCalEvent({
    summary,
    description: desc,
    start: input.start,
    end: input.end,
    location: input.location,
    email: input.email,
    calendarName: input.calendarName,
    calendarRole: input.calendarRole,
    attendees: input.attendees,
  });

  const priv = input.extendedProperties?.private;
  const tdaEntityType =
    priv?.tdaEntityType === "option" || priv?.tdaEntityType === "contract" || priv?.tdaEntityType === "appointment"
      ? priv.tdaEntityType
      : undefined;

  return {
    id: input.gcal_id ? `gcal-${input.gcal_id}` : `gcal-${crypto.randomUUID()}`,
    gcal_id: input.gcal_id,
    summary,
    description: desc,
    location: smart.location,
    calendar_id: input.calendarId,
    calendar_name: input.calendarName,
    event_kind: smart.event_kind,
    tipo_evento: smart.tipo_evento,
    sotto_tipo_evento: smart.sotto_tipo_evento,
    start: input.start,
    end: input.end || input.start,
    is_verbal_confirmation: smart.is_verbal_confirmation,
    is_unpaid_confirmation: smart.is_unpaid_confirmation,
    is_option_deadline: smart.is_option_deadline,
    client_nome: smart.client_display_name || undefined,
    client_cognome: smart.client_cognome || undefined,
    client_partner: smart.client_partner || undefined,
    client_telefono: smart.client_telefono,
    all_phones: smart.all_phones,
    client_email: smart.client_email,
    all_emails: smart.all_emails,
    contract_code: smart.contract_code,
    ospiti_previsti: smart.ospiti_previsti,
    data_evento_presunta: smart.data_evento_presunta,
    modalita_appuntamento: smart.modalita_appuntamento,
    acconto_nota: smart.acconto_nota,
    rito_nota: smart.rito_nota,
    note_pulite: smart.note_pulite,
    is_returning_client: smart.is_returning_client,
    is_open_day_lead: smart.is_open_day_lead,
    name_quality: smart.name_quality,
    // Prima dell'associazione/riconciliazione a una scheda cliente CRM, i dati anagrafici restano da completare
    has_incomplete_data: true,
    imported_at: new Date().toISOString(),
    updated_at: input.updated,
    etag: input.etag,
    tda_entity_type: tdaEntityType,
    tda_entity_id: priv?.tdaEntityId,
    is_amici: smart.is_amici,
  };
}

/**
 * Restituisce gli eventi Google Calendar garantendo il seed iniziale
 * in modo che la vista ibrida sia sempre consultabile.
 */
export function getOrSeedGCalEvents(): GoogleCalendarEvent[] {
  let events = getGoogleCalendarEventsLocal();
  if (!events || events.length === 0) {
    events = [...SEED_GCAL_EVENTS];
    saveGoogleCalendarEventsLocal(events);
  }
  return events;
}

/**
 * Associa manualmente un evento Google Calendar a un cliente del CRM (o ne crea uno nuovo)
 * e sincronizza la modifica anche nello stato cloud cifrato.
 */
export function associateGCalEventToClient(
  eventId: string,
  clientData: {
    nome: string;
    cognome: string;
    email: string;
    telefono: string;
    note?: string;
  }
): { success: boolean; event?: GoogleCalendarEvent; clientId?: string; client?: any } {
  const store = getStore();
  const events = getGoogleCalendarEventsLocal();
  const cleanEventId = String(eventId || "").replace(/^gcal-(?:ev-)?/i, "");
  const event = events.find(
    (e) =>
      e.id === eventId ||
      e.gcal_id === eventId ||
      e.gcal_id === cleanEventId ||
      e.id === `gcal-${cleanEventId}`
  );
  if (!event) return { success: false };

  if (!Array.isArray(store.clients)) store.clients = [];
  const normEmail = String(clientData.email || "").trim().toLowerCase();
  const normPhone = normalizePhoneNumber(clientData.telefono);
  const inputNome = String(clientData.nome || "").trim();
  const inputCognome = String(clientData.cognome || "").trim();

  let client = store.clients.find(
    (c) =>
      (normEmail && String(c.email || "").trim().toLowerCase() === normEmail) ||
      (normPhone && normalizePhoneNumber(c.telefono) === normPhone) ||
      (event.client_id && String(c.id) === String(event.client_id))
  );

  if (!client) {
    client = {
      id: crypto.randomUUID(),
      nome: inputNome || DEFAULT_UNKNOWN_CLIENT_NAME,
      cognome: inputCognome,
      email: normEmail || String(clientData.email || "").trim(),
      telefono: String(clientData.telefono || "").trim(),
      lead_source: `gcal_${event.location || "tda"}`,
      note: `Importato da Google Calendar (${event.summary}). ${clientData.note || ""}`.trim(),
      tags: ["Import GCal", event.location === "villa_pagodina" ? "Villa Pagodina" : "TDA"],
      crm_verified: Boolean(inputNome && !isUnknownOrDirtyClientName(inputNome)),
      needs_review: !(inputNome && !isUnknownOrDirtyClientName(inputNome)),
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    store.clients.push(client);
  } else {
    if (inputNome && !isUnknownOrDirtyClientName(inputNome)) {
      client.nome = inputNome;
      client.cognome = inputCognome;
      client.crm_verified = true;
      client.needs_review = false;
      client.name_quality = inputCognome ? 85 : 65;
    }
    if (normEmail && !client.email) client.email = normEmail;
    else if (normEmail && normEmail !== String(client.email || "").trim().toLowerCase()) {
      client.email_secondarie = Array.from(
        new Set([...(Array.isArray(client.email_secondarie) ? client.email_secondarie : []), client.email, normEmail].filter(Boolean))
      );
      if (!client.email) client.email = normEmail;
    }
    const cleanPhone = String(clientData.telefono || "").trim();
    if (cleanPhone && !client.telefono) {
      client.telefono = cleanPhone;
    } else if (normPhone && normalizePhoneNumber(client.telefono) && normalizePhoneNumber(client.telefono) !== normPhone) {
      client.telefoni_secondari = Array.from(
        new Set([...(Array.isArray(client.telefoni_secondari) ? client.telefoni_secondari : []), cleanPhone].filter(Boolean))
      );
    }
    if (clientData.note && !String(client.note || "").includes(clientData.note.trim())) {
      client.note = [client.note, clientData.note.trim()].filter(Boolean).join(" · ");
    }
    client.updated_at = new Date().toISOString();
  }
  saveStore(store);

  const fullName = [client.nome, client.cognome].filter(Boolean).join(" ").trim() || inputNome;
  event.client_id = client.id;
  event.client_nome = fullName;
  event.client_cognome = client.cognome || undefined;
  event.client_email = client.email || event.client_email;
  event.client_telefono = client.telefono || event.client_telefono;
  event.has_incomplete_data = false;

  saveGoogleCalendarEventsLocal(events);

  return { success: true, event, clientId: client.id, client };
}

/** Ottiene un access token valido usando la cache o effettuando refresh OAuth2. */
export async function getValidGCalAccessToken(
  auth: GoogleCalendarAuth
): Promise<{ accessToken: string; expiresAt: number; updated: boolean } | null> {
  const now = Date.now();
  if (auth.access_token && auth.expires_at && auth.expires_at - 60_000 > now) {
    return { accessToken: auth.access_token, expiresAt: auth.expires_at, updated: false };
  }

  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret || !auth.refresh_token) return null;

  try {
    const tokenResponse = await fetch(GOOGLE_TOKEN_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: auth.refresh_token,
      }).toString(),
      cache: "no-store",
    });

    if (!tokenResponse.ok) return null;
    const tokenData = (await tokenResponse.json()) as {
      access_token?: string;
      expires_in?: number;
    };
    if (!tokenData.access_token) return null;
    const expiresAt = now + Number(tokenData.expires_in || 3600) * 1000;
    return { accessToken: tokenData.access_token, expiresAt, updated: true };
  } catch {
    return null;
  }
}

/** Scopre i calendari rilevanti dell'account (TDA principale + eventuale Villa Pagodina secondario). */
export async function discoverUserCalendars(
  accessToken: string
): Promise<SelectedCalendarInfo[]> {
  try {
    const res = await fetch(`${GOOGLE_CALENDAR_API_BASE}/users/me/calendarList`, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/json",
      },
      cache: "no-store",
    });

    if (!res.ok) {
      return [{ id: "primary", summary: "La Terra degli Aranci (Principale)", role: "tda", primary: true }];
    }

    const data = (await res.json()) as {
      items?: Array<{ id?: string; summary?: string; primary?: boolean; accessRole?: string }>;
    };

    const items = Array.isArray(data.items) ? data.items : [];
    const selected: SelectedCalendarInfo[] = [];

    for (const cal of items) {
      if (!cal.id) continue;
      const summary = String(cal.summary || cal.id).trim();
      const lower = summary.toLowerCase();
      const isPrimary = Boolean(cal.primary);
      const isPagodina = lower.includes("pagodina");
      const isTda = isPrimary || lower.includes("aranci") || lower.includes("terra degli aranci");

      if (isPrimary || isPagodina || isTda) {
        selected.push({
          id: cal.id,
          summary,
          role: isPagodina ? "villa_pagodina" : "tda",
          primary: isPrimary,
        });
      }
    }

    if (selected.length === 0) {
      return [{ id: "primary", summary: "La Terra degli Aranci (Principale)", role: "tda", primary: true }];
    }
    return selected;
  } catch {
    return [{ id: "primary", summary: "La Terra degli Aranci (Principale)", role: "tda", primary: true }];
  }
}

export interface InboundReconciliationResult {
  nextState: GCalCloudSyncState;
  mergedClients: any[];
  nativeEventsCount: number;
  linkedUpdates: Array<{
    entityType: ManagedGCalEntityType;
    entityId: string;
    newStart?: string;
    newSummary?: string;
    questionRemoved?: boolean;
  }>;
  newAnomalies: GCalSyncAnomaly[];
}

function addDaysIso(baseDate: Date, days: number): string {
  const d = new Date(baseDate.getTime() + days * 24 * 60 * 60 * 1000);
  return d.toISOString();
}

function updateClientTagsForEvent(existingTags: unknown, parsed: GoogleCalendarEvent): string[] {
  const tags = new Set<string>(Array.isArray(existingTags) ? existingTags.map(String) : []);
  tags.add("Import GCal");
  if (parsed.location) tags.add(parsed.location);
  if (parsed.is_returning_client) tags.add("VIP Club TDA");
  if (parsed.is_open_day_lead) tags.add("Open Day");

  if (parsed.event_kind === "amici") {
    tags.add("Amici");
  } else if (isQuestionMarkUnpaidEvent(parsed)) {
    tags.delete("Opzione GCal");
    tags.add("Evento Confermato GCal");
    tags.add("Senza acconto (?)");
  } else if (parsed.event_kind === "opzione") {
    if (!tags.has("Evento Confermato GCal")) tags.add("Opzione GCal");
  } else if (parsed.event_kind === "appuntamento") {
    tags.add("Appuntamento GCal");
  } else {
    // Promozione automatica: se il cliente era in "Opzione GCal" o "Senza acconto (?)" e l'evento è confermato, aggiorna i tag.
    tags.delete("Opzione GCal");
    tags.delete("Senza acconto (?)");
    tags.add("Evento Confermato GCal");
  }

  return Array.from(tags);
}

/**
 * Funzione pura di riconciliazione bidirezionale:
 * - Previene loop duplicati per eventi generati dal gestionale (`tdaSource === 'ecosistema-tda'`)
 * - Rileva modifiche fatte direttamente su Google Calendar (cambio data, rimozione `?`)
 * - Esegue Dual-Key Matching (link precedente, telefono, email) sui contatti CRM
 * - Rileva cancellazioni su Google Calendar di entità future del gestionale (anomalie Task #18)
 */
function createClientMatcherPool(initialClients: any[], initialEvents?: GoogleCalendarEvent[]) {
  const clientPool: any[] = [];
  const seenClientIds = new Set<string>();
  const clientById = new Map<string, any>();
  const clientByPhone = new Map<string, any>();
  const clientByEmail = new Map<string, any>();
  const clientByFullName = new Map<string, any>();

  const buildFullNameMatchKey = (nome?: string, cognome?: string, partner?: string): string => {
    const full = [nome, cognome].filter(Boolean).join(" ").trim();
    if (!full || isUnknownOrDirtyClientName(full)) return "";
    if (partner) return "";
    const tokens = full
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z\s']/g, " ")
      .split(/\s+/)
      .filter((t) => t.length >= 2);
    if (tokens.length < 2) return "";
    const compoundPrefixes = new Set(["di", "de", "del", "della", "delle", "da", "la", "lo", "san"]);
    if (tokens.length === 2 && compoundPrefixes.has(tokens[0])) return "";
    return [...tokens].sort().join("|");
  };

  const getClientEffectiveNameQuality = (c: any): number => {
    const full = [c?.nome, c?.cognome].filter(Boolean).join(" ").trim();
    if (!full || isUnknownOrDirtyClientName(full)) return 0;
    if (typeof c?.name_quality === "number") return c.name_quality;
    if (c?.partner || c?.sposera_nome) return 90;
    const toks = full.split(/\s+/).filter(Boolean);
    return toks.length >= 2 ? 80 : 50;
  };

  const formatClientFullDisplay = (c: any): string => {
    const base = [c?.nome, c?.cognome].filter(Boolean).join(" ").trim();
    const partner = String(c?.partner || c?.sposera_nome || "").trim();
    if (base && partner) return `${base} & ${partner}`;
    return base || DEFAULT_UNKNOWN_CLIENT_NAME;
  };

  const indexClient = (c: any) => {
    if (!c?.id) return;
    clientById.set(String(c.id), c);
    const phones = new Set<string>();
    const pMain = normalizePhoneNumber(c.telefono);
    if (pMain) phones.add(pMain);
    if (Array.isArray(c.telefoni_secondari)) {
      for (const p of c.telefoni_secondari) {
        const pn = normalizePhoneNumber(p);
        if (pn) phones.add(pn);
      }
    }
    for (const p of phones) {
      const prevOwner = clientByPhone.get(p);
      if (!prevOwner || (c.crm_verified && !prevOwner.crm_verified)) {
        clientByPhone.set(p, c);
      }
    }

    const emails = new Set<string>();
    const eMain = String(c.email || "").trim().toLowerCase();
    if (eMain) emails.add(eMain);
    if (Array.isArray(c.email_secondarie)) {
      for (const e of c.email_secondarie) {
        const en = String(e || "").trim().toLowerCase();
        if (en) emails.add(en);
      }
    }
    for (const e of emails) {
      const prevOwner = clientByEmail.get(e);
      if (!prevOwner || (c.crm_verified && !prevOwner.crm_verified)) {
        clientByEmail.set(e, c);
      }
    }

    const fnKey = buildFullNameMatchKey(c.nome, c.cognome, c.partner || c.sposera_nome);
    if (fnKey && !clientByFullName.has(fnKey)) {
      clientByFullName.set(fnKey, c);
    }
  };

  for (const c of initialClients) {
    if (!c || !c.id || seenClientIds.has(String(c.id))) continue;
    const emailLower = String(c.email || "").trim().toLowerCase();
    if (
      emailLower.endsWith("@tda.it") ||
      emailLower === "matteo.esposito.test@gmail.com" ||
      /^test\s*&/i.test(String(c.nome || ""))
    ) {
      continue;
    }
    const fullExisting = [c.nome, c.cognome].filter(Boolean).join(" ").trim();
    const cloned = { ...c, tags: Array.isArray(c.tags) ? [...c.tags] : [] };
    if (!cloned.crm_verified && isUnknownOrDirtyClientName(fullExisting)) {
      const fromMail = extractNameFromEmail(cloned.email);
      if (fromMail) {
        cloned.nome = fromMail.nome;
        cloned.cognome = fromMail.cognome;
        cloned.name_quality = fromMail.quality;
      } else {
        cloned.nome = DEFAULT_UNKNOWN_CLIENT_NAME;
        cloned.cognome = "";
        cloned.name_quality = 0;
        cloned.needs_review = true;
      }
    }
    seenClientIds.add(String(c.id));
    clientPool.push(cloned);
    indexClient(cloned);
  }

  const previousClientByGcalId = new Map<string, string>();
  for (const prev of initialEvents || []) {
    if (prev?.gcal_id && prev?.client_id) {
      previousClientByGcalId.set(prev.gcal_id, prev.client_id);
    }
  }

  const matchOrCreateClient = (
    parsed: GoogleCalendarEvent,
    manualOv: ManualEventOverride | undefined,
    nowIso: string
  ): any => {
    const eventPhones = Array.from(
      new Set(
        [normalizePhoneNumber(parsed.client_telefono), ...(parsed.all_phones || []).map((p) => normalizePhoneNumber(p))].filter(
          Boolean
        )
      )
    );
    const eventEmails = Array.from(
      new Set(
        [
          String(parsed.client_email || "").trim().toLowerCase(),
          ...(parsed.all_emails || []).map((e) => String(e || "").trim().toLowerCase()),
        ].filter(Boolean)
      )
    );

    const splitParsed = splitCleanClientName(parsed.client_nome);
    const parsedQuality = Number(parsed.name_quality || 0);
    const parsedFullNameKey =
      parsedQuality >= 80
        ? buildFullNameMatchKey(splitParsed.nome, splitParsed.cognome, splitParsed.partner)
        : "";

    let client: any | undefined;
    if (manualOv?.clientId && clientById.has(String(manualOv.clientId))) {
      client = clientById.get(String(manualOv.clientId));
    }
    if (!client) {
      for (const p of eventPhones) {
        if (clientByPhone.has(p)) {
          client = clientByPhone.get(p);
          break;
        }
      }
    }
    if (!client) {
      for (const e of eventEmails) {
        if (clientByEmail.has(e)) {
          client = clientByEmail.get(e);
          break;
        }
      }
    }
    if (!client && parsed.gcal_id) {
      const prevClientId = previousClientByGcalId.get(parsed.gcal_id);
      if (prevClientId) {
        const prevCandidate = clientById.get(prevClientId);
        if (prevCandidate && !isUnknownOrDirtyClientName(`${prevCandidate.nome || ""} ${prevCandidate.cognome || ""}`)) {
          client = prevCandidate;
        }
      }
    }
    if (!client && parsedFullNameKey) {
      const nameCandidate = clientByFullName.get(parsedFullNameKey);
      if (nameCandidate) {
        const candPhone = normalizePhoneNumber(nameCandidate.telefono);
        const phoneConflict = Boolean(candPhone && eventPhones.length > 0 && !eventPhones.includes(candPhone));
        if (!phoneConflict) {
          client = nameCandidate;
        }
      }
    }

    if (!client) {
      const isAnonIsolated = parsedQuality === 0 && eventPhones.length === 0 && eventEmails.length === 0;
      const initPhones = mergeUniquePhones(parsed.client_telefono, [], parsed.all_phones);
      const initEmails = mergeUniqueEmails(parsed.client_email, [], parsed.all_emails);
      client = {
        id: isAnonIsolated
          ? `gcal-client-anon-${parsed.gcal_id || crypto.randomUUID().slice(0, 8)}`
          : crypto.randomUUID(),
        nome: splitParsed.nome || DEFAULT_UNKNOWN_CLIENT_NAME,
        cognome: splitParsed.cognome || "",
        ...(splitParsed.partner ? { partner: splitParsed.partner, sposera_nome: splitParsed.partner } : {}),
        tipo_cliente: detectClientTipoFromGCal(parsed.summary, parsed.description),
        email: initEmails.email || String(parsed.client_email || "").trim(),
        telefono: initPhones.telefono || String(parsed.client_telefono || "").trim(),
        ...(initPhones.telefoni_secondari.length > 0 ? { telefoni_secondari: initPhones.telefoni_secondari } : {}),
        ...(initEmails.email_secondarie.length > 0 ? { email_secondarie: initEmails.email_secondarie } : {}),
        name_quality: parsedQuality,
        ...(parsedQuality === 0 ? { needs_review: true } : {}),
        provenienza: `Google Calendar (${parsed.calendar_name || "Segreteria"})`,
        lead_source: `gcal_${parsed.location || "laterradegliaranci"}`,
        note: `Importato da Google Calendar (${parsed.summary}).`,
        tags: updateClientTagsForEvent([], parsed),
        created_at: nowIso,
      };
      clientPool.push(client);
      indexClient(client);
    } else {
      const mergedPhones = mergeUniquePhones(
        client.telefono,
        client.telefoni_secondari,
        [parsed.client_telefono, ...(parsed.all_phones || [])]
      );
      if (mergedPhones.telefono) client.telefono = mergedPhones.telefono;
      if (mergedPhones.telefoni_secondari.length > 0) {
        client.telefoni_secondari = mergedPhones.telefoni_secondari;
      }

      const mergedEmails = mergeUniqueEmails(
        client.email,
        client.email_secondarie,
        [parsed.client_email, ...(parsed.all_emails || [])]
      );
      if (mergedEmails.email) client.email = mergedEmails.email;
      if (mergedEmails.email_secondarie.length > 0) {
        client.email_secondarie = mergedEmails.email_secondarie;
      }

      if (!client.crm_verified && detectClientTipoFromGCal(parsed.summary, parsed.description) === "azienda") {
        client.tipo_cliente = "azienda";
      }

      const mergedIdentity = mergeCoContactIdentity(client, {
        nome: splitParsed.nome,
        cognome: splitParsed.cognome,
        partner: splitParsed.partner,
        nameQuality: parsedQuality,
      });
      if (mergedIdentity.changed) {
        client.nome = mergedIdentity.nome;
        client.cognome = mergedIdentity.cognome;
        if (mergedIdentity.partner) {
          client.partner = mergedIdentity.partner;
          client.sposera_nome = mergedIdentity.partner;
        }
        client.name_quality = mergedIdentity.nameQuality;
        if (mergedIdentity.nameQuality > 0) delete client.needs_review;
      }

      client.tags = updateClientTagsForEvent(client.tags, parsed);
      indexClient(client);
    }
    return client;
  };

  return { clientPool, clientById, matchOrCreateClient, formatClientFullDisplay };
}

export function reconcileInboundGCalItems(params: {
  items: GoogleCalendarApiEvent[];
  currentState: GCalCloudSyncState;
  localClients: any[];
  localQuotes?: any[];
  localAppointments?: any[];
  syncedCalendarIds: string[];
  syncWindowMinIso?: string;
  manualOverrides?: Record<string, ManualEventOverride>;
  now?: Date;
}): InboundReconciliationResult {
  const now = params.now || new Date();
  const nowIso = now.toISOString();
  const todayIso = nowIso.slice(0, 10);

  const { clientPool, clientById, matchOrCreateClient, formatClientFullDisplay } =
    createClientMatcherPool(
      [...(params.localClients || []), ...(params.currentState.clients || [])],
      params.currentState.events || []
    );

  const syncLinks: Record<string, GCalSyncLink> = { ...(params.currentState.syncLinks || {}) };
  const existingAnomalies: GCalSyncAnomaly[] = Array.isArray(params.currentState.anomalies)
    ? [...params.currentState.anomalies]
    : [];
  const effectiveOverrides: Record<string, ManualEventOverride> = {
    ...(params.currentState.manualOverrides || {}),
    ...(params.manualOverrides || {}),
  };

  const seenGcalIds = new Set<string>();
  const nativeEventsById = new Map<string, GoogleCalendarEvent>();
  const linkedUpdates: InboundReconciliationResult["linkedUpdates"] = [];

  for (const item of params.items || []) {
    if (!item?.id || item.status === "cancelled") continue;
    const start = item.start?.dateTime || item.start?.date;
    if (!start) continue;
    const end = item.end?.dateTime || item.end?.date || start;

    seenGcalIds.add(item.id);
    const priv = item.extendedProperties?.private;
    let promotedFromOptionSlot = false;

    if (priv?.tdaSource === "ecosistema-tda" && priv?.tdaEntityId && priv?.tdaEntityType) {
      const entityType = priv.tdaEntityType as ManagedGCalEntityType;
      const entityId = String(priv.tdaEntityId);
      const linkKey = `${entityType}:${entityId}`;
      const existingLink = syncLinks[linkKey];

      const itemSummary = String(item.summary || "").trim();
      if (isPromotedRealEventFromOptionSlot(entityType, itemSummary)) {
        // Roberto ha rinominato uno slot opzione su Google Calendar in un evento reale confermato
        // (es. "Ricevimento prenotato semiesclusiva ..."): conserva il marker `promotedToRealEvent: true`
        // così lo sweep non ricrea mai uno slot "OPZIONE ..." duplicato e marca lo storico `opzione_convertita`,
        // mentre l'evento viene importato regolarmente in Supabase/Calendario.
        promotedFromOptionSlot = true;
        syncLinks[linkKey] = {
          entityType,
          entityId,
          calendarId: item.calendarId || existingLink?.calendarId || "primary",
          gcalEventId: item.id,
          lastHash:
            existingLink?.lastHash ||
            hashPayload({ summary: itemSummary, start, end, description: item.description }),
          lastSyncedAt: nowIso,
          lastGcalUpdated: item.updated || nowIso,
          summary: itemSummary,
          start,
          promotedToRealEvent: true,
        };
      } else {
        const itemDate = start.slice(0, 10);
        const oldDate = existingLink?.start ? existingLink.start.slice(0, 10) : "";
        const wasQuestion = existingLink?.summary ? existingLink.summary.trim().startsWith("?") : false;
        const isQuestionNow = itemSummary.startsWith("?");

        const dateChanged = Boolean(oldDate && itemDate && itemDate !== oldDate);
        const timeChanged = Boolean(
          entityType === "appointment" && existingLink?.start && existingLink.start.slice(0, 16) !== start.slice(0, 16)
        );
        const questionRemoved = wasQuestion && !isQuestionNow;

        if (entityType !== "option_slot" && (dateChanged || timeChanged || questionRemoved)) {
          linkedUpdates.push({
            entityType,
            entityId,
            newStart: start,
            newSummary: itemSummary,
            questionRemoved,
          });
        }

        syncLinks[linkKey] = {
          entityType,
          entityId,
          calendarId: item.calendarId || existingLink?.calendarId || "primary",
          gcalEventId: item.id,
          lastHash:
            existingLink?.lastHash ||
            hashPayload({ summary: itemSummary, start, end, description: item.description }),
          lastSyncedAt: nowIso,
          lastGcalUpdated: item.updated || nowIso,
          summary: itemSummary,
          start,
        };

        // Evento di proprietà TDA già mostrato dalle entità native del gestionale: non duplicare in gcalEvents.
        continue;
      }
    }

    const parsed = parseGCalEvent({
      summary: item.summary || "",
      description: item.description || "",
      start,
      end,
      gcal_id: item.id,
      location: item.location || "",
      calendarId: item.calendarId,
      calendarName: item.calendarName,
      calendarRole: item.calendarRole,
      attendees: item.attendees,
      updated: item.updated,
      etag: item.etag,
      extendedProperties: promotedFromOptionSlot ? undefined : item.extendedProperties,
    });

    const manualOv = resolveManualOverrideForEvent(
      effectiveOverrides,
      parsed,
      parsed.gcal_id ? `gcal-ev-${parsed.gcal_id}` : undefined
    );
    if (manualOv?.sottoTipoEvento) {
      parsed.sotto_tipo_evento = manualOv.sottoTipoEvento;
      if (manualOv.tipoEvento === "wedding" || /matrimon|wedding/i.test(manualOv.sottoTipoEvento)) {
        parsed.tipo_evento = "wedding";
      } else if (parsed.location === "villa_pagodina") {
        parsed.tipo_evento = "villa_pagodina";
      } else {
        parsed.tipo_evento = "privato";
      }
    }

    if (parsed.event_kind === "interno") {
      parsed.client_id = undefined;
      parsed.client_nome = undefined;
      parsed.has_incomplete_data = false;
      nativeEventsById.set(String(parsed.gcal_id || parsed.id), parsed);
      continue;
    }

    const client = matchOrCreateClient(parsed, manualOv, nowIso);
    parsed.client_id = client.id;
    nativeEventsById.set(String(parsed.gcal_id || parsed.id), parsed);
  }
  const nativeEvents: GoogleCalendarEvent[] = Array.from(nativeEventsById.values());

  // Archivio Storico Permanente Cumulativo:
  // qualsiasi evento già importato con data precedente alla finestra mobile (-4 anni)
  // RESTA sempre nell'archivio CRM anche negli anni futuri, senza mai essere scartato.
  const effectiveWindowMinIso = params.syncWindowMinIso || addDaysIso(now, -365 * 4);
  const windowMinDate = effectiveWindowMinIso.slice(0, 10);
  for (const prev of params.currentState.events || []) {
    if (!prev) continue;
    const prevGid = String(prev.gcal_id || "").trim();
    if (!prevGid || seenGcalIds.has(prevGid)) continue;
    const prevStartDate = String(prev.start || "").slice(0, 10);
    if (!prevStartDate || prevStartDate >= windowMinDate) continue;

    seenGcalIds.add(prevGid);
    const clonedPrev: GoogleCalendarEvent = { ...prev };
    if (isQuestionMarkUnpaidEvent(clonedPrev) && clonedPrev.event_kind === "opzione") {
      clonedPrev.event_kind = "evento";
    }
    const ov = resolveManualOverrideForEvent(effectiveOverrides, clonedPrev, `gcal-ev-${prevGid}`);
    if (ov?.clientId && clientById.has(String(ov.clientId))) {
      clonedPrev.client_id = String(ov.clientId);
    }
    if (ov?.sottoTipoEvento) {
      clonedPrev.sotto_tipo_evento = ov.sottoTipoEvento;
      if (ov.tipoEvento === "wedding" || /matrimon|wedding/i.test(ov.sottoTipoEvento)) {
        clonedPrev.tipo_evento = "wedding";
      } else if (clonedPrev.location !== "villa_pagodina") {
        clonedPrev.tipo_evento = "privato";
      }
    }
    nativeEvents.push(clonedPrev);
  }
  nativeEvents.sort((a, b) => String(a.start || "").localeCompare(String(b.start || "")));

  // Passaggio 2: riallinea ogni evento con l'anagrafica finale del proprio client_id
  // (così anche un primo appuntamento senza nome eredita il nome pulito da un evento successivo con stesso telefono/email).
  for (const ev of nativeEvents) {
    if (!ev.client_id || ev.event_kind === "interno") continue;
    const resolvedClient = clientById.get(String(ev.client_id));
    if (!resolvedClient) continue;
    const displayName = formatClientFullDisplay(resolvedClient);
    ev.client_nome = displayName;
    ev.client_cognome = String(resolvedClient.cognome || "").trim() || undefined;
    ev.client_partner = String(resolvedClient.partner || resolvedClient.sposera_nome || "").trim() || undefined;
    const syncedEmails = mergeUniqueEmails(
      resolvedClient.email,
      resolvedClient.email_secondarie,
      [ev.client_email, ...(ev.all_emails || [])]
    );
    const syncedPhones = mergeUniquePhones(
      resolvedClient.telefono,
      resolvedClient.telefoni_secondari,
      [ev.client_telefono, ...(ev.all_phones || [])]
    );
    ev.client_email = syncedEmails.email || String(ev.client_email || "").trim() || undefined;
    ev.all_emails = syncedEmails.all_emails;
    ev.client_telefono = syncedPhones.telefono || String(ev.client_telefono || "").trim() || undefined;
    ev.all_phones = syncedPhones.all_phones;
    const hasContact = Boolean(ev.client_email || ev.client_telefono || ev.all_phones.length > 0);
    ev.has_incomplete_data = isUnknownOrDirtyClientName(displayName) || !hasContact;
  }

  // Rileva entità del gestionale spinte in precedenza su GCal e ora assenti sul calendario Google
  const syncedSet = new Set(params.syncedCalendarIds || []);
  const quotesById = new Map<string, any>(
    (params.localQuotes || []).filter((q) => q?.id).map((q) => [String(q.id), q])
  );
  const aptsById = new Map<string, any>(
    (params.localAppointments || []).filter((a) => a?.id).map((a) => [String(a.id), a])
  );

  const newAnomalies: GCalSyncAnomaly[] = [];
  for (const [linkKey, link] of Object.entries(syncLinks)) {
    if (!syncedSet.has(link.calendarId)) continue;
    if (seenGcalIds.has(link.gcalEventId)) continue;

    const eventDate = link.start ? link.start.slice(0, 10) : "";
    if (eventDate && eventDate < todayIso) continue;

    // Se l'entità è già stata eliminata/annullata localmente, ripulisci solo il link senza segnalare anomalia
    if (link.entityType === "option" || link.entityType === "contract") {
      const q = quotesById.get(link.entityId);
      if (params.localQuotes && !q) {
        delete syncLinks[linkKey];
        continue;
      }
    } else if (link.entityType === "appointment") {
      const a = aptsById.get(link.entityId);
      if (params.localAppointments && (!a || a.stato === "annullato")) {
        delete syncLinks[linkKey];
        continue;
      }
    }

    const alreadyFlagged = existingAnomalies.some(
      (an) => !an.dismissed && an.gcalEventId === link.gcalEventId && an.entityId === link.entityId
    );
    if (!alreadyFlagged) {
      const anomaly: GCalSyncAnomaly = {
        id: `anom-${crypto.randomUUID().slice(0, 8)}`,
        entityType: link.entityType,
        entityId: link.entityId,
        gcalEventId: link.gcalEventId,
        calendarId: link.calendarId,
        summary: link.summary || `${link.entityType} ${link.entityId.slice(0, 8)}`,
        eventDate: eventDate || undefined,
        detectedAt: nowIso,
        reason: "deleted_on_gcal",
        dismissed: false,
      };
      existingAnomalies.push(anomaly);
      newAnomalies.push(anomaly);
    }
  }

  return {
    nextState: {
      version: 1,
      updatedAt: nowIso,
      events: nativeEvents,
      clients: clientPool,
      syncLinks,
      anomalies: existingAnomalies,
      syncWindowMinIso: effectiveWindowMinIso,
      ...(Object.keys(effectiveOverrides).length > 0
        ? { manualOverrides: effectiveOverrides }
        : {}),
    },
    mergedClients: clientPool,
    nativeEventsCount: nativeEvents.length,
    linkedUpdates,
    newAnomalies,
  };
}

export interface IncrementalDeltaResult {
  upsertedEvents: GoogleCalendarEvent[];
  upsertedClients: any[];
  deletedGcalIds: string[];
  safePruneQuoteIds: string[];
  syncLinks: Record<string, GCalSyncLink>;
  anomalies: GCalSyncAnomaly[];
  newAnomalies: GCalSyncAnomaly[];
  syncLinksChanged: boolean;
  anomaliesChanged: boolean;
  linkedUpdates: InboundReconciliationResult["linkedUpdates"];
}

/**
 * Riconcilia SOLO il delta incrementale di eventi cambiati/cancellati da Google Calendar:
 * - Usa gli stessi matcher CRM (`crm_verified`, `manualOverrides`, telefono, email, doppio cognome).
 * - Per gli eventi `status === "cancelled"`, NON cancella mai `clients`, `appointments` storici né `quotes` commerciali/pagate.
 */
export function reconcileIncrementalGCalDelta(params: {
  changedItems: GoogleCalendarApiEvent[];
  existingEventsByGcalId: Map<string, GoogleCalendarEvent>;
  existingQuotesByKey: Map<string, any>;
  candidateClients: any[];
  paidQuoteIdsForDeleted: Set<string>;
  manualOverrides?: Record<string, ManualEventOverride>;
  syncLinks?: Record<string, GCalSyncLink>;
  anomalies?: GCalSyncAnomaly[];
  now?: Date;
}): IncrementalDeltaResult {
  const now = params.now || new Date();
  const nowIso = now.toISOString();
  const todayIso = nowIso.slice(0, 10);

  const initialEvents = Array.from(params.existingEventsByGcalId.values());
  const { clientById, matchOrCreateClient, formatClientFullDisplay } = createClientMatcherPool(
    params.candidateClients || [],
    initialEvents
  );

  const syncLinks: Record<string, GCalSyncLink> = { ...(params.syncLinks || {}) };
  const anomalies: GCalSyncAnomaly[] = Array.isArray(params.anomalies) ? [...params.anomalies] : [];
  const newAnomalies: GCalSyncAnomaly[] = [];
  const linkedUpdates: InboundReconciliationResult["linkedUpdates"] = [];
  const manualOverrides = params.manualOverrides || {};

  const upsertedEventsMap = new Map<string, GoogleCalendarEvent>();
  const upsertedClientsMap = new Map<string, any>();
  const deletedGcalIdsSet = new Set<string>();
  const safePruneQuoteIdsSet = new Set<string>();

  let syncLinksChanged = false;
  let anomaliesChanged = false;

  const linkByGcalId = new Map<string, { linkKey: string; link: GCalSyncLink }>();
  for (const [k, v] of Object.entries(syncLinks)) {
    if (v?.gcalEventId) linkByGcalId.set(String(v.gcalEventId), { linkKey: k, link: v });
  }

  // Pre-scansione anti-cancellazione per spostamenti tra calendari (es. Segreteria <-> Pagodina):
  // quando un evento viene spostato di calendario su Google Calendar mantiene lo stesso `id`,
  // emettendo `confirmed` sul calendario destinazione e `cancelled` sul calendario origine.
  const activeCalendarByGcalId = new Map<string, string>();
  for (const item of params.changedItems || []) {
    if (!item?.id || item.status === "cancelled") continue;
    const gid = String(item.id).trim();
    if (gid) activeCalendarByGcalId.set(gid, String(item.calendarId || ""));
  }

  for (const item of params.changedItems || []) {
    if (!item?.id) continue;
    const gid = String(item.id).trim();
    if (!gid) continue;

    if (item.status === "cancelled") {
      const prevEv = params.existingEventsByGcalId.get(gid);
      const linkEntry = linkByGcalId.get(gid);
      // 1) Se lo stesso gcal_id è attivo su un altro calendario in questo stesso batch, è uno spostamento: NON cancellare!
      if (activeCalendarByGcalId.has(gid)) {
        continue;
      }
      // 2) Se il webhook `cancelled` arriva in ritardo dal vecchio calendario mentre l'evento (nativo o gestito TDA) vive già su un altro calendario, NON cancellare!
      const knownCalId = prevEv?.calendar_id || linkEntry?.link.calendarId;
      if (
        knownCalId &&
        item.calendarId &&
        String(knownCalId).trim() !== String(item.calendarId).trim()
      ) {
        continue;
      }

      upsertedEventsMap.delete(gid);
      deletedGcalIdsSet.add(gid);
      const linkedQuote =
        (prevEv?.tda_entity_id ? params.existingQuotesByKey.get(String(prevEv.tda_entity_id)) : undefined) ||
        params.existingQuotesByKey.get(`gcal-ev-${gid}`);

      const isProtectedAppt = prevEv?.event_kind === "appuntamento" || linkEntry?.link.entityType === "appointment";
      const hasCommercialData = Boolean(
        linkedQuote &&
          (Number(linkedQuote.totale_calcolato || linkedQuote.prezzo || 0) > 0 ||
            Number(linkedQuote.importo_caparra || 0) > 0 ||
            Number(linkedQuote.importo_secondo_acconto || 0) > 0 ||
            Boolean(linkedQuote.data_firma) ||
            (Array.isArray(linkedQuote.items) && linkedQuote.items.length > 0))
      );
      const quoteKeyLower = String(linkedQuote?.id || `gcal-ev-${gid}`).toLowerCase();
      const entityKeyLower = prevEv?.tda_entity_id ? String(prevEv.tda_entity_id).toLowerCase() : "";
      const hasPaymentOrChild =
        params.paidQuoteIdsForDeleted.has(quoteKeyLower) ||
        (entityKeyLower ? params.paidQuoteIdsForDeleted.has(entityKeyLower) : false) ||
        params.paidQuoteIdsForDeleted.has(`gcal-ev-${gid}`.toLowerCase()) ||
        params.paidQuoteIdsForDeleted.has(gid.toLowerCase());

      if (!isProtectedAppt) {
        if (hasCommercialData || hasPaymentOrChild || linkEntry) {
          const anomalyDate = String(
            linkEntry?.link.start || prevEv?.start || linkedQuote?.data_evento || ""
          ).slice(0, 10);
          if (!anomalyDate || anomalyDate >= todayIso) {
            const alreadyFlagged = anomalies.some((a) => !a.dismissed && a.gcalEventId === gid);
            if (!alreadyFlagged) {
              const anomaly: GCalSyncAnomaly = {
                id: `anom-${crypto.randomUUID().slice(0, 8)}`,
                entityType: linkEntry?.link.entityType || "contract",
                entityId: linkEntry?.link.entityId || String(linkedQuote?.id || `gcal-ev-${gid}`),
                gcalEventId: gid,
                calendarId: item.calendarId || linkEntry?.link.calendarId || prevEv?.calendar_id || "primary",
                summary:
                  linkEntry?.link.summary || prevEv?.summary || linkedQuote?.gcal_raw_summary || `Evento ${gid}`,
                eventDate: anomalyDate || undefined,
                detectedAt: nowIso,
                reason: "deleted_on_gcal",
                dismissed: false,
              };
              anomalies.push(anomaly);
              newAnomalies.push(anomaly);
              anomaliesChanged = true;
            }
          }
        } else if (linkedQuote?.id && String(linkedQuote.id).startsWith("gcal-ev-")) {
          // Eliminazione esplicita (`status === "cancelled"`) su Google Calendar di un evento puro GCal senza incassi/contratto:
          // rimuovi sempre dalla tabella `quotes` anche se la data evento è passata (protegge solo gli eventi con dati commerciali/pagamenti).
          safePruneQuoteIdsSet.add(String(linkedQuote.id));
        }
      }
      continue;
    }

    const start = item.start?.dateTime || item.start?.date;
    if (!start) continue;
    const end = item.end?.dateTime || item.end?.date || start;
    const priv = item.extendedProperties?.private;
    let promotedFromOptionSlot = false;

    if (priv?.tdaSource === "ecosistema-tda" && priv?.tdaEntityId && priv?.tdaEntityType) {
      const entityType = priv.tdaEntityType as ManagedGCalEntityType;
      const entityId = String(priv.tdaEntityId);
      const linkKey = `${entityType}:${entityId}`;
      const existingLink = syncLinks[linkKey];

      const itemSummary = String(item.summary || "").trim();
      if (isPromotedRealEventFromOptionSlot(entityType, itemSummary)) {
        // Roberto ha rinominato lo slot opzione in un evento confermato reale su Google Calendar:
        // conserva `promotedToRealEvent: true` (blocca respawn "OPZIONE ..." e converte lo storico)
        // e lascia importare l'evento confermato in Supabase/Calendario.
        promotedFromOptionSlot = true;
        syncLinks[linkKey] = {
          entityType,
          entityId,
          calendarId: item.calendarId || existingLink?.calendarId || "primary",
          gcalEventId: gid,
          lastHash:
            existingLink?.lastHash ||
            hashPayload({ summary: itemSummary, start, end, description: item.description }),
          lastSyncedAt: nowIso,
          lastGcalUpdated: item.updated || nowIso,
          summary: itemSummary,
          start,
          promotedToRealEvent: true,
        };
        syncLinksChanged = true;
      } else {
        const itemDate = start.slice(0, 10);
        const oldDate = existingLink?.start ? existingLink.start.slice(0, 10) : "";
        const wasQuestion = existingLink?.summary ? existingLink.summary.trim().startsWith("?") : false;
        const isQuestionNow = itemSummary.startsWith("?");
        const dateChanged = Boolean(oldDate && itemDate && itemDate !== oldDate);
        const timeChanged = Boolean(
          entityType === "appointment" && existingLink?.start && existingLink.start.slice(0, 16) !== start.slice(0, 16)
        );
        const questionRemoved = wasQuestion && !isQuestionNow;

        if (entityType !== "option_slot" && (dateChanged || timeChanged || questionRemoved)) {
          linkedUpdates.push({ entityType, entityId, newStart: start, newSummary: itemSummary, questionRemoved });
        }

        syncLinks[linkKey] = {
          entityType,
          entityId,
          calendarId: item.calendarId || existingLink?.calendarId || "primary",
          gcalEventId: gid,
          lastHash:
            existingLink?.lastHash ||
            hashPayload({ summary: itemSummary, start, end, description: item.description }),
          lastSyncedAt: nowIso,
          lastGcalUpdated: item.updated || nowIso,
          summary: itemSummary,
          start,
        };
        syncLinksChanged = true;
        continue;
      }
    }

    const parsed = parseGCalEvent({
      summary: item.summary || "",
      description: item.description || "",
      start,
      end,
      gcal_id: gid,
      location: item.location || "",
      calendarId: item.calendarId,
      calendarName: item.calendarName,
      calendarRole: item.calendarRole,
      attendees: item.attendees,
      updated: item.updated,
      etag: item.etag,
      extendedProperties: promotedFromOptionSlot ? undefined : item.extendedProperties,
    });

    const manualOv = resolveManualOverrideForEvent(manualOverrides, parsed, `gcal-ev-${gid}`);
    if (manualOv?.sottoTipoEvento) {
      parsed.sotto_tipo_evento = manualOv.sottoTipoEvento;
      if (manualOv.tipoEvento === "wedding" || /matrimon|wedding/i.test(manualOv.sottoTipoEvento)) {
        parsed.tipo_evento = "wedding";
      } else if (parsed.location === "villa_pagodina") {
        parsed.tipo_evento = "villa_pagodina";
      } else {
        parsed.tipo_evento = "privato";
      }
    }

    if (parsed.event_kind === "interno") {
      parsed.client_id = undefined;
      parsed.client_nome = undefined;
      parsed.has_incomplete_data = false;
      upsertedEventsMap.set(gid, parsed);
      continue;
    }

    const client = matchOrCreateClient(parsed, manualOv, nowIso);
    parsed.client_id = client.id;
    const resolvedClient = clientById.get(String(client.id)) || client;
    const displayName = formatClientFullDisplay(resolvedClient);
    parsed.client_nome = displayName;
    parsed.client_cognome = String(resolvedClient.cognome || "").trim() || undefined;
    parsed.client_partner = String(resolvedClient.partner || resolvedClient.sposera_nome || "").trim() || undefined;
    const deltaEmails = mergeUniqueEmails(
      resolvedClient.email,
      resolvedClient.email_secondarie,
      [parsed.client_email, ...(parsed.all_emails || [])]
    );
    const deltaPhones = mergeUniquePhones(
      resolvedClient.telefono,
      resolvedClient.telefoni_secondari,
      [parsed.client_telefono, ...(parsed.all_phones || [])]
    );
    parsed.client_email = deltaEmails.email || String(parsed.client_email || "").trim() || undefined;
    parsed.all_emails = deltaEmails.all_emails;
    parsed.client_telefono = deltaPhones.telefono || String(parsed.client_telefono || "").trim() || undefined;
    parsed.all_phones = deltaPhones.all_phones;
    const hasContact = Boolean(parsed.client_email || parsed.client_telefono || parsed.all_phones.length > 0);
    parsed.has_incomplete_data = isUnknownOrDirtyClientName(displayName) || !hasContact;

    upsertedClientsMap.set(String(resolvedClient.id), resolvedClient);
    upsertedEventsMap.set(gid, parsed);
    deletedGcalIdsSet.delete(gid);
  }

  return {
    upsertedEvents: Array.from(upsertedEventsMap.values()),
    upsertedClients: Array.from(upsertedClientsMap.values()),
    deletedGcalIds: Array.from(deletedGcalIdsSet),
    safePruneQuoteIds: Array.from(safePruneQuoteIdsSet),
    syncLinks,
    anomalies,
    newAnomalies,
    syncLinksChanged,
    anomaliesChanged,
    linkedUpdates,
  };
}

export interface FetchCalendarEventsIncrementalResult {
  items: GoogleCalendarApiEvent[];
  nextSyncToken?: string;
  nextCursorIso?: string;
  isIncremental: boolean;
  tokenExpired?: boolean;
  failed?: boolean;
}

/**
 * Fetch intelligente Google Calendar API v3:
 * - Mode 1 (`syncToken`): scarica SOLO le modifiche/cancellazioni (`showDeleted=true`), vietando `timeMin`/`timeMax`/`orderBy`.
 * - Mode 2 (`updatedMin`): cursore temporale incrementale di sicurezza.
 * - Mode 3 (Bootstrap Full): senza `orderBy` così Google rilascia `nextSyncToken` sull'ultima pagina.
 */
export async function fetchCalendarEventsIncremental(
  accessToken: string,
  calendar: SelectedCalendarInfo,
  opts: {
    syncToken?: string;
    updatedMin?: string;
    timeMin: string;
    timeMax: string;
    forceFull?: boolean;
  }
): Promise<FetchCalendarEventsIncrementalResult> {
  const useSyncToken = Boolean(!opts.forceFull && opts.syncToken);
  const useUpdatedMin = Boolean(!opts.forceFull && !useSyncToken && opts.updatedMin);
  const isIncremental = useSyncToken || useUpdatedMin;

  const collected: GoogleCalendarApiEvent[] = [];
  let pageToken: string | undefined = undefined;
  let nextSyncToken: string | undefined = undefined;
  const startedAtIso = new Date().toISOString();
  const maxPages = isIncremental ? 15 : 30;

  let safeUpdatedMinIso: string | undefined;
  if (useUpdatedMin && opts.updatedMin) {
    const parsedMs = Date.parse(opts.updatedMin);
    if (!Number.isFinite(parsedMs)) {
      return {
        items: [],
        isIncremental: false,
        tokenExpired: true,
        failed: true,
      };
    }
    safeUpdatedMinIso = new Date(Math.max(0, parsedMs - 120_000)).toISOString();
  }

  let reachedEndCleanly = false;
  for (let page = 0; page < maxPages; page++) {
    const url = new URL(
      `${GOOGLE_CALENDAR_API_BASE}/calendars/${encodeURIComponent(calendar.id)}/events`
    );
    url.searchParams.set("maxResults", "2500");

    if (useSyncToken && opts.syncToken) {
      url.searchParams.set("syncToken", opts.syncToken);
      url.searchParams.set("showDeleted", "true");
    } else if (safeUpdatedMinIso) {
      url.searchParams.set("singleEvents", "true");
      url.searchParams.set("showDeleted", "true");
      url.searchParams.set("updatedMin", safeUpdatedMinIso);
    } else {
      // Bootstrap: `singleEvents=true` senza `orderBy`, così Google restituisce `nextSyncToken` sull'ultima pagina
      url.searchParams.set("singleEvents", "true");
      url.searchParams.set("showDeleted", "false");
      url.searchParams.set("timeMin", opts.timeMin);
      url.searchParams.set("timeMax", opts.timeMax);
    }
    if (pageToken) url.searchParams.set("pageToken", pageToken);

    const res = await fetch(url.toString(), {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/json",
      },
      cache: "no-store",
    });

    if (res.status === 410 && useSyncToken) {
      logActivity({
        level: "WARN",
        category: "EVENTI",
        actor: "Google Calendar Sync",
        action: "GCAL_SYNC_TOKEN_EXPIRED",
        message: `Sync token Google scaduto per ${calendar.summary}: rieseguo bootstrap completo`,
        metadata: { calendarId: calendar.id },
      });
      return { items: [], isIncremental: false, tokenExpired: true };
    }

    if (!res.ok) {
      logError(
        "EVENTI",
        "Google Calendar Sync",
        "GCAL_API_HTTP_ERRORE",
        new Error(`Google Calendar API HTTP ${res.status} (${calendar.summary})`),
        { calendarId: calendar.id, calendarName: calendar.summary, status: res.status, page, isIncremental }
      );
      return {
        items: collected,
        isIncremental,
        failed: true,
      };
    }

    const data = (await res.json()) as {
      items?: GoogleCalendarApiEvent[];
      nextPageToken?: string;
      nextSyncToken?: string;
    };
    const items = Array.isArray(data.items) ? data.items : [];
    for (const item of items) {
      collected.push({
        ...item,
        calendarId: calendar.id,
        calendarName: calendar.summary,
        calendarRole: calendar.role,
      });
    }
    if (data.nextSyncToken) {
      nextSyncToken = data.nextSyncToken;
    }
    if (!data.nextPageToken) {
      reachedEndCleanly = true;
      break;
    }
    pageToken = data.nextPageToken;
  }

  if (!reachedEndCleanly) {
    logError(
      "EVENTI",
      "Google Calendar Sync",
      "GCAL_API_PAGINATION_TRUNCATED",
      new Error(`Paginazione troncata oltre ${maxPages} pagine (${calendar.summary})`),
      { calendarId: calendar.id, maxPages, itemsCollected: collected.length }
    );
    return {
      items: collected,
      isIncremental,
      failed: true,
    };
  }

  return {
    items: collected,
    nextSyncToken,
    nextCursorIso: startedAtIso,
    isIncremental,
  };
}

/**
 * Sincronizzazione live bidirezionale da tutti i calendari Google collegati (TDA + Villa Pagodina):
 * - Di default usa `syncToken` incrementale (<500ms, scarica solo le voci variate/cancellate).
 * - I token avanzano SOLO dopo persistenza confermata su Supabase (garanzia zero perdita dati).
 * - Protetta da lock distribuito anti-race su `gcal_sync_meta`.
 */
export async function syncGoogleCalendarLive(options?: {
  force?: boolean;
  fullSync?: boolean;
  timeMinOverride?: string;
}): Promise<{
  success: boolean;
  skipped?: boolean;
  reason?: string;
  mode?: "incremental" | "full";
  count?: number;
  anomaliesCount?: number;
  error?: string;
}> {
  const auth = await getGCalAuthCloud();

  if (!auth.connected || !auth.refresh_token) {
    return { success: false, error: "non_connesso" };
  }

  if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET) {
    logError(
      "EVENTI",
      "Google Calendar Sync",
      "GCAL_OAUTH_CONFIG_MANCANTE",
      new Error("Credenziali GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET mancanti")
    );
    return { success: false, error: "configurazione_oauth_mancante" };
  }

  const lockOwner = `sync-${crypto.randomUUID().slice(0, 8)}`;
  const lockTtlMs = options?.fullSync ? 90_000 : 45_000;
  const acquired = await acquireGCalSyncLock(lockOwner, lockTtlMs).catch(() => false);
  if (!acquired) {
    if (options?.force) {
      await markGCalSyncDirty().catch(() => undefined);
    }
    return { success: true, skipped: true, reason: "sync_in_progress" };
  }

  try {
    for (let pass = 0; pass < 2; pass++) {
      const currentAuth = pass === 0 ? auth : await getGCalAuthCloud();
      if (!currentAuth.connected || !currentAuth.refresh_token) {
        return { success: false, error: "non_connesso" };
      }

      const tokenInfo = await getValidGCalAccessToken(currentAuth);
      if (!tokenInfo) {
        logError(
          "EVENTI",
          "Google Calendar Sync",
          "GCAL_TOKEN_REFRESH_FALLITO",
          new Error("Rinnovo token OAuth Google Calendar fallito")
        );
        return { success: false, error: "refresh_token_fallito" };
      }

      let calendars =
        Array.isArray(currentAuth.selected_calendars) && currentAuth.selected_calendars.length > 0
          ? currentAuth.selected_calendars
          : await discoverUserCalendars(tokenInfo.accessToken);

      if (calendars.length === 0) {
        calendars = [{ id: "primary", summary: "La Terra degli Aranci", role: "tda", primary: true }];
      }

      const now = new Date();
      const cursorMeta = await readGCalSyncCursorMetaFromSupabase().catch(() => ({
        syncTokens: {} as Record<string, string>,
        syncCursors: {} as Record<string, string>,
        crystallizedBeforeDate: undefined as string | undefined,
      }));
      const existingSyncTokens: Record<string, string> = {
        ...(currentAuth.sync_tokens || {}),
        ...(cursorMeta.syncTokens || {}),
      };
      const existingSyncCursors: Record<string, string> = {
        ...(currentAuth.sync_cursors || {}),
        ...(cursorMeta.syncCursors || {}),
      };

      const crystallizedStart = cursorMeta.crystallizedBeforeDate
        ? `${cursorMeta.crystallizedBeforeDate}T00:00:00.000Z`
        : undefined;
      const timeMin =
        (pass === 0 ? options?.timeMinOverride : undefined) || crystallizedStart || addDaysIso(now, -365 * 4);
      const timeMax = addDaysIso(now, 365 * 3);

      const isFirstPassFull = pass === 0 && (Boolean(options?.fullSync) || Boolean(options?.timeMinOverride));
      const canTryIncremental =
        !isFirstPassFull &&
        calendars.every((c) => Boolean(existingSyncTokens[c.id] || existingSyncCursors[c.id]));

      const expiredCalendarIds = new Set<string>();

      if (canTryIncremental) {
        const nextTokens: Record<string, string> = { ...existingSyncTokens };
        const nextCursors: Record<string, string> = { ...existingSyncCursors };
        const changedItems: GoogleCalendarApiEvent[] = [];
        let needsFullFallback = false;

        for (const cal of calendars) {
          const res = await fetchCalendarEventsIncremental(tokenInfo.accessToken, cal, {
            syncToken: existingSyncTokens[cal.id],
            updatedMin: existingSyncCursors[cal.id],
            timeMin,
            timeMax,
          });
          if (res.tokenExpired) {
            delete nextTokens[cal.id];
            delete nextCursors[cal.id];
            expiredCalendarIds.add(cal.id);
            needsFullFallback = true;
            break;
          }
          if (res.failed) {
            return { success: false, error: `download_delta_fallito (${cal.summary})` };
          }
          if (res.nextSyncToken) nextTokens[cal.id] = res.nextSyncToken;
          if (res.nextCursorIso) nextCursors[cal.id] = res.nextCursorIso;
          changedItems.push(...res.items);
        }

        if (!needsFullFallback) {
          if (changedItems.length === 0) {
            await Promise.all([
              saveGCalSyncCursorMetaToSupabase({
                syncTokens: nextTokens,
                syncCursors: nextCursors,
                crystallizedBeforeDate: cursorMeta.crystallizedBeforeDate,
              }).catch(() => undefined),
              saveGCalAuthCloud({
                ...currentAuth,
                selected_calendars: calendars,
                access_token: tokenInfo.accessToken,
                expires_at: tokenInfo.expiresAt,
                sync_tokens: nextTokens,
                sync_cursors: nextCursors,
                last_synced_at: now.toISOString(),
              }),
            ]);
            if (pass === 0 && (await consumeGCalSyncDirty().catch(() => false))) {
              continue;
            }
            return { success: true, mode: "incremental", count: 0, anomaliesCount: 0 };
          }

          // Delta Sync mirato: carica da Supabase SOLO gli ID/recapiti toccati dalle voci modificate!
          const gcalIds: string[] = [];
          const emailSet = new Set<string>();
          const phoneSet = new Set<string>();
          const phoneSuffixSet = new Set<string>();
          const deletedCandidateQuoteIds: string[] = [];

          for (const item of changedItems) {
            if (!item?.id) continue;
            const gid = String(item.id).trim();
            gcalIds.push(gid);
            if (item.status === "cancelled") {
              deletedCandidateQuoteIds.push(gid, `gcal-ev-${gid}`);
              continue;
            }
            const smart = parseSmartGCalEvent({
              summary: item.summary || "",
              description: item.description || "",
              start: item.start?.dateTime || item.start?.date,
              end: item.end?.dateTime || item.end?.date,
              location: item.location || "",
              calendarName: item.calendarName,
              calendarRole: item.calendarRole,
              attendees: item.attendees,
            });
            if (smart.client_email) emailSet.add(smart.client_email.toLowerCase());
            for (const e of smart.all_emails || []) {
              if (e) emailSet.add(String(e).toLowerCase());
            }
            for (const ph of [smart.client_telefono, ...(smart.all_phones || [])]) {
              const clean = normalizePhoneNumber(ph);
              if (clean) {
                phoneSet.add(clean);
                if (clean.length >= 7) phoneSuffixSet.add(clean.slice(-7));
              }
            }
          }

          const sbPrimary = isSupabasePrimaryEnabled();
          let deltaAnomaliesCount = 0;
          const movedOptionDeadlines: Array<{ quoteId: string; expiryIso: string }> = [];

          if (sbPrimary) {
            const ctx = await fetchTargetedGCalDeltaContextFromSupabase({
              gcalIds,
              clientIds: [],
              emailCandidates: Array.from(emailSet),
              phoneCandidates: Array.from(phoneSet),
              phoneSuffixes: Array.from(phoneSuffixSet),
              deletedCandidateQuoteIds,
            });

            const deltaRes = reconcileIncrementalGCalDelta({
              changedItems,
              existingEventsByGcalId: ctx.existingEventsByGcalId,
              existingQuotesByKey: ctx.existingQuotesByKey,
              candidateClients: ctx.candidateClients,
              paidQuoteIdsForDeleted: ctx.paidQuoteIdsForDeleted,
              manualOverrides: ctx.manualOverrides,
              syncLinks: ctx.syncLinks,
              anomalies: ctx.anomalies,
              now,
            });

            for (const upd of deltaRes.linkedUpdates) {
              if (upd.entityType === "option_deadline" && upd.newStart) {
                const nextExpiryIso = upd.newStart.slice(0, 10);
                const ext = extendQuickCalendarOptionLocal(upd.entityId, {
                  newExpiryIso: nextExpiryIso,
                  actor: "Google Calendar Sync",
                });
                if (ext.ok) movedOptionDeadlines.push({ quoteId: upd.entityId, expiryIso: nextExpiryIso });
              } else if ((upd.entityType === "option" || upd.entityType === "contract") && upd.newStart) {
                updateQuoteScheduleLocal(upd.entityId, { data_evento: upd.newStart.slice(0, 10) });
              } else if (upd.entityType === "appointment" && upd.newStart) {
                const dataAppuntamento = upd.newStart.slice(0, 10);
                const orarioAppuntamento = upd.newStart.includes("T") ? upd.newStart.slice(11, 16) : undefined;
                updateAppointmentLocal(upd.entityId, {
                  dataOra: upd.newStart.slice(0, 16),
                  dataAppuntamento,
                  ...(orarioAppuntamento ? { orarioAppuntamento } : {}),
                });
              }
            }

            const writeReport = await applyGCalDeltaWritesToSupabase({
              caps: ctx.caps,
              upsertedClients: deltaRes.upsertedClients,
              upsertedEvents: deltaRes.upsertedEvents,
              existingQuotesByKey: ctx.existingQuotesByKey,
              existingApptsByKey: ctx.existingApptsByKey,
              manualOverrides: ctx.manualOverrides,
              deletedGcalIds: deltaRes.deletedGcalIds,
              safePruneQuoteIds: deltaRes.safePruneQuoteIds,
              syncLinks: deltaRes.syncLinks,
              anomalies: deltaRes.anomalies,
              syncLinksChanged: deltaRes.syncLinksChanged,
              anomaliesChanged: deltaRes.anomaliesChanged,
            });

            if (!writeReport.ok) {
              logError(
                "EVENTI",
                "Google Calendar Sync",
                "GCAL_DELTA_WRITE_FALLITA",
                new Error(writeReport.errors.join(" | ") || "Errore scrittura delta su Supabase")
              );
              // Garanzia zero perdita dati: NON avanziamo sync_tokens se la scrittura DB fallisce!
              return {
                success: false,
                mode: "incremental",
                error: writeReport.errors.join(" | ") || "delta_write_failed",
              };
            }

            deltaAnomaliesCount = (deltaRes.anomalies || []).filter((a) => !a.dismissed).length;

            await Promise.all([
              patchGCalStateMirrorLocalAndR2({
                upsertedEvents: deltaRes.upsertedEvents,
                upsertedClients: deltaRes.upsertedClients,
                deletedGcalIds: deltaRes.deletedGcalIds,
                syncLinks: deltaRes.syncLinks,
                anomalies: deltaRes.anomalies,
                syncTokens: nextTokens,
                syncCursors: nextCursors,
              }).catch(() => undefined),
              saveGCalSyncCursorMetaToSupabase({
                syncTokens: nextTokens,
                syncCursors: nextCursors,
                crystallizedBeforeDate: cursorMeta.crystallizedBeforeDate,
              }).catch(() => undefined),
              bumpCalendarRevisionInSupabase(now.toISOString()).catch(() => undefined),
            ]);
          } else {
            // Modalità R2 / locale offline (usata anche nei fallback senza Supabase)
            await mutateGCalSyncStateCloud(async (cloudState) => {
              const store = getStore();
              const evMap = new Map<string, GoogleCalendarEvent>();
              for (const ev of cloudState.events || []) {
                const idKey = String(ev?.gcal_id || ev?.id || "").trim();
                if (idKey) evMap.set(idKey, ev);
              }
              const deltaRes = reconcileIncrementalGCalDelta({
                changedItems,
                existingEventsByGcalId: evMap,
                existingQuotesByKey: new Map(
                  (store.quotes || []).filter((q: any) => q?.id).map((q: any) => [String(q.id), q])
                ),
                candidateClients: [...(store.clients || []), ...(cloudState.clients || [])],
                paidQuoteIdsForDeleted: new Set<string>(),
                manualOverrides: cloudState.manualOverrides || {},
                syncLinks: cloudState.syncLinks || {},
                anomalies: cloudState.anomalies || [],
                now,
              });
              for (const upd of deltaRes.linkedUpdates) {
                if (upd.entityType === "option_deadline" && upd.newStart) {
                  const nextExpiryIso = upd.newStart.slice(0, 10);
                  const ext = extendQuickCalendarOptionLocal(upd.entityId, {
                    newExpiryIso: nextExpiryIso,
                    actor: "Google Calendar Sync",
                  });
                  if (ext.ok) movedOptionDeadlines.push({ quoteId: upd.entityId, expiryIso: nextExpiryIso });
                } else if ((upd.entityType === "option" || upd.entityType === "contract") && upd.newStart) {
                  updateQuoteScheduleLocal(upd.entityId, { data_evento: upd.newStart.slice(0, 10) });
                } else if (upd.entityType === "appointment" && upd.newStart) {
                  const dataAppuntamento = upd.newStart.slice(0, 10);
                  const orarioAppuntamento = upd.newStart.includes("T") ? upd.newStart.slice(11, 16) : undefined;
                  updateAppointmentLocal(upd.entityId, {
                    dataOra: upd.newStart.slice(0, 16),
                    dataAppuntamento,
                    ...(orarioAppuntamento ? { orarioAppuntamento } : {}),
                  });
                }
              }
              for (const delId of deltaRes.deletedGcalIds) evMap.delete(delId);
              for (const upEv of deltaRes.upsertedEvents) {
                const k = String(upEv.gcal_id || upEv.id || "").trim();
                if (k) evMap.set(k, upEv);
              }
              const cMap = new Map<string, any>();
              for (const c of cloudState.clients || []) {
                if (c?.id) cMap.set(String(c.id), c);
              }
              for (const c of deltaRes.upsertedClients) {
                if (c?.id) cMap.set(String(c.id), c);
              }
              cloudState.events = Array.from(evMap.values()).sort((a, b) =>
                String(a.start || "").localeCompare(String(b.start || ""))
              );
              cloudState.clients = Array.from(cMap.values());
              cloudState.syncLinks = deltaRes.syncLinks;
              cloudState.anomalies = deltaRes.anomalies;
              cloudState.syncTokens = nextTokens;
              cloudState.syncCursors = nextCursors;
              deltaAnomaliesCount = (deltaRes.anomalies || []).filter((a) => !a.dismissed).length;
            });
          }

          await saveGCalAuthCloud({
            ...currentAuth,
            selected_calendars: calendars,
            access_token: tokenInfo.accessToken,
            expires_at: tokenInfo.expiresAt,
            sync_tokens: nextTokens,
            sync_cursors: nextCursors,
            last_synced_at: now.toISOString(),
          });
          invalidateDataCache();
          invalidateGCalProjectionCache();

          if (movedOptionDeadlines.length > 0) {
            await syncMovedOptionDeadlineSlots(movedOptionDeadlines).catch(() => undefined);
          }

          logActivity({
            level: deltaAnomaliesCount > 0 ? "WARN" : "INFO",
            category: "EVENTI",
            actor: "Google Calendar Sync",
            action: "GCAL_SYNC_INCREMENTALE",
            message: `Sync incrementale completata: ${changedItems.length} variazioni su ${calendars.length} calendari`,
            metadata: { changedCount: changedItems.length, anomaliesCount: deltaAnomaliesCount },
          });

          if (pass === 0 && (await consumeGCalSyncDirty().catch(() => false))) {
            continue;
          }

          return {
            success: true,
            mode: "incremental",
            count: changedItems.length,
            anomaliesCount: deltaAnomaliesCount,
          };
        }
      }

      // Mode 3: Bootstrap Full (primo avvio, 410 Gone o `fullSync: true`)
      const allItems: GoogleCalendarApiEvent[] = [];
      const syncedCalendarIds: string[] = [];
      const bootstrapTokens: Record<string, string> = {};
      const bootstrapCursors: Record<string, string> = {};

      for (const cal of calendars) {
        if (!expiredCalendarIds.has(cal.id) && existingSyncTokens[cal.id]) {
          bootstrapTokens[cal.id] = existingSyncTokens[cal.id];
        }
        if (!expiredCalendarIds.has(cal.id) && existingSyncCursors[cal.id]) {
          bootstrapCursors[cal.id] = existingSyncCursors[cal.id];
        }
      }

      const [calFetchResults, sbManualOverrides] = await Promise.all([
        Promise.all(
          calendars.map(async (cal) => ({
            cal,
            res: await fetchCalendarEventsIncremental(tokenInfo.accessToken, cal, {
              timeMin,
              timeMax,
              forceFull: true,
            }),
          }))
        ),
        readManualEventOverridesFromSupabase().catch(() => ({})),
      ]);

      for (const { cal, res } of calFetchResults) {
        if (res.failed) {
          delete bootstrapTokens[cal.id];
          delete bootstrapCursors[cal.id];
          return { success: false, mode: "full", error: `download_eventi_fallito (${cal.summary})` };
        }
        syncedCalendarIds.push(cal.id);
        allItems.push(...res.items);
        if (res.nextSyncToken) bootstrapTokens[cal.id] = res.nextSyncToken;
        else delete bootstrapTokens[cal.id];
        if (res.nextCursorIso) bootstrapCursors[cal.id] = res.nextCursorIso;
      }

      // Scrivi prima i dati senza committare ancora i nuovi sync_tokens/sync_cursors fino a conferma Supabase ACID!
      const movedFullDeadlines: Array<{ quoteId: string; expiryIso: string }> = [];
      const outcomeReport = await mutateGCalSyncStateCloudWithReport(async (cloudState) => {
        const store = getStore();
        const res = reconcileInboundGCalItems({
          items: allItems,
          currentState: cloudState,
          localClients: Array.isArray(store.clients) ? store.clients : [],
          localQuotes: Array.isArray(store.quotes) ? store.quotes : [],
          localAppointments: Array.isArray(store.appointments) ? store.appointments : [],
          syncedCalendarIds,
          syncWindowMinIso: timeMin,
          manualOverrides: {
            ...(cloudState.manualOverrides || {}),
            ...(sbManualOverrides || {}),
          },
          now,
        });

        for (const upd of res.linkedUpdates) {
          if (upd.entityType === "option_deadline" && upd.newStart) {
            const nextExpiryIso = upd.newStart.slice(0, 10);
            const ext = extendQuickCalendarOptionLocal(upd.entityId, {
              newExpiryIso: nextExpiryIso,
              actor: "Google Calendar Sync",
            });
            if (ext.ok) movedFullDeadlines.push({ quoteId: upd.entityId, expiryIso: nextExpiryIso });
          } else if ((upd.entityType === "option" || upd.entityType === "contract") && upd.newStart) {
            updateQuoteScheduleLocal(upd.entityId, { data_evento: upd.newStart.slice(0, 10) });
          } else if (upd.entityType === "appointment" && upd.newStart) {
            const dataAppuntamento = upd.newStart.slice(0, 10);
            const orarioAppuntamento = upd.newStart.includes("T") ? upd.newStart.slice(11, 16) : undefined;
            updateAppointmentLocal(upd.entityId, {
              dataOra: upd.newStart.slice(0, 16),
              dataAppuntamento,
              ...(orarioAppuntamento ? { orarioAppuntamento } : {}),
            });
          }
        }

        const latestStore = getStore();
        latestStore.clients = res.mergedClients;
        saveStore(latestStore);

        cloudState.events = res.nextState.events;
        cloudState.clients = res.nextState.clients;
        cloudState.syncLinks = res.nextState.syncLinks;
        cloudState.anomalies = res.nextState.anomalies;
        cloudState.syncWindowMinIso = res.nextState.syncWindowMinIso;
        cloudState.manualOverrides = res.nextState.manualOverrides;

        for (const anomaly of res.newAnomalies) {
          logError(
            "EVENTI",
            "Google Calendar Sync",
            "EVENTO_MANCANTE_SU_GCAL",
            new Error(`Evento rimosso su Google Calendar: ${anomaly.summary}`),
            { entityType: anomaly.entityType, entityId: anomaly.entityId, gcalEventId: anomaly.gcalEventId }
          );
        }

        return res;
      });

      if (isSupabasePrimaryEnabled() && !outcomeReport.supabaseOk) {
        logError(
          "EVENTI",
          "Google Calendar Sync",
          "GCAL_FULL_WRITE_FALLITA",
          new Error(outcomeReport.supabaseErrors.join(" | ") || "Errore scrittura bootstrap su Supabase")
        );
        return {
          success: false,
          mode: "full",
          error: outcomeReport.supabaseErrors.join(" | ") || "persistenza_supabase_fallita",
        };
      }

      const outcome = outcomeReport.result;
      const requestedStartIso = pass === 0 && options?.timeMinOverride ? options.timeMinOverride.slice(0, 10) : undefined;
      const nextCrystallizedBeforeDate =
        requestedStartIso &&
        (!cursorMeta.crystallizedBeforeDate || requestedStartIso < cursorMeta.crystallizedBeforeDate)
          ? requestedStartIso
          : cursorMeta.crystallizedBeforeDate;

      await Promise.all([
        patchGCalStateMirrorLocalAndR2({
          upsertedEvents: [],
          upsertedClients: [],
          deletedGcalIds: [],
          syncTokens: bootstrapTokens,
          syncCursors: bootstrapCursors,
        }).catch(() => undefined),
        saveGCalSyncCursorMetaToSupabase({
          syncTokens: bootstrapTokens,
          syncCursors: bootstrapCursors,
          crystallizedBeforeDate: nextCrystallizedBeforeDate,
        }).catch(() => undefined),
        bumpCalendarRevisionInSupabase(now.toISOString()).catch(() => undefined),
        saveGCalAuthCloud({
          ...currentAuth,
          selected_calendars: calendars,
          access_token: tokenInfo.accessToken,
          expires_at: tokenInfo.expiresAt,
          sync_tokens: bootstrapTokens,
          sync_cursors: bootstrapCursors,
          last_synced_at: now.toISOString(),
        }),
      ]);

      try {
        const snapAppts = getStore().appointments || [];
        await crystallizeAppointmentsSnapshot(snapAppts).catch(() => undefined);
      } catch {
        // Non bloccante
      }

      invalidateDataCache();
      invalidateGCalProjectionCache();

      if (movedFullDeadlines.length > 0) {
        await syncMovedOptionDeadlineSlots(movedFullDeadlines).catch(() => undefined);
      }

      const anomaliesCount = (outcome.nextState.anomalies || []).filter((a) => !a.dismissed).length;
      const nowMs = Date.now();
      if (options?.force || anomaliesCount > 0 || nowMs - lastGCalSuccessLogAt >= GCAL_SUCCESS_LOG_THROTTLE_MS) {
        lastGCalSuccessLogAt = nowMs;
        logActivity({
          level: anomaliesCount > 0 ? "WARN" : "INFO",
          category: "EVENTI",
          actor: "Google Calendar Sync",
          action: "GCAL_SYNC_COMPLETATA",
          message: `Sync Google Calendar completa: ${outcome.nativeEventsCount} eventi (${calendars.length} calendari)${anomaliesCount > 0 ? ` · ${anomaliesCount} anomalie` : ""}`,
          metadata: {
            eventsCount: outcome.nativeEventsCount,
            calendars: calendars.map((c) => c.summary),
            anomaliesCount,
            forced: Boolean(options?.force),
          },
        });
      }

      if (pass === 0 && (await consumeGCalSyncDirty().catch(() => false))) {
        continue;
      }

      return {
        success: true,
        mode: "full",
        count: outcome.nativeEventsCount,
        anomaliesCount,
      };
    }
    return { success: false, error: "sync_loop_terminato" };
  } catch (err) {
    logError("EVENTI", "Google Calendar Sync", "GCAL_SYNC_ERRORE", err);
    return {
      success: false,
      error: err instanceof Error ? err.message : "errore_sync_google_calendar",
    };
  } finally {
    await releaseGCalSyncLock(lockOwner).catch(() => undefined);
  }
}

/** Auto-sync intelligente incrementale (default 15s di stale check). */
let bgGCalSyncInFlight: Promise<unknown> | null = null;

function launchBackgroundIncrementalSync() {
  if (!bgGCalSyncInFlight) {
    bgGCalSyncInFlight = syncGoogleCalendarLive()
      .catch((err) => {
        logError("EVENTI", "Google Calendar Sync", "GCAL_BG_SYNC_ERRORE", err);
        return { success: false };
      })
      .finally(() => {
        bgGCalSyncInFlight = null;
      });
  }
  return bgGCalSyncInFlight;
}

/**
 * Check incrementale sincrono con single-flight & throttle per `/api/calendario-window?live=1`:
 * - Se fresco (<= maxAgeMs) non chiama Google API ($0 quota).
 * - Se stale (> maxAgeMs) esegue una sola syncToken incrementale protetta da lock atomico.
 */
export async function syncGCalIncrementalFastIfStale(maxAgeMs: number = 15_000): Promise<{
  checked: boolean;
  synced: boolean;
  changedCount: number;
  lastSyncedAt: string | null;
}> {
  const auth = await getGCalAuthCloud();
  if (!auth.connected || !auth.refresh_token) {
    return { checked: false, synced: false, changedCount: 0, lastSyncedAt: auth.last_synced_at || null };
  }
  const lastMs = auth.last_synced_at ? new Date(auth.last_synced_at).getTime() : 0;
  const stale = !Number.isFinite(lastMs) || Date.now() - lastMs > maxAgeMs;
  if (!stale) {
    return { checked: false, synced: false, changedCount: 0, lastSyncedAt: auth.last_synced_at || null };
  }
  const res = (await Promise.race([
    launchBackgroundIncrementalSync(),
    new Promise<{ success: false; skipped: true }>((resolve) =>
      setTimeout(() => resolve({ success: false, skipped: true }), 8000)
    ),
  ])) as { success?: boolean; skipped?: boolean; count?: number };
  const freshAuth = await getGCalAuthCloud().catch(() => auth);
  return {
    checked: true,
    synced: Boolean(res?.success && !res?.skipped),
    changedCount: res?.success && !res?.skipped ? Number(res.count || 0) : 0,
    lastSyncedAt: freshAuth.last_synced_at || auth.last_synced_at || null,
  };
}

/**
 * Trigger ultra-leggero ($0 egress Supabase): controlla solo `getGCalAuthCloud()` su R2
 * e se sono passati > `maxAgeMs` (15s) avvia la sync incrementale in background con `after()`,
 * senza MAI rileggere l'intera tabella `gcal_events`.
 */
export async function triggerGCalIncrementalSyncIfStale(maxAgeMs: number = 15_000): Promise<{
  auth: GoogleCalendarAuth;
  triggered: boolean;
}> {
  const auth = await getGCalAuthCloud();
  if (!auth.connected || !auth.refresh_token) {
    return { auth, triggered: false };
  }
  const lastMs = auth.last_synced_at ? new Date(auth.last_synced_at).getTime() : 0;
  const stale = !Number.isFinite(lastMs) || Date.now() - lastMs > maxAgeMs;
  if (stale) {
    try {
      after(() => launchBackgroundIncrementalSync());
    } catch {
      void launchBackgroundIncrementalSync();
    }
    return { auth, triggered: true };
  }
  return { auth, triggered: false };
}

/**
 * Sincronizzazione automatica "stale-while-revalidate": se Google Calendar è connesso
 * e abbiamo già gli eventi salvati in cloud, restituisce subito la vista salvata (<50ms)
 * senza bloccare la navigazione e aggiorna in background se più vecchio di `maxAgeMs`.
 */
export async function ensureGCalFreshSync(maxAgeMs: number = 15_000): Promise<{
  synced: boolean;
  auth: GoogleCalendarAuth;
  state: GCalCloudSyncState;
}> {
  const [auth, state] = await Promise.all([getGCalAuthCloud(), getGCalSyncStateCloud()]);
  if (!auth.connected || !auth.refresh_token) {
    return { synced: false, auth, state };
  }

  const lastMs = auth.last_synced_at ? new Date(auth.last_synced_at).getTime() : 0;
  const stale = !Number.isFinite(lastMs) || Date.now() - lastMs > maxAgeMs;

  if (stale) {
    if (!state.events || state.events.length === 0) {
      await Promise.race([
        launchBackgroundIncrementalSync(),
        new Promise((resolve) => setTimeout(resolve, 4000)),
      ]);
      const [freshAuth, freshState] = await Promise.all([getGCalAuthCloud(), getGCalSyncStateCloud()]);
      return { synced: true, auth: freshAuth, state: freshState };
    }

    try {
      after(() => launchBackgroundIncrementalSync());
    } catch {
      void launchBackgroundIncrementalSync();
    }
  }

  return { synced: false, auth, state };
}

function defaultEventWindow(dateIso: string, turno?: string): { start: string; end: string } {
  const cleanDate = String(dateIso || "").slice(0, 10);
  const isCena = String(turno || "").toLowerCase() === "cena";
  const start = isCena ? `${cleanDate}T18:30:00+01:00` : `${cleanDate}T12:00:00+01:00`;
  const end = isCena ? `${cleanDate}T23:59:00+01:00` : `${cleanDate}T19:00:00+01:00`;
  return { start, end };
}

function resolveCalendarIdForTarget(
  auth: GoogleCalendarAuth,
  location?: string
): string {
  const cals = auth.selected_calendars || [];
  if (location === "villa_pagodina") {
    const pagodina = cals.find((c) => c.role === "villa_pagodina");
    if (pagodina) return pagodina.id;
  }
  const primary = cals.find((c) => c.primary || c.role === "tda");
  return primary?.id || auth.calendar_id || "primary";
}

/**
 * BLOCCO DI SOLA LETTURA VERSO GOOGLE CALENDAR (PRIORITÀ ASSOLUTA):
 * In fase di allineamento e test pre-demo, ogni scrittura/modifica/cancellazione
 * outbound verso Google Calendar è RIGOROSAMENTE BLOCCATA di default per proteggere
 * l'agenda reale di Roberto (`segreteriatda@gmail.com` + `Pagodina`).
 * La lettura/sync inbound (e i webhook push) restano attivi al 100%.
 * Per riabilitare la scrittura bidirezionale subito prima della demo live:
 * impostare `GCAL_WRITE_ENABLED=1` nelle env di Vercel / `.env.local`.
 */
export function isGCalWriteEnabled(): boolean {
  return process.env.GCAL_WRITE_ENABLED === "1" || process.env.NODE_ENV === "test";
}

/**
 * Crea o aggiorna un evento su Google Calendar collegandolo a un'entità del gestionale.
 * Fail-safe: non lancia mai eccezioni verso la UI/azioni admin se Google non è connesso.
 */
export async function upsertGCalEntityEvent(params: {
  entityType: ManagedGCalEntityType;
  entityId: string;
  summary: string;
  description?: string;
  startDateTime: string;
  endDateTime: string;
  colorId?: string;
  location?: string;
  migrateFromEntityKey?: string;
  extraPrivateProps?: Record<string, string>;
  targetCalendarIdOverride?: string;
  useOptionsWriteFlag?: boolean;
}): Promise<{ synced: boolean; skipped?: boolean; readOnlyLocked?: boolean; gcalEventId?: string; error?: string }> {
  try {
    if (isDemoEntity({ id: params.entityId, summary: params.summary })) {
      logActivity({
        category: "EVENTI",
        actor: "Google Calendar Guard",
        action: "GCAL_DEMO_ISOLATED",
        message: `Scrittura outbound bloccata (entità demo isolata): ${params.entityType}:${params.entityId}`,
      });
      return { synced: false, skipped: true, readOnlyLocked: true };
    }
    const isOptionEntity =
      Boolean(params.useOptionsWriteFlag) ||
      params.entityType === "option_deadline" ||
      params.entityType === "option_slot";
    if (isOptionEntity) {
      if (!isGCalOptionsWriteEnabled()) {
        logActivity({
          category: "EVENTI",
          actor: "Google Calendar Options Guard",
          action: "GCAL_OPTIONS_DRY_RUN_BLOCKED",
          message: `Dry-Run (GCAL_OPTIONS_WRITE_ENABLED=0): ${params.entityType}:${params.entityId} — ${params.summary}`,
        });
        return { synced: false, skipped: true, readOnlyLocked: true };
      }
    } else if (!isGCalWriteEnabled()) {
      logActivity({
        category: "EVENTI",
        actor: "Google Calendar Guard",
        action: "GCAL_READ_ONLY_BLOCKED",
        message: `Scrittura outbound bloccata (modalità sola lettura): ${params.entityType}:${params.entityId} — ${params.summary}`,
      });
      return { synced: false, skipped: true, readOnlyLocked: true };
    }
    const auth = await getGCalAuthCloud();
    if (!auth.connected || !auth.refresh_token) {
      return { synced: false, skipped: true };
    }
    const tokenInfo = await getValidGCalAccessToken(auth);
    if (!tokenInfo) {
      return { synced: false, error: "token_non_valido" };
    }

    const linkKey = `${params.entityType}:${params.entityId}`;
    const cloudState = await getGCalSyncStateCloud();
    let existingLink = cloudState.syncLinks[linkKey];
    if (!existingLink && params.migrateFromEntityKey) {
      existingLink = cloudState.syncLinks[params.migrateFromEntityKey];
    }

    const resolvedBaseCal =
      params.targetCalendarIdOverride ||
      existingLink?.calendarId ||
      resolveCalendarIdForTarget(auth, params.location);
    const calendarId = isOptionEntity
      ? getGCalOptionsTargetCalendarId(resolvedBaseCal)
      : resolvedBaseCal;
    const payloadHash = hashPayload({
      summary: params.summary,
      start: params.startDateTime,
      end: params.endDateTime,
      description: params.description,
    });

    const gcalBody: Record<string, any> = {
      summary: params.summary,
      description: params.description || "",
      start: params.startDateTime.includes("T")
        ? { dateTime: params.startDateTime, timeZone: "Europe/Rome" }
        : { date: params.startDateTime.slice(0, 10) },
      end: params.endDateTime.includes("T")
        ? { dateTime: params.endDateTime, timeZone: "Europe/Rome" }
        : { date: params.endDateTime.slice(0, 10) },
      ...(params.colorId ? { colorId: params.colorId } : {}),
      extendedProperties: {
        private: {
          ...(params.extraPrivateProps || {}),
          tdaSource: "ecosistema-tda",
          tdaEntityType: params.entityType,
          tdaEntityId: params.entityId,
          tdaHash: payloadHash,
        },
      },
    };

    let resultEvent: GoogleCalendarApiEvent | null = null;
    if (existingLink?.gcalEventId && existingLink.calendarId === calendarId) {
      const patchRes = await fetch(
        `${GOOGLE_CALENDAR_API_BASE}/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(existingLink.gcalEventId)}`,
        {
          method: "PATCH",
          headers: {
            Authorization: `Bearer ${tokenInfo.accessToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(gcalBody),
        }
      );
      if (patchRes.ok) {
        resultEvent = (await patchRes.json()) as GoogleCalendarApiEvent;
      } else if (patchRes.status !== 404 && patchRes.status !== 410) {
        return { synced: false, error: `gcal_patch_${patchRes.status}` };
      }
    }

    if (!resultEvent) {
      const postRes = await fetch(
        `${GOOGLE_CALENDAR_API_BASE}/calendars/${encodeURIComponent(calendarId)}/events`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${tokenInfo.accessToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(gcalBody),
        }
      );
      if (!postRes.ok) {
        return { synced: false, error: `gcal_post_${postRes.status}` };
      }
      resultEvent = (await postRes.json()) as GoogleCalendarApiEvent;
    }

    const gcalEventId = String(resultEvent.id || existingLink?.gcalEventId || "");
    const nowIso = new Date().toISOString();

    await mutateGCalSyncStateCloud((state) => {
      if (params.migrateFromEntityKey && params.migrateFromEntityKey !== linkKey) {
        delete state.syncLinks[params.migrateFromEntityKey];
      }
      state.syncLinks[linkKey] = {
        entityType: params.entityType,
        entityId: params.entityId,
        calendarId,
        gcalEventId,
        lastHash: payloadHash,
        lastSyncedAt: nowIso,
        lastGcalUpdated: resultEvent?.updated || nowIso,
        summary: params.summary,
        start: params.startDateTime,
      };
      // Rimuove eventuali anomalie pregresse per questa entità ora risincronizzata
      state.anomalies = (state.anomalies || []).filter(
        (a) => !(a.entityType === params.entityType && a.entityId === params.entityId)
      );
    });

    return { synced: true, gcalEventId };
  } catch (err: any) {
    console.warn("[upsertGCalEntityEvent] avviso non bloccante:", err?.message || err);
    return { synced: false, error: err?.message || "errore_outbound" };
  }
}

/**
 * Elimina l'evento collegato su Google Calendar quando l'entità viene rilasciata/annullata.
 * Per qualsiasi entità opzione ("option", "option_deadline", "option_slot"):
 *  - richiede `GCAL_OPTIONS_WRITE_ENABLED=1`
 *  - esegue prima un GET live su Google Calendar + Hard Gate `isSafeToDeleteAsOptionOnGCal` (fail-closed)
 */
export async function deleteEntityFromGCal(
  entityType: ManagedGCalEntityType,
  entityId: string,
  options?: { reason?: "expired" | "confirmed" | "released"; todayIso?: string }
): Promise<{ deleted: boolean; skipped?: boolean; readOnlyLocked?: boolean; blockedReason?: string }> {
  try {
    if (isDemoEntity({ id: entityId })) {
      return { deleted: false, skipped: true, readOnlyLocked: true };
    }
    const isOptionType =
      entityType === "option" || entityType === "option_deadline" || entityType === "option_slot";
    if (isOptionType) {
      if (!isGCalOptionsWriteEnabled()) {
        logActivity({
          category: "EVENTI",
          actor: "Google Calendar Options Guard",
          action: "GCAL_OPTIONS_DRY_RUN_BLOCKED",
          message: `Dry-Run cancellazione opzione bloccata (GCAL_OPTIONS_WRITE_ENABLED=0): ${entityType}:${entityId}`,
        });
        return { deleted: false, skipped: true, readOnlyLocked: true };
      }
    } else if (!isGCalWriteEnabled()) {
      logActivity({
        category: "EVENTI",
        actor: "Google Calendar Guard",
        action: "GCAL_READ_ONLY_BLOCKED",
        message: `Cancellazione outbound bloccata (modalità sola lettura): ${entityType}:${entityId}`,
      });
      return { deleted: false, skipped: true, readOnlyLocked: true };
    }
    const auth = await getGCalAuthCloud();
    const linkKey = `${entityType}:${entityId}`;
    const state = await getGCalSyncStateCloud();
    const link = state.syncLinks[linkKey];

    if (auth.connected && auth.refresh_token && link?.gcalEventId) {
      const tokenInfo = await getValidGCalAccessToken(auth);
      if (!tokenInfo) {
        return { deleted: false, skipped: true, blockedReason: "token_non_valido" };
      }
      if (isOptionType) {
        const expectedCal = getGCalOptionsTargetCalendarId(link.calendarId);
        if (process.env.GCAL_OPTIONS_TARGET_CALENDAR_ID && link.calendarId !== expectedCal) {
          logActivity({
            level: "WARN",
            category: "EVENTI",
            actor: "Google Calendar Hard Gate",
            action: "GCAL_OPTION_DELETE_BLOCKED",
            message: `Hard Gate: link calendar (${link.calendarId}) fuori dal target calendario test (${expectedCal})`,
          });
          return { deleted: false, skipped: true, readOnlyLocked: true, blockedReason: "calendar_outside_target_override" };
        }
        const eventUrl = `${GOOGLE_CALENDAR_API_BASE}/calendars/${encodeURIComponent(expectedCal)}/events/${encodeURIComponent(link.gcalEventId)}`;
        const getRes = await fetch(eventUrl, {
          method: "GET",
          headers: { Authorization: `Bearer ${tokenInfo.accessToken}` },
        });
        if (getRes.status !== 404 && getRes.status !== 410) {
          if (!getRes.ok) {
            logError(
              "EVENTI",
              "Google Calendar Hard Gate",
              "GCAL_OPTION_DELETE_GET_FAILED",
              new Error(`HTTP ${getRes.status} su ${linkKey}`)
            );
            return { deleted: false, skipped: true, readOnlyLocked: true, blockedReason: `live_get_http_${getRes.status}` };
          }
          const liveEvent = (await getRes.json()) as GoogleCalendarApiEvent;
          const verdict = isSafeToDeleteAsOptionOnGCal(
            {
              summary: liveEvent.summary,
              extendedProperties: liveEvent.extendedProperties,
              startDateIso: liveEvent.start?.date || liveEvent.start?.dateTime || "",
            },
            {
              todayIso: options?.todayIso || new Date().toISOString().slice(0, 10),
              reason: options?.reason || "released",
            }
          );
          if (!verdict.allowed) {
            logActivity({
              level: "WARN",
              category: "EVENTI",
              actor: "Google Calendar Hard Gate",
              action: "GCAL_OPTION_DELETE_BLOCKED",
              message: `Hard Gate anti-cancellazione: bloccata DELETE su ${linkKey} (${verdict.reason}) — "${liveEvent.summary || ""}"`,
              metadata: { entityType, entityId, gcalEventId: link.gcalEventId, reason: verdict.reason },
            });
            return { deleted: false, skipped: true, readOnlyLocked: true, blockedReason: verdict.reason };
          }
          const delRes = await fetch(eventUrl, {
            method: "DELETE",
            headers: { Authorization: `Bearer ${tokenInfo.accessToken}` },
          });
          if (!delRes.ok && delRes.status !== 404 && delRes.status !== 410) {
            return { deleted: false, skipped: true, blockedReason: `gcal_delete_${delRes.status}` };
          }
        }
      } else {
        await fetch(
          `${GOOGLE_CALENDAR_API_BASE}/calendars/${encodeURIComponent(link.calendarId)}/events/${encodeURIComponent(link.gcalEventId)}`,
          {
            method: "DELETE",
            headers: { Authorization: `Bearer ${tokenInfo.accessToken}` },
          }
        ).catch(() => undefined);
      }
    }

    await mutateGCalSyncStateCloud((s) => {
      delete s.syncLinks[linkKey];
      if (isOptionType && link?.gcalEventId) {
        s.events = (s.events || []).filter(
          (e) => e.gcal_id !== link.gcalEventId && e.id !== `gcal-${link.gcalEventId}`
        );
      }
      s.anomalies = (s.anomalies || []).filter(
        (a) => !(a.entityType === entityType && a.entityId === entityId)
      );
    });

    return { deleted: true };
  } catch (err: any) {
    return { deleted: false, blockedReason: err?.message || "delete_error" };
  }
}

/**
 * Elimina un evento grezzo `Scadenza opzione` su Google Calendar SOLO dopo GET live + verifica Hard Gate.
 * Fail-closed: qualsiasi errore o titolo non conforme blocca la DELETE sul calendario di Roberto.
 */
export async function deleteRawGCalOptionDeadlineIfSafe(params: {
  calendarId: string;
  gcalEventId: string;
  reason: "expired" | "confirmed" | "released";
  todayIso?: string;
}): Promise<{ deleted: boolean; skipped?: boolean; readOnlyLocked?: boolean; blockedReason?: string }> {
  try {
    if (!params.gcalEventId || isDemoEntity({ id: params.gcalEventId })) {
      return { deleted: false, skipped: true, readOnlyLocked: true, blockedReason: "demo_or_empty" };
    }
    if (!isGCalOptionsWriteEnabled()) {
      logActivity({
        category: "EVENTI",
        actor: "Google Calendar Options Guard",
        action: "GCAL_OPTIONS_DRY_RUN_BLOCKED",
        message: `Dry-Run rimozione scadenza grezza bloccata: ${params.gcalEventId}`,
      });
      return { deleted: false, skipped: true, readOnlyLocked: true, blockedReason: "dry_run" };
    }

    const expectedCal = getGCalOptionsTargetCalendarId(params.calendarId || "primary");
    if (process.env.GCAL_OPTIONS_TARGET_CALENDAR_ID && params.calendarId && params.calendarId !== expectedCal) {
      return {
        deleted: false,
        skipped: true,
        readOnlyLocked: true,
        blockedReason: "calendar_outside_target_override",
      };
    }

    const auth = await getGCalAuthCloud();
    if (!auth.connected || !auth.refresh_token) {
      return { deleted: false, skipped: true, blockedReason: "gcal_not_connected" };
    }
    const tokenInfo = await getValidGCalAccessToken(auth);
    if (!tokenInfo) {
      return { deleted: false, skipped: true, blockedReason: "token_non_valido" };
    }

    const eventUrl = `${GOOGLE_CALENDAR_API_BASE}/calendars/${encodeURIComponent(expectedCal)}/events/${encodeURIComponent(params.gcalEventId)}`;
    const getRes = await fetch(eventUrl, {
      method: "GET",
      headers: { Authorization: `Bearer ${tokenInfo.accessToken}` },
    });
    if (getRes.status !== 404 && getRes.status !== 410) {
      if (!getRes.ok) {
        logError(
          "EVENTI",
          "Google Calendar Hard Gate",
          "GCAL_OPTION_DELETE_GET_FAILED",
          new Error(`HTTP ${getRes.status} su ${params.gcalEventId}`)
        );
        return { deleted: false, skipped: true, readOnlyLocked: true, blockedReason: `live_get_http_${getRes.status}` };
      }
      const liveEvent = (await getRes.json()) as GoogleCalendarApiEvent;
      const verdict = isSafeToDeleteAsOptionOnGCal(
        {
          summary: liveEvent.summary,
          extendedProperties: liveEvent.extendedProperties,
          startDateIso: liveEvent.start?.date || liveEvent.start?.dateTime || "",
        },
        {
          todayIso: params.todayIso || new Date().toISOString().slice(0, 10),
          reason: params.reason,
        }
      );
      if (!verdict.allowed) {
        logActivity({
          level: "WARN",
          category: "EVENTI",
          actor: "Google Calendar Hard Gate",
          action: "GCAL_OPTION_DELETE_BLOCKED",
          message: `Hard Gate anti-cancellazione: bloccata DELETE raw ${params.gcalEventId} (${verdict.reason}) — "${liveEvent.summary || ""}"`,
          metadata: { gcalEventId: params.gcalEventId, reason: verdict.reason },
        });
        return { deleted: false, skipped: true, readOnlyLocked: true, blockedReason: verdict.reason };
      }
      const delRes = await fetch(eventUrl, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${tokenInfo.accessToken}` },
      });
      if (!delRes.ok && delRes.status !== 404 && delRes.status !== 410) {
        return { deleted: false, skipped: true, blockedReason: `gcal_delete_${delRes.status}` };
      }
    }

    await mutateGCalSyncStateCloud((s) => {
      s.events = (s.events || []).filter(
        (e) => e.gcal_id !== params.gcalEventId && e.id !== `gcal-${params.gcalEventId}`
      );
      for (const [lk, lv] of Object.entries(s.syncLinks || {})) {
        if (lv?.gcalEventId === params.gcalEventId) delete s.syncLinks[lk];
      }
    });

    return { deleted: true };
  } catch (err: any) {
    return { deleted: false, skipped: true, blockedReason: err?.message || "raw_delete_error" };
  }
}

/** Quando Roberto sposta `option_deadline` su Google Calendar, riallinea lo slot `option_slot` collegato. */
export async function syncMovedOptionDeadlineSlots(
  moved: Array<{ quoteId: string; expiryIso: string }>
): Promise<number> {
  if (!moved.length) return 0;
  const store = getStore();
  let updatedCount = 0;

  for (const item of moved) {
    const q = (store.quotes || []).find((x: any) => String(x?.id || "") === item.quoteId);
    if (!q || !q.data_evento) continue;
    const client = (store.clients || []).find((c: any) => c.id === q.client_id);
    const clientName =
      [client?.nome, client?.cognome].filter(Boolean).join(" ").trim() ||
      String(q.note_aggiuntive || "").trim() ||
      "Cliente Opzione";
    const pairs = buildOptionGCalPairPayloads({
      optionId: String(q.id),
      clientName,
      telefono: client?.telefono,
      email: client?.email,
      targetEventDate: String(q.data_evento).slice(0, 10),
      expiryDate: String(q.opzione_scadenza || item.expiryIso).slice(0, 10),
      turno: q.turno || "pranzo",
      formula: q.location_richiesta || "esclusiva",
      note: q.note_aggiuntive,
    });
    const res = await upsertGCalEntityEvent({
      ...pairs.slotPayload,
      useOptionsWriteFlag: true,
    });
    if (res.synced) updatedCount++;
  }

  return updatedCount;
}

function addDaysIsoLocal(isoDate: string, days: number): string {
  const ms = Date.parse(`${isoDate.slice(0, 10)}T12:00:00Z`);
  if (!Number.isFinite(ms)) return isoDate.slice(0, 10);
  return new Date(ms + days * 86_400_000).toISOString().slice(0, 10);
}

/**
 * Push a doppia presenza dell'opzione verso Google Calendar (Voce A Scadenza + Voce B Slot Evento in Viola,
 * MAI prefissata con `?`). Rispetta il flag dedicato `GCAL_OPTIONS_WRITE_ENABLED`.
 */
export async function pushQuickOptionToGCal(option: {
  quoteId: string;
  nome: string;
  cognome?: string;
  telefono?: string;
  email?: string;
  dataEvento: string;
  turno?: string;
  formula?: string;
  note?: string;
  scadenzaGiorni?: number;
  scadenzaData?: string;
  opzioneScadenza?: string;
  createdAt?: string;
}) {
  const fullName = [option.nome, option.cognome].filter(Boolean).join(" ").trim() || "Cliente Opzione";
  if (isDemoEntity({ id: option.quoteId, summary: fullName })) {
    logActivity({
      category: "EVENTI",
      actor: "Google Calendar Guard",
      action: "GCAL_DEMO_ISOLATED",
      message: `Scrittura outbound opzione bloccata (entità demo isolata): ${option.quoteId}`,
    });
    return { synced: false, skipped: true, readOnlyLocked: true };
  }

  const baseDateIso = String(option.createdAt || new Date().toISOString()).slice(0, 10);
  const rawExpiry = String(option.opzioneScadenza || option.scadenzaData || "").trim().slice(0, 10);
  const expiryIso = /^\d{4}-\d{2}-\d{2}$/.test(rawExpiry)
    ? rawExpiry
    : addDaysIsoLocal(baseDateIso, Math.max(1, Number(option.scadenzaGiorni || 7)));

  const { deadlinePayload, slotPayload } = buildOptionGCalPairPayloads({
    optionId: option.quoteId,
    clientName: fullName,
    telefono: option.telefono,
    email: option.email,
    targetEventDate: String(option.dataEvento || "").slice(0, 10),
    expiryDate: expiryIso,
    turno: option.turno || "pranzo",
    formula: option.formula || "esclusiva",
    note: option.note,
  });

  if (!isGCalOptionsWriteEnabled()) {
    logActivity({
      category: "EVENTI",
      actor: "Google Calendar Options Guard",
      action: "GCAL_OPTIONS_DRY_RUN_BLOCKED",
      message: `Dry-Run doppia presenza opzione (non scritta su GCal): "${deadlinePayload.summary}" + "${slotPayload.summary}"`,
    });
    return {
      synced: false,
      skipped: true,
      readOnlyLocked: true,
      dryRun: true,
      deadline: deadlinePayload,
      slot: slotPayload,
    };
  }

  const [deadlineRes, slotRes] = await Promise.all([
    upsertGCalEntityEvent({ ...deadlinePayload, useOptionsWriteFlag: true }),
    upsertGCalEntityEvent({ ...slotPayload, useOptionsWriteFlag: true }),
  ]);

  return {
    synced: Boolean(deadlineRes.synced || slotRes.synced),
    skipped: Boolean(deadlineRes.skipped && slotRes.skipped),
    readOnlyLocked: Boolean(deadlineRes.readOnlyLocked && slotRes.readOnlyLocked),
    deadlineGcalId: deadlineRes.gcalEventId,
    slotGcalId: slotRes.gcalEventId,
    deadline: deadlinePayload,
    slot: slotPayload,
    error: deadlineRes.error || slotRes.error,
  };
}

/** Push di un contratto (in attesa `?` oppure controfirmato/confermato senza `?`) su Google Calendar. */
export async function pushContractToGCal(contract: {
  quoteId: string;
  nome: string;
  cognome?: string;
  telefono?: string;
  email?: string;
  tipoEvento: string;
  dataEvento: string;
  turno?: string;
  tipoEsclusiva?: string;
  spaziRiservati?: string[];
  status: "pending" | "in_attesa_controfirma" | "firmato";
  opzioneDaConvertireId?: string;
  note?: string;
}) {
  if (!contract.dataEvento) return { synced: false, skipped: true };
  const { start, end } = defaultEventWindow(contract.dataEvento, contract.turno);
  const fullName = [contract.nome, contract.cognome].filter(Boolean).join(" ").trim();
  const isConfirmed = contract.status === "firmato";
  const prefix = isConfirmed ? "" : "? ";
  const tipoLabel = contract.tipoEvento === "wedding" ? "Matrimonio" : "Evento";
  const spaziLabel =
    contract.spaziRiservati && contract.spaziRiservati.length > 0
      ? contract.spaziRiservati.join(", ")
      : contract.tipoEsclusiva === "esclusiva"
        ? "Esclusiva"
        : "Semi-esclusiva";

  const summary = `${prefix}${tipoLabel} ${fullName}${contract.telefono ? ` - ${contract.telefono}` : ""} (${spaziLabel})`;
  const description = [
    `Stato contratto: ${isConfirmed ? "CONFERMATO / CONTROFIRMATO" : "In attesa di firma/controfirma"}`,
    `Turno: ${contract.turno || "pranzo"} · Formula: ${spaziLabel}`,
    contract.email ? `Email: ${contract.email}` : "",
    contract.note ? `Note: ${contract.note}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const contractPush = await upsertGCalEntityEvent({
    entityType: "contract",
    entityId: contract.quoteId,
    summary,
    description,
    startDateTime: start,
    endDateTime: end,
    colorId: isConfirmed ? "10" : "5", // Verde (Basil) se firmato, Giallo/Ambra se pending
    migrateFromEntityKey: contract.opzioneDaConvertireId
      ? `option:${contract.opzioneDaConvertireId}`
      : undefined,
  });
  if (contractPush.synced && contract.opzioneDaConvertireId && isGCalOptionsWriteEnabled()) {
    await Promise.allSettled([
      deleteEntityFromGCal("option_deadline", contract.opzioneDaConvertireId, { reason: "confirmed" }),
      deleteEntityFromGCal("option_slot", contract.opzioneDaConvertireId, { reason: "confirmed" }),
    ]);
  }
  return contractPush;
}

/** Push di un appuntamento / visita in struttura verso Google Calendar. */
export async function pushAppointmentToGCal(appointment: Appointment) {
  if (appointment.stato === "annullato") {
    return deleteEntityFromGCal("appointment", appointment.id);
  }
  const datePart = String(appointment.dataAppuntamento || "").slice(0, 10);
  if (!datePart) return { synced: false, skipped: true };

  const timePart = /^\d{2}:\d{2}$/.test(appointment.orarioAppuntamento || "")
    ? appointment.orarioAppuntamento
    : "11:00";
  const startDateTime = `${datePart}T${timePart}:00+01:00`;
  const [hh, mm] = timePart.split(":").map(Number);
  const endHour = String(Math.min(23, (hh || 11) + 1)).padStart(2, "0");
  const endDateTime = `${datePart}T${endHour}:${String(mm || 0).padStart(2, "0")}:00+01:00`;

  const fullName = [appointment.nome, appointment.cognome].filter(Boolean).join(" ").trim();
  const partner = [appointment.partnerNome, appointment.partnerCognome].filter(Boolean).join(" ").trim();
  const titleName = partner ? `${fullName} & ${partner}` : fullName;

  const summary = `Appuntamento ${appointment.tipo === "wedding" ? "Sposi" : "Evento"} ${titleName}${appointment.telefono ? ` - ${appointment.telefono}` : ""}`;
  const description = [
    `Visita in Villa (${appointment.stato})`,
    appointment.email ? `Email: ${appointment.email}` : "",
    appointment.dataEventoPresunta ? `Data evento presunta: ${appointment.dataEventoPresunta}` : "",
    appointment.note ? `Note: ${appointment.note}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  return upsertGCalEntityEvent({
    entityType: "appointment",
    entityId: appointment.id,
    summary,
    description,
    startDateTime,
    endDateTime,
    colorId: "9", // Blu Mirtillo per visite
  });
}

/** Creazione diretta di un evento manuale su Google Calendar dall'admin. */
export async function pushAdminManualGCalEvent(
  input: ParsedGCalEventInput
): Promise<GoogleCalendarEvent> {
  const parsed = parseGCalEvent(input);
  if (!isGCalWriteEnabled()) {
    logActivity({
      category: "EVENTI",
      actor: "Google Calendar Guard",
      action: "GCAL_READ_ONLY_BLOCKED",
      message: `Creazione manuale su Google Calendar bloccata (modalità sola lettura): ${input.summary}`,
    });
    return parsed;
  }
  const auth = await getGCalAuthCloud();

  if (auth.connected && auth.refresh_token) {
    const tokenInfo = await getValidGCalAccessToken(auth);
    if (tokenInfo) {
      const calendarId = resolveCalendarIdForTarget(auth, parsed.location);
      const start = input.start;
      const end = input.end || input.start;
      const res = await fetch(
        `${GOOGLE_CALENDAR_API_BASE}/calendars/${encodeURIComponent(calendarId)}/events`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${tokenInfo.accessToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            summary: input.summary,
            description: input.description || "",
            start: start.includes("T") ? { dateTime: start, timeZone: "Europe/Rome" } : { date: start.slice(0, 10) },
            end: end.includes("T") ? { dateTime: end, timeZone: "Europe/Rome" } : { date: end.slice(0, 10) },
          }),
        }
      );
      if (res.ok) {
        const created = (await res.json()) as GoogleCalendarApiEvent;
        if (created.id) {
          parsed.gcal_id = created.id;
          parsed.id = `gcal-${created.id}`;
          parsed.calendar_id = calendarId;
        }
      }
    }
  }

  await mutateGCalSyncStateCloud((state) => {
    state.events.push(parsed);
  });

  return parsed;
}

/** Eliminazione evento su Google Calendar + stato cloud/locale. */
export async function deleteGCalEventById(eventId: string): Promise<void> {
  if (!isGCalWriteEnabled()) {
    logActivity({
      category: "EVENTI",
      actor: "Google Calendar Guard",
      action: "GCAL_READ_ONLY_BLOCKED",
      message: `Eliminazione su Google Calendar bloccata (modalità sola lettura): ${eventId}`,
    });
    return;
  }
  const state = await getGCalSyncStateCloud();
  const target = state.events.find((e) => e.id === eventId || e.gcal_id === eventId);

  const auth = await getGCalAuthCloud();
  if (auth.connected && auth.refresh_token && target?.gcal_id) {
    const tokenInfo = await getValidGCalAccessToken(auth);
    if (tokenInfo) {
      const calendarId = target.calendar_id || resolveCalendarIdForTarget(auth, target.location);
      await fetch(
        `${GOOGLE_CALENDAR_API_BASE}/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(target.gcal_id)}`,
        {
          method: "DELETE",
          headers: { Authorization: `Bearer ${tokenInfo.accessToken}` },
        }
      ).catch(() => undefined);
    }
  }

  await mutateGCalSyncStateCloud((s) => {
    s.events = s.events.filter((e) => e.id !== eventId && e.gcal_id !== eventId);
  });
}

/** Registra i canali Google Push Webhook (watch) sui calendari selezionati (solo su HTTPS pubblico). */
export async function registerGCalWatchChannels(origin: string): Promise<{
  registered: number;
  skipped?: boolean;
}> {
  if (!origin.startsWith("https://")) {
    return { registered: 0, skipped: true };
  }

  const auth = await getGCalAuthCloud();
  if (!auth.connected || !auth.refresh_token) {
    return { registered: 0, skipped: true };
  }
  const tokenInfo = await getValidGCalAccessToken(auth);
  if (!tokenInfo) return { registered: 0 };

  const calendars =
    auth.selected_calendars && auth.selected_calendars.length > 0
      ? auth.selected_calendars
      : [{ id: "primary", summary: "La Terra degli Aranci", role: "tda" as const, primary: true }];
  const webhookToken = auth.webhook_token || crypto.randomBytes(24).toString("hex");
  const channels: NonNullable<GoogleCalendarAuth["webhook_channels"]> = [];

  for (const cal of calendars) {
    try {
      const channelId = crypto.randomUUID();
      const res = await fetch(
        `${GOOGLE_CALENDAR_API_BASE}/calendars/${encodeURIComponent(cal.id)}/events/watch`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${tokenInfo.accessToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            id: channelId,
            type: "web_hook",
            address: `${origin.replace(/\/+$/, "")}/api/gcal/webhook`,
            token: webhookToken,
          }),
        }
      );
      if (res.ok) {
        const data = (await res.json()) as {
          id?: string;
          resourceId?: string;
          expiration?: string;
        };
        channels.push({
          calendarId: cal.id,
          channelId: data.id || channelId,
          resourceId: String(data.resourceId || ""),
          expiration: Number(data.expiration || Date.now() + 6 * 24 * 60 * 60 * 1000),
        });
      }
    } catch {
      // Non bloccante se il dominio non è ancora verificato per push notifications
    }
  }

  await saveGCalAuthCloud({
    ...auth,
    webhook_token: webhookToken,
    webhook_channels: channels,
  });

  logActivity({
    category: "EVENTI",
    actor: "Google Calendar Watch",
    action: "WEBHOOK_ATTIVATI",
    message: `Registrati ${channels.length} canali push Google Calendar`,
  });

  return { registered: channels.length };
}

/** Ferma eventuali canali push Google Calendar attivi (usato alla disconnessione). */
export async function stopGCalWatchChannels(): Promise<void> {
  const auth = await getGCalAuthCloud();
  const channels = auth.webhook_channels || [];
  if (channels.length === 0) return;

  const tokenInfo = await getValidGCalAccessToken(auth);
  if (!tokenInfo) return;

  for (const ch of channels) {
    if (!ch.channelId || !ch.resourceId) continue;
    await fetch(`${GOOGLE_CALENDAR_API_BASE}/channels/stop`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokenInfo.accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ id: ch.channelId, resourceId: ch.resourceId }),
    }).catch(() => undefined);
  }
}

/** Rinnova i canali webhook Google Calendar che scadono entro 48 ore. */
export async function renewExpiringGCalWatchChannels(origin: string): Promise<void> {
  const auth = await getGCalAuthCloud();
  if (!auth.connected || !origin.startsWith("https://")) return;

  const channels = auth.webhook_channels || [];
  const threshold = Date.now() + 48 * 60 * 60 * 1000;
  const needsRenewal =
    channels.length === 0 || channels.some((c) => !c.expiration || c.expiration < threshold);

  if (needsRenewal) {
    await registerGCalWatchChannels(origin);
  }
}
