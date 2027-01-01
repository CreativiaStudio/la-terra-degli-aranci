/**
 * optionGuard.ts — Regole pure, payload e Hard Gate anti-cancellazione per il Sistema Opzioni 7gg.
 *
 * Modulo puro (zero I/O di rete o filesystem, zero import circolari):
 *  - Isolamento totale di default (`GCAL_OPTIONS_WRITE_ENABLED=0` -> Dry-Run / Sola Lettura)
 *  - Eventuale calendario secondario di prova (`GCAL_OPTIONS_TARGET_CALENDAR_ID`)
 *  - Hard Gate invalicabile anti-cancellazione (`isSafeToDeleteAsOptionOnGCal`)
 *  - Generatore coppia eventi Google Calendar (Voce A Scadenza + Voce B Slot Evento in Viola)
 */

import { isDemoEntity } from "./demoRolePlay";

export type ManagedGCalEntityType =
  | "option"
  | "option_deadline"
  | "option_slot"
  | "contract"
  | "appointment";

export interface OptionDeleteGateInput {
  summary?: string | null;
  extendedProperties?: {
    private?: Record<string, string>;
  } | null;
  startDateIso?: string | null;
  isDemo?: boolean;
}

export interface OptionDeleteGateOptions {
  todayIso: string;
  reason: "expired" | "confirmed" | "released";
}

export interface OptionDeleteGateVerdict {
  allowed: boolean;
  reason: string;
}

const OPTION_PREFIX_RE = /^\s*(?:OPZIONE\b|Scad(?:enza|\.)?\s+op[zt]ion)/i;
const RAW_DEADLINE_PREFIX_RE = /^\s*scad(?:enza|\.)?\s+op[zt]ion[ei]?\b/i;
const PROTECTED_REAL_EVENT_WORDS_RE =
  /\b(?:matrimoni[oa]|battesim[oi]|comunion[ei]|laure[ae]|18\s*anni|diciottesim|fest[ae]|riceviment[oi]|compleann[oi]|aziend[ae]|appuntament[oi]|visit[ae]|sopralluog|definizion|assaggi|amic[oi])\b/i;

/**
 * Determina se uno slot `option_slot` (o `option_deadline`) creato dal gestionale su Google Calendar
 * è stato rinominato da Roberto in un evento reale confermato (es. "OPZIONE Elena Bianchi" ->
 * "Ricevimento prenotato semiesclusiva Elena Bianchi").
 * Condivide la stessa regola dell'Hard Gate (`OPTION_PREFIX_RE`): ogni volta che l'Hard Gate protegge
 * lo slot come evento reale, il motore inbound DEVE promuoverlo e importarlo in Supabase/Calendario.
 */
export function isPromotedRealEventFromOptionSlot(
  entityType: ManagedGCalEntityType | string | null | undefined,
  summary: string | null | undefined
): boolean {
  if (entityType !== "option_slot" && entityType !== "option_deadline") return false;
  const clean = String(summary || "").trim();
  if (!clean) return false;
  return !OPTION_PREFIX_RE.test(clean);
}

/**
 * Flag dedicato ESCLUSIVAMENTE alle opzioni: di default è `false` (Dry-Run / Sola Lettura).
 * Richiede esplicitamente `GCAL_OPTIONS_WRITE_ENABLED=1` nelle env per scrivere/cancellare opzioni su GCal.
 */
export function isGCalOptionsWriteEnabled(): boolean {
  return process.env.GCAL_OPTIONS_WRITE_ENABLED === "1";
}

/**
 * Permette di instradare le scritture opzioni su un calendario Google di prova isolato
 * impostando `GCAL_OPTIONS_TARGET_CALENDAR_ID`, lasciando intatto il calendario di Roberto.
 */
export function getGCalOptionsTargetCalendarId(fallbackCalendarId: string): string {
  const override = String(process.env.GCAL_OPTIONS_TARGET_CALENDAR_ID || "").trim();
  return override || fallbackCalendarId;
}

/**
 * Data minima di scadenza (`YYYY-MM-DD`, default `2026-12-17`) sotto la quale una
 * scadenza storica importata da Google Calendar viene storicizzata nel CRM ma
 * MAI cancellata da Google Calendar (protegge le ~57 scadenze pre-go-live).
 */
export function getGCalOptionsCleanupMinDate(): string {
  const raw = String(process.env.GCAL_OPTIONS_CLEANUP_MIN_DATE || "").trim().slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  return "2026-12-17";
}

function addDaysIsoStr(isoDate: string, days: number): string {
  const ms = Date.parse(`${isoDate.slice(0, 10)}T12:00:00Z`);
  if (!Number.isFinite(ms)) return isoDate.slice(0, 10);
  return new Date(ms + days * 86_400_000).toISOString().slice(0, 10);
}

export function formatItalianDateShort(iso?: string | null): string {
  const clean = /^(\d{4}-\d{2}-\d{2})/.exec(String(iso || "").trim())?.[1];
  if (!clean) return "";
  return `${clean.slice(8, 10)}/${clean.slice(5, 7)}/${clean.slice(0, 4)}`;
}

/**
 * HARD GATE INVALICABILE ANTI-CANCELLAZIONE:
 * Impedisce in qualsiasi circostanza che una DELETE automatica o manuale su opzioni
 * possa mai rimuovere un evento reale, un `?` (conferma senza acconto), un appuntamento
 * o un record demo dal Google Calendar di Roberto.
 */
export function isSafeToDeleteAsOptionOnGCal(
  event: OptionDeleteGateInput,
  options: OptionDeleteGateOptions
): OptionDeleteGateVerdict {
  const summary = String(event?.summary || "").trim();
  if (event?.isDemo || isDemoEntity({ summary })) {
    return { allowed: false, reason: "demo_isolated" };
  }

  // Regola Call 15/12: '?' è Conferma senza acconto (evento reale, MAI opzione)
  if (summary.startsWith("?")) {
    return { allowed: false, reason: "question_mark_confirmed_event_protected" };
  }

  const startsWithOptionPrefix = OPTION_PREFIX_RE.test(summary);

  // Se il titolo contiene parole di evento reale/visita e NON inizia esplicitamente come opzione,
  // blocca sempre (protegge anche gli slot eventualmente rinominati a mano da Roberto in "Matrimonio ...")
  if (PROTECTED_REAL_EVENT_WORDS_RE.test(summary) && !startsWithOptionPrefix) {
    return { allowed: false, reason: "protected_real_event_title" };
  }

  const priv = event?.extendedProperties?.private;
  if (
    priv?.tdaSource === "ecosistema-tda" &&
    (priv?.tdaEntityType === "option_deadline" || priv?.tdaEntityType === "option_slot")
  ) {
    if (!startsWithOptionPrefix) {
      return { allowed: false, reason: "managed_event_renamed_protected" };
    }
    return { allowed: true, reason: "managed_tda_option_tag" };
  }

  // Promemoria scritto a mano da Roberto ("Scadenza opzione ...")
  if (RAW_DEADLINE_PREFIX_RE.test(summary)) {
    if (options.reason === "confirmed" || options.reason === "released") {
      return { allowed: true, reason: "raw_option_deadline_confirmed_or_released" };
    }
    const startIso = String(event?.startDateIso || "").trim().slice(0, 10);
    const todayIso = String(options?.todayIso || "").trim().slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(startIso) && /^\d{4}-\d{2}-\d{2}$/.test(todayIso) && startIso < todayIso) {
      return { allowed: true, reason: "raw_option_deadline_expired" };
    }
    return { allowed: false, reason: "raw_option_deadline_still_active" };
  }

  return { allowed: false, reason: "missing_option_verification" };
}

export interface OptionPairPayloadSpec {
  entityType: "option_deadline" | "option_slot";
  entityId: string;
  summary: string;
  description: string;
  startDateTime: string;
  endDateTime: string;
  colorId: string;
  location: string;
  extraPrivateProps: Record<string, string>;
}

/** Costruisce la coppia collegata Scadenza Opzione (Voce A) + Data Evento (Voce B) in Viola (`colorId: "3"`). */
export function buildOptionGCalPairPayloads(params: {
  optionId: string;
  clientName: string;
  telefono?: string;
  email?: string;
  targetEventDate: string;
  expiryDate: string;
  turno?: string;
  formula?: string;
  note?: string;
}): {
  deadlinePayload: OptionPairPayloadSpec;
  slotPayload: OptionPairPayloadSpec;
} {
  const cleanOptionId = String(params.optionId || "").trim();
  const cleanName = String(params.clientName || "Cliente TDA").trim();
  const expiryIso = String(params.expiryDate || "").slice(0, 10);
  const targetIso = String(params.targetEventDate || "").slice(0, 10);
  const expiryIt = formatItalianDateShort(expiryIso) || expiryIso;
  const targetIt = formatItalianDateShort(targetIso) || targetIso;

  const formulaLabel =
    params.formula === "sala_tufo"
      ? "Sala Tufo"
      : params.formula === "sala_bianca"
        ? "Sala Bianca"
        : params.formula === "evento_in_giardino"
          ? "Giardino"
          : "Esclusiva";
  const locationKey =
    params.formula === "sala_tufo"
      ? "sala_tufo"
      : params.formula === "sala_bianca"
        ? "sala_bianca"
        : params.formula === "evento_in_giardino"
          ? "giardino"
          : "laterradegliaranci";

  const sharedPrivate = {
    tdaOptionKey: cleanOptionId,
    tdaTargetDate: targetIso,
    tdaExpiryDate: expiryIso,
    tdaManagedByTda: "true",
  };

  const descriptionLines = [
    `Opzione 7 giorni gestita da Ecosistema La Terra degli Aranci.`,
    `Data evento opzionata: ${targetIt} (${params.turno || "pranzo"} · ${formulaLabel})`,
    `Scadenza opzione: ${expiryIt}`,
    params.telefono ? `Telefono: ${params.telefono}` : "",
    params.email ? `Email: ${params.email}` : "",
    params.note ? `Note: ${params.note}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  // Voce A: all-day sulla data di scadenza (Call 23/12: nome + data evento tra parentesi + sigla sala; telefono resta in description)
  const turnoLowerForSigla = String(params.turno || "pranzo").toLowerCase();
  const hallSiglaForTitle =
    params.formula === "sala_bianca"
      ? turnoLowerForSigla === "cena"
        ? "SBC"
        : "SBP"
      : params.formula === "sala_tufo"
        ? turnoLowerForSigla === "cena"
          ? "STC"
          : "STP"
        : params.formula === "evento_in_giardino"
          ? "GIARD"
          : "";
  const deadlinePayload: OptionPairPayloadSpec = {
    entityType: "option_deadline",
    entityId: cleanOptionId,
    summary: `Scadenza opzione ${cleanName} (${targetIt})${hallSiglaForTitle ? ` ${hallSiglaForTitle}` : ""}`,
    description: descriptionLines,
    startDateTime: expiryIso,
    endDateTime: addDaysIsoStr(expiryIso, 1),
    colorId: "3", // Viola (Grape) su Google Calendar
    location: locationKey,
    extraPrivateProps: { ...sharedPrivate },
  };

  // Voce B: slot occupato sulla data evento (MAI con prefisso '?')
  const turnoLower = String(params.turno || "pranzo").toLowerCase();
  const slotStart =
    turnoLower === "cena"
      ? `${targetIso}T19:00:00+01:00`
      : turnoLower === "intera_giornata"
        ? targetIso
        : `${targetIso}T12:00:00+01:00`;
  const slotEnd =
    turnoLower === "cena"
      ? `${targetIso}T23:30:00+01:00`
      : turnoLower === "intera_giornata"
        ? addDaysIsoStr(targetIso, 1)
        : `${targetIso}T17:30:00+01:00`;

  const slotPayload: OptionPairPayloadSpec = {
    entityType: "option_slot",
    entityId: cleanOptionId,
    summary: `OPZIONE ${cleanName} (scade il ${expiryIt}) · ${formulaLabel}`,
    description: descriptionLines,
    startDateTime: slotStart,
    endDateTime: slotEnd,
    colorId: "3", // Viola (Grape) su Google Calendar
    location: locationKey,
    extraPrivateProps: { ...sharedPrivate },
  };

  return { deadlinePayload, slotPayload };
}
