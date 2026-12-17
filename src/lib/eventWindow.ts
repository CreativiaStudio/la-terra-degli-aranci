export const EDIT_WINDOW_CUTOFF_DAYS = 10;

export type EventFreezeStatusLabel = "provvisorio" | "definitivo" | "concluso";

export interface EventFreezeStatus {
  isFrozen: boolean;
  isPast: boolean;
  daysLeft: number | null;
  freezeDateIso: string | null;
  cutoffDays: number;
  statusLabel: EventFreezeStatusLabel;
}

/** Parsing deterministico UTC a mezzanotte per evitare qualsiasi drift di fuso orario. */
function parseIsoDateUtcMs(raw?: Date | string | null): { ms: number; iso: string } | null {
  if (raw instanceof Date) {
    if (Number.isNaN(raw.getTime())) return null;
    const y = raw.getUTCFullYear();
    const m = String(raw.getUTCMonth() + 1).padStart(2, "0");
    const d = String(raw.getUTCDate()).padStart(2, "0");
    const iso = `${y}-${m}-${d}`;
    return { ms: Date.UTC(y, raw.getUTCMonth(), Number(d)), iso };
  }
  const str = String(raw ?? "").trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(str);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const ms = Date.UTC(y, m - 1, d);
  const check = new Date(ms);
  if (
    check.getUTCFullYear() !== y ||
    check.getUTCMonth() !== m - 1 ||
    check.getUTCDate() !== d
  ) {
    return null;
  }
  return { ms, iso: `${match[1]}-${match[2]}-${match[3]}` };
}

/** Numero intero di giorni solari mancanti alla data dell'evento (`null` se data assente/invalida). */
export function getDaysUntilEvent(
  dataEvento?: string | null,
  referenceDate: Date | string = new Date()
): number | null {
  const eventParsed = parseIsoDateUtcMs(dataEvento);
  const refParsed = parseIsoDateUtcMs(referenceDate);
  if (!eventParsed || !refParsed) return null;
  return Math.round((eventParsed.ms - refParsed.ms) / 86_400_000);
}

/** Restituisce la data esatta (`YYYY-MM-DD`) in cui scatta il blocco automatico a `-10 giorni`. */
export function getFreezeDateIso(dataEvento?: string | null): string | null {
  const eventParsed = parseIsoDateUtcMs(dataEvento);
  if (!eventParsed) return null;
  return new Date(eventParsed.ms - EDIT_WINDOW_CUTOFF_DAYS * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

/**
 * Calcola lo stato del congelamento `-10 giorni`:
 * - `< 0` giorni: evento concluso (congelato, storico)
 * - `0..9` giorni: definitivo e congelato per ordini cucina/fornitori
 * - `>= 10` giorni o senza data: modificabile previa approvazione Direzione + Allegato B
 */
export function getEventFreezeStatus(
  dataEvento?: string | null,
  referenceDate: Date | string = new Date()
): EventFreezeStatus {
  const daysLeft = getDaysUntilEvent(dataEvento, referenceDate);
  const freezeDateIso = getFreezeDateIso(dataEvento);

  if (daysLeft === null) {
    return {
      isFrozen: false,
      isPast: false,
      daysLeft: null,
      freezeDateIso: null,
      cutoffDays: EDIT_WINDOW_CUTOFF_DAYS,
      statusLabel: "provvisorio",
    };
  }

  if (daysLeft < 0) {
    return {
      isFrozen: true,
      isPast: true,
      daysLeft,
      freezeDateIso,
      cutoffDays: EDIT_WINDOW_CUTOFF_DAYS,
      statusLabel: "concluso",
    };
  }

  if (daysLeft < EDIT_WINDOW_CUTOFF_DAYS) {
    return {
      isFrozen: true,
      isPast: false,
      daysLeft,
      freezeDateIso,
      cutoffDays: EDIT_WINDOW_CUTOFF_DAYS,
      statusLabel: "definitivo",
    };
  }

  return {
    isFrozen: false,
    isPast: false,
    daysLeft,
    freezeDateIso,
    cutoffDays: EDIT_WINDOW_CUTOFF_DAYS,
    statusLabel: "provvisorio",
  };
}

/**
 * I servizi di un contratto firmato possono essere modificati solo fino a
 * EDIT_WINDOW_CUTOFF_DAYS giorni prima della data dell'evento. Blocco assoluto,
 * valido sia per il cliente che per l'admin: va richiamata sia lato UI (gating)
 * sia dentro le server action (unica vera fonte di enforcement).
 */
export function isWithinEditableWindow(
  dataEvento?: string | null,
  referenceDate: Date | string = new Date()
): boolean {
  return !getEventFreezeStatus(dataEvento, referenceDate).isFrozen;
}
