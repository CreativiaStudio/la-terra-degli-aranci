import { getServiceSupabase } from "./supabase";
import type {
  Appointment,
  ExtraQuote,
  GoogleCalendarEvent,
  ServiceTicket,
} from "./localDb";
import type { Payment } from "./eventLedger";
import type {
  GCalCloudSyncState,
  GCalSyncAnomaly,
  GCalSyncLink,
  ManualEventOverride,
} from "./gcalCloudStore";
import {
  DEFAULT_UNKNOWN_CLIENT_NAME,
  formatClientCode,
  formatEventCode,
  isQuestionMarkUnpaidEvent,
} from "./gcalSmartParser";
import { isDemoEntity } from "./demoRolePlay";

/**
 * supabaseDb.ts — Data Access Layer Relazionale Primario (Supabase PostgreSQL EU).
 *
 * Architettura Definitiva Ecosistema TDA:
 *  - Supabase PostgreSQL (EU): Unica Verità Relazionale (Source of Truth) per
 *    clienti, eventi/preventivi, appuntamenti, specchio Google Calendar,
 *    incassi Cassa (ufficiali + extra), ticket sposi e preventivi extra.
 *  - Cloudflare R2: Riservato ESCLUSIVAMENTE a media pesanti, PDF contratti,
 *    token OAuth cifrati e backup cifrato GDPR AES-256-GCM.
 *
 * Caratteristiche anti-egress & zero-troncamento:
 *  - Paginazione a chunk di 1000 righe (.range) -> nessun limite silenzioso a 500.
 *  - Column projection esplicita (zero SELECT *).
 *  - Cache server-side breve con TTL 45s invalidata ad ogni scrittura.
 *  - Schema-capability probing automatico: opera SUBITO su `clients` + `quotes`
 *    e attiva automaticamente le 6 tabelle estese (`02_supabase_relational_core.sql`)
 *    appena la migrazione SQL viene applicata su Supabase.
 */

export interface SupabaseSchemaCapabilities {
  online: boolean;
  hasClientsBase: boolean;
  hasClientsExtended: boolean;
  hasQuotesBase: boolean;
  hasQuotesExtended: boolean;
  hasQuotesScontoFisso?: boolean;
  hasAppointmentsTable: boolean;
  hasGCalEventsTable: boolean;
  hasPaymentsTable: boolean;
  hasServiceTicketsTable: boolean;
  hasExtraQuotesTable: boolean;
  hasGCalSyncMetaTable: boolean;
  checkedAt: number;
}

const CAPABILITY_TTL_MS = 5 * 60_000;
const READ_CACHE_TTL_MS = 300_000; // 5 minuti (invalidata all'istante su ogni scrittura/sync/incasso) -> egress < 3% quota Free
const PAGE_SIZE = 1000;
const MAX_PAGES = 50; // Fino a 50.000 righe/tabella (esce subito appena data.length < PAGE_SIZE)
const UPSERT_CHUNK_SIZE = 250;
const UPSERT_CONCURRENCY = 4;

const CLIENT_BASE_COLUMNS =
  "id,nome,cognome,email,telefono,partner,sposera_nome,codice_fiscale,partita_iva,ragione_sociale,sdi,pec,tipo_cliente,tags,lead_source,provenienza,note,created_at,updated_at";

const CLIENT_EXTENDED_COLUMNS =
  `${CLIENT_BASE_COLUMNS},codice_cliente,telefoni_secondari,email_secondarie,name_quality,needs_review,crm_verified,citta,professione,note_roberto,intolleranze,cibi_preferiti,vini_preferiti,spazi_del_cuore,anniversario,esperienze_location,diary_answers,diary_progress,data_sognata`;

/** Liste CRM/Clienti leggere: esclude il blob JSON `diary_answers` (letto on-demand sul singolo cliente). */
export const CLIENT_LIST_COLUMNS =
  `${CLIENT_BASE_COLUMNS},codice_cliente,telefoni_secondari,email_secondarie,name_quality,needs_review,crm_verified,citta,professione,note_roberto,intolleranze,cibi_preferiti,vini_preferiti,spazi_del_cuore,anniversario,esperienze_location,diary_progress,data_sognata`;

export const CLIENT_COMPACT_COLUMNS =
  "id,nome,cognome,partner,sposera_nome,email,telefono,tags,codice_cliente,crm_verified";

const QUOTE_BASE_COLUMNS =
  "id,client_id,tipo_evento,data_evento,turno,tipo_esclusiva,formula_opzione,spazi_riservati,numero_ospiti,prezzo,sconto_fisso,totale_calcolato,importo_caparra,importo_secondo_acconto,status,data_firma,items,created_at,updated_at";

const QUOTE_EXTENDED_COLUMNS =
  `${QUOTE_BASE_COLUMNS},gcal_id,calendar_id,calendar_name,event_kind,sotto_tipo_evento,contract_code,codice_evento,is_verbal_confirmation,is_option_deadline,is_amici,acconto_nota,rito_nota,note_pulite,note_visita_segreteria,gcal_raw_summary,gcal_raw_description,start_at,end_at,location,source,etag,gcal_updated_at`;

/** Finestra Calendario leggera: esclude blob raw `gcal_raw_description` ed `etag`. */
export const CALENDAR_QUOTE_COLUMNS =
  `${QUOTE_BASE_COLUMNS},gcal_id,calendar_id,calendar_name,event_kind,sotto_tipo_evento,contract_code,codice_evento,is_verbal_confirmation,is_option_deadline,is_amici,acconto_nota,rito_nota,note_pulite,note_visita_segreteria,gcal_raw_summary,start_at,end_at,location,source`;

const APPOINTMENT_COLUMNS =
  "id,client_id,gcal_id,tipo,sotto_tipo_evento,nome,cognome,partner_nome,partner_cognome,telefono,email,data_ora,data_appuntamento,orario_appuntamento,data_evento_presunta,modalita,interesse,ospiti_previsti,canale,stato,note,preferenze,calendar_id,calendar_name,location,gcal_raw_summary,source,created_at,updated_at";

const GCAL_EVENT_COLUMNS =
  "id,gcal_id,client_id,summary,description,location,calendar_id,calendar_name,event_kind,tipo_evento,sotto_tipo_evento,start_at,end_at,is_verbal_confirmation,is_option_deadline,is_amici,client_nome,client_cognome,client_partner,client_telefono,all_phones,client_email,all_emails,contract_code,ospiti_previsti,data_evento_presunta,modalita_appuntamento,acconto_nota,rito_nota,note_pulite,is_returning_client,is_open_day_lead,name_quality,has_incomplete_data,tda_entity_type,tda_entity_id,etag,gcal_updated_at,imported_at,updated_at";

/** Finestra Calendario GCal leggera: esclude HTML `description` ed array secondari per tagliare l'egress. */
export const CALENDAR_GCAL_COLUMNS =
  "id,gcal_id,client_id,summary,location,calendar_id,calendar_name,event_kind,tipo_evento,sotto_tipo_evento,start_at,end_at,is_verbal_confirmation,is_option_deadline,is_amici,client_nome,client_cognome,client_partner,client_telefono,client_email,contract_code,ospiti_previsti,data_evento_presunta,modalita_appuntamento,acconto_nota,rito_nota,note_pulite,has_incomplete_data,tda_entity_type,tda_entity_id,gcal_updated_at,imported_at";

const PAYMENT_COLUMNS =
  "id,quote_id,client_id,data_incasso,importo_cents,metodo,incassato_da,natura,riferimento,note,stato,annullato_motivo,annullato_at,registrato_da,created_at";

export const PAID_PAYMENT_MIN_COLUMNS = "id,quote_id,importo_cents,stato";

const TICKET_COLUMNS =
  "id,quote_id,client_id,client_name,client_email,client_phone,event_date,tipo_evento,servizi,note_sposi,status,note_direzione,allegato_b_id,created_at,updated_at";

const EXTRA_QUOTE_COLUMNS =
  "id,quote_id,items,totale,totale_santo_stefano,totale_iovino,note_interne,created_at,updated_at";

let capabilitiesCache: SupabaseSchemaCapabilities | null = null;
let capabilitiesInFlight: Promise<SupabaseSchemaCapabilities> | null = null;

const readCache = new Map<string, { data: any; ts: number }>();
const readInFlight = new Map<string, Promise<any>>();

type SupabaseFactory = () => any;
const TEST_SB_FACTORY_SYMBOL = "__tda_test_supabase_factory__";
const TEST_SB_CAPS_SYMBOL = "__tda_test_supabase_caps__";

function getTestFactory(): SupabaseFactory | null {
  return (globalThis as any)[TEST_SB_FACTORY_SYMBOL] || null;
}

function getTestCaps(): SupabaseSchemaCapabilities | null {
  return (globalThis as any)[TEST_SB_CAPS_SYMBOL] || null;
}

/** Solo per test unitari deterministici senza chiamate di rete esterne. */
export function setSupabaseClientFactoryForTest(factory: SupabaseFactory | null): void {
  (globalThis as any)[TEST_SB_FACTORY_SYMBOL] = factory || null;
  invalidateSupabaseDbCache();
  capabilitiesCache = null;
  capabilitiesInFlight = null;
}

export function setSupabaseSchemaCapabilitiesForTest(caps: SupabaseSchemaCapabilities | null): void {
  const normalized = caps ? { ...caps, checkedAt: caps.checkedAt || Date.now() } : null;
  (globalThis as any)[TEST_SB_CAPS_SYMBOL] = normalized;
  capabilitiesCache = normalized;
}

export function resetSupabaseDbCachesForTest(): void {
  readCache.clear();
  capabilitiesCache = null;
  capabilitiesInFlight = null;
}

function getClient() {
  const factory = getTestFactory();
  return factory ? factory() : getServiceSupabase();
}

export type SupabaseCacheScope =
  | "clients"
  | "quotes"
  | "appointments"
  | "gcal_events"
  | "payments"
  | "service_tickets"
  | "extra_quotes"
  | "gcal_sync_meta";

export function invalidateSupabaseDbCache(scope?: SupabaseCacheScope): void {
  if (!scope) {
    readCache.clear();
    readInFlight.clear();
    return;
  }
  const deleteByPrefixes = (prefixes: string[]) => {
    for (const k of Array.from(readCache.keys())) {
      if (prefixes.some((p) => k === p || k.startsWith(p))) readCache.delete(k);
    }
    for (const k of Array.from(readInFlight.keys())) {
      if (prefixes.some((p) => k === p || k.startsWith(p))) readInFlight.delete(k);
    }
  };
  readCache.delete(scope);
  readInFlight.delete(scope);
  if (scope === "quotes") {
    deleteByPrefixes(["calendar_quotes:"]);
  } else if (scope === "clients") {
    deleteByPrefixes(["quotes", "calendar_quotes:", "client_ext:"]);
  } else if (scope === "appointments") {
    deleteByPrefixes(["appts_win:"]);
  } else if (scope === "gcal_events") {
    deleteByPrefixes(["calendar_gcal:", "gcal_appts_win:"]);
  } else if (scope === "payments") {
    deleteByPrefixes(["payments_status"]);
  }
}

export function isSupabasePrimaryEnabled(): boolean {
  if (getTestFactory()) return true;
  if (
    process.env.TDA_LOCAL_ONLY === "1" ||
    process.env.TDA_GCAL_LOCAL_ONLY === "1" ||
    process.env.NODE_ENV === "test"
  ) {
    return false;
  }
  const url = String(process.env.NEXT_PUBLIC_SUPABASE_URL || "").trim();
  const key = String(process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  if (!url || !key || url.includes("mock-tda.supabase.co")) {
    return false;
  }
  return true;
}

function toValidIsoOrNull(value: unknown): string | null {
  const s = String(value ?? "").trim();
  if (!s) return null;
  const parsed = Date.parse(s);
  if (!Number.isFinite(parsed)) return null;
  return new Date(parsed).toISOString();
}

function toValidIsoOrNow(value: unknown): string {
  return toValidIsoOrNull(value) || new Date().toISOString();
}

function toStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((v) => String(v ?? "").trim()).filter(Boolean);
}

function toFiniteNumber(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function isoDatePart(raw?: unknown): string {
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(raw || "").trim());
  return m ? m[1] : "";
}

function isoTimePart(raw?: unknown): string {
  const m = /T(\d{2}:\d{2})/.exec(String(raw || "").trim());
  return m ? m[1] : "11:00";
}

function inferTurnoFromStart(raw?: unknown): "pranzo" | "cena" {
  const m = /T(\d{2}):/.exec(String(raw || "").trim());
  if (!m) return "pranzo";
  return Number(m[1]) >= 16 ? "cena" : "pranzo";
}

function mapLocationToSpazi(loc?: string): {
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

function mapLocationToInteresse(loc?: string): Appointment["interesse"] {
  if (loc === "sala_bianca") return "sala_bianca";
  if (loc === "sala_tufo") return "sala_tufo";
  if (loc === "laterradegliaranci") return "esclusiva";
  return "da_definire";
}

async function probeColumnExists(supabase: any, table: string, column: string): Promise<boolean> {
  try {
    const res = await supabase.from(table).select(column).limit(1);
    if (res?.error) return false;
    if (typeof res?.status === "number" && (res.status < 200 || res.status >= 300)) return false;
    return Array.isArray(res?.data);
  } catch {
    return false;
  }
}

/**
 * Rileva le tabelle e le colonne effettivamente presenti su Supabase EU.
 * Egress trascurabile (< 2 KB ogni 5 minuti grazie a head:true).
 */
export async function probeSupabaseRelationalSchema(force = false): Promise<SupabaseSchemaCapabilities> {
  const emptyCaps: SupabaseSchemaCapabilities = {
    online: false,
    hasClientsBase: false,
    hasClientsExtended: false,
    hasQuotesBase: false,
    hasQuotesExtended: false,
    hasQuotesScontoFisso: false,
    hasAppointmentsTable: false,
    hasGCalEventsTable: false,
    hasPaymentsTable: false,
    hasServiceTicketsTable: false,
    hasExtraQuotesTable: false,
    hasGCalSyncMetaTable: false,
    checkedAt: Date.now(),
  };

  if (!isSupabasePrimaryEnabled()) return emptyCaps;

  const overrideCaps = getTestCaps();
  if (!force && overrideCaps) return overrideCaps;

  const now = Date.now();
  if (!force && capabilitiesCache && now - capabilitiesCache.checkedAt < CAPABILITY_TTL_MS) {
    return capabilitiesCache;
  }
  if (!force && capabilitiesInFlight) {
    return capabilitiesInFlight;
  }

  capabilitiesInFlight = (async () => {
    try {
      const supabase = getClient();
      const [
        hasClientsBase,
        hasClientsExtended,
        hasQuotesBase,
        hasQuotesExtended,
        hasQuotesScontoFisso,
        hasAppointmentsTable,
        hasGCalEventsTable,
        hasPaymentsTable,
        hasServiceTicketsTable,
        hasExtraQuotesTable,
        hasGCalSyncMetaTable,
      ] = await Promise.all([
        probeColumnExists(supabase, "clients", "id"),
        probeColumnExists(supabase, "clients", "crm_verified"),
        probeColumnExists(supabase, "quotes", "id"),
        probeColumnExists(supabase, "quotes", "gcal_id"),
        probeColumnExists(supabase, "quotes", "sconto_fisso"),
        probeColumnExists(supabase, "appointments", "id"),
        probeColumnExists(supabase, "gcal_events", "gcal_id"),
        probeColumnExists(supabase, "payments", "id"),
        probeColumnExists(supabase, "service_tickets", "id"),
        probeColumnExists(supabase, "extra_quotes", "id"),
        probeColumnExists(supabase, "gcal_sync_meta", "key"),
      ]);

      const caps: SupabaseSchemaCapabilities = {
        online: hasClientsBase || hasQuotesBase,
        hasClientsBase,
        hasClientsExtended,
        hasQuotesBase,
        hasQuotesExtended,
        hasQuotesScontoFisso,
        hasAppointmentsTable,
        hasGCalEventsTable,
        hasPaymentsTable,
        hasServiceTicketsTable,
        hasExtraQuotesTable,
        hasGCalSyncMetaTable,
        checkedAt: Date.now(),
      };
      capabilitiesCache = caps;
      return caps;
    } catch (err: any) {
      console.warn("[supabaseDb] Probe schema fallito:", err?.message || err);
      return emptyCaps;
    } finally {
      capabilitiesInFlight = null;
    }
  })();

  return capabilitiesInFlight;
}

/**
 * Legge TUTTE le righe di una tabella Supabase paginando a blocchi di 1000 (.range),
 * eliminando definitivamente il troncamento silenzioso a 500 righe.
 */
export async function fetchAllRowsPaginated<T = any>(
  table: string,
  columns: string,
  orderBy?: { column: string; ascending?: boolean },
  applyFilter?: (query: any) => any
): Promise<T[]> {
  const supabase = getClient();
  const allRows: T[] = [];

  for (let page = 0; page < MAX_PAGES; page++) {
    const from = page * PAGE_SIZE;
    const to = from + PAGE_SIZE - 1;
    let query = supabase.from(table).select(columns);
    if (applyFilter) {
      query = applyFilter(query);
    }
    if (orderBy) {
      query = query.order(orderBy.column, { ascending: Boolean(orderBy.ascending) });
    }
    query = query.range(from, to);
    const { data, error } = await query;
    if (error) {
      throw new Error(`[supabaseDb] Errore lettura ${table} (${from}-${to}): ${error.message}`);
    }
    if (!Array.isArray(data) || data.length === 0) break;
    allRows.push(...(data as T[]));
    if (data.length < PAGE_SIZE) break;
  }

  return allRows;
}

/** Esegue upsert atomici a chunk di 200 righe con chiavi omogenee per evitare NULL PostgREST su campi opzionali. */
async function upsertRowsInChunks(
  table: string,
  rows: Record<string, any>[],
  onConflict = "id"
): Promise<{ count: number; errors: string[] }> {
  if (!Array.isArray(rows) || rows.length === 0) {
    return { count: 0, errors: [] };
  }
  const supabase = getClient();
  const deduped = new Map<string, Record<string, any>>();
  for (const row of rows) {
    const key = String(row?.[onConflict] ?? "").trim();
    if (!key) continue;
    deduped.set(key, row);
  }
  const uniqueRows = Array.from(deduped.values());

  // Raggruppa per firma delle colonne presenti: previene il padding NULL automatico di PostgREST
  // quando alcune righe includono campi pesanti opzionali (es. `diary_answers`) e altre li omettono.
  const signatureGroups = new Map<string, Record<string, any>[]>();
  for (const row of uniqueRows) {
    const sig = Object.keys(row).sort().join("|");
    const bucket = signatureGroups.get(sig);
    if (bucket) bucket.push(row);
    else signatureGroups.set(sig, [row]);
  }

  const chunks: Record<string, any>[][] = [];
  for (const groupRows of signatureGroups.values()) {
    for (let i = 0; i < groupRows.length; i += UPSERT_CHUNK_SIZE) {
      chunks.push(groupRows.slice(i, i + UPSERT_CHUNK_SIZE));
    }
  }

  let saved = 0;
  const errors: string[] = [];

  for (let offset = 0; offset < chunks.length; offset += UPSERT_CONCURRENCY) {
    const batch = chunks.slice(offset, offset + UPSERT_CONCURRENCY);
    const results = await Promise.all(
      batch.map(async (chunk, idx) => {
        const chunkIdx = offset + idx;
        const { error } = await supabase.from(table).upsert(chunk, { onConflict });
        return { chunkLen: chunk.length, chunkIdx, error };
      })
    );
    for (const r of results) {
      if (r.error) {
        errors.push(`${table}[chunk#${r.chunkIdx}]: ${r.error.message}`);
      } else {
        saved += r.chunkLen;
      }
    }
  }
  return { count: saved, errors };
}

/* ------------------------------------------------------------------ */
/* Mapper Dominio <-> Supabase                                         */
/* ------------------------------------------------------------------ */

export function mapClientToSupabaseRow(client: any, extended: boolean): Record<string, any> {
  const id = String(client?.id || "").trim();
  const partner =
    String(client?.partner || client?.sposera_nome || client?.partnerNome || "").trim() || null;

  const base: Record<string, any> = {
    id,
    nome: String(client?.nome || "").trim() || DEFAULT_UNKNOWN_CLIENT_NAME,
    cognome: String(client?.cognome || "").trim() || null,
    email: String(client?.email || "").trim() || null,
    telefono: String(client?.telefono || "").trim() || null,
    partner,
    sposera_nome: partner,
    codice_fiscale: String(client?.codice_fiscale || "").trim() || null,
    partita_iva: String(client?.partita_iva || "").trim() || null,
    ragione_sociale: String(client?.ragione_sociale || "").trim() || null,
    sdi: String(client?.sdi || "").trim() || null,
    pec: String(client?.pec || "").trim() || null,
    tipo_cliente: client?.tipo_cliente === "azienda" ? "azienda" : "privato",
    tags: toStringArray(client?.tags),
    lead_source: String(client?.lead_source || client?.provenienza || "").trim() || null,
    provenienza: String(client?.provenienza || client?.lead_source || "").trim() || null,
    note: String(client?.note || "").trim() || null,
    created_at: toValidIsoOrNow(client?.created_at),
    updated_at: toValidIsoOrNow(client?.updated_at),
  };

  if (!extended) return base;

  const explicitDiaryAnswers =
    client?.diary_answers && typeof client.diary_answers === "object" && !Array.isArray(client.diary_answers)
      ? client.diary_answers
      : client?.diaryAnswers && typeof client.diaryAnswers === "object" && !Array.isArray(client.diaryAnswers)
        ? client.diaryAnswers
        : undefined;

  return {
    ...base,
    codice_cliente: String(client?.codice_cliente || formatClientCode(id)),
    telefoni_secondari: toStringArray(client?.telefoni_secondari),
    email_secondarie: toStringArray(client?.email_secondarie),
    name_quality: Math.round(toFiniteNumber(client?.name_quality, 0)),
    needs_review: Boolean(client?.needs_review),
    crm_verified: Boolean(client?.crm_verified),
    citta: String(client?.citta || client?.citta_di_residenza || "").trim() || null,
    professione: String(client?.professione || "").trim() || null,
    note_roberto: String(client?.note_roberto || "").trim() || null,
    intolleranze: String(client?.intolleranze || "").trim() || null,
    cibi_preferiti: String(client?.cibi_preferiti || "").trim() || null,
    vini_preferiti: String(client?.vini_preferiti || "").trim() || null,
    spazi_del_cuore: String(client?.spazi_del_cuore || "").trim() || null,
    anniversario: String(client?.anniversario || "").trim() || null,
    esperienze_location: Array.isArray(client?.esperienze_location) ? client.esperienze_location : [],
    ...(explicitDiaryAnswers !== undefined ? { diary_answers: explicitDiaryAnswers } : {}),
    diary_progress: Math.round(toFiniteNumber(client?.diary_progress ?? client?.diaryProgress, 0)),
    data_sognata: String(client?.data_sognata || client?.dataSognata || "").trim() || null,
  };
}

export function mapSupabaseRowToClient(row: any): any {
  const id = String(row?.id || "");
  return {
    ...row,
    id,
    codice_cliente: row?.codice_cliente || formatClientCode(id),
    nome: String(row?.nome || "").trim() || DEFAULT_UNKNOWN_CLIENT_NAME,
    cognome: String(row?.cognome || "").trim(),
    email: String(row?.email || "").trim(),
    telefono: String(row?.telefono || "").trim(),
    partner: String(row?.partner || row?.sposera_nome || "").trim() || undefined,
    sposera_nome: String(row?.sposera_nome || row?.partner || "").trim() || undefined,
    tags: Array.isArray(row?.tags) ? row.tags : [],
    telefoni_secondari: Array.isArray(row?.telefoni_secondari) ? row.telefoni_secondari : [],
    email_secondarie: Array.isArray(row?.email_secondarie) ? row.email_secondarie : [],
    esperienze_location: Array.isArray(row?.esperienze_location) ? row.esperienze_location : [],
    diaryAnswers: row?.diary_answers && typeof row.diary_answers === "object" ? row.diary_answers : undefined,
    diaryProgress: typeof row?.diary_progress === "number" ? row.diary_progress : undefined,
    dataSognata: row?.data_sognata || undefined,
  };
}

function quoteColumnsForCaps(
  caps: SupabaseSchemaCapabilities,
  kind: "base" | "extended" | "calendar"
): string {
  const raw =
    kind === "calendar" && caps.hasQuotesExtended
      ? CALENDAR_QUOTE_COLUMNS
      : kind === "extended" && caps.hasQuotesExtended
        ? QUOTE_EXTENDED_COLUMNS
        : QUOTE_BASE_COLUMNS;
  if (caps.hasQuotesScontoFisso === false) {
    return raw.replace(/,sconto_fisso(?=,|$)/g, "");
  }
  return raw;
}

export function mapQuoteToSupabaseRow(
  quote: any,
  extended: boolean,
  includeScontoFisso: boolean = true
): Record<string, any> {
  const id = String(quote?.id || "").trim();
  const base: Record<string, any> = {
    id,
    client_id: String(quote?.client_id || quote?.clients?.id || "").trim() || null,
    tipo_evento: String(quote?.tipo_evento || "eventi").trim() || "eventi",
    data_evento: isoDatePart(quote?.data_evento) || String(quote?.data_evento || "").trim() || null,
    turno: String(quote?.turno || "pranzo").trim() || "pranzo",
    tipo_esclusiva: String(quote?.tipo_esclusiva || "esclusiva").trim() || "esclusiva",
    formula_opzione: String(quote?.formula_opzione || "").trim() || null,
    spazi_riservati: toStringArray(quote?.spazi_riservati),
    numero_ospiti: toFiniteNumber(quote?.numero_ospiti, 0),
    prezzo: toFiniteNumber(quote?.prezzo, 0),
    ...(includeScontoFisso !== false ? { sconto_fisso: toFiniteNumber(quote?.sconto_fisso, 0) } : {}),
    totale_calcolato: toFiniteNumber(quote?.totale_calcolato ?? quote?.prezzo, 0),
    importo_caparra:
      quote?.importo_caparra != null && Number.isFinite(Number(quote.importo_caparra))
        ? toFiniteNumber(quote.importo_caparra, 0)
        : null,
    importo_secondo_acconto:
      quote?.importo_secondo_acconto != null &&
      Number.isFinite(Number(quote.importo_secondo_acconto))
        ? toFiniteNumber(quote.importo_secondo_acconto, 0)
        : null,
    status: String(quote?.status || "bozza").trim() || "bozza",
    data_firma: toValidIsoOrNull(quote?.data_firma || quote?.signed_at),
    items: Array.isArray(quote?.items) ? quote.items : [],
    created_at: toValidIsoOrNow(quote?.created_at),
    updated_at: toValidIsoOrNow(quote?.updated_at),
  };

  if (!extended) return base;

  return {
    ...base,
    gcal_id: String(quote?.gcal_id || "").trim() || null,
    calendar_id: String(quote?.calendar_id || "").trim() || null,
    calendar_name: String(quote?.calendar_name || "").trim() || null,
    event_kind: String(quote?.event_kind || "evento").trim(),
    sotto_tipo_evento: String(quote?.sotto_tipo_evento || "").trim() || null,
    contract_code: String(quote?.contract_code || "").trim() || null,
    codice_evento: String(quote?.codice_evento || formatEventCode(id, quote?.contract_code)),
    is_verbal_confirmation: Boolean(quote?.is_verbal_confirmation),
    is_option_deadline: Boolean(quote?.is_option_deadline),
    is_amici: Boolean(quote?.is_amici),
    acconto_nota: String(quote?.acconto_nota || "").trim() || null,
    rito_nota: String(quote?.rito_nota || "").trim() || null,
    note_pulite: String(quote?.note_pulite || quote?.note || "").trim() || null,
    note_visita_segreteria: String(quote?.note_visita_segreteria || "").trim() || null,
    gcal_raw_summary: String(quote?.gcal_raw_summary || "").trim() || null,
    gcal_raw_description: String(quote?.gcal_raw_description || "").trim() || null,
    start_at: String(quote?.start_at || "").trim() || null,
    end_at: String(quote?.end_at || "").trim() || null,
    location: String(quote?.location || "laterradegliaranci").trim(),
    source: String(quote?.source || "gestionale").trim(),
    etag: String(quote?.etag || "").trim() || null,
    gcal_updated_at: String(quote?.gcal_updated_at || "").trim() || null,
  };
}

export function resolveManualOverrideForEvent(
  overrides: Record<string, ManualEventOverride> | undefined | null,
  ev: Partial<GoogleCalendarEvent> | null | undefined,
  fallbackQuoteId?: string
): ManualEventOverride | undefined {
  if (!overrides || typeof overrides !== "object") return undefined;
  const gcalId = String(ev?.gcal_id || ev?.id || "").trim();
  const candidates = [
    fallbackQuoteId,
    ev?.tda_entity_id ? String(ev.tda_entity_id) : "",
    gcalId ? `gcal:${gcalId}` : "",
    gcalId ? `gcal-ev-${gcalId}` : "",
    gcalId ? `gcal-appt-${gcalId}` : "",
    ev?.id ? String(ev.id) : "",
    gcalId,
  ].filter(Boolean) as string[];
  for (const key of candidates) {
    if (overrides[key]) return overrides[key];
  }
  return undefined;
}

export function mapGCalEventToQuoteRow(
  ev: GoogleCalendarEvent,
  existingQuote: any | undefined,
  extended: boolean,
  manualOverride?: ManualEventOverride,
  includeScontoFisso: boolean = true
): Record<string, any> | null {
  if (!ev || ev.event_kind === "appuntamento" || ev.event_kind === "interno") return null;
  const dataEvento = isoDatePart(ev.start);
  if (!dataEvento) return null;

  const gcalId = String(ev.gcal_id || ev.id || "").trim();
  const quoteId = String(ev.tda_entity_id || existingQuote?.id || `gcal-ev-${gcalId}`);
  const overrideClientId = String(manualOverride?.clientId || "").trim();
  const clientId =
    overrideClientId || String(ev.client_id || existingQuote?.client_id || "").trim() || null;
  const spaceInfo = mapLocationToSpazi(ev.location);
  const effectiveSottoTipo =
    String(manualOverride?.sottoTipoEvento || "").trim() ||
    ev.sotto_tipo_evento ||
    (ev.tipo_evento === "wedding" ? "Matrimonio" : "Evento Privato");
  const isWedding = manualOverride?.sottoTipoEvento
    ? manualOverride.tipoEvento === "wedding" || /matrimon|wedding/i.test(manualOverride.sottoTipoEvento)
    : ev.tipo_evento === "wedding";
  const isUnpaidConfirmation = isQuestionMarkUnpaidEvent(ev);
  const isOpzione =
    !isUnpaidConfirmation && (ev.event_kind === "opzione" || Boolean(ev.is_option_deadline));
  const isAmici = ev.event_kind === "amici" || Boolean(ev.is_amici);

  // Preserva integralmente prezzi, items, caparre/acconti, status firmato o data_firma già lavorati nel gestionale!
  const hasCommercialData =
    Boolean(existingQuote) &&
    (toFiniteNumber(existingQuote.totale_calcolato, 0) > 0 ||
      toFiniteNumber(existingQuote.prezzo, 0) > 0 ||
      toFiniteNumber(existingQuote.importo_caparra, 0) > 0 ||
      toFiniteNumber(existingQuote.importo_secondo_acconto, 0) > 0 ||
      (Array.isArray(existingQuote.items) && existingQuote.items.length > 0) ||
      Boolean(existingQuote.data_firma));

  const quoteObj = {
    id: quoteId,
    client_id: clientId,
    tipo_evento: manualOverride?.sottoTipoEvento
      ? isWedding
        ? "wedding"
        : "eventi"
      : hasCommercialData
        ? existingQuote.tipo_evento
        : isWedding
          ? "wedding"
          : "eventi",
    data_evento: dataEvento,
    turno: hasCommercialData && existingQuote.turno ? existingQuote.turno : inferTurnoFromStart(ev.start),
    tipo_esclusiva:
      hasCommercialData && existingQuote.tipo_esclusiva
        ? existingQuote.tipo_esclusiva
        : spaceInfo.tipo_esclusiva,
    formula_opzione:
      hasCommercialData && existingQuote.formula_opzione
        ? existingQuote.formula_opzione
        : spaceInfo.formula_opzione,
    spazi_riservati:
      hasCommercialData && Array.isArray(existingQuote.spazi_riservati) && existingQuote.spazi_riservati.length > 0
        ? existingQuote.spazi_riservati
        : spaceInfo.spazi_riservati,
    numero_ospiti:
      hasCommercialData && toFiniteNumber(existingQuote.numero_ospiti, 0) > 0
        ? existingQuote.numero_ospiti
        : toFiniteNumber(ev.ospiti_previsti, 0),
    prezzo: hasCommercialData ? toFiniteNumber(existingQuote.prezzo, 0) : 0,
    sconto_fisso: hasCommercialData ? toFiniteNumber(existingQuote.sconto_fisso, 0) : 0,
    totale_calcolato: hasCommercialData ? toFiniteNumber(existingQuote.totale_calcolato, 0) : 0,
    importo_caparra:
      hasCommercialData && existingQuote.importo_caparra != null
        ? toFiniteNumber(existingQuote.importo_caparra, 0)
        : null,
    importo_secondo_acconto:
      hasCommercialData && existingQuote.importo_secondo_acconto != null
        ? toFiniteNumber(existingQuote.importo_secondo_acconto, 0)
        : null,
    status: hasCommercialData ? existingQuote.status : isOpzione ? "opzione" : "firmato",
    data_firma: hasCommercialData ? existingQuote.data_firma : null,
    items: hasCommercialData && Array.isArray(existingQuote.items) ? existingQuote.items : [],
    created_at: existingQuote?.created_at || ev.imported_at || new Date().toISOString(),
    updated_at: new Date().toISOString(),
    gcal_id: gcalId,
    calendar_id: ev.calendar_id || null,
    calendar_name: ev.calendar_name || "Segreteria",
    event_kind: isAmici ? "amici" : isUnpaidConfirmation ? "evento" : ev.event_kind || "evento",
    sotto_tipo_evento: effectiveSottoTipo,
    contract_code: ev.contract_code || null,
    codice_evento: formatEventCode(quoteId, ev.contract_code),
    is_verbal_confirmation: isUnpaidConfirmation,
    is_option_deadline: Boolean(ev.is_option_deadline),
    is_amici: isAmici,
    acconto_nota: ev.acconto_nota || null,
    rito_nota: ev.rito_nota || null,
    note_pulite: ev.note_pulite || null,
    note_visita_segreteria: [
      ev.note_pulite || "",
      `Calendario ${ev.calendar_name || "Segreteria"} · Voce originale: ${ev.summary}`,
    ]
      .filter(Boolean)
      .join("\n"),
    gcal_raw_summary: ev.summary || null,
    gcal_raw_description: ev.description || null,
    start_at: ev.start || null,
    end_at: ev.end || null,
    location: ev.location || "laterradegliaranci",
    source: hasCommercialData ? existingQuote.source || "gestionale" : "google_calendar",
    etag: ev.etag || null,
    gcal_updated_at: ev.updated_at || null,
  };

  return mapQuoteToSupabaseRow(quoteObj, extended, includeScontoFisso);
}

export function mapGCalEventToRow(ev: GoogleCalendarEvent): Record<string, any> {
  const gcalId = String(ev.gcal_id || ev.id || "").trim();
  return {
    id: String(ev.id || `gcal-${gcalId}`),
    gcal_id: gcalId,
    client_id: String(ev.client_id || "").trim() || null,
    summary: String(ev.summary || "").trim() || "(Senza titolo)",
    description: String(ev.description || ""),
    location: String(ev.location || "laterradegliaranci"),
    calendar_id: String(ev.calendar_id || "").trim() || null,
    calendar_name: String(ev.calendar_name || "").trim() || null,
    event_kind: String(ev.event_kind || "evento"),
    tipo_evento: String(ev.tipo_evento || "privato"),
    sotto_tipo_evento: String(ev.sotto_tipo_evento || "").trim() || null,
    start_at: String(ev.start || ""),
    end_at: String(ev.end || "").trim() || null,
    is_verbal_confirmation: Boolean(ev.is_verbal_confirmation),
    is_option_deadline: Boolean(ev.is_option_deadline),
    is_amici: Boolean(ev.is_amici),
    client_nome: String(ev.client_nome || "").trim() || null,
    client_cognome: String(ev.client_cognome || "").trim() || null,
    client_partner: String(ev.client_partner || "").trim() || null,
    client_telefono: String(ev.client_telefono || "").trim() || null,
    all_phones: toStringArray(ev.all_phones),
    client_email: String(ev.client_email || "").trim() || null,
    all_emails: toStringArray(ev.all_emails),
    contract_code: String(ev.contract_code || "").trim() || null,
    ospiti_previsti:
      ev.ospiti_previsti != null && Number.isFinite(Number(ev.ospiti_previsti))
        ? Math.round(Number(ev.ospiti_previsti))
        : null,
    data_evento_presunta: String(ev.data_evento_presunta || "").trim() || null,
    modalita_appuntamento: String(ev.modalita_appuntamento || "").trim() || null,
    acconto_nota: String(ev.acconto_nota || "").trim() || null,
    rito_nota: String(ev.rito_nota || "").trim() || null,
    note_pulite: String(ev.note_pulite || "").trim() || null,
    is_returning_client: Boolean(ev.is_returning_client),
    is_open_day_lead: Boolean(ev.is_open_day_lead),
    name_quality: Math.round(toFiniteNumber(ev.name_quality, 0)),
    has_incomplete_data: Boolean(ev.has_incomplete_data),
    tda_entity_type: ev.tda_entity_type || null,
    tda_entity_id: ev.tda_entity_id || null,
    etag: ev.etag || null,
    gcal_updated_at: ev.updated_at || null,
    imported_at: toValidIsoOrNow(ev.imported_at),
    updated_at: new Date().toISOString(),
  };
}

export function mapRowToGCalEvent(row: any): GoogleCalendarEvent {
  const isUnpaidQ = isQuestionMarkUnpaidEvent(row);
  const normalizedKind =
    isUnpaidQ && row.event_kind === "opzione"
      ? "evento"
      : ((row.event_kind || "evento") as GoogleCalendarEvent["event_kind"]);
  return {
    id: String(row.id),
    gcal_id: String(row.gcal_id || row.id),
    client_id: row.client_id ? String(row.client_id) : undefined,
    summary: String(row.summary || ""),
    description: row.description || "",
    location: (row.location || "laterradegliaranci") as GoogleCalendarEvent["location"],
    calendar_id: row.calendar_id || undefined,
    calendar_name: row.calendar_name || undefined,
    event_kind: normalizedKind,
    tipo_evento: (row.tipo_evento || "privato") as GoogleCalendarEvent["tipo_evento"],
    sotto_tipo_evento: row.sotto_tipo_evento || undefined,
    start: String(row.start_at || ""),
    end: String(row.end_at || row.start_at || ""),
    is_verbal_confirmation: Boolean(row.is_verbal_confirmation),
    is_option_deadline: Boolean(row.is_option_deadline),
    is_amici: Boolean(row.is_amici),
    client_nome: row.client_nome || undefined,
    client_cognome: row.client_cognome || undefined,
    client_partner: row.client_partner || undefined,
    client_telefono: row.client_telefono || undefined,
    all_phones: Array.isArray(row.all_phones) ? row.all_phones : undefined,
    client_email: row.client_email || undefined,
    all_emails: Array.isArray(row.all_emails) ? row.all_emails : undefined,
    contract_code: row.contract_code || undefined,
    ospiti_previsti: row.ospiti_previsti != null ? Number(row.ospiti_previsti) : undefined,
    data_evento_presunta: row.data_evento_presunta || undefined,
    modalita_appuntamento: row.modalita_appuntamento || undefined,
    acconto_nota: row.acconto_nota || undefined,
    rito_nota: row.rito_nota || undefined,
    note_pulite: row.note_pulite || undefined,
    is_returning_client: Boolean(row.is_returning_client),
    is_open_day_lead: Boolean(row.is_open_day_lead),
    name_quality: row.name_quality != null ? Number(row.name_quality) : undefined,
    has_incomplete_data: Boolean(row.has_incomplete_data),
    tda_entity_type: row.tda_entity_type || undefined,
    tda_entity_id: row.tda_entity_id || undefined,
    etag: row.etag || undefined,
    updated_at: row.gcal_updated_at || row.updated_at || undefined,
    imported_at: row.imported_at || new Date().toISOString(),
  };
}

export function mapAppointmentToSupabaseRow(appt: Appointment & { gcal_id?: string; source?: string; calendar_id?: string; calendar_name?: string; location?: string; gcal_raw_summary?: string; modalita?: string }): Record<string, any> {
  return {
    id: String(appt.id),
    client_id: appt.client_id ? String(appt.client_id) : null,
    gcal_id: appt.gcal_id || null,
    tipo: appt.tipo === "wedding" ? "wedding" : "privato",
    sotto_tipo_evento: appt.sotto_tipo_evento || null,
    nome: String(appt.nome || "").trim() || DEFAULT_UNKNOWN_CLIENT_NAME,
    cognome: appt.cognome || null,
    partner_nome: appt.partnerNome || null,
    partner_cognome: appt.partnerCognome || null,
    telefono: String(appt.telefono || ""),
    email: appt.email || null,
    data_ora: appt.dataOra || null,
    data_appuntamento: isoDatePart(appt.dataAppuntamento || appt.dataOra) || null,
    orario_appuntamento: appt.orarioAppuntamento || null,
    data_evento_presunta: appt.dataEventoPresunta || null,
    modalita: appt.modalita || null,
    interesse: appt.interesse || "da_definire",
    ospiti_previsti:
      appt.ospitiPrevisti != null && Number.isFinite(Number(appt.ospitiPrevisti))
        ? Math.round(Number(appt.ospitiPrevisti))
        : null,
    canale: appt.canale || "telefono",
    stato: appt.stato || "confermato",
    note: appt.note || null,
    preferenze: appt.preferenze || null,
    calendar_id: appt.calendar_id || null,
    calendar_name: appt.calendar_name || null,
    location: appt.location || "laterradegliaranci",
    gcal_raw_summary: appt.gcal_raw_summary || null,
    source: appt.source || "gestionale",
    created_at: toValidIsoOrNow(appt.created_at),
    updated_at: toValidIsoOrNow(appt.updated_at),
  };
}

export function mapSupabaseRowToAppointment(row: any): Appointment {
  return {
    id: String(row.id),
    client_id: row.client_id ? String(row.client_id) : undefined,
    tipo: row.tipo === "wedding" ? "wedding" : "privato",
    sotto_tipo_evento: row.sotto_tipo_evento || undefined,
    nome: String(row.nome || DEFAULT_UNKNOWN_CLIENT_NAME),
    cognome: row.cognome || undefined,
    partnerNome: row.partner_nome || undefined,
    partnerCognome: row.partner_cognome || undefined,
    telefono: String(row.telefono || ""),
    email: row.email || undefined,
    dataOra: String(row.data_ora || `${row.data_appuntamento || ""}T${row.orario_appuntamento || "11:00"}`),
    dataAppuntamento: String(row.data_appuntamento || isoDatePart(row.data_ora)),
    orarioAppuntamento: String(row.orario_appuntamento || isoTimePart(row.data_ora)),
    dataEventoPresunta: row.data_evento_presunta || undefined,
    interesse: (row.interesse || "da_definire") as Appointment["interesse"],
    ospitiPrevisti: row.ospiti_previsti != null ? Number(row.ospiti_previsti) : undefined,
    canale: (row.canale || "telefono") as Appointment["canale"],
    stato: (row.stato || "confermato") as Appointment["stato"],
    note: row.note || undefined,
    preferenze: row.preferenze || undefined,
    created_at: row.created_at || new Date().toISOString(),
    updated_at: row.updated_at || undefined,
  };
}

function mapGCalAppointmentToRow(
  ev: GoogleCalendarEvent,
  existingAppt?: Appointment,
  manualOverride?: ManualEventOverride
): Record<string, any> | null {
  if (!ev || ev.event_kind !== "appuntamento") return null;
  const dataAppuntamento = isoDatePart(ev.start);
  if (!dataAppuntamento) return null;
  const gcalId = String(ev.gcal_id || ev.id || "").trim();
  const id = String(ev.tda_entity_id || existingAppt?.id || `gcal-appt-${gcalId}`);
  const todayIso = new Date().toISOString().slice(0, 10);
  const overrideClientId = String(manualOverride?.clientId || "").trim();
  const effectiveSottoTipo = manualOverride?.sottoTipoEvento || ev.sotto_tipo_evento;
  const isWedding = manualOverride?.sottoTipoEvento
    ? manualOverride.tipoEvento === "wedding" || /matrimon|wedding/i.test(manualOverride.sottoTipoEvento)
    : ev.tipo_evento === "wedding";

  return mapAppointmentToSupabaseRow({
    id,
    client_id: overrideClientId || ev.client_id || existingAppt?.client_id,
    gcal_id: gcalId,
    tipo: isWedding ? "wedding" : "privato",
    sotto_tipo_evento: effectiveSottoTipo,
    nome: ev.client_nome || existingAppt?.nome || DEFAULT_UNKNOWN_CLIENT_NAME,
    cognome: ev.client_cognome || existingAppt?.cognome,
    partnerNome: ev.client_partner || existingAppt?.partnerNome,
    partnerCognome: existingAppt?.partnerCognome,
    telefono: ev.client_telefono || existingAppt?.telefono || "",
    email: ev.client_email || existingAppt?.email,
    dataOra: ev.start,
    dataAppuntamento,
    orarioAppuntamento: isoTimePart(ev.start),
    dataEventoPresunta: ev.data_evento_presunta || existingAppt?.dataEventoPresunta,
    modalita: ev.modalita_appuntamento,
    interesse: existingAppt?.interesse || mapLocationToInteresse(ev.location),
    ospitiPrevisti: ev.ospiti_previsti ?? existingAppt?.ospitiPrevisti,
    canale:
      existingAppt?.canale ||
      (ev.modalita_appuntamento === "Video Call" || ev.modalita_appuntamento === "Call"
        ? "sito_web"
        : "telefono"),
    stato: existingAppt?.stato || (dataAppuntamento < todayIso ? "effettuato" : "confermato"),
    note: [
      ev.note_pulite || "",
      `[Google Calendar · ${ev.calendar_name || "Segreteria"}] ${ev.summary}`,
    ]
      .filter(Boolean)
      .join("\n"),
    preferenze: existingAppt?.preferenze,
    calendar_id: ev.calendar_id,
    calendar_name: ev.calendar_name,
    location: ev.location,
    gcal_raw_summary: ev.summary,
    source: existingAppt ? "gestionale" : "google_calendar",
    created_at: existingAppt?.created_at || ev.imported_at || new Date().toISOString(),
    updated_at: new Date().toISOString(),
  });
}

function mapPaymentToRow(p: Payment & { client_id?: string }): Record<string, any> {
  return {
    id: String(p.id),
    quote_id: String(p.quote_id),
    client_id: p.client_id ? String(p.client_id) : null,
    data_incasso: String(p.data_incasso || new Date().toISOString().slice(0, 10)),
    importo_cents: Math.round(toFiniteNumber(p.importo_cents, 0)),
    metodo: String(p.metodo || "bonifico"),
    incassato_da: String(p.incassato_da || "santo_stefano"),
    natura: p.natura === "extra" ? "extra" : "ufficiale",
    riferimento: p.riferimento || null,
    note: p.note || null,
    stato: p.stato === "annullato" ? "annullato" : "valido",
    annullato_motivo: p.annullato_motivo || null,
    annullato_at: p.annullato_at || null,
    registrato_da: String(p.registrato_da || "direzione"),
    created_at: toValidIsoOrNow(p.created_at),
  };
}

function mapRowToPayment(row: any): Payment {
  return {
    id: String(row.id),
    quote_id: String(row.quote_id || ""),
    data_incasso: String(row.data_incasso || ""),
    importo_cents: Number(row.importo_cents) || 0,
    metodo: (row.metodo || "bonifico") as Payment["metodo"],
    incassato_da: (row.incassato_da || "santo_stefano") as Payment["incassato_da"],
    natura: row.natura === "extra" ? "extra" : "ufficiale",
    riferimento: row.riferimento || undefined,
    note: row.note || undefined,
    stato: row.stato === "annullato" ? "annullato" : "valido",
    annullato_motivo: row.annullato_motivo || undefined,
    annullato_at: row.annullato_at || undefined,
    registrato_da: String(row.registrato_da || "direzione"),
    created_at: row.created_at || new Date().toISOString(),
  };
}

function mapTicketToRow(t: ServiceTicket): Record<string, any> {
  return {
    id: String(t.id),
    quote_id: String(t.quote_id),
    client_id: t.client_id ? String(t.client_id) : null,
    client_name: t.client_name || null,
    client_email: t.client_email || null,
    client_phone: t.client_phone || null,
    event_date: t.event_date || null,
    tipo_evento: t.tipo_evento || null,
    servizi: Array.isArray(t.servizi) ? t.servizi : [],
    note_sposi: t.note_sposi || null,
    status: t.status || "nuovo",
    note_direzione: t.note_direzione || null,
    allegato_b_id: t.allegato_b_id || null,
    created_at: toValidIsoOrNow(t.created_at),
    updated_at: toValidIsoOrNow(t.updated_at),
  };
}

function mapRowToTicket(row: any): ServiceTicket {
  return {
    id: String(row.id),
    quote_id: String(row.quote_id || ""),
    client_id: row.client_id || undefined,
    client_name: row.client_name || undefined,
    client_email: row.client_email || undefined,
    client_phone: row.client_phone || undefined,
    event_date: row.event_date || undefined,
    tipo_evento: row.tipo_evento || undefined,
    servizi: Array.isArray(row.servizi) ? row.servizi : [],
    note_sposi: row.note_sposi || undefined,
    status: (row.status || "nuovo") as ServiceTicket["status"],
    note_direzione: row.note_direzione || undefined,
    allegato_b_id: row.allegato_b_id || undefined,
    created_at: row.created_at || new Date().toISOString(),
    updated_at: row.updated_at || undefined,
  };
}

function mapExtraQuoteToRow(eq: ExtraQuote): Record<string, any> {
  return {
    id: String(eq.id),
    quote_id: String(eq.quote_id),
    items: Array.isArray(eq.items) ? eq.items : [],
    totale: toFiniteNumber(eq.totale, 0),
    totale_santo_stefano: toFiniteNumber(eq.totale_santo_stefano, 0),
    totale_iovino: toFiniteNumber(eq.totale_iovino, 0),
    note_interne: eq.note_interne || null,
    created_at: toValidIsoOrNow(eq.created_at),
    updated_at: toValidIsoOrNow(eq.updated_at),
  };
}

function mapRowToExtraQuote(row: any): ExtraQuote {
  return {
    id: String(row.id),
    quote_id: String(row.quote_id || ""),
    items: Array.isArray(row.items) ? row.items : [],
    totale: Number(row.totale) || 0,
    totale_santo_stefano: Number(row.totale_santo_stefano) || 0,
    totale_iovino: Number(row.totale_iovino) || 0,
    note_interne: row.note_interne || undefined,
    created_at: row.created_at || new Date().toISOString(),
    updated_at: row.updated_at || undefined,
  };
}

/* ------------------------------------------------------------------ */
/* Letture & Scritture Relazionali Primarie                            */
/* ------------------------------------------------------------------ */

export async function fetchAllClientsFromSupabase(force = false): Promise<any[]> {
  if (!isSupabasePrimaryEnabled()) return [];
  const cached = readCache.get("clients");
  if (!force && cached && Date.now() - cached.ts < READ_CACHE_TTL_MS) {
    return cached.data;
  }
  if (!force) {
    const existing = readInFlight.get("clients");
    if (existing) return existing;
  }

  const p = (async () => {
    const caps = await probeSupabaseRelationalSchema();
    if (!caps.hasClientsBase) return [];

    const cols = caps.hasClientsExtended ? CLIENT_LIST_COLUMNS : CLIENT_BASE_COLUMNS;
    const rows = await fetchAllRowsPaginated("clients", cols, { column: "created_at", ascending: false });
    const mapped = rows.map(mapSupabaseRowToClient);
    readCache.set("clients", { data: mapped, ts: Date.now() });
    return mapped;
  })();

  if (!force) readInFlight.set("clients", p);
  try {
    return await p;
  } finally {
    if (readInFlight.get("clients") === p) readInFlight.delete("clients");
  }
}

export async function getClientByIdFromSupabase(clientId: string): Promise<any | null> {
  const id = String(clientId || "").trim();
  if (!id || !isSupabasePrimaryEnabled()) return null;

  // Mai leggere dalla cache lista `clients` (priva di `diary_answers`): usa cache dedicata estesa.
  const extCacheKey = `client_ext:${id}`;
  const cachedExt = readCache.get(extCacheKey);
  if (cachedExt && Date.now() - cachedExt.ts < READ_CACHE_TTL_MS) {
    return cachedExt.data;
  }

  const caps = await probeSupabaseRelationalSchema();
  if (!caps.hasClientsBase) return null;

  const cols = caps.hasClientsExtended ? CLIENT_EXTENDED_COLUMNS : CLIENT_BASE_COLUMNS;
  const supabase = getClient();
  const { data, error } = await supabase.from("clients").select(cols).eq("id", id).maybeSingle();
  if (error || !data) return null;
  const mapped = mapSupabaseRowToClient(data);
  readCache.set(extCacheKey, { data: mapped, ts: Date.now() });
  return mapped;
}

export async function upsertClientsToSupabase(
  clients: any[]
): Promise<{ ok: boolean; count: number; errors: string[] }> {
  if (!isSupabasePrimaryEnabled()) return { ok: true, count: 0, errors: [] };
  const caps = await probeSupabaseRelationalSchema();
  if (!caps.hasClientsBase) return { ok: false, count: 0, errors: ["clients_table_unavailable"] };

  const rows = (clients || [])
    .filter((c) => c && c.id && !isDemoEntity(c))
    .map((c) => mapClientToSupabaseRow(c, caps.hasClientsExtended));
  if (rows.length === 0) return { ok: true, count: 0, errors: [] };

  const res = await upsertRowsInChunks("clients", rows, "id");
  invalidateSupabaseDbCache("clients");
  return { ok: res.errors.length === 0, count: res.count, errors: res.errors };
}

function enrichQuoteRowsWithClients(quoteRows: any[], clients: any[]): any[] {
  const clientsById = new Map<string, any>();
  for (const c of clients || []) {
    if (c?.id) clientsById.set(String(c.id), c);
  }

  return (quoteRows || []).map((q: any) => {
    const cid = String(q.client_id || "").trim();
    const linkedClient = cid ? clientsById.get(cid) || null : null;
    const isGcal =
      String(q.source || "") === "google_calendar" ||
      String(q.id || "").startsWith("gcal-ev-") ||
      Boolean(q.gcal_id);
    const isLegacyUnpaidQ =
      String(q.status || "").toLowerCase() === "opzione" && isQuestionMarkUnpaidEvent(q);
    return {
      ...q,
      ...(isLegacyUnpaidQ
        ? { status: "firmato", event_kind: "evento", is_verbal_confirmation: true }
        : {}),
      codice_evento: q.codice_evento || formatEventCode(String(q.id || ""), q.contract_code),
      ...(isGcal ? { is_gcal_projected: true, source: q.source || "google_calendar" } : {}),
      clients: linkedClient,
    };
  });
}

export async function fetchAllQuotesFromSupabase(force = false): Promise<any[]> {
  if (!isSupabasePrimaryEnabled()) return [];
  const cached = readCache.get("quotes");
  if (!force && cached && Date.now() - cached.ts < READ_CACHE_TTL_MS) {
    return cached.data;
  }
  if (!force) {
    const existing = readInFlight.get("quotes");
    if (existing) return existing;
  }

  const p = (async () => {
    const caps = await probeSupabaseRelationalSchema();
    if (!caps.hasQuotesBase) return [];

    const qCols = quoteColumnsForCaps(caps, "extended");
    const [quoteRows, clients] = await Promise.all([
      fetchAllRowsPaginated("quotes", qCols, { column: "created_at", ascending: false }),
      fetchAllClientsFromSupabase(force).catch(() => []),
    ]);

    const enriched = enrichQuoteRowsWithClients(quoteRows, clients);
    readCache.set("quotes", { data: enriched, ts: Date.now() });
    return enriched;
  })();

  if (!force) readInFlight.set("quotes", p);
  try {
    return await p;
  } finally {
    if (readInFlight.get("quotes") === p) readInFlight.delete("quotes");
  }
}

export async function upsertQuotesToSupabase(
  quotes: any[]
): Promise<{ ok: boolean; count: number; errors: string[] }> {
  if (!isSupabasePrimaryEnabled()) return { ok: true, count: 0, errors: [] };
  const caps = await probeSupabaseRelationalSchema();
  if (!caps.hasQuotesBase) return { ok: false, count: 0, errors: ["quotes_table_unavailable"] };

  const rows = (quotes || [])
    .filter((q) => q && q.id && !isDemoEntity(q))
    .map((q) => mapQuoteToSupabaseRow(q, caps.hasQuotesExtended, caps.hasQuotesScontoFisso !== false));
  if (rows.length === 0) return { ok: true, count: 0, errors: [] };

  const res = await upsertRowsInChunks("quotes", rows, "id");
  invalidateSupabaseDbCache("quotes");
  return { ok: res.errors.length === 0, count: res.count, errors: res.errors };
}

export async function fetchAllAppointmentsFromSupabase(force = false): Promise<Appointment[] | null> {
  if (!isSupabasePrimaryEnabled()) return null;
  const caps = await probeSupabaseRelationalSchema();
  if (!caps.hasAppointmentsTable) return null;

  const cached = readCache.get("appointments");
  if (!force && cached && Date.now() - cached.ts < READ_CACHE_TTL_MS) {
    return cached.data;
  }

  const rows = await fetchAllRowsPaginated("appointments", APPOINTMENT_COLUMNS, {
    column: "data_appuntamento",
    ascending: false,
  });
  const mapped = rows.map(mapSupabaseRowToAppointment);
  readCache.set("appointments", { data: mapped, ts: Date.now() });
  return mapped;
}

export async function upsertAppointmentsToSupabase(
  appointments: Appointment[]
): Promise<{ ok: boolean; count: number; errors: string[] }> {
  if (!isSupabasePrimaryEnabled()) return { ok: true, count: 0, errors: [] };
  const caps = await probeSupabaseRelationalSchema();
  if (!caps.hasAppointmentsTable) return { ok: true, count: 0, errors: [] };

  const rows = (appointments || [])
    .filter((a) => a && a.id && !isDemoEntity(a))
    .map((a) => mapAppointmentToSupabaseRow(a));
  if (rows.length === 0) return { ok: true, count: 0, errors: [] };
  const res = await upsertRowsInChunks("appointments", rows, "id");
  invalidateSupabaseDbCache("appointments");
  return { ok: res.errors.length === 0, count: res.count, errors: res.errors };
}

export async function fetchAllPaymentsFromSupabase(force = false): Promise<Payment[] | null> {
  if (!isSupabasePrimaryEnabled()) return null;
  const caps = await probeSupabaseRelationalSchema();
  if (!caps.hasPaymentsTable) return null;

  const cached = readCache.get("payments");
  if (!force && cached && Date.now() - cached.ts < READ_CACHE_TTL_MS) {
    return cached.data;
  }
  const rows = await fetchAllRowsPaginated("payments", PAYMENT_COLUMNS, {
    column: "data_incasso",
    ascending: false,
  });
  const mapped = rows.map(mapRowToPayment);
  readCache.set("payments", { data: mapped, ts: Date.now() });
  return mapped;
}

export async function upsertPaymentsToSupabase(
  payments: Payment[]
): Promise<{ ok: boolean; count: number; errors: string[] }> {
  if (!isSupabasePrimaryEnabled()) return { ok: true, count: 0, errors: [] };
  const caps = await probeSupabaseRelationalSchema();
  if (!caps.hasPaymentsTable) return { ok: true, count: 0, errors: [] };

  const rows = (payments || []).filter((p) => p && p.id && !isDemoEntity(p)).map(mapPaymentToRow);
  if (rows.length === 0) return { ok: true, count: 0, errors: [] };
  const res = await upsertRowsInChunks("payments", rows, "id");
  invalidateSupabaseDbCache("payments");
  return { ok: res.errors.length === 0, count: res.count, errors: res.errors };
}

export async function fetchAllServiceTicketsFromSupabase(force = false): Promise<ServiceTicket[] | null> {
  if (!isSupabasePrimaryEnabled()) return null;
  const caps = await probeSupabaseRelationalSchema();
  if (!caps.hasServiceTicketsTable) return null;

  const cached = readCache.get("service_tickets");
  if (!force && cached && Date.now() - cached.ts < READ_CACHE_TTL_MS) {
    return cached.data;
  }
  const rows = await fetchAllRowsPaginated("service_tickets", TICKET_COLUMNS, {
    column: "created_at",
    ascending: false,
  });
  const mapped = rows.map(mapRowToTicket);
  readCache.set("service_tickets", { data: mapped, ts: Date.now() });
  return mapped;
}

export async function upsertServiceTicketsToSupabase(
  tickets: ServiceTicket[]
): Promise<{ ok: boolean; count: number; errors: string[] }> {
  if (!isSupabasePrimaryEnabled()) return { ok: true, count: 0, errors: [] };
  const caps = await probeSupabaseRelationalSchema();
  if (!caps.hasServiceTicketsTable) return { ok: true, count: 0, errors: [] };

  const rows = (tickets || []).filter((t) => t && t.id && !isDemoEntity(t)).map(mapTicketToRow);
  if (rows.length === 0) return { ok: true, count: 0, errors: [] };
  const res = await upsertRowsInChunks("service_tickets", rows, "id");
  invalidateSupabaseDbCache("service_tickets");
  return { ok: res.errors.length === 0, count: res.count, errors: res.errors };
}

export async function fetchAllExtraQuotesFromSupabase(force = false): Promise<ExtraQuote[] | null> {
  if (!isSupabasePrimaryEnabled()) return null;
  const caps = await probeSupabaseRelationalSchema();
  if (!caps.hasExtraQuotesTable) return null;

  const cached = readCache.get("extra_quotes");
  if (!force && cached && Date.now() - cached.ts < READ_CACHE_TTL_MS) {
    return cached.data;
  }
  const rows = await fetchAllRowsPaginated("extra_quotes", EXTRA_QUOTE_COLUMNS, {
    column: "updated_at",
    ascending: false,
  });
  const mapped = rows.map(mapRowToExtraQuote);
  readCache.set("extra_quotes", { data: mapped, ts: Date.now() });
  return mapped;
}

export async function upsertExtraQuotesToSupabase(
  extraQuotes: ExtraQuote[]
): Promise<{ ok: boolean; count: number; errors: string[] }> {
  if (!isSupabasePrimaryEnabled()) return { ok: true, count: 0, errors: [] };
  const caps = await probeSupabaseRelationalSchema();
  if (!caps.hasExtraQuotesTable) return { ok: true, count: 0, errors: [] };

  const rows = (extraQuotes || []).filter((e) => e && e.id && !isDemoEntity(e)).map(mapExtraQuoteToRow);
  if (rows.length === 0) return { ok: true, count: 0, errors: [] };
  const res = await upsertRowsInChunks("extra_quotes", rows, "id");
  invalidateSupabaseDbCache("extra_quotes");
  return { ok: res.errors.length === 0, count: res.count, errors: res.errors };
}

/* ------------------------------------------------------------------ */
/* Sincronizzazione Relazionale Google Calendar <-> Supabase           */
/* ------------------------------------------------------------------ */

export interface SyncGCalToSupabaseReport {
  ok: boolean;
  clientsUpserted: number;
  quotesUpserted: number;
  appointmentsUpserted: number;
  gcalEventsUpserted: number;
  staleGCalEventsRemoved: number;
  metaSaved: boolean;
  capabilities: SupabaseSchemaCapabilities;
  errors: string[];
}

/**
 * Legge l'intero stato Google Calendar da Supabase quando `gcal_events` è attiva e popolata.
 * Ritorna `null` se la tabella `gcal_events` non è ancora attiva/popolata (così il chiamante
 * usa il backup cifrato R2, ma fondendo comunque i `clients` da Supabase).
 */
export async function readGCalStateFromSupabase(): Promise<GCalCloudSyncState | null> {
  if (!isSupabasePrimaryEnabled()) return null;
  const caps = await probeSupabaseRelationalSchema();
  if (!caps.hasGCalEventsTable) return null;

  try {
    const supabase = getClient();
    const [eventRows, clients, metaRows] = await Promise.all([
      fetchAllRowsPaginated("gcal_events", GCAL_EVENT_COLUMNS, { column: "start_at", ascending: true }),
      fetchAllClientsFromSupabase(),
      caps.hasGCalSyncMetaTable
        ? supabase
            .from("gcal_sync_meta")
            .select("key,payload,updated_at")
            .in("key", ["sync_links", "anomalies", MANUAL_OVERRIDES_META_KEY])
            .then((r: any) => (Array.isArray(r?.data) ? r.data : []))
            .catch(() => [])
        : Promise.resolve([]),
    ]);

    if (eventRows.length === 0) return null;

    let syncLinks: Record<string, GCalSyncLink> = {};
    let anomalies: GCalSyncAnomaly[] = [];
    let manualOverrides: Record<string, ManualEventOverride> = {};
    let updatedAt = new Date().toISOString();

    for (const m of metaRows as any[]) {
      if (m.key === "sync_links" && m.payload && typeof m.payload === "object") {
        syncLinks = m.payload as Record<string, GCalSyncLink>;
      } else if (m.key === "anomalies" && Array.isArray(m.payload)) {
        anomalies = m.payload as GCalSyncAnomaly[];
      } else if (m.key === MANUAL_OVERRIDES_META_KEY && m.payload && typeof m.payload === "object") {
        manualOverrides = m.payload as Record<string, ManualEventOverride>;
      }
      if (m.updated_at && String(m.updated_at) > updatedAt) {
        updatedAt = String(m.updated_at);
      }
    }

    return {
      version: 1,
      updatedAt,
      events: eventRows.map(mapRowToGCalEvent),
      clients,
      syncLinks,
      anomalies,
      ...(Object.keys(manualOverrides).length > 0 ? { manualOverrides } : {}),
    };
  } catch (err: any) {
    console.warn("[supabaseDb] Errore lettura stato GCal da Supabase:", err?.message || err);
    return null;
  }
}

/**
 * Persiste atomicamente e in ordine FK-safe lo stato Google Calendar in Supabase:
 *  1) `public.clients` (preservando sempre le modifiche manuali `crm_verified = true` di Roberto!)
 *  2) `public.quotes` (eventi confermati + opzioni + amici, preservando prezzi/items/contratti esistenti!)
 *  3) `public.appointments` (se la tabella è attiva — preservando `preferenze` della Segreteria!)
 *  4) `public.gcal_events` (se la tabella è attiva + rimozione eventi rimossi da GCal, MAI i clienti!)
 *  5) `public.gcal_sync_meta` (syncLinks + anomalies)
 */
export async function syncGCalStateToSupabase(
  state: GCalCloudSyncState
): Promise<SyncGCalToSupabaseReport> {
  const caps = await probeSupabaseRelationalSchema();
  const report: SyncGCalToSupabaseReport = {
    ok: false,
    clientsUpserted: 0,
    quotesUpserted: 0,
    appointmentsUpserted: 0,
    gcalEventsUpserted: 0,
    staleGCalEventsRemoved: 0,
    metaSaved: false,
    capabilities: caps,
    errors: [],
  };

  if (!isSupabasePrimaryEnabled() || !caps.online) {
    report.errors.push("supabase_not_enabled_or_offline");
    return report;
  }

  // 0. Legge i record esistenti su Supabase in parallelo (senza doppio download clients!)
  let existingClients: any[] = [];
  let existingQuotes: any[] = [];
  let existingAppts: Appointment[] = [];
  let sbManualOverrides: Record<string, ManualEventOverride> = {};
  let existingGcalIdRows: Array<{ gcal_id: string; start_at?: string }> = [];
  try {
    const qCols = quoteColumnsForCaps(caps, "extended");
    const [cRes, qRes, aRes, oRes, gIdRes] = await Promise.all([
      caps.hasClientsBase ? fetchAllClientsFromSupabase(true) : Promise.resolve([]),
      caps.hasQuotesBase
        ? fetchAllRowsPaginated("quotes", qCols, { column: "created_at", ascending: false })
        : Promise.resolve([]),
      caps.hasAppointmentsTable ? fetchAllAppointmentsFromSupabase(true) : Promise.resolve([]),
      caps.hasGCalSyncMetaTable ? readManualEventOverridesFromSupabase() : Promise.resolve({}),
      caps.hasGCalEventsTable
        ? fetchAllRowsPaginated<{ gcal_id: string; start_at?: string }>("gcal_events", "gcal_id,start_at")
        : Promise.resolve([]),
    ]);
    existingClients = cRes || [];
    existingQuotes = qRes || [];
    existingAppts = aRes || [];
    sbManualOverrides = oRes || {};
    existingGcalIdRows = gIdRes || [];
  } catch (err: any) {
    report.errors.push(`supabase_pre_sync_read: ${err?.message || err}`);
    return report;
  }

  const mergedOverrides: Record<string, ManualEventOverride> = {
    ...(sbManualOverrides || {}),
    ...(state.manualOverrides || {}),
  };

  const existingClientById = new Map<string, any>();
  for (const c of existingClients) {
    if (c?.id) existingClientById.set(String(c.id), c);
  }
  const existingQuoteById = new Map<string, any>();
  for (const q of existingQuotes) {
    if (q?.id) existingQuoteById.set(String(q.id), q);
    if (q?.gcal_id) existingQuoteById.set(`gcal-ev-${q.gcal_id}`, q);
  }
  const existingApptById = new Map<string, Appointment>();
  for (const a of existingAppts || []) {
    if (a?.id) existingApptById.set(String(a.id), a);
  }

  // 1. CLIENTS (Parent FK — SEMPRE PRIMA di quotes/appointments/gcal_events!)
  const clientsToUpsertMap = new Map<string, any>();
  for (const c of state.clients || []) {
    if (!c?.id) continue;
    const cid = String(c.id);
    const prev = existingClientById.get(cid);
    if (prev?.crm_verified) {
      // Rispetta il nome/anagrafica verificati manualmente da Roberto, arricchendo solo eventuali contatti/tag mancanti
      const mergedTags = Array.from(
        new Set([...toStringArray(prev.tags), ...toStringArray(c.tags)])
      );
      clientsToUpsertMap.set(cid, {
        ...c,
        ...prev,
        telefono: prev.telefono || c.telefono || "",
        email: prev.email || c.email || "",
        tags: mergedTags,
        crm_verified: true,
      });
    } else if (prev) {
      const mergedTags = Array.from(
        new Set([...toStringArray(prev.tags), ...toStringArray(c.tags)])
      );
      clientsToUpsertMap.set(cid, {
        ...prev,
        ...c,
        tags: mergedTags,
        // Preserva campi fiscali/memoria eventualmente già salvati in Supabase
        codice_fiscale: prev.codice_fiscale || c.codice_fiscale,
        partita_iva: prev.partita_iva || c.partita_iva,
        ragione_sociale: prev.ragione_sociale || c.ragione_sociale,
        sdi: prev.sdi || c.sdi,
        pec: prev.pec || c.pec,
        note_roberto: prev.note_roberto || c.note_roberto,
        intolleranze: prev.intolleranze || c.intolleranze,
        cibi_preferiti: prev.cibi_preferiti || c.cibi_preferiti,
        vini_preferiti: prev.vini_preferiti || c.vini_preferiti,
        spazi_del_cuore: prev.spazi_del_cuore || c.spazi_del_cuore,
        anniversario: prev.anniversario || c.anniversario,
        esperienze_location:
          Array.isArray(prev.esperienze_location) && prev.esperienze_location.length > 0
            ? prev.esperienze_location
            : c.esperienze_location || [],
      });
    } else {
      clientsToUpsertMap.set(cid, c);
    }
  }

  // Garantisce che ogni client_id referenziato da un evento esista in public.clients (0 orfani FK!)
  for (const ev of state.events || []) {
    if (!ev || ev.event_kind === "interno") continue;
    const cid = String(ev.client_id || "").trim();
    if (cid && !clientsToUpsertMap.has(cid) && !existingClientById.has(cid)) {
      clientsToUpsertMap.set(cid, {
        id: cid,
        codice_cliente: formatClientCode(cid),
        nome: ev.client_nome || DEFAULT_UNKNOWN_CLIENT_NAME,
        cognome: ev.client_cognome || "",
        partner: ev.client_partner || undefined,
        email: ev.client_email || "",
        telefono: ev.client_telefono || "",
        provenienza: `Google Calendar (${ev.calendar_name || "Segreteria"})`,
        tags: ["Google Calendar", ev.location === "villa_pagodina" ? "Villa Pagodina" : "TDA"],
        created_at: ev.imported_at || new Date().toISOString(),
      });
    }
  }

  if (caps.hasClientsBase && clientsToUpsertMap.size > 0) {
    const clientRows = Array.from(clientsToUpsertMap.values()).map((c) =>
      mapClientToSupabaseRow(c, caps.hasClientsExtended)
    );
    const cRes = await upsertRowsInChunks("clients", clientRows, "id");
    report.clientsUpserted = cRes.count;
    report.errors.push(...cRes.errors);
    invalidateSupabaseDbCache("clients");
  }

  const validClientIds = new Set<string>([
    ...Array.from(clientsToUpsertMap.keys()),
    ...Array.from(existingClientById.keys()),
  ]);

  const effectiveEvents: GoogleCalendarEvent[] = (state.events || []).map((ev) => {
    if (!ev || ev.event_kind === "interno") return ev;
    const gcalId = String(ev.gcal_id || ev.id || "").trim();
    const fallbackQuoteId = gcalId ? `gcal-ev-${gcalId}` : undefined;
    const ov = resolveManualOverrideForEvent(mergedOverrides, ev, fallbackQuoteId);
    if (!ov) return ev;

    const nextClientId =
      ov.clientId && validClientIds.has(String(ov.clientId)) ? String(ov.clientId) : ev.client_id;
    const targetClient =
      nextClientId ? clientsToUpsertMap.get(nextClientId) || existingClientById.get(nextClientId) : null;
    const nextSottoTipo = ov.sottoTipoEvento || ev.sotto_tipo_evento;
    const nextTipo = ov.sottoTipoEvento
      ? ov.tipoEvento === "wedding" || /matrimon|wedding/i.test(ov.sottoTipoEvento)
        ? "wedding"
        : "privato"
      : ev.tipo_evento;

    return {
      ...ev,
      client_id: nextClientId,
      ...(targetClient
        ? {
            client_nome: [targetClient.nome, targetClient.cognome].filter(Boolean).join(" ").trim() || ev.client_nome,
            client_cognome: targetClient.cognome || undefined,
            client_partner: targetClient.partner || targetClient.sposera_nome || undefined,
            client_email: targetClient.email || ev.client_email,
            client_telefono: targetClient.telefono || ev.client_telefono,
          }
        : {}),
      ...(nextSottoTipo ? { sotto_tipo_evento: nextSottoTipo } : {}),
      ...(nextTipo ? { tipo_evento: nextTipo as GoogleCalendarEvent["tipo_evento"] } : {}),
    };
  });

  // 2-5. QUOTES, APPOINTMENTS, GCAL_EVENTS (+ prune) e GCAL_SYNC_META in parallelo (tutti dipendono solo da clients FK già persistiti!)
  const quotesTask = (async () => {
    if (!caps.hasQuotesBase) return;
    const quoteRows: Record<string, any>[] = [];
    for (const ev of effectiveEvents) {
      if (!ev || ev.event_kind === "appuntamento") continue;
      const gcalId = String(ev.gcal_id || ev.id || "").trim();
      const prev =
        (ev.tda_entity_id ? existingQuoteById.get(String(ev.tda_entity_id)) : undefined) ||
        existingQuoteById.get(`gcal-ev-${gcalId}`);
      if (ev.event_kind === "interno") {
        // Se un evento puro GCal senza dati commerciali (es. "No appuntamenti") era stato importato in precedenza
        // in `quotes` come evento confermato, lo marca `interno` + `archiviato` (mai DELETE) per pulire conflitti/statistiche.
        const hasCommercial = Boolean(
          prev &&
            (toFiniteNumber(prev.totale_calcolato, 0) > 0 ||
              toFiniteNumber(prev.prezzo, 0) > 0 ||
              Boolean(prev.data_firma) ||
              (Array.isArray(prev.items) && prev.items.length > 0))
        );
        if (prev && !hasCommercial && (prev.event_kind !== "interno" || prev.status !== "archiviato")) {
          quoteRows.push(
            mapQuoteToSupabaseRow(
              { ...prev, event_kind: "interno", status: "archiviato", updated_at: new Date().toISOString() },
              caps.hasQuotesExtended,
              caps.hasQuotesScontoFisso !== false
            )
          );
        }
        continue;
      }
      const ov = resolveManualOverrideForEvent(mergedOverrides, ev, prev?.id);
      const safeOv =
        ov && ov.clientId && !validClientIds.has(String(ov.clientId))
          ? { ...ov, clientId: undefined }
          : ov;
      const row = mapGCalEventToQuoteRow(
        ev,
        prev,
        caps.hasQuotesExtended,
        safeOv,
        caps.hasQuotesScontoFisso !== false
      );
      if (row) quoteRows.push(row);
    }
    if (quoteRows.length > 0) {
      const qRes = await upsertRowsInChunks("quotes", quoteRows, "id");
      report.quotesUpserted = qRes.count;
      report.errors.push(...qRes.errors);
      invalidateSupabaseDbCache("quotes");
    }
  })();

  const apptsTask = (async () => {
    if (!caps.hasAppointmentsTable) return;
    const apptRows: Record<string, any>[] = [];
    for (const ev of effectiveEvents) {
      if (!ev || ev.event_kind !== "appuntamento") continue;
      const gcalId = String(ev.gcal_id || ev.id || "").trim();
      const prev =
        (ev.tda_entity_id ? existingApptById.get(String(ev.tda_entity_id)) : undefined) ||
        existingApptById.get(`gcal-appt-${gcalId}`);
      const ov = resolveManualOverrideForEvent(mergedOverrides, ev, prev?.id);
      const safeOv =
        ov && ov.clientId && !validClientIds.has(String(ov.clientId))
          ? { ...ov, clientId: undefined }
          : ov;
      const row = mapGCalAppointmentToRow(ev, prev, safeOv);
      if (row) apptRows.push(row);
    }
    if (apptRows.length > 0) {
      const aRes = await upsertRowsInChunks("appointments", apptRows, "id");
      report.appointmentsUpserted = aRes.count;
      report.errors.push(...aRes.errors);
      invalidateSupabaseDbCache("appointments");
    }
  })();

  const gcalEventsTask = (async () => {
    if (!caps.hasGCalEventsTable) return;
    const gcalRows = effectiveEvents
      .filter((ev) => ev && (ev.gcal_id || ev.id))
      .map(mapGCalEventToRow);
    const gRes = await upsertRowsInChunks("gcal_events", gcalRows, "gcal_id");
    report.gcalEventsUpserted = gRes.count;
    report.errors.push(...gRes.errors);

    // Archivio Permanente Cumulativo: rimuove solo eventi cancellati DENTRO la finestra attiva [timeMin, timeMax];
    // gli eventi storici più vecchi di timeMin (-4 anni) RESTANO in Supabase per sempre.
    try {
      const currentGcalIds = new Set(gcalRows.map((r) => String(r.gcal_id)));
      const windowMinDate = (
        state.syncWindowMinIso || new Date(Date.now() - 365 * 4 * 86_400_000).toISOString()
      ).slice(0, 10);
      const staleIds = existingGcalIdRows
        .filter((r) => {
          const gid = String(r.gcal_id || "");
          if (!gid || currentGcalIds.has(gid)) return false;
          const rowDate = String(r.start_at || "").slice(0, 10);
          if (rowDate && rowDate < windowMinDate) {
            return false; // Storico cumulativo permanente: non cancellare mai eventi precedenti alla finestra!
          }
          return true;
        })
        .map((r) => String(r.gcal_id));
      if (staleIds.length > 0 && currentGcalIds.size > 0) {
        const supabase = getClient();
        for (let i = 0; i < staleIds.length; i += 200) {
          const slice = staleIds.slice(i, i + 200);
          await supabase.from("gcal_events").delete().in("gcal_id", slice);
        }
        report.staleGCalEventsRemoved = staleIds.length;
      }
    } catch (err: any) {
      report.errors.push(`gcal_events_prune: ${err?.message || err}`);
    }
    invalidateSupabaseDbCache("gcal_events");
  })();

  const metaTask = (async () => {
    if (!caps.hasGCalSyncMetaTable) return;
    const metaRowsToWrite: Array<{ key: string; payload: any; updated_at: string }> = [
      { key: "sync_links", payload: state.syncLinks || {}, updated_at: new Date().toISOString() },
      { key: "anomalies", payload: state.anomalies || [], updated_at: new Date().toISOString() },
    ];
    if (Object.keys(mergedOverrides).length > 0) {
      metaRowsToWrite.push({
        key: MANUAL_OVERRIDES_META_KEY,
        payload: mergedOverrides,
        updated_at: new Date().toISOString(),
      });
    }
    const metaRes = await upsertRowsInChunks("gcal_sync_meta", metaRowsToWrite, "key");
    report.metaSaved = metaRes.errors.length === 0;
    report.errors.push(...metaRes.errors);
    invalidateSupabaseDbCache("gcal_sync_meta");
  })();

  await Promise.all([quotesTask, apptsTask, gcalEventsTask, metaTask]);

  report.ok = report.errors.length === 0;
  return report;
}

/** Diagnostica leggera sullo stato del database relazionale Supabase EU. */
export async function getSupabasePrimaryHealth(): Promise<{
  enabled: boolean;
  online: boolean;
  capabilities: SupabaseSchemaCapabilities;
  counts: {
    clients: number;
    quotes: number;
    appointments: number | null;
    gcal_events: number | null;
    payments: number | null;
    service_tickets: number | null;
  };
}> {
  const enabled = isSupabasePrimaryEnabled();
  const capabilities = await probeSupabaseRelationalSchema();
  const counts = {
    clients: 0,
    quotes: 0,
    appointments: null as number | null,
    gcal_events: null as number | null,
    payments: null as number | null,
    service_tickets: null as number | null,
  };
  if (!enabled || !capabilities.online) {
    return { enabled, online: false, capabilities, counts };
  }

  const supabase = getClient();
  const countTable = async (table: string): Promise<number> => {
    const { count, error } = await supabase.from(table).select("id", { head: true, count: "exact" });
    return error ? 0 : Number(count || 0);
  };

  const [c, q, a, g, p, t] = await Promise.all([
    capabilities.hasClientsBase ? countTable("clients") : Promise.resolve(0),
    capabilities.hasQuotesBase ? countTable("quotes") : Promise.resolve(0),
    capabilities.hasAppointmentsTable ? countTable("appointments") : Promise.resolve(null),
    capabilities.hasGCalEventsTable ? countTable("gcal_events") : Promise.resolve(null),
    capabilities.hasPaymentsTable ? countTable("payments") : Promise.resolve(null),
    capabilities.hasServiceTicketsTable ? countTable("service_tickets") : Promise.resolve(null),
  ]);

  counts.clients = c;
  counts.quotes = q;
  counts.appointments = a;
  counts.gcal_events = g;
  counts.payments = p;
  counts.service_tickets = t;

  return { enabled, online: true, capabilities, counts };
}

/* ------------------------------------------------------------------ */
/* Persistenza JSONB condivisa su `public.gcal_sync_meta` (Note Planner, Coccola) */
/* ------------------------------------------------------------------ */

export const MANUAL_OVERRIDES_META_KEY = "manual_event_overrides";

export async function readManualEventOverridesFromSupabase(): Promise<
  Record<string, ManualEventOverride>
> {
  const payload = await readMetaPayloadFromSupabase<Record<string, ManualEventOverride>>(
    MANUAL_OVERRIDES_META_KEY
  ).catch(() => null);
  return payload && typeof payload === "object" && !Array.isArray(payload) ? payload : {};
}

export async function saveManualEventOverridesToSupabase(
  patch: Record<string, ManualEventOverride>
): Promise<{ ok: boolean; error?: string }> {
  if (!patch || typeof patch !== "object") return { ok: true };
  if (!isSupabasePrimaryEnabled()) return { ok: true };
  const caps = await probeSupabaseRelationalSchema();
  if (!caps.hasGCalSyncMetaTable) return { ok: false, error: "gcal_sync_meta_unavailable" };

  const existing = await readManualEventOverridesFromSupabase().catch(() => ({}));
  const merged = { ...existing, ...patch };
  return writeMetaPayloadToSupabase(MANUAL_OVERRIDES_META_KEY, merged);
}

export async function updateGCalEventFieldsInSupabase(
  gcalId: string,
  patch: Record<string, any>
): Promise<{ ok: boolean; error?: string }> {
  const gid = String(gcalId || "").trim();
  if (!gid || !isSupabasePrimaryEnabled()) return { ok: true };
  const caps = await probeSupabaseRelationalSchema();
  if (!caps.hasGCalEventsTable) return { ok: true };
  try {
    const supabase = getClient();
    const { error } = await supabase
      .from("gcal_events")
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq("gcal_id", gid);
    if (error) return { ok: false, error: error.message };
    invalidateSupabaseDbCache("gcal_events");
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message || "gcal_events_update_failed" };
  }
}

export async function readMetaPayloadFromSupabase<T = Record<string, any>>(
  key: string
): Promise<T | null> {
  if (!key || !isSupabasePrimaryEnabled()) return null;
  const caps = await probeSupabaseRelationalSchema();
  if (!caps.hasGCalSyncMetaTable) return null;
  try {
    const supabase = getClient();
    const { data, error } = await supabase
      .from("gcal_sync_meta")
      .select("payload")
      .eq("key", key)
      .maybeSingle();
    if (error || !data) return null;
    return (data.payload ?? null) as T | null;
  } catch (err: any) {
    console.warn(`[supabaseDb] Avviso lettura meta '${key}':`, err?.message || err);
    return null;
  }
}

export async function writeMetaPayloadToSupabase(
  key: string,
  payload: unknown
): Promise<{ ok: boolean; error?: string }> {
  if (!key || !isSupabasePrimaryEnabled()) return { ok: true };
  const caps = await probeSupabaseRelationalSchema();
  if (!caps.hasGCalSyncMetaTable) return { ok: false, error: "gcal_sync_meta_unavailable" };
  try {
    const supabase = getClient();
    const { error } = await supabase.from("gcal_sync_meta").upsert(
      {
        key,
        payload,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "key" }
    );
    if (error) return { ok: false, error: error.message };
    invalidateSupabaseDbCache("gcal_sync_meta");
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message || "meta_write_failed" };
  }
}

const CALENDAR_REV_META_KEY = "calendar_rev";

/** Legge la revisione corrente del calendario (1 sola riga minuscola in gcal_sync_meta, senza cache). */
export async function readCalendarRevisionFromSupabase(): Promise<string | null> {
  if (!isSupabasePrimaryEnabled()) return null;
  const caps = await probeSupabaseRelationalSchema();
  if (!caps.hasGCalSyncMetaTable) return null;
  try {
    const supabase = getClient();
    const { data, error } = await supabase
      .from("gcal_sync_meta")
      .select("payload,updated_at")
      .eq("key", CALENDAR_REV_META_KEY)
      .maybeSingle();
    if (error || !data) return null;
    const rev = (data.payload as { rev?: string } | null)?.rev;
    return typeof rev === "string" && rev.trim() ? rev.trim() : (data.updated_at ? String(data.updated_at) : null);
  } catch {
    return null;
  }
}

/** Avanza la revisione del calendario solo dopo scritture reali confermate su Supabase. */
export async function bumpCalendarRevisionInSupabase(revIso?: string): Promise<boolean> {
  const res = await writeMetaPayloadToSupabase(CALENDAR_REV_META_KEY, {
    rev: revIso || new Date().toISOString(),
  });
  return res.ok;
}

export async function listMetaPayloadsByPrefixFromSupabase<T = Record<string, any>>(
  prefix: string
): Promise<Array<{ key: string; payload: T; updated_at?: string }>> {
  if (!prefix || !isSupabasePrimaryEnabled()) return [];
  const caps = await probeSupabaseRelationalSchema();
  if (!caps.hasGCalSyncMetaTable) return [];
  try {
    const supabase = getClient();
    const { data, error } = await supabase
      .from("gcal_sync_meta")
      .select("key,payload,updated_at")
      .like("key", `${prefix}%`)
      .order("updated_at", { ascending: true })
      .limit(100);
    if (error || !Array.isArray(data)) return [];
    return data.map((row: any) => ({
      key: String(row.key),
      payload: row.payload as T,
      updated_at: row.updated_at ? String(row.updated_at) : undefined,
    }));
  } catch (err: any) {
    console.warn(`[supabaseDb] Avviso lista meta '${prefix}':`, err?.message || err);
    return [];
  }
}

export async function deleteMetaPayloadFromSupabase(
  key: string
): Promise<{ ok: boolean; error?: string }> {
  if (!key || !isSupabasePrimaryEnabled()) return { ok: true };
  const caps = await probeSupabaseRelationalSchema();
  if (!caps.hasGCalSyncMetaTable) return { ok: false, error: "gcal_sync_meta_unavailable" };
  try {
    const supabase = getClient();
    const { error } = await supabase.from("gcal_sync_meta").delete().eq("key", key);
    if (error) return { ok: false, error: error.message };
    invalidateSupabaseDbCache("gcal_sync_meta");
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message || "meta_delete_failed" };
  }
}

/* ------------------------------------------------------------------ */
/* Zero-Egress: Finestre Calendario, Cursori Incrementali & Lock       */
/* ------------------------------------------------------------------ */

export const SYNC_TOKENS_META_KEY = "sync_tokens";
export const SYNC_LOCK_META_KEY = "sync_lock";
export const SYNC_DIRTY_META_KEY = "sync_dirty_flag";

let inMemorySyncDirtyFlag = false;

export interface GCalSyncCursorMeta {
  syncTokens: Record<string, string>;
  syncCursors: Record<string, string>;
  crystallizedBeforeDate?: string;
}

export async function readGCalSyncCursorMetaFromSupabase(): Promise<GCalSyncCursorMeta> {
  const payload = await readMetaPayloadFromSupabase<Record<string, any>>(SYNC_TOKENS_META_KEY).catch(
    () => null
  );
  if (!payload || typeof payload !== "object") {
    return { syncTokens: {}, syncCursors: {} };
  }
  return {
    syncTokens:
      payload.syncTokens && typeof payload.syncTokens === "object"
        ? { ...(payload.syncTokens as Record<string, string>) }
        : {},
    syncCursors:
      payload.syncCursors && typeof payload.syncCursors === "object"
        ? { ...(payload.syncCursors as Record<string, string>) }
        : {},
    ...(payload.crystallizedBeforeDate
      ? { crystallizedBeforeDate: String(payload.crystallizedBeforeDate) }
      : {}),
  };
}

export async function saveGCalSyncCursorMetaToSupabase(
  meta: GCalSyncCursorMeta
): Promise<{ ok: boolean; error?: string }> {
  return writeMetaPayloadToSupabase(SYNC_TOKENS_META_KEY, {
    syncTokens: meta.syncTokens || {},
    syncCursors: meta.syncCursors || {},
    ...(meta.crystallizedBeforeDate ? { crystallizedBeforeDate: meta.crystallizedBeforeDate } : {}),
  });
}

export async function acquireGCalSyncLock(ownerId: string, ttlMs = 45_000): Promise<boolean> {
  if (!isSupabasePrimaryEnabled()) return true;
  const caps = await probeSupabaseRelationalSchema();
  if (!caps.hasGCalSyncMetaTable) return true;
  const supabase = getClient();
  try {
    if (typeof supabase.rpc === "function") {
      const rpcRes = await supabase.rpc("acquire_gcal_sync_lock", {
        p_owner_id: ownerId,
        p_ttl_ms: ttlMs,
      });
      if (!rpcRes?.error && typeof rpcRes?.data === "boolean") {
        return rpcRes.data;
      }
    }
    const readRes = await supabase
      .from("gcal_sync_meta")
      .select("payload")
      .eq("key", SYNC_LOCK_META_KEY)
      .maybeSingle();
    if (readRes?.error) return false;
    const existing = readRes?.data?.payload as { ownerId?: string; expiresAt?: number } | null;
    const now = Date.now();
    if (
      existing &&
      existing.ownerId &&
      existing.ownerId !== ownerId &&
      Number(existing.expiresAt || 0) > now
    ) {
      return false;
    }
    const upsertRes = await supabase.from("gcal_sync_meta").upsert(
      {
        key: SYNC_LOCK_META_KEY,
        payload: { ownerId, expiresAt: now + ttlMs, acquiredAt: new Date(now).toISOString() },
        updated_at: new Date(now).toISOString(),
      },
      { onConflict: "key" }
    );
    if (upsertRes?.error) return false;
    const verifyRes = await supabase
      .from("gcal_sync_meta")
      .select("payload")
      .eq("key", SYNC_LOCK_META_KEY)
      .maybeSingle();
    if (verifyRes?.error) return false;
    return verifyRes?.data?.payload?.ownerId === ownerId;
  } catch {
    return false;
  }
}

export async function releaseGCalSyncLock(ownerId: string): Promise<void> {
  if (!isSupabasePrimaryEnabled()) return;
  const caps = await probeSupabaseRelationalSchema();
  if (!caps.hasGCalSyncMetaTable) return;
  const supabase = getClient();
  try {
    if (typeof supabase.rpc === "function") {
      const rpcRes = await supabase.rpc("release_gcal_sync_lock", {
        p_owner_id: ownerId,
      });
      if (!rpcRes?.error) return;
    }
    const { data, error } = await supabase
      .from("gcal_sync_meta")
      .select("payload")
      .eq("key", SYNC_LOCK_META_KEY)
      .maybeSingle();
    if (error) return;
    const existing = data?.payload as { ownerId?: string } | null;
    if (!existing?.ownerId || existing.ownerId === ownerId) {
      await supabase.from("gcal_sync_meta").upsert(
        {
          key: SYNC_LOCK_META_KEY,
          payload: { ownerId: "", expiresAt: 0, releasedAt: new Date().toISOString() },
          updated_at: new Date().toISOString(),
        },
        { onConflict: "key" }
      );
    }
  } catch {
    // non bloccante
  }
}

export async function markGCalSyncDirty(): Promise<void> {
  inMemorySyncDirtyFlag = true;
  if (!isSupabasePrimaryEnabled()) return;
  const caps = await probeSupabaseRelationalSchema();
  if (!caps.hasGCalSyncMetaTable) return;
  try {
    const supabase = getClient();
    await supabase.from("gcal_sync_meta").upsert(
      {
        key: SYNC_DIRTY_META_KEY,
        payload: { dirty: true, markedAt: new Date().toISOString() },
        updated_at: new Date().toISOString(),
      },
      { onConflict: "key" }
    );
  } catch {
    // inMemorySyncDirtyFlag già impostato come fallback
  }
}

export async function consumeGCalSyncDirty(): Promise<boolean> {
  const wasLocalDirty = inMemorySyncDirtyFlag;
  inMemorySyncDirtyFlag = false;
  if (!isSupabasePrimaryEnabled()) return wasLocalDirty;
  const caps = await probeSupabaseRelationalSchema();
  if (!caps.hasGCalSyncMetaTable) return wasLocalDirty;
  try {
    const supabase = getClient();
    const { data, error } = await supabase
      .from("gcal_sync_meta")
      .select("payload")
      .eq("key", SYNC_DIRTY_META_KEY)
      .maybeSingle();
    if (error) return wasLocalDirty;
    const isRemoteDirty = Boolean(data?.payload?.dirty);
    if (isRemoteDirty) {
      await supabase.from("gcal_sync_meta").upsert(
        {
          key: SYNC_DIRTY_META_KEY,
          payload: { dirty: false, consumedAt: new Date().toISOString() },
          updated_at: new Date().toISOString(),
        },
        { onConflict: "key" }
      );
    }
    return wasLocalDirty || isRemoteDirty;
  } catch {
    return wasLocalDirty;
  }
}

function addOneDayIso(dateIso: string): string {
  const parsed = Date.parse(`${dateIso}T00:00:00Z`);
  if (!Number.isFinite(parsed)) return `${dateIso}T23:59:59Z`;
  return new Date(parsed + 86_400_000).toISOString().slice(0, 10);
}

/** Legge solo le quotes della finestra calendario [startDateIso..endDateIso] + i soli client_id presenti. */
export async function fetchCalendarQuotesWindowFromSupabase(
  startDateIso: string,
  endDateIso: string,
  force = false
): Promise<any[]> {
  if (!isSupabasePrimaryEnabled()) return [];
  const cacheKey = `calendar_quotes:${startDateIso}:${endDateIso}`;
  const cached = readCache.get(cacheKey);
  if (!force && cached && Date.now() - cached.ts < READ_CACHE_TTL_MS) {
    return cached.data;
  }
  if (!force) {
    const existing = readInFlight.get(cacheKey);
    if (existing) return existing;
  }

  const p = (async () => {
    const caps = await probeSupabaseRelationalSchema();
    if (!caps.hasQuotesBase) return [];

    const qCols = quoteColumnsForCaps(caps, "calendar");
    const quoteRows = await fetchAllRowsPaginated<any>(
      "quotes",
      qCols,
      { column: "data_evento", ascending: true },
      (q) => q.gte("data_evento", startDateIso).lte("data_evento", endDateIso)
    );

    const clientIds = Array.from(
      new Set(quoteRows.map((q) => String(q?.client_id || "").trim()).filter(Boolean))
    );
    const clients: any[] = [];
    if (caps.hasClientsBase && clientIds.length > 0) {
      const supabase = getClient();
      const cCols = caps.hasClientsExtended ? CLIENT_COMPACT_COLUMNS : CLIENT_BASE_COLUMNS;
      for (let i = 0; i < clientIds.length; i += 200) {
        const chunk = clientIds.slice(i, i + 200);
        const { data: cRows } = await supabase.from("clients").select(cCols).in("id", chunk);
        for (const row of cRows || []) {
          if (row?.id) clients.push(mapSupabaseRowToClient(row));
        }
      }
    }

    const enriched = enrichQuoteRowsWithClients(quoteRows, clients);
    readCache.set(cacheKey, { data: enriched, ts: Date.now() });
    return enriched;
  })();

  if (!force) readInFlight.set(cacheKey, p);
  try {
    return await p;
  } finally {
    if (readInFlight.get(cacheKey) === p) readInFlight.delete(cacheKey);
  }
}

/** Legge da Supabase solo gli eventi Google Calendar dentro la finestra [startDateIso..endDateIso]. */
export async function fetchCalendarGCalEventsWindowFromSupabase(
  startDateIso: string,
  endDateIso: string,
  force = false
): Promise<GoogleCalendarEvent[] | null> {
  if (!isSupabasePrimaryEnabled()) return null;
  const caps = await probeSupabaseRelationalSchema();
  if (!caps.hasGCalEventsTable) return null;

  const cacheKey = `calendar_gcal:${startDateIso}:${endDateIso}`;
  const cached = readCache.get(cacheKey);
  if (!force && cached && Date.now() - cached.ts < READ_CACHE_TTL_MS) {
    return cached.data;
  }
  if (!force) {
    const existing = readInFlight.get(cacheKey);
    if (existing) return existing;
  }

  const nextDayIso = addOneDayIso(endDateIso);
  const p = (async () => {
    const rows = await fetchAllRowsPaginated<any>(
      "gcal_events",
      CALENDAR_GCAL_COLUMNS,
      { column: "start_at", ascending: true },
      (q) => q.gte("start_at", startDateIso).lt("start_at", nextDayIso)
    );
    const mapped = rows.map(mapRowToGCalEvent);
    readCache.set(cacheKey, { data: mapped, ts: Date.now() });
    return mapped;
  })();

  if (!force) readInFlight.set(cacheKey, p);
  try {
    return await p;
  } finally {
    if (readInFlight.get(cacheKey) === p) readInFlight.delete(cacheKey);
  }
}

/** Legge SOLO le 4 colonne minime degli incassi per verificare il badge `?` senza scaricare dettagli contabili. */
export async function fetchPaidPaymentStatusFromSupabase(
  force = false
): Promise<Array<Pick<Payment, "id" | "quote_id" | "importo_cents" | "stato">> | null> {
  if (!isSupabasePrimaryEnabled()) return null;
  const caps = await probeSupabaseRelationalSchema();
  if (!caps.hasPaymentsTable) return null;

  const cached = readCache.get("payments_status");
  if (!force && cached && Date.now() - cached.ts < READ_CACHE_TTL_MS) {
    return cached.data;
  }
  const rows = await fetchAllRowsPaginated<any>("payments", PAID_PAYMENT_MIN_COLUMNS);
  const mapped = rows.map((r) => ({
    id: String(r.id),
    quote_id: String(r.quote_id || ""),
    importo_cents: Number(r.importo_cents) || 0,
    stato: (r.stato === "annullato" ? "annullato" : "valido") as Payment["stato"],
  }));
  readCache.set("payments_status", { data: mapped, ts: Date.now() });
  return mapped;
}

/** Legge solo gli incassi associati agli ID preventivo passati (evita full scan di `payments` in campanella). */
export async function fetchPaymentsForQuoteIdsFromSupabase(
  quoteIds: string[]
): Promise<Payment[] | null> {
  if (!isSupabasePrimaryEnabled()) return null;
  const caps = await probeSupabaseRelationalSchema();
  if (!caps.hasPaymentsTable) return null;
  const uniqueIds = Array.from(new Set(quoteIds.map((v) => String(v || "").trim()).filter(Boolean)));
  if (uniqueIds.length === 0) return [];

  const supabase = getClient();
  const out: Payment[] = [];
  for (let i = 0; i < uniqueIds.length; i += 200) {
    const chunk = uniqueIds.slice(i, i + 200);
    const { data, error } = await supabase
      .from("payments")
      .select(PAYMENT_COLUMNS)
      .in("quote_id", chunk);
    if (error) {
      throw new Error(`[supabaseDb] Errore lettura pagamenti mirati: ${error.message}`);
    }
    for (const r of data || []) {
      out.push(mapRowToPayment(r));
    }
  }
  return out;
}

/** Legge da Supabase solo gli appuntamenti dentro [startDateIso..endDateIso?] (zero full scan). */
export async function fetchAppointmentsWindowFromSupabase(
  startDateIso: string,
  endDateIso?: string,
  force = false
): Promise<Appointment[] | null> {
  if (!isSupabasePrimaryEnabled()) return null;
  const caps = await probeSupabaseRelationalSchema();
  if (!caps.hasAppointmentsTable) return null;

  const cacheKey = `appts_win:${startDateIso}:${endDateIso || ""}`;
  const cached = readCache.get(cacheKey);
  if (!force && cached && Date.now() - cached.ts < READ_CACHE_TTL_MS) {
    return cached.data;
  }
  if (!force) {
    const existing = readInFlight.get(cacheKey);
    if (existing) return existing;
  }

  const p = (async () => {
    const rows = await fetchAllRowsPaginated<any>(
      "appointments",
      APPOINTMENT_COLUMNS,
      { column: "data_appuntamento", ascending: false },
      (q) => {
        let filtered = q.gte("data_appuntamento", startDateIso);
        if (endDateIso) filtered = filtered.lte("data_appuntamento", endDateIso);
        return filtered;
      }
    );
    const mapped = rows.map(mapSupabaseRowToAppointment);
    readCache.set(cacheKey, { data: mapped, ts: Date.now() });
    return mapped;
  })();

  if (!force) readInFlight.set(cacheKey, p);
  try {
    return await p;
  } finally {
    if (readInFlight.get(cacheKey) === p) readInFlight.delete(cacheKey);
  }
}

/** Legge da Supabase solo gli appuntamenti GCal in finestra + i rispettivi client compatti. */
export async function fetchGCalAppointmentsWindowFromSupabase(
  startDateIso: string,
  endDateIso?: string,
  force = false
): Promise<{ events: GoogleCalendarEvent[]; clients: any[] } | null> {
  if (!isSupabasePrimaryEnabled()) return null;
  const caps = await probeSupabaseRelationalSchema();
  if (!caps.hasGCalEventsTable) return null;

  const cacheKey = `gcal_appts_win:${startDateIso}:${endDateIso || ""}`;
  const cached = readCache.get(cacheKey);
  if (!force && cached && Date.now() - cached.ts < READ_CACHE_TTL_MS) {
    return cached.data;
  }
  if (!force) {
    const existing = readInFlight.get(cacheKey);
    if (existing) return existing;
  }

  const p = (async () => {
    const nextDayIso = endDateIso ? addOneDayIso(endDateIso) : undefined;
    const rows = await fetchAllRowsPaginated<any>(
      "gcal_events",
      CALENDAR_GCAL_COLUMNS,
      { column: "start_at", ascending: true },
      (q) => {
        let filtered = q.eq("event_kind", "appuntamento").gte("start_at", startDateIso);
        if (nextDayIso) filtered = filtered.lt("start_at", nextDayIso);
        return filtered;
      }
    );
    const events = rows.map(mapRowToGCalEvent);
    const clientIds = Array.from(
      new Set(events.map((ev) => String(ev.client_id || "").trim()).filter(Boolean))
    );
    const clients: any[] = [];
    if (caps.hasClientsBase && clientIds.length > 0) {
      const supabase = getClient();
      const cCols = caps.hasClientsExtended ? CLIENT_COMPACT_COLUMNS : CLIENT_BASE_COLUMNS;
      for (let i = 0; i < clientIds.length; i += 200) {
        const chunk = clientIds.slice(i, i + 200);
        const { data } = await supabase.from("clients").select(cCols).in("id", chunk);
        for (const row of data || []) {
          if (row?.id) clients.push(mapSupabaseRowToClient(row));
        }
      }
    }
    const result = { events, clients };
    readCache.set(cacheKey, { data: result, ts: Date.now() });
    return result;
  })();

  if (!force) readInFlight.set(cacheKey, p);
  try {
    return await p;
  } finally {
    if (readInFlight.get(cacheKey) === p) readInFlight.delete(cacheKey);
  }
}

/** Legge appuntamenti, eventi GCal e preventivi di un singolo cliente senza scansionare intere tabelle. */
export async function fetchAppointmentsAndGCalForClientFromSupabase(
  clientId: string
): Promise<{ appointments: Appointment[]; gcalEvents: GoogleCalendarEvent[]; quotes: any[] } | null> {
  const id = String(clientId || "").trim();
  if (!id || !isSupabasePrimaryEnabled()) return null;
  const caps = await probeSupabaseRelationalSchema();
  if (!caps.online) return null;

  const supabase = getClient();
  const [apptRes, gcalRes, quotesRes] = await Promise.all([
    caps.hasAppointmentsTable
      ? supabase.from("appointments").select(APPOINTMENT_COLUMNS).eq("client_id", id)
      : Promise.resolve({ data: [], error: null }),
    caps.hasGCalEventsTable
      ? supabase.from("gcal_events").select(CALENDAR_GCAL_COLUMNS).eq("client_id", id)
      : Promise.resolve({ data: [], error: null }),
    caps.hasQuotesBase
      ? supabase
          .from("quotes")
          .select(quoteColumnsForCaps(caps, "extended"))
          .eq("client_id", id)
      : Promise.resolve({ data: [], error: null }),
  ]);

  return {
    appointments: !apptRes.error && Array.isArray(apptRes.data) ? apptRes.data.map(mapSupabaseRowToAppointment) : [],
    gcalEvents: !gcalRes.error && Array.isArray(gcalRes.data) ? gcalRes.data.map(mapRowToGCalEvent) : [],
    quotes: !quotesRes.error && Array.isArray(quotesRes.data) ? quotesRes.data : [],
  };
}

/** Legge una singola riga di `gcal_events` per ID o gcal_id (usato da associateGCalAction). */
export async function getGCalEventByIdFromSupabase(idOrGcalId: string): Promise<GoogleCalendarEvent | null> {
  const raw = String(idOrGcalId || "").trim();
  if (!raw || !isSupabasePrimaryEnabled()) return null;
  const caps = await probeSupabaseRelationalSchema();
  if (!caps.hasGCalEventsTable) return null;

  const gid = raw.replace(/^gcal-(?:ev-)?/i, "");
  const supabase = getClient();
  const { data, error } = await supabase
    .from("gcal_events")
    .select(GCAL_EVENT_COLUMNS)
    .or(`gcal_id.eq.${sanitizePostgrestFilterToken(gid)},id.eq.${sanitizePostgrestFilterToken(raw)}`)
    .limit(1)
    .maybeSingle();
  if (error || !data) return null;
  return mapRowToGCalEvent(data);
}

/** Legge una singola riga di `quotes` per ID esatto o prefisso univoco >= 8 caratteri + cliente + normalizzazione '?'. */
export async function getQuoteByIdFromSupabase(quoteId: string): Promise<any | null> {
  const cleanId = sanitizePostgrestFilterToken(quoteId);
  const nonWildcardChars = cleanId.replace(/[_%]/g, "");
  if (!cleanId || nonWildcardChars.length < 3 || !isSupabasePrimaryEnabled()) return null;
  const caps = await probeSupabaseRelationalSchema();
  if (!caps.hasQuotesBase) return null;

  const supabase = getClient();
  const qCols = quoteColumnsForCaps(caps, "extended");
  let { data, error } = await supabase.from("quotes").select(qCols).eq("id", cleanId).maybeSingle();
  const ilikePrefix = cleanId.replace(/[_%\\]/g, (m) => `\\${m}`);
  if (!error && !data && nonWildcardChars.length >= 8 && cleanId.length <= 36) {
    const prefixRes = await supabase
      .from("quotes")
      .select(qCols)
      .ilike("id", `${ilikePrefix}%`)
      .limit(2);
    if (!prefixRes.error && Array.isArray(prefixRes.data) && prefixRes.data.length === 1) {
      data = prefixRes.data[0];
    }
    error = prefixRes.error;
  }
  if (error || !data) return null;
  const client = data.client_id
    ? await getClientByIdFromSupabase(String(data.client_id)).catch(() => null)
    : null;
  const clientsArr = client ? [client] : data.clients ? [data.clients] : [];
  return enrichQuoteRowsWithClients([data], clientsArr)[0] || null;
}

/** Ricerca mirata lato DB su `clients` (zero full-table scan / zero hydrateStoreFromCloud). */
export async function searchClientsFromSupabase(
  query: string,
  limit = 25
): Promise<{ clients: any[]; eventsCountByClient: Map<string, number> } | null> {
  if (!isSupabasePrimaryEnabled()) return null;
  const caps = await probeSupabaseRelationalSchema();
  if (!caps.hasClientsBase) return null;

  const supabase = getClient();
  const cCols = caps.hasClientsExtended
    ? `${CLIENT_COMPACT_COLUMNS},telefoni_secondari,email_secondarie`
    : CLIENT_BASE_COLUMNS;
  const tokens = String(query || "")
    .trim()
    .split(/\s+/)
    .map((t) => sanitizePostgrestFilterToken(t))
    .filter(Boolean)
    .slice(0, 4);

  let qBuilder = supabase.from("clients").select(cCols);
  let secondaryPhoneQuery: Promise<any> | null = null;
  if (tokens.length > 0) {
    // Applica filtro sul primo token per restringere su Postgres; raffina tutti i token in RAM su massimo 200 righe.
    const tok = tokens[0];
    const orFilter = [
      `nome.ilike.%${tok}%`,
      `cognome.ilike.%${tok}%`,
      `partner.ilike.%${tok}%`,
      `sposera_nome.ilike.%${tok}%`,
      `telefono.ilike.%${tok}%`,
      `email.ilike.%${tok}%`,
      ...(caps.hasClientsExtended ? [`codice_cliente.ilike.%${tok}%`] : []),
    ].join(",");
    qBuilder = qBuilder.or(orFilter).limit(200);

    if (caps.hasClientsExtended) {
      const phoneOverlapVariants = Array.from(
        new Set(
          tokens.flatMap((t) => {
            const d = t.replace(/\D/g, "");
            if (d.length < 6) return [];
            const tail10 = d.length >= 10 ? d.slice(-10) : d;
            return [t, d, tail10, tail10.length === 10 ? `+39${tail10}` : "", tail10.length === 10 ? `39${tail10}` : ""].filter(Boolean);
          })
        )
      );
      if (phoneOverlapVariants.length > 0) {
        const secQb: any = supabase.from("clients").select(cCols);
        if (typeof secQb?.overlaps === "function") {
          secondaryPhoneQuery = secQb.overlaps("telefoni_secondari", phoneOverlapVariants).limit(60);
        }
      }
    }
  } else {
    qBuilder = qBuilder
      .order("crm_verified", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(Math.max(limit * 3, 60));
  }

  const [{ data, error }, secRes] = await Promise.all([
    qBuilder,
    secondaryPhoneQuery ? Promise.resolve(secondaryPhoneQuery).catch(() => ({ data: [] })) : Promise.resolve({ data: [] }),
  ]);
  if (error || !Array.isArray(data)) return null;
  const mergedRowsMap = new Map<string, any>();
  for (const r of data) {
    if (r?.id) mergedRowsMap.set(String(r.id), r);
  }
  for (const r of (secRes as any)?.data || []) {
    if (r?.id && !mergedRowsMap.has(String(r.id))) mergedRowsMap.set(String(r.id), r);
  }
  const clients = Array.from(mergedRowsMap.values()).map(mapSupabaseRowToClient);

  const eventsCountByClient = new Map<string, number>();
  const matchedIds = clients.map((c) => String(c.id || "").trim()).filter(Boolean);
  if (caps.hasQuotesBase && matchedIds.length > 0) {
    for (let i = 0; i < matchedIds.length; i += 200) {
      const chunk = matchedIds.slice(i, i + 200);
      const { data: qRows } = await supabase
        .from("quotes")
        .select("client_id")
        .in("client_id", chunk);
      for (const qr of qRows || []) {
        const cid = String(qr?.client_id || "").trim();
        if (cid) eventsCountByClient.set(cid, (eventsCountByClient.get(cid) || 0) + 1);
      }
    }
  }
  return { clients, eventsCountByClient };
}

function sanitizePostgrestFilterToken(raw: string): string {
  return String(raw || "").replace(/[,()%*\\]/g, "").trim();
}

export interface TargetedGCalDeltaContext {
  caps: SupabaseSchemaCapabilities;
  existingEventsByGcalId: Map<string, GoogleCalendarEvent>;
  existingQuotesByKey: Map<string, any>;
  existingApptsByKey: Map<string, Appointment>;
  candidateClients: any[];
  paidQuoteIdsForDeleted: Set<string>;
  manualOverrides: Record<string, ManualEventOverride>;
  syncLinks: Record<string, GCalSyncLink>;
  anomalies: GCalSyncAnomaly[];
}

export async function fetchTargetedGCalDeltaContextFromSupabase(params: {
  gcalIds: string[];
  clientIds: string[];
  emailCandidates: string[];
  phoneCandidates: string[];
  phoneSuffixes: string[];
  deletedCandidateQuoteIds: string[];
}): Promise<TargetedGCalDeltaContext> {
  const caps = await probeSupabaseRelationalSchema();
  const existingEventsByGcalId = new Map<string, GoogleCalendarEvent>();
  const existingQuotesByKey = new Map<string, any>();
  const existingApptsByKey = new Map<string, Appointment>();
  const candidateClientsMap = new Map<string, any>();
  const paidQuoteIdsForDeleted = new Set<string>();
  let manualOverrides: Record<string, ManualEventOverride> = {};
  let syncLinks: Record<string, GCalSyncLink> = {};
  let anomalies: GCalSyncAnomaly[] = [];

  if (!isSupabasePrimaryEnabled() || !caps.online) {
    return {
      caps,
      existingEventsByGcalId,
      existingQuotesByKey,
      existingApptsByKey,
      candidateClients: [],
      paidQuoteIdsForDeleted,
      manualOverrides,
      syncLinks,
      anomalies,
    };
  }

  const supabase = getClient();
  const uniqueGcalIds = Array.from(new Set(params.gcalIds.map((v) => String(v || "").trim()).filter(Boolean)));
  const projectedQuoteIds = uniqueGcalIds.map((gid) => `gcal-ev-${gid}`);
  const apptIds = uniqueGcalIds.map((gid) => `gcal-appt-${gid}`);

  const readGCalPromise =
    caps.hasGCalEventsTable && uniqueGcalIds.length > 0
      ? supabase.from("gcal_events").select(GCAL_EVENT_COLUMNS).in("gcal_id", uniqueGcalIds)
      : Promise.resolve({ data: [], error: null });

  const qCols = quoteColumnsForCaps(caps, "extended");
  const readQuotesPromise =
    caps.hasQuotesBase && projectedQuoteIds.length > 0
      ? supabase.from("quotes").select(qCols).in("id", projectedQuoteIds)
      : Promise.resolve({ data: [], error: null });

  const readApptsPromise =
    caps.hasAppointmentsTable && apptIds.length > 0
      ? supabase.from("appointments").select(APPOINTMENT_COLUMNS).in("gcal_id", uniqueGcalIds)
      : Promise.resolve({ data: [], error: null });

  const readMetaPromise = caps.hasGCalSyncMetaTable
    ? supabase
        .from("gcal_sync_meta")
        .select("key,payload")
        .in("key", ["sync_links", "anomalies", MANUAL_OVERRIDES_META_KEY])
    : Promise.resolve({ data: [], error: null });

  const [gcalRes, quotesRes, apptsRes, metaRes] = await Promise.all([
    readGCalPromise,
    readQuotesPromise,
    readApptsPromise,
    readMetaPromise,
  ]);

  if (gcalRes?.error) {
    throw new Error(`[supabaseDb] Errore lettura gcal_events delta: ${gcalRes.error.message}`);
  }
  if (quotesRes?.error) {
    throw new Error(`[supabaseDb] Errore lettura quotes delta: ${quotesRes.error.message}`);
  }
  if (apptsRes?.error) {
    throw new Error(`[supabaseDb] Errore lettura appointments delta: ${apptsRes.error.message}`);
  }
  if (metaRes?.error) {
    throw new Error(`[supabaseDb] Errore lettura gcal_sync_meta delta: ${metaRes.error.message}`);
  }

  const extraEntityIds = new Set<string>();
  const seedClientIds = new Set<string>(params.clientIds.filter(Boolean));
  const deletedGcalIdSet = new Set(
    params.deletedCandidateQuoteIds
      .filter((id) => !String(id).startsWith("gcal-ev-"))
      .map((id) => String(id).trim())
  );

  for (const row of gcalRes?.data || []) {
    const ev = mapRowToGCalEvent(row);
    const gid = String(ev.gcal_id || ev.id || "").trim();
    if (gid) existingEventsByGcalId.set(gid, ev);
    if (ev.client_id) seedClientIds.add(String(ev.client_id));
    if (ev.tda_entity_id) extraEntityIds.add(String(ev.tda_entity_id));
  }
  for (const row of quotesRes?.data || []) {
    if (!row?.id) continue;
    existingQuotesByKey.set(String(row.id), row);
    if (row.gcal_id) existingQuotesByKey.set(`gcal-ev-${row.gcal_id}`, row);
    if (row.client_id) seedClientIds.add(String(row.client_id));
  }
  if (caps.hasQuotesBase && extraEntityIds.size > 0) {
    const extraMissing = Array.from(extraEntityIds).filter((id) => !existingQuotesByKey.has(id));
    if (extraMissing.length > 0) {
      const extraQ = await supabase.from("quotes").select(qCols).in("id", extraMissing);
      if (extraQ?.error) {
        throw new Error(`[supabaseDb] Errore lettura extra quotes delta: ${extraQ.error.message}`);
      }
      for (const row of extraQ?.data || []) {
        if (row?.id) existingQuotesByKey.set(String(row.id), row);
        if (row?.client_id) seedClientIds.add(String(row.client_id));
      }
    }
  }
  for (const row of apptsRes?.data || []) {
    const mapped = mapSupabaseRowToAppointment(row);
    if (mapped.id) existingApptsByKey.set(mapped.id, mapped);
    if (row?.gcal_id) existingApptsByKey.set(`gcal-appt-${row.gcal_id}`, mapped);
    if (mapped.client_id) seedClientIds.add(String(mapped.client_id));
  }

  // Protezione ON DELETE CASCADE su `quotes`: includi anche eventuali quoteId/tda_entity_id risolti e controlla payments (tutti gli stati), service_tickets ed extra_quotes!
  const candidateDeleteQuoteIdsSet = new Set<string>(params.deletedCandidateQuoteIds.filter(Boolean));
  for (const delGid of deletedGcalIdSet) {
    const prevEv = existingEventsByGcalId.get(delGid);
    if (prevEv?.tda_entity_id) candidateDeleteQuoteIdsSet.add(String(prevEv.tda_entity_id));
    const qLinked = existingQuotesByKey.get(`gcal-ev-${delGid}`);
    if (qLinked?.id) candidateDeleteQuoteIdsSet.add(String(qLinked.id));
  }
  const candidateDeleteQuoteIds = Array.from(candidateDeleteQuoteIdsSet);

  if (candidateDeleteQuoteIds.length > 0) {
    const [paymentsRes, ticketsRes, extraQuotesRes] = await Promise.all([
      caps.hasPaymentsTable
        ? supabase.from("payments").select(PAID_PAYMENT_MIN_COLUMNS).in("quote_id", candidateDeleteQuoteIds)
        : Promise.resolve({ data: [], error: null }),
      caps.hasServiceTicketsTable
        ? supabase.from("service_tickets").select("quote_id").in("quote_id", candidateDeleteQuoteIds)
        : Promise.resolve({ data: [], error: null }),
      caps.hasExtraQuotesTable
        ? supabase.from("extra_quotes").select("quote_id").in("quote_id", candidateDeleteQuoteIds)
        : Promise.resolve({ data: [], error: null }),
    ]);

    if (paymentsRes?.error) {
      throw new Error(`[supabaseDb] Errore lettura payments delta: ${paymentsRes.error.message}`);
    }
    if (ticketsRes?.error) {
      throw new Error(`[supabaseDb] Errore lettura service_tickets delta: ${ticketsRes.error.message}`);
    }
    if (extraQuotesRes?.error) {
      throw new Error(`[supabaseDb] Errore lettura extra_quotes delta: ${extraQuotesRes.error.message}`);
    }

    for (const row of paymentsRes?.data || []) {
      // Protegge la quote se esiste QUALSIASI pagamento (valido O annullato, audit trail protetto da ON DELETE CASCADE!)
      if (row?.quote_id) {
        paidQuoteIdsForDeleted.add(String(row.quote_id).toLowerCase());
      }
    }
    for (const row of ticketsRes?.data || []) {
      if (row?.quote_id) {
        paidQuoteIdsForDeleted.add(String(row.quote_id).toLowerCase());
      }
    }
    for (const row of extraQuotesRes?.data || []) {
      if (row?.quote_id) {
        paidQuoteIdsForDeleted.add(String(row.quote_id).toLowerCase());
      }
    }
  }
  for (const m of metaRes?.data || []) {
    if (m.key === "sync_links" && m.payload && typeof m.payload === "object") {
      syncLinks = { ...(m.payload as Record<string, GCalSyncLink>) };
    } else if (m.key === "anomalies" && Array.isArray(m.payload)) {
      anomalies = [...(m.payload as GCalSyncAnomaly[])];
    } else if (m.key === MANUAL_OVERRIDES_META_KEY && m.payload && typeof m.payload === "object") {
      manualOverrides = { ...(m.payload as Record<string, ManualEventOverride>) };
      for (const gid of uniqueGcalIds) {
        const ov = manualOverrides[`gcal-ev-${gid}`] || manualOverrides[gid];
        if (ov?.clientId) seedClientIds.add(String(ov.clientId));
      }
    }
  }

  if (caps.hasClientsBase) {
    const cCols = caps.hasClientsExtended ? CLIENT_LIST_COLUMNS : CLIENT_BASE_COLUMNS;
    const allIds = Array.from(seedClientIds).filter(Boolean);
    const allEmails = Array.from(
      new Set(params.emailCandidates.map((e) => String(e || "").trim().toLowerCase()).filter(Boolean))
    );
    const allPhones = Array.from(
      new Set(params.phoneCandidates.map((p) => sanitizePostgrestFilterToken(p)).filter(Boolean))
    );
    const suffixes = Array.from(
      new Set(params.phoneSuffixes.map((s) => sanitizePostgrestFilterToken(s)).filter((s) => s.length >= 6))
    );

    const clientLookups: Promise<any>[] = [];
    if (allIds.length > 0) {
      clientLookups.push(supabase.from("clients").select(cCols).in("id", allIds));
    }
    if (allEmails.length > 0) {
      clientLookups.push(supabase.from("clients").select(cCols).in("email", allEmails));
    }
    if (allPhones.length > 0) {
      clientLookups.push(supabase.from("clients").select(cCols).in("telefono", allPhones));
    }
    if (caps.hasClientsExtended && allPhones.length > 0) {
      const phoneOverlapVariants = Array.from(
        new Set(
          allPhones.flatMap((p) => {
            const d = p.replace(/\D/g, "");
            const tail10 = d.length >= 10 ? d.slice(-10) : d;
            return [
              p,
              d,
              tail10,
              tail10.length === 10 ? `+39${tail10}` : "",
              tail10.length === 10 ? `39${tail10}` : "",
            ].filter(Boolean);
          })
        )
      );
      if (phoneOverlapVariants.length > 0) {
        const secPhoneQb: any = supabase.from("clients").select(cCols);
        if (typeof secPhoneQb?.overlaps === "function") {
          clientLookups.push(secPhoneQb.overlaps("telefoni_secondari", phoneOverlapVariants));
        }
      }
    }
    if (caps.hasClientsExtended && allEmails.length > 0) {
      const secEmailQb: any = supabase.from("clients").select(cCols);
      if (typeof secEmailQb?.overlaps === "function") {
        clientLookups.push(secEmailQb.overlaps("email_secondarie", allEmails));
      }
    }
    if (suffixes.length > 0) {
      const orClauses = suffixes.slice(0, 12).map((suf) => `telefono.ilike.%${suf}%`).join(",");
      if (orClauses) {
        clientLookups.push(supabase.from("clients").select(cCols).or(orClauses).limit(40));
      }
    }

    const clientResults = await Promise.all(clientLookups);
    for (const res of clientResults) {
      if (res?.error) {
        throw new Error(`[supabaseDb] Errore lettura clients delta: ${res.error.message}`);
      }
      for (const row of res?.data || []) {
        if (row?.id && !candidateClientsMap.has(String(row.id))) {
          candidateClientsMap.set(String(row.id), mapSupabaseRowToClient(row));
        }
      }
    }
  }

  return {
    caps,
    existingEventsByGcalId,
    existingQuotesByKey,
    existingApptsByKey,
    candidateClients: Array.from(candidateClientsMap.values()),
    paidQuoteIdsForDeleted,
    manualOverrides,
    syncLinks,
    anomalies,
  };
}

export async function applyGCalDeltaWritesToSupabase(params: {
  caps: SupabaseSchemaCapabilities;
  upsertedClients: any[];
  upsertedEvents: GoogleCalendarEvent[];
  existingQuotesByKey: Map<string, any>;
  existingApptsByKey: Map<string, Appointment>;
  manualOverrides: Record<string, ManualEventOverride>;
  deletedGcalIds: string[];
  safePruneQuoteIds: string[];
  syncLinks: Record<string, GCalSyncLink>;
  anomalies: GCalSyncAnomaly[];
  syncLinksChanged: boolean;
  anomaliesChanged: boolean;
}): Promise<{
  ok: boolean;
  clientsUpserted: number;
  quotesUpserted: number;
  appointmentsUpserted: number;
  gcalEventsUpserted: number;
  deletedGcalCount: number;
  prunedQuotesCount: number;
  errors: string[];
}> {
  const report = {
    ok: false,
    clientsUpserted: 0,
    quotesUpserted: 0,
    appointmentsUpserted: 0,
    gcalEventsUpserted: 0,
    deletedGcalCount: 0,
    prunedQuotesCount: 0,
    errors: [] as string[],
  };

  if (!isSupabasePrimaryEnabled() || !params.caps.online) {
    report.errors.push("supabase_not_enabled_or_offline");
    return report;
  }

  const supabase = getClient();

  if (params.caps.hasClientsBase && params.upsertedClients.length > 0) {
    const cRows = params.upsertedClients
      .filter((c) => c && c.id)
      .map((c) => mapClientToSupabaseRow(c, params.caps.hasClientsExtended));
    const cRes = await upsertRowsInChunks("clients", cRows, "id");
    report.clientsUpserted = cRes.count;
    report.errors.push(...cRes.errors);
    invalidateSupabaseDbCache("clients");
  }

  if (params.caps.hasQuotesBase && params.upsertedEvents.length > 0) {
    const quoteRows: Record<string, any>[] = [];
    for (const ev of params.upsertedEvents) {
      if (!ev || ev.event_kind === "appuntamento") continue;
      const gcalId = String(ev.gcal_id || ev.id || "").trim();
      const prev =
        (ev.tda_entity_id ? params.existingQuotesByKey.get(String(ev.tda_entity_id)) : undefined) ||
        params.existingQuotesByKey.get(`gcal-ev-${gcalId}`);
      if (ev.event_kind === "interno") {
        const hasCommercial = Boolean(
          prev &&
            (toFiniteNumber(prev.totale_calcolato, 0) > 0 ||
              toFiniteNumber(prev.prezzo, 0) > 0 ||
              Boolean(prev.data_firma) ||
              (Array.isArray(prev.items) && prev.items.length > 0))
        );
        if (prev && !hasCommercial && (prev.event_kind !== "interno" || prev.status !== "archiviato")) {
          quoteRows.push(
            mapQuoteToSupabaseRow(
              { ...prev, event_kind: "interno", status: "archiviato", updated_at: new Date().toISOString() },
              params.caps.hasQuotesExtended,
              params.caps.hasQuotesScontoFisso !== false
            )
          );
        }
        continue;
      }
      const ov = resolveManualOverrideForEvent(params.manualOverrides, ev, prev?.id);
      const row = mapGCalEventToQuoteRow(
        ev,
        prev,
        params.caps.hasQuotesExtended,
        ov,
        params.caps.hasQuotesScontoFisso !== false
      );
      if (row) quoteRows.push(row);
    }
    if (quoteRows.length > 0) {
      const qRes = await upsertRowsInChunks("quotes", quoteRows, "id");
      report.quotesUpserted = qRes.count;
      report.errors.push(...qRes.errors);
      invalidateSupabaseDbCache("quotes");
    }
  }

  if (params.caps.hasAppointmentsTable && params.upsertedEvents.length > 0) {
    const apptRows: Record<string, any>[] = [];
    for (const ev of params.upsertedEvents) {
      if (!ev || ev.event_kind !== "appuntamento") continue;
      const gcalId = String(ev.gcal_id || ev.id || "").trim();
      const prev =
        (ev.tda_entity_id ? params.existingApptsByKey.get(String(ev.tda_entity_id)) : undefined) ||
        params.existingApptsByKey.get(`gcal-appt-${gcalId}`);
      const ov = resolveManualOverrideForEvent(params.manualOverrides, ev, prev?.id);
      const row = mapGCalAppointmentToRow(ev, prev, ov);
      if (row) apptRows.push(row);
    }
    if (apptRows.length > 0) {
      const aRes = await upsertRowsInChunks("appointments", apptRows, "id");
      report.appointmentsUpserted = aRes.count;
      report.errors.push(...aRes.errors);
      invalidateSupabaseDbCache("appointments");
    }
  }

  if (params.caps.hasGCalEventsTable && params.upsertedEvents.length > 0) {
    const gRows = params.upsertedEvents
      .filter((ev) => ev && (ev.gcal_id || ev.id))
      .map(mapGCalEventToRow);
    const gRes = await upsertRowsInChunks("gcal_events", gRows, "gcal_id");
    report.gcalEventsUpserted = gRes.count;
    report.errors.push(...gRes.errors);
    invalidateSupabaseDbCache("gcal_events");
  }

  // Rimozione mirata solo da gcal_events (MAI da clients né da appointments!)
  if (params.caps.hasGCalEventsTable && params.deletedGcalIds.length > 0) {
    for (let i = 0; i < params.deletedGcalIds.length; i += 200) {
      const slice = params.deletedGcalIds.slice(i, i + 200);
      const { error } = await supabase.from("gcal_events").delete().in("gcal_id", slice);
      if (error) report.errors.push(`gcal_events_del: ${error.message}`);
      else report.deletedGcalCount += slice.length;
    }
    invalidateSupabaseDbCache("gcal_events");
  }

  if (params.caps.hasQuotesBase && params.safePruneQuoteIds.length > 0) {
    for (let i = 0; i < params.safePruneQuoteIds.length; i += 200) {
      const slice = params.safePruneQuoteIds.slice(i, i + 200);
      const { error } = await supabase.from("quotes").delete().in("id", slice);
      if (error) report.errors.push(`quotes_del: ${error.message}`);
      else report.prunedQuotesCount += slice.length;
    }
    invalidateSupabaseDbCache("quotes");
  }

  if (params.caps.hasGCalSyncMetaTable && (params.syncLinksChanged || params.anomaliesChanged)) {
    const metaRows: Array<{ key: string; payload: any; updated_at: string }> = [];
    const nowIso = new Date().toISOString();
    if (params.syncLinksChanged) metaRows.push({ key: "sync_links", payload: params.syncLinks, updated_at: nowIso });
    if (params.anomaliesChanged) metaRows.push({ key: "anomalies", payload: params.anomalies, updated_at: nowIso });
    const metaRes = await upsertRowsInChunks("gcal_sync_meta", metaRows, "key");
    report.errors.push(...metaRes.errors);
    invalidateSupabaseDbCache("gcal_sync_meta");
  }

  report.ok = report.errors.length === 0;
  return report;
}
