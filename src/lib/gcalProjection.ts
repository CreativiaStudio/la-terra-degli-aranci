import { getGCalSyncStateCloud, type GCalCloudSyncState } from "./gcalCloudStore";
import type { Appointment, GoogleCalendarEvent } from "./localDb";
import { normalizePhoneNumber } from "./calendarSyncEngine";
import {
  DEFAULT_UNKNOWN_CLIENT_NAME,
  extractNameFromEmail,
  formatClientCode,
  formatEventCode,
  isUnknownOrDirtyClientName,
  parseSmartGCalEvent,
  splitCleanClientName,
} from "./gcalSmartParser";

/** Cache in memoria breve (30s) per evitare decifrazioni R2 ripetute durante la navigazione. */
let cachedGCalState: { data: GCalCloudSyncState; fetchedAt: number } | null = null;
const GCAL_PROJECTION_TTL_MS = 30_000;

export async function getGCalStateCached(force = false): Promise<GCalCloudSyncState | null> {
  const now = Date.now();
  if (!force && cachedGCalState && now - cachedGCalState.fetchedAt < GCAL_PROJECTION_TTL_MS) {
    return cachedGCalState.data;
  }
  try {
    const state = await getGCalSyncStateCloud();
    cachedGCalState = { data: state, fetchedAt: now };
    return state;
  } catch {
    return cachedGCalState?.data || null;
  }
}

export function invalidateGCalProjectionCache(): void {
  cachedGCalState = null;
}

function isoDatePart(raw?: string): string {
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(raw || "").trim());
  return m ? m[1] : "";
}

function isoTimePart(raw?: string): string {
  const m = /T(\d{2}:\d{2})/.exec(String(raw || "").trim());
  return m ? m[1] : "11:00";
}

function inferTurnoFromStart(raw?: string): "pranzo" | "cena" {
  const m = /T(\d{2}):/.exec(String(raw || "").trim());
  if (!m) return "pranzo";
  const hour = Number(m[1]);
  return hour >= 16 ? "cena" : "pranzo";
}

function resolveCleanNameForEvent(
  ev: GoogleCalendarEvent,
  linkedClient?: any
): {
  nome: string;
  cognome: string;
  partnerNome?: string;
  displayName: string;
  sottoTipo: string;
  isWedding: boolean;
  contractCode?: string;
  ospiti?: number;
  dataEventoPresunta?: string;
  modalitaAppuntamento?: string;
  accontoNota?: string;
  ritoNota?: string;
  notePulite?: string;
} {
  const smart = parseSmartGCalEvent({
    summary: ev.summary || "",
    description: ev.description || "",
    start: ev.start,
    end: ev.end,
    location: ev.location,
    email: ev.client_email,
    calendarName: ev.calendar_name,
    calendarRole: ev.location === "villa_pagodina" || /pagodina/i.test(ev.calendar_name || "") ? "villa_pagodina" : "tda",
  });

  const linkedFull = linkedClient
    ? [linkedClient.nome, linkedClient.cognome].filter(Boolean).join(" ").trim()
    : "";
  const linkedPartner = String(
    linkedClient?.partner || linkedClient?.sposera_nome || linkedClient?.partnerNome || ""
  ).trim();

  let chosenName = "";
  let chosenCognome = "";
  let chosenPartner: string | undefined;
  let displayName = DEFAULT_UNKNOWN_CLIENT_NAME;

  if (linkedFull && !isUnknownOrDirtyClientName(linkedFull)) {
    chosenName = String(linkedClient.nome || "").trim();
    chosenCognome = String(linkedClient.cognome || "").trim();
    chosenPartner = linkedPartner || undefined;
    displayName = chosenPartner ? `${linkedFull} & ${chosenPartner}` : linkedFull;
  } else if (ev.client_nome && !isUnknownOrDirtyClientName(ev.client_nome)) {
    const sp = splitCleanClientName(ev.client_nome);
    chosenName = sp.nome;
    chosenCognome = ev.client_cognome || sp.cognome;
    chosenPartner = ev.client_partner || sp.partner;
    displayName = sp.displayName;
  } else {
    chosenName = smart.client_nome || DEFAULT_UNKNOWN_CLIENT_NAME;
    chosenCognome = smart.client_cognome || "";
    chosenPartner = smart.client_partner;
    displayName = smart.client_display_name || DEFAULT_UNKNOWN_CLIENT_NAME;
  }

  return {
    nome: chosenName || DEFAULT_UNKNOWN_CLIENT_NAME,
    cognome: chosenCognome,
    partnerNome: chosenPartner,
    displayName,
    sottoTipo: ev.sotto_tipo_evento || smart.sotto_tipo_evento,
    isWedding: ev.tipo_evento === "wedding" || smart.tipo_evento === "wedding",
    contractCode: ev.contract_code || smart.contract_code,
    ospiti: ev.ospiti_previsti || smart.ospiti_previsti,
    dataEventoPresunta: ev.data_evento_presunta || smart.data_evento_presunta,
    modalitaAppuntamento: ev.modalita_appuntamento || smart.modalita_appuntamento,
    accontoNota: ev.acconto_nota || smart.acconto_nota,
    ritoNota: ev.rito_nota || smart.rito_nota,
    notePulite: ev.note_pulite || smart.note_pulite,
  };
}

function mapLocationToInteresse(loc?: GoogleCalendarEvent["location"]): Appointment["interesse"] {
  if (loc === "sala_bianca") return "sala_bianca";
  if (loc === "sala_tufo") return "sala_tufo";
  if (loc === "laterradegliaranci") return "esclusiva";
  return "da_definire";
}

function mapLocationToSpazi(loc?: GoogleCalendarEvent["location"]): {
  tipo_esclusiva: "esclusiva" | "semi_esclusiva";
  formula_opzione: string;
  spazi_riservati: string[];
} {
  if (loc === "sala_bianca") {
    return {
      tipo_esclusiva: "semi_esclusiva",
      formula_opzione: "sala_bianca",
      spazi_riservati: ["Sala Bianca e relativi giardini"],
    };
  }
  if (loc === "sala_tufo") {
    return {
      tipo_esclusiva: "semi_esclusiva",
      formula_opzione: "sala_tufo",
      spazi_riservati: ["Sala Tufo e relativi giardini"],
    };
  }
  if (loc === "villa_pagodina") {
    return {
      tipo_esclusiva: "esclusiva",
      formula_opzione: "villa_pagodina",
      spazi_riservati: ["Villa Pagodina"],
    };
  }
  if (loc === "giardino") {
    return {
      tipo_esclusiva: "semi_esclusiva",
      formula_opzione: "evento_in_giardino",
      spazi_riservati: ["Evento in giardino"],
    };
  }
  return {
    tipo_esclusiva: "esclusiva",
    formula_opzione: "esclusiva",
    spazi_riservati: ["Intera Location"],
  };
}

/**
 * Proietta gli appuntamenti REALI da Google Calendar (`event_kind === "appuntamento"`)
 * in oggetti `Appointment` nativi per `/admin` e `/segreteria`, fondendoli senza duplicati
 * con gli appuntamenti inseriti direttamente dal gestionale.
 */
export async function getMergedRealAppointments(localAppointments: Appointment[]): Promise<Appointment[]> {
  const gcalState = await getGCalStateCached();
  const gcalEvents = gcalState?.events || [];
  const gcalClientsById = new Map<string, any>();
  for (const c of gcalState?.clients || []) {
    if (c?.id) gcalClientsById.set(String(c.id), c);
  }

  const todayIso = new Date().toISOString().slice(0, 10);
  const existingKeys = new Set<string>();
  const existingIds = new Set<string>();

  for (const a of localAppointments || []) {
    if (!a) continue;
    if (a.id) existingIds.add(String(a.id));
    const dateKey = isoDatePart(a.dataAppuntamento);
    const phoneKey = normalizePhoneNumber(a.telefono);
    if (dateKey && phoneKey) existingKeys.add(`${dateKey}:${phoneKey}`);
    if (dateKey && a.nome) existingKeys.add(`${dateKey}:${a.nome.trim().toLowerCase()}`);
  }

  const projected: Appointment[] = [];

  for (const ev of gcalEvents) {
    if (!ev || ev.event_kind !== "appuntamento") continue;
    const dataAppuntamento = isoDatePart(ev.start);
    if (!dataAppuntamento) continue;

    // Se l'evento GCal è già collegato a un appuntamento creato dal gestionale, evita doppioni
    if (ev.tda_entity_type === "appointment" && ev.tda_entity_id && existingIds.has(ev.tda_entity_id)) {
      continue;
    }

    const linkedClient = ev.client_id ? gcalClientsById.get(String(ev.client_id)) : null;
    const resolved = resolveCleanNameForEvent(ev, linkedClient);
    const { nome, cognome, partnerNome } = resolved;
    const telefono = ev.client_telefono || linkedClient?.telefono || "";
    const email = ev.client_email || linkedClient?.email || undefined;

    const normPhone = normalizePhoneNumber(telefono);
    if (normPhone && existingKeys.has(`${dataAppuntamento}:${normPhone}`)) continue;
    if (
      nome !== DEFAULT_UNKNOWN_CLIENT_NAME &&
      existingKeys.has(`${dataAppuntamento}:${nome.toLowerCase()}`)
    ) {
      continue;
    }

    const orarioAppuntamento = isoTimePart(ev.start);
    const isPast = dataAppuntamento < todayIso;
    const isWedding = resolved.isWedding;

    const noteParts = [
      resolved.notePulite || "",
      `[Google Calendar · ${ev.calendar_name || "Segreteria"}] ${ev.summary}`,
    ].filter(Boolean);

    projected.push({
      id: `gcal-appt-${ev.gcal_id || ev.id}`,
      client_id: ev.client_id ? String(ev.client_id) : undefined,
      tipo: isWedding ? "wedding" : "privato",
      sotto_tipo_evento: resolved.sottoTipo,
      nome,
      cognome: cognome || undefined,
      partnerNome: partnerNome || undefined,
      telefono,
      email,
      dataOra: ev.start,
      dataAppuntamento,
      orarioAppuntamento,
      dataEventoPresunta: resolved.dataEventoPresunta,
      ospitiPrevisti: resolved.ospiti,
      interesse: mapLocationToInteresse(ev.location),
      canale: resolved.modalitaAppuntamento === "Video Call" || resolved.modalitaAppuntamento === "Call" ? "sito_web" : "telefono",
      stato: isPast ? "effettuato" : "confermato",
      note: noteParts.join("\n"),
      created_at: ev.imported_at || new Date().toISOString(),
      updated_at: ev.updated_at || ev.imported_at,
    });
  }

  return [...(localAppointments || []), ...projected].sort((a, b) =>
    String(b.dataAppuntamento || "").localeCompare(String(a.dataAppuntamento || ""))
  );
}

/**
 * Converte un singolo evento reale Google Calendar (evento, opzione `?`, evento amici)
 * in una Quote compatibile con Eventi, Scheda Regia 360°, Cassa, CRM e Wedding Planner.
 */
export function projectGCalEventToQuote(ev: GoogleCalendarEvent, linkedClient?: any): any {
  const dataEvento = isoDatePart(ev.start);
  const turno = inferTurnoFromStart(ev.start);
  const spaceInfo = mapLocationToSpazi(ev.location);
  const resolved = resolveCleanNameForEvent(ev, linkedClient);
  const { nome, cognome, partnerNome } = resolved;
  const eventId = `gcal-ev-${ev.gcal_id || ev.id}`;
  const clientId = String(ev.client_id || `gcal-client-anon-${ev.gcal_id || ev.id}`);
  const isWedding = resolved.isWedding;
  const isOpzione = ev.event_kind === "opzione" || Boolean(ev.is_verbal_confirmation);
  const isAmici = ev.event_kind === "amici" || Boolean(ev.is_amici);

  return {
    id: eventId,
    codice_evento: formatEventCode(eventId, resolved.contractCode),
    contract_code: resolved.contractCode,
    client_id: clientId,
    codice_cliente: formatClientCode(clientId),
    tipo_evento: isWedding ? "wedding" : "eventi",
    sotto_tipo_evento: resolved.sottoTipo,
    data_evento: dataEvento,
    turno,
    tipo_esclusiva: spaceInfo.tipo_esclusiva,
    formula_opzione: spaceInfo.formula_opzione,
    spazi_riservati: spaceInfo.spazi_riservati,
    numero_ospiti: resolved.ospiti || 0,
    prezzo: 0,
    totale_calcolato: 0,
    status: isOpzione ? "opzione" : "firmato",
    source: "google_calendar",
    gcal_id: ev.gcal_id || ev.id,
    calendar_name: ev.calendar_name || "Segreteria",
    is_amici: isAmici,
    is_option_deadline: Boolean(ev.is_option_deadline),
    is_gcal_projected: true,
    titolo: `${resolved.sottoTipo} · ${resolved.displayName}`,
    gcal_raw_summary: ev.summary,
    acconto_nota: resolved.accontoNota,
    rito_nota: resolved.ritoNota,
    modalita_appuntamento: resolved.modalitaAppuntamento,
    data_evento_presunta: resolved.dataEventoPresunta,
    note_pulite: resolved.notePulite,
    note: resolved.notePulite || "",
    note_visita_segreteria: [
      resolved.notePulite || "",
      `Calendario ${ev.calendar_name || "Segreteria"} · Voce originale: ${ev.summary}`,
    ]
      .filter(Boolean)
      .join("\n"),
    items: [],
    created_at: ev.imported_at || new Date().toISOString(),
    updated_at: ev.updated_at || ev.imported_at,
    clients: {
      id: clientId,
      codice_cliente: formatClientCode(clientId),
      nome,
      cognome,
      sposera_nome: partnerNome || undefined,
      partner: partnerNome || undefined,
      email: ev.client_email || linkedClient?.email || "",
      telefono: ev.client_telefono || linkedClient?.telefono || "",
      tags: Array.isArray(linkedClient?.tags)
        ? linkedClient.tags
        : ["Google Calendar", ev.location === "villa_pagodina" ? "Villa Pagodina" : "TDA"],
    },
  };
}

/**
 * Restituisce tutte le quote reali del gestionale arricchite dagli eventi/opzioni REALI
 * di Google Calendar (`event_kind !== "appuntamento"`), evitando duplicati per data + telefono/id.
 */
export async function getMergedRealQuotes(existingQuotes: any[]): Promise<any[]> {
  const gcalState = await getGCalStateCached();
  const gcalEvents = gcalState?.events || [];
  const gcalClientsById = new Map<string, any>();
  for (const c of gcalState?.clients || []) {
    if (c?.id) gcalClientsById.set(String(c.id), c);
  }

  const existingIds = new Set<string>();
  const existingGcalIds = new Set<string>();
  const existingDatePhone = new Set<string>();

  for (const q of existingQuotes || []) {
    if (!q?.id) continue;
    existingIds.add(String(q.id));
    if (q.gcal_id) existingGcalIds.add(String(q.gcal_id));
    const dateKey = isoDatePart(q.data_evento);
    const phoneKey = normalizePhoneNumber(q?.clients?.telefono || q?.telefono);
    if (dateKey && phoneKey) existingDatePhone.add(`${dateKey}:${phoneKey}`);
  }

  const projected: any[] = [];
  for (const ev of gcalEvents) {
    if (!ev || ev.event_kind === "appuntamento" || ev.event_kind === "interno") continue;
    const dataEvento = isoDatePart(ev.start);
    if (!dataEvento) continue;
    if (ev.gcal_id && existingGcalIds.has(String(ev.gcal_id))) continue;
    if (ev.tda_entity_id && existingIds.has(String(ev.tda_entity_id))) continue;

    const linkedClient = ev.client_id ? gcalClientsById.get(String(ev.client_id)) : null;
    const normPhone = normalizePhoneNumber(ev.client_telefono || linkedClient?.telefono);
    if (normPhone && existingDatePhone.has(`${dataEvento}:${normPhone}`)) continue;

    projected.push(projectGCalEventToQuote(ev, linkedClient));
  }

  return [...(existingQuotes || []), ...projected];
}

/** Trova un singolo evento proiettato da Google Calendar per ID (`gcal-ev-...` o `gcal-...`). */
export async function findProjectedGCalQuoteById(id: string): Promise<any | null> {
  const needle = String(id || "").trim();
  if (!needle) return null;
  const gcalState = await getGCalStateCached();
  if (!gcalState) return null;

  const gcalClientsById = new Map<string, any>();
  for (const c of gcalState.clients || []) {
    if (c?.id) gcalClientsById.set(String(c.id), c);
  }

  const ev = (gcalState.events || []).find((e) => {
    const eid = String(e.id || "");
    const gid = String(e.gcal_id || "");
    return (
      `gcal-ev-${gid || eid}` === needle ||
      eid === needle ||
      gid === needle ||
      `gcal-ev-${eid}` === needle
    );
  });
  if (!ev) return null;

  const linkedClient = ev.client_id ? gcalClientsById.get(String(ev.client_id)) : null;
  return projectGCalEventToQuote(ev, linkedClient);
}

/**
 * Restituisce tutti i clienti REALI estratti da Google Calendar (incluse le persone
 * che hanno prenotato appuntamenti o eventi anche se non ancora presenti nel CRM locale).
 */
export async function getGCalClientsMap(): Promise<{
  clients: any[];
  eventsByClient: Map<string, GoogleCalendarEvent[]>;
}> {
  const gcalState = await getGCalStateCached();
  const byId = new Map<string, any>();
  const eventsByClient = new Map<string, GoogleCalendarEvent[]>();

  // 1. Indicizza prima tutti gli eventi reali per client_id (escludendo note interne dello staff)
  for (const ev of gcalState?.events || []) {
    if (!ev || ev.event_kind === "interno") continue;
    const cid = String(ev.client_id || `gcal-client-anon-${ev.gcal_id || ev.id}`);
    const list = eventsByClient.get(cid);
    if (list) list.push(ev);
    else eventsByClient.set(cid, [ev]);
  }

  // Helper per bonificare un eventuale record legacy sporco usando i suoi eventi reali + email
  const resolveBestCleanClientFromEvents = (c: any, linkedEvs: GoogleCalendarEvent[]) => {
    let bestNome = "";
    let bestCognome = "";
    let bestPartner: string | undefined;
    let bestQuality = 0;

    for (const ev of linkedEvs) {
      const smart = parseSmartGCalEvent({
        summary: ev.summary || "",
        description: ev.description || "",
        start: ev.start,
        end: ev.end,
        location: ev.location,
        email: ev.client_email || c?.email,
        calendarName: ev.calendar_name,
        calendarRole:
          ev.location === "villa_pagodina" || /pagodina/i.test(ev.calendar_name || "")
            ? "villa_pagodina"
            : "tda",
      });
      if (!smart.is_anonymous_fallback && smart.name_quality > bestQuality) {
        bestNome = smart.client_nome;
        bestCognome = smart.client_cognome;
        bestPartner = smart.client_partner;
        bestQuality = smart.name_quality;
      }
    }

    if (bestQuality === 0 && c?.email) {
      const fromMail = extractNameFromEmail(c.email);
      if (fromMail) {
        bestNome = fromMail.nome;
        bestCognome = fromMail.cognome;
        bestQuality = fromMail.quality;
      }
    }

    return {
      nome: bestNome || DEFAULT_UNKNOWN_CLIENT_NAME,
      cognome: bestNome ? bestCognome : "",
      partner: bestPartner || c?.partner || c?.sposera_nome,
    };
  };

  // 2. Carica i clienti reali bonificando al volo eventuali vecchi nomi sporchi (mai declassare a "Cliente da definire" se il nome esiste!)
  for (const c of gcalState?.clients || []) {
    if (!c?.id) continue;
    const cid = String(c.id);
    const emailLower = String(c.email || "").trim().toLowerCase();
    // Esclude eventuali residui sintetici di test Open Day
    if (
      emailLower.endsWith("@tda.it") ||
      emailLower === "matteo.esposito.test@gmail.com" ||
      /^test\s*&/i.test(String(c.nome || ""))
    ) {
      continue;
    }

    const full = [c.nome, c.cognome].filter(Boolean).join(" ").trim();
    const linkedEvs = eventsByClient.get(cid) || [];
    if (isUnknownOrDirtyClientName(full)) {
      const recovered = resolveBestCleanClientFromEvents(c, linkedEvs);
      byId.set(cid, {
        ...c,
        nome: recovered.nome,
        cognome: recovered.cognome,
        ...(recovered.partner ? { partner: recovered.partner, sposera_nome: recovered.partner } : {}),
      });
    } else {
      byId.set(cid, c);
    }
  }

  // 3. Garantisce che ogni evento reale abbia una scheda cliente pulita associata
  for (const [cid, list] of eventsByClient.entries()) {
    if (byId.has(cid) || list.length === 0) continue;
    const ev = list[0];
    const recovered = resolveBestCleanClientFromEvents({ email: ev.client_email }, list);
    byId.set(cid, {
      id: cid,
      codice_cliente: formatClientCode(cid),
      nome: recovered.nome,
      cognome: recovered.cognome,
      partner: recovered.partner,
      email: ev.client_email || "",
      telefono: ev.client_telefono || "",
      provenienza: `Google Calendar (${ev.calendar_name || "Segreteria"})`,
      tags: [
        "Google Calendar",
        ev.location === "villa_pagodina" ? "Villa Pagodina" : "TDA",
        ev.event_kind === "appuntamento" ? "Visita" : ev.tipo_evento === "wedding" ? "Sposi" : "Privato",
      ],
      created_at: ev.imported_at || new Date().toISOString(),
    });
  }

  return { clients: Array.from(byId.values()), eventsByClient };
}
