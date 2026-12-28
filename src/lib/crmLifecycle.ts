/**
 * crmLifecycle.ts — Classificazione pura e deterministica del percorso di un cliente nel CRM.
 * Modulo isomorfo (client + server), senza dipendenze `fs` o DB.
 *
 * Permette di distinguere subito:
 *  - evento_attivo: evento confermato/in lavorazione operativa (futuro o in regia)
 *  - contratto: contratto emesso/in firma/firmato/convertito
 *  - opzione: data bloccata con opzione attiva
 *  - solo_preventivo: preventivo creato/inviato/accettato non ancora trasformato in contratto
 *  - solo_appuntamento: visita/appuntamento prenotato senza preventivo né contratto
 *  - storico: evento passato già svolto
 *  - lead: contatto registrato in attesa del primo passo
 */

import { isOptionDeadlineRecord } from "./clientJourneyHelper";

export type CrmLifecyclePhase =
  | "evento_attivo"
  | "contratto"
  | "opzione"
  | "solo_preventivo"
  | "solo_appuntamento"
  | "storico"
  | "lead";

export interface CrmLifecycleEventLike {
  isAppointment?: boolean;
  stage?: string;
  data?: string | null;
}

export interface CrmLifecycleQuoteLike {
  status?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  is_option_deadline?: boolean;
  gcal_raw_summary?: string | null;
  summary?: string | null;
  titolo?: string | null;
}

export interface CrmLifecycleInput {
  today: string;
  createdAt?: string | null;
  updatedAt?: string | null;
  tags?: string[];
  hasSignedContract: boolean;
  eventi: CrmLifecycleEventLike[];
  quotes: CrmLifecycleQuoteLike[];
  appointmentsCount?: number;
}

export interface CrmLifecycleSummary {
  primaryPhase: CrmLifecyclePhase;
  phaseLabel: string;
  phaseBg: string;
  phaseColor: string;
  phaseBorder: string;
  hasContract: boolean;
  hasEventoAttivo: boolean;
  hasOpzione: boolean;
  hasPreventivo: boolean;
  isSoloPreventivo: boolean;
  hasAppuntamento: boolean;
  isSoloAppuntamento: boolean;
  hasStoricoSvolto: boolean;
  daysInactive: number | null;
  isStaleCleanupCandidate: boolean;
}

const PREVENTIVO_QUOTE_STATUSES = new Set([
  "bozza_visita",
  "bozza",
  "inviato",
  "accettato",
]);

const CONTRACT_QUOTE_STATUSES = new Set(["firmato", "convertito"]);
const CONTRACT_EVENT_STAGES = new Set(["in_firma", "confermato", "in_regia", "svolto"]);
const PREVENTIVO_TAG_RE = /^preventivo(\s*2026)?$/i;

const PHASE_STYLES: Record<
  CrmLifecyclePhase,
  { label: string; bg: string; color: string; border: string }
> = {
  evento_attivo: {
    label: "🎉 Evento Attivo",
    bg: "#f3e8ff",
    color: "#6d28d9",
    border: "#d8b4fe",
  },
  contratto: {
    label: "✍️ Contratto",
    bg: "#dcfce7",
    color: "#15803d",
    border: "#86efac",
  },
  opzione: {
    label: "⏳ Opzione",
    bg: "#ede9fe",
    color: "#5b21b6",
    border: "#c4b5fd",
  },
  solo_preventivo: {
    label: "📋 Solo Preventivo",
    bg: "#ecfeff",
    color: "#0e7490",
    border: "#a5f3fc",
  },
  solo_appuntamento: {
    label: "📅 Prenotato / Visita",
    bg: "#eff6ff",
    color: "#1d4ed8",
    border: "#bfdbfe",
  },
  storico: {
    label: "🏛️ Storico",
    bg: "#f0fdfa",
    color: "#0f766e",
    border: "#99f6e4",
  },
  lead: {
    label: "🌿 Lead",
    bg: "#fff7ed",
    color: "#c2410c",
    border: "#fed7aa",
  },
};

function onlyDate(value: unknown): string {
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(String(value ?? "").trim());
  return match ? match[1] : "";
}

function toUtcMs(dateIso: string): number | null {
  const d = onlyDate(dateIso);
  if (!d) return null;
  const ms = Date.parse(`${d}T00:00:00Z`);
  return Number.isFinite(ms) ? ms : null;
}

export function classifyClientLifecycle(input: CrmLifecycleInput): CrmLifecycleSummary {
  const today = onlyDate(input.today) || new Date().toISOString().slice(0, 10);
  const todayMs = toUtcMs(today) ?? Date.now();
  const eventi = Array.isArray(input.eventi) ? input.eventi : [];
  const quotes = Array.isArray(input.quotes) ? input.quotes : [];
  const tags = Array.isArray(input.tags) ? input.tags : [];

  const hasEventoAttivo = eventi.some(
    (e) =>
      !e.isAppointment &&
      (e.stage === "in_regia" || (e.stage === "confermato" && (!e.data || onlyDate(e.data) >= today)))
  );

  const hasStoricoSvolto = eventi.some((e) => !e.isAppointment && e.stage === "svolto");

  const hasContract =
    Boolean(input.hasSignedContract) ||
    quotes.some((q) => CONTRACT_QUOTE_STATUSES.has(String(q?.status || "").toLowerCase())) ||
    eventi.some((e) => !e.isAppointment && CONTRACT_EVENT_STAGES.has(String(e.stage || "")));

  const hasOpzione =
    eventi.some((e) => !e.isAppointment && e.stage === "opzione") ||
    quotes.some(
      (q) =>
        String(q?.status || "").toLowerCase() === "opzione" &&
        !isOptionDeadlineRecord(q)
    );

  const hasPreventivo =
    quotes.some((q) => PREVENTIVO_QUOTE_STATUSES.has(String(q?.status || "").toLowerCase())) ||
    eventi.some((e) => !e.isAppointment && e.stage === "preventivo") ||
    (!hasContract && tags.some((t) => PREVENTIVO_TAG_RE.test(String(t || "").trim())));

  const isSoloPreventivo = hasPreventivo && !hasContract && !hasOpzione;

  const hasAppuntamento =
    eventi.some((e) => Boolean(e.isAppointment) || e.stage === "visita") ||
    Number(input.appointmentsCount || 0) > 0;

  const isSoloAppuntamento = hasAppuntamento && !hasContract && !hasOpzione && !hasPreventivo;

  const hasFutureDate = eventi.some((e) => {
    const d = onlyDate(e.data);
    return Boolean(d && d >= today);
  });

  // Ultima interazione nota (escludendo date future, già protette da hasFutureDate)
  const pastActivityMs: number[] = [];
  for (const raw of [input.updatedAt, input.createdAt]) {
    const ms = toUtcMs(String(raw || ""));
    if (ms !== null && ms <= todayMs) pastActivityMs.push(ms);
  }
  for (const q of quotes) {
    for (const raw of [q?.updated_at, q?.created_at]) {
      const ms = toUtcMs(String(raw || ""));
      if (ms !== null && ms <= todayMs) pastActivityMs.push(ms);
    }
  }
  for (const ev of eventi) {
    const ms = toUtcMs(String(ev?.data || ""));
    if (ms !== null && ms <= todayMs) pastActivityMs.push(ms);
  }

  const lastActivityMs = pastActivityMs.length > 0 ? Math.max(...pastActivityMs) : null;
  const daysInactive =
    lastActivityMs !== null ? Math.max(0, Math.floor((todayMs - lastActivityMs) / 86_400_000)) : null;

  const isEventiImported = tags.some(
    (t) => String(t || "").trim().toLowerCase() === "eventi imported"
  );

  const isStaleCleanupCandidate =
    !hasContract &&
    !hasOpzione &&
    !hasEventoAttivo &&
    !hasFutureDate &&
    !isEventiImported &&
    daysInactive !== null &&
    daysInactive >= 90;

  let primaryPhase: CrmLifecyclePhase = "lead";
  if (hasEventoAttivo) primaryPhase = "evento_attivo";
  else if (hasContract && !hasStoricoSvolto) primaryPhase = "contratto";
  else if (hasContract && hasStoricoSvolto && eventi.some((e) => !e.isAppointment && e.stage === "in_firma")) primaryPhase = "contratto";
  else if (hasOpzione) primaryPhase = "opzione";
  else if (isSoloPreventivo) primaryPhase = "solo_preventivo";
  else if (isSoloAppuntamento) primaryPhase = "solo_appuntamento";
  else if (hasStoricoSvolto) primaryPhase = "storico";
  else if (hasContract) primaryPhase = "contratto";

  const style = PHASE_STYLES[primaryPhase];

  return {
    primaryPhase,
    phaseLabel: style.label,
    phaseBg: style.bg,
    phaseColor: style.color,
    phaseBorder: style.border,
    hasContract,
    hasEventoAttivo,
    hasOpzione,
    hasPreventivo,
    isSoloPreventivo,
    hasAppuntamento,
    isSoloAppuntamento,
    hasStoricoSvolto,
    daysInactive,
    isStaleCleanupCandidate,
  };
}

/**
 * Mantiene coerenti le etichette di fase rispetto allo stato effettivo:
 *  - se il cliente è già a Contratto/Evento Attivo rimuove il tag transitorio "Preventivo" / "Preventivo 2026"
 *  - se è "Solo Preventivo" garantisce la presenza visibile di "Preventivo" in prima posizione
 */
export function normalizeClientLifecycleTags(
  tags: string[],
  summary: Pick<CrmLifecycleSummary, "hasContract" | "isSoloPreventivo">
): string[] {
  const seen = new Set<string>();
  const cleaned: string[] = [];

  for (const raw of tags || []) {
    const t = String(raw ?? "").trim();
    if (!t) continue;
    if (summary.hasContract && PREVENTIVO_TAG_RE.test(t)) continue;
    if (summary.isSoloPreventivo && /^preventivo\s*2026$/i.test(t)) continue;
    const key = t.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    cleaned.push(t);
  }

  if (summary.isSoloPreventivo && !seen.has("preventivo")) {
    cleaned.unshift("Preventivo");
  }

  return cleaned;
}
