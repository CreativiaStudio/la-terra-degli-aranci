import { getQuotesFast } from "@/lib/dataHelper";
import { getStore, getAllPaymentsLocal } from "@/lib/localDb";
import { hydrateStoreFromCloud } from "@/lib/cloudStoreSync";
import { getMergedRealQuotes } from "@/lib/gcalProjection";
import {
  collectPaymentsForEvent,
  formatClientCode,
  formatEventCode,
  isPrivateOrPersonalGCalEvent,
  isQuestionMarkUnpaidEvent,
  mergePaymentsDeduplicated,
} from "@/lib/gcalSmartParser";
import { fetchAllPaymentsFromSupabase } from "@/lib/supabaseDb";
import { computeEventLedger, type Payment, type Quote } from "@/lib/eventLedger";
import { deriveEventStage, getTurnoTime } from "@/lib/eventStage";
import { isOptionDeadlineRecord } from "@/lib/clientJourneyHelper";
import { addSafeContractKey } from "@/lib/demoRolePlay";
import EventiClient, { type EventoRow } from "./EventiClient";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

/** Quote vista dalla pagina, con i campi opzionali usati per la mappatura. */
interface EventQuote extends Quote {
  turno?: string | null;
  numero_ospiti?: number | string | null;
  spazi_riservati?: string[] | null;
  note_visita_segreteria?: string | null;
  formula_opzione?: string | null;
  tipo_esclusiva?: string | null;
  sotto_tipo_evento?: string | null;
  contract_code?: string | null;
  summary?: string | null;
  gcal_id?: string | null;
  tda_entity_id?: string | null;
  gcal_raw_summary?: string | null;
  is_verbal_confirmation?: boolean | null;
  is_unpaid_confirmation?: boolean | null;
  is_option_deadline?: boolean | null;
  event_kind?: string | null;
  fase_contratto?: string | null;
  clients?: Record<string, unknown> | null;
}

/** Stage che implicano un contratto firmato (incassi reali attivi). */
const SIGNED_STAGES = ["confermato", "in_regia", "svolto"];

/** Estrae 'YYYY-MM-DD' da un valore ISO, '' se non valido. */
function toIsoDate(value: unknown): string {
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(String(value ?? "").trim());
  return match ? match[1] : "";
}

/** Etichetta formula: Esclusiva / Sala Tufo / Sala Bianca. */
function formulaLabel(quote: EventQuote): string {
  const raw = String(quote.formula_opzione ?? "").toLowerCase().trim();
  const tipo = String(quote.tipo_esclusiva ?? "").toLowerCase().trim();

  if (raw === "esclusiva" || tipo === "esclusiva" || tipo === "exclusive") return "Esclusiva";
  if (raw.includes("tufo") || raw.includes("promesse")) return "Sala Tufo";
  if (raw.includes("bianca")) return "Sala Bianca";

  const spazi = Array.isArray(quote.spazi_riservati) ? quote.spazi_riservati : [];
  if (spazi.some((s) => /tufo|promesse/i.test(String(s)))) return "Sala Tufo";
  if (spazi.length > 0) return "Sala Bianca";

  return "—";
}

export default async function EventiPage() {
  await hydrateStoreFromCloud();
  const store = getStore();

  const [quotesBase, localPayments, sbPayments] = await Promise.all([
    getQuotesFast(),
    Promise.resolve(getAllPaymentsLocal()),
    fetchAllPaymentsFromSupabase().catch(() => null),
  ]);
  const payments = mergePaymentsDeduplicated(localPayments, sbPayments);
  const quotes = await getMergedRealQuotes(quotesBase);

  // Chiavi dei contratti già firmati/finalizzati (`signed_contracts` +
  // `final_contracts`), normalizzate lowercase/trim. Come in
  // `collectContractKeys` includiamo anche il prefisso a 8 caratteri (numero
  // preventivo) per tollerare gli id troncati usati nel resto dell'ecosistema.
  const signedQuoteIds = new Set<string>();
  for (const contract of [
    ...(store.signed_contracts ?? []),
    ...(store.final_contracts ?? []),
  ]) {
    if (!contract) continue;
    const record = contract as Record<string, unknown>;
    for (const value of [record.quote_id, record.preventivo, record.quoteId]) {
      addSafeContractKey(signedQuoteIds, value);
    }
  }

  /**
   * Un contratto è firmato se lo status è 'firmato', se è stata registrata una
   * firma (`signed_at` / `data_firma`) oppure se compare tra i contratti
   * firmati/finalizzati dello store.
   */
  const isQuoteSigned = (q: EventQuote): boolean => {
    const statusLower = String(q.status ?? "").trim().toLowerCase();
    if (
      statusLower === "annullato" ||
      statusLower === "archiviato" ||
      statusLower === "rifiutato" ||
      statusLower === "opzione_convertita"
    ) {
      return false;
    }
    const eventKind = String(q.event_kind ?? "").trim().toLowerCase();
    if (eventKind === "interno" || eventKind === "appuntamento") return false;
    if (isPrivateOrPersonalGCalEvent(q)) return false;
    if (statusLower === "firmato") return true;
    if (q.signed_at || q.data_firma) return true;
    if (isQuestionMarkUnpaidEvent(q)) return true;
    const candidates = new Set<string>();
    addSafeContractKey(candidates, q.id);
    addSafeContractKey(candidates, q.preventivo);
    for (const candidate of candidates) {
      if (signedQuoteIds.has(candidate)) return true;
    }
    return false;
  };

  // Imbuto di conversione: la vista Eventi mostra ESCLUSIVAMENTE i contratti
  // confermati/firmati. Pendenti, preventivi, bozze e opzioni non firmate
  // appartengono a /admin/contratti.
  const eventi: EventoRow[] = (quotes as EventQuote[])
    .filter((q) => {
      if (!q || !q.id) return false;
      if (isOptionDeadlineRecord(q)) return false;
      const isSigned = isQuoteSigned(q);
      if (isSigned) return true;
      return SIGNED_STAGES.includes(deriveEventStage(q, { isSigned }).stage);
    })
    .map((q): EventoRow => {
      const isSigned = isQuoteSigned(q);
      const quotePayments = collectPaymentsForEvent(payments, [
        q.id,
        q.gcal_id,
        q.gcal_id ? `gcal-ev-${q.gcal_id}` : null,
        q.tda_entity_id,
      ]);
      const hasValidPayment = quotePayments.some(
        (p) => p && p.stato !== "annullato" && Number(p.importo_cents) > 0
      );
      const awaitingDeposit = isQuestionMarkUnpaidEvent(q) && !hasValidPayment;
      const ledger = computeEventLedger(q, quotePayments);
      const stage = deriveEventStage(q, { isSigned });

      const turnoTime = getTurnoTime(q.turno ?? undefined);
      const turno: EventoRow["turno"] =
        turnoTime.label === "Pranzo" ? "pranzo" : turnoTime.label === "Cena" ? "cena" : "";

      const clientRaw: Record<string, unknown> = q.clients ?? {};
      const spaziArr = Array.isArray(q.spazi_riservati)
        ? q.spazi_riservati.map((s) => String(s))
        : [];

      const prezzoTotale = Number(q.totale_calcolato ?? q.prezzo ?? q.totale ?? 0);
      const clientId = String(q.client_id || clientRaw.id || "").trim();

      return {
        id: String(q.id),
        codice: formatEventCode(String(q.id), q.contract_code),
        clientId,
        codiceCliente: clientId ? formatClientCode(clientId) : "",
        tipo: q.tipo_evento === "wedding" ? "wedding" : "privato",
        sottoTipo: String(q.sotto_tipo_evento || (q.tipo_evento === "wedding" ? "Matrimonio" : "Evento Privato")),
        nome: String(clientRaw.nome ?? ""),
        cognome: String(clientRaw.cognome ?? ""),
        partnerNome: String(clientRaw.sposera_nome ?? clientRaw.partnerNome ?? ""),
        partnerCognome: String(clientRaw.sposera_cognome ?? clientRaw.partnerCognome ?? ""),
        telefono: String(clientRaw.telefono ?? ""),
        email: String(clientRaw.email ?? ""),
        dataEvento: toIsoDate(q.data_evento),
        turno,
        spazi: spaziArr.join(" · ") || formulaLabel(q),
        ospiti: Number(q.numero_ospiti || 0),
        note: q.note_visita_segreteria || "",
        stageKey: stage.stage,
        stageLabel: stage.label,
        stageColor: stage.badgeColor,
        isSigned: isSigned || SIGNED_STAGES.includes(stage.stage),
        awaitingDeposit,
        totaleCents: Math.round(prezzoTotale * 100),
        incassatoCents: ledger.incassato_cents,
        residuoCents: ledger.residuo_cents,
      };
    })
    .sort((a, b) => String(b.dataEvento || "").localeCompare(String(a.dataEvento || "")));

  return <EventiClient events={eventi} />;
}
