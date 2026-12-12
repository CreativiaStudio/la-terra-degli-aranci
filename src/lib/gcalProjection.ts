import { getGCalSyncStateCloud, type GCalCloudSyncState } from "./gcalCloudStore";
import type { Appointment, GoogleCalendarEvent } from "./localDb";
import { normalizePhoneNumber } from "./calendarSyncEngine";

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

function splitNameParts(fullName?: string): { nome: string; cognome: string; partnerNome?: string } {
  const clean = String(fullName || "").trim();
  if (!clean) return { nome: "Cliente Google Calendar", cognome: "" };

  // Coppie tipo "Mario & Elena" o "Mario e Elena"
  if (/\s+(?:&|e)\s+/i.test(clean)) {
    const parts = clean.split(/\s+(?:&|e)\s+/i).map((p) => p.trim()).filter(Boolean);
    if (parts.length >= 2) {
      return { nome: parts[0], cognome: "", partnerNome: parts.slice(1).join(" & ") };
    }
  }

  const idx = clean.indexOf(" ");
  if (idx === -1) return { nome: clean, cognome: "" };
  return { nome: clean.slice(0, idx), cognome: clean.slice(idx + 1).trim() };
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
    const rawName =
      ev.client_nome ||
      [linkedClient?.nome, linkedClient?.cognome].filter(Boolean).join(" ").trim() ||
      ev.summary.replace(/^\?\s*/, "").trim();
    const { nome, cognome, partnerNome } = splitNameParts(rawName);
    const telefono = ev.client_telefono || linkedClient?.telefono || "";
    const email = ev.client_email || linkedClient?.email || undefined;

    const normPhone = normalizePhoneNumber(telefono);
    if (normPhone && existingKeys.has(`${dataAppuntamento}:${normPhone}`)) continue;
    if (existingKeys.has(`${dataAppuntamento}:${nome.toLowerCase()}`)) continue;

    const orarioAppuntamento = isoTimePart(ev.start);
    const isPast = dataAppuntamento < todayIso;
    const isWedding =
      ev.tipo_evento === "wedding" ||
      /\b(matrimonio|sposi|nozze|wedding)\b/i.test(`${ev.summary} ${ev.description || ""}`);

    const noteParts = [
      `[Google Calendar · ${ev.calendar_name || "Segreteria"}] ${ev.summary}`,
      ev.description ? ev.description.trim() : "",
    ].filter(Boolean);

    projected.push({
      id: `gcal-appt-${ev.gcal_id || ev.id}`,
      tipo: isWedding ? "wedding" : "privato",
      nome,
      cognome: cognome || undefined,
      partnerNome: partnerNome || undefined,
      telefono,
      email,
      dataOra: ev.start,
      dataAppuntamento,
      orarioAppuntamento,
      interesse: mapLocationToInteresse(ev.location),
      canale: "telefono",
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
  const rawName =
    ev.client_nome ||
    [linkedClient?.nome, linkedClient?.cognome].filter(Boolean).join(" ").trim() ||
    ev.summary.replace(/^\?\s*/, "").trim();
  const { nome, cognome, partnerNome } = splitNameParts(rawName);
  const clientId = String(ev.client_id || `gcal-client-${ev.gcal_id || ev.id}`);
  const isWedding =
    ev.tipo_evento === "wedding" ||
    /\b(matrimonio|sposi|nozze|wedding)\b/i.test(`${ev.summary} ${ev.description || ""}`);
  const isOpzione = ev.event_kind === "opzione" || Boolean(ev.is_verbal_confirmation);
  const isAmici = ev.event_kind === "amici" || Boolean(ev.is_amici);

  return {
    id: `gcal-ev-${ev.gcal_id || ev.id}`,
    client_id: clientId,
    tipo_evento: isWedding ? "wedding" : "eventi",
    data_evento: dataEvento,
    turno,
    tipo_esclusiva: spaceInfo.tipo_esclusiva,
    formula_opzione: spaceInfo.formula_opzione,
    spazi_riservati: spaceInfo.spazi_riservati,
    numero_ospiti: 0,
    prezzo: 0,
    totale_calcolato: 0,
    status: isOpzione ? "opzione" : "firmato",
    source: "google_calendar",
    gcal_id: ev.gcal_id || ev.id,
    calendar_name: ev.calendar_name || "Segreteria",
    is_amici: isAmici,
    is_gcal_projected: true,
    titolo: ev.summary,
    note: ev.description || "",
    note_visita_segreteria: `[Google Calendar · ${ev.calendar_name || "Segreteria"}] ${ev.summary}${ev.description ? ` — ${ev.description}` : ""}`,
    items: [],
    created_at: ev.imported_at || new Date().toISOString(),
    updated_at: ev.updated_at || ev.imported_at,
    clients: {
      id: clientId,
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
    if (!ev || ev.event_kind === "appuntamento") continue;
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

  for (const c of gcalState?.clients || []) {
    if (!c?.id) continue;
    byId.set(String(c.id), c);
  }

  for (const ev of gcalState?.events || []) {
    if (!ev) continue;
    const cid = String(ev.client_id || `gcal-client-${ev.gcal_id || ev.id}`);
    if (!byId.has(cid)) {
      const rawName = ev.client_nome || ev.summary.replace(/^\?\s*/, "").trim();
      const { nome, cognome, partnerNome } = splitNameParts(rawName);
      byId.set(cid, {
        id: cid,
        nome,
        cognome,
        partner: partnerNome,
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
    const list = eventsByClient.get(cid);
    if (list) list.push(ev);
    else eventsByClient.set(cid, [ev]);
  }

  return { clients: Array.from(byId.values()), eventsByClient };
}
