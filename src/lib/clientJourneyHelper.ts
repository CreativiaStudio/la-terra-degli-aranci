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
const ITALIAN_MONTHS: Record<string, number> = {
  gen: 1,
  gennaio: 1,
  feb: 2,
  febbraio: 2,
  mar: 3,
  marzo: 3,
  apr: 4,
  aprile: 4,
  mag: 5,
  maggio: 5,
  giu: 6,
  giugno: 6,
  lug: 7,
  luglio: 7,
  ago: 8,
  agosto: 8,
  set: 9,
  sett: 9,
  settembre: 9,
  ott: 10,
  ottobre: 10,
  nov: 11,
  novembre: 11,
  dic: 12,
  dicembre: 12,
};
const IT_MONTH_WITH_YEAR_RE =
  /\b(\d{1,2})[°º]?\s+(gennaio|gen|febbraio|feb|marzo|mar|aprile|apr|maggio|mag|giugno|giu|luglio|lug|agosto|ago|settembre|sett|set|ottobre|ott|novembre|nov|dicembre|dic)\.?\s+(\d{2,4})\b/i;
const IT_MONTH_NO_YEAR_RE =
  /\b(\d{1,2})[°º]?\s+(gennaio|gen|febbraio|feb|marzo|mar|aprile|apr|maggio|mag|giugno|giu|luglio|lug|agosto|ago|settembre|sett|set|ottobre|ott|novembre|nov|dicembre|dic)\.?(?!\s+\d)\b/i;
const PHONE_NOISE_RE = /(?:\+?39[\s.-]?)?3\d{2}[\s.-]?\d{6,7}/g;

function validUtcIsoDate(year: number, month: number, day: number): string | null {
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
 * Estrae una data target (`YYYY-MM-DD`) dal testo originale di una "Scadenza opzione ...".
 * Supporta formati numerici (`9.10.27`, `15/07/2027`, `14-06-26`) e testuali italiani
 * con o senza anno (`15 luglio 27`, `15 luglio 2027`, `15 lug 27`, `1° maggio 2027`, `6 luglio`).
 */
export function extractTargetDateFromDeadlineSummary(
  summary?: string | null,
  referenceDateIso?: string | null
): string | null {
  const raw = String(summary || "").trim();
  if (!raw) return null;

  const cleaned = raw.replace(PHONE_NOISE_RE, " ");
  const refIso = isoDateOnly(referenceDateIso) || new Date().toISOString().slice(0, 10);
  const refYear = Number(refIso.slice(0, 4)) || new Date().getUTCFullYear();

  const segments: string[] = [];
  const afterKw = /(?:per\s+data|data\s+evento|evento\s+del|evento|per\s+il)\s+(.+)$/i.exec(cleaned);
  if (afterKw?.[1]) segments.push(afterKw[1]);
  const afterDel = /\bdel\s+(.+)$/i.exec(cleaned);
  if (afterDel?.[1] && afterDel[1] !== afterKw?.[1]) segments.push(afterDel[1]);
  segments.push(cleaned);

  for (const seg of segments) {
    const numMatch = SHORT_DATE_RE.exec(seg);
    if (numMatch) {
      const day = Number(numMatch[1]);
      const month = Number(numMatch[2]);
      const yearRaw = Number(numMatch[3]);
      const year = yearRaw < 100 ? 2000 + yearRaw : yearRaw;
      const iso = validUtcIsoDate(year, month, day);
      if (iso) return iso;
    }

    const itYearMatch = IT_MONTH_WITH_YEAR_RE.exec(seg);
    if (itYearMatch) {
      const day = Number(itYearMatch[1]);
      const month = ITALIAN_MONTHS[itYearMatch[2].toLowerCase()];
      const yearRaw = Number(itYearMatch[3]);
      const year = yearRaw < 100 ? 2000 + yearRaw : yearRaw;
      if (month) {
        const iso = validUtcIsoDate(year, month, day);
        if (iso) return iso;
      }
    }

    const itNoYearMatch = IT_MONTH_NO_YEAR_RE.exec(seg);
    if (itNoYearMatch) {
      const day = Number(itNoYearMatch[1]);
      const month = ITALIAN_MONTHS[itNoYearMatch[2].toLowerCase()];
      if (month) {
        const sameYearIso = validUtcIsoDate(refYear, month, day);
        if (sameYearIso && sameYearIso >= refIso) return sameYearIso;
        const nextYearIso = validUtcIsoDate(refYear + 1, month, day);
        if (nextYearIso) return nextYearIso;
        if (month === 2 && day === 29) {
          for (let offset = 1; offset <= 8; offset += 1) {
            const leapIso = validUtcIsoDate(refYear + offset, 2, 29);
            if (leapIso && leapIso >= refIso) return leapIso;
          }
        }
      }
    }
  }

  return null;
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
