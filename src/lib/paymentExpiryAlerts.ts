/**
 * paymentExpiryAlerts.ts — Rilevazione deterministica delle scadenze pagamenti clienti
 * (Caparra alla firma, 2° Acconto a -6 mesi dall'evento, Saldo finale).
 *
 * Modulo puro (zero I/O di rete o filesystem): unisce preventivi/contratti firmati
 * da Supabase PostgreSQL EU, Cloudflare R2 e store locale, calcola il piano rate
 * tramite `computeEventLedger` e genera notifiche per Roberto con link Cassa e
 * promemoria WhatsApp 1-click.
 */

import { formatEuro } from "./contractPayments";
import { computeEventLedger, type Payment } from "./eventLedger";
import { normalizeWhatsAppDigits } from "./optionExpiryAlerts";

export const PAYMENT_PAST_RETENTION_DAYS = 60; // 2 mesi di storico visibile in campanella
export const PAYMENT_UPCOMING_NOTIFY_DAYS = 30; // avvisa fino a 30gg prima della scadenza

export interface PaymentAlertNotificationItem {
  id: string;
  tipo: "scadenza_rata";
  titolo: string;
  messaggio: string;
  data: string;
  link: string;
  badgeLabel: string;
  badgeColor: string;
  badgeBg: string;
  priorita: "alta" | "media" | "bassa";
  whatsappUrl?: string;
}

interface QuoteClientLike {
  id?: string;
  nome?: string | null;
  cognome?: string | null;
  ragione_sociale?: string | null;
  telefono?: string | null;
  cellulare?: string | null;
}

export interface PaymentAlertQuoteLike {
  id?: string;
  client_id?: string | null;
  status?: string | null;
  tipo_evento?: string | null;
  data_evento?: string | null;
  created_at?: string | null;
  signed_at?: string | null;
  data_firma?: string | null;
  canone?: number | null;
  canone_cents?: number | null;
  prezzo?: number | null;
  totale?: number | null;
  totale_calcolato?: number | null;
  importo_caparra?: number | null;
  importo_secondo_acconto?: number | null;
  sconto_fisso?: number | null;
  sconto_cents?: number | null;
  items?: any[] | null;
  is_option_deadline?: boolean | null;
  is_gcal_projected?: boolean | null;
  source?: string | null;
  clients?: QuoteClientLike | null;
  [key: string]: unknown;
}

function isoDateOnly(value?: unknown): string {
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(value ?? "").trim());
  return m ? m[1] : "";
}

function diffDaysIso(fromIso: string, toIso: string): number {
  const a = Date.parse(`${fromIso}T00:00:00Z`);
  const b = Date.parse(`${toIso}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.round((b - a) / 86_400_000);
}

function formatItalianDateSlash(iso?: string | null): string {
  const clean = isoDateOnly(iso);
  if (!clean) return "";
  return `${clean.slice(8, 10)}/${clean.slice(5, 7)}/${clean.slice(0, 4)}`;
}

/** Compone un nome cliente pulito evitando la duplicazione del cognome già incluso in `nome`. */
export function cleanClientDisplayName(
  nome?: unknown,
  cognome?: unknown,
  ragioneSociale?: unknown,
  fallback = "Coppia Sposi"
): string {
  const n = String(nome ?? "").trim();
  const c = String(cognome ?? "").trim();
  if (n && c) {
    if (n.toLowerCase().endsWith(c.toLowerCase())) return n;
    return `${n} ${c}`.trim();
  }
  const single = n || c || String(ragioneSociale ?? "").trim();
  return single || fallback;
}

/** Costruisce il link WhatsApp 1-click per ricordare la rata al cliente in modo cortese (Brand Vault safe). */
export function buildPaymentReminderWhatsAppUrl(params: {
  phone?: string | null;
  clientName?: string | null;
  rataLabel: string;
  amountEuro: number;
  scadenzaIso: string;
  eventDateIso?: string | null;
  isOverdue: boolean;
}): string | undefined {
  const digits = normalizeWhatsAppDigits(params.phone);
  if (!digits) return undefined;

  const cleanName = String(params.clientName || "").trim();
  const greeting =
    cleanName && !/cliente da definire|da definire|coppia sposi|cliente tda/i.test(cleanName)
      ? `Gentile ${cleanName}`
      : "Gentile cliente";
  const datePart = params.eventDateIso
    ? ` per l'evento del ${formatItalianDateSlash(params.eventDateIso)}`
    : "";
  const duePart = formatItalianDateSlash(params.scadenzaIso);
  const amountText = `€ ${formatEuro(params.amountEuro)}`;
  const rataName = params.rataLabel.toLowerCase();

  const text = params.isOverdue
    ? `${greeting}, ti scriviamo da La Terra degli Aranci per un cortese promemoria riguardo alla rata (${rataName}) di ${amountText}${datePart}, prevista per il ${duePart}. Se il bonifico è già stato disposto ti preghiamo di ignorare questo messaggio, altrimenti restiamo a disposizione. Grazie, Roberto Sola`
    : `${greeting}, ti scriviamo da La Terra degli Aranci per ricordarti la prossima scadenza relativa alla rata (${rataName}) di ${amountText}${datePart}, prevista per il ${duePart}. Restiamo a disposizione per qualsiasi necessità. Grazie, Roberto Sola`;

  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

function hasCommercialValue(quote: PaymentAlertQuoteLike): boolean {
  const fields = [
    quote.canone_cents,
    quote.canone,
    quote.totale_calcolato,
    quote.prezzo,
    quote.totale,
    quote.importo_caparra,
    quote.importo_secondo_acconto,
  ];
  if (fields.some((v) => Number(v || 0) > 0)) return true;
  if (Array.isArray(quote.items) && quote.items.some((it) => Number(it?.totale || it?.prezzo_unitario || it?.prezzoUnitario || 0) > 0)) {
    return true;
  }
  return false;
}

/** Merge di due record dello stesso preventivo senza perdere importi, items o anagrafica. */
function mergeQuoteRecords(
  primary: PaymentAlertQuoteLike,
  secondary: PaymentAlertQuoteLike
): PaymentAlertQuoteLike {
  const primaryValue = hasCommercialValue(primary);
  const base = primaryValue ? primary : secondary;
  const alt = primaryValue ? secondary : primary;

  return {
    ...alt,
    ...base,
    items: Array.isArray(base.items) && base.items.length > 0 ? base.items : alt.items,
    clients:
      base.clients && (base.clients.telefono || base.clients.nome || base.clients.ragione_sociale)
        ? { ...(alt.clients || {}), ...base.clients }
        : alt.clients || base.clients,
  };
}

/**
 * Costruisce gli alert per tutte le rate contrattuali aperte (Caparra, 2° Acconto a -6 mesi, Saldo):
 *  - incluse rate imminenti entro 30 giorni (`diffDays <= 30`) e OGGI (`diffDays === 0`)
 *  - incluse rate scadute entro la finestra attiva di 60 giorni (`-60 <= diffDays < 0`)
 *  - escluse voci GCal storiche senza valore commerciale (`concordato_cents === 0` senza incassi).
 */
export function buildPaymentExpiryNotifications(params: {
  localQuotes?: PaymentAlertQuoteLike[];
  supabaseQuotes?: PaymentAlertQuoteLike[];
  payments?: Payment[];
  quoteChanges?: any[];
  signedContracts?: any[];
  clientsById?: Map<string, QuoteClientLike>;
  signedQuoteIds?: Set<string>;
  todayIso?: string;
}): PaymentAlertNotificationItem[] {
  const todayIso = isoDateOnly(params.todayIso) || new Date().toISOString().slice(0, 10);
  const signedQuoteIds = new Set<string>(
    Array.from(params.signedQuoteIds || []).map((id) => id.toLowerCase())
  );

  // Indicizza eventuali contratti firmati per recuperare anagrafica/telefono se mancante altrove
  const signedByQuote = new Map<string, any>();
  for (const sc of params.signedContracts || []) {
    if (!sc) continue;
    const qid = String(sc.quote_id || sc.preventivo || sc.quoteId || "").trim().toLowerCase();
    if (!qid) continue;
    signedQuoteIds.add(qid);
    if (!signedByQuote.has(qid)) signedByQuote.set(qid, sc);
  }

  // Unifica quote da locale e da Supabase deduplicando per ID
  const mergedQuotes = new Map<string, PaymentAlertQuoteLike>();
  const ingestQuote = (q: PaymentAlertQuoteLike) => {
    if (!q || !q.id) return;
    const key = String(q.id).trim().toLowerCase();
    if (!key) return;
    const prev = mergedQuotes.get(key);
    mergedQuotes.set(key, prev ? mergeQuoteRecords(q, prev) : q);
  };

  for (const q of params.supabaseQuotes || []) ingestQuote(q);
  for (const q of params.localQuotes || []) ingestQuote(q);

  const paymentsByQuote = new Map<string, Payment[]>();
  const seenPaymentIds = new Set<string>();
  for (const p of params.payments || []) {
    if (!p || !p.quote_id) continue;
    const pid = String(p.id || "");
    if (pid && seenPaymentIds.has(pid)) continue;
    if (pid) seenPaymentIds.add(pid);
    const qKey = String(p.quote_id).trim().toLowerCase();
    const bucket = paymentsByQuote.get(qKey);
    if (bucket) bucket.push(p);
    else paymentsByQuote.set(qKey, [p]);
  }

  const changesByQuote = new Map<string, any[]>();
  for (const c of params.quoteChanges || []) {
    if (!c || !c.quote_id || String(c.status || "").toLowerCase() !== "confermato") continue;
    const qKey = String(c.quote_id).trim().toLowerCase();
    const bucket = changesByQuote.get(qKey);
    if (bucket) bucket.push(c);
    else changesByQuote.set(qKey, [c]);
  }

  const notifications: PaymentAlertNotificationItem[] = [];

  for (const [qidLower, quote] of mergedQuotes) {
    if (quote.is_option_deadline) continue;

    const status = String(quote.status || "").toLowerCase();
    const isConfirmed =
      status === "firmato" ||
      status === "confermato" ||
      status === "accettato" ||
      signedQuoteIds.has(qidLower);
    if (!isConfirmed) continue;

    const evPayments = paymentsByQuote.get(qidLower) || [];
    // Esclude le proiezioni Google Calendar prive di valore commerciale o pagamenti
    if (!hasCommercialValue(quote) && evPayments.length === 0) continue;

    const evChanges = changesByQuote.get(qidLower) || [];
    const ledger = computeEventLedger(quote as any, evPayments, evChanges, [], todayIso);
    if (ledger.concordato_cents <= 0 && evPayments.length === 0) continue;

    const cid = String(quote.client_id || "").trim();
    const linkedClient =
      quote.clients ||
      (cid && params.clientsById ? params.clientsById.get(cid) : undefined) ||
      undefined;
    const signedFallback = signedByQuote.get(qidLower)?.datiCliente || {};

    const coupleName = cleanClientDisplayName(
      linkedClient?.nome || signedFallback.nome,
      linkedClient?.cognome || signedFallback.cognome,
      linkedClient?.ragione_sociale || signedFallback.ragione_sociale,
      "Coppia Sposi"
    );
    const phone =
      linkedClient?.telefono ||
      linkedClient?.cellulare ||
      signedFallback.telefono ||
      "";

    const qid = String(quote.id);
    const eventDateIso = isoDateOnly(quote.data_evento) || undefined;

    for (const rata of ledger.rate) {
      if (rata.stato === "saldata" || !rata.scadenza) continue;
      const scadenzaIso = isoDateOnly(rata.scadenza);
      if (!scadenzaIso) continue;

      const diffDays = diffDaysIso(todayIso, scadenzaIso);
      if (diffDays < -PAYMENT_PAST_RETENTION_DAYS || diffDays > PAYMENT_UPCOMING_NOTIFY_DAYS) {
        continue;
      }

      const residuoRataEuro = Math.max(0, (rata.importo_cents - rata.coperto_cents) / 100);
      if (residuoRataEuro <= 0) continue;

      const isOverdue = diffDays < 0;
      const whatsappUrl = buildPaymentReminderWhatsAppUrl({
        phone,
        clientName: coupleName,
        rataLabel: rata.label,
        amountEuro: residuoRataEuro,
        scadenzaIso,
        eventDateIso,
        isOverdue,
      });

      if (isOverdue) {
        const overdueDays = Math.abs(diffDays);
        notifications.push({
          id: `scadenza-overdue:${qid}:${rata.key}`,
          tipo: "scadenza_rata",
          titolo: "🚨 Scadenza Rata Superata",
          messaggio: `${coupleName}: ${rata.label} di € ${formatEuro(residuoRataEuro)} scaduta da ${overdueDays} ${overdueDays === 1 ? "giorno" : "giorni"}!`,
          data: scadenzaIso,
          link: `/admin/eventi/${qid}?tab=cassa`,
          badgeLabel: "Scaduta",
          badgeColor: "#b91c1c",
          badgeBg: "#fee2e2",
          priorita: "alta",
          whatsappUrl,
        });
      } else {
        const isVeryUrgent = diffDays <= 7;
        notifications.push({
          id: `scadenza-upcoming:${qid}:${rata.key}`,
          tipo: "scadenza_rata",
          titolo:
            diffDays === 0
              ? "📅 Scadenza Rata OGGI"
              : `⏳ Scadenza Rata tra ${diffDays} ${diffDays === 1 ? "giorno" : "giorni"}`,
          messaggio: `${coupleName}: ${rata.label} di € ${formatEuro(residuoRataEuro)} in scadenza il ${formatItalianDateSlash(scadenzaIso)}`,
          data: scadenzaIso,
          link: `/admin/eventi/${qid}?tab=cassa`,
          badgeLabel: isVeryUrgent ? "Urgente" : "In scadenza",
          badgeColor: isVeryUrgent ? "#c2410c" : "#d97706",
          badgeBg: isVeryUrgent ? "#ffedd5" : "#fef3c7",
          priorita: diffDays <= 15 ? "alta" : "media",
          whatsappUrl,
        });
      }
    }
  }

  return notifications;
}
