import type { QuoteChange } from "./eventLedger";
import { getEventFreezeStatus, type EventFreezeStatusLabel } from "./eventWindow";
import { deriveEventStage } from "./eventStage";
import { isQuestionMarkUnpaidEvent } from "./gcalSmartParser";
import type { Appointment, ExtraQuote, ServiceTicket } from "./localDb";

export type DemoTrack = "wedding" | "eventi" | "preventivi";
export type DemoLiveTrack = "wedding" | "eventi";
export type DemoPhaseNumber = 1 | 2 | 3 | 4 | 5;

export interface DemoClientRecord {
  id: string;
  nome: string;
  cognome: string;
  partner?: string;
  sposera_nome?: string;
  email: string;
  telefono: string;
  codice_cliente: string;
  tipo_cliente: "privato" | "azienda";
  ragione_sociale?: string;
  partita_iva?: string;
  tags: string[];
  provenienza: string;
  citta?: string;
  professione?: string;
  note?: string;
  is_demo: true;
  demo_track: DemoTrack;
  demo_phase: DemoPhaseNumber;
  demo_live?: boolean;
  created_at: string;
  updated_at: string;
}

export interface DemoPaymentRecord {
  id: string;
  quote_id: string;
  client_id?: string;
  data_incasso: string;
  importo_cents: number;
  tipo?: "caparra" | "secondo_acconto" | "saldo" | "acconto";
  metodo: "bonifico" | "contanti" | "pos" | "assegno" | "altro";
  incassato_da: "santo_stefano" | "iovino";
  natura: "ufficiale" | "extra";
  riferimento?: string;
  note?: string;
  stato: "valido" | "annullato";
  registrato_da: string;
  is_demo: true;
  created_at: string;
}

export interface DemoSeedBundle {
  clients: DemoClientRecord[];
  quotes: any[];
  appointments: (Appointment & { is_demo: true })[];
  payments: DemoPaymentRecord[];
  service_tickets: (ServiceTicket & { is_demo: true })[];
  extra_quotes: (ExtraQuote & { is_demo: true })[];
  signed_contracts: any[];
  quote_changes: (QuoteChange & Record<string, any>)[];
  wedding_diaries: any[];
}

export interface DemoScenarioSummary {
  key: string;
  track: DemoTrack;
  phase: DemoPhaseNumber;
  isLive: boolean;
  title: string;
  subtitle: string;
  badge: string;
  clientId: string;
  quoteId: string | null;
  appointmentId: string | null;
  eventDateIso: string | null;
  stageLabel: string;
  quoteStatus?: string | null;
  eventSubType?: string;
  hasQuestionMark: boolean;
  freezeStatusLabel: EventFreezeStatusLabel;
  concordatoEuro: number;
  incassatoOfficialEuro: number;
  residuoEuro: number;
  extraEuro: number;
  links: {
    cliente: string;
    clienteStorico: string;
    estrattoConto: string | null;
    regiaEvento: string | null;
    schedaCliente: string;
    cassa: string;
    calendario: string;
    segreteria: string;
    planner: string;
    propostaPubblica?: string | null;
    calibraPreventivo?: string | null;
    convertiContratto?: string | null;
    registroPreventivi?: string;
    nuovoPreventivo?: string;
  };
}

const DEMO_ID_PREFIXES = [
  "demo-",
  "client-demo-",
  "quote-demo-",
  "pay-demo-",
  "extra-demo-",
  "appt-demo-",
  "ticket-demo-",
  "change-demo-",
  "diary-demo-",
  "sc-demo-",
  "rp-demo-",
];

const EXACT_DEMO_IDS = new Set([
  "demo1",
  "demo2",
  "demo3",
  "demo4",
  "demo1b",
  "demo-ai",
  "demo-firmato",
  "demo-pre-firma",
  "demo-signed",
  "client-demo3",
  "client-demo4",
]);

function hasDemoIdPrefix(raw: unknown): boolean {
  const s = String(raw || "").trim().toLowerCase();
  if (!s) return false;
  if (EXACT_DEMO_IDS.has(s)) return true;
  return DEMO_ID_PREFIXES.some((prefix) => s.startsWith(prefix));
}

/**
 * Predicato unico di isolamento per tutti i record Role Play Demo (`is_demo: true`).
 * Impedisce a qualsiasi record demo di finire su Supabase PostgreSQL, Google Calendar live,
 * Statistiche reali o totalizzatori globali di Cassa.
 */
export function isDemoEntity(item: any): boolean {
  if (!item || typeof item !== "object") return false;
  if (item.is_demo === true) return true;
  if (item.clients && item.clients.is_demo === true) return true;
  if (Array.isArray(item.tags) && item.tags.some((t: unknown) => String(t).toUpperCase() === "DEMO")) {
    return true;
  }
  return (
    hasDemoIdPrefix(item.id) ||
    hasDemoIdPrefix(item.quote_id) ||
    hasDemoIdPrefix(item.client_id) ||
    hasDemoIdPrefix(item.preventivo) ||
    hasDemoIdPrefix(item.quoteId)
  );
}

/**
 * Predicato RBAC condiviso tra Portale Clienti, Actions e API Estratto Conto PDF.
 * Consente alle sole utenze demo autenticate (wedding / privato / storico) l'accesso
 * ai rispettivi scenari demo isolati della propria pista, negando sempre record reali
 * o piste incrociate (anti-IDOR).
 */
export function isDemoRoleAuthorizedForTarget(opts: {
  role: string | null | undefined;
  sessionClientId?: string | null;
  quoteOrClient: any;
}): boolean {
  const role = String(opts.role || "").trim().toLowerCase();
  if (!role || !opts.quoteOrClient) return false;
  if (!isDemoEntity(opts.quoteOrClient)) return false;

  const sessCid = String(opts.sessionClientId || "").trim().toLowerCase();
  const idLower = String(opts.quoteOrClient.id || opts.quoteOrClient.client_id || "")
    .trim()
    .toLowerCase();
  const clientIdLower = String(
    opts.quoteOrClient.client_id || opts.quoteOrClient.clients?.id || ""
  )
    .trim()
    .toLowerCase();
  const track = String(
    opts.quoteOrClient.demo_track ||
      opts.quoteOrClient.clients?.demo_track ||
      opts.quoteOrClient.tipo_evento ||
      ""
  )
    .trim()
    .toLowerCase();

  const isLegacyWedding =
    idLower === "quote-demo-firmato" ||
    idLower === "quote-demo-ai" ||
    idLower === "client-demo-firmato" ||
    idLower === "client-demo-ai" ||
    clientIdLower === "client-demo-firmato" ||
    clientIdLower === "client-demo-ai";
  const isLegacyPrivate =
    idLower === "quote-demo-privato" ||
    idLower === "client-demo-privato" ||
    clientIdLower === "client-demo-privato";
  const isLegacyStorico =
    idLower === "quote-demo-storico" ||
    idLower === "client-demo4" ||
    clientIdLower === "client-demo4";

  const isRolePlayWedding =
    idLower.includes("-rp-w") ||
    idLower.includes("-rp-live-w") ||
    clientIdLower.includes("-rp-w") ||
    clientIdLower.includes("-rp-live-w");
  const isRolePlayPrivate =
    idLower.includes("-rp-e") ||
    idLower.includes("-rp-live-e") ||
    clientIdLower.includes("-rp-e") ||
    clientIdLower.includes("-rp-live-e");

  if (idLower.includes("-rp-p") || clientIdLower.includes("-rp-p") || track === "preventivi") {
    return false;
  }

  if (role === "wedding") {
    if (sessCid && sessCid !== "demo1" && sessCid !== "demo-ai") return false;
    return isLegacyWedding || isRolePlayWedding || (!isRolePlayPrivate && track === "wedding");
  }

  if (role === "privato") {
    if (sessCid && sessCid !== "demo2") return false;
    return isLegacyPrivate || isRolePlayPrivate || (!isRolePlayWedding && track === "eventi");
  }

  if (role === "storico") {
    if (sessCid && sessCid !== "demo4") return false;
    return (
      isLegacyStorico ||
      idLower === "quote-demo-rp-w5" ||
      idLower === "client-demo-rp-w5" ||
      idLower === "quote-demo-rp-e5" ||
      idLower === "client-demo-rp-e5"
    );
  }

  return false;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHORT_HEX_PREFIX_REGEX = /^[0-9a-f]{8}$/i;

/**
 * Restituisce un riferimento sicuro per URL/contratto:
 * - Per UUID reali, mantiene il prefisso a 8 caratteri esadecimali;
 * - Per ID compositi o demo (`quote-demo-*`, `gcal-ev-*`, `client-demo-*`), restituisce SEMPRE l'ID completo,
 *   prevenendo collisioni sul prefisso comune di 8 caratteri (`quote-de`).
 */
export function getSafeQuoteUrlRef(quoteId: unknown): string {
  const clean = String(quoteId || "").trim();
  if (!clean) return "demo";
  if (UUID_REGEX.test(clean) && !isDemoEntity({ id: clean })) {
    return clean.slice(0, 8);
  }
  return clean;
}

/**
 * Aggiunge le chiavi sicure di matching a un Set (`signedKeys` / `coveredQuoteIds`):
 * aggiunge il troncamento a 8 char SOLO per UUID standard reali, mai per ID composti o demo.
 */
export function addSafeContractKey(keys: Set<string>, rawId: unknown): void {
  const key = String(rawId || "").trim().toLowerCase();
  if (!key) return;
  keys.add(key);
  if (UUID_REGEX.test(key) && !hasDemoIdPrefix(key)) {
    keys.add(key.slice(0, 8));
  }
}

/**
 * Confronta due identificativi preventivo/contratto evitando false collisioni
 * tra ID composti (`quote-demo-rp-*`, `gcal-ev-*`). Consente il match a prefisso
 * esclusivamente per UUID standard e il corrispondente prefisso hex a 8 caratteri.
 */
export function isQuoteIdMatch(candidateA: unknown, candidateB: unknown): boolean {
  const a = String(candidateA || "").trim().toLowerCase();
  const b = String(candidateB || "").trim().toLowerCase();
  if (!a || !b) return false;
  if (a === b) return true;

  if (UUID_REGEX.test(a) && SHORT_HEX_PREFIX_REGEX.test(b) && a.startsWith(b)) return true;
  if (UUID_REGEX.test(b) && SHORT_HEX_PREFIX_REGEX.test(a) && b.startsWith(a)) return true;
  return false;
}

/** Verifica se un record contratto (`signed_contracts` / `final_contracts`) appartiene a una quote. */
export function matchesContractRecordForQuote(record: any, quoteOrId: any): boolean {
  const targetId =
    typeof quoteOrId === "string"
      ? quoteOrId
      : quoteOrId?.id || quoteOrId?.preventivo || quoteOrId?.quote_id;
  if (!targetId || !record) return false;
  const candidates = [record.quote_id, record.preventivo, record.quoteId];
  return candidates.some((c) => isQuoteIdMatch(c, targetId));
}

/**
 * Risolve una quote per match esatto prioritario; in fallback consente il match a prefisso
 * SOLO se non ambiguo (`matches.length === 1`) oppure per UUID + prefisso hex a 8 caratteri.
 */
export function findUniqueQuoteByIdOrPrefix<T extends { id?: unknown }>(
  quotes: T[] | undefined | null,
  idOrPrefix: unknown
): T | undefined {
  const search = String(idOrPrefix || "").trim().toLowerCase();
  if (!search || !Array.isArray(quotes)) return undefined;

  const exact = quotes.find((q) => q && String(q.id || "").trim().toLowerCase() === search);
  if (exact) return exact;

  if (search.length < 6) return undefined;
  const allowPrefix = SHORT_HEX_PREFIX_REGEX.test(search) || (!search.startsWith("quote-") && search.length >= 10);
  if (!allowPrefix) return undefined;

  const prefixMatches = quotes.filter(
    (q) => q && String(q.id || "").trim().toLowerCase().startsWith(search)
  );
  return prefixMatches.length === 1 ? prefixMatches[0] : undefined;
}

/**
 * Verifica autorizzazione centrale per il Portale Clienti `/cliente`:
 * blocca staff operativo senza privilegi finanziari, applica anti-IDOR su sessioni Magic Link
 * e limita gli account demo (`wedding`, `privato`, `storico`) ai soli scenari della propria pista.
 */
export function isClientPortalAuthorized(opts: {
  session: { role?: string | null; clientId?: string | null } | null;
  clientSession: { email?: string | null; clientId?: string | null } | null;
  quoteOrClient: any;
}): boolean {
  const role = String(opts.session?.role || "").trim().toLowerCase();
  if (role === "admin") return true;
  if (role === "segreteria" || role === "planner") return false;
  if (!opts.quoteOrClient) return false;

  const magicEmail = String(opts.clientSession?.email || "").trim().toLowerCase();
  const magicClientId = String(opts.clientSession?.clientId || "").trim().toLowerCase();
  const q = opts.quoteOrClient;
  const qClientId = String(q.client_id || q.clients?.id || q.id || "").trim().toLowerCase();
  const qId = String(q.id || "").trim().toLowerCase();

  if (opts.clientSession) {
    if (magicClientId && (magicClientId === qClientId || magicClientId === qId)) {
      return true;
    }
    if (magicEmail) {
      const targetEmails = [
        q.clients?.email,
        q.email,
        q.client_email,
        ...(Array.isArray(q.clients?.email_secondarie) ? q.clients.email_secondarie : []),
        ...(Array.isArray(q.clients?.all_emails) ? q.clients.all_emails : []),
      ]
        .map((e) => String(e || "").trim().toLowerCase())
        .filter(Boolean);
      if (targetEmails.includes(magicEmail)) return true;
    }
    return false;
  }

  return isDemoRoleAuthorizedForTarget({
    role,
    sessionClientId: opts.session?.clientId,
    quoteOrClient: q,
  });
}

/** Somma giorni solari in UTC (`YYYY-MM-DD`) senza drift di fuso orario. */
export function addDaysFromIso(baseIso: string, deltaDays: number): string {
  const clean = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(baseIso || "").trim());
  const baseMs = clean
    ? Date.UTC(Number(clean[1]), Number(clean[2]) - 1, Number(clean[3]))
    : Date.UTC(2026, 11, 17);
  return new Date(baseMs + deltaDays * 86_400_000).toISOString().slice(0, 10);
}

const DEMO_SIG_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

interface ScenarioSpec {
  key: string;
  track: DemoTrack;
  phase: DemoPhaseNumber;
  isLive: boolean;
  clientId: string;
  quoteId?: string;
  appointmentId?: string;
  nome: string;
  cognome: string;
  partner?: string;
  email: string;
  telefono: string;
  codiceCliente: string;
  codiceEvento?: string;
  tipoCliente?: "privato" | "azienda";
  ragioneSociale?: string;
  partitaIva?: string;
  quoteEventType?: "wedding" | "eventi";
  quoteSource?: string;
  scontoFisso?: number;
  spaziRiservati?: string[];
  spaziSelezionati?: string[];
  serviziInteresse?: string[];
  stileMood?: string;
  noteVisitaSegreteria?: string;
  metaPreventivo?: Record<string, any>;
  sottoTipoEvento: string;
  citta: string;
  professione: string;
  noteCliente: string;
  eventDaysOffset: number;
  guests: number;
  turno: "pranzo" | "cena";
  basePrezzo: number;
  baseItems: any[];
  statusQuote?: string;
  unpaidQuestionMark?: boolean;
  caparra?: number;
  secondoAcconto?: number;
  paidCaparra?: boolean;
  paidSecondoAcconto?: boolean;
  paidSaldo?: boolean;
  extraQuoteTotal?: number;
  allegatoB?: {
    id: string;
    addedItem: { id: string; descrizione: string; quantita: number; prezzo_unitario: number; totale: number; splitKey: string };
    totaleAfter: number;
    status: "pending" | "confermato";
  };
  diaryProgress?: number;
  diaryStyle?: string;
  tickets?: Array<{
    id: string;
    servizi: any[];
    noteSposi: string;
    status: ServiceTicket["status"];
    noteDirezione?: string;
    createdDaysOffset: number;
  }>;
  appointmentDaysOffset?: number;
  appointmentTime?: string;
}

function materializeScenario(spec: ScenarioSpec, refIso: string): DemoSeedBundle {
  const nowIso = `${refIso}T10:00:00.000Z`;
  const eventDate = addDaysFromIso(refIso, spec.eventDaysOffset);
  const eventSummaryName = spec.partner ? `${spec.nome} & ${spec.partner} ${spec.cognome}`.trim() : `${spec.nome} ${spec.cognome}`.trim();

  const client: DemoClientRecord = {
    id: spec.clientId,
    nome: spec.nome,
    cognome: spec.cognome,
    partner: spec.partner,
    sposera_nome: spec.partner,
    email: spec.email,
    telefono: spec.telefono,
    codice_cliente: spec.codiceCliente,
    tipo_cliente: spec.tipoCliente || "privato",
    ...(spec.ragioneSociale ? { ragione_sociale: spec.ragioneSociale } : {}),
    ...(spec.partitaIva ? { partita_iva: spec.partitaIva } : {}),
    tags:
      spec.track === "preventivi"
        ? ["DEMO", "PREVENTIVO", spec.sottoTipoEvento]
        : ["DEMO", spec.isLive ? "DEMO LIVE" : `FASE ${spec.phase}`, spec.track === "wedding" ? "Wedding" : spec.sottoTipoEvento],
    provenienza: "Simulazione Role Play",
    citta: spec.citta,
    professione: spec.professione,
    note: spec.noteCliente,
    is_demo: true,
    demo_track: spec.track,
    demo_phase: spec.phase,
    ...(spec.isLive ? { demo_live: true } : {}),
    created_at: nowIso,
    updated_at: nowIso,
  };

  const quotes: any[] = [];
  const appointments: (Appointment & { is_demo: true })[] = [];
  const payments: DemoPaymentRecord[] = [];
  const service_tickets: (ServiceTicket & { is_demo: true })[] = [];
  const extra_quotes: (ExtraQuote & { is_demo: true })[] = [];
  const signed_contracts: any[] = [];
  const quote_changes: (QuoteChange & Record<string, any>)[] = [];
  const wedding_diaries: any[] = [];

  if (spec.appointmentId && spec.appointmentDaysOffset != null) {
    const apptDate = addDaysFromIso(refIso, spec.appointmentDaysOffset);
    const apptTime = spec.appointmentTime || "11:00";
    appointments.push({
      id: spec.appointmentId,
      client_id: spec.clientId,
      tipo: spec.track === "wedding" ? "wedding" : "privato",
      sotto_tipo_evento: spec.sottoTipoEvento,
      nome: spec.nome,
      cognome: spec.cognome,
      partnerNome: spec.partner,
      telefono: spec.telefono,
      email: spec.email,
      dataOra: `${apptDate}T${apptTime}:00`,
      dataAppuntamento: apptDate,
      orarioAppuntamento: apptTime,
      dataEventoPresunta: eventDate,
      interesse: "esclusiva",
      ospitiPrevisti: spec.guests,
      canale: spec.track === "wedding" ? "instagram" : "passaparola",
      stato: spec.phase >= 2 ? "effettuato" : "confermato",
      note: spec.track === "wedding"
        ? "Visita guidata con interessi Botanico Chic e area rito tra gli aranci."
        : "Sopralluogo location per evento privato in famiglia con buffet dedicato.",
      preferenze: {
        stileMood: spec.diaryStyle || (spec.track === "wedding" ? "Botanico Chic & Agrumi" : "Festa in Giardino"),
        spaziSelezionati: ["Sala Bianca", "Giardino degli Aranci"],
        tipoCerimonia: spec.track === "wedding" ? "Rito simbolico in villa" : spec.sottoTipoEvento,
        serviziInteresse: spec.track === "wedding" ? ["Confettata Pregiata", "Illuminazione Vintage"] : ["Confettata", "Torta Personalizzata"],
        dateCandidate: [eventDate, addDaysFromIso(eventDate, 7)],
        mesePreferenza: eventDate.slice(0, 7),
        musicaNote: spec.track === "wedding" ? "Quartetto acustico + DJ set" : "Filodiffusione soft",
        celiaciNote: "Da verificare eventuali intolleranze alimentari lievi prima dell'ordine finale.",
        noteGenerali: "Scheda raccolta dal tablet accoglienza.",
        updated_at: nowIso,
      },
      is_demo: true,
      created_at: nowIso,
      updated_at: nowIso,
    });
  }

  if (spec.quoteId) {
    const finalTotal =
      spec.allegatoB && spec.allegatoB.status === "confermato"
        ? spec.allegatoB.totaleAfter
        : spec.basePrezzo;
    const finalItems =
      spec.allegatoB && spec.allegatoB.status === "confermato"
        ? [...spec.baseItems, spec.allegatoB.addedItem]
        : [...spec.baseItems];

    const isSigned = spec.statusQuote === "firmato";
    const caparra =
      spec.caparra !== undefined
        ? spec.caparra
        : spec.track === "wedding"
          ? 1500
          : 1000;
    const secondo =
      spec.secondoAcconto !== undefined
        ? spec.secondoAcconto
        : spec.track === "wedding"
          ? 3000
          : 0;

    quotes.push({
      id: spec.quoteId,
      client_id: spec.clientId,
      codice_evento: spec.codiceEvento,
      contract_code: spec.codiceEvento,
      tipo_evento: spec.quoteEventType || (spec.track === "eventi" ? "eventi" : "wedding"),
      demo_track: spec.track,
      sotto_tipo_evento: spec.sottoTipoEvento,
      data_evento: eventDate,
      turno: spec.turno,
      tipo_esclusiva: "esclusiva",
      formula_opzione: "esclusiva",
      spazi_riservati: spec.spaziRiservati || ["Intera Location", "Giardino degli Aranci", "Sala Bianca"],
      ...(spec.quoteSource ? { source: spec.quoteSource } : {}),
      ...(spec.spaziSelezionati ? { spazi_selezionati: spec.spaziSelezionati } : {}),
      ...(spec.serviziInteresse ? { servizi_interesse: spec.serviziInteresse } : {}),
      ...(spec.stileMood ? { stile_mood: spec.stileMood } : {}),
      ...(spec.noteVisitaSegreteria ? { note_visita_segreteria: spec.noteVisitaSegreteria } : {}),
      ...(spec.metaPreventivo ? { meta_preventivo: spec.metaPreventivo } : {}),
      numero_ospiti: spec.guests,
      prezzo: finalTotal,
      totale_calcolato: finalTotal,
      sconto_fisso: spec.scontoFisso ?? 0,
      importo_caparra: caparra,
      importo_secondo_acconto: secondo,
      status: spec.statusQuote || "firmato",
      is_verbal_confirmation: Boolean(spec.unpaidQuestionMark),
      is_unpaid_confirmation: Boolean(spec.unpaidQuestionMark),
      ...(spec.track === "preventivi"
        ? {}
        : {
            gcal_raw_summary: spec.unpaidQuestionMark
              ? `? ${spec.sottoTipoEvento} ${eventSummaryName}`
              : `${spec.sottoTipoEvento} ${eventSummaryName}`,
          }),
      data_firma: isSigned ? addDaysFromIso(refIso, -Math.max(1, spec.phase * 4)) : undefined,
      items: finalItems,
      clients: {
        id: spec.clientId,
        nome: spec.nome,
        cognome: spec.cognome,
        partner: spec.partner,
        sposera_nome: spec.partner,
        email: spec.email,
        telefono: spec.telefono,
        tipo_cliente: spec.tipoCliente || "privato",
        ...(spec.ragioneSociale ? { ragione_sociale: spec.ragioneSociale } : {}),
        ...(spec.partitaIva ? { partita_iva: spec.partitaIva } : {}),
        is_demo: true,
      },
      is_demo: true,
      tags: ["DEMO"],
      created_at: nowIso,
      updated_at: nowIso,
    });

    if (isSigned) {
      signed_contracts.push({
        id: `sc-${spec.quoteId}`,
        quote_id: spec.quoteId,
        client_id: spec.clientId,
        tipoContratto: spec.track === "wedding" ? "wedding" : "eventi",
        lingua: "it",
        prezzo: spec.basePrezzo,
        datiCliente: {
          nome: spec.nome,
          cognome: spec.cognome,
          email: spec.email,
          telefono: spec.telefono,
          data_evento: eventDate,
          turno: spec.turno,
        },
        firma_disegnata: DEMO_SIG_DATA_URL,
        pdf_url: `/api/pdf/${spec.quoteId}`,
        signed_at: addDaysFromIso(refIso, -Math.max(1, spec.phase * 4)) + "T12:00:00.000Z",
        is_demo: true,
      });
    }

    if (spec.allegatoB) {
      quote_changes.push({
        id: spec.allegatoB.id,
        quote_id: spec.quoteId,
        initiated_by: "admin",
        items_before: spec.baseItems,
        items_after: [...spec.baseItems, spec.allegatoB.addedItem],
        totale_before: spec.basePrezzo,
        totale_after: spec.allegatoB.totaleAfter,
        status: spec.allegatoB.status,
        firma_disegnata: spec.allegatoB.status === "confermato" ? DEMO_SIG_DATA_URL : "",
        pdf_url: spec.allegatoB.status === "confermato" ? `/api/pdf/${spec.quoteId}?addendum=${spec.allegatoB.id}` : "",
        created_at: addDaysFromIso(refIso, -6) + "T10:30:00.000Z",
        confirmed_at: spec.allegatoB.status === "confermato" ? addDaysFromIso(refIso, -4) + "T16:15:00.000Z" : null,
        is_demo: true,
      });
    }

    if (spec.paidCaparra) {
      payments.push({
        id: `pay-demo-${spec.key}-cap`,
        quote_id: spec.quoteId,
        client_id: spec.clientId,
        data_incasso: addDaysFromIso(refIso, -12),
        importo_cents: Math.round(caparra * 100),
        tipo: "caparra",
        metodo: "bonifico",
        incassato_da: "santo_stefano",
        natura: "ufficiale",
        riferimento: "1° Acconto Caparra alla firma",
        note: "Versamento confermativo iniziale",
        stato: "valido",
        registrato_da: "admin",
        is_demo: true,
        created_at: nowIso,
      });
    }

    if (spec.paidSecondoAcconto && secondo > 0) {
      payments.push({
        id: `pay-demo-${spec.key}-acc2`,
        quote_id: spec.quoteId,
        client_id: spec.clientId,
        data_incasso: addDaysFromIso(refIso, -5),
        importo_cents: Math.round(secondo * 100),
        tipo: "secondo_acconto",
        metodo: "bonifico",
        incassato_da: "iovino",
        natura: "ufficiale",
        riferimento: "2° Acconto -6 mesi",
        note: "Rata intermedia cucina e logistica",
        stato: "valido",
        registrato_da: "admin",
        is_demo: true,
        created_at: nowIso,
      });
    }

    if (spec.paidSaldo) {
      const covered = (spec.paidCaparra ? caparra : 0) + (spec.paidSecondoAcconto ? secondo : 0);
      const saldoEuro = Math.max(0, finalTotal - covered);
      if (saldoEuro > 0) {
        const ssQuota = Math.round(saldoEuro * 0.4 * 100);
        const iovQuota = Math.round(saldoEuro * 100) - ssQuota;
        payments.push({
          id: `pay-demo-${spec.key}-sal1`,
          quote_id: spec.quoteId,
          client_id: spec.clientId,
          data_incasso: addDaysFromIso(refIso, -1),
          importo_cents: ssQuota,
          tipo: "saldo",
          metodo: "bonifico",
          incassato_da: "santo_stefano",
          natura: "ufficiale",
          riferimento: "Saldo Finale — Quota Location",
          stato: "valido",
          registrato_da: "admin",
          is_demo: true,
          created_at: nowIso,
        });
        if (iovQuota > 0) {
          payments.push({
            id: `pay-demo-${spec.key}-sal2`,
            quote_id: spec.quoteId,
            client_id: spec.clientId,
            data_incasso: addDaysFromIso(refIso, -1),
            importo_cents: iovQuota,
            tipo: "saldo",
            metodo: "bonifico",
            incassato_da: "iovino",
            natura: "ufficiale",
            riferimento: "Saldo Finale — Quota Ristorazione",
            stato: "valido",
            registrato_da: "admin",
            is_demo: true,
            created_at: nowIso,
          });
        }
      }
    }

    if (spec.extraQuoteTotal && spec.extraQuoteTotal > 0) {
      const halfCents = Math.round((spec.extraQuoteTotal * 100) / 2);
      extra_quotes.push({
        id: `extra-demo-${spec.key}`,
        quote_id: spec.quoteId,
        items: [
          {
            id: `ex-item-${spec.key}`,
            descrizione: "Servizio Extra Riservato Direzione",
            quantita: 1,
            prezzo_unitario: spec.extraQuoteTotal,
            totale: spec.extraQuoteTotal,
            ripartizione: "50_50",
          },
        ],
        totale: spec.extraQuoteTotal,
        totale_santo_stefano: halfCents / 100,
        totale_iovino: halfCents / 100,
        note_interne: "Area Extra riservata (invisibile al cliente e all'Estratto Conto)",
        is_demo: true,
        created_at: nowIso,
        updated_at: nowIso,
      });
      payments.push({
        id: `pay-demo-${spec.key}-ext`,
        quote_id: spec.quoteId,
        client_id: spec.clientId,
        data_incasso: addDaysFromIso(refIso, -2),
        importo_cents: Math.round(spec.extraQuoteTotal * 100),
        tipo: "saldo",
        metodo: "contanti",
        incassato_da: "santo_stefano",
        natura: "extra",
        riferimento: "Incasso Area Extra Direzionale",
        stato: "valido",
        registrato_da: "admin",
        is_demo: true,
        created_at: nowIso,
      });
    }

    if (spec.tickets && spec.tickets.length > 0) {
      for (const tk of spec.tickets) {
        service_tickets.push({
          id: tk.id,
          quote_id: spec.quoteId,
          client_id: spec.clientId,
          client_name: eventSummaryName,
          client_email: spec.email,
          client_phone: spec.telefono,
          event_date: eventDate,
          tipo_evento: spec.track,
          servizi: tk.servizi,
          note_sposi: tk.noteSposi,
          status: tk.status,
          note_direzione: tk.noteDirezione,
          allegato_b_id: tk.status === "approvato" && spec.allegatoB ? spec.allegatoB.id : undefined,
          is_demo: true,
          created_at: addDaysFromIso(refIso, tk.createdDaysOffset) + "T14:20:00.000Z",
          updated_at: nowIso,
        });
      }
    }

    if (spec.diaryProgress != null) {
      wedding_diaries.push({
        id: `diary-demo-${spec.key}`,
        client_id: spec.clientId,
        quote_id: spec.quoteId,
        palette: spec.diaryStyle || "Agrumi & Bianco Mediterraneo",
        style: spec.diaryStyle || "Botanico Chic",
        answers: {
          stile_evento: spec.diaryStyle || "Botanico Chic",
          palette_colori: "Avorio, Verde Salvia e Oro Caldo",
          rito_cerimonia: spec.track === "wedding" ? "Rito simbolico nel giardino" : spec.sottoTipoEvento,
          note_intolleranze: "Alcuni ospiti vegetariani e intolleranze alimentari lievi segnalate",
          musica_momento: spec.track === "wedding" ? "Live Sassofono + DJ Set" : "Filodiffusione acustica",
        },
        completion_rate: spec.diaryProgress,
        is_demo: true,
        updated_at: nowIso,
      });
    }
  }

  return {
    clients: [client],
    quotes,
    appointments,
    payments,
    service_tickets,
    extra_quotes,
    signed_contracts,
    quote_changes,
    wedding_diaries,
  };
}

function mergeSeedBundles(bundles: DemoSeedBundle[]): DemoSeedBundle {
  const out: DemoSeedBundle = {
    clients: [],
    quotes: [],
    appointments: [],
    payments: [],
    service_tickets: [],
    extra_quotes: [],
    signed_contracts: [],
    quote_changes: [],
    wedding_diaries: [],
  };
  for (const b of bundles) {
    out.clients.push(...b.clients);
    out.quotes.push(...b.quotes);
    out.appointments.push(...b.appointments);
    out.payments.push(...b.payments);
    out.service_tickets.push(...b.service_tickets);
    out.extra_quotes.push(...b.extra_quotes);
    out.signed_contracts.push(...b.signed_contracts);
    out.quote_changes.push(...b.quote_changes);
    out.wedding_diaries.push(...b.wedding_diaries);
  }
  return out;
}

const WEDDING_BASE_ITEMS = [
  { id: "w-base-1", descrizione: "Concessione Villa in Esclusiva & Menu Ricevimento", quantita: 1, prezzo_unitario: 15000, totale: 15000, splitKey: "40_60" },
  { id: "w-base-2", descrizione: "Rito Simbolico tra gli Agrumi & Welcome Drink", quantita: 1, prezzo_unitario: 1500, totale: 1500, splitKey: "40_60" },
];

const EVENTI_BASE_ITEMS = [
  { id: "e-base-1", descrizione: "Concessione Location & Allestimento Festa", quantita: 1, prezzo_unitario: 1800, totale: 1800, splitKey: "ss100" },
  { id: "e-base-2", descrizione: "Menu Gourmet Ricevimento Familiare", quantita: 1, prezzo_unitario: 2400, totale: 2400, splitKey: "40_60" },
];

/**
 * Genera i 10 scenari statici completi (5 Fasi Matrimonio + 5 Fasi Battesimo/Evento Privato).
 */
export function buildStaticRolePlayBundle(
  referenceDateIso: string = new Date().toISOString().slice(0, 10)
): DemoSeedBundle {
  const specs: ScenarioSpec[] = [
    // --- PERCORSO A: 5 FASI MATRIMONIO ---
    {
      key: "rp-w1",
      track: "wedding",
      phase: 1,
      isLive: false,
      clientId: "client-demo-rp-w1",
      appointmentId: "appt-demo-rp-w1",
      nome: "Marco",
      cognome: "Ferri [DEMO]",
      partner: "Giulia",
      email: "marco.ferri.demo@laterradegliaranci.it",
      telefono: "3331000001",
      codiceCliente: "DEMO-W1",
      sottoTipoEvento: "Matrimonio",
      citta: "Napoli",
      professione: "Architetto",
      noteCliente: "Fase 1 Wedding: Appuntamento visita location raccolto da Segreteria.",
      eventDaysOffset: 290,
      guests: 120,
      turno: "pranzo",
      basePrezzo: 16500,
      baseItems: WEDDING_BASE_ITEMS,
      appointmentDaysOffset: 3,
      appointmentTime: "11:00",
    },
    {
      key: "rp-w2",
      track: "wedding",
      phase: 2,
      isLive: false,
      clientId: "client-demo-rp-w2",
      quoteId: "quote-demo-rp-w2",
      appointmentId: "appt-demo-rp-w2",
      nome: "Luca",
      cognome: "Moretti [DEMO]",
      partner: "Valentina",
      email: "luca.moretti.demo@laterradegliaranci.it",
      telefono: "3331000002",
      codiceCliente: "DEMO-W2",
      codiceEvento: "DM-W2",
      sottoTipoEvento: "Matrimonio",
      citta: "Salerno",
      professione: "Ingegnere",
      noteCliente: "Fase 2 Wedding: Data bloccata con conferma '?' senza acconto e contratto in firma.",
      eventDaysOffset: 240,
      guests: 120,
      turno: "pranzo",
      basePrezzo: 16500,
      baseItems: WEDDING_BASE_ITEMS,
      statusQuote: "convertito",
      unpaidQuestionMark: true,
      caparra: 1500,
      secondoAcconto: 3000,
      appointmentDaysOffset: -5,
      appointmentTime: "10:30",
    },
    {
      key: "rp-w3",
      track: "wedding",
      phase: 3,
      isLive: false,
      clientId: "client-demo-rp-w3",
      quoteId: "quote-demo-rp-w3",
      appointmentId: "appt-demo-rp-w3",
      nome: "Lorenzo",
      cognome: "Marchetti [DEMO]",
      partner: "Chiara",
      email: "lorenzo.marchetti.demo@laterradegliaranci.it",
      telefono: "3331000003",
      codiceCliente: "DEMO-W3",
      codiceEvento: "DM-W3",
      sottoTipoEvento: "Matrimonio",
      citta: "Napoli",
      professione: "Medico",
      noteCliente: "Fase 3 Wedding: Contratto firmato, 1° acconto €1.500 incassato e '?' rimosso.",
      eventDaysOffset: 210,
      guests: 115,
      turno: "pranzo",
      basePrezzo: 16500,
      baseItems: WEDDING_BASE_ITEMS,
      statusQuote: "firmato",
      unpaidQuestionMark: false,
      caparra: 1500,
      secondoAcconto: 3000,
      paidCaparra: true,
      diaryProgress: 38,
      appointmentDaysOffset: -18,
    },
    {
      key: "rp-w4",
      track: "wedding",
      phase: 4,
      isLive: false,
      clientId: "client-demo-rp-w4",
      quoteId: "quote-demo-rp-w4",
      appointmentId: "appt-demo-rp-w4",
      nome: "Matteo",
      cognome: "Esposito [DEMO]",
      partner: "Sara",
      email: "matteo.esposito.demo@laterradegliaranci.it",
      telefono: "3331000004",
      codiceCliente: "DEMO-W4",
      codiceEvento: "DM-W4",
      sottoTipoEvento: "Matrimonio",
      citta: "Caserta",
      professione: "Imprenditore",
      noteCliente: "Fase 4 Wedding: Regia attiva -6 mesi (Planner), 2° acconto €3.000 e Allegato B.",
      eventDaysOffset: 45,
      guests: 130,
      turno: "cena",
      basePrezzo: 16500,
      baseItems: WEDDING_BASE_ITEMS,
      statusQuote: "firmato",
      caparra: 1500,
      secondoAcconto: 3000,
      paidCaparra: true,
      paidSecondoAcconto: true,
      extraQuoteTotal: 800,
      allegatoB: {
        id: "change-demo-rp-w4",
        addedItem: {
          id: "w4-conf",
          descrizione: "Confettata Pregiata & Open Bar Sala Tufo",
          quantita: 2,
          prezzo_unitario: 750,
          totale: 1500,
          splitKey: "ss100fixed",
        },
        totaleAfter: 18000,
        status: "confermato",
      },
      tickets: [
        {
          id: "ticket-demo-rp-w4-ok",
          servizi: [{ id: "w4-conf", nome: "Confettata Pregiata", quantita: 2, prezzo_unitario: 750, azione: "aggiunta" }],
          noteSposi: "Vorremmo aggiungere la doppia postazione confettata e open bar.",
          status: "approvato",
          noteDirezione: "Approvato con fornitore ed emesso Allegato B firmato.",
          createdDaysOffset: -7,
        },
        {
          id: "ticket-demo-rp-w4-open",
          servizi: [{ id: "w4-luce", nome: "Catene luminose pergola", quantita: 1, prezzo_unitario: 450, azione: "aggiunta" }],
          noteSposi: "Possibile aggiungere luci soffuse lungo il viale?",
          status: "nuovo",
          createdDaysOffset: -1,
        },
      ],
      diaryProgress: 84,
      appointmentDaysOffset: -90,
    },
    {
      key: "rp-w5",
      track: "wedding",
      phase: 5,
      isLive: false,
      clientId: "client-demo-rp-w5",
      quoteId: "quote-demo-rp-w5",
      appointmentId: "appt-demo-rp-w5",
      nome: "Andrea",
      cognome: "Romano [DEMO]",
      partner: "Federica",
      email: "andrea.romano.demo@laterradegliaranci.it",
      telefono: "3331000005",
      codiceCliente: "DEMO-W5",
      codiceEvento: "DM-W5",
      sottoTipoEvento: "Matrimonio",
      citta: "Napoli",
      professione: "Avvocato",
      noteCliente: "Fase 5 Wedding: Sotto -10gg (Definitivo Congelato), saldo completato €0 residuo.",
      eventDaysOffset: 5,
      guests: 125,
      turno: "pranzo",
      basePrezzo: 18500,
      baseItems: [
        ...WEDDING_BASE_ITEMS,
        { id: "w5-extra", descrizione: "After Party DJ Set & Angolo Graffette", quantita: 1, prezzo_unitario: 2000, totale: 2000, splitKey: "after_party" },
      ],
      statusQuote: "firmato",
      caparra: 1500,
      secondoAcconto: 3000,
      paidCaparra: true,
      paidSecondoAcconto: true,
      paidSaldo: true,
      diaryProgress: 100,
      appointmentDaysOffset: -150,
    },

    // --- PERCORSO B: 5 FASI BATTESIMO / EVENTO PRIVATO ---
    {
      key: "rp-e1",
      track: "eventi",
      phase: 1,
      isLive: false,
      clientId: "client-demo-rp-e1",
      appointmentId: "appt-demo-rp-e1",
      nome: "Famiglia Rinaldi",
      cognome: "— Battesimo Sofia [DEMO]",
      email: "famiglia.rinaldi.demo@laterradegliaranci.it",
      telefono: "3332000001",
      codiceCliente: "DEMO-E1",
      sottoTipoEvento: "Battesimo",
      citta: "Napoli",
      professione: "Famiglia",
      noteCliente: "Fase 1 Battesimo: Visita guidata prenotata per Sala Bianca.",
      eventDaysOffset: 150,
      guests: 55,
      turno: "pranzo",
      basePrezzo: 4200,
      baseItems: EVENTI_BASE_ITEMS,
      appointmentDaysOffset: 4,
      appointmentTime: "16:00",
    },
    {
      key: "rp-e2",
      track: "eventi",
      phase: 2,
      isLive: false,
      clientId: "client-demo-rp-e2",
      quoteId: "quote-demo-rp-e2",
      appointmentId: "appt-demo-rp-e2",
      nome: "Famiglia De Luca",
      cognome: "— Battesimo Leo [DEMO]",
      email: "famiglia.deluca.demo@laterradegliaranci.it",
      telefono: "3332000002",
      codiceCliente: "DEMO-E2",
      codiceEvento: "DM-E2",
      sottoTipoEvento: "Battesimo",
      citta: "Pozzuoli",
      professione: "Famiglia",
      noteCliente: "Fase 2 Battesimo: Conferma verbale '?' senza acconto, contratto eventi in attesa firma.",
      eventDaysOffset: 120,
      guests: 60,
      turno: "pranzo",
      basePrezzo: 4200,
      baseItems: EVENTI_BASE_ITEMS,
      statusQuote: "convertito",
      unpaidQuestionMark: true,
      caparra: 1000,
      secondoAcconto: 0,
      appointmentDaysOffset: -3,
      appointmentTime: "16:30",
    },
    {
      key: "rp-e3",
      track: "eventi",
      phase: 3,
      isLive: false,
      clientId: "client-demo-rp-e3",
      quoteId: "quote-demo-rp-e3",
      appointmentId: "appt-demo-rp-e3",
      nome: "Famiglia Gallo",
      cognome: "— Comunione Giulia [DEMO]",
      email: "famiglia.gallo.demo@laterradegliaranci.it",
      telefono: "3332000003",
      codiceCliente: "DEMO-E3",
      codiceEvento: "DM-E3",
      sottoTipoEvento: "Comunione",
      citta: "Napoli",
      professione: "Famiglia",
      noteCliente: "Fase 3 Evento Privato: Contratto firmato con acconto unico €1.000 (niente 2° acconto).",
      eventDaysOffset: 95,
      guests: 70,
      turno: "pranzo",
      basePrezzo: 5400,
      baseItems: [
        { id: "e3-loc", descrizione: "Esclusiva Location & Tavolata Imperiale", quantita: 1, prezzo_unitario: 2000, totale: 2000, splitKey: "ss100" },
        { id: "e3-menu", descrizione: "Pranzo Ricevimento Comunione (70 ospiti)", quantita: 1, prezzo_unitario: 3400, totale: 3400, splitKey: "40_60" },
      ],
      statusQuote: "firmato",
      caparra: 1000,
      secondoAcconto: 0,
      paidCaparra: true,
      appointmentDaysOffset: -14,
    },
    {
      key: "rp-e4",
      track: "eventi",
      phase: 4,
      isLive: false,
      clientId: "client-demo-rp-e4",
      quoteId: "quote-demo-rp-e4",
      appointmentId: "appt-demo-rp-e4",
      nome: "Famiglia Conte",
      cognome: "— Battesimo Tommaso [DEMO]",
      email: "famiglia.conte.demo@laterradegliaranci.it",
      telefono: "3332000004",
      codiceCliente: "DEMO-E4",
      codiceEvento: "DM-E4",
      sottoTipoEvento: "Battesimo",
      citta: "Portici",
      professione: "Famiglia",
      noteCliente: "Fase 4 Battesimo: Evento attivo con ticket approvato e Allegato B +€600.",
      eventDaysOffset: 28,
      guests: 65,
      turno: "pranzo",
      basePrezzo: 4200,
      baseItems: EVENTI_BASE_ITEMS,
      statusQuote: "firmato",
      caparra: 1000,
      secondoAcconto: 0,
      paidCaparra: true,
      allegatoB: {
        id: "change-demo-rp-e4",
        addedItem: {
          id: "e4-dolci",
          descrizione: "Angolo Dolci & Animazione Bimbi",
          quantita: 2,
          prezzo_unitario: 300,
          totale: 600,
          splitKey: "40_60",
        },
        totaleAfter: 4800,
        status: "confermato",
      },
      tickets: [
        {
          id: "ticket-demo-rp-e4-ok",
          servizi: [{ id: "e4-dolci", nome: "Angolo Dolci & Animazione", quantita: 2, prezzo_unitario: 300, azione: "aggiunta" }],
          noteSposi: "Vorremmo aggiungere animazione per i bimbi e tavolo dolci.",
          status: "approvato",
          noteDirezione: "Confermato con Allegato B.",
          createdDaysOffset: -5,
        },
      ],
      appointmentDaysOffset: -40,
    },
    {
      key: "rp-e5",
      track: "eventi",
      phase: 5,
      isLive: false,
      clientId: "client-demo-rp-e5",
      quoteId: "quote-demo-rp-e5",
      appointmentId: "appt-demo-rp-e5",
      nome: "Famiglia Ferretti",
      cognome: "— Battesimo Sara [DEMO]",
      email: "famiglia.ferretti.demo@laterradegliaranci.it",
      telefono: "3332000005",
      codiceCliente: "DEMO-E5",
      codiceEvento: "DM-E5",
      sottoTipoEvento: "Battesimo",
      citta: "Napoli",
      professione: "Famiglia",
      noteCliente: "Fase 5 Battesimo: Entro -10gg (Estratto Conto Definitivo Congelato) + Saldo chiuso.",
      eventDaysOffset: 4,
      guests: 50,
      turno: "pranzo",
      basePrezzo: 4500,
      baseItems: [
        { id: "e5-loc", descrizione: "Location Sala Bianca & Giardino", quantita: 1, prezzo_unitario: 1800, totale: 1800, splitKey: "ss100" },
        { id: "e5-menu", descrizione: "Pranzo Battesimo Famiglia (50 ospiti)", quantita: 1, prezzo_unitario: 2700, totale: 2700, splitKey: "40_60" },
      ],
      statusQuote: "firmato",
      caparra: 1000,
      secondoAcconto: 0,
      paidCaparra: true,
      paidSaldo: true,
      appointmentDaysOffset: -60,
    },

    // --- PERCORSO C: PREVENTIVI AUTONOMI (STAND-ALONE, SLEGATI DAGLI EVENTI) ---
    {
      key: "rp-p1",
      track: "preventivi",
      phase: 1,
      isLive: false,
      clientId: "client-demo-rp-p1",
      quoteId: "quote-demo-rp-p1",
      nome: "Davide",
      cognome: "Greco [DEMO]",
      partner: "Elena",
      email: "davide.greco.demo@laterradegliaranci.it",
      telefono: "3333000001",
      codiceCliente: "DEMO-P1",
      codiceEvento: "DM-P1",
      quoteEventType: "wedding",
      quoteSource: "tablet_segreteria",
      sottoTipoEvento: "Matrimonio",
      citta: "Napoli",
      professione: "Consulente",
      noteCliente: "Percorso C1: Bozza Visita ricevuta dal tablet segreteria (zero prezzi visibili allo staff).",
      eventDaysOffset: 260,
      guests: 105,
      turno: "pranzo",
      basePrezzo: 0,
      baseItems: [],
      statusQuote: "bozza_visita",
      caparra: 0,
      secondoAcconto: 0,
      stileMood: "Botanico Chic",
      spaziSelezionati: ["Giardino degli Aranci", "Sala Bianca"],
      serviziInteresse: ["Confettata Pregiata", "Illuminazione Vintage", "Musica Live"],
      noteVisitaSegreteria: "Coppia interessata a ricevimento pomeridiano, richiesta proposta personalizzata senza impegno.",
    },
    {
      key: "rp-p2",
      track: "preventivi",
      phase: 2,
      isLive: false,
      clientId: "client-demo-rp-p2",
      quoteId: "quote-demo-rp-p2",
      nome: "Alessandro",
      cognome: "Vitale [DEMO]",
      partner: "Chiara",
      email: "alessandro.vitale.demo@laterradegliaranci.it",
      telefono: "3333000002",
      codiceCliente: "DEMO-P2",
      codiceEvento: "DM-P2",
      quoteEventType: "wedding",
      quoteSource: "preventivatore_2026",
      sottoTipoEvento: "Matrimonio",
      citta: "Salerno",
      professione: "Architetto",
      noteCliente: "Percorso C2: Preventivo Listino 2026 Wedding inviato — pronto da aprire e accettare live.",
      eventDaysOffset: 220,
      guests: 110,
      turno: "pranzo",
      scontoFisso: 500,
      basePrezzo: 16080,
      baseItems: [
        { id: "p2-menu", descrizione: "Ricevimento Matrimonio · Menu Armonia Mediterranea (Intera Location, 110 adulti)", quantita: 1, prezzo_unitario: 15400, totale: 15400, pricing_mode: "persona", tariffa_persona: 140, persone_calcolo: 110, splitKey: "40_60" },
        { id: "p2-kids", descrizione: "Menu Bambini 3–12 anni (8 bambini × € 60)", quantita: 1, prezzo_unitario: 480, totale: 480, pricing_mode: "persona", tariffa_persona: 60, persone_calcolo: 8, splitKey: "40_60" },
        { id: "p2-conf", descrizione: "Confettata Pregiata & Angolo Dolci", quantita: 1, prezzo_unitario: 700, totale: 700, splitKey: "ss100fixed" },
      ],
      statusQuote: "inviato",
      caparra: 1500,
      secondoAcconto: 3000,
      metaPreventivo: {
        menu_key: "armonia",
        menu_label: "Menu Armonia Mediterranea",
        numero_bambini: 8,
        is_saturday: false,
        sconto_fisso: 500,
        predisposto_da: "Ing. Roberto Sola — Direzione",
        validita_giorni: 30,
        opzione_giorni: 7,
        note_proposta: "Proposta riservata con validità 30 giorni e opzione gratuita di 7 giorni per confermare la data.",
      },
    },
    {
      key: "rp-p3",
      track: "preventivi",
      phase: 3,
      isLive: false,
      clientId: "client-demo-rp-p3",
      quoteId: "quote-demo-rp-p3",
      nome: "Dott. Fabio",
      cognome: "Bellini [DEMO]",
      tipoCliente: "azienda",
      ragioneSociale: "Studio Medico Bellini S.r.l.",
      partitaIva: "08912340631",
      email: "amministrazione.bellini.demo@laterradegliaranci.it",
      telefono: "3333000003",
      codiceCliente: "DEMO-P3",
      codiceEvento: "DM-P3",
      quoteEventType: "eventi",
      quoteSource: "preventivatore_2026",
      sottoTipoEvento: "Cena Aziendale",
      citta: "Napoli",
      professione: "Direttore Sanitario",
      noteCliente: "Percorso C3: Preventivo evento aziendale accettato — pronto per conversione in contratto con sig.",
      eventDaysOffset: 135,
      guests: 80,
      turno: "cena",
      spaziRiservati: ["Sala Bianca e relativi giardini"],
      basePrezzo: 8400,
      baseItems: [
        { id: "p3-sala", descrizione: "Cena Aziendale · Sala Bianca e relativi giardini (Formula a corpo fino a 80 ospiti)", quantita: 1, prezzo_unitario: 7000, totale: 7000, pricing_mode: "corpo", splitKey: "40_60" },
        { id: "p3-av", descrizione: "Welcome Cocktail in Agrumeto & Service Audio/Video", quantita: 1, prezzo_unitario: 1400, totale: 1400, splitKey: "ss100" },
      ],
      statusQuote: "accettato",
      caparra: 1000,
      secondoAcconto: 0,
      metaPreventivo: {
        predisposto_da: "Ing. Roberto Sola — Direzione",
        validita_giorni: 30,
        opzione_giorni: 7,
        note_proposta: "Proposta già accettata dall'azienda, pronta per generazione contratto digitale con link firmato sig.",
      },
    },
  ];

  return mergeSeedBundles(specs.map((s) => materializeScenario(s, referenceDateIso)));
}

/**
 * Genera lo stato deterministico per l'utente interattivo Live (Fase 1 -> Fase 5) su uno dei due percorsi.
 */
export function buildLiveRolePlayBundle(
  track: DemoLiveTrack,
  phase: DemoPhaseNumber,
  referenceDateIso: string = new Date().toISOString().slice(0, 10)
): DemoSeedBundle {
  const isWed = track === "wedding";
  const key = isWed ? "rp-live-w" : "rp-live-e";
  const clientId = `client-demo-${key}`;
  const quoteId = phase >= 2 ? `quote-demo-${key}` : undefined;
  const appointmentId = `appt-demo-${key}`;

  const basePrezzo = isWed ? 16500 : 4200;
  const baseItems = isWed ? WEDDING_BASE_ITEMS : EVENTI_BASE_ITEMS;

  // Nella Fase 5 sposta l'evento a +5 giorni così scatta automaticamente il blocco -10gg reale
  const eventDaysOffset =
    phase === 5 ? 5 : phase === 4 ? (isWed ? 45 : 25) : phase === 3 ? (isWed ? 200 : 90) : 230;

  const allegatoB =
    phase >= 4
      ? {
          id: `change-demo-${key}`,
          addedItem: isWed
            ? { id: "live-w-add", descrizione: "Confettata & Angolo Rhum/Sigari", quantita: 2, prezzo_unitario: 600, totale: 1200, splitKey: "ss100fixed" }
            : { id: "live-e-add", descrizione: "Sweet Table & Palloncini Battesimo", quantita: 2, prezzo_unitario: 300, totale: 600, splitKey: "40_60" },
          totaleAfter: isWed ? 17700 : 4800,
          status: "confermato" as const,
        }
      : undefined;

  const tickets: ScenarioSpec["tickets"] = isWed
    ? [
        {
          id: `ticket-demo-${key}-open-1`,
          servizi: [
            { id: "live-w-spritz", nome: "Angolo Spritz & Mixology al Tramonto", quantita: 1, prezzo_unitario: 950, azione: "aggiunta" },
          ],
          noteSposi: "Vorremmo valutare l'aggiunta dell'Angolo Spritz prima della cena: riuscite a verificare con il fornitore? Non è ancora in conto fino ad approvazione in Allegato B.",
          status: "nuovo",
          createdDaysOffset: -2,
        },
        {
          id: `ticket-demo-${key}-open-2`,
          servizi: [
            { id: "live-w-fuochi", nome: "Fuochi freddi (Taglio torta)", quantita: 1, prezzo_unitario: 500, azione: "aggiunta" },
          ],
          noteSposi: "Ci piacerebbe valutare i fuochi freddi al taglio torta in terrazza. In attesa di conferma disponibilità fornitore.",
          status: "in_valutazione",
          noteDirezione: "In verifica tecnica con fornitore pirotecnico prima dell'inserimento in Allegato B.",
          createdDaysOffset: -1,
        },
        ...(phase >= 4
          ? [
              {
                id: `ticket-demo-${key}-1`,
                servizi: [
                  { id: "live-w-add", nome: "Confettata & Angolo Rhum/Sigari", quantita: 2, prezzo_unitario: 600, azione: "aggiunta" as const },
                ],
                noteSposi: "Richiesta inviata dall'Area Clienti per integrazione servizi.",
                status: "approvato" as const,
                noteDirezione: "Verificato con fornitori e approvato tramite Allegato B.",
                createdDaysOffset: -6,
              },
            ]
          : []),
      ]
    : phase >= 4
      ? [
          {
            id: `ticket-demo-${key}-1`,
            servizi: [
              { id: "live-e-add", nome: "Sweet Table & Palloncini Battesimo", quantita: 2, prezzo_unitario: 300, azione: "aggiunta" },
            ],
            noteSposi: "Richiesta inviata dall'Area Clienti per integrazione servizi.",
            status: "approvato",
            noteDirezione: "Verificato con fornitori e approvato tramite Allegato B.",
            createdDaysOffset: -6,
          },
        ]
      : undefined;

  const spec: ScenarioSpec = {
    key,
    track,
    phase,
    isLive: true,
    clientId,
    quoteId,
    appointmentId,
    nome: isWed ? "Simone" : "Famiglia Conti",
    cognome: isWed ? "Russo [DEMO LIVE]" : "— Battesimo Emma [DEMO LIVE]",
    partner: isWed ? "Martina" : undefined,
    email: isWed ? "simone.russo.live@laterradegliaranci.it" : "famiglia.conti.live@laterradegliaranci.it",
    telefono: isWed ? "3339000001" : "3339000002",
    codiceCliente: isWed ? "LIVE-WED" : "LIVE-EVT",
    codiceEvento: isWed ? "LIVE-W" : "LIVE-E",
    sottoTipoEvento: isWed ? "Matrimonio" : "Battesimo",
    citta: "Napoli",
    professione: "Demo Interattiva Live",
    noteCliente: `Cliente interattivo in diretta — attualmente in Fase ${phase}/5.`,
    eventDaysOffset,
    guests: isWed ? 120 : 55,
    turno: "pranzo",
    basePrezzo,
    baseItems,
    statusQuote: phase === 2 ? "convertito" : "firmato",
    unpaidQuestionMark: phase === 2,
    caparra: isWed ? 1500 : 1000,
    secondoAcconto: isWed ? 3000 : 0,
    paidCaparra: phase >= 3,
    paidSecondoAcconto: isWed && phase >= 4,
    paidSaldo: phase === 5,
    extraQuoteTotal: phase >= 4 ? 750 : undefined,
    allegatoB,
    tickets,
    diaryProgress: isWed ? (phase === 3 ? 40 : phase === 4 ? 85 : phase === 5 ? 100 : 15) : undefined,
    appointmentDaysOffset: phase === 1 ? 2 : -10,
    appointmentTime: isWed ? "11:30" : "16:30",
  };

  return materializeScenario(spec, referenceDateIso);
}

/**
 * Legge dallo store corrente la fotografia strutturata dei 10 scenari statici + i 2 scenari Live
 * per renderizzare la console /admin/demo-percorso senza perdere mai l'allineamento coi dati reali.
 */
export function describeRolePlayScenarios(
  store: Record<string, any>,
  referenceDateIso: string = new Date().toISOString().slice(0, 10)
): DemoScenarioSummary[] {
  const clients = (store.clients || []).filter((c: any) => isDemoEntity(c));
  const quotes = (store.quotes || []).filter((q: any) => isDemoEntity(q));
  const appointments = (store.appointments || []).filter((a: any) => isDemoEntity(a));
  const payments = (store.payments || []).filter((p: any) => isDemoEntity(p) && p.stato !== "annullato");
  const extraQuotes = (store.extra_quotes || []).filter((e: any) => isDemoEntity(e));

  const descriptions: Array<{
    key: string;
    track: DemoTrack;
    phase: DemoPhaseNumber;
    isLive: boolean;
    subtitle: string;
    badge: string;
    clientId: string;
    quoteId: string;
    appointmentId: string;
  }> = [
    { key: "rp-live-w", track: "wedding", phase: 1, isLive: true, subtitle: "Cliente Live Matrimonio avanzabile Fase 1 -> 5", badge: "LIVE WEDDING", clientId: "client-demo-rp-live-w", quoteId: "quote-demo-rp-live-w", appointmentId: "appt-demo-rp-live-w" },
    { key: "rp-live-e", track: "eventi", phase: 1, isLive: true, subtitle: "Cliente Live Battesimo avanzabile Fase 1 -> 5", badge: "LIVE BATTESIMO", clientId: "client-demo-rp-live-e", quoteId: "quote-demo-rp-live-e", appointmentId: "appt-demo-rp-live-e" },
    { key: "rp-w1", track: "wedding", phase: 1, isLive: false, subtitle: "Prenotazione visita in villa, tour iPad senza prezzi, zero impegno date", badge: "Fase 1 · Appuntamento", clientId: "client-demo-rp-w1", quoteId: "quote-demo-rp-w1", appointmentId: "appt-demo-rp-w1" },
    { key: "rp-w2", track: "wedding", phase: 2, isLive: false, subtitle: "Data fissata '?' (conferma senza acconto) + Contratto Wedding in attesa firma", badge: "Fase 2 · Data '?' & Firma", clientId: "client-demo-rp-w2", quoteId: "quote-demo-rp-w2", appointmentId: "appt-demo-rp-w2" },
    { key: "rp-w3", track: "wedding", phase: 3, isLive: false, subtitle: "Firma perfezionata, 1° acconto €1.500 incassato -> '?' sparisce in automatico", badge: "Fase 3 · 1° Acconto & '?' Out", clientId: "client-demo-rp-w3", quoteId: "quote-demo-rp-w3", appointmentId: "appt-demo-rp-w3" },
    { key: "rp-w4", track: "wedding", phase: 4, isLive: false, subtitle: "Evento attivo -6 mesi (Planner Ilaria), 2° acconto €3.000, Ticket + Allegato B", badge: "Fase 4 · Planner & Allegato B", clientId: "client-demo-rp-w4", quoteId: "quote-demo-rp-w4", appointmentId: "appt-demo-rp-w4" },
    { key: "rp-w5", track: "wedding", phase: 5, isLive: false, subtitle: "Blocco automatico -10gg (Estratto Conto Definitivo), saldo completato, 4 numeri", badge: "Fase 5 · Freeze -10gg & Saldo", clientId: "client-demo-rp-w5", quoteId: "quote-demo-rp-w5", appointmentId: "appt-demo-rp-w5" },
    { key: "rp-e1", track: "eventi", phase: 1, isLive: false, subtitle: "Prenotazione visita Sala Bianca / Giardino per battesimo di famiglia", badge: "Fase 1 · Appuntamento", clientId: "client-demo-rp-e1", quoteId: "quote-demo-rp-e1", appointmentId: "appt-demo-rp-e1" },
    { key: "rp-e2", track: "eventi", phase: 2, isLive: false, subtitle: "Data battesimo '?' senza acconto, contratto eventi privati senza campi wedding", badge: "Fase 2 · Data '?'", clientId: "client-demo-rp-e2", quoteId: "quote-demo-rp-e2", appointmentId: "appt-demo-rp-e2" },
    { key: "rp-e3", track: "eventi", phase: 3, isLive: false, subtitle: "Contratto firmato + acconto unico €1.000 -> '?' rimosso, solo 2 rate", badge: "Fase 3 · Acconto Unico €1.000", clientId: "client-demo-rp-e3", quoteId: "quote-demo-rp-e3", appointmentId: "appt-demo-rp-e3" },
    { key: "rp-e4", track: "eventi", phase: 4, isLive: false, subtitle: "Allestimenti festa + richiesta extra approvata via Allegato B (+€600)", badge: "Fase 4 · Ticket & Allegato B", clientId: "client-demo-rp-e4", quoteId: "quote-demo-rp-e4", appointmentId: "appt-demo-rp-e4" },
    { key: "rp-e5", track: "eventi", phase: 5, isLive: false, subtitle: "Freeze -10gg automatico + Estratto Conto Finale + saldo €0 residuo", badge: "Fase 5 · Freeze -10gg & Saldo", clientId: "client-demo-rp-e5", quoteId: "quote-demo-rp-e5", appointmentId: "appt-demo-rp-e5" },
    { key: "rp-p1", track: "preventivi", phase: 1, isLive: false, subtitle: "Scheda raccolta dal tablet segreteria (senza prezzi) pronta da calibrare col Listino 2026", badge: "C1 · Bozza Tablet", clientId: "client-demo-rp-p1", quoteId: "quote-demo-rp-p1", appointmentId: "appt-demo-rp-p1" },
    { key: "rp-p2", track: "preventivi", phase: 2, isLive: false, subtitle: "Proposta pubblica Matrimonio (Listino 2026, sconto €500) da aprire e accettare live", badge: "C2 · Preventivo Inviato", clientId: "client-demo-rp-p2", quoteId: "quote-demo-rp-p2", appointmentId: "appt-demo-rp-p2" },
    { key: "rp-p3", track: "preventivi", phase: 3, isLive: false, subtitle: "Proposta Cena Aziendale già accettata dal cliente, pronta da convertire in contratto con sig", badge: "C3 · Accettato — Pronto Contratto", clientId: "client-demo-rp-p3", quoteId: "quote-demo-rp-p3", appointmentId: "appt-demo-rp-p3" },
  ];

  const summaries: DemoScenarioSummary[] = [];

  for (const d of descriptions) {
    const client = clients.find((c: any) => String(c?.id) === d.clientId);
    if (!client) continue;

    const quote = quotes.find(
      (q: any) => String(q?.id) === d.quoteId || String(q?.client_id) === d.clientId
    );
    const appt = appointments.find(
      (a: any) => String(a?.id) === d.appointmentId || String(a?.client_id) === d.clientId
    );

    const effectivePhase = (Number(client.demo_phase) || d.phase) as DemoPhaseNumber;
    const quoteId = quote ? String(quote.id) : null;
    const quotePayments = quoteId
      ? payments.filter((p: any) => String(p.quote_id) === quoteId)
      : [];
    const officialPaidCents = quotePayments
      .filter((p: any) => String(p.natura || "ufficiale").toLowerCase() !== "extra")
      .reduce((acc: number, p: any) => acc + (Number(p.importo_cents) || 0), 0);

    const extraRec = quoteId
      ? extraQuotes.find((e: any) => String(e.quote_id) === quoteId)
      : null;

    const concordatoEuro = quote ? Number(quote.totale_calcolato ?? quote.prezzo ?? 0) : 0;
    const incassatoOfficialEuro = Math.round(officialPaidCents / 100);
    const residuoEuro = Math.max(0, concordatoEuro - incassatoOfficialEuro);

    const isSigned = quote?.status === "firmato";
    const quoteStatus = quote?.status ? String(quote.status) : null;
    const quoteStageLabels: Record<string, string> = {
      bozza_visita: "Bozza Visita Tablet",
      inviato: "Preventivo Inviato",
      accettato: "Accettato dal Cliente",
      convertito: "Convertito in Contratto",
      firmato: "Contratto Firmato",
    };
    const stageInfo =
      d.track === "preventivi"
        ? { label: (quoteStatus && quoteStageLabels[quoteStatus]) || "Preventivo Autonomo" }
        : quote
          ? deriveEventStage(quote, { today: referenceDateIso, isSigned })
          : { label: "Appuntamento Visita" };

    const hasQuestionMark =
      d.track !== "preventivi" &&
      Boolean(quote && isQuestionMarkUnpaidEvent(quote)) &&
      officialPaidCents === 0;
    const freezeStatus = getEventFreezeStatus(quote?.data_evento, referenceDateIso);

    const clientTargetId = quoteId || d.clientId;
    const modeParam = d.track === "wedding" ? "wedding" : "privato";
    const title = [client.nome, client.partner ? `& ${client.partner}` : "", client.cognome]
      .filter(Boolean)
      .join(" ")
      .trim();
    const eventSubType = String(quote?.sotto_tipo_evento || "");

    const calibraPreventivo =
      d.track === "preventivi" && quoteStatus === "bozza_visita"
        ? `/admin/preventivi/nuovo?from_lead=${encodeURIComponent(quoteId || "")}&ospiti=${encodeURIComponent(String(quote?.numero_ospiti || 100))}&nome=${encodeURIComponent(client.nome || "")}&cognome=${encodeURIComponent(client.cognome || "")}&telefono=${encodeURIComponent(client.telefono || "")}&email=${encodeURIComponent(client.email || "")}&data=${encodeURIComponent(quote?.data_evento ? String(quote.data_evento).slice(0, 10) : "")}`
        : null;
    const propostaPubblica =
      d.track === "preventivi" && quoteId && quoteStatus !== "bozza_visita"
        ? `/preventivi/${encodeURIComponent(quoteId)}`
        : null;
    const convertiContratto =
      d.track === "preventivi" && quoteId && quoteStatus !== "bozza_visita"
        ? `/admin/contratti/converti?quote_id=${encodeURIComponent(quoteId)}`
        : null;

    const eventDateIso = quote?.data_evento ? String(quote.data_evento).slice(0, 10) : null;
    const apptId = appt ? String(appt.id) : null;
    const apptDateIso = appt?.dataAppuntamento ? String(appt.dataAppuntamento).slice(0, 10) : null;
    const calFocusDate = eventDateIso || apptDateIso;
    const segreteriaLink = apptId
      ? `/segreteria?tab=agenda&appointmentId=${encodeURIComponent(apptId)}&clientId=${encodeURIComponent(d.clientId)}`
      : `/segreteria?tab=agenda&clientId=${encodeURIComponent(d.clientId)}`;
    const plannerLink = quoteId
      ? `/planner?quoteId=${encodeURIComponent(quoteId)}&clientId=${encodeURIComponent(d.clientId)}`
      : `/planner?clientId=${encodeURIComponent(d.clientId)}`;
    const calendarioLink =
      calFocusDate && /^\d{4}-\d{2}-\d{2}$/.test(calFocusDate)
        ? `/admin/calendario?month=${calFocusDate.slice(0, 7)}&date=${calFocusDate}&view=giorno`
        : `/admin/calendario`;
    const cassaLink = quoteId
      ? `/admin/cassa?tab=societa&quoteId=${encodeURIComponent(quoteId)}`
      : `/admin/cassa`;

    summaries.push({
      key: d.key,
      track: d.track,
      phase: effectivePhase,
      isLive: d.isLive,
      title,
      subtitle: d.subtitle,
      badge: d.isLive ? `LIVE · Fase ${effectivePhase}/5` : d.badge,
      clientId: d.clientId,
      quoteId,
      appointmentId: apptId,
      eventDateIso,
      stageLabel: stageInfo.label,
      quoteStatus,
      eventSubType,
      hasQuestionMark,
      freezeStatusLabel: freezeStatus.statusLabel,
      concordatoEuro,
      incassatoOfficialEuro,
      residuoEuro,
      extraEuro: Number(extraRec?.totale || 0),
      links: {
        cliente: `/cliente?mode=${modeParam}&id=${encodeURIComponent(clientTargetId)}&phase=${effectivePhase}`,
        clienteStorico: `/cliente?mode=storico&id=${encodeURIComponent(clientTargetId)}`,
        estrattoConto: quoteId ? `/api/estratto-conto?quoteId=${encodeURIComponent(quoteId)}` : null,
        regiaEvento: quoteId ? `/admin/eventi/${encodeURIComponent(quoteId)}` : null,
        schedaCliente: `/admin/clienti/${encodeURIComponent(d.clientId)}`,
        cassa: cassaLink,
        calendario: calendarioLink,
        segreteria: segreteriaLink,
        planner: plannerLink,
        propostaPubblica,
        calibraPreventivo,
        convertiContratto,
        registroPreventivi: `/admin/preventivi`,
        nuovoPreventivo: `/admin/preventivi/nuovo`,
      },
    });
  }

  return summaries;
}

/**
 * Fallback deterministico anti-404 per i soli ID Role Play ufficiali (live + statici A·B·C):
 * se uno switch rapido di fase (es. F1 -> F2) o un lag di replica R2 rende momentaneamente
 * irreperibile la riga `quote-demo-rp-*` o `client-demo-rp-*`, ricostruisce lo scenario esatto
 * in memoria con isolamento `is_demo: true`. Ritorna `null` per qualsiasi ID demo sconosciuto.
 */
export function resolveDeterministicDemoPortalQuote(
  searchId: string,
  requestedPhase?: number | null,
  referenceDateIso: string = new Date().toISOString().slice(0, 10)
): any | null {
  const sLower = String(searchId || "").trim().toLowerCase();
  if (!sLower) return null;

  const pickFromBundle = (bundle: DemoSeedBundle, matchLower: string): any | null => {
    const quote =
      bundle.quotes.find(
        (q) =>
          q &&
          (String(q.id || "").toLowerCase() === matchLower ||
            String(q.client_id || "").toLowerCase() === matchLower)
      ) || null;
    if (quote) {
      const clientRec =
        bundle.clients.find((c) => c && String(c.id || "") === String(quote.client_id || "")) ||
        bundle.clients[0] ||
        null;
      return {
        ...quote,
        demo_phase: clientRec?.demo_phase ?? (quote as any).demo_phase,
        demo_track: clientRec?.demo_track ?? (quote as any).demo_track,
        clients: clientRec,
      };
    }
    const client =
      bundle.clients.find(
        (c) =>
          c &&
          (String(c.id || "").toLowerCase() === matchLower ||
            String(c.id || "").toLowerCase().replace(/^client-/, "quote-") === matchLower)
      ) || null;
    if (client) {
      const appt =
        bundle.appointments.find((a) => a && String(a.client_id || "") === String(client.id || "")) ||
        null;
      return {
        id: client.id,
        client_id: client.id,
        tipo_evento: client.demo_track === "eventi" ? "eventi" : "wedding",
        sotto_tipo_evento:
          client.demo_track === "eventi"
            ? "Battesimo / Evento Privato (Demo)"
            : "Matrimonio (Demo)",
        data_evento: appt?.dataEventoPresunta || "",
        status: "lead_visita",
        is_demo: true,
        demo_track: client.demo_track,
        demo_phase: client.demo_phase,
        items: [],
        totale_calcolato: 0,
        clients: client,
      };
    }
    return null;
  };

  const isLiveW = sLower === "quote-demo-rp-live-w" || sLower === "client-demo-rp-live-w";
  const isLiveE = sLower === "quote-demo-rp-live-e" || sLower === "client-demo-rp-live-e";
  if (isLiveW || isLiveE) {
    const track: DemoLiveTrack = isLiveW ? "wedding" : "eventi";
    const rawPhase = Number(requestedPhase);
    const safePhase: DemoPhaseNumber =
      rawPhase >= 1 && rawPhase <= 5
        ? (Math.round(rawPhase) as DemoPhaseNumber)
        : sLower.startsWith("quote-")
          ? 2
          : 1;
    return pickFromBundle(buildLiveRolePlayBundle(track, safePhase, referenceDateIso), sLower);
  }

  if (sLower.startsWith("quote-demo-rp-") || sLower.startsWith("client-demo-rp-")) {
    return pickFromBundle(buildStaticRolePlayBundle(referenceDateIso), sLower);
  }

  return null;
}
