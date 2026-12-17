import { getGCalSyncStateCloud, type GCalCloudSyncState } from "./gcalCloudStore";
import type { Appointment, GoogleCalendarEvent } from "./localDb";
import { normalizePhoneNumber } from "./calendarSyncEngine";
import {
  fetchAllAppointmentsFromSupabase,
  fetchAppointmentsAndGCalForClientFromSupabase,
  fetchAppointmentsWindowFromSupabase,
  fetchGCalAppointmentsWindowFromSupabase,
  getClientByIdFromSupabase,
  getGCalEventByIdFromSupabase,
  isSupabasePrimaryEnabled,
} from "./supabaseDb";
import {
  DEFAULT_UNKNOWN_CLIENT_NAME,
  extractNameFromEmail,
  formatClientCode,
  formatEventCode,
  isQuestionMarkUnpaidEvent,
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
export async function getMergedRealAppointments(
  localAppointments: Appointment[],
  options?: { windowStartIso?: string; windowEndIso?: string; clientId?: string }
): Promise<Appointment[]> {
  let gcalEvents: GoogleCalendarEvent[] = [];
  const gcalClientsById = new Map<string, any>();
  let sbAppointments: Appointment[] | null = null;

  if (isSupabasePrimaryEnabled() && options?.clientId) {
    const clientData = await fetchAppointmentsAndGCalForClientFromSupabase(options.clientId).catch(() => null);
    sbAppointments = clientData?.appointments ?? null;
    gcalEvents = clientData?.gcalEvents ?? [];
  } else if (isSupabasePrimaryEnabled() && options?.windowStartIso) {
    const [winAppts, winGCal] = await Promise.all([
      fetchAppointmentsWindowFromSupabase(options.windowStartIso, options.windowEndIso).catch(() => null),
      fetchGCalAppointmentsWindowFromSupabase(options.windowStartIso, options.windowEndIso).catch(() => null),
    ]);
    sbAppointments = winAppts;
    gcalEvents = winGCal?.events || [];
    for (const c of winGCal?.clients || []) {
      if (c?.id) gcalClientsById.set(String(c.id), c);
    }
  } else {
    const [gcalState, sbAppts] = await Promise.all([
      getGCalStateCached(),
      isSupabasePrimaryEnabled() ? fetchAllAppointmentsFromSupabase().catch(() => null) : Promise.resolve(null),
    ]);
    sbAppointments = sbAppts;
    gcalEvents = gcalState?.events || [];
    for (const c of gcalState?.clients || []) {
      if (c?.id) gcalClientsById.set(String(c.id), c);
    }
  }

  // Base primaria: Supabase `appointments` (se attiva) + appuntamenti locali deduplicati per id
  const baseMap = new Map<string, Appointment>();
  for (const a of sbAppointments || []) {
    if (a?.id) baseMap.set(String(a.id), a);
  }
  for (const a of localAppointments || []) {
    if (a?.id && !baseMap.has(String(a.id))) baseMap.set(String(a.id), a);
  }
  const baseAppointments = Array.from(baseMap.values());

  const todayIso = new Date().toISOString().slice(0, 10);
  const existingKeys = new Set<string>();
  const existingIds = new Set<string>();

  for (const a of baseAppointments) {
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

    const projectedApptId = `gcal-appt-${ev.gcal_id || ev.id}`;
    if (existingIds.has(projectedApptId)) continue;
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
      id: projectedApptId,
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

  return [...baseAppointments, ...projected].sort((a, b) =>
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
  const isUnpaidConfirmation = isQuestionMarkUnpaidEvent(ev);
  const isOpzione =
    !isUnpaidConfirmation && (ev.event_kind === "opzione" || Boolean(ev.is_option_deadline));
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
    event_kind: isAmici ? "amici" : isUnpaidConfirmation ? "evento" : ev.event_kind || "evento",
    is_verbal_confirmation: isUnpaidConfirmation,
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

  // Copia mutabile per arricchire eventuali record Supabase base (senza colonne estese) senza mai duplicarli
  const mergedExisting = (existingQuotes || []).filter((q) => q && q.id).map((q) => ({ ...q }));
  const existingById = new Map<string, number>();
  const existingByGcalId = new Map<string, number>();
  const existingDatePhone = new Set<string>();

  mergedExisting.forEach((q, idx) => {
    const idStr = String(q.id);
    existingById.set(idStr, idx);
    if (q.gcal_id) existingByGcalId.set(String(q.gcal_id), idx);
    if (idStr.startsWith("gcal-ev-")) {
      existingByGcalId.set(idStr.slice("gcal-ev-".length), idx);
    }
    const dateKey = isoDatePart(q.data_evento);
    const phoneKey = normalizePhoneNumber(q?.clients?.telefono || q?.telefono);
    if (dateKey && phoneKey) existingDatePhone.add(`${dateKey}:${phoneKey}`);
  });

  const projected: any[] = [];
  for (const ev of gcalEvents) {
    if (!ev || ev.event_kind === "appuntamento" || ev.event_kind === "interno") continue;
    const dataEvento = isoDatePart(ev.start);
    if (!dataEvento) continue;

    const gcalId = String(ev.gcal_id || ev.id || "").trim();
    const projectedId = `gcal-ev-${gcalId}`;
    const linkedClient = ev.client_id ? gcalClientsById.get(String(ev.client_id)) : null;

    // Controlla se l'evento è GIA' presente su Supabase `public.quotes` (evita al 100% i doppioni!)
    const matchIdx =
      existingById.get(projectedId) ??
      (ev.tda_entity_id ? existingById.get(String(ev.tda_entity_id)) : undefined) ??
      (gcalId ? existingByGcalId.get(gcalId) : undefined);

    if (matchIdx !== undefined) {
      // Arricchisce in place eventuali metadati GCal non presenti sullo schema base Supabase,
      // preservando rigorosamente tutti i dati economici e di contratto di Supabase!
      // Promuove anche eventuali record '?' salvati con vecchio status='opzione' a data certa ('firmato').
      const baseQ = mergedExisting[matchIdx];
      const rich = projectGCalEventToQuote(ev, baseQ.clients || linkedClient);
      const isLegacyUnpaidQ =
        (isQuestionMarkUnpaidEvent(baseQ) || isQuestionMarkUnpaidEvent(ev)) &&
        String(baseQ.status || "").toLowerCase() === "opzione";
      mergedExisting[matchIdx] = {
        ...rich,
        ...baseQ,
        ...(isLegacyUnpaidQ
          ? { status: "firmato", event_kind: "evento", is_verbal_confirmation: true }
          : {}),
        codice_evento: baseQ.codice_evento || rich.codice_evento,
        contract_code: baseQ.contract_code || rich.contract_code,
        sotto_tipo_evento: baseQ.sotto_tipo_evento || rich.sotto_tipo_evento,
        gcal_id: baseQ.gcal_id || rich.gcal_id,
        calendar_name: baseQ.calendar_name || rich.calendar_name,
        gcal_raw_summary: baseQ.gcal_raw_summary || rich.gcal_raw_summary,
        acconto_nota: baseQ.acconto_nota || rich.acconto_nota,
        rito_nota: baseQ.rito_nota || rich.rito_nota,
        note_pulite: baseQ.note_pulite || rich.note_pulite,
        note_visita_segreteria: baseQ.note_visita_segreteria || rich.note_visita_segreteria,
        titolo: baseQ.titolo || rich.titolo,
        is_amici: baseQ.is_amici ?? rich.is_amici,
        is_option_deadline: baseQ.is_option_deadline ?? rich.is_option_deadline,
        clients: baseQ.clients || rich.clients,
      };
      continue;
    }

    const normPhone = normalizePhoneNumber(ev.client_telefono || linkedClient?.telefono);
    if (normPhone && existingDatePhone.has(`${dataEvento}:${normPhone}`)) continue;

    projected.push(projectGCalEventToQuote(ev, linkedClient));
  }

  for (let i = 0; i < mergedExisting.length; i++) {
    const q = mergedExisting[i];
    if (q && String(q.status || "").toLowerCase() === "opzione" && isQuestionMarkUnpaidEvent(q)) {
      mergedExisting[i] = { ...q, status: "firmato", event_kind: "evento", is_verbal_confirmation: true };
    }
  }

  return [...mergedExisting, ...projected];
}

/** Trova un singolo evento proiettato da Google Calendar per ID (`gcal-ev-...` o `gcal-...`) con lookup mirata su Supabase. */
export async function findProjectedGCalQuoteById(id: string): Promise<any | null> {
  const needle = String(id || "").trim();
  if (!needle) return null;

  if (isSupabasePrimaryEnabled()) {
    const sbEv = await getGCalEventByIdFromSupabase(needle).catch(() => null);
    if (sbEv) {
      const linkedClient = sbEv.client_id
        ? await getClientByIdFromSupabase(String(sbEv.client_id)).catch(() => null)
        : null;
      return projectGCalEventToQuote(sbEv, linkedClient);
    }
  }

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
