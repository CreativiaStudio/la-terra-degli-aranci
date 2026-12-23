"use server";

/**
 * notificationsAction.ts — Centro Notifiche Direzionale de La Terra degli Aranci.
 *
 * Aggrega, dalle diverse collezioni dello store locale, tutte le azioni che
 * richiedono l'attenzione di Roberto Sola (direzione):
 *  - Ticket Richiesta Servizi aperti dagli sposi (`service_tickets`);
 *  - Contratti ufficiali firmati (`signed_contracts` / `quotes.status === 'firmato'`);
 *  - Variazioni servizi / Allegato B (`quote_changes`);
 *  - Nuovi appuntamenti in attesa di conferma (`appointments`).
 *
 * La funzione è di sola lettura: non muta mai lo store.
 */

import { after } from "next/server";
import { getQuickCalendarOptionsLocal, getStore, type LocalStore } from "@/lib/localDb";
import { hydrateStoreFromCloud } from "@/lib/cloudStoreSync";
import { getOpenDayCloudState } from "@/lib/openDayCloudSync";
import { computeDiaryProgress } from "@/app/cliente/components/weddingDiaryFields";
import { createDiaryShareToken } from "@/lib/magicLinkAuth";
import { formatEuro } from "@/lib/contractPayments";
import { getServiceSupabase } from "@/lib/supabase";
import { fetchPaymentsForQuoteIdsFromSupabase, isSupabasePrimaryEnabled } from "@/lib/supabaseDb";
import type { Payment } from "@/lib/eventLedger";
import { addSafeContractKey, isQuoteIdMatch } from "@/lib/demoRolePlay";
import {
  buildOptionExpiryNotifications,
  type OptionAlertGCalInput,
} from "@/lib/optionExpiryAlerts";
import {
  buildPaymentExpiryNotifications,
  type PaymentAlertQuoteLike,
} from "@/lib/paymentExpiryAlerts";
import { archiveNotificationsToR2 } from "@/lib/r2Archive";
import { getBlackboxEntries, getBlackboxEntriesUnified } from "@/lib/blackbox";

/* ------------------------------------------------------------------ */
/* Tipi pubblici                                                       */
/* ------------------------------------------------------------------ */

export interface AdminNotification {
  id: string;
  tipo: "ticket_servizi" | "contratto_firmato" | "preventivo_accettato" | "allegato_b" | "appuntamento" | "diary" | "openday" | "scadenza_rata" | "scadenza_opzione" | "sistema_allerta";
  titolo: string;
  messaggio: string;
  data: string;
  link: string;
  badgeLabel: string;
  badgeColor: string;
  badgeBg: string;
  priorita: "alta" | "media" | "bassa";
  letta?: boolean;
  whatsappUrl?: string;
}

const OPTION_ALERTS_CACHE_TTL_MS = 5 * 60_000;
const PAYMENT_ALERTS_CACHE_TTL_MS = 5 * 60_000;
let optionAlertsCache: {
  ts: number;
  gcalOptions: OptionAlertGCalInput[];
  confirmedQuotes: Array<{ client_id?: string | null; data_evento?: string | null; status?: string | null; is_option_deadline?: boolean | null }>;
} | null = null;
let optionAlertsInFlight: Promise<{
  gcalOptions: OptionAlertGCalInput[];
  confirmedQuotes: Array<{ client_id?: string | null; data_evento?: string | null; status?: string | null; is_option_deadline?: boolean | null }>;
}> | null = null;

interface LivePaymentAlertInputs {
  quotes: PaymentAlertQuoteLike[];
  payments: Payment[];
  quoteChanges: any[];
  clientsById: Map<string, any>;
}

let paymentAlertsCache: { ts: number; data: LivePaymentAlertInputs } | null = null;
let paymentAlertsInFlight: Promise<LivePaymentAlertInputs> | null = null;

function emptyPaymentInputs(): LivePaymentAlertInputs {
  return { quotes: [], payments: [], quoteChanges: [], clientsById: new Map() };
}

async function getCachedLiveOptionAlertInputs(todayIso: string) {
  if (!isSupabasePrimaryEnabled()) {
    return { gcalOptions: [] as OptionAlertGCalInput[], confirmedQuotes: [] };
  }
  const now = Date.now();
  if (optionAlertsCache && now - optionAlertsCache.ts < OPTION_ALERTS_CACHE_TTL_MS) {
    return {
      gcalOptions: optionAlertsCache.gcalOptions,
      confirmedQuotes: optionAlertsCache.confirmedQuotes,
    };
  }
  if (optionAlertsInFlight) return optionAlertsInFlight;

  optionAlertsInFlight = (async () => {
    try {
      const sb = getServiceSupabase();
      const minus61Iso = new Date(Date.now() - 61 * 86_400_000).toISOString().slice(0, 10);
      const [gcalRes, confRes] = await Promise.all([
        sb
          .from("gcal_events")
          .select(
            "id,gcal_id,client_id,summary,start_at,is_verbal_confirmation,is_option_deadline,client_nome,client_cognome,client_telefono,location,gcal_updated_at,imported_at"
          )
          .eq("is_option_deadline", true)
          .gte("start_at", minus61Iso),
        sb
          .from("quotes")
          .select("client_id,data_evento,status,is_option_deadline")
          .eq("status", "firmato")
          .gte("data_evento", todayIso),
      ]);
      const data = {
        gcalOptions: Array.isArray(gcalRes.data) ? (gcalRes.data as OptionAlertGCalInput[]) : [],
        confirmedQuotes: Array.isArray(confRes.data) ? confRes.data : [],
      };
      optionAlertsCache = { ts: Date.now(), ...data };
      return data;
    } catch {
      return (
        optionAlertsCache || {
          gcalOptions: [] as OptionAlertGCalInput[],
          confirmedQuotes: [],
        }
      );
    } finally {
      optionAlertsInFlight = null;
    }
  })();

  return optionAlertsInFlight;
}

/**
 * Carica da Supabase (cache 5 min, zero egress superflui) solo i preventivi/contratti
 * con valore economico > 0 (o non GCal), gli incassi e le variazioni confermate,
 * evitando di scaricare i 1.000+ record GCal storici a € 0.
 */
async function getCachedLivePaymentAlertInputs(): Promise<LivePaymentAlertInputs> {
  if (!isSupabasePrimaryEnabled()) return emptyPaymentInputs();
  const now = Date.now();
  if (paymentAlertsCache && now - paymentAlertsCache.ts < PAYMENT_ALERTS_CACHE_TTL_MS) {
    return paymentAlertsCache.data;
  }
  if (paymentAlertsInFlight) return paymentAlertsInFlight;

  paymentAlertsInFlight = (async () => {
    try {
      const sb = getServiceSupabase();
      const [pricedRes, changesRes] = await Promise.all([
        sb
          .from("quotes")
          .select(
            "id,client_id,status,tipo_evento,data_evento,prezzo,totale_calcolato,importo_caparra,importo_secondo_acconto,data_firma,items,created_at,source,contract_code"
          )
          .or("prezzo.gt.0,totale_calcolato.gt.0,importo_caparra.gt.0,importo_secondo_acconto.gt.0")
          .limit(500),
        sb
          .from("quote_changes")
          .select("id,quote_id,status,totale_before,totale_after,created_at,confirmed_at")
          .eq("status", "confermato")
          .limit(500),
      ]);

      const pricedQuotes = Array.isArray(pricedRes.data) ? (pricedRes.data as PaymentAlertQuoteLike[]) : [];
      const quoteChanges = Array.isArray(changesRes.data) ? changesRes.data : [];

      const pricedQuoteIds = Array.from(
        new Set(
          [
            ...pricedQuotes.map((q) => String(q.id || "").trim()),
            ...quoteChanges.map((ch: any) => String(ch?.quote_id || "").trim()),
          ].filter(Boolean)
        )
      );

      const clientIds = Array.from(
        new Set(
          pricedQuotes
            .map((q) => String(q.client_id || "").trim())
            .filter(Boolean)
        )
      );

      const [sbPayments, clientsById] = await Promise.all([
        fetchPaymentsForQuoteIdsFromSupabase(pricedQuoteIds).catch(() => null),
        (async () => {
          const map = new Map<string, any>();
          if (clientIds.length > 0) {
            for (let i = 0; i < clientIds.length; i += 200) {
              const chunk = clientIds.slice(i, i + 200);
              const { data: cRows } = await sb
                .from("clients")
                .select("id,nome,cognome,ragione_sociale,telefono")
                .in("id", chunk);
              for (const c of cRows || []) {
                if (c?.id) map.set(String(c.id), c);
              }
            }
          }
          return map;
        })(),
      ]);

      const payments = Array.isArray(sbPayments) ? sbPayments : [];

      const data: LivePaymentAlertInputs = {
        quotes: pricedQuotes,
        payments,
        quoteChanges,
        clientsById,
      };
      paymentAlertsCache = { ts: Date.now(), data };
      return data;
    } catch {
      return paymentAlertsCache ? paymentAlertsCache.data : emptyPaymentInputs();
    } finally {
      paymentAlertsInFlight = null;
    }
  })();

  return paymentAlertsInFlight;
}

/* ------------------------------------------------------------------ */
/* Configurazione                                                      */
/* ------------------------------------------------------------------ */

/** Finestra temporale (giorni) per mantenere visibili firme/scadenze chiuse in campanella (2 mesi). */
const RECENT_DAYS = 60;
/** Finestra temporale (giorni) per considerare "recente" un Diary o Open Day. */
const DIARY_RECENT_DAYS = 7;

/* ------------------------------------------------------------------ */
/* Helper puri                                                         */
/* ------------------------------------------------------------------ */

/** Converte una data (ISO o testo) in timestamp; 0 se non valida. */
function toTime(value: unknown): number {
  if (!value) return 0;
  const time = new Date(String(value)).getTime();
  return Number.isFinite(time) ? time : 0;
}

/** true se la data è compresa negli ultimi `days` giorni. */
function isRecent(value: unknown, days: number): boolean {
  const time = toTime(value);
  if (!time) return false;
  return Date.now() - time <= days * 24 * 60 * 60 * 1000;
}

/** Unisce nome e cognome ignorando i valori vuoti. */
function fullName(...parts: unknown[]): string {
  return parts
    .map((part) => String(part ?? "").trim())
    .filter(Boolean)
    .join(" ")
    .trim();
}

/** Stato di lavorazione di un ticket che merita una notifica. */
function isTicketPending(status: unknown): boolean {
  return status === "nuovo" || status === "in_valutazione";
}

/** Forma minima di un cliente/coppia presente nello store. */
interface StoreClient {
  id?: string;
  nome?: string;
  cognome?: string;
}

/** Forma minima di una quote rilevante per le notifiche. */
interface StoreQuote {
  id?: string;
  client_id?: string;
  clients?: StoreClient | null;
  [key: string]: unknown;
}

/** Elenco tipizzato dei clienti dello store. */
function getClients(store: LocalStore): StoreClient[] {
  return Array.isArray(store.clients) ? (store.clients as StoreClient[]) : [];
}

/** Elenco tipizzato delle quote dello store. */
function getQuotes(store: LocalStore): StoreQuote[] {
  return Array.isArray(store.quotes) ? (store.quotes as StoreQuote[]) : [];
}

/** Risolve il nome dello sposo/cliente a partire da una quote id o client id. */
function resolveQuoteName(store: LocalStore, quoteId: string, fallback = "Cliente TDA"): string {
  const search = String(quoteId || "").trim().toLowerCase();
  if (!search) return fallback;

  const quote = getQuotes(store).find((q) => isQuoteIdMatch(q?.id, search));

  const client =
    quote?.clients ||
    getClients(store).find((c) => c && quote?.client_id && c.id === quote.client_id) ||
    getClients(store).find((c) => c && c.id && (c.id === search || c.id.toLowerCase() === search)) ||
    {};

  return fullName(client.nome, client.cognome) || fallback;
}

/** Risolve in modo ricco e accurato il nome della coppia per la notifica del Wedding Diary. */
function resolveDiaryCoupleName(store: LocalStore, diary: any, openDayLeads: any[] = []): string {
  const ans = diary?.answers || {};
  
  // 1. Dalle risposte dirette del form
  const sposo = fullName(ans.sposo_nome, ans.sposo_cognome);
  const sposa = fullName(ans.sposa_nome, ans.sposa_cognome);
  if (sposo && sposa) return `${sposo} & ${sposa}`;
  if (sposo) return sposo;
  if (sposa) return sposa;
  if (ans.nomiSposi) return String(ans.nomiSposi).trim();
  if (ans.nome_coppia) return String(ans.nome_coppia).trim();

  // 2. Da Cloudflare R2 (Open Day leads)
  const cid = String(diary.client_id || diary.quote_id || "").trim();
  const cidLower = cid.toLowerCase();
  const odLead = openDayLeads.find(l => String(l.id || "").toLowerCase() === cidLower || String(l.email || "").toLowerCase() === cidLower);
  if (odLead && odLead.nome) return odLead.nome;

  // 3. Da store.clients (anagrafica clienti locale)
  const client = (store.clients || []).find((c: any) => String(c.id || "").toLowerCase() === cidLower);
  if (client) {
    const main = fullName(client.nome, client.cognome);
    const partner = fullName(client.sposera_nome, client.sposera_cognome);
    if (main && partner) return `${main} & ${partner}`;
    if (main) return main;
  }

  // 4. Da store.quotes
  const quoteName = resolveQuoteName(store, cid, "");
  if (quoteName) return quoteName;

  if (ans.nome) return fullName(ans.nome, ans.cognome);

  return "Coppia Sposi";
}

/** Risolve la destinazione corretta del link evitando categoricamente 404. */
function resolveDiaryLink(store: LocalStore, diary: any): string {
  const qid = String(diary.quote_id || "").trim();
  const cid = String(diary.client_id || "").trim();

  // Se esiste una quote reale corrispondente a qid o cid, usa la regia evento
  const quotes = getQuotes(store);
  const matchedQuote = quotes.find(q => {
    const id = String(q.id || "").toLowerCase();
    const clId = String(q.client_id || "").toLowerCase();
    return (qid && id === qid.toLowerCase()) || (cid && (id === cid.toLowerCase() || clId === cid.toLowerCase()));
  });

  if (matchedQuote) {
    return `/admin/eventi/${matchedQuote.id}?tab=diario`;
  }

  // Se è un lead Open Day o cliente registrato senza preventivo ancora emesso (con token HMAC 1-click Roberto)
  const targetId = cid || qid;
  if (targetId) {
    const share = createDiaryShareToken(targetId);
    return `/openday/diario?id=${targetId}${share ? `&share=${share}` : ""}`;
  }

  return "/admin/wedding-diary";
}

/* ------------------------------------------------------------------ */
/* Server Action                                                       */
/* ------------------------------------------------------------------ */

/**
 * Costruisce l'elenco completo delle notifiche direzionali, ordinate dalla
 * più recente alla più vecchia.
 */
export async function getAdminNotificationsAction(): Promise<AdminNotification[]> {
  const todayIso = new Date().toISOString().slice(0, 10);
  if (process.env.NODE_ENV !== "test") {
    await hydrateStoreFromCloud({ scopes: ["r2", "tickets"] }).catch(() => undefined);
  }
  const [store, cloudState, liveOptionInputs, livePaymentInputs] = await Promise.all([
    Promise.resolve(getStore()),
    getOpenDayCloudState().catch(() => ({ leads: [] })),
    getCachedLiveOptionAlertInputs(todayIso).catch(() => ({
      gcalOptions: [] as OptionAlertGCalInput[],
      confirmedQuotes: [],
    })),
    getCachedLivePaymentAlertInputs().catch(() => emptyPaymentInputs()),
  ]);
  const openDayLeads = Array.isArray(cloudState?.leads) ? cloudState.leads : [];
  const notifications: AdminNotification[] = [];

  /* 1) Ticket Richiesta Servizi ------------------------------------- */
  const tickets = Array.isArray(store.service_tickets) ? store.service_tickets : [];
  for (const ticket of tickets) {
    if (!ticket || !isTicketPending(ticket.status)) continue;

    const servizi = Array.isArray(ticket.servizi) ? ticket.servizi : [];
    const count = servizi.length;
    const clientName =
      String(ticket.client_name || "").trim() || resolveQuoteName(store, ticket.quote_id, "Sposi");
    const isNew = ticket.status === "nuovo";

    notifications.push({
      id: `ticket:${ticket.id}`,
      tipo: "ticket_servizi",
      titolo: isNew ? "Nuova richiesta servizi" : "Richiesta servizi in valutazione",
      messaggio: `${clientName} richiede ${count} ${
        count === 1 ? "nuovo servizio" : "nuovi servizi"
      }`,
      data: String(ticket.updated_at || ticket.created_at || ""),
      link: `/admin/eventi/${ticket.quote_id}?tab=ticket`,
      badgeLabel: isNew ? "Nuovo" : "In valutazione",
      badgeColor: isNew ? "#b91c1c" : "#92400e",
      badgeBg: isNew ? "#fee2e2" : "#fef3c7",
      priorita: "alta",
    });
  }

  /* 2a) Contratti firmati (signed_contracts) ------------------------ */
  const signedContracts = Array.isArray(store.signed_contracts) ? store.signed_contracts : [];
  const signedQuoteIds = new Set<string>();

  for (const signed of signedContracts) {
    if (!signed) continue;
    const quoteId = String(signed.quote_id || signed.preventivo || signed.quoteId || "").trim();
    if (!quoteId) continue;

    const key = quoteId.toLowerCase();
    addSafeContractKey(signedQuoteIds, quoteId);

    const signedAt = signed.firmato_il || signed.signed_at || signed.created_at;
    if (!isRecent(signedAt, RECENT_DAYS)) continue;

    const client = signed.datiCliente || {};
    const name = fullName(client.nome, client.cognome) || resolveQuoteName(store, quoteId);

    notifications.push({
      id: `contract:${key}`,
      tipo: "contratto_firmato",
      titolo: "Contratto firmato",
      messaggio: `${name} ha firmato il contratto ufficiale`,
      data: String(signedAt || ""),
      link: `/admin/eventi/${quoteId}`,
      badgeLabel: "Firmato",
      badgeColor: "#166534",
      badgeBg: "#dcfce7",
      priorita: "alta",
    });
  }

  /* 2b) Contratti firmati presenti solo su quotes ------------------- */
  const quotes = getQuotes(store);
  for (const quote of quotes) {
    if (!quote || quote.status !== "firmato") continue;

    const quoteId = String(quote.id || "").trim();
    if (!quoteId) continue;
    const key = quoteId.toLowerCase();

    const checkKeys = new Set<string>();
    addSafeContractKey(checkKeys, quoteId);
    const alreadyCovered = [...checkKeys].some((k) => signedQuoteIds.has(k));
    if (alreadyCovered) continue;

    const signedAt = quote.signed_at || quote.data_firma || quote.updated_at || quote.created_at;
    if (!isRecent(signedAt, RECENT_DAYS)) continue;

    const client =
      quote.clients ||
      getClients(store).find((c) => c && c.id === quote.client_id) ||
      {};
    const name = fullName(client.nome, client.cognome) || "Cliente TDA";

    notifications.push({
      id: `contract:${key}`,
      tipo: "contratto_firmato",
      titolo: "Contratto firmato",
      messaggio: `${name} ha firmato il contratto ufficiale`,
      data: String(signedAt || ""),
      link: `/admin/eventi/${quoteId}`,
      badgeLabel: "Firmato",
      badgeColor: "#166534",
      badgeBg: "#dcfce7",
      priorita: "alta",
    });
  }

  /* 2c) Preventivi accettati online in attesa di contratto ----------- */
  for (const quote of quotes) {
    if (!quote || String(quote.status || "").toLowerCase() !== "accettato") continue;

    const quoteId = String(quote.id || "").trim();
    if (!quoteId) continue;
    const key = quoteId.toLowerCase();

    const checkKeys = new Set<string>();
    addSafeContractKey(checkKeys, quoteId);
    const alreadySigned = [...checkKeys].some((k) => signedQuoteIds.has(k));
    if (alreadySigned) continue;

    const acceptedAt =
      (quote as any).accepted_at ||
      (quote as any).accettato_il ||
      quote.updated_at ||
      quote.created_at;
    if (!isRecent(acceptedAt, RECENT_DAYS)) continue;

    const client =
      quote.clients ||
      getClients(store).find((c) => c && c.id === quote.client_id) ||
      {};
    const name = fullName(client.nome, client.cognome) || resolveQuoteName(store, quoteId);

    notifications.push({
      id: `quote-accepted:${key}`,
      tipo: "preventivo_accettato",
      titolo: "Preventivo accettato online",
      messaggio: `${name} ha accettato la proposta — pronto per conversione in contratto`,
      data: String(acceptedAt || ""),
      link: `/admin/contratti/converti?quote_id=${encodeURIComponent(quoteId)}`,
      badgeLabel: "Accettato",
      badgeColor: "#0369a1",
      badgeBg: "#e0f2fe",
      priorita: "alta",
    });
  }

  /* 3) Variazioni servizi / Allegato B ------------------------------ */
  const quoteChanges = Array.isArray(store.quote_changes) ? store.quote_changes : [];
  for (const change of quoteChanges) {
    if (!change) continue;

    const status = String(change.status || "").toLowerCase();
    if (status !== "pending" && status !== "confermato") continue;
    const changeDate = (status === "pending" ? change.created_at : change.confirmed_at || change.created_at) || "";
    if (status === "confermato" && changeDate && !isRecent(changeDate, RECENT_DAYS)) continue;

    const quoteId = String(change.quote_id || "").trim();
    const name = resolveQuoteName(store, quoteId);
    const isPending = status === "pending";

    notifications.push({
      id: `allegato-b:${change.id || quoteId || String(change.created_at || "")}`,
      tipo: "allegato_b",
      titolo: isPending ? "Allegato B in attesa di firma" : "Allegato B confermato",
      messaggio: isPending
        ? `${name}: variazione servizi in attesa della firma`
        : `${name}: variazione servizi confermata`,
      data: String((isPending ? change.created_at : change.confirmed_at || change.created_at) || ""),
      link: `/admin/preventivi/${quoteId}/modifica-servizi`,
      badgeLabel: isPending ? "Da firmare" : "Confermato",
      badgeColor: isPending ? "#92400e" : "#166534",
      badgeBg: isPending ? "#fef3c7" : "#dcfce7",
      priorita: isPending ? "media" : "bassa",
    });
  }

  /* 4) Appuntamenti da confermare ----------------------------------- */
  const appointments = Array.isArray(store.appointments) ? store.appointments : [];
  for (const appointment of appointments) {
    if (!appointment || appointment.stato !== "da_confermare") continue;

    const name =
      fullName(appointment.nome, appointment.cognome) ||
      fullName(appointment.partnerNome, appointment.partnerCognome) ||
      "Nuovo contatto";
    const when = [appointment.dataAppuntamento, appointment.orarioAppuntamento]
      .map((part) => String(part || "").trim())
      .filter(Boolean)
      .join(" ");
    const rawApptDate = String(appointment.dataAppuntamento || "").trim().slice(0, 10);
    const apptDateParam = /^\d{4}-\d{2}-\d{2}$/.test(rawApptDate) ? `&date=${rawApptDate}` : "";

    notifications.push({
      id: `appointment:${appointment.id}`,
      tipo: "appuntamento",
      titolo: "Appuntamento da confermare",
      messaggio: `${name}${when ? ` — visita ${when}` : ""}`,
      data: String(appointment.created_at || appointment.dataOra || ""),
      link: `/admin/calendario?view=giorno${apptDateParam}`,
      badgeLabel: appointment.tipo === "wedding" ? "Wedding" : "Privato",
      badgeColor: "#1d4ed8",
      badgeBg: "#dbeafe",
      priorita: "media",
    });
  }

  /* 5) Wedding Diary aggiornati di recente -------------------------- */
  // Uniamo i diari locali con i lead aggiornati su Cloudflare R2
  const localDiaries = Array.isArray(store.wedding_diaries) ? store.wedding_diaries : [];
  const diaryMap = new Map<string, any>();

  for (const d of localDiaries) {
    if (!d) continue;
    const key = String(d.client_id || d.id || "").trim();
    if (key) diaryMap.set(key, d);
  }

  for (const lead of openDayLeads) {
    if (!lead || !lead.id) continue;
    const hasAnswers = lead.diaryAnswers && Object.keys(lead.diaryAnswers).length > 0;
    const hasProgress = Boolean(lead.diaryProgress && lead.diaryProgress > 0);
    if (hasAnswers || hasProgress) {
      if (!diaryMap.has(lead.id)) {
        diaryMap.set(lead.id, {
          id: lead.id,
          client_id: lead.id,
          answers: lead.diaryAnswers || {},
          completion_rate: lead.diaryProgress || 0,
          updated_at: lead.updated_at || lead.ultimo_accesso_openday || lead.created_at,
        });
      } else {
        const existing = diaryMap.get(lead.id);
        const r2Time = toTime(lead.updated_at || lead.ultimo_accesso_openday);
        const locTime = toTime(existing.updated_at);
        if (r2Time > locTime) {
          diaryMap.set(lead.id, {
            ...existing,
            answers: { ...existing.answers, ...(lead.diaryAnswers || {}) },
            completion_rate: lead.diaryProgress || existing.completion_rate,
            updated_at: lead.updated_at || existing.updated_at,
          });
        }
      }
    }
  }

  for (const diary of diaryMap.values()) {
    const updatedAt = diary.updated_at || diary.created_at;
    if (!isRecent(updatedAt, DIARY_RECENT_DAYS)) continue;

    const coupleName = resolveDiaryCoupleName(store, diary, openDayLeads);
    const link = resolveDiaryLink(store, diary);

    const clientId = diary.client_id || diary.clientId || diary.id;
    const progress =
      typeof diary.progress === "number"
        ? diary.progress
        : diary.answers && Object.keys(diary.answers).length > 0
        ? computeDiaryProgress(diary.answers)
        : typeof diary.completion_rate === "number"
        ? diary.completion_rate
        : typeof diary.diaryProgress === "number"
        ? diary.diaryProgress
        : computeDiaryProgress(diary.answers);

    notifications.push({
      id: `diary:${clientId}`,
      tipo: "diary",
      titolo: "Wedding Diary aggiornato",
      messaggio: `${coupleName}: Wedding Diary aggiornato (Progresso: ${progress}%)`,
      data: String(updatedAt || ""),
      link,
      badgeLabel: "Diary",
      badgeColor: "#6d28d9",
      badgeBg: "#ede9fe",
      priorita: "bassa",
    });
  }

  /* 6) Nuove registrazioni Open Day -------------------------------- */
  for (const lead of openDayLeads) {
    if (!lead || !lead.id) continue;
    const regTime = lead.created_at || lead.updated_at;
    if (!isRecent(regTime, DIARY_RECENT_DAYS)) continue;

    const couple = lead.nome || "Nuova coppia";
    const dataSognata = lead.dataSognata ? ` · Data sognata: ${lead.dataSognata}` : "";

    notifications.push({
      id: `openday:${lead.id}`,
      tipo: "openday",
      titolo: "Nuova Coppia Open Day",
      messaggio: `${couple} si è registrata all'Open Day${dataSognata}`,
      data: String(regTime),
      link: `/admin/openday`,
      badgeLabel: "Open Day",
      badgeColor: "#ea580c",
      badgeBg: "#ffedd5",
      priorita: "alta",
    });
  }

  /* 7) Scadenze Rate e Acconti (Cassa & Calendario Pagamenti Live + Locale) */
  const clientsById = new Map<string, any>(livePaymentInputs.clientsById || []);
  for (const c of getClients(store)) {
    const cid = String(c?.id || "").trim();
    if (cid && !clientsById.has(cid)) {
      clientsById.set(cid, c);
    }
  }

  const localPayments = Array.isArray(store.payments) ? (store.payments as Payment[]) : [];
  const paymentAlerts = buildPaymentExpiryNotifications({
    localQuotes: quotes as PaymentAlertQuoteLike[],
    supabaseQuotes: livePaymentInputs.quotes,
    payments: [...(livePaymentInputs.payments || []), ...localPayments],
    quoteChanges: [...(livePaymentInputs.quoteChanges || []), ...quoteChanges],
    signedContracts,
    clientsById,
    signedQuoteIds,
    todayIso,
  });
  for (const payAlert of paymentAlerts) {
    notifications.push(payAlert);
  }

  /* 8) Promemoria Opzioni in Scadenza / Scadute (7gg Google Calendar & Locali) */
  const quickOpts = getQuickCalendarOptionsLocal().map((qo) => ({
    quoteId: qo.quoteId,
    nome: qo.nome,
    telefono: qo.telefono,
    data_evento: qo.data_evento,
    scadenza: qo.scadenza,
    created_at: qo.created_at,
  }));
  const localConfirmed = quotes
    .filter((q) => q && String(q.status || "").toLowerCase() === "firmato")
    .map((q) => ({
      client_id: q.client_id ? String(q.client_id) : null,
      data_evento: q.data_evento ? String(q.data_evento) : null,
      status: String(q.status || ""),
      is_option_deadline: Boolean((q as any).is_option_deadline),
    }));

  const optionAlerts = buildOptionExpiryNotifications({
    gcalOptions: liveOptionInputs.gcalOptions,
    quickOptions: quickOpts,
    confirmedQuotes: [...(liveOptionInputs.confirmedQuotes || []), ...localConfirmed],
    todayIso,
  });
  for (const alert of optionAlerts) {
    notifications.push(alert);
  }

  /* 9) Allerte Malfunzionamento Collegamenti (Scatola Nera ultime 24h) */
  const CONNECTION_ALERT_GROUP: Record<
    string,
    { group: "r2" | "supabase" | "gdrive" | "gcal"; label: string }
  > = {
    CONNESSIONE_R2_KO: { group: "r2", label: "Cloudflare R2" },
    R2_OUTBOX_PARKED: { group: "r2", label: "Cloudflare R2" },
    R2_OUTBOX_DRAIN_ERRORE: { group: "r2", label: "Cloudflare R2" },
    R2_LETTURA_O_DECIFRA_ERRORE: { group: "r2", label: "Cloudflare R2" },
    DOCUMENT_VAULT_TOTAL_FAILURE: { group: "r2", label: "Archivio Cloud (R2 + Supabase)" },
    CLOUD_SYNC_R2_ERRORE: { group: "r2", label: "Cloudflare R2" },
    CONNESSIONE_SUPABASE_KO: { group: "supabase", label: "Supabase EU" },
    CLOUD_SYNC_SUPABASE_ERRORE: { group: "supabase", label: "Supabase EU" },
    CONNESSIONE_GDRIVE_KO: { group: "gdrive", label: "Google Drive / n8n" },
    GDRIVE_BACKUP_ERRORE: { group: "gdrive", label: "Google Drive / n8n" },
    CONNESSIONE_GCAL_KO: { group: "gcal", label: "Google Calendar" },
    GCAL_SYNC_ERRORE: { group: "gcal", label: "Google Calendar" },
    GCAL_CRON_ERRORE: { group: "gcal", label: "Google Calendar" },
  };

  try {
    const recentBlackbox =
      process.env.NODE_ENV === "test"
        ? getBlackboxEntries({ days: 1, limit: 50 })
        : await getBlackboxEntriesUnified({ days: 1, limit: 50 });
    const seenAlertGroups = new Set<string>();
    for (const entry of recentBlackbox) {
      const mapping = CONNECTION_ALERT_GROUP[String(entry?.action || "")];
      if (!mapping) continue;
      if (seenAlertGroups.has(mapping.group)) continue;
      seenAlertGroups.add(mapping.group);

      notifications.push({
        id: `sistema_allerta:${mapping.group}`,
        tipo: "sistema_allerta",
        titolo: `Malfunzionamento Collegamento · ${mapping.label}`,
        messaggio: entry.message || "Errore di collegamento rilevato in Scatola Nera.",
        data: String(entry.timestamp || new Date().toISOString()),
        link: "/admin/scatola-nera",
        badgeLabel: "Allerta Sistema",
        badgeColor: "#dc2626",
        badgeBg: "#fee2e2",
        priorita: "alta",
      });
    }
  } catch {
    // Una lettura Scatola Nera non deve mai bloccare la campanella
  }

  /* Ordinamento: dalla più recente alla più vecchia ----------------- */
  const sorted = notifications.sort((a, b) => toTime(b.data) - toTime(a.data));

  /* Archiviazione permanente su Cloudflare R2 (`archivio/notifiche/YYYY_MM.enc.json`) */
  try {
    after(() => archiveNotificationsToR2(sorted).catch(() => undefined));
  } catch {
    void archiveNotificationsToR2(sorted).catch(() => undefined);
  }

  return sorted;
}
