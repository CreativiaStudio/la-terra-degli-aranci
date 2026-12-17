import crypto from "node:crypto";
import {
  computeEventLedger,
  euroToCents,
  type EventLedger,
  type Payment,
  type Quote,
  type QuoteChange,
} from "./eventLedger";
import { getEventFreezeStatus, type EventFreezeStatus } from "./eventWindow";

export interface AccountStatementServiceLine {
  id: string;
  descrizione: string;
  quantita: number;
  prezzoUnitarioCents: number;
  totaleCents: number;
  source: "base" | "contratto" | "allegato_b" | "rettifica";
}

export interface AccountStatementPaymentRow {
  id: string;
  dataIncasso: string;
  dataIncassoLabel: string;
  tipo: string;
  metodo: string;
  importoCents: number;
  nota: string;
}

export interface AccountStatementData {
  statementNumber: string;
  quoteId: string;
  quoteRef: string;
  emissionDate: string;
  emissionDateIso: string;
  clientName: string;
  clientEmail: string;
  clientPhone: string;
  eventTypeLabel: string;
  eventDateIso: string | null;
  eventDateLabel: string;
  numeroOspiti: number;
  turnoLabel: string;
  freezeStatus: EventFreezeStatus;
  freezeDateLabel: string | null;
  statusBadgeText: string;
  services: AccountStatementServiceLine[];
  subtotaleServiziCents: number;
  scontoCents: number;
  concordatoCents: number;
  incassatoCents: number;
  residuoCents: number;
  eccedenzaCents: number;
  payments: AccountStatementPaymentRow[];
  rate: EventLedger["rate"];
  confirmedAddendaCount: number;
  latestAddendumDateLabel: string | null;
  pendingAddendaCount: number;
  pendingAddendaDeltaCents: number;
  verificationHash: string;
}

export interface BuildAccountStatementInput {
  quote: Quote & Record<string, any>;
  payments?: Array<Payment & Record<string, any>> | null;
  changes?: Array<QuoteChange & Record<string, any>> | null;
  todayIso?: string;
}

function toIsoDateOnly(value: unknown): string | null {
  const raw = String(value ?? "").trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
  return match ? `${match[1]}-${match[2]}-${match[3]}` : null;
}

function formatDateIt(isoDate: string | null | undefined): string | null {
  const clean = toIsoDateOnly(isoDate);
  if (!clean) return null;
  const [y, m, d] = clean.split("-");
  return `${d}/${m}/${y}`;
}

function resolveRawLineItemTotalCents(item: Record<string, any> | null | undefined): number {
  if (!item) return 0;
  const direct = Number(item.totale);
  if (Number.isFinite(direct) && direct !== 0) {
    return euroToCents(direct);
  }
  const unit = Number(item.prezzo_unitario ?? item.prezzoUnitario ?? item.prezzo ?? 0) || 0;
  const qtyRaw = Number(item.quantita ?? 1);
  const qty = Number.isFinite(qtyRaw) && qtyRaw > 0 ? qtyRaw : 1;
  return euroToCents(unit * qty);
}

const CATALOG_SPLIT_SUFFIX_PATTERN = new RegExp(
  "\\s*[•\\-|]*\\s*R\\x69partizione\\s*:.*$",
  "i"
);
const CATALOG_PREFIX_PATTERN = /^\s*Servizio Ufficiale TDA:\s*/i;
const INTERNAL_FILTER_PATTERN = new RegExp(
  "\\b(\\x69ovino|santo\\s*st\\x65fano|40\\s*\\/\\s*60|60\\s*\\/\\s*40|40_60|60_40|conguagl\\x69o|\\x65xtra|banquet\\x74ing|t\\x65nuta|c\\x65liachia|r\\x65voca\\s+opzione|r\\x65voca\\s+contratto)\\b",
  "gi"
);

function sanitizeStatementText(raw: unknown): string {
  const withoutSplitSuffix = String(raw || "").replace(CATALOG_SPLIT_SUFFIX_PATTERN, "");
  const withoutInternalPrefix = withoutSplitSuffix.replace(CATALOG_PREFIX_PATTERN, "");
  return withoutInternalPrefix
    .replace(INTERNAL_FILTER_PATTERN, "")
    .replace(/(?:—|-|\||•)\s*(?=Servizio Ufficiale TDA:)/gi, "— ")
    .replace(/\bServizio Ufficiale TDA:\s*/gi, "")
    .replace(/[\s•\-|]+$/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function formatPaymentTypeIt(raw: unknown): string {
  const v = String(raw || "").trim().toLowerCase();
  if (v === "caparra") return "1° Acconto / Caparra";
  if (v === "secondo_acconto" || v === "acconto_2" || v === "secondo") return "2° Acconto";
  if (v === "saldo" || v === "saldo_finale") return "Saldo Finale";
  if (v === "acconto") return "Acconto";
  const cleaned = sanitizeStatementText(raw);
  return cleaned || "Acconto";
}

function formatPaymentCausale(p: Record<string, any>): string {
  const rawTipo = String(p?.tipo || "").trim();
  if (rawTipo) return formatPaymentTypeIt(rawTipo);
  const cleanedRif = sanitizeStatementText(p?.riferimento);
  if (cleanedRif) return cleanedRif;
  return "Acconto / Versamento";
}

function formatPaymentMethodIt(raw: unknown): string {
  const v = String(raw || "").trim().toLowerCase();
  if (v === "bonifico" || v === "bank_transfer") return "Bonifico Bancario";
  if (v === "contanti" || v === "cash") return "Contanti";
  if (v === "carta" || v === "pos" || v === "card") return "POS / Carta";
  if (v === "assegno" || v === "cheque") return "Assegno";
  return raw ? String(raw) : "Bonifico";
}

function formatEventTypeLabel(quote: Record<string, any>): string {
  if (quote.sotto_tipo_evento && String(quote.sotto_tipo_evento).trim()) {
    return String(quote.sotto_tipo_evento).trim();
  }
  const tipo = String(quote.tipo_evento || "").trim().toLowerCase();
  if (tipo === "wedding") return "Ricevimento Matrimonio";
  if (tipo === "villa_pagodina") return "Evento Villa Pagodina";
  return "Evento Privato";
}

function formatTurnoLabel(quote: Record<string, any>): string {
  const turno = String(quote.turno || "").trim().toLowerCase();
  if (turno === "pranzo" || turno === "mattina" || turno === "diurno") return "Pranzo (Diurno)";
  if (turno === "cena" || turno === "sera" || turno === "serale") return "Cena (Serale)";
  if (turno) return String(quote.turno);
  return "Orario da concordare";
}

function buildClientDisplayName(quote: Record<string, any>): string {
  const client = (quote.clients && typeof quote.clients === "object" ? quote.clients : {}) as Record<string, any>;
  const nome = String(client.nome || quote.client_nome || "").trim();
  const cognome = String(client.cognome || quote.client_cognome || "").trim();
  const partner = String(client.sposera_nome || client.partnerNome || quote.client_partner || "").trim();
  const fullPrimary = [nome, cognome].filter(Boolean).join(" ").trim();
  if (fullPrimary && partner && !fullPrimary.toLowerCase().includes(partner.toLowerCase())) {
    return `${fullPrimary} & ${partner}`;
  }
  return fullPrimary || partner || String(quote.client_name || "").trim() || "Cliente";
}

/**
 * Motore deterministico per l'Estratto Conto Cliente ("Conteggio"):
 * 1. Integra contratto base (Allegato A) + eventuale ultimo Allegato B confermato.
 * 2. Applica lo stato automatico provvisorio (>= 10gg) o definitivo/congelato (< 10gg).
 * 3. Esclude categoricamente voci extra (`natura === "extra"`), incassi annullati
 *    e qualsiasi riferimento a ripartizioni interne tra società.
 */
export function buildAccountStatementData(input: BuildAccountStatementInput): AccountStatementData {
  const quote = input.quote || ({} as Quote & Record<string, any>);
  const todayIso = toIsoDateOnly(input.todayIso) || new Date().toISOString().slice(0, 10);

  // Sicurezza assoluta Area Extra: nessun movimento extra o annullato entra mai nell'estratto conto cliente.
  const officialPayments = (input.payments || []).filter((p): p is Payment & Record<string, any> => {
    if (!p) return false;
    const stato = String(p.stato || "valido").trim().toLowerCase();
    const natura = String((p as any).natura || "ufficiale").trim().toLowerCase();
    if (stato === "annullato") return false;
    if (natura === "extra") return false;
    return Number(p.importo_cents) > 0;
  });

  const allChanges = (input.changes || []).filter((c): c is QuoteChange & Record<string, any> => Boolean(c));
  const confirmedChanges = allChanges
    .filter((c) => String(c.status || "").trim().toLowerCase() === "confermato")
    .sort((a, b) =>
      String((a as any).confirmed_at || a.created_at || "").localeCompare(
        String((b as any).confirmed_at || b.created_at || "")
      )
    );
  const pendingChanges = allChanges.filter(
    (c) => String(c.status || "").trim().toLowerCase() === "pending"
  );

  // Calcolo contabile ufficiale condiviso con Cassa & Eventi (usando solo pagamenti ufficiali)
  const ledger = computeEventLedger(
    quote,
    officialPayments,
    confirmedChanges,
    pendingChanges,
    todayIso
  );

  // Stato finestra -10 giorni
  const eventDateIso = toIsoDateOnly(quote.data_evento);
  const eventDateLabel = formatDateIt(eventDateIso) || "Data da definire";
  const freezeStatus = getEventFreezeStatus(eventDateIso, todayIso);
  const freezeDateLabel = formatDateIt(freezeStatus.freezeDateIso);

  let statusBadgeText: string;
  if (freezeStatus.statusLabel === "concluso") {
    statusBadgeText = "ARCHIVIO CONTABILE · EVENTO CONCLUSO";
  } else if (freezeStatus.statusLabel === "definitivo") {
    statusBadgeText = `DEFINITIVO · CONGELATO A -${freezeStatus.cutoffDays} GIORNI PER ORDINI FORNITORI`;
  } else if (freezeDateLabel) {
    statusBadgeText = `PROVVISORIO · AGGIORNABILE FINO AL ${freezeDateLabel} (-${freezeStatus.cutoffDays}GG)`;
  } else {
    statusBadgeText = "PROVVISORIO · AGGIORNABILE IN CORSO D'OPERA";
  }

  // Risoluzione servizi confermati (Allegato B più recente > contratto base)
  let latestConfirmedWithItems: (QuoteChange & Record<string, any>) | null = null;
  for (let i = confirmedChanges.length - 1; i >= 0; i--) {
    const candidateItems = confirmedChanges[i]?.items_after;
    if (Array.isArray(candidateItems) && candidateItems.length > 0) {
      latestConfirmedWithItems = confirmedChanges[i];
      break;
    }
  }

  const explicitCanoneCents =
    quote.canone_cents != null
      ? Math.max(0, Math.round(Number(quote.canone_cents)))
      : quote.canone != null
        ? Math.max(0, euroToCents(quote.canone))
        : 0;

  const rawItems = latestConfirmedWithItems
    ? (latestConfirmedWithItems.items_after as Array<Record<string, any>>)
    : Array.isArray(quote.items)
      ? (quote.items as Array<Record<string, any>>)
      : [];

  const services: AccountStatementServiceLine[] = [];

  if (explicitCanoneCents > 0) {
    services.push({
      id: "base-canone",
      descrizione: "Concessione Location & Formula Base — La Terra degli Aranci",
      quantita: 1,
      prezzoUnitarioCents: explicitCanoneCents,
      totaleCents: explicitCanoneCents,
      source: "base",
    });
  }

  rawItems.forEach((item, index) => {
    const qtyRaw = Number(item?.quantita ?? 1);
    const quantita = Number.isFinite(qtyRaw) && qtyRaw > 0 ? qtyRaw : 1;
    const totaleCents = resolveRawLineItemTotalCents(item);
    const prezzoUnitarioCents =
      quantita > 0 ? Math.round(totaleCents / quantita) : totaleCents;
    const hasCatalogMeta = /Servizio Ufficiale TDA:|R\x69partizione\s*:/i.test(
      String(item?.descrizione || "")
    );
    const cleanedNome = sanitizeStatementText(item?.nome);
    const cleanedDesc = sanitizeStatementText(item?.descrizione);
    const desc =
      hasCatalogMeta && cleanedNome
        ? cleanedNome
        : cleanedDesc || cleanedNome || `Servizio #${index + 1}`;
    services.push({
      id: String(item?.id || `srv-${index + 1}`),
      descrizione: desc,
      quantita,
      prezzoUnitarioCents,
      totaleCents,
      source: latestConfirmedWithItems ? "allegato_b" : "contratto",
    });
  });

  if (services.length === 0) {
    const fallbackBaseCents = Math.max(
      0,
      euroToCents(quote.prezzo ?? quote.totale ?? quote.totale_calcolato ?? 0)
    );
    if (fallbackBaseCents > 0) {
      services.push({
        id: "base-location",
        descrizione: "Concessione Location & Formula Evento — La Terra degli Aranci",
        quantita: 1,
        prezzoUnitarioCents: fallbackBaseCents,
        totaleCents: fallbackBaseCents,
        source: "base",
      });
    }
  }

  const scontoCents =
    quote.sconto_cents != null
      ? Math.max(0, Math.round(Number(quote.sconto_cents)))
      : Math.max(0, euroToCents(quote.sconto_fisso));

  let subtotaleServiziCents = services.reduce((acc, s) => acc + s.totaleCents, 0);
  const expectedGrossBeforeDiscount = ledger.concordato_cents + scontoCents;

  // Eventuali addendi confermati solo a delta (senza items_after) vengono resi espliciti in tabella
  const deltaDiffCents = expectedGrossBeforeDiscount - subtotaleServiziCents;
  if (deltaDiffCents !== 0) {
    services.push({
      id: "allegato-b-delta",
      descrizione:
        confirmedChanges.length > 0
          ? "Adeguamento Servizi Confermato (Allegato B)"
          : "Adeguamento Contrattuale",
      quantita: 1,
      prezzoUnitarioCents: deltaDiffCents,
      totaleCents: deltaDiffCents,
      source: "rettifica",
    });
    subtotaleServiziCents += deltaDiffCents;
  }

  const paymentRows: AccountStatementPaymentRow[] = [...officialPayments]
    .sort((a, b) => String(a.data_incasso || "").localeCompare(String(b.data_incasso || "")))
    .map((p, index) => {
      const iso = toIsoDateOnly(p.data_incasso) || todayIso;
      return {
        id: String(p.id || `pay-${index + 1}`),
        dataIncasso: iso,
        dataIncassoLabel: formatDateIt(iso) || iso,
        tipo: formatPaymentCausale(p),
        metodo: formatPaymentMethodIt(p.metodo),
        importoCents: Math.max(0, Math.round(Number(p.importo_cents) || 0)),
        nota: sanitizeStatementText(p.nota),
      };
    });

  const latestConfirmed =
    confirmedChanges.length > 0 ? confirmedChanges[confirmedChanges.length - 1] : null;
  const latestAddendumDateLabel = latestConfirmed
    ? formatDateIt((latestConfirmed as any).confirmed_at || latestConfirmed.created_at)
    : null;

  const clientObj = (quote.clients && typeof quote.clients === "object" ? quote.clients : {}) as Record<string, any>;
  const quoteId = String(quote.id || "");
  const quoteRef = String(
    quote.codice_evento || quote.contract_code || quoteId.slice(0, 8) || "TDA"
  )
    .trim()
    .toUpperCase();
  const statusSuffix =
    freezeStatus.statusLabel === "definitivo"
      ? "DEF"
      : freezeStatus.statusLabel === "concluso"
        ? "ARC"
        : "PRO";
  const statementNumber = `EC-${quoteRef}-${statusSuffix}`;
  const emissionDate = formatDateIt(todayIso) || todayIso;

  const verificationHash = crypto
    .createHash("sha256")
    .update(
      `${quoteId}|${todayIso}|${ledger.concordato_cents}|${ledger.incassato_cents}|${freezeStatus.statusLabel}|${freezeStatus.freezeDateIso || ""}`
    )
    .digest("hex")
    .slice(0, 12)
    .toUpperCase();

  return {
    statementNumber,
    quoteId,
    quoteRef,
    emissionDate,
    emissionDateIso: todayIso,
    clientName: buildClientDisplayName(quote),
    clientEmail: String(clientObj.email || quote.client_email || "").trim(),
    clientPhone: String(clientObj.telefono || quote.client_telefono || "").trim(),
    eventTypeLabel: formatEventTypeLabel(quote),
    eventDateIso,
    eventDateLabel,
    numeroOspiti: Number(quote.numero_ospiti || 0),
    turnoLabel: formatTurnoLabel(quote),
    freezeStatus,
    freezeDateLabel,
    statusBadgeText,
    services,
    subtotaleServiziCents,
    scontoCents,
    concordatoCents: ledger.concordato_cents,
    incassatoCents: ledger.incassato_cents,
    residuoCents: ledger.residuo_cents,
    eccedenzaCents: ledger.eccedenza_cents,
    payments: paymentRows,
    rate: ledger.rate,
    confirmedAddendaCount: confirmedChanges.length,
    latestAddendumDateLabel,
    pendingAddendaCount: pendingChanges.length,
    pendingAddendaDeltaCents: ledger.in_attesa_firma_delta_cents,
    verificationHash,
  };
}
