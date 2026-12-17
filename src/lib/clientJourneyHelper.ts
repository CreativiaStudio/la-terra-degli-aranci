/**
 * clientJourneyHelper.ts — Separazione deterministica tra:
 *  - tappe storiche del percorso cliente (Scadenze Opzione, opzioni decadute o già convertite)
 *    che restano sempre visibili nella `Storia del Cliente`, e
 *  - eventi effettivi / opzioni future attive mostrati nella lista Eventi (senza doppioni).
 *
 * Modulo puro (isomorfo client + server).
 */

import { isQuestionMarkUnpaidEvent } from "./gcalSmartParser";

export interface OptionClassification {
  role: "active_event" | "timeline_only";
  outcome: "confirmed" | "expired" | "active_option" | "active_reminder";
  badgeLabel: string;
  badgeColor: string;
  linkedEventDate?: string;
}

const SHORT_DATE_RE = /\b(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})\b/;

function isoDateOnly(value?: unknown): string {
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(value ?? "").trim());
  return m ? m[1] : "";
}

function diffDaysIso(aIso: string, bIso: string): number | null {
  const ta = Date.parse(`${aIso}T00:00:00Z`);
  const tb = Date.parse(`${bIso}T00:00:00Z`);
  if (!Number.isFinite(ta) || !Number.isFinite(tb)) return null;
  return Math.round((tb - ta) / 86_400_000);
}

/** Ritorna true se il record è un promemoria "Scadenza opzione ..." (non un evento in quella data). */
export function isOptionDeadlineRecord(record: any): boolean {
  if (!record || typeof record !== "object") return false;
  if (Boolean(record.is_option_deadline)) return true;
  const text = `${record.gcal_raw_summary || ""} ${record.summary || ""} ${record.titolo || ""}`;
  return /\bscad(?:enza|\.)?\s+op[zt]ion/i.test(text);
}

/**
 * Estrae una data target (es. `9.10.27` → `2027-10-09`, `14.06.26` → `2026-06-14`)
 * dal testo originale di una "Scadenza opzione ...".
 */
export function extractTargetDateFromDeadlineSummary(summary?: string | null): string | null {
  const raw = String(summary || "").trim();
  if (!raw) return null;
  const m = SHORT_DATE_RE.exec(raw);
  if (!m) return null;
  const day = Number(m[1]);
  const month = Number(m[2]);
  const yearRaw = Number(m[3]);
  const year = yearRaw < 100 ? 2000 + yearRaw : yearRaw;
  if (month < 1 || month > 12 || day < 1 || day > 31 || year < 2000 || year > 2099) {
    return null;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Ritorna true se è un evento reale confermato (mai un promemoria di scadenza opzione). */
export function isConfirmedRealEvent(record: any, isSigned: boolean): boolean {
  return Boolean((isSigned || isQuestionMarkUnpaidEvent(record)) && !isOptionDeadlineRecord(record));
}

function findMatchingConfirmedDate(
  record: any,
  confirmedQuotesForClient: any[],
  isDeadline: boolean
): string | undefined {
  const confirmedDates = (confirmedQuotesForClient || [])
    .map((c) => isoDateOnly(c?.data_evento || c?.start))
    .filter(Boolean)
    .sort();
  if (confirmedDates.length === 0) return undefined;

  const summaryText = `${record?.gcal_raw_summary || ""} ${record?.summary || ""} ${record?.titolo || ""}`;
  const targetFromSummary = isDeadline ? extractTargetDateFromDeadlineSummary(summaryText) : null;
  if (targetFromSummary) {
    // Match esatto o dentro ±7 giorni sulla data richiamata nella scadenza
    const closeMatch = confirmedDates.find((cd) => {
      const d = diffDaysIso(targetFromSummary, cd);
      return d !== null && Math.abs(d) <= 7;
    });
    if (closeMatch) return closeMatch;
  }

  const recordDate = isoDateOnly(record?.data_evento || record?.start);
  if (!isDeadline && recordDate) {
    // Opzione reale col `?` sulla data effettiva dell'evento: ±14 giorni da un evento confermato
    const sameEventWindow = confirmedDates.find((cd) => {
      const d = diffDaysIso(recordDate, cd);
      return d !== null && Math.abs(d) <= 14;
    });
    if (sameEventWindow) return sameEventWindow;
  }

  if (isDeadline && recordDate) {
    // Fallback per scadenze senza anno nel titolo (es. "Scadenza opzione 6 luglio"):
    // un solo evento confermato del cliente successivo alla scadenza opzione
    const futureAfterReminder = confirmedDates.filter((cd) => cd >= recordDate);
    if (futureAfterReminder.length === 1) {
      return futureAfterReminder[0];
    }
  }

  return undefined;
}

/**
 * Classifica ogni opzione/scadenza in modo deterministico:
 * - promemoria "Scadenza opzione ..." → sempre `timeline_only` (non crea eventi finti)
 * - opzione con `?` già convertita in evento confermato → `timeline_only` (`Opzione → Confermata`)
 * - opzione passata con `?` mai confermata → `timeline_only` (`Opzione non confermata`)
 * - opzione futura con `?` senza evento confermato → `active_event` (`Opzione`)
 */
export function classifyClientOptionQuote(
  record: any,
  confirmedQuotesForClient: any[],
  todayIso: string
): OptionClassification {
  if (isQuestionMarkUnpaidEvent(record)) {
    return {
      role: "active_event",
      outcome: "confirmed",
      badgeLabel: "Conferma senza acconto (?)",
      badgeColor: "#e58c2c",
    };
  }
  const isDeadline = isOptionDeadlineRecord(record);
  const recordDate = isoDateOnly(record?.data_evento || record?.start);
  const linkedEventDate = findMatchingConfirmedDate(
    record,
    confirmedQuotesForClient,
    isDeadline
  );

  if (linkedEventDate) {
    return {
      role: "timeline_only",
      outcome: "confirmed",
      linkedEventDate,
      badgeLabel: "Opzione → Confermata",
      badgeColor: "#15803d",
    };
  }

  if (isDeadline) {
    if (recordDate && recordDate < todayIso) {
      return {
        role: "timeline_only",
        outcome: "expired",
        badgeLabel: "Scadenza Opzione (Non confermata)",
        badgeColor: "#78716c",
      };
    }
    return {
      role: "timeline_only",
      outcome: "active_reminder",
      badgeLabel: "Scadenza Opzione",
      badgeColor: "#d97706",
    };
  }

  if (recordDate && recordDate < todayIso) {
    return {
      role: "timeline_only",
      outcome: "expired",
      badgeLabel: "Opzione non confermata",
      badgeColor: "#78716c",
    };
  }

  return {
    role: "active_event",
    outcome: "active_option",
    badgeLabel: "Opzione",
    badgeColor: "#2563eb",
  };
}
