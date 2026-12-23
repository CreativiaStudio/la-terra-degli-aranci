import { notFound, redirect } from "next/navigation";
import { getQuotesFast } from "@/lib/dataHelper";
import { hydrateStoreFromCloud } from "@/lib/cloudStoreSync";
import { findProjectedGCalQuoteById, getMergedRealQuotes } from "@/lib/gcalProjection";
import {
  collectPaymentsForEvent,
  isQuestionMarkUnpaidEvent,
  mergePaymentsDeduplicated,
} from "@/lib/gcalSmartParser";
import { fetchPaymentsForQuoteIdsFromSupabase } from "@/lib/supabaseDb";
import {
  getAllPaymentsLocal,
  getAllQuotesLocal,
  getLocalStore,
  getQuoteChangesForQuoteLocal,
  getQuoteLocal,
  getServiceTicketsForQuoteLocal,
  getWeddingDiaryLocal,
} from "@/lib/localDb";
import { computeEventLedger } from "@/lib/eventLedger";
import { deriveEventStage } from "@/lib/eventStage";
import { isGCalWriteEnabled } from "@/lib/calendarSyncEngine";
import { getGCalAuthCloud } from "@/lib/gcalCloudStore";
import { getQuoteChangesHistory } from "@/app/preventivi/modifica/actions";
import { buildGoogleCalendarEventUrl } from "@/lib/gcalUrl";
import { getPlannerNotesMapServer, type PlannerNotesMap } from "@/app/planner/actions";
import { matchesContractRecordForQuote, resolveDeterministicDemoPortalQuote } from "@/lib/demoRolePlay";
import { getEmailTrackingForClient } from "@/lib/emailSes";
import {
  getCoccolaLogsForQuoteServer,
  getCoccolaCustomTextsForQuoteServer,
} from "./actions";
import EventRegiaClient from "./EventRegiaClient";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

/** Cerca la quote per id esatto e, in fallback, per prefisso a 8 caratteri o da Supabase. */
async function findQuote(id: string) {
  const exact = getQuoteLocal(id);
  if (exact) return exact;

  const store = getLocalStore();
  const search = String(id || "").toLowerCase();
  const found =
    store.quotes.find((q: any) => String(q.id).toLowerCase() === search) ||
    store.quotes.find((q: any) => String(q.id).toLowerCase().startsWith(search));
  if (found) {
    const client = store.clients.find((c: any) => c.id === found.client_id) || null;
    return { ...found, clients: client };
  }

  // Source of Truth primaria: Supabase `public.quotes` (con arricchimento metadati GCal per eventi `gcal-ev-...`)
  try {
    const fastQuotes = await getQuotesFast();
    const sbFound =
      fastQuotes.find((q: any) => String(q.id).toLowerCase() === search) ||
      fastQuotes.find((q: any) => String(q.id).toLowerCase().startsWith(search));
    if (sbFound) {
      if (String(sbFound.id).startsWith("gcal-ev-") || sbFound.gcal_id) {
        const gcalMeta = await findProjectedGCalQuoteById(String(sbFound.id)).catch(() => null);
        if (gcalMeta) {
          return {
            ...gcalMeta,
            ...sbFound,
            codice_evento: sbFound.codice_evento || gcalMeta.codice_evento,
            contract_code: sbFound.contract_code || gcalMeta.contract_code,
            sotto_tipo_evento: sbFound.sotto_tipo_evento || gcalMeta.sotto_tipo_evento,
            gcal_raw_summary: sbFound.gcal_raw_summary || gcalMeta.gcal_raw_summary,
            acconto_nota: sbFound.acconto_nota || gcalMeta.acconto_nota,
            rito_nota: sbFound.rito_nota || gcalMeta.rito_nota,
            note_pulite: sbFound.note_pulite || gcalMeta.note_pulite,
            note_visita_segreteria: sbFound.note_visita_segreteria || gcalMeta.note_visita_segreteria,
            clients: sbFound.clients || gcalMeta.clients,
          };
        }
      }
      return sbFound;
    }
  } catch {
    // ignore
  }

  // Fallback proiezione diretta Google Calendar (eventi reali di Roberto)
  try {
    const gcalProjected = await findProjectedGCalQuoteById(id);
    if (gcalProjected) {
      return gcalProjected;
    }
  } catch {
    // ignore
  }

  return null;
}

export default async function EventRegiaPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const { id } = await params;
  const { tab } = await searchParams;
  const isDemoRoute = String(id || "").toLowerCase().includes("-demo-");
  await hydrateStoreFromCloud({ scopes: ["r2", "tickets"], force: isDemoRoute });
  const validTabs = ["panoramica", "servizi", "ticket", "cassa", "comunicazioni", "diario", "ospiti"];
  const initialTab = (validTabs.includes(String(tab)) ? String(tab) : "panoramica") as
    | "panoramica"
    | "servizi"
    | "ticket"
    | "cassa"
    | "comunicazioni"
    | "diario"
    | "ospiti";

  let quote = await findQuote(id);
  if (!quote && isDemoRoute) {
    quote = resolveDeterministicDemoPortalQuote(id);
  }
  if (!quote) {
    if (id.startsWith("client-") || id.startsWith("od-")) {
      redirect(`/openday/diario?id=${id}`);
    }
    return notFound();
  }

  const store = getLocalStore();
  const fullId = String(quote.id || "").toLowerCase();
  const shortId = fullId.slice(0, 8);

  const matchesQuote = (record: any): boolean =>
    matchesContractRecordForQuote(record, fullId);

  const signedContracts = (store.signed_contracts || []).filter(Boolean);
  const finalContracts = (store.final_contracts || []).filter(Boolean);
  const signedRecord = signedContracts.find(matchesQuote) || null;
  const finalRecord = finalContracts.find(matchesQuote) || null;

  const statusLower = String(quote.status || "").trim().toLowerCase();
  const isTerminalQuote =
    statusLower === "annullato" ||
    statusLower === "archiviato" ||
    statusLower === "rifiutato" ||
    statusLower === "opzione_convertita";
  const isUnpaidQ = !isTerminalQuote && isQuestionMarkUnpaidEvent(quote);
  const isSigned =
    !isTerminalQuote && (statusLower === "firmato" || Boolean(signedRecord) || isUnpaidQ);
  const contractPdfUrl =
    signedRecord?.pdf_url || finalRecord?.pdf_url || finalRecord?.contract_pdf_url || null;

  const candidatePaymentIds = [
    quote.id,
    (quote as any).gcal_id,
    (quote as any).gcal_id ? `gcal-ev-${(quote as any).gcal_id}` : null,
    (quote as any).tda_entity_id,
  ];
  const sbPayments = await fetchPaymentsForQuoteIdsFromSupabase(
    candidatePaymentIds.filter((v): v is string => Boolean(v))
  ).catch(() => null);
  const allMergedPayments = mergePaymentsDeduplicated(getAllPaymentsLocal(), sbPayments);
  const payments = collectPaymentsForEvent(allMergedPayments, candidatePaymentIds);
  const hasValidPayment = payments.some(
    (p: any) => p && p.stato !== "annullato" && Number(p.importo_cents) > 0
  );
  const awaitingDeposit = isUnpaidQ && !hasValidPayment;
  const changes = await getQuoteChangesHistory(quote.id).catch(() => getQuoteChangesForQuoteLocal(quote.id));
  const tickets = getServiceTicketsForQuoteLocal(quote.id);
  const confirmedChanges = changes.filter((c: any) => c.status === "confermato");
  const pendingChanges = changes.filter((c: any) => c.status === "pending");
  const diary = getWeddingDiaryLocal(quote.id) || getWeddingDiaryLocal(quote.client_id || "");

  const today = new Date().toISOString().slice(0, 10);
  const ledger = computeEventLedger(quote, payments, confirmedChanges, pendingChanges, today);
  const stage = deriveEventStage(quote, { today, isSigned });
  const hasPendingOption = pendingChanges.length > 0 || Boolean((quote as any).opzione?.attiva);

  // Proiezione minimale di tutte le quote (Supabase + locali + eventi reali GCal) per la verifica conflitti.
  const [baseQuotes, plannerNotesMap, coccolaLogs, coccolaCustomTexts, gcalAuth] = await Promise.all([
    getQuotesFast().catch(() => getAllQuotesLocal()),
    getPlannerNotesMapServer().catch((): PlannerNotesMap => ({})),
    getCoccolaLogsForQuoteServer(String(quote.id || "")).catch(() => []),
    getCoccolaCustomTextsForQuoteServer(String(quote.id || "")).catch(() => ({})),
    getGCalAuthCloud().catch(() => null),
  ]);
  const gcalWriteEnabled = isGCalWriteEnabled();
  const isGCalSourced =
    String(quote.id || "").startsWith("gcal-ev-") ||
    Boolean((quote as any).gcal_id) ||
    (quote as any).source === "google_calendar";
  const gcalEventUrl = isGCalSourced
    ? buildGoogleCalendarEventUrl({
        gcalId: (quote as any).gcal_id,
        calendarId: (quote as any).calendar_id,
        accountEmail: gcalAuth?.email,
        date: (quote as any).data_evento,
      })
    : null;
  const allRealQuotes = await getMergedRealQuotes(baseQuotes);
  const plannerNoteEntry = plannerNotesMap[String(quote.id || "")] || null;
  const conflictQuotes = allRealQuotes.map((q: any) => ({
    id: q.id,
    data_evento: q.data_evento,
    turno: q.turno,
    tipo_esclusiva: q.tipo_esclusiva,
    formula_opzione: q.formula_opzione,
    spazi_riservati: q.spazi_riservati,
    opzione: q.opzione,
    status: q.status,
    fase_contratto: q.fase_contratto,
    source: q.source,
    data_firma: q.data_firma,
    signed_at: q.signed_at,
    items: q.items,
    prezzo: q.prezzo,
    totale: q.totale,
    totale_calcolato: q.totale_calcolato,
  }));

  const initialEmailRecords = await getEmailTrackingForClient({
    clientId: quote.client_id ? String(quote.client_id) : undefined,
    quoteIds: [String(quote.id)],
    emails: quote.clients?.email ? [String(quote.clients.email)] : [],
  }).catch(() => []);

  return (
    <EventRegiaClient
      quote={quote}
      payments={payments}
      changes={changes}
      tickets={tickets}
      diary={diary}
      ledger={ledger}
      stage={stage}
      today={today}
      conflictQuotes={conflictQuotes}
      contractPdfUrl={contractPdfUrl}
      isSigned={isSigned}
      awaitingDeposit={awaitingDeposit}
      hasPendingOption={hasPendingOption}
      initialTab={initialTab}
      plannerNoteEntry={plannerNoteEntry}
      initialCoccolaLogs={coccolaLogs}
      initialCoccolaCustomTexts={coccolaCustomTexts}
      initialEmailRecords={initialEmailRecords}
      gcalWriteEnabled={gcalWriteEnabled}
      gcalEventUrl={gcalEventUrl}
    />
  );
}
