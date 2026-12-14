/**
 * optionExpiryAlerts.ts — Rilevazione deterministica delle opzioni in scadenza o scadute (regola 7 giorni).
 *
 * Modulo puro (zero I/O di rete o filesystem): incrocia:
 *  - promemoria espliciti "Scadenza opzione ..." su Google Calendar (`is_option_deadline`)
 *  - opzioni verbali "?" future senza "Scadenza opzione" collegata (`baseDate + 7 giorni`)
 *  - opzioni rapide locali del gestionale (`quick_calendar_options`)
 * escludendo automaticamente ogni cliente che ha già confermato quell'evento.
 */

import {
  classifyClientOptionQuote,
  extractTargetDateFromDeadlineSummary,
  isOptionDeadlineRecord,
} from "./clientJourneyHelper";

export const OPTION_DEFAULT_DAYS = 7;
const UPCOMING_NOTIFY_DAYS = 3;
export const PAST_DEADLINE_WINDOW_DAYS = 60; // 2 mesi di visibilità attiva in campanella
export const PAST_VERBAL_WINDOW_DAYS = 60; // 2 mesi di visibilità attiva per opzioni "?"
const MAX_OPTION_ALERTS = 15;

export interface OptionAlertGCalInput {
  id?: string;
  gcal_id?: string;
  client_id?: string | null;
  summary?: string | null;
  start_at?: string | null;
  is_verbal_confirmation?: boolean | null;
  is_option_deadline?: boolean | null;
  client_nome?: string | null;
  client_cognome?: string | null;
  client_telefono?: string | null;
  location?: string | null;
  gcal_updated_at?: string | null;
  imported_at?: string | null;
  created_at?: string | null;
}

export interface OptionAlertQuickInput {
  quoteId: string;
  clientId?: string;
  nome: string;
  telefono?: string;
  data_evento: string;
  scadenza?: string;
  created_at?: string;
  location?: string;
}

export interface OptionAlertNotificationItem {
  id: string;
  tipo: "scadenza_opzione";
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

function isoDateOnly(value?: unknown): string {
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(value ?? "").trim());
  return m ? m[1] : "";
}

function addDaysIso(baseIso: string, days: number): string {
  const ms = Date.parse(`${baseIso}T12:00:00Z`);
  if (!Number.isFinite(ms)) return baseIso;
  return new Date(ms + days * 86_400_000).toISOString().slice(0, 10);
}

function diffDaysIso(fromIso: string, toIso: string): number {
  const a = Date.parse(`${fromIso}T00:00:00Z`);
  const b = Date.parse(`${toIso}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.round((b - a) / 86_400_000);
}

function formatItalianDate(iso?: string): string {
  const clean = isoDateOnly(iso);
  if (!clean) return "";
  return `${clean.slice(8, 10)}/${clean.slice(5, 7)}/${clean.slice(0, 4)}`;
}

/** Normalizza telefono IT/internazionale per link `https://wa.me/...`. */
export function normalizeWhatsAppDigits(rawPhone?: string | null): string {
  let digits = String(rawPhone ?? "").replace(/\D+/g, "");
  if (!digits) return "";
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.length === 10 && digits.startsWith("3")) {
    digits = `39${digits}`;
  }
  if (digits.length < 8) return "";
  return digits;
}

/** Costruisce il link WhatsApp 1-click per ricontattare il cliente a opzione scaduta/in scadenza. */
export function buildOptionFollowUpWhatsAppUrl(
  phone?: string | null,
  clientName?: string | null,
  eventDateIso?: string | null,
  isExpired = true
): string | undefined {
  const digits = normalizeWhatsAppDigits(phone);
  if (!digits) return undefined;
  const cleanName = String(clientName || "").trim();
  const greeting =
    cleanName && !/cliente da definire|da definire/i.test(cleanName)
      ? `Gentile ${cleanName}`
      : "Gentile cliente";
  const datePart = eventDateIso ? ` per l'evento del ${formatItalianDate(eventDateIso)}` : "";
  const statusPhrase = isExpired
    ? "i 7 giorni di opzione sono terminati"
    : "l'opzione sta per scadere";
  const text = `${greeting}, ti scriviamo da La Terra degli Aranci in merito alla tua opzione${datePart}: ${statusPhrase}. Desideri confermare la prenotazione o preferisci liberare la data? Grazie, Roberto Sola`;
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

function buildDisplayName(nome?: string | null, cognome?: string | null, rawSummary?: string | null): string {
  const joined = [nome, cognome].map((s) => String(s || "").trim()).filter(Boolean).join(" ").trim();
  if (joined && !/^(cliente da definire|cliente)$/i.test(joined)) return joined;
  const cleanedSummary = String(rawSummary || "")
    .replace(/^\?+\s*/g, "")
    .replace(/^scad(?:enza|\.)?\s+op[zt]ion[ei]?\s*/i, "")
    .replace(/\b(?:\+?39[\s-]?)?3\d{2}[\s.-]?\d{6,7}\b/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return cleanedSummary ? cleanedSummary.slice(0, 60) : "Cliente TDA";
}

function buildTargetLink(clientId?: string | null, targetEventIso?: string | null, fallbackIso?: string | null): string {
  const cid = String(clientId || "").trim();
  if (cid) return `/admin/clienti/${encodeURIComponent(cid)}`;
  const monthIso = (isoDateOnly(targetEventIso) || isoDateOnly(fallbackIso) || "").slice(0, 7);
  return monthIso ? `/admin/calendario?month=${monthIso}` : "/admin/calendario";
}

export function buildOptionExpiryNotifications(params: {
  gcalOptions?: OptionAlertGCalInput[];
  quickOptions?: OptionAlertQuickInput[];
  confirmedQuotes?: Array<{ client_id?: string | null; data_evento?: string | null; status?: string | null; is_option_deadline?: boolean | null }>;
  todayIso?: string;
}): OptionAlertNotificationItem[] {
  const todayIso = isoDateOnly(params.todayIso) || new Date().toISOString().slice(0, 10);
  const gcalOptions = Array.isArray(params.gcalOptions) ? params.gcalOptions : [];
  const quickOptions = Array.isArray(params.quickOptions) ? params.quickOptions : [];
  const confirmedQuotes = Array.isArray(params.confirmedQuotes) ? params.confirmedQuotes : [];

  // Indicizza conferme per client_id così escludiamo subito le opzioni già confermate
  const confirmedByClient = new Map<string, typeof confirmedQuotes>();
  for (const cq of confirmedQuotes) {
    if (!cq || cq.is_option_deadline) continue;
    const cid = String(cq.client_id || "").trim();
    if (!cid) continue;
    const bucket = confirmedByClient.get(cid);
    if (bucket) bucket.push(cq);
    else confirmedByClient.set(cid, [cq]);
  }

  // Clienti che hanno già un promemoria esplicito "Scadenza opzione"
  const clientsWithExplicitDeadline = new Set<string>();
  const deadlineRows: OptionAlertGCalInput[] = [];
  const verbalRows: OptionAlertGCalInput[] = [];

  for (const row of gcalOptions) {
    if (!row) continue;
    const isDeadline = Boolean(row.is_option_deadline || isOptionDeadlineRecord(row));
    if (isDeadline) {
      deadlineRows.push(row);
      const cid = String(row.client_id || "").trim();
      if (cid) clientsWithExplicitDeadline.add(cid);
    } else if (row.is_verbal_confirmation || /^\s*\?/.test(String(row.summary || ""))) {
      verbalRows.push(row);
    }
  }

  interface InternalCandidate {
    urgencyRank: number;
    sortKey: string;
    dedupKey: string;
    item: OptionAlertNotificationItem;
  }

  const candidates: InternalCandidate[] = [];
  const seenDedup = new Set<string>();

  const pushCandidate = (cand: InternalCandidate) => {
    if (seenDedup.has(cand.dedupKey)) return;
    seenDedup.add(cand.dedupKey);
    candidates.push(cand);
  };

  /* A) Promemoria espliciti "Scadenza opzione ..." su Google Calendar ----- */
  for (const d of deadlineRows) {
    const expiryIso = isoDateOnly(d.start_at);
    if (!expiryIso) continue;

    const cid = String(d.client_id || "").trim();
    const targetEventIso = extractTargetDateFromDeadlineSummary(d.summary) || "";
    if (targetEventIso && targetEventIso < todayIso) continue;

    if (cid && confirmedByClient.has(cid)) {
      const cls = classifyClientOptionQuote(
        {
          is_option_deadline: true,
          data_evento: expiryIso,
          gcal_raw_summary: d.summary || "",
        },
        confirmedByClient.get(cid) || [],
        todayIso
      );
      if (cls.outcome === "confirmed") continue;
    }

    const diffDays = diffDaysIso(todayIso, expiryIso);
    if (diffDays < -PAST_DEADLINE_WINDOW_DAYS || diffDays > UPCOMING_NOTIFY_DAYS) continue;

    const clientLabel = buildDisplayName(d.client_nome, d.client_cognome, d.summary);
    const isExpired = diffDays < 0;
    const daysOverdue = Math.abs(diffDays);
    const eventLabel = targetEventIso ? ` (evento ${formatItalianDate(targetEventIso)})` : "";
    const locLabel = d.location === "villa_pagodina" ? " · Villa Pagodina" : "";

    const titolo = isExpired
      ? "⚠️ Opzione scaduta"
      : diffDays === 0
        ? "⏳ Opzione in scadenza OGGI"
        : `⏳ Opzione in scadenza tra ${diffDays} ${diffDays === 1 ? "giorno" : "giorni"}`;

    const messaggio = isExpired
      ? `${clientLabel}${eventLabel}${locLabel} — scaduta da ${daysOverdue} ${daysOverdue === 1 ? "giorno" : "giorni"}. Contatta il cliente per confermare o liberare la data.`
      : `${clientLabel}${eventLabel}${locLabel} — ${diffDays === 0 ? "scade oggi" : `scade il ${formatItalianDate(expiryIso)}`}. Verifica con il cliente.`;

    const keyId = String(d.gcal_id || d.id || `${cid}-${expiryIso}`);
    pushCandidate({
      urgencyRank: isExpired ? 0 : diffDays === 0 ? 1 : 2,
      sortKey: expiryIso,
      dedupKey: cid ? `deadline:${cid}:${targetEventIso || expiryIso}` : `deadline:${keyId}`,
      item: {
        id: `option-deadline:${keyId}`,
        tipo: "scadenza_opzione",
        titolo,
        messaggio,
        data: `${expiryIso}T09:00:00.000Z`,
        link: buildTargetLink(cid, targetEventIso, expiryIso),
        badgeLabel: isExpired ? "Opzione scaduta" : diffDays === 0 ? "Scade oggi" : "In scadenza",
        badgeColor: isExpired ? "#b91c1c" : "#b45309",
        badgeBg: isExpired ? "#fee2e2" : "#fef9c3",
        priorita: isExpired || diffDays === 0 ? "alta" : "media",
        whatsappUrl: buildOptionFollowUpWhatsAppUrl(
          d.client_telefono,
          clientLabel,
          targetEventIso || undefined,
          isExpired
        ),
      },
    });
  }

  /* B) Opzioni verbali "?" future senza "Scadenza opzione" collegata ---- */
  for (const v of verbalRows) {
    const eventIso = isoDateOnly(v.start_at);
    if (!eventIso || eventIso < todayIso) continue;

    const cid = String(v.client_id || "").trim();
    if (cid && clientsWithExplicitDeadline.has(cid)) continue;

    if (cid && confirmedByClient.has(cid)) {
      const cls = classifyClientOptionQuote(
        {
          is_option_deadline: false,
          status: "opzione",
          data_evento: eventIso,
          gcal_raw_summary: v.summary || "",
        },
        confirmedByClient.get(cid) || [],
        todayIso
      );
      if (cls.outcome === "confirmed") continue;
    }

    const baseDateIso =
      isoDateOnly(v.gcal_updated_at) ||
      isoDateOnly(v.created_at) ||
      isoDateOnly(v.imported_at);
    if (!baseDateIso) continue;

    const expiryIso = addDaysIso(baseDateIso, OPTION_DEFAULT_DAYS);
    const diffDays = diffDaysIso(todayIso, expiryIso);
    if (diffDays < -PAST_VERBAL_WINDOW_DAYS || diffDays > UPCOMING_NOTIFY_DAYS) continue;

    const clientLabel = buildDisplayName(v.client_nome, v.client_cognome, v.summary);
    const isExpired = diffDays < 0;
    const daysSinceInsert = Math.max(OPTION_DEFAULT_DAYS, diffDaysIso(baseDateIso, todayIso));
    const locLabel = v.location === "villa_pagodina" ? " · Villa Pagodina" : "";

    const titolo = isExpired
      ? "⚠️ Opzione (?) scaduta (7gg)"
      : diffDays === 0
        ? "⏳ Opzione (?) in scadenza OGGI"
        : `⏳ Opzione (?) in scadenza tra ${diffDays} ${diffDays === 1 ? "giorno" : "giorni"}`;

    const messaggio = isExpired
      ? `${clientLabel} — evento del ${formatItalianDate(eventIso)}${locLabel} (aperta da ${daysSinceInsert} gg su GCal). Chiedi conferma o libera la data.`
      : `${clientLabel} — evento del ${formatItalianDate(eventIso)}${locLabel} (scadenza 7gg: ${formatItalianDate(expiryIso)}).`;

    const keyId = String(v.gcal_id || v.id || `${cid}-${eventIso}`);
    pushCandidate({
      urgencyRank: isExpired ? 0 : diffDays === 0 ? 1 : 2,
      sortKey: expiryIso,
      dedupKey: cid ? `verbal:${cid}:${eventIso}` : `verbal:${keyId}`,
      item: {
        id: `option-verbal:${keyId}`,
        tipo: "scadenza_opzione",
        titolo,
        messaggio,
        data: `${expiryIso}T09:00:00.000Z`,
        link: buildTargetLink(cid, eventIso, eventIso),
        badgeLabel: isExpired ? "Opzione scaduta" : diffDays === 0 ? "Scade oggi" : "In scadenza",
        badgeColor: isExpired ? "#b91c1c" : "#b45309",
        badgeBg: isExpired ? "#fee2e2" : "#fef9c3",
        priorita: isExpired || diffDays === 0 ? "alta" : "media",
        whatsappUrl: buildOptionFollowUpWhatsAppUrl(
          v.client_telefono,
          clientLabel,
          eventIso,
          isExpired
        ),
      },
    });
  }

  /* C) Opzioni rapide create localmente nel gestionale ------------------ */
  for (const qo of quickOptions) {
    if (!qo || !qo.quoteId) continue;
    const eventIso = isoDateOnly(qo.data_evento);
    if (eventIso && eventIso < todayIso) continue;

    const expiryIso =
      isoDateOnly(qo.scadenza) ||
      (isoDateOnly(qo.created_at) ? addDaysIso(isoDateOnly(qo.created_at), OPTION_DEFAULT_DAYS) : "");
    if (!expiryIso) continue;

    const diffDays = diffDaysIso(todayIso, expiryIso);
    if (diffDays < -PAST_DEADLINE_WINDOW_DAYS || diffDays > UPCOMING_NOTIFY_DAYS) continue;

    const isExpired = diffDays < 0;
    const titolo = isExpired
      ? "⚠️ Opzione 7gg scaduta"
      : diffDays === 0
        ? "⏳ Opzione 7gg in scadenza OGGI"
        : `⏳ Opzione 7gg in scadenza tra ${diffDays} ${diffDays === 1 ? "giorno" : "giorni"}`;

    const messaggio = isExpired
      ? `${qo.nome} (evento ${formatItalianDate(eventIso)}) — scaduta da ${Math.abs(diffDays)} gg. Contatta il cliente per confermare o liberare la data.`
      : `${qo.nome} (evento ${formatItalianDate(eventIso)}) — ${diffDays === 0 ? "scade oggi" : `scade il ${formatItalianDate(expiryIso)}`}.`;

    pushCandidate({
      urgencyRank: isExpired ? 0 : diffDays === 0 ? 1 : 2,
      sortKey: expiryIso,
      dedupKey: `quick:${qo.quoteId}`,
      item: {
        id: `option-quick:${qo.quoteId}`,
        tipo: "scadenza_opzione",
        titolo,
        messaggio,
        data: `${expiryIso}T09:00:00.000Z`,
        link: buildTargetLink(qo.clientId, eventIso, expiryIso),
        badgeLabel: isExpired ? "Opzione scaduta" : diffDays === 0 ? "Scade oggi" : "In scadenza",
        badgeColor: isExpired ? "#b91c1c" : "#b45309",
        badgeBg: isExpired ? "#fee2e2" : "#fef9c3",
        priorita: isExpired || diffDays === 0 ? "alta" : "media",
        whatsappUrl: buildOptionFollowUpWhatsAppUrl(
          qo.telefono,
          qo.nome,
          eventIso || undefined,
          isExpired
        ),
      },
    });
  }

  // Ordina dando priorità alle scadenze più recenti/imminenti (e WhatsApp disponibile), limitando a MAX_OPTION_ALERTS
  candidates.sort((a, b) => {
    const byDate = b.sortKey.localeCompare(a.sortKey);
    if (byDate !== 0) return byDate;
    return a.urgencyRank - b.urgencyRank;
  });

  return candidates.slice(0, MAX_OPTION_ALERTS).map((c) => c.item);
}
