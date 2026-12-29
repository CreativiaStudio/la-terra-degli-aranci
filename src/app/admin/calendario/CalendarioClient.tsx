"use client";

import React, { useState, useMemo, useEffect, useRef } from "react";
import type { CSSProperties } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  format,
  startOfMonth,
  endOfMonth,
  eachDayOfInterval,
  isSameDay,
  parseISO,
  addDays,
  startOfDay,
} from "date-fns";
import { it } from "date-fns/locale";
import type {
  Appointment,
  PendingContractLocal,
  QuickCalendarOptionLocal,
  GoogleCalendarEvent,
} from "@/lib/localDb";
import { normalizeTipoEsclusiva, isTufoSide, SEMI_ESCLUSIVA_FORMULE } from "@/lib/contractMeta";
import {
  classifyClientIdentityForScheda,
  formatClientCode,
  formatEventCode,
  hasRecordedPaymentForEvent,
  isConteggioChiusoEvent,
  isPrivateOrPersonalGCalEvent,
  isQuestionMarkUnpaidEvent,
  resolveHallAndCoverageBadge,
  type HallSigla,
} from "@/lib/gcalSmartParser";
import type { CalendarSchedaUnica, PostVisitOutcome } from "@/lib/gcalCloudStore";
import { extractTargetDateFromDeadlineSummary } from "@/lib/clientJourneyHelper";
import {
  EVENT_TYPE_LEGEND,
  resolveEventCategoryStyle,
} from "@/lib/calendarEventStyle";
import {
  buildGoogleCalendarDayUrl,
  buildGoogleCalendarEventUrl,
  openGoogleCalendarPopup,
} from "@/lib/gcalUrl";
import {
  saveQuickCalendarOptionAction,
  extendQuickCalendarOptionAction,
  releaseQuickCalendarOptionAction,
  cancelCalendarEventAction,
  saveCalendarSchedaUnicaAction,
  generateClientPrivacyConsentLinkAction,
  sendClientPrivacyConsentEmailAction,
} from "@/app/admin/calendario/calendarioActions";
import {
  associateGCalAction,
  syncGCalLiveAction,
  disconnectGCalAction,
  dismissGCalAnomalyAction,
} from "./gcalActions";

export interface RegisteredClientOption {
  id: string;
  nome: string;
  cognome: string;
  partner?: string;
  email: string;
  telefono: string;
  provenienza?: string;
  tags?: string[];
  isDemo?: boolean;
}

interface CalendarioClientProps {
  quotes: any[];
  signedPdfs: any[];
  pendingContracts?: PendingContractLocal[];
  quickOptions?: QuickCalendarOptionLocal[];
  initialMonth?: string;
  gcalEvents?: GoogleCalendarEvent[];
  gcalAuth?: {
    connected: boolean;
    email?: string;
    last_synced_at?: string;
    selected_calendars?: Array<{ id: string; summary: string; role?: string; primary?: boolean }>;
    webhook_channels?: Array<{ calendarId: string; expiration: number }>;
  };
  gcalAnomalies?: Array<{
    id: string;
    entityType: string;
    entityId: string;
    gcalEventId: string;
    calendarId: string;
    summary: string;
    eventDate?: string;
    detectedAt: string;
    reason: string;
    dismissed?: boolean;
  }>;
  gcalWriteEnabled?: boolean;
  initialBannerMessage?: string;
  initialView?: ViewMode;
  initialDate?: string;
  localAppointments?: Appointment[];
  registeredClients?: RegisteredClientOption[];
  paidQuoteIds?: string[];
  loadedWindow?: { start: string; end: string };
  calendarRev?: string | null;
  schedaOverrides?: Record<string, CalendarSchedaUnica>;
  currentStaffName?: string;
  roleMode?: "admin" | "segreteria";
  onFocusAppointmentDate?: (isoDate: string) => void;
}

export type LocationKey = "tutte" | "laterradegliaranci" | "villa_pagodina" | "sala_bianca" | "sala_tufo" | "giardino";
type OptionFormula = "esclusiva" | "sala_bianca" | "sala_tufo" | "evento_in_giardino";
type OptionTurno = "pranzo" | "cena" | "intera_giornata";

/** Evento normalizzato usato dal calendario: unifica firmati, opzioni 7gg e visite. */
interface CalendarEvent {
  id: string;
  title: string;
  clientName: string;
  tipo: string; // wedding, privato, visita
  status: string; // firmato, opzione, visita
  data: string;
  ora: string;
  oraFine?: string;
  turno: string; // pranzo, cena, mattina, pomeriggio
  siglaSala?: HallSigla;
  salaFullLabel?: string;
  isConteggioChiuso?: boolean;
  isSemiExclusive?: boolean;
  schedaUnica?: CalendarSchedaUnica;
  dataEventoPresunta?: string;
  ritoNota?: string;
  invitati: number;
  importo: number;
  sala: string; // esclusiva_villa, sala_bianca, sala_tufo
  note: string;
  // Ciclo di vita reale
  isSigned?: boolean;
  isPending?: boolean;
  tipoEsclusiva?: "esclusiva" | "semi_esclusiva";
  spaziRiservati?: string[];
  signedPdfUrl?: string | null;
  contractUrl?: string;
  absoluteUrl?: string;
  whatsappText?: string;
  preventivo?: string;
  scadenza?: string;
  giorniRimanenti?: number;
  scaduta?: boolean;
  pending?: PendingContractLocal;
  // Opzione veloce 7gg da calendario (senza prezzo)
  isQuickOption?: boolean;
  quoteId?: string;
  telefono?: string;
  telefoniSecondari?: string[];
  email?: string;
  formulaOpzione?: OptionFormula;
  // Google Calendar Integration
  isGCal?: boolean;
  gcalId?: string;
  gcalCalendarId?: string;
  gcalHtmlLink?: string;
  isVerbalOption?: boolean;
  /** true se l'evento ha il prefisso '?' su Google Calendar e NON ha ancora alcun acconto registrato in Cassa. */
  awaitingDeposit?: boolean;
  isOptionDeadline?: boolean;
  /** Data evento collegata (`YYYY-MM-DD`) quando la pillola rappresenta una Scadenza Opzione. */
  optionTargetDate?: string;
  isInternalMemo?: boolean;
  hasIncompleteData?: boolean;
  clientId?: string;
  clientTipoCliente?: "privato" | "azienda";
  clientRagioneSociale?: string;
  sottoTipo?: string;
  contractCode?: string;
  gcalRawSummary?: string;
  /** Evento amici: slot occupato con preventivo-promemoria, senza contratto formale. */
  isAmici?: boolean;
  location?: 'laterradegliaranci' | 'villa_pagodina' | 'sala_bianca' | 'sala_tufo' | 'giardino';
}

const COLOR_SIGNED_SEMI = "#15803d"; // verde — semi-esclusiva confermata
const COLOR_PENDING = "#e58c2c"; // ambra
const COLOR_PENDING_DARK = "#d97706";

const OPTION_STATUSES = ["opzione", "opzionato", "convertito"];

/* ------------------------------------------------------------------ */
/* Palette "colpo d'occhio" (allineata alla legenda richiesta)         */
/* ------------------------------------------------------------------ */
const GREEN_BG = "#dcfce7";
const GREEN_BORDER = "#86efac";
const GREEN_TEXT = "#166534";
const AMBER_BG = "#fef9c3";
const AMBER_BORDER = "#eab308";
const AMBER_TEXT = "#854d0e";
const RED_BG = "#fee2e2";
const RED_BORDER = "#fca5a5";
const RED_TEXT = "#991b1b";
const GOLD_BG = "#fff7ed";
const GOLD_BORDER = "#c9a24b";
const GOLD_TEXT = "#7c3f08";

// Palette netta "colpo d'occhio" allineata al logo ufficiale La Terra degli Aranci (#e58c2c)
const TDA_CONFIRMED_BG = "#e58c2c"; // arancio ufficiale logo TDA
const TDA_CONFIRMED_BORDER = "#c46f18";
const TDA_CONFIRMED_TEXT = "#ffffff";
const TDA_SOFT_BG = "#ffedd5";
const TDA_SOFT_TEXT = "#9a4f0a";

const PAGODINA_BG = "#15803d"; // verde scuro Villa Pagodina
const PAGODINA_BORDER = "#166534";
const PAGODINA_TEXT = "#ffffff";
const PAGODINA_SOFT_BG = "#dcfce7";
const PAGODINA_SOFT_TEXT = "#14532d";

const OPTION_LIGHT_BG = "#f3e8ff"; // viola chiaro Opzioni (coordinato con GCal Viola)
const OPTION_LIGHT_BORDER = "#9333ea";
const OPTION_LIGHT_TEXT = "#581c87";

const VISIT_BG = "#dbeafe"; // blu Visite / Appuntamenti
const VISIT_BORDER = "#3b82f6";
const VISIT_TEXT = "#1e40af";

const ADMIN_MEMO_NOISE_RE = /^(?:fare\s+fattur|chiamare\s+|manutenzion|ii\s*acconto|acc\.?\s|def\.?\s+matr|\S+\s+def\.?$)/i;

/* ------------------------------------------------------------------ */
/* Tipi di supporto per il "colpo d'occhio"                            */
/* ------------------------------------------------------------------ */
type ViewMode = "griglia" | "giorno";
type MacroSpace = "bianca" | "tufo";
type OccupantTone = "free" | "option" | "signed";
type TurnoKey = "pranzo" | "cena";
type DayState = "libero" | "parziale" | "opzione" | "saturo";
type LocationDayState = "libera" | "parziale" | "opzione" | "piena";
type AvailLevel = "libera" | "opzione" | "parziale" | "occupata";
type TurnoFilter = "qualsiasi" | TurnoKey;

interface SpaceSlot {
  occupant: CalendarEvent | null;
  tone: OccupantTone;
}

interface TurnoPlan {
  bianca: SpaceSlot;
  tufo: SpaceSlot;
  /** Evento in esclusiva che riserva l'intera tenuta in questo turno. */
  exclusive: CalendarEvent | null;
  /** Eventuali ulteriori eventi reali nello stesso turno oltre al principale (es. storici eccezionali). */
  extraEvents: CalendarEvent[];
}

interface DayPlan {
  iso: string;
  isWeekend: boolean;
  pranzo: TurnoPlan;
  cena: TurnoPlan;
  /** Eventi "di contorno" (solo visite clienti reali, escluse note interne). */
  visits: CalendarEvent[];
  /** Promemoria interni di segreteria (non bloccano sale e non sono visite). */
  internalMemos: CalendarEvent[];
  /** Eventi in giardino non esclusivi (fino a 3 contemporanei nei 3 giardini). */
  gardenEvents: CalendarEvent[];
  /** Eventi nella sede satellite Villa Pagodina (non bloccano le sale TDA). */
  pagodinaEvents: CalendarEvent[];
  /** True se la giornata contiene almeno una prenotazione (opzione o firmata). */
  hasAnyBooking: boolean;
  /** Semaforo della giornata per La Terra degli Aranci. */
  state: DayState;
  /** Testo stato La Terra degli Aranci (es. "Esclusiva intera location", "2/4 slot liberi"). */
  tdaSummary: string;
  /** Vero se TDA ha una conferma in esclusiva intera location (anche 13:00-18:00 o matrimonio). */
  tdaFullDayExclusive: boolean;
  /** Stato indipendente di Villa Pagodina (1 struttura x 2 turni Pranzo/Cena). */
  pagodinaState: LocationDayState;
  pagodinaSummary: string;
  /** Numero di slot liberi sui 4 totali TDA (2 turni x 2 sale). */
  freeSlots: number;
  hasOption: boolean;
}

const EMPTY_SLOT: SpaceSlot = { occupant: null, tone: "free" };
const EMPTY_TURNO: TurnoPlan = { bianca: EMPTY_SLOT, tufo: EMPTY_SLOT, exclusive: null, extraEvents: [] };

const TURNO_LABEL: Record<TurnoKey, string> = { pranzo: "☀️ Pranzo", cena: "🌙 Cena" };

const LEVEL_STYLE: Record<AvailLevel, { bg: string; border: string; text: string; label: string }> = {
  libera: { bg: GREEN_BG, border: GREEN_BORDER, text: GREEN_TEXT, label: "🟢 Libera 100%" },
  opzione: { bg: OPTION_LIGHT_BG, border: OPTION_LIGHT_BORDER, text: OPTION_LIGHT_TEXT, label: "⏳ Opzione (7gg)" },
  parziale: { bg: "#ffedd5", border: "#fb923c", text: "#9a3412", label: "🟠 Parzialmente libera" },
  occupata: { bg: RED_BG, border: RED_BORDER, text: RED_TEXT, label: "🔴 Piena / Occupata" },
};

const SEARCH_BTN: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: "0.3rem",
  padding: "0.45rem 0.8rem",
  borderRadius: "10px",
  fontFamily: "inherit",
  fontSize: "0.78rem",
  fontWeight: 800,
  cursor: "pointer",
  whiteSpace: "nowrap",
};

const DAY_STATE_STYLE: Record<
  DayState,
  { bg: string; border: string; chipBg: string; chipText: string; chipBorder: string; label: string }
> = {
  libero: {
    bg: "#f6fef9",
    border: `1.5px solid ${GREEN_BORDER}`,
    chipBg: GREEN_BG,
    chipText: GREEN_TEXT,
    chipBorder: GREEN_BORDER,
    label: "🟢 Libero",
  },
  parziale: {
    bg: "linear-gradient(160deg, #fff1e0 0%, #fff8ef 45%, #f1fdf5 100%)",
    border: "2px solid #fdba74",
    chipBg: "#ffedd5",
    chipText: "#9a3412",
    chipBorder: "#fdba74",
    label: "🟠 Parziale",
  },
  opzione: {
    bg: "#faf5ff",
    border: `2px solid ${OPTION_LIGHT_BORDER}`,
    chipBg: OPTION_LIGHT_BG,
    chipText: OPTION_LIGHT_TEXT,
    chipBorder: OPTION_LIGHT_BORDER,
    label: "⏳ Opzione",
  },
  saturo: {
    bg: "#fef2f2",
    border: `2px solid ${RED_BORDER}`,
    chipBg: RED_BG,
    chipText: RED_TEXT,
    chipBorder: RED_BORDER,
    label: "🔴 Pieno",
  },
};

/* ------------------------------------------------------------------ */
/* Stili statici (evitano ricostruzioni inutili ad ogni render)        */
/* ------------------------------------------------------------------ */
const BAND_WRAP: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: "3px",
  padding: "4px 5px",
  borderRadius: "9px",
  background: "#fbfaf7",
  border: "1px solid #f0ece4",
  minWidth: 0,
  maxWidth: "100%",
  boxSizing: "border-box",
  overflow: "hidden",
};
const BAND_LABEL: CSSProperties = {
  fontSize: "0.58rem",
  fontWeight: 800,
  letterSpacing: "0.5px",
  color: "#8c857b",
  textTransform: "uppercase",
  whiteSpace: "nowrap",
};
const FREE_BADGE: CSSProperties = {
  fontSize: "0.63rem",
  fontWeight: 800,
  color: GREEN_TEXT,
  background: GREEN_BG,
  border: `1px solid ${GREEN_BORDER}`,
  borderRadius: "999px",
  padding: "2px 7px",
  whiteSpace: "nowrap",
};
const SLOT_ROW: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: "3px",
  minWidth: 0,
  maxWidth: "100%",
};
const SLOT_TAG: CSSProperties = {
  flex: "0 0 30px",
  fontSize: "0.55rem",
  fontWeight: 800,
  color: "#8c857b",
  textTransform: "uppercase",
  letterSpacing: "0.2px",
  whiteSpace: "nowrap",
};
const SLOT_FREE_TEXT: CSSProperties = {
  flex: "1 1 0",
  minWidth: 0,
  fontSize: "0.63rem",
  fontWeight: 800,
  color: GREEN_TEXT,
  whiteSpace: "nowrap",
  overflow: "hidden",
  textOverflow: "ellipsis",
};
const SIGNED_MINI: CSSProperties = {
  boxSizing: "border-box",
  fontSize: "0.63rem",
  fontWeight: 800,
  color: RED_TEXT,
  background: RED_BG,
  border: `1px solid ${RED_BORDER}`,
  borderRadius: "7px",
  padding: "2px 6px",
  cursor: "pointer",
  textAlign: "left",
  fontFamily: "inherit",
  whiteSpace: "nowrap",
  overflow: "hidden",
  textOverflow: "ellipsis",
  maxWidth: "100%",
  minWidth: 0,
};
const OPTION_MINI: CSSProperties = {
  ...SIGNED_MINI,
  color: AMBER_TEXT,
  background: AMBER_BG,
  border: `1px solid ${AMBER_BORDER}`,
};
const VISIT_CHIP: CSSProperties = {
  boxSizing: "border-box",
  fontSize: "0.64rem",
  fontWeight: 700,
  color: "#0369a1",
  background: "#f0f9ff",
  border: "1px dashed #0284c7",
  borderRadius: "7px",
  padding: "2px 6px",
  cursor: "pointer",
  textAlign: "left",
  fontFamily: "inherit",
  whiteSpace: "nowrap",
  overflow: "hidden",
  textOverflow: "ellipsis",
  maxWidth: "100%",
  minWidth: 0,
};
const FREE_HINT_CHIP: CSSProperties = {
  display: "block",
  boxSizing: "border-box",
  maxWidth: "100%",
  fontSize: "0.6rem",
  fontWeight: 800,
  color: GREEN_TEXT,
  background: GREEN_BG,
  border: `1px solid ${GREEN_BORDER}`,
  borderRadius: "999px",
  padding: "1px 7px",
  whiteSpace: "nowrap",
  overflow: "hidden",
  textOverflow: "ellipsis",
};

const LEGEND_ITEMS: Array<{ dot: string; label: string }> = [
  { dot: TDA_CONFIRMED_BG, label: "🟠 Arancione scuro = Conferme La Terra degli Aranci" },
  { dot: PAGODINA_BG, label: "🟢 Verde scuro = Conferme Villa Pagodina" },
  { dot: OPTION_LIGHT_BG, label: "🟣 Viola = Opzioni 7gg (scadenza + data evento)" },
  { dot: VISIT_BG, label: "🔵 Blu = Visite & Appuntamenti in agenda" },
  { dot: GREEN_BG, label: "🟢 Bordo Verde = Giornata libera TDA" },
  { dot: "#fdba74", label: "🟠 Bordo Arancio = Parziale (almeno 1 turno o sala libera)" },
  { dot: RED_BG, label: "🔴 Bordo Rosso = TDA Piena (esclusiva o 4/4 slot)" },
];

const SIGLE_LEGEND_ITEMS: Array<{ code: string; desc: string; bg: string; fg: string; border: string }> = [
  { code: "SBC", desc: "Sala Bianca · Cena", bg: "#1e1b18", fg: "#ffffff", border: "#1e1b18" },
  { code: "SBP", desc: "Sala Bianca · Pranzo", bg: "#ffffff", fg: "#1e1b18", border: "#57534e" },
  { code: "STC", desc: "Sala Tufo · Cena", bg: "#44403c", fg: "#ffffff", border: "#44403c" },
  { code: "STP", desc: "Sala Tufo · Pranzo", bg: "#fafaf9", fg: "#44403c", border: "#78716c" },
  { code: "ESCL", desc: "Esclusiva intera struttura", bg: "#7c2d12", fg: "#ffedd5", border: "#7c2d12" },
  { code: "SEMI", desc: "Semiesclusiva", bg: "#fff7ed", fg: "#9a3412", border: "#c2410c" },
  { code: "VP", desc: "Villa Pagodina", bg: "#14532d", fg: "#dcfce7", border: "#14532d" },
  { code: "GIARD", desc: "Giardino", bg: "#ecfccb", fg: "#365314", border: "#65a30d" },
  { code: "X", desc: "Conteggio ripartizioni chiuso", bg: "#0f172a", fg: "#f8fafc", border: "#0f172a" },
  { code: "?", desc: "Conferma senza acconto", bg: "#ffffff", fg: "#9a3412", border: "#e58c2c" },
];

const SCHEDA_EVENT_TYPES = [
  "Matrimonio",
  "Battesimo",
  "Comunione",
  "Cresima",
  "18 Anni",
  "Compleanno",
  "Laurea",
  "Anniversario",
  "Evento Aziendale",
  "Festa Privata",
  "Evento Privato",
];

const SCHEDA_STILI = [
  "Botanico Chic",
  "Romantico & Lucine",
  "Minimal Moderno",
  "Country Rustico",
  "Luxury Glamour",
  "Elegante Classico",
];

const SCHEDA_SALA_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "da_definire", label: "Da definire" },
  { value: "esclusiva", label: "👑 Esclusiva Intera Location (ESCL)" },
  { value: "sbp", label: "☀️ Sala Bianca · Pranzo (SBP)" },
  { value: "sbc", label: "🌙 Sala Bianca · Cena (SBC)" },
  { value: "stp", label: "☀️ Sala Tufo · Pranzo (STP)" },
  { value: "stc", label: "🌙 Sala Tufo · Cena (STC)" },
  { value: "giardino", label: "🌿 Evento in Giardino (GIARD)" },
  { value: "villa_pagodina", label: "🏡 Villa Pagodina (VP)" },
];

const REFERENTI_INTERNI = [
  "Roberto Sola",
  "Rosaria Iovino",
  "Ilaria Pellegrino",
  "Simona",
];

const ESITO_META: Record<PostVisitOutcome, { label: string; shortIcon: string; bg: string; fg: string; border: string }> = {
  da_valutare: { label: "Da valutare", shortIcon: "", bg: "#f5f5f4", fg: "#57534e", border: "#d6d3d1" },
  opzionato: { label: "Opzionato", shortIcon: "🟣", bg: "#f3e8ff", fg: "#6b21a8", border: "#9333ea" },
  confermato: { label: "Confermato", shortIcon: "✅", bg: "#dcfce7", fg: "#166534", border: "#16a34a" },
  rimandato_hot: { label: "Rimandato Hot", shortIcon: "🔥", bg: "#ffedd5", fg: "#c2410c", border: "#ea580c" },
  rimandato_cold: { label: "Rimandato Cold", shortIcon: "❄️", bg: "#e0f2fe", fg: "#075985", border: "#0284c7" },
};

function formatEventTimeRange(evt: CalendarEvent): string {
  if (!evt.ora || evt.ora === "Intera giornata") return "";
  if (evt.oraFine && evt.oraFine !== evt.ora) return `${evt.ora}–${evt.oraFine}`;
  return evt.ora;
}

function formatOptionDeadlinePreview(evt: CalendarEvent): string {
  const baseName = String(evt.clientName || "Cliente").trim();
  const targetStr = evt.optionTargetDate ? ` (${formatDateOnly(evt.optionTargetDate)})` : "";
  return `Scadenza opzione ${baseName}${targetStr}`;
}

function extractTimeHHMM(raw?: string | null): string | undefined {
  const s = String(raw || "");
  if (!s.includes("T")) return undefined;
  const part = s.slice(11, 16);
  return /^\d{2}:\d{2}$/.test(part) ? part : undefined;
}

function getSchedaDisplayName(scheda: CalendarSchedaUnica, fallback: string): string {
  if (scheda.tipoCliente === "azienda") {
    return (
      String(scheda.ragioneSociale || "").trim() ||
      [scheda.nome, scheda.cognome].filter(Boolean).join(" ").trim() ||
      fallback
    );
  }
  const primary = [scheda.nome, scheda.cognome].filter(Boolean).join(" ").trim();
  if (primary && scheda.partner) return `${primary} & ${scheda.partner}`;
  return primary || fallback;
}

function mapSiglaToSalaSelectValue(evt: CalendarEvent): string {
  const sig = evt.siglaSala;
  if (sig === "SBC") return "sbc";
  if (sig === "SBP") return "sbp";
  if (sig === "STC") return "stc";
  if (sig === "STP") return "stp";
  if (sig === "GIARD") return "giardino";
  if (sig === "VP") return "villa_pagodina";
  if (sig === "ESCL") return "esclusiva";
  if (evt.sala === "sala_bianca") return evt.turno === "cena" ? "sbc" : "sbp";
  if (evt.sala === "sala_tufo") return evt.turno === "cena" ? "stc" : "stp";
  if (evt.sala === "evento_in_giardino") return "giardino";
  if (evt.sala === "villa_pagodina") return "villa_pagodina";
  if (evt.sala === "esclusiva_villa") return "esclusiva";
  return "da_definire";
}

function salaSelectToOptionFields(val?: string): { formula: OptionFormula; turno: OptionTurno } {
  switch (val) {
    case "sbc":
      return { formula: "sala_bianca", turno: "cena" };
    case "sbp":
      return { formula: "sala_bianca", turno: "pranzo" };
    case "stc":
      return { formula: "sala_tufo", turno: "cena" };
    case "stp":
      return { formula: "sala_tufo", turno: "pranzo" };
    case "giardino":
      return { formula: "evento_in_giardino", turno: "pranzo" };
    default:
      return { formula: "esclusiva", turno: "intera_giornata" };
  }
}

function buildInitialSchedaForm(
  evt: CalendarEvent,
  localAppointments: Appointment[],
  defaultStaffName: string
): CalendarSchedaUnica {
  const saved = evt.schedaUnica;
  const localApptId = evt.id.replace(/^appt-/, "");
  const matchedAppt = localAppointments.find(
    (a) =>
      a &&
      (a.id === localApptId ||
        a.id === evt.id ||
        (evt.gcalId && (a as any).gcal_id === evt.gcalId))
  );
  const apptRawCombined = matchedAppt
    ? [matchedAppt.nome, matchedAppt.cognome].filter(Boolean).join(" ").trim()
    : "";
  const apptHasDirtyName =
    Boolean(apptRawCombined) &&
    /\[\s*demo|^\s*(?:famiglia|fam\.)\s+|[—–]\s*|\b(?:battesimo|comunione|cresima|compleanno)\b/i.test(
      apptRawCombined
    );
  const classified = classifyClientIdentityForScheda({
    fullName: apptHasDirtyName ? apptRawCombined : evt.clientName || apptRawCombined,
    sottoTipo: saved?.sottoTipoEvento || matchedAppt?.sotto_tipo_evento || evt.sottoTipo,
    gcalRawSummary: evt.gcalRawSummary,
    email: saved?.email ?? matchedAppt?.email ?? evt.email,
    savedTipoCliente: saved?.tipoCliente || evt.clientTipoCliente,
    ragioneSocialeHint: saved?.ragioneSociale || evt.clientRagioneSociale,
  });
  const effectiveTipoCliente: "privato" | "azienda" =
    saved?.tipoCliente || evt.clientTipoCliente || classified.tipoCliente;
  const isAziendaInit = effectiveTipoCliente === "azienda";
  const isWedding =
    !isAziendaInit &&
    (evt.tipo === "wedding" || /matrimon/i.test(String(saved?.sottoTipoEvento || evt.sottoTipo || "")));
  const defaultSottoTipo =
    saved?.sottoTipoEvento ||
    matchedAppt?.sotto_tipo_evento ||
    (evt.sottoTipo && evt.sottoTipo !== "Visita / Appuntamento" && evt.sottoTipo !== "Evento"
      ? evt.sottoTipo
      : isAziendaInit
        ? "Evento Aziendale"
        : isWedding
          ? "Matrimonio"
          : "Evento Privato");
  const rawRito = String(evt.ritoNota || matchedAppt?.preferenze?.tipoCerimonia || "").toLowerCase();
  const inferredRito: "si" | "no" | "da_definire" =
    saved?.ritoInVilla ||
    (/rito\s+(?:in\s+villa|simbolico)|unione\s+civile/.test(rawRito)
      ? "si"
      : /no\s+rito|solo\s+ricevimento/.test(rawRito)
        ? "no"
        : "da_definire");
  const inferredData =
    saved?.dataEvento ||
    (evt.isOptionDeadline && evt.optionTargetDate ? evt.optionTargetDate : "") ||
    (evt.tipo !== "visita" && /^\d{4}-\d{2}-\d{2}$/.test(evt.data || "") ? evt.data : "") ||
    (/^\d{4}-\d{2}-\d{2}$/.test(String(matchedAppt?.dataEventoPresunta || ""))
      ? String(matchedAppt?.dataEventoPresunta)
      : "");
  const inferredPeriodo =
    saved?.periodoIndicativo ||
    matchedAppt?.dataEventoPresunta ||
    evt.dataEventoPresunta ||
    "";
  const inferredAdulti =
    saved?.adulti !== undefined
      ? saved.adulti
      : evt.invitati > 0
        ? evt.invitati
        : matchedAppt?.ospitiPrevisti && matchedAppt.ospitiPrevisti > 0
          ? matchedAppt.ospitiPrevisti
          : undefined;
  const legacySavedCompany = [saved?.nome, saved?.cognome].filter(Boolean).join(" ").trim();

  return {
    nome: isAziendaInit
      ? ""
      : (saved?.nome ?? (matchedAppt && !apptHasDirtyName ? matchedAppt.nome : undefined) ?? classified.nome),
    cognome: isAziendaInit
      ? ""
      : (saved?.cognome ?? (matchedAppt && !apptHasDirtyName ? matchedAppt.cognome : undefined) ?? classified.cognome),
    ragioneSociale: isAziendaInit
      ? (saved?.ragioneSociale ?? (legacySavedCompany || classified.ragioneSociale))
      : "",
    referenteAziendale: isAziendaInit
      ? (saved?.referenteAziendale ?? (saved?.partner || classified.referenteAziendale))
      : "",
    partner: isAziendaInit ? "" : (saved?.partner ?? matchedAppt?.partnerNome ?? classified.partner),
    email: saved?.email ?? matchedAppt?.email ?? evt.email ?? "",
    telefono: saved?.telefono ?? matchedAppt?.telefono ?? evt.telefono ?? "",
    tipoEvento: saved?.tipoEvento || (isWedding ? "wedding" : "privato"),
    sottoTipoEvento: defaultSottoTipo,
    dataEvento: inferredData,
    periodoIndicativo: inferredPeriodo,
    adulti: inferredAdulti,
    bambini: saved?.bambini,
    preferenzaSalaTurno: saved?.preferenzaSalaTurno || mapSiglaToSalaSelectValue(evt),
    stile: saved?.stile ?? matchedAppt?.preferenze?.stileMood ?? "",
    ritoInVilla: inferredRito,
    tipoCliente: effectiveTipoCliente,
    noteLibere: saved?.noteLibere ?? matchedAppt?.note ?? "",
    esitoVisita:
      saved?.esitoVisita ||
      (evt.isSigned && evt.tipo !== "visita"
        ? "confermato"
        : evt.isPending || evt.isOptionDeadline
          ? "opzionato"
          : "da_valutare"),
    referenteInterno: saved?.referenteInterno || defaultStaffName,
    questionarioNote:
      saved?.questionarioNote ??
      matchedAppt?.preferenze?.noteGenerali ??
      "",
    consensoEcosistema: Boolean(saved?.consensoEcosistema),
  };
}

function buildPreventivoHrefFromScheda(evt: CalendarEvent, s: CalendarSchedaUnica): string {
  const params = new URLSearchParams();
  if (evt.clientId) params.set("clientId", evt.clientId);
  const isAzienda = s.tipoCliente === "azienda";
  const isWedding =
    !isAzienda && (/matrimon/i.test(s.sottoTipoEvento || "") || s.tipoEvento === "wedding");
  params.set("tipo_cliente", isAzienda ? "azienda" : "privato");
  if (isAzienda) {
    if (s.ragioneSociale) params.set("ragione_sociale", s.ragioneSociale);
    if (s.referenteAziendale) params.set("nome", s.referenteAziendale);
    else if (s.ragioneSociale || s.nome) params.set("nome", s.ragioneSociale || s.nome || "");
  } else {
    if (s.nome) params.set("nome", s.nome);
    if (s.cognome) params.set("cognome", s.cognome);
    if (s.partner) params.set("partner", s.partner);
  }
  if (s.email) params.set("email", s.email);
  if (s.telefono) params.set("telefono", s.telefono);
  params.set("tipo", isWedding ? "wedding" : "eventi");
  if (s.sottoTipoEvento) params.set("sotto_tipo_evento", s.sottoTipoEvento);
  const optSpec = salaSelectToOptionFields(s.preferenzaSalaTurno);
  params.set("turno", optSpec.turno === "cena" ? "cena" : "pranzo");
  params.set("spazio", optSpec.formula);
  const targetDate = s.dataEvento || evt.optionTargetDate || (evt.tipo !== "visita" ? evt.data : "");
  if (targetDate) params.set("data", targetDate);
  if (Number(s.adulti) > 0) params.set("ospiti", String(Number(s.adulti)));
  if (Number(s.bambini) > 0) params.set("bambini", String(Number(s.bambini)));
  return `/admin/preventivi/nuovo?${params.toString()}`;
}

function buildContractHrefFromScheda(evt: CalendarEvent, s: CalendarSchedaUnica): string {
  const params = new URLSearchParams();
  params.set("open", "1");
  const isAzienda = s.tipoCliente === "azienda";
  const isWedding =
    !isAzienda && (/matrimon/i.test(s.sottoTipoEvento || "") || s.tipoEvento === "wedding");
  const targetDate = s.dataEvento || evt.optionTargetDate || evt.data || "";
  if (targetDate) params.set("data", targetDate);
  const optSpec = salaSelectToOptionFields(s.preferenzaSalaTurno);
  params.set("turno", optSpec.turno === "cena" ? "cena" : "pranzo");
  params.set("tipo_esclusiva", optSpec.formula === "esclusiva" ? "esclusiva" : "semi_esclusiva");
  if (optSpec.formula !== "esclusiva") params.set("formula", optSpec.formula);
  params.set("tipo_evento", isWedding ? "wedding" : "eventi");
  if (s.sottoTipoEvento) params.set("sotto_tipo_evento", s.sottoTipoEvento);
  params.set("tipo_cliente", isAzienda ? "azienda" : "privato");
  if (evt.clientId) params.set("clientId", evt.clientId);
  if (isAzienda) {
    if (s.ragioneSociale) params.set("ragione_sociale", s.ragioneSociale);
    if (s.referenteAziendale) params.set("nome", s.referenteAziendale);
  } else {
    if (s.nome) params.set("nome", s.nome);
    if (s.cognome) params.set("cognome", s.cognome);
    if (s.partner) params.set("partner", s.partner);
  }
  if (s.telefono) params.set("telefono", s.telefono);
  if (s.email) params.set("email", s.email);
  if (evt.isQuickOption && evt.quoteId) params.set("opzione", evt.quoteId);
  return `/admin/contratti?${params.toString()}`;
}

/** "Sposo & Sposa" per i matrimoni, solo il cliente per gli eventi. */
function getIntestatari(c: PendingContractLocal): string {
  const cliente = c.cliente || {};
  const primary = [cliente.nome, cliente.cognome].filter(Boolean).join(" ").trim();
  const partner = [cliente.sposera_nome, cliente.sposera_cognome].filter(Boolean).join(" ").trim();
  if (primary && partner) return `${primary} & ${partner}`;
  return primary || c.intestatari || "Cliente";
}

function formatDateOnly(value?: string | null): string {
  if (!value) return "";
  const iso = String(value).slice(0, 10);
  try {
    return format(parseISO(iso), "dd/MM/yyyy");
  } catch {
    return iso;
  }
}

function resolveSala(
  tipoEsclusiva: "esclusiva" | "semi_esclusiva",
  spazi: string[]
): string {
  if (tipoEsclusiva === "esclusiva") return "esclusiva_villa";
  if (spazi.some((s) => /evento in giardino/i.test(String(s)))) return "evento_in_giardino";
  if (spazi.some((s) => isTufoSide(String(s)))) return "sala_tufo";
  return "sala_bianca";
}

/** Etichetta "colpo d'occhio" di un'opzione attiva con countdown. */
function optionStatusLabel(evt: CalendarEvent): string {
  if (evt.scaduta) return "⚠️ OPZIONE 7GG SCADUTA";
  const giorni = Math.max(0, Number(evt.giorniRimanenti ?? 0));
  return `⏳ OPZIONE 7GG (mancano ${giorni} gg)`;
}

const OPTION_FORMULA_LABEL: Record<OptionFormula, string> = {
  esclusiva: "Esclusiva Villa",
  sala_bianca: SEMI_ESCLUSIVA_FORMULE.sala_bianca.label,
  sala_tufo: SEMI_ESCLUSIVA_FORMULE.sala_tufo.label,
  evento_in_giardino: SEMI_ESCLUSIVA_FORMULE.evento_in_giardino.label,
};

function quickOptionToEvent(o: QuickCalendarOptionLocal): CalendarEvent {
  const tipoEsclusiva = normalizeTipoEsclusiva(o.tipo_esclusiva);
  const formula: OptionFormula =
    o.formula === "sala_tufo"
      ? "sala_tufo"
      : o.formula === "evento_in_giardino"
        ? "evento_in_giardino"
        : o.formula === "sala_bianca"
          ? "sala_bianca"
          : "esclusiva";
  const expiryLabel = formatDateOnly(o.scadenza);
  return {
    id: `quick-${o.quoteId}`,
    title: `Opzione · ${o.nome}${expiryLabel ? ` (scad. ${expiryLabel})` : ""}`,
    clientName: o.nome,
    tipo: formula === "evento_in_giardino" ? "privato" : "wedding",
    status: "opzione",
    data: o.data_evento,
    ora: o.turno === "cena" ? "19:00" : o.turno === "intera_giornata" ? "Intera giornata" : "12:00",
    turno: o.turno,
    invitati: 0,
    importo: 0,
    sala: resolveSala(tipoEsclusiva, o.spazi),
    location: formula === "evento_in_giardino" ? "giardino" : undefined,
    note: o.note,
    isPending: true,
    isQuickOption: true,
    quoteId: o.quoteId,
    telefono: o.telefono,
    email: o.email,
    formulaOpzione: formula,
    tipoEsclusiva,
    spaziRiservati: o.spazi,
    scadenza: o.scadenza,
    giorniRimanenti: o.giorniRimanenti,
    scaduta: o.scaduta,
  };
}

/** Doppia proiezione visiva CRM per un'opzione rapida: Data Evento (bloccante) + Promemoria Scadenza (non bloccante). */
function quickOptionToEvents(o: QuickCalendarOptionLocal): CalendarEvent[] {
  const slotEvt = quickOptionToEvent(o);
  const deadlineDate = String(o.scadenza || "").slice(0, 10);
  if (!deadlineDate || deadlineDate === String(o.data_evento || "").slice(0, 10) || o.scaduta) {
    return [slotEvt];
  }
  const eventDateIt = formatDateOnly(o.data_evento);
  const deadlineEvt: CalendarEvent = {
    ...slotEvt,
    id: `quick-deadline-${o.quoteId}`,
    title: `Scad. Opzione · ${o.nome}${eventDateIt ? ` (ev. ${eventDateIt})` : ""}`,
    data: deadlineDate,
    ora: "Intera giornata",
    isOptionDeadline: true,
    optionTargetDate: String(o.data_evento || "").slice(0, 10) || undefined,
    note: [
      `Scadenza opzione per data evento ${eventDateIt || o.data_evento}.`,
      o.note || "",
    ]
      .filter(Boolean)
      .join(" "),
  };
  return [slotEvt, deadlineEvt];
}

/** Link `/admin/contratti` precompilato per formalizzare un'opzione rapida con 1 click. */
function buildContractFromOptionHref(evt: CalendarEvent): string {
  const params = new URLSearchParams();
  params.set("nome", evt.clientName || "");
  params.set("telefono", evt.telefono || "");
  if (evt.email) params.set("email", evt.email);
  params.set("data", evt.data);
  params.set("turno", evt.turno === "cena" ? "cena" : "pranzo");
  params.set("tipo_esclusiva", evt.tipoEsclusiva === "esclusiva" ? "esclusiva" : "semi_esclusiva");
  if (evt.formulaOpzione && evt.formulaOpzione !== "esclusiva") params.set("formula", evt.formulaOpzione);
  if (evt.quoteId) params.set("opzione", evt.quoteId);
  return `/admin/contratti?${params.toString()}`;
}

function matchSignedPdf(signedPdfs: any[], quote: any): string | null {
  const nome = String(quote?.clients?.nome || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const cognome = String(quote?.clients?.cognome || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const found = (signedPdfs || []).find((pdf) => {
    const key = String(pdf?.key || pdf?.url || "").toLowerCase().replace(/[^a-z0-9]/g, "");
    return (nome && key.includes(nome)) || (cognome && key.includes(cognome));
  });
  return found?.url || quote?.signed_contract?.pdf_url || null;
}

/** Fallback dimostrativo: riancorato al mese corrente così resta visibile. */
const DEMO_EVENT_TEMPLATES = [
  {
    id: "demo-mario-elena",
    title: "Matrimonio Mario Pepe & Elena",
    clientName: "Mario Pepe & Elena",
    tipo: "wedding",
    status: "firmato",
    ora: "11:30",
    turno: "pranzo",
    invitati: 120,
    importo: 15330,
    sala: "esclusiva_villa",
    note: "Rito Simbolico in Giardino delle Promesse + Banchetto in Sala Bianca & After Party in Sala Tufo."
  },
  {
    id: "demo-giuseppe-maria",
    title: "Matrimonio Giuseppe & Maria",
    clientName: "Giuseppe Rossi & Maria",
    tipo: "wedding",
    status: "firmato",
    ora: "12:00",
    turno: "pranzo",
    invitati: 150,
    importo: 18500,
    sala: "sala_bianca",
    note: "Contratto firmato. Acconto caparra €5.550 versato."
  },
  {
    id: "demo-battesimo-luca",
    title: "Battesimo Luca Esposito",
    clientName: "Antonio Esposito",
    tipo: "privato",
    status: "firmato",
    ora: "16:00",
    turno: "cena",
    invitati: 65,
    importo: 4800,
    sala: "sala_tufo",
    note: "Festa in semi-esclusiva in Sala Tufo e giardino antistante."
  },
  {
    id: "demo-opzione-7gg",
    title: "Opzione Matrimonio De Luca & Russo",
    clientName: "De Luca & Russo",
    tipo: "wedding",
    status: "opzione",
    ora: "12:00",
    turno: "pranzo",
    invitati: 90,
    importo: 12000,
    sala: "sala_bianca",
    note: "Opzione 7 giorni attiva in attesa di firma."
  },
  {
    id: "demo-visita-1",
    title: "Visita Accoglienza Sposi (Segreteria)",
    clientName: "Coppia Ferrara & Capri",
    tipo: "visita",
    status: "visita",
    ora: "11:00",
    turno: "mattina",
    invitati: 2,
    importo: 0,
    sala: "giardino_agrumeto",
    note: "Prima visita guidata con la segreteria (Project Builder su Tablet)."
  }
];

function buildDemoEvents(reference: Date): CalendarEvent[] {
  const year = reference.getFullYear();
  const month = reference.getMonth();
  const daySlots = [4, 9, 15, 21, 27];
  return DEMO_EVENT_TEMPLATES.map((t, index) => {
    const day = daySlots[index % daySlots.length];
    const iso = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    const tipoEsclusiva: "esclusiva" | "semi_esclusiva" =
      t.sala === "esclusiva_villa" ? "esclusiva" : "semi_esclusiva";
    return {
      ...t,
      data: iso,
      isSigned: t.status === "firmato",
      isPending: t.status === "opzione",
      tipoEsclusiva,
      spaziRiservati: [],
      giorniRimanenti: t.status === "opzione" ? 5 : undefined,
      scaduta: false,
      signedPdfUrl: null,
    } as CalendarEvent;
  });
}

/**
 * Dataset demo arricchito di LUGLIO 2027 ("il mese demo").
 * Mostra tutti i casi operativi reali: esclusive di solo pranzo o solo cena,
 * incastri semi-esclusivi, opzioni 7gg con countdown, visite che NON bloccano,
 * giornate completamente libere e cene private in Sala Tufo.
 * Gli id NON iniziano con "demo-" così il set resta vivo anche dopo il salvataggio
 * di un'opzione rapida (che ripulisce solo i demo ancorati al mese corrente).
 */
function buildJuly2027DemoEvents(): CalendarEvent[] {
  const iso = (day: number) => `2027-07-${String(day).padStart(2, "0")}`;
  return [
    // Sab 3 Luglio — Esclusiva SOLO PRANZO · cena 100% libera
    {
      id: "jul27-03-esclusiva-pranzo",
      title: "Matrimonio Marco Esposito & Sofia De Luca",
      clientName: "Marco Esposito & Sofia De Luca",
      tipo: "wedding",
      status: "firmato",
      data: iso(3),
      ora: "12:00",
      turno: "pranzo",
      invitati: 140,
      importo: 18200,
      sala: "esclusiva_villa",
      note: "Esclusiva villa SOLO a pranzo: rito simbolico in Giardino delle Promesse e banchetto. La cena resta libera.",
      isSigned: true,
      isPending: false,
      tipoEsclusiva: "esclusiva",
      spaziRiservati: [],
      signedPdfUrl: null,
    },
    // Dom 4 Luglio — Esclusiva SOLO CENA · pranzo 100% libero
    {
      id: "jul27-04-esclusiva-cena",
      title: "Matrimonio Gianluca Marini & Federica Ricci",
      clientName: "Gianluca Marini & Federica Ricci",
      tipo: "wedding",
      status: "firmato",
      data: iso(4),
      ora: "19:00",
      turno: "cena",
      invitati: 120,
      importo: 15600,
      sala: "esclusiva_villa",
      note: "Esclusiva villa SOLO a cena. Il pranzo resta libero per eventuali incastri.",
      isSigned: true,
      isPending: false,
      tipoEsclusiva: "esclusiva",
      spaziRiservati: [],
      signedPdfUrl: null,
    },
    // Sab 10 Luglio — Incastro semi-esclusivo a pranzo · cena 100% libera
    {
      id: "jul27-10-bianca",
      title: "Matrimonio Alessandro Conti & Chiara Moretti",
      clientName: "Alessandro Conti & Chiara Moretti",
      tipo: "wedding",
      status: "firmato",
      data: iso(10),
      ora: "12:00",
      turno: "pranzo",
      invitati: 110,
      importo: 14300,
      sala: "sala_bianca",
      note: "Semi-esclusiva Sala Bianca & Giardini (matrimonio firmato). Incastro con la Comunione in Sala Tufo.",
      isSigned: true,
      isPending: false,
      tipoEsclusiva: "semi_esclusiva",
      spaziRiservati: ["Sala Bianca", "Giardino Mediterraneo (Agrumeto)"],
      signedPdfUrl: null,
    },
    {
      id: "jul27-10-tufo",
      title: "Comunione Famiglia De Rosa",
      clientName: "Famiglia De Rosa",
      tipo: "privato",
      status: "firmato",
      data: iso(10),
      ora: "12:30",
      turno: "pranzo",
      invitati: 55,
      importo: 4400,
      sala: "sala_tufo",
      note: "Semi-esclusiva Sala Tufo & Parco (comunione firmata). Incastro con il matrimonio in Sala Bianca.",
      isSigned: true,
      isPending: false,
      tipoEsclusiva: "semi_esclusiva",
      spaziRiservati: ["Sala Tufo", "Giardino delle Promesse"],
      signedPdfUrl: null,
    },
    // Dom 11 Luglio — Opzione 7gg (Ambra) a pranzo · cena libera
    {
      id: "jul27-11-opzione",
      title: "Opzione Matrimonio Valerio Romano & Silvia",
      clientName: "Valerio Romano & Silvia",
      tipo: "wedding",
      status: "opzione",
      data: iso(11),
      ora: "12:00",
      turno: "pranzo",
      invitati: 100,
      importo: 13000,
      sala: "esclusiva_villa",
      note: "Opzione esclusiva a pranzo gestita da Ambra: mancano 4 giorni alla scadenza. La cena resta libera.",
      isSigned: false,
      isPending: true,
      tipoEsclusiva: "esclusiva",
      spaziRiservati: [],
      scadenza: "2027-07-15",
      giorniRimanenti: 4,
      scaduta: false,
      signedPdfUrl: null,
    },
    // Ven 16 Luglio — Evento privato serale in Sala Tufo · pranzo libero
    {
      id: "jul27-16-notarile",
      title: "Festa Aziendale Studio Notarile",
      clientName: "Studio Notarile",
      tipo: "privato",
      status: "firmato",
      data: iso(16),
      ora: "19:30",
      turno: "cena",
      invitati: 70,
      importo: 5600,
      sala: "sala_tufo",
      note: "Evento privato serale in semi-esclusiva Sala Tufo & Parco. Pranzo libero.",
      isSigned: true,
      isPending: false,
      tipoEsclusiva: "semi_esclusiva",
      spaziRiservati: ["Sala Tufo", "Giardino delle Promesse"],
      signedPdfUrl: null,
    },
    // Sab 17 Luglio — GIORNATA 100% LIBERA (nessun evento: perfetta per testare il blocco data)
    // Dom 18 Luglio — Esclusiva a pranzo + Festa 18 anni in Sala Tufo a cena
    {
      id: "jul27-18-esclusiva",
      title: "Matrimonio Matteo Barone & Giulia",
      clientName: "Matteo Barone & Giulia",
      tipo: "wedding",
      status: "firmato",
      data: iso(18),
      ora: "11:30",
      turno: "pranzo",
      invitati: 150,
      importo: 19500,
      sala: "esclusiva_villa",
      note: "Esclusiva villa SOLO a pranzo.",
      isSigned: true,
      isPending: false,
      tipoEsclusiva: "esclusiva",
      spaziRiservati: [],
      signedPdfUrl: null,
    },
    {
      id: "jul27-18-18anni",
      title: "Festa 18 Anni Sala Tufo",
      clientName: "Festa 18 Anni (Sala Tufo)",
      tipo: "privato",
      status: "firmato",
      data: iso(18),
      ora: "19:30",
      turno: "cena",
      invitati: 70,
      importo: 3500,
      sala: "sala_tufo",
      note: "Semi-esclusiva serale Sala Tufo & Parco (festa 18 anni).",
      isSigned: true,
      isPending: false,
      tipoEsclusiva: "semi_esclusiva",
      spaziRiservati: ["Sala Tufo", "Giardino delle Promesse"],
      signedPdfUrl: null,
    },
    // Sab 24 Luglio — Esclusiva SOLO PRANZO + visita serale separata · cena 100% libera
    {
      id: "jul27-24-esclusiva-pranzo",
      title: "Matrimonio Edoardo Gallo & Giorgia Castaldi",
      clientName: "Edoardo Gallo & Giorgia Castaldi",
      tipo: "wedding",
      status: "firmato",
      data: iso(24),
      ora: "12:00",
      turno: "pranzo",
      invitati: 130,
      importo: 16900,
      sala: "esclusiva_villa",
      note: "Contratto firmato. Esclusiva villa SOLO a pranzo: la cena resta libera.",
      isSigned: true,
      isPending: false,
      tipoEsclusiva: "esclusiva",
      spaziRiservati: [],
      signedPdfUrl: null,
    },
    {
      id: "jul27-24-visita",
      title: "Visita Accoglienza Coppia Ferrara & Capri",
      clientName: "Coppia Ferrara & Capri",
      tipo: "visita",
      status: "visita",
      data: iso(24),
      ora: "18:30",
      turno: "pomeriggio",
      invitati: 2,
      importo: 0,
      sala: "giardino_agrumeto",
      note: "Visita guidata alle 18:30. NON è un'esclusiva e NON blocca la cena.",
      isSigned: false,
      isPending: false,
      spaziRiservati: [],
      signedPdfUrl: null,
    },
    // Sab 31 Luglio — Esclusiva SOLO CENA · pranzo 100% libero
    {
      id: "jul27-31-esclusiva-cena",
      title: "Matrimonio Federico Testa & Ludovica Leone",
      clientName: "Federico Testa & Ludovica Leone",
      tipo: "wedding",
      status: "firmato",
      data: iso(31),
      ora: "19:00",
      turno: "cena",
      invitati: 125,
      importo: 16250,
      sala: "esclusiva_villa",
      note: "Esclusiva villa SOLO a cena. Il pranzo resta 100% libero.",
      isSigned: true,
      isPending: false,
      tipoEsclusiva: "esclusiva",
      spaziRiservati: [],
      signedPdfUrl: null,
    },
  ];
}

/**
 * Luglio 2027 è il "mese demo" ufficiale: gli scenari mostrati sono definiti
 * nel codice (buildJuly2027DemoEvents) e hanno priorità assoluta.
 * Eventuali quote/opzioni locali con data in questo mese vengono ignorate,
 * così i turni liberi/occupati restano sempre quelli narrati nel demo
 * (es. Sab 3 Luglio: pranzo esclusivo, cena 100% libera).
 */
const DEMO_MONTH_ISO = "2027-07";
function isDemoMonthDate(value?: string | null): boolean {
  return String(value || "").slice(0, 7) === DEMO_MONTH_ISO;
}

function buildEvents(
  quotes: any[],
  signedPdfs: any[],
  pendingContracts: PendingContractLocal[],
  reference: Date,
  quickOptions: QuickCalendarOptionLocal[] = [],
  gcalEvents: GoogleCalendarEvent[] = [],
  localAppointments: Appointment[] = [],
  paidQuoteIds: string[] = [],
  schedaOverrides: Record<string, CalendarSchedaUnica> = {}
): CalendarEvent[] {
  const events: CalendarEvent[] = [];
  const handledQuoteIds = new Set<string>();
  const paidSet = new Set(
    (paidQuoteIds || []).map((x) => String(x || "").trim().toLowerCase()).filter(Boolean)
  );

  const lookupScheda = (keys: Array<string | undefined | null>): CalendarSchedaUnica | undefined => {
    for (const k of keys) {
      if (!k) continue;
      const clean = String(k).trim();
      if (schedaOverrides[clean]) return schedaOverrides[clean];
      const stripped = clean.replace(/^gcal-(?:ev-|appt-)?/i, "");
      if (stripped && schedaOverrides[`gcal-ev-${stripped}`]) return schedaOverrides[`gcal-ev-${stripped}`];
      if (stripped && schedaOverrides[stripped]) return schedaOverrides[stripped];
    }
    return undefined;
  };

  const applySchedaDisplay = (ev: CalendarEvent, scheda?: CalendarSchedaUnica): CalendarEvent => {
    if (!scheda) return ev;
    const displayClient = getSchedaDisplayName(scheda, ev.clientName);
    const totalPax = (scheda.adulti || 0) + (scheda.bambini || 0);
    return {
      ...ev,
      clientName: displayClient,
      telefono: scheda.telefono || ev.telefono,
      email: scheda.email || ev.email,
      sottoTipo: scheda.sottoTipoEvento || ev.sottoTipo,
      invitati: totalPax > 0 ? totalPax : ev.invitati,
      schedaUnica: scheda,
    };
  };

  // --- Opzioni veloci 7gg da calendario (doppia presenza: data evento + scadenza) ---
  (quickOptions || []).forEach((o) => {
    if (!o || !o.data_evento) return;
    handledQuoteIds.add(String(o.quoteId).toLowerCase());
    events.push(...quickOptionToEvents(o));
  });

  // --- Opzioni / contratti in attesa (pendingContracts) ---
  (pendingContracts || []).forEach((c) => {
    if (!c || !c.data_evento) return;
    const intestatari = getIntestatari(c);
    const tipoEsclusiva = normalizeTipoEsclusiva(
      c.opzione?.tipo || c.quote?.tipo_esclusiva
    );
    const spazi: string[] = Array.isArray(c.opzione?.spazi)
      ? c.opzione.spazi
      : Array.isArray(c.quote?.spazi_riservati)
        ? c.quote.spazi_riservati
        : [];
    const turno = c.quote?.turno || c.opzione?.turno || "pranzo";
    const isWedding = c.tipoEvento === "wedding";

    handledQuoteIds.add(String(c.quoteId).toLowerCase());
    events.push({
      id: `pending-${c.quoteId}`,
      title: `Opzione ${isWedding ? "Matrimonio" : "Evento Privato"} ${intestatari}`,
      clientName: intestatari,
      tipo: isWedding ? "wedding" : "privato",
      status: "opzione",
      data: String(c.data_evento).slice(0, 10),
      ora: turno === "cena" ? "19:00" : "12:00",
      turno,
      invitati: Number(c.quote?.numero_ospiti || 0),
      importo: Number(c.prezzo || 0),
      sala: resolveSala(tipoEsclusiva, spazi),
      note: `Preventivo ${c.preventivo} in attesa di firma (opzione 7 giorni).`,
      isPending: true,
      tipoEsclusiva,
      spaziRiservati: spazi,
      contractUrl: c.url,
      absoluteUrl: c.absoluteUrl,
      whatsappText: c.whatsappText,
      preventivo: c.preventivo,
      scadenza: c.scadenza,
      giorniRimanenti: c.giorniRimanenti,
      scaduta: c.scaduta,
      pending: c,
    });
  });

  // Indice eventi GCal per deduplicazione 1:1 con `public.quotes` di Supabase (zero doppioni sul calendario!)
  const gcalByQuoteKey = new Map<string, GoogleCalendarEvent>();
  for (const g of gcalEvents || []) {
    if (!g) continue;
    const gKey = `gcal-ev-${g.gcal_id || g.id}`.toLowerCase();
    gcalByQuoteKey.set(gKey, g);
    if (g.tda_entity_id) gcalByQuoteKey.set(String(g.tda_entity_id).toLowerCase(), g);
  }
  const handledGCalIds = new Set<string>();

  // --- Contratti firmati / opzioni provenienti dalle quote (Supabase primario) ---
  (quotes || []).forEach((q) => {
    if (!q || !q.data_evento || !q.id) return;
    const id = String(q.id).toLowerCase();
    if (handledQuoteIds.has(id)) return;

    const matchedGcal = gcalByQuoteKey.get(id);
    const hasCommercialContract =
      Number(q.totale_calcolato ?? q.prezzo ?? q.totale ?? 0) > 0 ||
      Boolean(q.data_firma) ||
      Boolean(q.signed_at) ||
      (Array.isArray(q.items) && q.items.length > 0);
    // Se la quote è un record sincronizzato da GCal senza ancora contratto commerciale,
    // lascia renderizzare il corrispondente gcalEvent (che ha orario esatto, sede Pagodina/Giardino, scadenza opzione).
    if (matchedGcal && !hasCommercialContract && (id.startsWith("gcal-ev-") || q.source === "google_calendar" || q.is_gcal_projected)) {
      return;
    }
    if (matchedGcal) {
      handledGCalIds.add(String(matchedGcal.gcal_id || matchedGcal.id).toLowerCase());
    }

    const statusLower = String(q.status || "").trim().toLowerCase();
    if (
      statusLower === "annullato" ||
      statusLower === "archiviato" ||
      statusLower === "rifiutato" ||
      statusLower === "opzione_convertita"
    ) {
      return;
    }

    const rawSummaryText = String(matchedGcal?.summary || q.gcal_raw_summary || "").trim();
    const isUnpaidQ = isQuestionMarkUnpaidEvent({ ...q, summary: rawSummaryText });
    const isPaid = hasRecordedPaymentForEvent(paidSet, [
      String(q.id),
      matchedGcal?.gcal_id,
      q.gcal_id,
    ]);
    const awaitingDeposit = isUnpaidQ && !isPaid;
    const isSigned = q.status === "firmato" || isUnpaidQ;
    const isOption = !isSigned && OPTION_STATUSES.includes(String(q.status || "").toLowerCase());
    const isVisita = !isSigned && !isOption && (q.status === "bozza_visita" || q.status === "inviato" || q.tipo_evento === "visita");
    if (!isSigned && !isOption && !isVisita) return; // non è ancora una prenotazione reale

    const intestatari =
      [q.clients?.nome, q.clients?.cognome].filter(Boolean).join(" ").trim() || "Cliente";
    const partner = [q.clients?.sposera_nome, q.clients?.sposera_cognome]
      .filter(Boolean)
      .join(" ")
      .trim();
    const clientName = partner ? `${intestatari} & ${partner}` : intestatari;

    const tipoEsclusiva = normalizeTipoEsclusiva(
      q.tipo_esclusiva || q.opzione?.tipo || (q.tipo_evento === "wedding" ? "esclusiva" : "semi_esclusiva")
    );
    const spazi: string[] = Array.isArray(q.spazi_riservati)
      ? q.spazi_riservati
      : Array.isArray(q.opzione?.spazi)
        ? q.opzione.spazi
        : [];
    const turno = q.turno || q.opzione?.turno || "pranzo";
    const isWedding = q.tipo_evento === "wedding";

    const matchedIsGCal = Boolean(
      matchedGcal ||
        id.startsWith("gcal-ev-") ||
        q.gcal_id ||
        q.source === "google_calendar" ||
        q.is_gcal_projected
    );

    const isOptDeadlineQuote = Boolean(
      q.is_option_deadline || /\bscad(?:enza|\.)?\s+op[zt]ion/i.test(rawSummaryText)
    );
    const isInternalQuote =
      q.event_kind === "interno" ||
      (!q.contract_code && ADMIN_MEMO_NOISE_RE.test(rawSummaryText)) ||
      isPrivateOrPersonalGCalEvent({
        event_kind: q.event_kind,
        contract_code: q.contract_code || matchedGcal?.contract_code,
        is_option_deadline: isOptDeadlineQuote,
        summary: rawSummaryText,
      });
    // Eventi privati/personali e promemoria interni (es. X Bni, visite mediche, note personali): esclusi dal calendario!
    if (isInternalQuote) return;

    const quoteLoc = (q.location || matchedGcal?.location || "laterradegliaranci") as CalendarEvent["location"];
    const startSource = String(q.start_at || matchedGcal?.start || "");
    const endSource = String(q.end_at || matchedGcal?.end || "");
    const quoteOra = startSource.includes("T")
      ? startSource.slice(11, 16)
      : turno === "cena"
        ? "19:00"
        : turno === "intera_giornata"
          ? "Intera giornata"
          : "12:00";
    const quoteOraFine = extractTimeHHMM(endSource);
    const quoteBadge = resolveHallAndCoverageBadge({
      summary: rawSummaryText,
      note_pulite: q.note_pulite || matchedGcal?.note_pulite,
      location: quoteLoc,
      sala: resolveSala(tipoEsclusiva, spazi),
      turno,
      start: startSource,
      event_kind: isVisita ? "appuntamento" : isOptDeadlineQuote ? "opzione" : "evento",
      tipo: isVisita ? "visita" : isWedding ? "wedding" : "privato",
      tipo_evento: q.tipo_evento,
      tipoEsclusiva,
      is_option_deadline: isOptDeadlineQuote,
    });
    const quoteConteggioChiuso = isConteggioChiusoEvent({
      summary: rawSummaryText,
      event_kind: isVisita ? "appuntamento" : "evento",
      is_option_deadline: isOptDeadlineQuote,
    });
    const quoteResolvedSala =
      quoteBadge.location === "giardino"
        ? "evento_in_giardino"
        : quoteBadge.isFullLocation && !quoteBadge.isSemiExclusive
          ? "esclusiva_villa"
          : quoteBadge.location === "laterradegliaranci"
            ? resolveSala(tipoEsclusiva, spazi)
            : quoteBadge.location;
    const quoteScheda = lookupScheda([
      String(q.id),
      matchedGcal?.gcal_id,
      q.gcal_id,
      matchedGcal?.id,
    ]);

    events.push(
      applySchedaDisplay(
        {
          id: String(q.id),
          quoteId: String(q.id),
          clientId: q.client_id ? String(q.client_id) : undefined,
          clientTipoCliente: q.clients?.tipo_cliente === "azienda" ? "azienda" : undefined,
          clientRagioneSociale: q.clients?.ragione_sociale ? String(q.clients.ragione_sociale) : undefined,
          contractCode: q.contract_code || matchedGcal?.contract_code,
          sottoTipo: q.sotto_tipo_evento || matchedGcal?.sotto_tipo_evento,
          isGCal: matchedIsGCal,
          gcalId: matchedGcal?.gcal_id || q.gcal_id,
          gcalCalendarId: matchedGcal?.calendar_id || q.calendar_id,
          gcalRawSummary: matchedGcal?.summary || q.gcal_raw_summary,
          title: isOptDeadlineQuote
            ? `Scadenza opzione ${clientName}`
            : isVisita
              ? `Visita Accoglienza ${clientName}`
              : `${isWedding ? "Matrimonio" : "Evento Privato"} ${clientName}`,
          clientName,
          tipo: isVisita ? "visita" : quoteBadge.location === "villa_pagodina" ? "villa_pagodina" : isWedding ? "wedding" : "privato",
          status: isSigned ? "firmato" : isOption ? "opzione" : "visita",
          data: String(q.data_evento).slice(0, 10),
          ora: quoteOra,
          oraFine: quoteOraFine,
          turno: quoteBadge.turnoHint || turno,
          siglaSala: quoteBadge.sigla,
          salaFullLabel: quoteBadge.fullLabel,
          isConteggioChiuso: quoteConteggioChiuso,
          isSemiExclusive: quoteBadge.isSemiExclusive,
          dataEventoPresunta: matchedGcal?.data_evento_presunta || q.data_evento_presunta,
          ritoNota: matchedGcal?.rito_nota || q.rito_nota,
          invitati: Number(q.numero_ospiti || 0),
          importo: Number(q.totale_calcolato ?? q.prezzo ?? q.totale ?? 0),
          sala: quoteResolvedSala,
          note: q.note_visita_segreteria || `Preventivo ${q.status || ""}`,
          isSigned,
          isPending: isOption,
          isVerbalOption: false,
          awaitingDeposit,
          isOptionDeadline: isOptDeadlineQuote,
          isInternalMemo: false,
          location: quoteBadge.location,
          tipoEsclusiva: quoteBadge.isSemiExclusive ? "semi_esclusiva" : tipoEsclusiva,
          spaziRiservati: spazi,
          telefono: q.clients?.telefono ? String(q.clients.telefono) : undefined,
          telefoniSecondari: Array.isArray(q.clients?.telefoni_secondari)
            ? q.clients.telefoni_secondari.map(String).filter((p: string) => p && p !== String(q.clients?.telefono || ""))
            : undefined,
          email: q.clients?.email ? String(q.clients.email) : undefined,
          signedPdfUrl: isSigned ? matchSignedPdf(signedPdfs, q) : null,
        },
        quoteScheda
      )
    );
  });

  // --- Eventi importati da Google Calendar (Ibridi TDA & Villa Pagodina) ---
  (gcalEvents || []).forEach((g) => {
    if (!g || !g.start) return;
    if (handledGCalIds.has(String(g.gcal_id || g.id).toLowerCase())) return;
    const isInternal =
      g.event_kind === "interno" ||
      (!g.contract_code && ADMIN_MEMO_NOISE_RE.test(String(g.summary || "").trim())) ||
      isPrivateOrPersonalGCalEvent(g);
    // Esclude dal calendario condiviso gli eventi privati/personali e i memo interni (es. X Bni, visite mediche, note personali)
    if (isInternal) return;

    const isAppointment = g.event_kind === "appuntamento";
    const isOptionDeadline = Boolean(g.is_option_deadline);
    const isUnpaidQ = !isAppointment && isQuestionMarkUnpaidEvent(g);
    const isTrueOption =
      !isAppointment &&
      !isUnpaidQ &&
      (isOptionDeadline || g.event_kind === "opzione");
    const gcalQuoteId = !isAppointment ? `gcal-ev-${g.gcal_id || g.id}` : undefined;
    const isPaid = hasRecordedPaymentForEvent(paidSet, [
      gcalQuoteId,
      g.gcal_id,
      g.id,
      (g as any).tda_entity_id,
    ]);
    const awaitingDeposit = isUnpaidQ && !isPaid;
    const data = String(g.start).slice(0, 10);
    const hasTime = g.start.includes("T");
    const ora = hasTime ? g.start.slice(11, 16) : "Intera giornata";
    const oraFine = extractTimeHHMM(g.end);
    const hourNum = hasTime ? parseInt(ora.slice(0, 2), 10) : NaN;
    const isWedding =
      g.tipo_evento === "wedding" ||
      /\b(matrimonio|sposi|nozze|wedding)\b/i.test(`${g.summary} ${g.note_pulite || g.description || ""}`);
    const gcalBadge = resolveHallAndCoverageBadge({
      summary: g.summary,
      note_pulite: g.note_pulite,
      description: g.description,
      location: g.location,
      start: g.start,
      event_kind: g.event_kind,
      tipo: isAppointment ? "visita" : isWedding ? "wedding" : "privato",
      tipo_evento: g.tipo_evento,
      is_option_deadline: isOptionDeadline,
    });
    const loc = gcalBadge.location;
    const turno =
      gcalBadge.turnoHint ||
      (!hasTime
        ? "intera_giornata"
        : !isNaN(hourNum) && hourNum >= 16
          ? "cena"
          : "pranzo");
    const isConteggioChiuso = isConteggioChiusoEvent(g);
    const cleanName = g.client_nome || "Cliente da definire";
    const subLabel = g.sotto_tipo_evento || (isWedding ? "Matrimonio" : "Evento");
    const displayTitle = isOptionDeadline
      ? `Scadenza opzione ${cleanName}`
      : isAppointment
        ? `Visita · ${cleanName}`
        : `${subLabel} · ${cleanName}`;
    // Rispetta sempre "semiesclusiva" esplicita (bug fix: mai forzare esclusiva_villa su un evento semiesclusiva)
    const isFullVillaGCal =
      !isAppointment &&
      !isOptionDeadline &&
      !gcalBadge.isSemiExclusive &&
      (gcalBadge.isFullLocation || (loc === "laterradegliaranci" && (isWedding || !hasTime)));

    const rawSummaryClean = String(g.summary || "").trim();
    const cleanNoteExtra = String(g.note_pulite || "").trim();
    const descExtra = String(g.description || "").trim();
    const noteParts: string[] = [];
    if (rawSummaryClean) noteParts.push(`Sincronizzato da Google Calendar: ${rawSummaryClean}`);
    if (cleanNoteExtra && !rawSummaryClean.toLowerCase().includes(cleanNoteExtra.toLowerCase())) {
      noteParts.push(`Note: ${cleanNoteExtra}`);
    }
    if (descExtra && descExtra.toLowerCase() !== rawSummaryClean.toLowerCase()) {
      noteParts.push(descExtra);
    }
    const fullGcalNote = noteParts.join("\n") || `Sincronizzato da Google Calendar (${g.summary})`;
    const extractedOptionTargetIso = isOptionDeadline
      ? extractTargetDateFromDeadlineSummary(g.summary, data)
      : null;
    const linkedTargetIso =
      extractedOptionTargetIso && extractedOptionTargetIso !== data ? extractedOptionTargetIso : undefined;
    const gcalScheda = lookupScheda([gcalQuoteId, g.gcal_id, g.id]);

    const gcalEventObj: CalendarEvent = applySchedaDisplay(
      {
        id: String(g.id),
        quoteId: gcalQuoteId,
        clientId: g.client_id ? String(g.client_id) : undefined,
        sottoTipo: subLabel,
        contractCode: g.contract_code,
        gcalRawSummary: g.summary,
        title: displayTitle,
        clientName: cleanName,
        tipo: isAppointment ? "visita" : loc === "villa_pagodina" ? "villa_pagodina" : (isWedding ? "wedding" : "privato"),
        status: isAppointment ? "visita" : isTrueOption ? "opzione" : "firmato",
        data,
        ora,
        oraFine,
        turno,
        siglaSala: gcalBadge.sigla,
        salaFullLabel: gcalBadge.fullLabel,
        isConteggioChiuso,
        isSemiExclusive: gcalBadge.isSemiExclusive,
        dataEventoPresunta: g.data_evento_presunta,
        ritoNota: g.rito_nota,
        invitati: Number(g.ospiti_previsti || 0),
        importo: 0,
        sala: loc === "giardino" ? "evento_in_giardino" : isFullVillaGCal ? "esclusiva_villa" : loc,
        note: fullGcalNote,
        isSigned: !isAppointment && !isTrueOption,
        isPending: isTrueOption,
        tipoEsclusiva: isFullVillaGCal ? "esclusiva" : "semi_esclusiva",
        isGCal: true,
        gcalId: g.gcal_id || String(g.id).replace(/^gcal-/, ""),
        gcalCalendarId: g.calendar_id,
        isVerbalOption: false,
        awaitingDeposit,
        isOptionDeadline,
        optionTargetDate: linkedTargetIso,
        isInternalMemo: false,
        hasIncompleteData: Boolean(g.has_incomplete_data),
        isAmici: Boolean(g.is_amici),
        location: loc,
        telefono: g.client_telefono,
        telefoniSecondari: Array.isArray(g.all_phones)
          ? g.all_phones.map(String).filter((p: string) => p && p !== String(g.client_telefono || ""))
          : undefined,
        email: g.client_email,
      },
      gcalScheda
    );
    events.push(gcalEventObj);

    // Doppia presenza speculare: una "Scadenza opzione" di Roberto proietta nel gestionale anche lo slot sulla data evento
    if (isOptionDeadline && (g as any).tda_entity_type !== "option_deadline") {
      const targetIso = linkedTargetIso;
      const todayStr = reference.toISOString().slice(0, 10);
      if (targetIso && targetIso !== data && data >= todayStr) {
        const alreadyPresent = events.some(
          (ex) =>
            ex.data === targetIso &&
            !ex.isOptionDeadline &&
            (ex.clientName.toLowerCase() === cleanName.toLowerCase() ||
              (g.client_id && ex.clientId === String(g.client_id)))
        );
        if (!alreadyPresent) {
          events.push({
            ...gcalEventObj,
            id: `${g.id}-option-slot`,
            title: `OPZIONE · ${cleanName}`,
            status: "opzione",
            data: targetIso,
            ora: "Intera giornata",
            isSigned: false,
            isPending: true,
            isOptionDeadline: false,
            optionTargetDate: targetIso,
            scadenza: data,
            note: `Slot opzionato fino al ${formatDateOnly(data)} · Voce Google Calendar: ${g.summary}`,
          });
        }
      }
    }
  });

  // --- Appuntamenti visita locali non annullati (store.appointments) ---
  const normPhoneTail = (v?: string) => {
    const digits = String(v || "").replace(/\D/g, "");
    return digits.length >= 8 ? digits.slice(-9) : digits;
  };
  (localAppointments || []).forEach((a) => {
    if (!a || !a.id || a.stato === "annullato" || !a.dataAppuntamento) return;
    const apptDate = String(a.dataAppuntamento).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(apptDate)) return;

    const fullApptId = `appt-${a.id}`.toLowerCase();
    const rawApptId = String(a.id).toLowerCase();
    const nome = [a.nome, a.cognome].filter(Boolean).join(" ").trim();
    const partner = [a.partnerNome, a.partnerCognome].filter(Boolean).join(" ").trim();
    const clientName = partner ? `${nome || "Cliente"} & ${partner}` : nome || "Appuntamento in Sede";
    const clientKey = clientName.toLowerCase();
    const phoneTail = normPhoneTail(a.telefono);
    const apptOra = String(
      a.orarioAppuntamento || (a.dataOra?.includes("T") ? a.dataOra.slice(11, 16) : "") || "11:00"
    ).slice(0, 5);

    const alreadyInEvents = events.some((ev) => {
      const evId = String(ev.id || "").toLowerCase();
      if (evId === fullApptId || evId === rawApptId) return true;
      if (ev.data !== apptDate) return false;
      const evPhoneTail = normPhoneTail(ev.telefono);
      if (phoneTail && evPhoneTail && phoneTail === evPhoneTail && ev.tipo === "visita") return true;
      const evNameKey = String(ev.clientName || "").trim().toLowerCase();
      if (evNameKey && evNameKey === clientKey && String(ev.ora || "").slice(0, 5) === apptOra) return true;
      return false;
    });
    if (alreadyInEvents) return;

    const loc: CalendarEvent["location"] = /pagodin/i.test(
      `${a.note || ""} ${a.sotto_tipo_evento || ""}`
    )
      ? "villa_pagodina"
      : "laterradegliaranci";
    const hourNum = Number(apptOra.slice(0, 2));
    const turno: CalendarEvent["turno"] = !Number.isNaN(hourNum) && hourNum >= 16 ? "cena" : "pranzo";
    const statoLabel =
      a.stato === "confermato"
        ? "Confermato"
        : a.stato === "effettuato"
          ? "Effettuato"
          : "Da confermare";

    const localApptScheda = lookupScheda([`appt-${a.id}`, a.id, (a as any).gcal_id]);
    events.push(
      applySchedaDisplay(
        {
          id: `appt-${a.id}`,
          clientId: a.client_id ? String(a.client_id) : undefined,
          sottoTipo: a.sotto_tipo_evento || (a.tipo === "wedding" ? "Visita Matrimonio" : "Visita Evento Privato"),
          isGCal: false,
          title: `Visita Accoglienza ${clientName}`,
          clientName,
          tipo: "visita",
          status: "visita",
          data: apptDate,
          ora: apptOra,
          turno,
          siglaSala: loc === "villa_pagodina" ? "VP" : "",
          dataEventoPresunta: a.dataEventoPresunta,
          invitati: Number(a.ospitiPrevisti || 0),
          importo: 0,
          sala:
            loc === "villa_pagodina"
              ? "villa_pagodina"
              : a.interesse === "sala_bianca"
                ? "sala_bianca"
                : a.interesse === "sala_tufo"
                  ? "sala_tufo"
                  : "esclusiva_villa",
          note: [
            `Appuntamento in sede (${statoLabel}${a.canale ? ` · ${a.canale}` : ""})`,
            a.dataEventoPresunta ? `Periodo evento: ${a.dataEventoPresunta}` : "",
            a.note ? String(a.note).trim() : "",
          ]
            .filter(Boolean)
            .join(" · "),
          location: loc,
          telefono: a.telefono,
          email: a.email,
        },
        localApptScheda
      )
    );
  });

  // Nessuna iniezione di eventi demo: solo dati reali di preventivi e appuntamenti
  return events;
}

/* ------------------------------------------------------------------ */
/* Logica "colpo d'occhio": occupazione macro-spazi per turno          */
/* ------------------------------------------------------------------ */

/**
 * L'evento riserva l'intera villa (esclusiva), nel proprio turno o intera giornata.
 * Una VISITA, un evento di Villa Pagodina o un Evento in giardino non bloccano in esclusiva la villa.
 */
function isExclusiveEvent(evt: CalendarEvent): boolean {
  if (evt.tipo === "visita" || evt.status === "visita" || evt.status === "bozza_visita" || evt.isInternalMemo || evt.isOptionDeadline) return false;
  if (evt.location === "villa_pagodina" || evt.sala === "villa_pagodina") return false;
  if (evt.location === "giardino" || evt.sala === "evento_in_giardino" || evt.formulaOpzione === "evento_in_giardino") return false;
  if (!evt.isSigned && !evt.isPending && evt.status !== "firmato" && evt.status !== "opzione" && evt.status !== "confermato") return false;
  return evt.tipoEsclusiva === "esclusiva" || evt.sala === "esclusiva_villa";
}

function isSignedEvent(evt: CalendarEvent): boolean {
  if (evt.isPending || evt.isVerbalOption || evt.status === "opzione") return false;
  return Boolean(evt.isSigned || evt.status === "firmato" || evt.status === "confermato");
}

function isGardenOnlyEvent(evt: CalendarEvent): boolean {
  return evt.location === "giardino" || evt.sala === "evento_in_giardino" || evt.formulaOpzione === "evento_in_giardino";
}

/** Verifica se l'evento riserva il macro-spazio richiesto (Bianca/Giardini o Tufo/Parco). */
function eventCoversMacro(evt: CalendarEvent, macro: MacroSpace): boolean {
  if (evt.isInternalMemo || evt.isOptionDeadline) return false;
  if (evt.location === "villa_pagodina" || evt.sala === "villa_pagodina") return false;
  if (isGardenOnlyEvent(evt)) return false;
  const spazi = (evt.spaziRiservati || []).map((s) => String(s));
  const tufo =
    evt.sala === "sala_tufo" || spazi.some((s) => isTufoSide(s));
  const bianca =
    evt.sala === "sala_bianca" ||
    evt.sala === "giardino_agrumeto" ||
    spazi.some((s) => !isTufoSide(s));

  if (macro === "tufo") return tufo;
  // Macro "Bianca & Giardini": tutti gli spazi non-Tufo; un evento Tufo-only non la occupa.
  if (evt.sala === "sala_tufo" && !bianca) return false;
  return bianca || !tufo;
}

/**
 * Turni occupati da un evento. Un evento copre UN solo turno (pranzo o cena);
 * solo se dichiarato "giornata intera" blocca entrambi i turni.
 * Turni vuoti o ignoti => pranzo.
 */
function getEventTurnoKey(evt: CalendarEvent): "pranzo" | "cena" | "intera_giornata" {
  const raw = String(evt.turno || "").toLowerCase().trim();
  if (raw === "cena" || raw.includes("sera")) return "cena";
  if (/(giornata|intera|tutto|entramb|full)/.test(raw)) return "intera_giornata";
  if (raw === "pranzo" || raw.includes("mattina")) return "pranzo";
  const m = /^(\d{2}):(\d{2})/.exec(String(evt.ora || ""));
  if (m && Number(m[1]) >= 16) return "cena";
  return "pranzo";
}

function eventTurni(evt: CalendarEvent): TurnoKey[] {
  const key = getEventTurnoKey(evt);
  if (key === "cena") return ["cena"];
  if (key === "intera_giornata") return ["pranzo", "cena"];
  return ["pranzo"];
}

/**
 * Etichetta chiara del turno coperto da un'esclusiva:
 * "☀️ PRANZO", "🌙 CENA" oppure "☀️🌙 GIORNATA INTERA".
 */
function exclusiveTurnoLabel(evt: CalendarEvent, turno: TurnoKey): string {
  if (eventTurni(evt).length > 1) return "☀️🌙 GIORNATA INTERA";
  return turno === "cena" ? "🌙 CENA" : "☀️ PRANZO";
}

/** A parità di slot prevale il contratto firmato sull'opzione. */
function pickOccupant(list: CalendarEvent[]): CalendarEvent | null {
  return list.find(isSignedEvent) || list[0] || null;
}

function toSlot(evt: CalendarEvent | null): SpaceSlot {
  if (!evt) return EMPTY_SLOT;
  return { occupant: evt, tone: isSignedEvent(evt) ? "signed" : "option" };
}

function buildTurnoPlan(bookings: CalendarEvent[], turno: TurnoKey): TurnoPlan {
  const inTurno = bookings.filter((e) => eventTurni(e).includes(turno));
  if (inTurno.length === 0) return EMPTY_TURNO;

  const exclusive = pickOccupant(inTurno.filter(isExclusiveEvent));
  if (exclusive) {
    const slot = toSlot(exclusive);
    const extraEvents = inTurno.filter((e) => e.id !== exclusive.id);
    return { bianca: slot, tufo: slot, exclusive, extraEvents };
  }

  // Semi-esclusive a incastro: una per sala (Bianca & Giardini / Tufo & Parco).
  const semi = inTurno.filter((e) => !isExclusiveEvent(e));
  const biancaOcc = pickOccupant(semi.filter((e) => eventCoversMacro(e, "bianca")));
  const tufoOcc = pickOccupant(semi.filter((e) => eventCoversMacro(e, "tufo")));
  const usedIds = new Set([biancaOcc?.id, tufoOcc?.id].filter(Boolean));
  const extraEvents = inTurno.filter((e) => !usedIds.has(e.id));
  return {
    bianca: toSlot(biancaOcc),
    tufo: toSlot(tufoOcc),
    exclusive: null,
    extraEvents,
  };
}

function buildDayPlan(day: Date, events: CalendarEvent[]): DayPlan {
  const dayEvents = events.filter((e) => {
    if (!e.data) return false;
    try {
      return isSameDay(parseISO(e.data), day);
    } catch {
      return false;
    }
  });

  const internalMemos = dayEvents.filter((e) => Boolean(e.isInternalMemo));
  const visits = dayEvents.filter((e) => e.tipo === "visita" && !e.isInternalMemo);
  const gardenEvents = dayEvents.filter(
    (e) => e.tipo !== "visita" && !e.isInternalMemo && !e.isOptionDeadline && isGardenOnlyEvent(e)
  );
  const pagodinaEvents = dayEvents.filter(
    (e) =>
      e.tipo !== "visita" &&
      !e.isInternalMemo &&
      !e.isOptionDeadline &&
      (e.location === "villa_pagodina" || e.sala === "villa_pagodina")
  );
  const bookingEvents = dayEvents.filter(
    (e) =>
      e.tipo !== "visita" &&
      !e.isInternalMemo &&
      !e.isOptionDeadline &&
      !isGardenOnlyEvent(e) &&
      e.location !== "villa_pagodina" &&
      e.sala !== "villa_pagodina"
  );

  const pranzo = buildTurnoPlan(bookingEvents, "pranzo");
  const cena = buildTurnoPlan(bookingEvents, "cena");

  const tdaSignedExclusive = Boolean(
    (pranzo.exclusive && isSignedEvent(pranzo.exclusive)) ||
      (cena.exclusive && isSignedEvent(cena.exclusive))
  );

  const slots = [pranzo.bianca, pranzo.tufo, cena.bianca, cena.tufo];
  const rawFreeSlots = slots.filter((s) => !s.occupant).length;
  // Un'esclusiva confermata dell'intera tenuta (inclusi i pranzi esclusivi 13:00-18:00 o matrimoni)
  // satura la tenuta TDA per tutta la giornata: 0 slot residui vendibili a La Terra degli Aranci.
  const freeSlots = tdaSignedExclusive ? 0 : rawFreeSlots;

  const tdaHasSigned = slots.some((s) => s.tone === "signed") || gardenEvents.some(isSignedEvent);
  const tdaHasOption = slots.some((s) => s.tone === "option") || gardenEvents.some((e) => !isSignedEvent(e));

  // Stato indipendente di Villa Pagodina (1 struttura unica -> 2 turni: Pranzo / Cena)
  const pagPranzo = pagodinaEvents.filter((e) => getEventTurnoKey(e) !== "cena");
  const pagCena = pagodinaEvents.filter((e) => getEventTurnoKey(e) !== "pranzo");
  const pagPranzoSigned = pagPranzo.some(isSignedEvent);
  const pagCenaSigned = pagCena.some(isSignedEvent);
  const pagHasAnyOption = pagodinaEvents.some((e) => !isSignedEvent(e));

  let pagodinaState: LocationDayState = "libera";
  let pagodinaSummary = "Libera (Pranzo & Cena)";
  if (pagPranzoSigned && pagCenaSigned) {
    pagodinaState = "piena";
    pagodinaSummary = "Piena (Pranzo & Cena)";
  } else if (pagPranzoSigned || pagCenaSigned) {
    pagodinaState = "parziale";
    pagodinaSummary = pagPranzoSigned ? "Pranzo occupato · Sera libera" : "Pranzo libero · Sera occupata";
  } else if (pagHasAnyOption) {
    pagodinaState = "opzione";
    pagodinaSummary = "In opzione (Pranzo/Cena)";
  }

  const hasOption = tdaHasOption || pagHasAnyOption;
  const hasAnyRealBooking =
    rawFreeSlots < 4 || gardenEvents.length > 0 || pagodinaEvents.length > 0;

  let state: DayState;
  let tdaSummary = "Libera (4/4 slot)";
  if (!tdaHasSigned && !tdaHasOption) {
    state = "libero";
  } else if (tdaSignedExclusive || (freeSlots === 0 && !slots.some((s) => s.tone === "option"))) {
    state = "saturo";
    tdaSummary = tdaSignedExclusive ? "Piena (Esclusiva intera location)" : "Piena (4/4 slot occupati)";
  } else if (!tdaHasSigned && tdaHasOption) {
    state = "opzione";
    tdaSummary = "Opzione attiva in attesa conferma";
  } else {
    state = "parziale";
    tdaSummary = `Parziale (${freeSlots}/4 slot liberi)`;
  }

  return {
    iso: format(day, "yyyy-MM-dd"),
    isWeekend: day.getDay() === 0 || day.getDay() === 6,
    pranzo,
    cena,
    visits,
    internalMemos,
    gardenEvents,
    pagodinaEvents,
    hasAnyBooking: hasAnyRealBooking,
    state,
    tdaSummary,
    tdaFullDayExclusive: tdaSignedExclusive,
    pagodinaState,
    pagodinaSummary,
    freeSlots,
    hasOption,
  };
}

const isTurnoFullyFree = (tp: TurnoPlan) => !tp.bianca.occupant && !tp.tufo.occupant;

/** Suggerimenti "a colpo d'occhio" per i giorni parziali/con opzione (es. "🌙 Sera libera"). */
function getFreeHints(plan: DayPlan): string[] {
  const hints: string[] = [];
  const entries: Array<[TurnoKey, TurnoPlan, string, string]> = [
    ["pranzo", plan.pranzo, "☀️ Pranzo libero", "☀️"],
    ["cena", plan.cena, "🌙 Sera libera", "🌙"],
  ];
  for (const [, tp, fullLabel, icon] of entries) {
    if (isTurnoFullyFree(tp)) hints.push(fullLabel);
    else if (!tp.bianca.occupant) hints.push(`${icon} Bianca libera`);
    else if (!tp.tufo.occupant) hints.push(`${icon} Tufo libera`);
  }
  return hints;
}

/* ------------------------------------------------------------------ */
/* Ricerca disponibilità data + suggeritore giorni vicini              */
/* ------------------------------------------------------------------ */

function turnoPlansFor(plan: DayPlan, filter: TurnoFilter): TurnoPlan[] {
  if (filter === "pranzo") return [plan.pranzo];
  if (filter === "cena") return [plan.cena];
  return [plan.pranzo, plan.cena];
}

function availabilityLevel(plan: DayPlan, filter: TurnoFilter): AvailLevel {
  if (filter === "qualsiasi" && plan.tdaFullDayExclusive) return "occupata";
  const slots = turnoPlansFor(plan, filter).flatMap((t) => [t.bianca, t.tufo]);
  const free = slots.filter((s) => !s.occupant).length;
  if (free === slots.length) return "libera";
  // Occupazione solo da opzioni 7gg (nessun contratto firmato): la data non è
  // ancora bloccata, resta in prelazione → la segnaliamo come "opzione".
  const hasSigned = slots.some((s) => s.tone === "signed");
  const hasOption = slots.some((s) => s.tone === "option");
  if (!hasSigned && hasOption) return "opzione";
  if (free === 0) return "occupata";
  return "parziale";
}

function describeTurno(tp: TurnoPlan): { text: string; tone: "free" | "partial" | "busy" } {
  if (tp.exclusive) {
    const isOption = tp.bianca.tone === "option";
    return {
      text: `${isOption ? "⏳ Opzione esclusiva villa" : "👑 Esclusiva villa"} · ${tp.exclusive.clientName}`,
      tone: isOption ? "partial" : "busy",
    };
  }
  const b = tp.bianca.occupant;
  const t = tp.tufo.occupant;
  if (!b && !t) return { text: "Intero turno libero (Sala Bianca & Sala Tufo)", tone: "free" };
  const bText = b ? `Bianca: ${b.clientName}` : "Sala Bianca libera";
  const tText = t ? `Tufo: ${t.clientName}` : "Sala Tufo libera";
  return { text: `${bText} · ${tText}`, tone: b && t ? "busy" : "partial" };
}

interface DateSuggestion {
  iso: string;
  date: Date;
  offsetDays: number;
}

/** Primi venerdì/sabato/domenica completamente liberi (per il turno scelto) attorno alla data cercata. */
function findAlternatives(
  fromIso: string,
  filter: TurnoFilter,
  events: CalendarEvent[],
  limit = 4
): DateSuggestion[] {
  const base = parseISO(fromIso);
  if (Number.isNaN(base.getTime())) return [];
  const today = startOfDay(new Date());
  const found: DateSuggestion[] = [];
  for (let offset = 1; offset <= 60 && found.length < limit; offset++) {
    for (const sign of [1, -1]) {
      if (found.length >= limit) break;
      const date = addDays(base, sign * offset);
      if (date < today) continue;
      if (![5, 6, 0].includes(date.getDay())) continue;
      const plan = buildDayPlan(date, events);
      if (availabilityLevel(plan, filter) === "libera") {
        found.push({ iso: plan.iso, date, offsetDays: sign * offset });
      }
    }
  }
  return found.sort((a, b) => a.date.getTime() - b.date.getTime());
}

function formatOffset(days: number): string {
  const abs = Math.abs(days);
  const when = days > 0 ? "dopo" : "prima";
  if (abs % 7 === 0) {
    const w = abs / 7;
    return `${w} ${w === 1 ? "settimana" : "settimane"} ${when}`;
  }
  return `${abs} ${abs === 1 ? "giorno" : "giorni"} ${when}`;
}

/* ------------------------------------------------------------------ */
/* Componenti presentazionali riutilizzabili                           */
/* ------------------------------------------------------------------ */

const BLOCK_LINK_BASE: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: "2px",
  fontWeight: 800,
  color: "#b45f0c",
  background: GOLD_BG,
  border: `1px solid ${AMBER_BORDER}`,
  borderRadius: "999px",
  textDecoration: "none",
  whiteSpace: "nowrap",
};

/** Pillola viola "AMICI" per gli slot occupati da eventi amici (senza contratto). */
function AmiciPill({ compact = false }: { compact?: boolean }) {
  return (
    <span
      title="Evento Amici · Preventivo-Promemoria, nessun contratto formale"
      style={{
        display: "inline-block",
        background: "#6366f1",
        color: "#ffffff",
        borderRadius: "999px",
        padding: compact ? "0 5px" : "1px 8px",
        fontSize: compact ? "0.52rem" : "0.62rem",
        fontWeight: 800,
        letterSpacing: "0.4px",
        lineHeight: 1.6,
        whiteSpace: "nowrap",
        verticalAlign: "middle",
      }}
    >
      AMICI
    </span>
  );
}

/** Slot libero selezionato dal calendario, in attesa della scelta contratto / opzione rapida. */
interface SlotChoice {
  iso: string;
  turno?: OptionTurno;
  exclusive?: boolean;
  formula?: OptionFormula;
}

/** Pulsante rapido per bloccare una data/turno dal calendario (apre la scelta contratto / opzione). */
function BloccaLink({
  iso,
  turno,
  exclusive = false,
  compact = false,
  mini = false,
  title,
  formula,
  onChoose,
}: {
  iso: string;
  turno?: "pranzo" | "cena";
  exclusive?: boolean;
  compact?: boolean;
  /** Solo icona "＋": per le righe sala dentro le celle strette. */
  mini?: boolean;
  title?: string;
  formula?: OptionFormula;
  onChoose: (slot: SlotChoice) => void;
}) {
  return (
    <button
      type="button"
      title={title ?? "Blocca questa data"}
      aria-label={title ?? "Blocca questa data"}
      onClick={() =>
        onChoose({ iso, turno, exclusive, formula: formula ?? (exclusive ? "esclusiva" : "sala_bianca") })
      }
      style={{
        ...BLOCK_LINK_BASE,
        fontFamily: "inherit",
        cursor: "pointer",
        flex: "0 0 auto",
        fontSize: compact || mini ? "0.6rem" : "0.72rem",
        padding: mini ? "0 5px" : compact ? "1px 6px" : "3px 9px",
      }}
    >
      {mini ? "＋" : "＋ Blocca"}
    </button>
  );
}

const MODAL_OVERLAY: CSSProperties = {
  position: "fixed",
  top: 0,
  left: 0,
  width: "100vw",
  height: "100vh",
  background: "rgba(30,27,24,0.55)",
  backdropFilter: "blur(6px)",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  zIndex: 1100,
  padding: "1.2rem",
};

const MODAL_INPUT: CSSProperties = {
  width: "100%",
  padding: "0.65rem 0.75rem",
  borderRadius: "10px",
  border: "1px solid #e2d7c7",
  background: "#fdfbf7",
  color: "#1e1b18",
  fontWeight: 600,
  fontFamily: "inherit",
  fontSize: "0.92rem",
  outline: "none",
  boxSizing: "border-box",
};

const MODAL_LABEL: CSSProperties = {
  fontSize: "0.72rem",
  fontWeight: 800,
  color: "#78716c",
  display: "block",
  marginBottom: "0.3rem",
  textTransform: "uppercase",
  letterSpacing: "0.5px",
};

function ChoiceChip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      style={{
        flex: "1 1 0",
        padding: "0.55rem 0.7rem",
        borderRadius: "10px",
        cursor: "pointer",
        fontFamily: "inherit",
        fontSize: "0.84rem",
        fontWeight: 700,
        textAlign: "center",
        border: `1.5px solid ${active ? COLOR_PENDING : "#e2d7c7"}`,
        background: active ? "#fff7ed" : "#ffffff",
        color: active ? "#b45f0c" : "#544e45",
        boxShadow: active ? "0 3px 10px rgba(229,140,44,0.18)" : "none",
      }}
    >
      {children}
    </button>
  );
}

function ViewTab({
  active,
  onClick,
  icon,
  label,
}: {
  active: boolean;
  onClick: () => void;
  icon: string;
  label: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: "0.45rem",
        padding: "0.65rem 1.1rem",
        borderRadius: "12px",
        border: active ? `2px solid ${AMBER_BG}` : "1px solid #e8e2d9",
        background: active
          ? `linear-gradient(135deg, ${COLOR_PENDING} 0%, ${COLOR_PENDING_DARK} 100%)`
          : "#fdfbf7",
        color: active ? "#ffffff" : "#544e45",
        fontFamily: "inherit",
        fontWeight: 800,
        fontSize: "0.85rem",
        cursor: "pointer",
        boxShadow: active ? "0 6px 16px rgba(229,140,44,0.28)" : "none",
        transition: "all 0.18s ease",
        whiteSpace: "nowrap",
      }}
    >
      <span aria-hidden style={{ fontSize: "1rem" }}>
        {icon}
      </span>
      {label}
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* Componente principale                                               */
/* ------------------------------------------------------------------ */

export default function CalendarioClient({
  quotes,
  signedPdfs,
  pendingContracts = [],
  quickOptions = [],
  initialMonth,
  gcalEvents = [],
  gcalAuth,
  gcalAnomalies = [],
  gcalWriteEnabled = false,
  initialBannerMessage,
  initialView,
  initialDate,
  localAppointments = [],
  registeredClients = [],
  paidQuoteIds = [],
  loadedWindow,
  calendarRev,
  schedaOverrides = {},
  currentStaffName,
  roleMode = "admin",
  onFocusAppointmentDate,
}: CalendarioClientProps) {
  const isSegreteria = roleMode === "segreteria";
  const defaultStaffName = currentStaffName || (isSegreteria ? "Simona" : "Roberto Sola");
  const router = useRouter();
  const [activeQuotes, setActiveQuotes] = useState<any[]>(quotes);
  const [activeGcalEvents, setActiveGcalEvents] = useState<GoogleCalendarEvent[]>(gcalEvents);
  const [activeAppointments, setActiveAppointments] = useState<Appointment[]>(localAppointments);
  const [activePaidQuoteIds, setActivePaidQuoteIds] = useState<string[]>(paidQuoteIds);
  const [activeSchedaOverrides, setActiveSchedaOverrides] = useState<Record<string, CalendarSchedaUnica>>(schedaOverrides);
  const [currentWindow, setCurrentWindow] = useState<{ start: string; end: string } | undefined>(
    loadedWindow
  );
  const [loadingWindow, setLoadingWindow] = useState(false);
  const [windowError, setWindowError] = useState<string | null>(null);
  const [windowRetryNonce, setWindowRetryNonce] = useState<number>(0);

  useEffect(() => {
    setActiveQuotes(quotes);
    setActiveGcalEvents(gcalEvents);
    setActiveAppointments(localAppointments);
    setActivePaidQuoteIds(paidQuoteIds);
    setActiveSchedaOverrides(schedaOverrides);
    setCurrentWindow(loadedWindow);
    setWindowError(null);
  }, [quotes, gcalEvents, localAppointments, paidQuoteIds, schedaOverrides, loadedWindow]);

  // Supporta parametro mese iniziale (es. 2027-07) o fallback mese corrente.
  const [currentMonth, setCurrentMonth] = useState<Date>(() => {
    if (initialMonth && /^\d{4}-\d{2}$/.test(initialMonth)) {
      const [y, m] = initialMonth.split("-").map(Number);
      return new Date(y, m - 1, 1);
    }
    if (initialDate && /^\d{4}-\d{2}-\d{2}$/.test(initialDate)) {
      const [y, m] = initialDate.split("-").map(Number);
      return new Date(y, m - 1, 1);
    }
    return new Date();
  });

  useEffect(() => {
    if (!currentWindow?.start || !currentWindow?.end) return;
    const activeYmStart = format(currentMonth, "yyyy-MM-01");
    if (activeYmStart >= currentWindow.start && activeYmStart <= currentWindow.end) {
      setWindowError(null);
      return;
    }

    const ym = format(currentMonth, "yyyy-MM");
    const controller = new AbortController();
    let cancelled = false;
    setLoadingWindow(true);
    setWindowError(null);
    fetch(`/api/calendario-window?month=${ym}`, {
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(`Errore HTTP ${res.status}`);
        }
        return res.json();
      })
      .then((data) => {
        if (cancelled || !data) return;
        if (Array.isArray(data.quotes)) setActiveQuotes(data.quotes);
        if (Array.isArray(data.gcalEvents)) setActiveGcalEvents(data.gcalEvents);
        if (Array.isArray(data.localAppointments)) setActiveAppointments(data.localAppointments);
        if (Array.isArray(data.paidQuoteIds)) setActivePaidQuoteIds(data.paidQuoteIds);
        if (data.schedaOverrides && typeof data.schedaOverrides === "object") {
          setActiveSchedaOverrides(data.schedaOverrides);
        }
        if (data.loadedWindow) setCurrentWindow(data.loadedWindow);
        setWindowError(null);
      })
      .catch((err) => {
        if (cancelled || err?.name === "AbortError") return;
        setWindowError(
          `Impossibile caricare gli eventi di ${format(currentMonth, "MM/yyyy")}. Non fare affidamento sulle celle vuote prima di riprovare.`
        );
      })
      .finally(() => {
        if (!cancelled) setLoadingWindow(false);
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [currentMonth, currentWindow, windowRetryNonce]);

  const [viewMode, setViewMode] = useState<ViewMode>(initialView || "griglia");
  const [selectedDayIso, setSelectedDayIso] = useState<string>(() =>
    initialDate && /^\d{4}-\d{2}-\d{2}$/.test(initialDate)
      ? initialDate
      : format(new Date(), "yyyy-MM-dd")
  );
  const [activeFilter, setActiveFilter] = useState<string>("tutti");
  const [locationFilter, setLocationFilter] = useState<LocationKey>("tutte");
  const [expandedMobileDays, setExpandedMobileDays] = useState<Record<string, boolean>>({});
  const [eventsList, setEventsList] = useState<CalendarEvent[]>(() =>
    buildEvents(activeQuotes, signedPdfs, pendingContracts, new Date(), quickOptions, activeGcalEvents, activeAppointments, activePaidQuoteIds, activeSchedaOverrides)
  );
  useEffect(() => {
    setEventsList(
      buildEvents(activeQuotes, signedPdfs, pendingContracts, new Date(), quickOptions, activeGcalEvents, activeAppointments, activePaidQuoteIds, activeSchedaOverrides)
    );
  }, [activeQuotes, signedPdfs, pendingContracts, quickOptions, activeGcalEvents, activeAppointments, activePaidQuoteIds, activeSchedaOverrides]);
  const [selectedEvent, setSelectedEvent] = useState<CalendarEvent | null>(null);
  const [editForm, setEditForm] = useState<CalendarEvent | null>(null);
  const [schedaForm, setSchedaForm] = useState<CalendarSchedaUnica | null>(null);
  const [schedaSaving, setSchedaSaving] = useState(false);
  const [schedaFeedback, setSchedaFeedback] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [autoSaveStatus, setAutoSaveStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [autoSaveTime, setAutoSaveTime] = useState<string>("");
  const [consentShareData, setConsentShareData] = useState<{
    consentUrl: string;
    qrSvg: string;
    whatsappUrl: string;
    mailtoUrl: string;
    clientCode: string;
  } | null>(null);
  const [qrDrawerOpen, setQrDrawerOpen] = useState(false);
  const [consentLoading, setConsentLoading] = useState(false);
  const [consentCopied, setConsentCopied] = useState(false);
  const [consentEmailSending, setConsentEmailSending] = useState(false);
  const [consentFeedback, setConsentFeedback] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const modalPressedOutsideRef = useRef(false);
  const lastSavedSnapshotRef = useRef<string>("");
  const autoSaveTimerRef = useRef<number | null>(null);
  const schedaFormRef = useRef<CalendarSchedaUnica | null>(null);
  const selectedEventRef = useRef<CalendarEvent | null>(null);
  schedaFormRef.current = schedaForm;
  selectedEventRef.current = selectedEvent;

  // Chiusura sicura da tastiera (Esc) sul modal Scheda Unica con flush auto-save
  useEffect(() => {
    if (!selectedEvent) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        handleCloseSchedaModal();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedEvent]);

  // Modale Associazione CRM per eventi Google Calendar
  const [associateModalOpen, setAssociateModalOpen] = useState(false);
  const [assocEvent, setAssocEvent] = useState<CalendarEvent | null>(null);
  const [assocNome, setAssocNome] = useState("");
  const [assocCognome, setAssocCognome] = useState("");
  const [assocEmail, setAssocEmail] = useState("");
  const [assocTelefono, setAssocTelefono] = useState("");
  const [assocNote, setAssocNote] = useState("");
  const [assocPending, setAssocPending] = useState(false);
  const [assocMessage, setAssocMessage] = useState("");

  const handleOpenAssociateModal = (evt: CalendarEvent) => {
    if (isSegreteria) return;
    setAssocEvent(evt);
    const clean = (evt.clientName || "").replace(/^\?\s*/, "").replace(/^VP\s*[-:]?\s*/i, "").trim();
    const parts = clean.split(" ");
    setAssocNome(parts[0] || "");
    setAssocCognome(parts.slice(1).join(" ") || "");
    setAssocTelefono(evt.telefono || "");
    setAssocEmail(evt.email || "");
    setAssocNote(evt.note || "");
    setAssocMessage("");
    setAssociateModalOpen(true);
  };

  const handleConfirmAssociate = async () => {
    if (!assocEvent) return;
    setAssocPending(true);
    setAssocMessage("");
    try {
      const res = await associateGCalAction(assocEvent.id.replace(/^gcal-/, ""), {
        nome: assocNome,
        cognome: assocCognome,
        email: assocEmail,
        telefono: assocTelefono,
        note: assocNote,
      });
      if (res.success) {
        setEventsList((prev) =>
          prev.map((e) =>
            e.id === assocEvent.id
              ? {
                  ...e,
                  clientName: `${assocNome} ${assocCognome}`.trim(),
                  telefono: assocTelefono,
                  email: assocEmail,
                  hasIncompleteData: false,
                }
              : e
          )
        );
        if (selectedEvent && selectedEvent.id === assocEvent.id) {
          setSelectedEvent((prev) =>
            prev
              ? {
                  ...prev,
                  clientName: `${assocNome} ${assocCognome}`.trim(),
                  telefono: assocTelefono,
                  email: assocEmail,
                  hasIncompleteData: false,
                }
              : null
          );
        }
        setAssocMessage("✓ Scheda cliente CRM creata e associata!");
        setTimeout(() => {
          setAssociateModalOpen(false);
        }, 1200);
      } else {
        setAssocMessage("Errore durante l'associazione.");
      }
    } catch (err: any) {
      setAssocMessage(err?.message || "Errore di connessione.");
    } finally {
      setAssocPending(false);
    }
  };

  // Opzione rapida 7gg: scelta slot, modale compatto e feedback
  const [slotChoice, setSlotChoice] = useState<SlotChoice | null>(null);
  const [slotSelectedClient, setSlotSelectedClient] = useState<RegisteredClientOption | null>(null);
  const [slotClientSearch, setSlotClientSearch] = useState("");

  const [optionModalOpen, setOptionModalOpen] = useState(false);
  const [optClientMode, setOptClientMode] = useState<"existing" | "new">("existing");
  const [optSelectedClient, setOptSelectedClient] = useState<RegisteredClientOption | null>(null);
  const [optClientSearch, setOptClientSearch] = useState("");
  const [optNome, setOptNome] = useState("");
  const [optTelefono, setOptTelefono] = useState("");
  const [optEmail, setOptEmail] = useState("");
  const [optData, setOptData] = useState("");
  const [optTurno, setOptTurno] = useState<OptionTurno>("intera_giornata");
  const [optFormula, setOptFormula] = useState<OptionFormula>("esclusiva");
  const [optScadenzaGiorni, setOptScadenzaGiorni] = useState<number>(7);
  const [optNote, setOptNote] = useState("");
  const [optSaving, setOptSaving] = useState(false);
  const [optExtending, setOptExtending] = useState(false);
  const [optCustomExpiry, setOptCustomExpiry] = useState("");
  const [optError, setOptError] = useState("");
  const [toast, setToast] = useState("");

  // Pannelli secondari richiudibili (così il calendario resta subito in primo piano stile Google Calendar)
  const [gcalPanelOpen, setGcalPanelOpen] = useState<boolean>(
    () => !gcalAuth?.connected || gcalAnomalies.length > 0 || Boolean(initialBannerMessage)
  );

  // Conferma esplicita annullamento evento
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState<boolean>(false);
  const [cancelReason, setCancelReason] = useState<string>("");
  const [cancelPending, setCancelPending] = useState<boolean>(false);
  const [cancelError, setCancelError] = useState<string>("");

  const [remoteClientPool, setRemoteClientPool] = useState<RegisteredClientOption[]>([]);

  useEffect(() => {
    if (isSegreteria) return;
    const rawQuery = (optionModalOpen ? optClientSearch : slotClientSearch).trim();
    if (rawQuery.length < 2) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      fetch(`/api/admin/clients-search?q=${encodeURIComponent(rawQuery)}&limit=15`, {
        signal: controller.signal,
      })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          const items = Array.isArray(data?.clients) ? data.clients : [];
          if (items.length === 0) return;
          setRemoteClientPool((prev) => {
            const byId = new Map<string, RegisteredClientOption>();
            for (const c of prev) byId.set(c.id, c);
            for (const item of items) {
              if (!item?.id) continue;
              byId.set(String(item.id), {
                id: String(item.id),
                nome: String(item.nome || "").trim(),
                cognome: String(item.cognome || "").trim(),
                partner: item.partner ? String(item.partner) : undefined,
                email: String(item.email || "").trim(),
                telefono: String(item.telefono || "").trim(),
                provenienza: "Rubrica CRM",
                tags: Array.isArray(item.tags) ? item.tags : [],
              });
            }
            return Array.from(byId.values());
          });
        })
        .catch(() => undefined);
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [isSegreteria, optionModalOpen, optClientSearch, slotClientSearch]);

  const combinedRegisteredClients = useMemo(() => {
    if (remoteClientPool.length === 0) return registeredClients;
    const byId = new Map<string, RegisteredClientOption>();
    for (const c of registeredClients) byId.set(c.id, c);
    for (const c of remoteClientPool) {
      if (!byId.has(c.id)) byId.set(c.id, c);
    }
    return Array.from(byId.values());
  }, [registeredClients, remoteClientPool]);

  const filteredSlotClients = useMemo(() => {
    const q = slotClientSearch.trim().toLowerCase();
    if (!q) return combinedRegisteredClients.slice(0, 6);
    return combinedRegisteredClients.filter((c) =>
      `${c.nome} ${c.cognome} ${c.partner || ""} ${c.telefono} ${c.email}`.toLowerCase().includes(q)
    );
  }, [combinedRegisteredClients, slotClientSearch]);

  const filteredOptClients = useMemo(() => {
    const q = optClientSearch.trim().toLowerCase();
    if (!q) return combinedRegisteredClients.slice(0, 8);
    return combinedRegisteredClients.filter((c) =>
      `${c.nome} ${c.cognome} ${c.partner || ""} ${c.telefono} ${c.email}`.toLowerCase().includes(q)
    );
  }, [combinedRegisteredClients, optClientSearch]);

  // Google Calendar OAuth: stato sincronizzazione live e anomalie
  const [isSyncingGCal, setIsSyncingGCal] = useState(false);
  const [syncMsg, setSyncMsg] = useState(initialBannerMessage || "");
  const [dismissingAnomalyId, setDismissingAnomalyId] = useState<string | null>(null);
  const pendingGCalPopupSyncRef = useRef(false);
  const handleSyncLiveRef = useRef<() => Promise<void>>(async () => {});
  const lastRevRef = useRef<string>(calendarRev || gcalAuth?.last_synced_at || "");
  const livePollInFlightRef = useRef(false);
  const lastFocusCheckAtRef = useRef(0);
  const liveBackoffRef = useRef(0);
  const gcalAccountEmail = gcalAuth?.email || "segreteriatda@gmail.com";

  useEffect(() => {
    const next = calendarRev || gcalAuth?.last_synced_at || "";
    if (next) lastRevRef.current = next;
  }, [calendarRev, gcalAuth?.last_synced_at]);

  // Live sync "in simbiosi" con Google Calendar:
  // - Controlla solo calendar_rev (zero egress se invariato) ogni 4s SOLO a scheda visibile (!document.hidden).
  // - Rientro sulla finestra/tab triggera un check immediato (throttle 2s).
  // - Backoff esponenziale su errori 429/5xx fino a 60s per garantire massima stabilità.
  useEffect(() => {
    if (!gcalAuth?.connected) return;
    let disposed = false;
    let timerId: number | null = null;
    const POLL_BASE_MS = 4_000;
    const MAX_BACKOFF_MS = 60_000;

    const runLiveCheck = async () => {
      if (disposed || livePollInFlightRef.current) return;
      if (typeof document !== "undefined" && document.hidden) return;
      livePollInFlightRef.current = true;
      try {
        const ym = format(currentMonth, "yyyy-MM");
        const qs = new URLSearchParams({ month: ym, live: "1" });
        if (lastRevRef.current) qs.set("sinceRev", lastRevRef.current);
        const res = await fetch(`/api/calendario-window?${qs.toString()}`, {
          cache: "no-store",
        });
        if (!res.ok) {
          if (res.status === 429 || res.status >= 500) {
            liveBackoffRef.current = Math.min(
              MAX_BACKOFF_MS,
              liveBackoffRef.current > 0 ? liveBackoffRef.current * 2 : POLL_BASE_MS * 2
            );
          }
          return;
        }
        liveBackoffRef.current = 0;
        const data = await res.json();
        if (disposed || !data) return;
        if (data.rev) lastRevRef.current = String(data.rev);
        if (data.unchanged === false) {
          if (Array.isArray(data.quotes)) setActiveQuotes(data.quotes);
          if (Array.isArray(data.gcalEvents)) setActiveGcalEvents(data.gcalEvents);
          if (Array.isArray(data.localAppointments)) setActiveAppointments(data.localAppointments);
          if (Array.isArray(data.paidQuoteIds)) setActivePaidQuoteIds(data.paidQuoteIds);
          if (data.schedaOverrides && typeof data.schedaOverrides === "object") {
            setActiveSchedaOverrides(data.schedaOverrides);
          }
          if (data.loadedWindow) setCurrentWindow(data.loadedWindow);
          setToast("🔄 Calendario aggiornato da Google Calendar");
          window.setTimeout(() => setToast(""), 3500);
        }
      } catch {
        liveBackoffRef.current = Math.min(
          MAX_BACKOFF_MS,
          liveBackoffRef.current > 0 ? liveBackoffRef.current * 2 : POLL_BASE_MS * 2
        );
      } finally {
        livePollInFlightRef.current = false;
      }
    };

    const scheduleNext = () => {
      if (disposed) return;
      const delay = liveBackoffRef.current > 0 ? liveBackoffRef.current : POLL_BASE_MS;
      timerId = window.setTimeout(async () => {
        await runLiveCheck();
        scheduleNext();
      }, delay);
    };

    const onVisibilityOrFocus = () => {
      if (typeof document !== "undefined" && document.hidden) return;
      const nowMs = Date.now();
      if (nowMs - lastFocusCheckAtRef.current < 2_000) return;
      lastFocusCheckAtRef.current = nowMs;
      void runLiveCheck();
    };

    scheduleNext();
    document.addEventListener("visibilitychange", onVisibilityOrFocus);
    window.addEventListener("focus", onVisibilityOrFocus);
    return () => {
      disposed = true;
      if (timerId !== null) window.clearTimeout(timerId);
      document.removeEventListener("visibilitychange", onVisibilityOrFocus);
      window.removeEventListener("focus", onVisibilityOrFocus);
    };
  }, [gcalAuth?.connected, currentMonth]);

  const handleOpenGoogleCalendar = (url: string, helperToast?: string) => {
    pendingGCalPopupSyncRef.current = Boolean(gcalAuth?.connected);
    openGoogleCalendarPopup(url);
    if (helperToast) {
      setToast(helperToast);
      window.setTimeout(() => setToast(""), 5500);
    }
  };

  useEffect(() => {
    if (!gcalAuth?.connected) return;
    const onFocusReturn = () => {
      if (!pendingGCalPopupSyncRef.current) return;
      pendingGCalPopupSyncRef.current = false;
      void handleSyncLiveRef.current();
    };
    window.addEventListener("focus", onFocusReturn);
    return () => window.removeEventListener("focus", onFocusReturn);
  }, [gcalAuth?.connected]);

  const handleDismissAnomaly = async (anomalyId: string) => {
    setDismissingAnomalyId(anomalyId);
    try {
      await dismissGCalAnomalyAction(anomalyId);
      router.refresh();
    } finally {
      setDismissingAnomalyId(null);
    }
  };

  const handleSyncLive = async () => {
    if (isSyncingGCal) return;
    setIsSyncingGCal(true);
    setSyncMsg("");
    try {
      const res = await syncGCalLiveAction();
      if (res.success) {
        const count = "count" in res && typeof res.count === "number" ? res.count : 0;
        setSyncMsg(
          count > 0
            ? `✅ Sincronizzazione completata · ${count} eventi aggiornati.`
            : "✅ Sincronizzazione completata. Calendario aggiornato."
        );
        router.refresh();
      } else {
        const error = "error" in res ? String(res.error ?? "") : "";
        const messages: Record<string, string> = {
          non_connesso: "Google Calendar non è connesso. Effettua prima il collegamento OAuth.",
          configurazione_oauth_mancante:
            "Configurazione OAuth mancante sul server. Contatta l'amministratore.",
          refresh_token_fallito:
            "Sessione Google scaduta. Disconnetti e riconnetti Google Calendar.",
          download_eventi_fallito:
            "Impossibile scaricare gli eventi da Google Calendar. Riprova tra poco.",
        };
        setSyncMsg(`⚠️ ${messages[error] || "Sincronizzazione non riuscita. Riprova."}`);
      }
    } catch (err: any) {
      setSyncMsg(err?.message || "Errore di connessione durante la sincronizzazione.");
    } finally {
      setIsSyncingGCal(false);
    }
  };
  handleSyncLiveRef.current = handleSyncLive;

  const handleDisconnect = async () => {
    if (
      !window.confirm(
        "Disconnettere Google Calendar (segreteriatda@gmail.com)? La sincronizzazione automatica verrà interrotta."
      )
    )
      return;
    setSyncMsg("");
    try {
      const res = await disconnectGCalAction();
      if (res.success) {
        setSyncMsg("✅ Google Calendar disconnesso.");
        router.refresh();
      } else {
        setSyncMsg("⚠️ Impossibile disconnettere Google Calendar. Riprova.");
      }
    } catch (err: any) {
      setSyncMsg(err?.message || "Errore di connessione durante la disconnessione.");
    }
  };

  const formatSyncDate = (value?: string) => {
    if (!value) return "mai";
    const parsed = parseISO(value);
    if (Number.isNaN(parsed.getTime())) return String(value);
    return format(parsed, "dd/MM/yyyy 'alle' HH:mm", { locale: it });
  };

  const [highlightIso, setHighlightIso] = useState("");

  const selectSpecificDay = (nextIso: string, openDayView = false) => {
    if (!nextIso || !/^\d{4}-\d{2}-\d{2}$/.test(nextIso)) return;
    const d = parseISO(nextIso);
    if (Number.isNaN(d.getTime())) return;
    setSelectedDayIso(nextIso);
    if (d.getMonth() !== currentMonth.getMonth() || d.getFullYear() !== currentMonth.getFullYear()) {
      setCurrentMonth(new Date(d.getFullYear(), d.getMonth(), 1));
    }
    if (openDayView) {
      setViewMode("giorno");
    }
  };

  const stepSelectedDay = (deltaDays: number, currentIso: string) => {
    const d = parseISO(currentIso);
    if (Number.isNaN(d.getTime())) return;
    const next = addDays(d, deltaDays);
    selectSpecificDay(format(next, "yyyy-MM-dd"));
  };

  const handleGoToday = () => {
    const now = new Date();
    const todayIsoStr = format(now, "yyyy-MM-dd");
    selectSpecificDay(todayIsoStr);
    setHighlightIso(todayIsoStr);
    window.setTimeout(() => setHighlightIso((cur) => (cur === todayIsoStr ? "" : cur)), 2500);
  };

  const openOptionModal = (preset?: {
    iso?: string;
    turno?: OptionTurno;
    formula?: OptionFormula;
    client?: RegisteredClientOption | null;
  }) => {
    if (isSegreteria) return;
    const client = preset?.client ?? slotSelectedClient;
    if (client) {
      setOptClientMode("existing");
      setOptSelectedClient(client);
      setOptNome(`${client.nome} ${client.cognome}${client.partner ? ` & ${client.partner}` : ""}`.trim());
      setOptTelefono(client.telefono || "");
      setOptEmail(client.email || "");
    } else {
      setOptClientMode(registeredClients.length > 0 ? "existing" : "new");
      setOptSelectedClient(null);
      setOptNome("");
      setOptTelefono("");
      setOptEmail("");
    }
    setOptClientSearch("");
    setOptData(preset?.iso ?? "");
    const resolvedFormula: OptionFormula = preset?.formula ?? "esclusiva";
    setOptFormula(resolvedFormula);
    setOptTurno(preset?.turno ?? (resolvedFormula === "esclusiva" ? "intera_giornata" : "pranzo"));
    setOptScadenzaGiorni(7);
    setOptNote("");
    setOptError("");
    setSlotChoice(null);
    setOptionModalOpen(true);
  };

  const handleChooseSlot = (slot: SlotChoice) => {
    if (isSegreteria) return;
    setSlotSelectedClient(null);
    setSlotClientSearch("");
    setSlotChoice(slot);
  };

  const handleChooseContract = (slot: SlotChoice, client?: RegisteredClientOption | null) => {
    const target = client ?? slotSelectedClient;
    const params = [`data=${slot.iso}`];
    if (slot.turno) params.push(`turno=${slot.turno}`);
    if (slot.exclusive) params.push("tipo_esclusiva=esclusiva");
    if (target) {
      if (target.nome) params.push(`nome=${encodeURIComponent(target.nome)}`);
      if (target.cognome) params.push(`cognome=${encodeURIComponent(target.cognome)}`);
      if (target.partner) params.push(`partner=${encodeURIComponent(target.partner)}`);
      if (target.telefono) params.push(`telefono=${encodeURIComponent(target.telefono)}`);
      if (target.email) params.push(`email=${encodeURIComponent(target.email)}`);
      params.push(`client_id=${encodeURIComponent(target.id)}`);
    }
    params.push("open=1");
    setSlotChoice(null);
    router.push(`/admin/contratti?${params.join("&")}`);
  };

  const handleSaveQuickOption = async (e: React.FormEvent) => {
    e.preventDefault();
    if (optSaving) return;
    if (!optNome.trim()) return setOptError("Inserisci il nome del cliente o degli sposi.");
    if (!optTelefono.trim()) return setOptError("Il telefono è obbligatorio.");
    if (!optData) return setOptError("Seleziona la data dell'evento.");

    setOptError("");
    setOptSaving(true);
    try {
      const res = await saveQuickCalendarOptionAction({
        clientId: optSelectedClient?.id,
        nome: optNome.trim(),
        telefono: optTelefono.trim(),
        email: optEmail.trim() || undefined,
        dataEvento: optData,
        turno: optTurno,
        formula: optFormula,
        scadenzaGiorni: optScadenzaGiorni,
        note: optNote.trim() || undefined,
      });
      if (!res.success) {
        setOptError(res.error || "Impossibile fissare l'opzione. Riprova.");
        return;
      }
      if (res.option) {
        const projected = quickOptionToEvents(res.option);
        setEventsList((prev) => [
          ...prev.filter((ev) => !ev.id.startsWith("demo-")),
          ...projected,
        ]);
        const [y, m] = res.option.data_evento.split("-").map(Number);
        if (y && m) setCurrentMonth(new Date(y, m - 1, 1));
      }
      setOptionModalOpen(false);
      setToast(`Opzione fissata (${optScadenzaGiorni}gg · scadenza + data evento): ${optNome.trim()}`);
      window.setTimeout(() => setToast(""), 4000);
    } catch (err) {
      console.error("Errore salvataggio opzione rapida:", err);
      setOptError("Errore di connessione. Riprova tra qualche istante.");
    } finally {
      setOptSaving(false);
    }
  };

  const handleExtendQuickOption = async (
    evt: CalendarEvent,
    opts: { addDays?: number; newExpiryIso?: string }
  ) => {
    if (!evt.quoteId || optExtending) return;
    setOptExtending(true);
    try {
      const res = await extendQuickCalendarOptionAction({
        quoteId: evt.quoteId,
        addDays: opts.addDays,
        newExpiryIso: opts.newExpiryIso,
      });
      if (!res.success) {
        window.alert(res.error || "Impossibile prorogare l'opzione.");
        return;
      }
      if (res.option) {
        const updatedEvents = quickOptionToEvents(res.option);
        setEventsList((prev) => [
          ...prev.filter((ev) => !(ev.isQuickOption && ev.quoteId === evt.quoteId)),
          ...updatedEvents,
        ]);
        const matchingSelected =
          updatedEvents.find((ev) => ev.id === evt.id) || updatedEvents[0];
        if (matchingSelected) setSelectedEvent(matchingSelected);
      }
      setOptCustomExpiry("");
      const scadStr = res.newExpiryIso ? formatDateOnly(res.newExpiryIso) : "";
      setToast(`Proroga salvata${scadStr ? ` — nuova scadenza ${scadStr}` : ""}`);
      window.setTimeout(() => setToast(""), 4000);
    } finally {
      setOptExtending(false);
    }
  };

  const handleReleaseQuickOption = async (evt: CalendarEvent) => {
    if (!evt.quoteId) return;
    if (!window.confirm(`Rilasciare l'opzione di ${evt.clientName}? Lo slot tornerà libero e la storia resterà in Scheda Cliente.`)) return;
    const res = await releaseQuickCalendarOptionAction(evt.quoteId);
    if (!res.success) {
      window.alert("Impossibile rilasciare l'opzione.");
      return;
    }
    setEventsList((prev) =>
      prev.filter((ev) => !(ev.id === evt.id || (ev.isQuickOption && evt.quoteId && ev.quoteId === evt.quoteId)))
    );
    setSelectedEvent(null);
    setEditForm(null);
  };

  const handleConfirmCancelEvent = async () => {
    if (!selectedEvent || cancelPending) return;
    setCancelPending(true);
    setCancelError("");
    try {
      const targetQuoteId =
        selectedEvent.quoteId ||
        selectedEvent.id.replace(/^(pending|quick)-/, "");
      if (selectedEvent.isGCal) {
        // Evento sincronizzato da Google Calendar: in Sola Lettura lo nascondiamo solo visivamente avvisando l'utente
        setCancelError(
          gcalWriteEnabled
            ? "Annulla questo evento direttamente dal calendario Google o dalla Scheda Evento."
            : "🛡️ Modalità Sola Lettura attiva: questo evento proviene dal Google Calendar di Roberto e non può essere cancellato dal gestionale per proteggere il calendario reale."
        );
        return;
      }
      const res = await cancelCalendarEventAction({
        quoteId: targetQuoteId,
        reason: cancelReason.trim() || undefined,
        isQuickOption: Boolean(selectedEvent.isQuickOption),
      });
      if (!res.success) {
        setCancelError(res.error || "Impossibile annullare l'evento.");
        return;
      }
      setEventsList((prev) => prev.filter((ev) => ev.id !== selectedEvent.id));
      setCancelConfirmOpen(false);
      setCancelReason("");
      setSelectedEvent(null);
      setEditForm(null);
      setToast(`🚫 Evento annullato (${selectedEvent.clientName}): slot liberato, anagrafica conservata nel CRM.`);
      window.setTimeout(() => setToast(""), 5000);
      router.refresh();
    } catch (err: any) {
      setCancelError(err?.message || "Errore durante l'annullamento.");
    } finally {
      setCancelPending(false);
    }
  };

  const days = eachDayOfInterval({
    start: startOfMonth(currentMonth),
    end: endOfMonth(currentMonth)
  });

  // Piano "colpo d'occhio" per ogni giorno (disponibilità sempre veritiera,
  // indipendente dal filtro attivo che agisce solo sui dettagli).
  const dayPlans = days.map((day) => ({ day, plan: buildDayPlan(day, eventsList) }));
  // Il 1° del mese deve cadere sulla colonna giusta (settimana da Lunedì).
  const leadingBlanks = days.length ? (days[0].getDay() + 6) % 7 : 0;

  /** Tutti gli eventi del giorno, indipendentemente dal filtro attivo. */
  const getEventsForDayRaw = (day: Date) => {
    return eventsList.filter(e => {
      if (!e.data) return false;
      try {
        return isSameDay(parseISO(e.data), day);
      } catch {
        return false;
      }
    });
  };

  const getEventsForDay = (day: Date) => {
    let base = getEventsForDayRaw(day);

    if (locationFilter !== "tutte") {
      base = base.filter((e) => {
        if (locationFilter === "villa_pagodina") {
          return e.location === "villa_pagodina" || e.sala === "villa_pagodina" || e.tipo === "villa_pagodina";
        }
        if (locationFilter === "sala_tufo") {
          return e.location === "sala_tufo" || e.sala === "sala_tufo";
        }
        if (locationFilter === "sala_bianca") {
          return e.location === "sala_bianca" || e.sala === "sala_bianca";
        }
        if (locationFilter === "giardino") {
          return isGardenOnlyEvent(e);
        }
        if (locationFilter === "laterradegliaranci") {
          return e.location !== "villa_pagodina" && e.sala !== "villa_pagodina";
        }
        return true;
      });
    }

    if (activeFilter === "tutti") return base;

    return base.filter((e) => {
      if (activeFilter === "wedding") return e.tipo === "wedding";
      if (activeFilter === "privato") return e.tipo === "privato" || e.tipo === "villa_pagodina";
      if (activeFilter === "visita") return e.tipo === "visita";
      if (activeFilter === "esclusiva") {
        return isExclusiveEvent(e);
      }
      if (activeFilter === "opzione") return Boolean(e.isPending || e.status === "opzione");
      return true;
    });
  };

  const handlePrevMonth = () => {
    setCurrentMonth(new Date(currentMonth.getFullYear(), currentMonth.getMonth() - 1, 1));
  };

  const handleNextMonth = () => {
    setCurrentMonth(new Date(currentMonth.getFullYear(), currentMonth.getMonth() + 1, 1));
  };

  const persistSchedaSilently = async (
    targetEvt: CalendarEvent,
    targetForm: CalendarSchedaUnica,
    options?: { autoSave?: boolean }
  ) => {
    const snap = JSON.stringify(targetForm);
    setAutoSaveStatus("saving");
    if (!options?.autoSave) {
      setSchedaSaving(true);
      setSchedaFeedback(null);
    }
    try {
      const res = await saveCalendarSchedaUnicaAction({
        eventId: targetEvt.id,
        gcalId: targetEvt.gcalId,
        quoteId: targetEvt.quoteId,
        clientId: targetEvt.clientId,
        isVisita: targetEvt.tipo === "visita",
        autoSave: options?.autoSave,
        scheda: targetForm,
      });
      if (!res.success) {
        setAutoSaveStatus("error");
        setSchedaFeedback({ tone: "err", text: res.error || "Errore durante il salvataggio automatico." });
        return null;
      }
      lastSavedSnapshotRef.current = snap;
      setActiveSchedaOverrides((prev) => ({
        ...prev,
        [res.overrideKey]: res.scheda,
      }));
      const updatedClientName = getSchedaDisplayName(res.scheda, targetEvt.clientName);
      const totalPax = (res.scheda.adulti || 0) + (res.scheda.bambini || 0);
      setSelectedEvent((prev) =>
        prev && prev.id === targetEvt.id
          ? {
              ...prev,
              clientId: res.clientId || prev.clientId,
              clientName: updatedClientName,
              telefono: res.scheda.telefono || prev.telefono,
              email: res.scheda.email || prev.email,
              sottoTipo: res.scheda.sottoTipoEvento || prev.sottoTipo,
              invitati: totalPax > 0 ? totalPax : prev.invitati,
              schedaUnica: res.scheda,
            }
          : prev
      );
      setAutoSaveStatus("saved");
      setAutoSaveTime(format(new Date(), "HH:mm"));
      setSchedaFeedback(null);
      return res;
    } catch (err: any) {
      setAutoSaveStatus("error");
      setSchedaFeedback({
        tone: "err",
        text: err?.message || "Errore di connessione durante il salvataggio.",
      });
      return null;
    } finally {
      if (!options?.autoSave) setSchedaSaving(false);
    }
  };

  // Salvataggio automatico staff (debounce 750ms) — zero bisogno di premere "Salva"
  useEffect(() => {
    if (!selectedEvent || !schedaForm) return;
    const snap = JSON.stringify(schedaForm);
    if (snap === lastSavedSnapshotRef.current) return;
    if (autoSaveTimerRef.current) window.clearTimeout(autoSaveTimerRef.current);
    const evtSnapshot = selectedEvent;
    const formSnapshot = schedaForm;
    autoSaveTimerRef.current = window.setTimeout(() => {
      void persistSchedaSilently(evtSnapshot, formSnapshot, { autoSave: true });
    }, 750);
    return () => {
      if (autoSaveTimerRef.current) window.clearTimeout(autoSaveTimerRef.current);
    };
  }, [schedaForm, selectedEvent?.id]);

  const handleOpenEdit = (evt: CalendarEvent) => {
    if (autoSaveTimerRef.current) {
      window.clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    const initialScheda = buildInitialSchedaForm(evt, activeAppointments, defaultStaffName);
    lastSavedSnapshotRef.current = JSON.stringify(initialScheda);
    setSelectedEvent(evt);
    setEditForm({ ...evt });
    setSchedaForm(initialScheda);
    setSchedaFeedback(null);
    setAutoSaveStatus("idle");
    setAutoSaveTime("");
    setConsentShareData(null);
    setQrDrawerOpen(false);
    setConsentCopied(false);
    setConsentFeedback(null);
    setCancelConfirmOpen(false);
    setCancelReason("");
    setCancelError("");
  };

  const handleCloseSchedaModal = () => {
    if (autoSaveTimerRef.current) {
      window.clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    const pendingEvt = selectedEventRef.current;
    const pendingForm = schedaFormRef.current;
    if (pendingEvt && pendingForm && JSON.stringify(pendingForm) !== lastSavedSnapshotRef.current) {
      void persistSchedaSilently(pendingEvt, pendingForm, { autoSave: true });
    }
    setSelectedEvent(null);
    setEditForm(null);
    setSchedaForm(null);
    setSchedaFeedback(null);
    setConsentShareData(null);
    setQrDrawerOpen(false);
    setConsentCopied(false);
    setConsentFeedback(null);
  };

  const handleSaveSchedaUnica = async () => {
    if (!selectedEvent || !schedaForm || schedaSaving) return;
    if (autoSaveTimerRef.current) {
      window.clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    const res = await persistSchedaSilently(selectedEvent, schedaForm, { autoSave: false });
    if (res) {
      const updatedClientName = getSchedaDisplayName(res.scheda, selectedEvent.clientName);
      setToast(`✅ Scheda Unica salvata per ${updatedClientName}`);
      window.setTimeout(() => setToast(""), 3500);
    }
  };

  const ensureConsentShareLink = async (channel: "qr" | "whatsapp" | "email" | "link") => {
    if (!selectedEvent || !schedaForm) return null;
    setConsentLoading(true);
    setConsentFeedback(null);
    try {
      const origin = typeof window !== "undefined" ? window.location.origin : undefined;
      const res = await generateClientPrivacyConsentLinkAction({
        eventId: selectedEvent.id,
        gcalId: selectedEvent.gcalId,
        quoteId: selectedEvent.quoteId,
        clientId: selectedEvent.clientId,
        isVisita: selectedEvent.tipo === "visita",
        scheda: schedaForm,
        origin,
        channel,
      });
      if (!res.success) {
        setConsentFeedback({ tone: "err", text: res.error || "Impossibile generare il link privacy." });
        return null;
      }
      lastSavedSnapshotRef.current = JSON.stringify(schedaForm);
      setAutoSaveStatus("saved");
      setAutoSaveTime(format(new Date(), "HH:mm"));
      setActiveSchedaOverrides((prev) => ({ ...prev, [res.overrideKey]: res.scheda }));
      setSelectedEvent((prev) =>
        prev && prev.id === selectedEvent.id
          ? { ...prev, clientId: res.clientId || prev.clientId, schedaUnica: res.scheda }
          : prev
      );
      const nextShare = {
        consentUrl: res.consentUrl,
        qrSvg: res.qrSvg,
        whatsappUrl: res.whatsappUrl,
        mailtoUrl: res.mailtoUrl,
        clientCode: res.clientCode,
      };
      setConsentShareData(nextShare);
      return nextShare;
    } catch (err: any) {
      setConsentFeedback({ tone: "err", text: err?.message || "Errore di connessione." });
      return null;
    } finally {
      setConsentLoading(false);
    }
  };

  const handleToggleConsentQr = async () => {
    if (qrDrawerOpen && consentShareData) {
      setQrDrawerOpen(false);
      return;
    }
    const data = await ensureConsentShareLink("qr");
    if (data) setQrDrawerOpen(true);
  };

  const handleCopyConsentLink = async () => {
    const data = await ensureConsentShareLink("link");
    if (!data) return;
    try {
      await navigator.clipboard.writeText(data.consentUrl);
      setConsentCopied(true);
      setConsentFeedback({ tone: "ok", text: "Link personale copiato negli appunti." });
      window.setTimeout(() => setConsentCopied(false), 2500);
    } catch {
      setConsentFeedback({ tone: "ok", text: `Link pronto: ${data.consentUrl}` });
    }
  };

  const handleShareConsentWhatsApp = async () => {
    const waWin = typeof window !== "undefined" ? window.open("about:blank", "_blank") : null;
    const data = await ensureConsentShareLink("whatsapp");
    if (!data) {
      waWin?.close();
      return;
    }
    if (waWin) {
      waWin.location.href = data.whatsappUrl;
    } else if (typeof window !== "undefined") {
      window.open(data.whatsappUrl, "_blank", "noopener,noreferrer");
    }
    setConsentFeedback({ tone: "ok", text: "WhatsApp aperto con messaggio e link univoco pronti." });
  };

  const handleSendConsentEmail = async () => {
    if (!selectedEvent || !schedaForm || consentEmailSending) return;
    const emailTrimmed = String(schedaForm.email || "").trim();
    if (!emailTrimmed || !/^\S+@\S+\.\S+$/.test(emailTrimmed)) {
      const data = await ensureConsentShareLink("email");
      if (data) {
        window.location.href = data.mailtoUrl;
        setConsentFeedback({
          tone: "err",
          text: "Email mancante: inseriscila nella Scheda o invia dal tuo programma email.",
        });
      }
      return;
    }
    setConsentEmailSending(true);
    setConsentFeedback(null);
    try {
      const origin = typeof window !== "undefined" ? window.location.origin : undefined;
      const res = await sendClientPrivacyConsentEmailAction({
        eventId: selectedEvent.id,
        gcalId: selectedEvent.gcalId,
        quoteId: selectedEvent.quoteId,
        clientId: selectedEvent.clientId,
        isVisita: selectedEvent.tipo === "visita",
        scheda: schedaForm,
        origin,
      });
      if (!res.success) {
        setConsentFeedback({
          tone: "err",
          text: res.error || "Invio diretto non disponibile.",
        });
        if (res.fallbackMailtoUrl) {
          window.open(res.fallbackMailtoUrl, "_blank", "noopener,noreferrer");
        }
        return;
      }
      lastSavedSnapshotRef.current = JSON.stringify(schedaForm);
      setAutoSaveStatus("saved");
      setAutoSaveTime(format(new Date(), "HH:mm"));
      setConsentShareData({
        consentUrl: res.consentUrl,
        qrSvg: res.qrSvg,
        whatsappUrl: res.whatsappUrl,
        mailtoUrl: res.mailtoUrl,
        clientCode: res.clientCode,
      });
      setConsentFeedback({
        tone: "ok",
        text: res.simulatedDemo
          ? `Email demo simulata per ${res.sentTo}`
          : `Email inviata a ${res.sentTo}`,
      });
    } catch (err: any) {
      setConsentFeedback({ tone: "err", text: err?.message || "Errore durante l'invio email." });
    } finally {
      setConsentEmailSending(false);
    }
  };

  const handleSaveEdit = () => {
    if (!editForm) return;
    setEventsList(prev => prev.map(e => e.id === editForm.id ? editForm : e));
    handleCloseSchedaModal();
  };

  const handleCopyLink = async (evt: CalendarEvent) => {
    const link = evt.absoluteUrl || evt.contractUrl || "";
    if (!link) {
      window.alert("Link contratto non disponibile per questo evento.");
      return;
    }
    try {
      await navigator.clipboard.writeText(link);
      setCopiedId(evt.id);
      window.setTimeout(() => {
        setCopiedId(current => (current === evt.id ? null : current));
      }, 2000);
    } catch (err) {
      console.error("Impossibile copiare il link del contratto:", err);
      window.alert("Impossibile copiare il link. Copialo manualmente:\n" + link);
    }
  };

  /* ------------------ Helpers testo occupante ------------------ */
  const occupantText = (occ: CalendarEvent, isOption: boolean) => {
    if (!isOption) return occ.clientName;
    if (occ.scaduta) return `⚠️ ${occ.clientName}`;
    return typeof occ.giorniRimanenti === "number"
      ? `⏳ ${occ.clientName} · ${occ.giorniRimanenti}gg`
      : `⏳ ${occ.clientName}`;
  };

  const occupantTitle = (occ: CalendarEvent, isOption: boolean, prefix?: string) =>
    [
      prefix,
      isOption ? optionStatusLabel(occ) : "✅ Contratto firmato",
      occ.clientName,
      occ.telefono ? `📞 ${occ.telefono}` : "",
    ]
      .filter(Boolean)
      .join(" · ");

  /* ------------------ Render: riga sala dentro un turno (Tab 1) ------------------ */
  const renderSpaceRow = (plan: DayPlan, slot: SpaceSlot, macro: MacroSpace, turno: TurnoKey) => {
    const macroLabel = macro === "bianca" ? "Bianca" : "Tufo";
    const fullName = macro === "bianca" ? "Sala Bianca & Giardini" : "Sala Tufo & Parco";
    if (!slot.occupant) {
      return (
        <div style={SLOT_ROW}>
          <span style={SLOT_TAG}>{macroLabel}</span>
          <span style={SLOT_FREE_TEXT} title={`${fullName}: libera`}>
            🟢 Libera
          </span>
          {!isSegreteria && (
            <BloccaLink
              iso={plan.iso}
              turno={turno}
              mini
              formula={macro === "tufo" ? "sala_tufo" : "sala_bianca"}
              title={`Blocca ${fullName} · ${turno === "cena" ? "Cena" : "Pranzo"}`}
              onChoose={handleChooseSlot}
            />
          )}
        </div>
      );
    }
    const occ = slot.occupant;
    const isOption = slot.tone === "option";
    return (
      <div style={SLOT_ROW}>
        <span style={SLOT_TAG}>{macroLabel}</span>
        <button
          type="button"
          onClick={() => handleOpenEdit(occ)}
          title={occupantTitle(occ, isOption, fullName)}
          style={{ ...(isOption ? OPTION_MINI : SIGNED_MINI), flex: "1 1 0" }}
        >
          {occ.isAmici && <AmiciPill compact />} {occupantText(occ, isOption)}
        </button>
      </div>
    );
  };

  /* ------------------ Render: fascia turno (Tab 1) ------------------ */
  const renderBand = (plan: DayPlan, turno: TurnoKey, label: string, tp: TurnoPlan) => {
    if (isTurnoFullyFree(tp)) {
      return (
        <div style={{ ...BAND_WRAP, background: "#f0fdf4", border: `1px solid ${GREEN_BORDER}` }}>
          <div style={{ ...BAND_LABEL, color: GREEN_TEXT }}>{label}</div>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "4px", minWidth: 0 }}>
            <span style={FREE_BADGE} title="Sala Bianca & Giardini + Sala Tufo & Parco liberi">
              🟢 Libera
            </span>
            {!isSegreteria && (
              <BloccaLink iso={plan.iso} turno={turno} compact onChoose={handleChooseSlot} />
            )}
          </div>
        </div>
      );
    }

    if (tp.exclusive) {
      const occ = tp.exclusive;
      const isOption = tp.bianca.tone === "option";
      const turnoBadge = exclusiveTurnoLabel(occ, turno);
      return (
        <div
          style={{
            ...BAND_WRAP,
            background: isOption ? AMBER_BG : RED_BG,
            border: `1px solid ${isOption ? AMBER_BORDER : RED_BORDER}`,
          }}
        >
          <div style={{ ...BAND_LABEL, color: isOption ? AMBER_TEXT : RED_TEXT }}>{label}</div>
          <button
            type="button"
            onClick={() => handleOpenEdit(occ)}
            title={occupantTitle(occ, isOption, `👑 Esclusiva villa · ${turnoBadge}`)}
            style={{
              display: "block",
              width: "100%",
              maxWidth: "100%",
              minWidth: 0,
              boxSizing: "border-box",
              textAlign: "left",
              fontFamily: "inherit",
              cursor: "pointer",
              padding: "3px 6px",
              borderRadius: "7px",
              border: isOption ? `1px solid ${AMBER_BORDER}` : "1px solid #5a2d06",
              background: isOption ? "#fde68a" : "linear-gradient(135deg, #7c3f08 0%, #5a2d06 100%)",
              color: isOption ? AMBER_TEXT : "#ffe9c7",
              overflow: "hidden",
            }}
          >
            <span style={{ display: "block", fontSize: "0.58rem", fontWeight: 800, letterSpacing: "0.3px", whiteSpace: "nowrap" }}>
              👑 ESCLUSIVA VILLA · {turnoBadge}{isOption ? " · opzione" : ""}
            </span>
            <span
              style={{
                display: "block",
                fontSize: "0.63rem",
                fontWeight: 700,
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
                maxWidth: "100%",
              }}
            >
              {occ.isAmici && <AmiciPill compact />} {occupantText(occ, isOption)}
            </span>
          </button>
        </div>
      );
    }

    return (
      <div style={BAND_WRAP}>
        <div style={BAND_LABEL}>{label}</div>
        {renderSpaceRow(plan, tp.bianca, "bianca", turno)}
        {renderSpaceRow(plan, tp.tufo, "tufo", turno)}
      </div>
    );
  };

  const sortDayEvents = (list: CalendarEvent[]): CalendarEvent[] => {
    const rank = (evt: CalendarEvent) => {
      if (evt.isInternalMemo) return 4;
      if (evt.tipo === "visita") return 3;
      const tk = getEventTurnoKey(evt);
      if (tk === "cena") return 2;
      if (tk === "intera_giornata") return 0;
      return 1;
    };
    return [...list].sort((a, b) => {
      const ra = rank(a);
      const rb = rank(b);
      if (ra !== rb) return ra - rb;
      return String(a.ora || "").localeCompare(String(b.ora || ""));
    });
  };

  const renderSideOccupantBtn = (occ: CalendarEvent, badgeText: string) => {
    const isVP = occ.location === "villa_pagodina" || occ.sala === "villa_pagodina";
    const isPending = Boolean(occ.isPending || occ.status === "opzione" || occ.isVerbalOption);
    const eventCat = resolveEventCategoryStyle(occ);
    let bg = TDA_CONFIRMED_BG;
    let border = `2px solid ${eventCat.borderColor}`;
    let color = TDA_CONFIRMED_TEXT;
    if (isPending) {
      bg = OPTION_LIGHT_BG;
      border = `1.5px dashed ${isVP ? PAGODINA_BORDER : OPTION_LIGHT_BORDER}`;
      color = OPTION_LIGHT_TEXT;
    } else if (isVP) {
      bg = PAGODINA_BG;
      border = `2px solid ${eventCat.borderColor}`;
      color = PAGODINA_TEXT;
    }
    return (
      <button
        key={occ.id}
        type="button"
        onClick={() => handleOpenEdit(occ)}
        data-event-category={eventCat.key}
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "flex-start",
          gap: "2px",
          width: "100%",
          padding: "0.45rem 0.6rem",
          borderRadius: "9px",
          background: bg,
          border,
          borderLeft: `5px solid ${eventCat.borderColor}`,
          color,
          cursor: "pointer",
          textAlign: "left",
          fontFamily: "inherit",
        }}
      >
        <span style={{ fontSize: "0.66rem", fontWeight: 800, opacity: 0.94, display: "flex", alignItems: "center", gap: "4px", flexWrap: "wrap" }}>
          {occ.siglaSala && (
            <span
              style={{
                padding: "0 4px",
                borderRadius: "4px",
                background: "rgba(0,0,0,0.22)",
                color: "#ffffff",
                fontWeight: 900,
                fontSize: "0.6rem",
                letterSpacing: "0.3px",
              }}
            >
              {occ.siglaSala}
            </span>
          )}
          {occ.isConteggioChiuso && (
            <span
              title="X · Conteggio ripartizioni chiuso"
              style={{
                padding: "0 4px",
                borderRadius: "4px",
                background: "#0f172a",
                color: "#f8fafc",
                fontWeight: 900,
                fontSize: "0.6rem",
              }}
            >
              X
            </span>
          )}
          <span>
            {badgeText} · {eventCat.icon} {eventCat.label}
            {formatEventTimeRange(occ) ? ` · ${formatEventTimeRange(occ)}` : ""}
            {occ.awaitingDeposit ? " · ? Senza acconto" : ""}
          </span>
        </span>
        <span style={{ fontSize: "0.8rem", fontWeight: 800, lineHeight: 1.25 }}>
          {occ.awaitingDeposit && (
            <span
              title="Conferma senza acconto"
              style={{
                display: "inline-block",
                background: "rgba(255,255,255,0.95)",
                color: "#9a3412",
                fontWeight: 900,
                fontSize: "0.7rem",
                padding: "0 4px",
                borderRadius: "4px",
                marginRight: "5px",
              }}
            >
              ?
            </span>
          )}
          {occ.isAmici ? "🏷️ " : ""}{occ.isOptionDeadline ? formatOptionDeadlinePreview(occ) : occ.clientName}
        </span>
      </button>
    );
  };

  return (
    <div style={{ width: "100%", maxWidth: "100%", minWidth: 0, boxSizing: "border-box", margin: "0 auto", fontFamily: "'Outfit', system-ui, sans-serif", color: "#2c2a27" }}>

      {/* HEADER COMPATTO A 1 RIGA: TITOLO + STATO GOOGLE CALENDAR + CTA */}
      <div className="tda-cal-header" style={{ marginBottom: "0.9rem", display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.75rem" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "0.9rem", flexWrap: "wrap", minWidth: 0 }}>
          <h1 className="tda-cal-title" style={{ margin: 0, color: "#1e1b18", fontSize: "1.65rem", fontFamily: "Georgia, serif", fontWeight: 700 }}>
            📅 Calendario Villa &amp; Disponibilità
          </h1>

          {/* Pillola stato Google Calendar compatta (espandibile con 1 clic in Admin) */}
          <div style={{ display: "inline-flex", alignItems: "center", gap: "0.4rem", flexWrap: "wrap" }}>
            <button
              type="button"
              onClick={() => !isSegreteria && setGcalPanelOpen((v) => !v)}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "0.4rem",
                padding: "0.35rem 0.75rem",
                borderRadius: "999px",
                border: gcalAuth?.connected ? "1px solid #86efac" : "1px solid #fed7aa",
                background: gcalAuth?.connected ? "#f0fdf4" : "#fff7ed",
                color: gcalAuth?.connected ? "#166534" : "#c2410c",
                fontSize: "0.76rem",
                fontWeight: 800,
                cursor: isSegreteria ? "default" : "pointer",
                fontFamily: "inherit",
              }}
            >
              {gcalAuth?.connected
                ? `🟢 Google Calendar (${gcalAuth.email || "segreteriatda@gmail.com"})`
                : "⚠️ Google Calendar non connesso"}
              {!isSegreteria && gcalAnomalies.length > 0 && ` · ⚠️ ${gcalAnomalies.length}`}
              {!isSegreteria && <span>{gcalPanelOpen ? "▴" : "▾"}</span>}
            </button>

            {gcalAuth?.connected && !gcalWriteEnabled && (
              <span
                title="Il calendario reale di Roberto non viene mai modificato o cancellato in questa fase."
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "0.3rem",
                  padding: "0.32rem 0.7rem",
                  borderRadius: "999px",
                  background: "#fef3c7",
                  border: "1px solid #fcd34d",
                  color: "#92400e",
                  fontSize: "0.73rem",
                  fontWeight: 800,
                }}
              >
                🛡️ Sola Lettura
              </span>
            )}

            {gcalAuth?.connected && (
              <button
                type="button"
                onClick={handleSyncLive}
                disabled={isSyncingGCal}
                title={`Ultimo sync: ${formatSyncDate(gcalAuth.last_synced_at)}`}
                style={{
                  padding: "0.34rem 0.7rem",
                  borderRadius: "999px",
                  border: "1px solid #d1d5db",
                  background: "#ffffff",
                  color: "#166534",
                  fontSize: "0.74rem",
                  fontWeight: 800,
                  cursor: isSyncingGCal ? "wait" : "pointer",
                  fontFamily: "inherit",
                }}
              >
                {isSyncingGCal ? "⏳ Sync…" : "🔄 Sincronizza"}
              </button>
            )}
          </div>
        </div>

        {isSegreteria ? (
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "0.4rem",
              padding: "0.45rem 0.9rem",
              borderRadius: "999px",
              background: "#ecfdf5",
              border: "1px solid #86efac",
              color: "#166534",
              fontSize: "0.78rem",
              fontWeight: 800,
            }}
          >
            🔒 Vista Accoglienza · Zero Dati Finanziari
          </span>
        ) : !gcalWriteEnabled ? (
          <a
            href={buildGoogleCalendarDayUrl({
              date:
                viewMode === "giorno"
                  ? selectedDayIso
                  : highlightIso || format(currentMonth, "yyyy-MM-dd"),
              accountEmail: gcalAccountEmail,
            })}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => {
              e.preventDefault();
              const targetIso =
                viewMode === "giorno"
                  ? selectedDayIso
                  : highlightIso || format(currentMonth, "yyyy-MM-dd");
              handleOpenGoogleCalendar(
                buildGoogleCalendarDayUrl({
                  date: targetIso,
                  accountEmail: gcalAccountEmail,
                }),
                "📅 Google Calendar aperto sul giorno selezionato: blocca la data o fissa l'opzione (?) direttamente lì."
              );
            }}
            title="Per bloccare una data o fissare un'opzione usa sempre Google Calendar (Fonte Unica)"
            className="tda-cal-cta-btn"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "0.45rem",
              padding: "0.65rem 1.15rem",
              borderRadius: "12px",
              border: "none",
              cursor: "pointer",
              fontFamily: "inherit",
              fontWeight: 800,
              fontSize: "0.86rem",
              color: "#ffffff",
              background: "linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%)",
              boxShadow: "0 6px 16px rgba(37,99,235,0.28)",
              textDecoration: "none",
              whiteSpace: "nowrap",
            }}
          >
            📅 Blocca Data / Fissa Opzione (GCal)
          </a>
        ) : (
          <button
            type="button"
            onClick={() => openOptionModal()}
            className="tda-cal-cta-btn"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "0.45rem",
              padding: "0.65rem 1.15rem",
              borderRadius: "12px",
              border: "none",
              cursor: "pointer",
              fontFamily: "inherit",
              fontWeight: 800,
              fontSize: "0.88rem",
              color: "#ffffff",
              background: "linear-gradient(135deg, #e58c2c 0%, #c2410c 100%)",
              boxShadow: "0 6px 16px rgba(229,140,44,0.3)",
              whiteSpace: "nowrap",
            }}
          >
            ＋ Fissa Opzione (7gg)
          </button>
        )}
      </div>

      {/* PANNELLO DETTAGLI GOOGLE CALENDAR (COLLASSABILE — APERTO DI DEFAULT SOLO SE DISCONNESSO O CON ANOMALIE) */}
      {!isSegreteria && gcalPanelOpen && (
      <section
        aria-label="Sincronizzazione Google Calendar"
        style={{
          width: "100%",
          maxWidth: "100%",
          minWidth: 0,
          boxSizing: "border-box",
          marginBottom: "1rem",
          padding: "0.95rem 1.15rem",
          borderRadius: "16px",
          background: "#fbfaf8",
          border: gcalAuth?.connected ? "1px solid #86efac" : "1px solid #e2d9cc",
          boxShadow: gcalAuth?.connected
            ? "0 6px 18px rgba(22,163,74,0.08)"
            : "0 6px 18px rgba(81,77,72,0.06)",
        }}
      >
        {!gcalAuth?.connected ? (
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "1rem", justifyContent: "space-between", minWidth: 0 }}>
            <div style={{ flex: "1 1 320px", minWidth: 0 }}>
              <h2 style={{ margin: 0, fontSize: "1.05rem", fontFamily: "Georgia, serif", color: "#1e1b18", fontWeight: 600 }}>
                📅 Sincronizzazione Google Calendar (segreteriatda@gmail.com)
              </h2>
              <p style={{ margin: "0.4rem 0 0 0", fontSize: "0.88rem", color: "#78716c", lineHeight: 1.55 }}>
                Connessione ufficiale Google OAuth 2.0 (Zero password richieste, conforme GDPR). Sincronizza in
                tempo reale le conferme senza acconto (?), le opzioni 7gg (⏳), gli appuntamenti e le date occupate.
              </p>
            </div>
            <a
              href="/api/auth/google"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "0.5rem",
                padding: "0.8rem 1.3rem",
                borderRadius: "14px",
                border: "none",
                textDecoration: "none",
                fontFamily: "inherit",
                fontWeight: 800,
                fontSize: "0.92rem",
                color: "#ffffff",
                background: "linear-gradient(135deg, #e58c2c 0%, #c2410c 100%)",
                boxShadow: "0 8px 20px rgba(229,140,44,0.35)",
                whiteSpace: "nowrap",
                flex: "0 0 auto",
              }}
            >
              🔗 Connetti Google Calendar (segreteriatda@gmail.com)
            </a>
          </div>
        ) : (
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.9rem", justifyContent: "space-between", minWidth: 0 }}>
            <div style={{ flex: "1 1 320px", minWidth: 0 }}>
              <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
                <span
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "0.4rem",
                    fontSize: "0.78rem",
                    fontWeight: 800,
                    color: "#166534",
                    background: "#dcfce7",
                    border: "1px solid #86efac",
                    borderRadius: "999px",
                    padding: "3px 10px",
                  }}
                >
                  🟢 Google Calendar Connesso ({gcalAuth.email || "segreteriatda@gmail.com"})
                </span>
                <span
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "0.35rem",
                    fontSize: "0.74rem",
                    fontWeight: 700,
                    color: gcalWriteEnabled ? "#1e40af" : "#92400e",
                    background: gcalWriteEnabled ? "#eff6ff" : "#fef3c7",
                    border: gcalWriteEnabled ? "1px solid #bfdbfe" : "1px solid #fcd34d",
                    borderRadius: "999px",
                    padding: "3px 10px",
                  }}
                >
                  {!gcalWriteEnabled
                    ? "🛡️ Sola Lettura · Calendario Google di Roberto protetto (zero scritture esterne)"
                    : gcalAuth.webhook_channels && gcalAuth.webhook_channels.length > 0
                      ? "⚡ Bidirezionale · Push in tempo reale"
                      : "🔄 Bidirezionale · Auto-sync"}
                </span>
              </div>
              <div style={{ marginTop: "0.45rem", fontSize: "0.84rem", color: "#514d48", fontWeight: 600 }}>
                Ultimo sync: <strong>{formatSyncDate(gcalAuth.last_synced_at)}</strong>
                {gcalAuth.selected_calendars && gcalAuth.selected_calendars.length > 0 && (
                  <>
                    {" · "}Calendari:{" "}
                    <strong>{gcalAuth.selected_calendars.map((c) => c.summary).join(", ")}</strong>
                  </>
                )}
              </div>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: "0.8rem", flexWrap: "wrap", flex: "0 0 auto" }}>
              <button
                type="button"
                onClick={handleSyncLive}
                disabled={isSyncingGCal}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "0.45rem",
                  padding: "0.7rem 1.2rem",
                  borderRadius: "12px",
                  border: "none",
                  cursor: isSyncingGCal ? "wait" : "pointer",
                  opacity: isSyncingGCal ? 0.75 : 1,
                  fontFamily: "inherit",
                  fontWeight: 800,
                  fontSize: "0.9rem",
                  color: "#ffffff",
                  background: "linear-gradient(135deg, #2d5a27 0%, #166534 100%)",
                  boxShadow: "0 6px 16px rgba(45,90,39,0.25)",
                  whiteSpace: "nowrap",
                }}
              >
                {isSyncingGCal ? "⏳ Sincronizzazione…" : "🔄 Sincronizza Ora"}
              </button>
              <button
                type="button"
                onClick={handleDisconnect}
                style={{
                  background: "transparent",
                  border: "none",
                  padding: "0.3rem 0.2rem",
                  cursor: "pointer",
                  fontFamily: "inherit",
                  fontSize: "0.78rem",
                  fontWeight: 700,
                  color: "#8c857b",
                  textDecoration: "underline",
                }}
              >
                Disconnetti
              </button>
            </div>
          </div>
        )}

        {syncMsg && (
          <div
            role="status"
            style={{
              marginTop: "0.8rem",
              padding: "0.6rem 0.85rem",
              borderRadius: "10px",
              fontSize: "0.84rem",
              fontWeight: 700,
              background: syncMsg.startsWith("✅") ? "#f0fdf4" : "#fff7ed",
              border: syncMsg.startsWith("✅") ? "1px solid #bbf7d0" : "1px solid #fed7aa",
              color: syncMsg.startsWith("✅") ? "#166534" : "#b45f0c",
            }}
          >
            {syncMsg}
          </div>
        )}

        <div style={{ marginTop: "0.7rem", fontSize: "0.76rem", color: "#8c857b", fontWeight: 600 }}>
          🏷️ Gli <strong>Eventi Amici</strong> occupano lo slot con preventivo-promemoria: nessun contratto
          formale viene generato.
        </div>

        {gcalAnomalies.length > 0 && (
          <div
            role="alert"
            style={{
              marginTop: "0.85rem",
              padding: "0.75rem 0.95rem",
              borderRadius: "12px",
              background: "#fffbeb",
              border: "1.5px solid #f59e0b",
              color: "#78350f",
              fontSize: "0.82rem",
            }}
          >
            <div style={{ fontWeight: 800, marginBottom: "0.45rem" }}>
              ⚠️ Eventi del gestionale non più presenti su Google Calendar ({gcalAnomalies.length}):
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: "0.4rem" }}>
              {gcalAnomalies.map((anom) => (
                <div
                  key={anom.id}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "0.6rem",
                    flexWrap: "wrap",
                    background: "#ffffff",
                    border: "1px solid #fde68a",
                    borderRadius: "8px",
                    padding: "0.45rem 0.7rem",
                  }}
                >
                  <span>
                    <strong>{anom.summary}</strong>
                    {anom.eventDate ? ` · ${anom.eventDate}` : ""} (rimosso su Google Calendar)
                  </span>
                  <button
                    type="button"
                    disabled={dismissingAnomalyId === anom.id}
                    onClick={() => handleDismissAnomaly(anom.id)}
                    style={{
                      padding: "0.3rem 0.65rem",
                      borderRadius: "7px",
                      border: "1px solid #d97706",
                      background: "#fef3c7",
                      color: "#92400e",
                      fontWeight: 700,
                      fontSize: "0.75rem",
                      cursor: "pointer",
                    }}
                  >
                    {dismissingAnomalyId === anom.id ? "Chiusura…" : "Ho verificato / Chiudi avviso"}
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>
      )}

      {/* BARRA STICKY STILE GOOGLE CALENDAR — SEMPRE VISIBILE SOPRA LA GRIGLIA */}
      {(() => {
        const monthFreeDays = dayPlans.filter(({ plan }) => plan.state === "libero").length;
        const monthPartialDays = dayPlans.filter(({ plan }) => plan.state === "parziale").length;
        const monthOptionDays = dayPlans.filter(({ plan }) => plan.state === "opzione").length;
        const monthFullDays = dayPlans.filter(({ plan }) => plan.state === "saturo").length;
        const monthNames = [
          "Gennaio", "Febbraio", "Marzo", "Aprile", "Maggio", "Giugno",
          "Luglio", "Agosto", "Settembre", "Ottobre", "Novembre", "Dicembre",
        ];
        const maxChoiceYear = Math.max(2030, new Date().getFullYear() + 4, currentMonth.getFullYear());
        const minChoiceYear = Math.min(2013, currentMonth.getFullYear());
        const yearChoices = Array.from(
          { length: maxChoiceYear - minChoiceYear + 1 },
          (_, idx) => minChoiceYear + idx
        );

        return (
          <div
            className="tda-cal-controls-card"
            style={{
              position: "sticky",
              top: 0,
              zIndex: 40,
              background: "rgba(255,255,255,0.98)",
              backdropFilter: "blur(8px)",
              borderRadius: "16px",
              border: "1px solid #e5ddd1",
              boxShadow: "0 8px 24px rgba(30,27,24,0.07)",
              padding: "0.75rem 1rem",
              marginBottom: "1rem",
              display: "flex",
              flexDirection: "column",
              gap: "0.6rem",
            }}
          >
            {/* Riga 1: Navigazione Google Calendar (Oggi · ‹ · › · Mese · Anno) + Filtri rapidi + Vista */}
            <div className="tda-cal-controls-row" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "0.65rem" }}>
              {/* Navigatore Mese stile Google Calendar */}
              <div className="tda-cal-month-nav" style={{ display: "flex", alignItems: "center", gap: "0.45rem", flexWrap: "wrap" }}>
                <button
                  type="button"
                  onClick={handleGoToday}
                  style={{
                    padding: "0.45rem 0.85rem",
                    borderRadius: "9px",
                    border: "1px solid #d4c8b8",
                    background: "#ffffff",
                    color: "#1e1b18",
                    fontWeight: 800,
                    fontSize: "0.82rem",
                    cursor: "pointer",
                    fontFamily: "inherit",
                  }}
                >
                  Oggi
                </button>
                <div style={{ display: "inline-flex", alignItems: "center", border: "1px solid #e2d9cc", borderRadius: "9px", overflow: "hidden", background: "#faf8f5" }}>
                  <button
                    type="button"
                    onClick={handlePrevMonth}
                    aria-label="Mese precedente"
                    title="Mese precedente"
                    style={{ border: "none", background: "transparent", padding: "0.42rem 0.72rem", cursor: "pointer", fontSize: "1.05rem", fontWeight: 800, color: "#1e1b18" }}
                  >
                    ‹
                  </button>
                  <button
                    type="button"
                    onClick={handleNextMonth}
                    aria-label="Mese successivo"
                    title="Mese successivo"
                    style={{ border: "none", borderLeft: "1px solid #e2d9cc", background: "transparent", padding: "0.42rem 0.72rem", cursor: "pointer", fontSize: "1.05rem", fontWeight: 800, color: "#1e1b18" }}
                  >
                    ›
                  </button>
                </div>

                <select
                  aria-label="Seleziona mese"
                  value={currentMonth.getMonth()}
                  onChange={(e) => setCurrentMonth(new Date(currentMonth.getFullYear(), Number(e.target.value), 1))}
                  style={{
                    padding: "0.45rem 0.7rem",
                    borderRadius: "9px",
                    border: "1px solid #d4c8b8",
                    background: "#ffffff",
                    color: "#1e1b18",
                    fontFamily: "Georgia, serif",
                    fontSize: "1.02rem",
                    fontWeight: 700,
                    cursor: "pointer",
                  }}
                >
                  {monthNames.map((mName, idx) => (
                    <option key={mName} value={idx}>{mName}</option>
                  ))}
                </select>

                <select
                  aria-label="Seleziona anno"
                  value={currentMonth.getFullYear()}
                  onChange={(e) => setCurrentMonth(new Date(Number(e.target.value), currentMonth.getMonth(), 1))}
                  style={{
                    padding: "0.45rem 0.65rem",
                    borderRadius: "9px",
                    border: "1px solid #d4c8b8",
                    background: "#ffffff",
                    color: "#1e1b18",
                    fontFamily: "Georgia, serif",
                    fontSize: "1.02rem",
                    fontWeight: 700,
                    cursor: "pointer",
                  }}
                >
                  {yearChoices.map((yr) => (
                    <option key={yr} value={yr}>{yr}</option>
                  ))}
                </select>
              </div>

              {/* Filtri compatti + Switch Vista Mese / Giorno */}
              <div className="tda-cal-filters" style={{ display: "flex", alignItems: "center", gap: "0.45rem", flexWrap: "wrap" }}>
                <select
                  aria-label="Filtra location"
                  value={locationFilter}
                  onChange={(e) => setLocationFilter(e.target.value as LocationKey)}
                  style={{
                    padding: "0.42rem 0.65rem",
                    borderRadius: "9px",
                    border: "1px solid #cbd5e1",
                    background: locationFilter !== "tutte" ? "#0f172a" : "#f8fafc",
                    color: locationFilter !== "tutte" ? "#ffffff" : "#334155",
                    fontSize: "0.78rem",
                    fontWeight: 700,
                    cursor: "pointer",
                    fontFamily: "inherit",
                  }}
                >
                  <option value="tutte">🌐 Tutte le Location</option>
                  <option value="laterradegliaranci">🍊 La Terra degli Aranci</option>
                  <option value="villa_pagodina">🏡 Villa Pagodina</option>
                  <option value="sala_bianca">🏛️ Sala Bianca</option>
                  <option value="sala_tufo">🍷 Sala Tufo</option>
                  <option value="giardino">🌿 Evento in giardino</option>
                </select>

                <select
                  aria-label="Filtra tipologia evento"
                  value={activeFilter}
                  onChange={(e) => setActiveFilter(e.target.value)}
                  style={{
                    padding: "0.42rem 0.65rem",
                    borderRadius: "9px",
                    border: "1px solid #e2d7c7",
                    background: activeFilter !== "tutti" ? "#1e1b18" : "#fdfbf7",
                    color: activeFilter !== "tutti" ? "#ffffff" : "#544e45",
                    fontSize: "0.78rem",
                    fontWeight: 700,
                    cursor: "pointer",
                    fontFamily: "inherit",
                  }}
                >
                  <option value="tutti">Tutte le tipologie</option>
                  <option value="wedding">💍 Solo Matrimoni</option>
                  <option value="privato">🎉 Solo Eventi Privati</option>
                  <option value="opzione">⏳ Solo Opzioni 7gg</option>
                  <option value="visita">🕒 Solo Visite</option>
                  <option value="esclusiva">👑 Solo Esclusive</option>
                </select>

                <div role="tablist" aria-label="Modalità di visualizzazione calendario" className="tda-cal-tabs" style={{ display: "inline-flex", background: "#f3efe9", borderRadius: "10px", padding: "2px", gap: "2px" }}>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={viewMode === "griglia"}
                    onClick={() => setViewMode("griglia")}
                    style={{
                      padding: "0.38rem 0.72rem",
                      borderRadius: "8px",
                      border: "none",
                      background: viewMode === "griglia" ? "#1e1b18" : "transparent",
                      color: viewMode === "griglia" ? "#ffffff" : "#544e45",
                      fontSize: "0.78rem",
                      fontWeight: 800,
                      cursor: "pointer",
                      fontFamily: "inherit",
                    }}
                  >
                    📅 Mese
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={viewMode === "giorno"}
                    onClick={() => {
                      const activeMonthPrefix = format(currentMonth, "yyyy-MM");
                      if (!selectedDayIso || selectedDayIso.slice(0, 7) !== activeMonthPrefix) {
                        const firstBookedInMonth = dayPlans.find((d) => d.plan.hasAnyBooking)?.plan.iso;
                        setSelectedDayIso(firstBookedInMonth || `${activeMonthPrefix}-01`);
                      }
                      setViewMode("giorno");
                    }}
                    style={{
                      padding: "0.38rem 0.72rem",
                      borderRadius: "8px",
                      border: "none",
                      background: viewMode === "giorno" ? "#1e1b18" : "transparent",
                      color: viewMode === "giorno" ? "#ffffff" : "#544e45",
                      fontSize: "0.78rem",
                      fontWeight: 800,
                      cursor: "pointer",
                      fontFamily: "inherit",
                    }}
                  >
                    📆 Giorno
                  </button>
                </div>
              </div>
            </div>

            {/* Riga 2: Colpo d'occhio mensile istantaneo + legenda cromatica netta */}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "0.5rem", borderTop: "1px solid #f0ece4", paddingTop: "0.45rem", fontSize: "0.76rem" }}>
              <div className="tda-cal-summary-pills" style={{ display: "flex", alignItems: "center", gap: "0.45rem", flexWrap: "wrap" }}>
                <span style={{ fontWeight: 800, color: "#544e45", textTransform: "capitalize" }}>
                  {format(currentMonth, "MMMM yyyy", { locale: it })}:
                </span>
                {loadingWindow && (
                  <span style={{ background: "#fef3c7", color: "#92400e", border: "1px solid #f59e0b", padding: "2px 8px", borderRadius: "999px", fontWeight: 800 }}>
                    ⏳ Caricamento finestra...
                  </span>
                )}
                {windowError && (
                  <span
                    role="alert"
                    style={{
                      background: "#fef2f2",
                      color: "#991b1b",
                      border: "1px solid #fca5a5",
                      padding: "3px 10px",
                      borderRadius: "999px",
                      fontWeight: 800,
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "6px",
                    }}
                  >
                    ⚠️ {windowError}
                    <button
                      type="button"
                      onClick={() => setWindowRetryNonce((n) => n + 1)}
                      style={{
                        border: "1px solid #b91c1c",
                        background: "#ffffff",
                        color: "#991b1b",
                        borderRadius: "6px",
                        padding: "1px 7px",
                        fontSize: "0.72rem",
                        fontWeight: 800,
                        cursor: "pointer",
                        fontFamily: "inherit",
                      }}
                    >
                      Riprova
                    </button>
                  </span>
                )}
                <span style={{ background: GREEN_BG, color: GREEN_TEXT, border: `1px solid ${GREEN_BORDER}`, padding: "2px 8px", borderRadius: "999px", fontWeight: 800 }}>
                  🟢 {monthFreeDays} liberi
                </span>
                <span style={{ background: "#ffedd5", color: "#9a3412", border: "1px solid #fb923c", padding: "2px 8px", borderRadius: "999px", fontWeight: 800 }}>
                  🟠 {monthPartialDays} parziali
                </span>
                <span style={{ background: OPTION_LIGHT_BG, color: OPTION_LIGHT_TEXT, border: `1px solid ${OPTION_LIGHT_BORDER}`, padding: "2px 8px", borderRadius: "999px", fontWeight: 800 }}>
                  ⏳ {monthOptionDays} opzione
                </span>
                <span style={{ background: RED_BG, color: RED_TEXT, border: `1px solid ${RED_BORDER}`, padding: "2px 8px", borderRadius: "999px", fontWeight: 800 }}>
                  🔴 {monthFullDays} pieni
                </span>
              </div>
              <div className="tda-cal-legend-pills" style={{ display: "flex", alignItems: "center", gap: "0.45rem", flexWrap: "wrap", fontWeight: 800, fontSize: "0.7rem" }}>
                <span style={{ background: TDA_CONFIRMED_BG, color: TDA_CONFIRMED_TEXT, padding: "2px 8px", borderRadius: "999px" }}>
                  🟠 TDA Confermato
                </span>
                <span
                  title="Data certa fissata su Google Calendar senza acconto registrato; il '?' scompare appena si registra l'acconto."
                  style={{ background: TDA_CONFIRMED_BG, color: TDA_CONFIRMED_TEXT, padding: "2px 8px", borderRadius: "999px", display: "inline-flex", alignItems: "center", gap: "4px" }}
                >
                  <span style={{ background: "#fff", color: "#9a3412", fontWeight: 900, padding: "0 4px", borderRadius: "4px", fontSize: "0.65rem", lineHeight: 1.15 }}>?</span>
                  Senza acconto
                </span>
                <span style={{ background: PAGODINA_BG, color: PAGODINA_TEXT, padding: "2px 8px", borderRadius: "999px" }}>
                  🏡 Villa Pagodina
                </span>
                <span style={{ background: OPTION_LIGHT_BG, color: OPTION_LIGHT_TEXT, border: `1px dashed ${OPTION_LIGHT_BORDER}`, padding: "2px 8px", borderRadius: "999px" }}>
                  ⏳ Opzione (7gg / Scadenza)
                </span>
                <span style={{ background: VISIT_BG, color: VISIT_TEXT, border: `1px solid ${VISIT_BORDER}`, padding: "2px 8px", borderRadius: "999px", display: "inline-flex", alignItems: "center", gap: "4px" }}>
                  <span style={{ width: "7px", height: "7px", borderRadius: "999px", background: TDA_CONFIRMED_BG, display: "inline-block" }} />
                  <span style={{ width: "7px", height: "7px", borderRadius: "999px", background: PAGODINA_BG, display: "inline-block" }} />
                  Visite (TDA / Pagodina)
                </span>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ==================== TAB 1: VISTA MENSILE (DESKTOP/TABLET + MOBILE AGENDA) ==================== */}
      {viewMode === "griglia" && (
        <>
        <div className="tda-cal-desktop-grid" style={{ background: "#ffffff", borderRadius: "18px", border: "1px solid #e5ddd1", padding: "0.85rem", boxShadow: "0 10px 28px rgba(0,0,0,0.03)", width: "100%", maxWidth: "100%", minWidth: 0, boxSizing: "border-box" }}>
              <div
                className="tda-cal-grid-7"
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(7, minmax(0, 1fr))",
                  gap: "6px",
                  width: "100%",
                  maxWidth: "100%",
                  boxSizing: "border-box",
                }}
              >
                {["Lun", "Mar", "Mer", "Gio", "Ven", "Sab", "Dom"].map((dayName, idx) => (
                  <div
                    key={dayName}
                    style={{
                      padding: "0.35rem 0.2rem",
                      fontWeight: 800,
                      color: idx >= 5 ? "#c2410c" : "#8c857b",
                      fontSize: "0.76rem",
                      textTransform: "uppercase",
                      letterSpacing: "1px",
                      textAlign: "center",
                      minWidth: 0,
                    }}
                  >
                    {dayName}
                  </div>
                ))}

                {/* Celle vuote iniziali: il 1° del mese cade sul giorno della settimana corretto */}
                {Array.from({ length: leadingBlanks }, (_, i) => (
                  <div key={`blank-${i}`} aria-hidden style={{ minWidth: 0, background: "#faf8f5", borderRadius: "12px", opacity: 0.45 }} />
                ))}

                {dayPlans.map(({ day, plan }) => {
                  const st = DAY_STATE_STYLE[plan.state];
                  const isToday = isSameDay(day, new Date());
                  const isHighlighted = highlightIso === plan.iso;
                  const isSelected = selectedDayIso === plan.iso;
                  const dayEventsFiltered = sortDayEvents(getEventsForDay(day));
                  const hints = plan.state === "parziale" ? getFreeHints(plan).slice(0, 1) : [];

                  return (
                    <div
                      id={`cal-day-${plan.iso}`}
                      key={plan.iso}
                      onClick={() => selectSpecificDay(plan.iso, true)}
                      title="Clicca per aprire la vista del giorno specifico"
                      style={{
                        minWidth: 0,
                        maxWidth: "100%",
                        boxSizing: "border-box",
                        minHeight: "132px",
                        background: st.bg,
                        borderRadius: "12px",
                        border: isSelected ? "2.5px solid #1e1b18" : isToday ? "2px solid #9a3412" : st.border,
                        padding: "0.45rem",
                        display: "flex",
                        flexDirection: "column",
                        gap: "0.3rem",
                        overflow: "hidden",
                        cursor: "pointer",
                        boxShadow: isHighlighted
                          ? "0 0 0 3px #e58c2c, 0 8px 22px rgba(229,140,44,0.35)"
                          : isSelected
                            ? "0 6px 18px rgba(30,27,24,0.12)"
                            : "none",
                        transition: "box-shadow 0.15s ease-out, border-color 0.15s ease-out",
                      }}
                    >
                      {/* Riga superiore stile Google Calendar: numero giorno + stato colpo d'occhio + tasto rapido ＋ */}
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.2rem", minWidth: 0 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: "0.25rem", minWidth: 0, flexWrap: "wrap" }}>
                          <span
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              justifyContent: "center",
                              width: isToday ? "24px" : "auto",
                              height: isToday ? "24px" : "auto",
                              borderRadius: isToday ? "999px" : 0,
                              background: isToday ? "#1e1b18" : "transparent",
                              color: isToday ? "#ffffff" : plan.isWeekend ? "#b45f0c" : "#1e1b18",
                              fontWeight: 800,
                              fontSize: "0.92rem",
                              fontFamily: "Georgia, serif",
                              flexShrink: 0,
                            }}
                          >
                            {format(day, "d")}
                          </span>
                          <span
                            title={`Terra degli Aranci: ${plan.tdaSummary}`}
                            style={{
                              fontSize: "0.56rem",
                              fontWeight: 800,
                              color: st.chipText,
                              background: st.chipBg,
                              border: `1px solid ${st.chipBorder}`,
                              borderRadius: "999px",
                              padding: "1px 5px",
                              whiteSpace: "nowrap",
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                            }}
                          >
                            {plan.state === "libero"
                              ? "Libero"
                              : plan.state === "saturo"
                                ? "Pieno"
                                : plan.state === "opzione"
                                  ? "Opzione"
                                  : "Parziale"}
                          </span>
                          {plan.pagodinaEvents.length > 0 && (
                            <span
                              title={`Villa Pagodina: ${plan.pagodinaSummary}`}
                              style={{
                                fontSize: "0.54rem",
                                fontWeight: 800,
                                color: "#ffffff",
                                background: PAGODINA_BG,
                                borderRadius: "999px",
                                padding: "1px 5px",
                                whiteSpace: "nowrap",
                              }}
                            >
                              {plan.pagodinaState === "piena" ? "VP Piena" : "VP"}
                            </span>
                          )}
                        </div>

                        {!isSegreteria && (!gcalWriteEnabled ? (
                          <a
                            href={buildGoogleCalendarDayUrl({
                              date: plan.iso,
                              accountEmail: gcalAccountEmail,
                            })}
                            target="_blank"
                            rel="noopener noreferrer"
                            title={`Blocca data o fissa opzione su Google Calendar per il ${format(day, "dd/MM/yyyy")}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              e.preventDefault();
                              handleOpenGoogleCalendar(
                                buildGoogleCalendarDayUrl({
                                  date: plan.iso,
                                  accountEmail: gcalAccountEmail,
                                }),
                                `📅 Aperto il ${format(day, "dd/MM/yyyy")} su Google Calendar: blocca data o fissa opzione (?) direttamente lì.`
                              );
                            }}
                            style={{
                              width: "21px",
                              height: "21px",
                              borderRadius: "6px",
                              border: "1px solid #bfdbfe",
                              background: "#eff6ff",
                              color: "#1d4ed8",
                              fontSize: "0.75rem",
                              fontWeight: 800,
                              cursor: "pointer",
                              display: "inline-flex",
                              alignItems: "center",
                              justifyContent: "center",
                              flexShrink: 0,
                              textDecoration: "none",
                            }}
                          >
                            ＋
                          </a>
                        ) : (
                          <button
                            type="button"
                            title={`Blocca data o fissa opzione per il ${format(day, "dd/MM/yyyy")}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleChooseSlot({ iso: plan.iso, formula: "esclusiva" });
                            }}
                            style={{
                              width: "21px",
                              height: "21px",
                              borderRadius: "6px",
                              border: "1px solid rgba(0,0,0,0.1)",
                              background: "rgba(255,255,255,0.85)",
                              color: "#544e45",
                              fontSize: "0.75rem",
                              fontWeight: 800,
                              cursor: "pointer",
                              display: "inline-flex",
                              alignItems: "center",
                              justifyContent: "center",
                              flexShrink: 0,
                            }}
                          >
                            ＋
                          </button>
                        ))}
                      </div>

                      {/* Giorno totalmente vuoto: colpo d'occhio pulito */}
                      {dayEventsFiltered.length === 0 ? (
                        <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", fontSize: "0.72rem", fontWeight: 700, color: GREEN_TEXT, opacity: 0.72 }}>
                          {plan.state === "libero" ? "Tutto libero" : "—"}
                        </div>
                      ) : (
                        /* Tutti gli eventi del giorno visibili e cliccabili (zero troncamenti '+ altri') */
                        <div style={{ display: "flex", flexDirection: "column", gap: "3px", minWidth: 0 }}>
                          {dayEventsFiltered.map((evt) => {
                            const isInternal = Boolean(evt.isInternalMemo);
                            const isVisita = evt.tipo === "visita" && !isInternal;
                            const isPending = Boolean(evt.isPending || evt.status === "opzione" || evt.isVerbalOption);
                            const isVP = evt.location === "villa_pagodina" || evt.sala === "villa_pagodina";
                            const isGarden = isGardenOnlyEvent(evt);
                            const isAmici = Boolean(evt.isAmici);
                            const turnoKey = getEventTurnoKey(evt);
                            const eventCat = !isInternal && !isVisita ? resolveEventCategoryStyle(evt) : null;

                            let pillStyle: CSSProperties = {
                              display: "block",
                              width: "100%",
                              boxSizing: "border-box",
                              textAlign: "left",
                              fontFamily: "inherit",
                              fontSize: "0.67rem",
                              fontWeight: 700,
                              padding: "3px 6px",
                              borderRadius: "6px",
                              cursor: "pointer",
                              whiteSpace: "nowrap",
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              border: eventCat ? `2px solid ${eventCat.borderColor}` : `1px solid ${TDA_CONFIRMED_BORDER}`,
                              borderLeft: eventCat ? `5px solid ${eventCat.borderColor}` : undefined,
                              background: TDA_CONFIRMED_BG,
                              color: TDA_CONFIRMED_TEXT,
                            };

                            if (isInternal) {
                              pillStyle = { ...pillStyle, background: "#f3f4f6", border: "1px solid #cbd5e1", color: "#475569", fontWeight: 600 };
                            } else if (isVisita) {
                              pillStyle = {
                                ...pillStyle,
                                background: VISIT_BG,
                                border: `1px solid ${VISIT_BORDER}`,
                                color: VISIT_TEXT,
                                display: "flex",
                                alignItems: "center",
                                gap: "4px",
                              };
                            } else if (isVP && isPending) {
                              pillStyle = {
                                ...pillStyle,
                                background: OPTION_LIGHT_BG,
                                border: `1.5px dashed ${PAGODINA_BORDER}`,
                                borderLeft: `5px solid ${eventCat?.borderColor || PAGODINA_BORDER}`,
                                color: PAGODINA_SOFT_TEXT,
                              };
                            } else if (isVP) {
                              pillStyle = {
                                ...pillStyle,
                                background: PAGODINA_BG,
                                border: `2px solid ${eventCat?.borderColor || PAGODINA_BORDER}`,
                                borderLeft: `5px solid ${eventCat?.borderColor || PAGODINA_BORDER}`,
                                color: PAGODINA_TEXT,
                              };
                            } else if (isPending) {
                              pillStyle = {
                                ...pillStyle,
                                background: OPTION_LIGHT_BG,
                                border: `1.5px dashed ${OPTION_LIGHT_BORDER}`,
                                borderLeft: `5px solid ${eventCat?.borderColor || OPTION_LIGHT_BORDER}`,
                                color: OPTION_LIGHT_TEXT,
                              };
                            } else if (isGarden) {
                              pillStyle = {
                                ...pillStyle,
                                background: "#d17a22",
                                border: `2px solid ${eventCat?.borderColor || "#b45f0c"}`,
                                borderLeft: `5px solid ${eventCat?.borderColor || "#b45f0c"}`,
                                color: "#ffffff",
                              };
                            } else if (isAmici) {
                              pillStyle = {
                                ...pillStyle,
                                background: "#e58c2c",
                                border: `1.5px dashed ${eventCat?.borderColor || "#9a4f0a"}`,
                                borderLeft: `5px solid ${eventCat?.borderColor || "#9a4f0a"}`,
                                color: "#ffffff",
                              };
                            }

                            const timeRangeStr = formatEventTimeRange(evt);
                            const isOptDl = Boolean(evt.isOptionDeadline);
                            const esitoKey = evt.schedaUnica?.esitoVisita;
                            const esitoBadge = esitoKey && esitoKey !== "da_valutare" ? ESITO_META[esitoKey] : null;
                            const pillLabelText = isOptDl
                              ? formatOptionDeadlinePreview(evt)
                              : evt.clientName;
                            const tooltipParts = [
                              evt.title,
                              evt.siglaSala ? `[${evt.siglaSala}] ${evt.salaFullLabel || ""}` : "",
                              eventCat?.label || "",
                              timeRangeStr ? `Orario ${timeRangeStr}` : "Intera giornata",
                              evt.isConteggioChiuso ? "X · Conteggio ripartizioni chiuso" : "",
                              evt.awaitingDeposit ? "? · Conferma senza acconto" : "",
                              isOptDl && evt.optionTargetDate ? `Data evento: ${formatDateOnly(evt.optionTargetDate)}` : "",
                              isVisita ? (isVP ? "Villa Pagodina" : "La Terra degli Aranci") : "",
                            ].filter(Boolean);

                            return (
                              <button
                                key={evt.id}
                                type="button"
                                data-event-category={eventCat?.key}
                                data-hall-sigla={evt.siglaSala || undefined}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSelectedDayIso(plan.iso);
                                  handleOpenEdit(evt);
                                }}
                                title={tooltipParts.join(" · ")}
                                style={{
                                  ...pillStyle,
                                  whiteSpace: "normal",
                                  alignItems: "flex-start",
                                  flexDirection: "column",
                                  gap: "1px",
                                  lineHeight: 1.2,
                                  padding: "3px 5px",
                                }}
                              >
                                <span
                                  style={{
                                    display: "flex",
                                    alignItems: "center",
                                    gap: "3px",
                                    flexWrap: "wrap",
                                    width: "100%",
                                    fontSize: "0.58rem",
                                    fontWeight: 800,
                                    opacity: 0.96,
                                  }}
                                >
                                  {isVisita && (
                                    <span
                                      aria-hidden="true"
                                      data-visit-location={isVP ? "villa_pagodina" : "laterradegliaranci"}
                                      style={{
                                        width: "7px",
                                        height: "7px",
                                        borderRadius: "999px",
                                        flexShrink: 0,
                                        background: isVP ? PAGODINA_BG : TDA_CONFIRMED_BG,
                                        border: "1px solid rgba(255,255,255,0.9)",
                                      }}
                                    />
                                  )}
                                  {isPending && !evt.awaitingDeposit && (
                                    <span aria-hidden="true">⏳</span>
                                  )}
                                  {isGarden && !isPending && <span aria-hidden="true">🌿</span>}
                                  {isAmici && !isPending && <span aria-hidden="true">🏷️</span>}
                                  {timeRangeStr && (
                                    <span style={{ fontVariantNumeric: "tabular-nums" }}>
                                      {timeRangeStr}
                                    </span>
                                  )}
                                  {evt.siglaSala && (
                                    <span
                                      style={{
                                        padding: "0 3px",
                                        borderRadius: "3px",
                                        background: isPending ? "rgba(107,33,168,0.16)" : "rgba(0,0,0,0.24)",
                                        color: isPending ? OPTION_LIGHT_TEXT : "#ffffff",
                                        fontWeight: 900,
                                        fontSize: "0.56rem",
                                        letterSpacing: "0.2px",
                                      }}
                                    >
                                      {evt.siglaSala}
                                    </span>
                                  )}
                                  {evt.isConteggioChiuso && (
                                    <span
                                      title="X · Conteggio ripartizioni chiuso"
                                      style={{
                                        padding: "0 3px",
                                        borderRadius: "3px",
                                        background: "#0f172a",
                                        color: "#f8fafc",
                                        fontWeight: 900,
                                        fontSize: "0.56rem",
                                      }}
                                    >
                                      X
                                    </span>
                                  )}
                                  {evt.awaitingDeposit && (
                                    <span
                                      title="Data confermata senza acconto (?)"
                                      style={{
                                        padding: "0 3px",
                                        borderRadius: "3px",
                                        background: "rgba(255,255,255,0.96)",
                                        color: "#9a3412",
                                        fontWeight: 900,
                                        fontSize: "0.56rem",
                                      }}
                                    >
                                      ?
                                    </span>
                                  )}
                                  {esitoBadge?.shortIcon && (
                                    <span title={esitoBadge.label} style={{ fontSize: "0.58rem" }}>
                                      {esitoBadge.shortIcon}
                                    </span>
                                  )}
                                </span>
                                <span
                                  style={{
                                    width: "100%",
                                    overflowWrap: "anywhere",
                                    fontSize: isOptDl ? "0.61rem" : "0.65rem",
                                    fontWeight: 800,
                                  }}
                                >
                                  {pillLabelText}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {/* Suggerimento compatto slot ancora libero nei giorni parziali */}
                      {hints.length > 0 && (
                        <div style={{ marginTop: "auto", fontSize: "0.61rem", fontWeight: 800, color: GREEN_TEXT, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                          {hints[0]}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

        {/* Vista Mobile (< 768px): Mini-calendario compatto + Agenda mensile full-width */}
        <div className="tda-cal-mobile-month" aria-label="Calendario mobile e agenda del mese">
          <div style={{ background: "#ffffff", borderRadius: "16px", border: "1px solid #e5ddd1", padding: "0.65rem", boxShadow: "0 6px 20px rgba(0,0,0,0.03)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.45rem" }}>
              <span style={{ fontSize: "0.72rem", fontWeight: 800, color: "#78716c", textTransform: "uppercase", letterSpacing: "0.5px" }}>
                Tocca un giorno per i dettagli
              </span>
              <span style={{ fontSize: "0.7rem", fontWeight: 700, color: "#9a3412" }}>
                {dayPlans.reduce((acc, d) => acc + getEventsForDay(d.day).length, 0)} voci
              </span>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(7, minmax(0, 1fr))", gap: "4px" }}>
              {["L", "M", "M", "G", "V", "S", "D"].map((letter, idx) => (
                <div
                  key={`mob-hd-${idx}`}
                  style={{
                    textAlign: "center",
                    fontSize: "0.68rem",
                    fontWeight: 800,
                    color: idx >= 5 ? "#c2410c" : "#8c857b",
                    paddingBottom: "2px",
                  }}
                >
                  {letter}
                </div>
              ))}
              {Array.from({ length: leadingBlanks }, (_, i) => (
                <div key={`mob-blank-${i}`} aria-hidden="true" style={{ minHeight: "48px", borderRadius: "9px", background: "#faf8f5", opacity: 0.45 }} />
              ))}
              {dayPlans.map(({ day, plan }) => {
                const st = DAY_STATE_STYLE[plan.state];
                const isToday = isSameDay(day, new Date());
                const isSelected = selectedDayIso === plan.iso;
                const mobileCellEvents = sortDayEvents(getEventsForDay(day));
                const dots = mobileCellEvents.filter((_, dotIdx) => dotIdx < 4);

                return (
                  <button
                    key={`mob-cell-${plan.iso}`}
                    type="button"
                    onClick={() => selectSpecificDay(plan.iso, true)}
                    aria-label={`${format(day, "d MMMM yyyy", { locale: it })}: ${mobileCellEvents.length} attività`}
                    style={{
                      minHeight: "48px",
                      padding: "4px 2px",
                      borderRadius: "9px",
                      background: st.bg,
                      border: isSelected ? "2px solid #1e1b18" : isToday ? "2px solid #9a3412" : st.border,
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "center",
                      justifyContent: "space-between",
                      cursor: "pointer",
                      fontFamily: "inherit",
                    }}
                  >
                    <span style={{ fontSize: "0.78rem", fontWeight: 800, color: isToday ? "#9a3412" : "#1e1b18", lineHeight: 1.1 }}>
                      {format(day, "d")}
                    </span>
                    <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: "2px", minHeight: "10px", alignItems: "center" }}>
                      {dots.map((evt) => {
                        const isInternal = Boolean(evt.isInternalMemo);
                        const isVisita = evt.tipo === "visita" && !isInternal;
                        const isPending = Boolean(evt.isPending || evt.status === "opzione" || evt.isVerbalOption);
                        const isVP = evt.location === "villa_pagodina" || evt.sala === "villa_pagodina";
                        const dotBg = isInternal
                          ? "#94a3b8"
                          : isVisita
                            ? "#2563eb"
                            : isPending
                              ? "#eab308"
                              : isVP
                                ? PAGODINA_BG
                                : TDA_CONFIRMED_BG;
                        return (
                          <span
                            key={`dot-${evt.id}`}
                            aria-hidden="true"
                            style={{
                              width: "6px",
                              height: "6px",
                              borderRadius: "999px",
                              background: dotBg,
                              display: "inline-block",
                            }}
                          />
                        );
                      })}
                      {mobileCellEvents.length > 4 && (
                        <span style={{ fontSize: "0.52rem", fontWeight: 800, color: "#544e45", lineHeight: 1 }}>
                          +{mobileCellEvents.length - 4}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {(() => {
            const mobileDaysWithEvents = dayPlans
              .map(({ day, plan }) => ({
                day,
                plan,
                events: sortDayEvents(getEventsForDay(day)),
              }))
              .filter((item) => item.events.length > 0);

            if (mobileDaysWithEvents.length === 0) {
              return (
                <div style={{ background: "#ffffff", borderRadius: "14px", border: "1px solid #e5ddd1", padding: "1.1rem", textAlign: "center", color: "#78716c", fontSize: "0.84rem" }}>
                  Nessuna attività nel mese per i filtri selezionati.
                </div>
              );
            }

            return (
              <div style={{ display: "flex", flexDirection: "column", gap: "0.65rem" }}>
                {mobileDaysWithEvents.map(({ day, plan, events: dayEventsFiltered }) => {
                  const st = DAY_STATE_STYLE[plan.state];
                  const isDayExpanded =
                    expandedMobileDays[plan.iso] !== undefined
                      ? expandedMobileDays[plan.iso]
                      : selectedDayIso === plan.iso;
                  return (
                    <div
                      key={`mob-agenda-${plan.iso}`}
                      style={{
                        background: "#ffffff",
                        borderRadius: "14px",
                        border: "1px solid #e5ddd1",
                        borderLeft: `5px solid ${st.chipBorder}`,
                        padding: "0.75rem",
                        display: "flex",
                        flexDirection: "column",
                        gap: isDayExpanded ? "0.5rem" : 0,
                        boxShadow: "0 4px 12px rgba(0,0,0,0.025)",
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem" }}>
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedMobileDays((prev) => ({
                              ...prev,
                              [plan.iso]: !isDayExpanded,
                            }))
                          }
                          aria-expanded={isDayExpanded}
                          style={{
                            flex: 1,
                            background: "transparent",
                            border: "none",
                            padding: 0,
                            textAlign: "left",
                            cursor: "pointer",
                            fontFamily: "inherit",
                            minWidth: 0,
                          }}
                        >
                          <div style={{ fontSize: "0.94rem", fontWeight: 800, color: "#1e1b18", textTransform: "capitalize", fontFamily: "Georgia, serif", display: "flex", alignItems: "center", gap: "0.4rem", flexWrap: "wrap" }}>
                            <span>{format(day, "EEEE d MMMM", { locale: it })}</span>
                            <span style={{ fontSize: "0.7rem", padding: "1px 7px", borderRadius: "999px", background: "#f5f0e8", color: "#544e45", fontFamily: "sans-serif", fontWeight: 800 }}>
                              {dayEventsFiltered.length} {isDayExpanded ? "▲" : "▾"}
                            </span>
                          </div>
                          <div style={{ fontSize: "0.7rem", fontWeight: 700, color: st.chipText }}>
                            {plan.tdaSummary}{plan.pagodinaState !== "libera" ? ` · VP: ${plan.pagodinaSummary}` : ""}
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => selectSpecificDay(plan.iso, true)}
                          style={{
                            padding: "0.32rem 0.62rem",
                            borderRadius: "8px",
                            border: "1px solid #e2d7c7",
                            background: "#faf7f2",
                            color: "#1e1b18",
                            fontSize: "0.72rem",
                            fontWeight: 800,
                            cursor: "pointer",
                            whiteSpace: "nowrap",
                            fontFamily: "inherit",
                          }}
                        >
                          📆 Giorno →
                        </button>
                      </div>

                      {isDayExpanded && (
                      <div style={{ display: "flex", flexDirection: "column", gap: "0.35rem" }}>
                        {dayEventsFiltered.map((evt) => {
                          const isInternal = Boolean(evt.isInternalMemo);
                          const isVisita = evt.tipo === "visita" && !isInternal;
                          const isPending = Boolean(evt.isPending || evt.status === "opzione" || evt.isVerbalOption);
                          const isVP = evt.location === "villa_pagodina" || evt.sala === "villa_pagodina";
                          const isGarden = isGardenOnlyEvent(evt);
                          const isAmici = Boolean(evt.isAmici);
                          const turnoKey = getEventTurnoKey(evt);
                          const eventCat = !isInternal && !isVisita ? resolveEventCategoryStyle(evt) : null;

                          let rowBg = TDA_CONFIRMED_BG;
                          let rowBorder = eventCat ? `2px solid ${eventCat.borderColor}` : `1px solid ${TDA_CONFIRMED_BORDER}`;
                          let rowBorderLeft = eventCat ? `5px solid ${eventCat.borderColor}` : undefined;
                          let rowColor = TDA_CONFIRMED_TEXT;

                          if (isInternal) {
                            rowBg = "#f3f4f6";
                            rowBorder = "1px solid #cbd5e1";
                            rowBorderLeft = undefined;
                            rowColor = "#475569";
                          } else if (isVisita) {
                            rowBg = VISIT_BG;
                            rowBorder = `1px solid ${VISIT_BORDER}`;
                            rowBorderLeft = undefined;
                            rowColor = VISIT_TEXT;
                          } else if (isVP && isPending) {
                            rowBg = OPTION_LIGHT_BG;
                            rowBorder = `1.5px dashed ${PAGODINA_BORDER}`;
                            rowBorderLeft = `5px solid ${eventCat?.borderColor || PAGODINA_BORDER}`;
                            rowColor = PAGODINA_SOFT_TEXT;
                          } else if (isVP) {
                            rowBg = PAGODINA_BG;
                            rowBorder = `2px solid ${eventCat?.borderColor || PAGODINA_BORDER}`;
                            rowBorderLeft = `5px solid ${eventCat?.borderColor || PAGODINA_BORDER}`;
                            rowColor = PAGODINA_TEXT;
                          } else if (isPending) {
                            rowBg = OPTION_LIGHT_BG;
                            rowBorder = `1.5px dashed ${OPTION_LIGHT_BORDER}`;
                            rowBorderLeft = `5px solid ${eventCat?.borderColor || OPTION_LIGHT_BORDER}`;
                            rowColor = OPTION_LIGHT_TEXT;
                          } else if (isGarden) {
                            rowBg = "#d17a22";
                            rowBorder = `2px solid ${eventCat?.borderColor || "#b45f0c"}`;
                            rowBorderLeft = `5px solid ${eventCat?.borderColor || "#b45f0c"}`;
                            rowColor = "#ffffff";
                          } else if (isAmici) {
                            rowBg = "#e58c2c";
                            rowBorder = `1.5px dashed ${eventCat?.borderColor || "#9a4f0a"}`;
                            rowBorderLeft = `5px solid ${eventCat?.borderColor || "#9a4f0a"}`;
                            rowColor = "#ffffff";
                          }

                          const timeRangeStr = formatEventTimeRange(evt);
                          const isOptDl = Boolean(evt.isOptionDeadline);
                          const esitoKey = evt.schedaUnica?.esitoVisita;
                          const esitoBadge = esitoKey && esitoKey !== "da_valutare" ? ESITO_META[esitoKey] : null;

                          return (
                            <button
                              key={`mob-evt-${evt.id}`}
                              type="button"
                              data-event-category={eventCat?.key}
                              data-hall-sigla={evt.siglaSala || undefined}
                              onClick={() => {
                                setSelectedDayIso(plan.iso);
                                handleOpenEdit(evt);
                              }}
                              style={{
                                width: "100%",
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "space-between",
                                gap: "0.45rem",
                                padding: "0.48rem 0.65rem",
                                borderRadius: "8px",
                                background: rowBg,
                                border: rowBorder,
                                borderLeft: rowBorderLeft,
                                color: rowColor,
                                fontSize: "0.8rem",
                                fontWeight: 700,
                                cursor: "pointer",
                                textAlign: "left",
                                fontFamily: "inherit",
                              }}
                            >
                              <span style={{ display: "flex", flexDirection: "column", gap: "2px", minWidth: 0, flex: 1 }}>
                                <span style={{ display: "flex", alignItems: "center", gap: "4px", flexWrap: "wrap", fontSize: "0.68rem", fontWeight: 800, opacity: 0.94 }}>
                                  {isVisita && (
                                    <span
                                      aria-hidden="true"
                                      style={{
                                        width: "8px",
                                        height: "8px",
                                        borderRadius: "999px",
                                        flexShrink: 0,
                                        background: isVP ? PAGODINA_BG : TDA_CONFIRMED_BG,
                                        border: "1px solid rgba(255,255,255,0.9)",
                                      }}
                                    />
                                  )}
                                  {isPending && !evt.awaitingDeposit && <span>⏳</span>}
                                  {timeRangeStr && <span style={{ fontVariantNumeric: "tabular-nums" }}>{timeRangeStr}</span>}
                                  {evt.siglaSala && (
                                    <span
                                      style={{
                                        padding: "0 4px",
                                        borderRadius: "4px",
                                        background: isPending ? "rgba(107,33,168,0.16)" : "rgba(0,0,0,0.24)",
                                        color: isPending ? OPTION_LIGHT_TEXT : "#ffffff",
                                        fontWeight: 900,
                                        fontSize: "0.64rem",
                                      }}
                                    >
                                      {evt.siglaSala}
                                    </span>
                                  )}
                                  {evt.isConteggioChiuso && (
                                    <span
                                      title="X · Conteggio ripartizioni chiuso"
                                      style={{
                                        padding: "0 4px",
                                        borderRadius: "4px",
                                        background: "#0f172a",
                                        color: "#f8fafc",
                                        fontWeight: 900,
                                        fontSize: "0.64rem",
                                      }}
                                    >
                                      X
                                    </span>
                                  )}
                                  {evt.awaitingDeposit && (
                                    <span
                                      title="Conferma senza acconto"
                                      style={{
                                        padding: "0 5px",
                                        borderRadius: "4px",
                                        background: "rgba(255,255,255,0.96)",
                                        color: "#9a3412",
                                        fontWeight: 900,
                                        fontSize: "0.66rem",
                                      }}
                                    >
                                      ?
                                    </span>
                                  )}
                                  {esitoBadge?.shortIcon && <span>{esitoBadge.shortIcon} {esitoBadge.label}</span>}
                                </span>
                                <span style={{ minWidth: 0, overflowWrap: "anywhere", fontWeight: 800 }}>
                                  {isOptDl ? formatOptionDeadlinePreview(evt) : `${isGarden ? "🌿 " : isAmici ? "🏷️ " : ""}${evt.clientName}`}
                                </span>
                              </span>
                              {eventCat && (
                                <span style={{ fontSize: "0.66rem", fontWeight: 800, opacity: 0.9, whiteSpace: "nowrap", flexShrink: 0 }}>
                                  {eventCat.label}
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })()}
        </div>
        </>
      )}

      {/* ==================== TAB 2: VISTA GIORNO SPECIFICO (EVENTI E VISITE DEL GIORNO) ==================== */}
      {viewMode === "giorno" && (() => {
        const validDayIso = /^\d{4}-\d{2}-\d{2}$/.test(selectedDayIso)
          ? selectedDayIso
          : format(new Date(), "yyyy-MM-dd");
        const parsedDay = parseISO(validDayIso);
        const safeDayDate = Number.isNaN(parsedDay.getTime()) ? new Date() : parsedDay;
        const dayIso = format(safeDayDate, "yyyy-MM-dd");
        const todayIsoStr = format(new Date(), "yyyy-MM-dd");
        const tomorrowIsoStr = format(addDays(new Date(), 1), "yyyy-MM-dd");

        const trueDayPlan = buildDayPlan(safeDayDate, eventsList);
        const filteredDayEvents = sortDayEvents(getEventsForDay(safeDayDate));
        const filteredDayPlan = buildDayPlan(safeDayDate, filteredDayEvents);
        const orderedVisits = [...filteredDayPlan.visits].sort((a, b) =>
          String(a.ora || "").localeCompare(String(b.ora || ""))
        );
        const isOnlyVisits = activeFilter === "visita";
        const showTdaRoomsBase =
          activeFilter === "tutti" &&
          (locationFilter === "tutte" ||
            locationFilter === "laterradegliaranci" ||
            locationFilter === "sala_bianca" ||
            locationFilter === "sala_tufo");

        const renderDayVisitRow = (v: CalendarEvent) => {
          const isVP = v.location === "villa_pagodina" || v.sala === "villa_pagodina";
          const cleanDigits = String(v.telefono || "").replace(/\D/g, "");
          const waDigits = cleanDigits
            ? cleanDigits.startsWith("39") || cleanDigits.length > 10
              ? cleanDigits
              : `39${cleanDigits}`
            : "";

          return (
            <div
              key={v.id}
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "0.75rem",
                flexWrap: "wrap",
                padding: "0.75rem 0.9rem",
                borderRadius: "12px",
                background: "#ffffff",
                border: `1px solid ${VISIT_BORDER}`,
                boxShadow: "0 2px 8px rgba(37, 99, 235, 0.05)",
              }}
            >
              <button
                type="button"
                onClick={() => handleOpenEdit(v)}
                title={`${v.title}${isVP ? " · Villa Pagodina" : " · La Terra degli Aranci"}`}
                style={{
                  flex: "1 1 280px",
                  minWidth: 0,
                  display: "flex",
                  alignItems: "flex-start",
                  gap: "0.65rem",
                  background: "transparent",
                  border: "none",
                  padding: 0,
                  cursor: "pointer",
                  textAlign: "left",
                  fontFamily: "inherit",
                  color: "#1e1b18",
                }}
              >
                <span
                  aria-hidden="true"
                  data-visit-location={isVP ? "villa_pagodina" : "laterradegliaranci"}
                  style={{
                    width: "11px",
                    height: "11px",
                    marginTop: "4px",
                    borderRadius: "999px",
                    flexShrink: 0,
                    background: isVP ? PAGODINA_BG : TDA_CONFIRMED_BG,
                    border: "1.5px solid rgba(255,255,255,0.95)",
                    boxShadow: "0 0 0 1px rgba(15,23,42,0.12)",
                  }}
                />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: "0.45rem", flexWrap: "wrap" }}>
                    <span
                      style={{
                        padding: "0.14rem 0.48rem",
                        borderRadius: "6px",
                        background: VISIT_BG,
                        color: VISIT_TEXT,
                        fontSize: "0.74rem",
                        fontWeight: 800,
                      }}
                    >
                      🕒 {formatEventTimeRange(v) || "Da definire"}
                    </span>
                    {v.schedaUnica?.esitoVisita && v.schedaUnica.esitoVisita !== "da_valutare" && (
                      <span
                        style={{
                          padding: "0.14rem 0.45rem",
                          borderRadius: "6px",
                          background: ESITO_META[v.schedaUnica.esitoVisita].bg,
                          color: ESITO_META[v.schedaUnica.esitoVisita].fg,
                          border: `1px solid ${ESITO_META[v.schedaUnica.esitoVisita].border}`,
                          fontSize: "0.68rem",
                          fontWeight: 800,
                        }}
                      >
                        {ESITO_META[v.schedaUnica.esitoVisita].shortIcon} {ESITO_META[v.schedaUnica.esitoVisita].label}
                      </span>
                    )}
                    <span
                      style={{
                        fontSize: "0.72rem",
                        fontWeight: 800,
                        color: isVP ? PAGODINA_SOFT_TEXT : TDA_SOFT_TEXT,
                      }}
                    >
                      {isVP ? "🏡 Villa Pagodina" : "🍊 La Terra degli Aranci"}
                    </span>
                    {v.sottoTipo && (
                      <span style={{ fontSize: "0.72rem", fontWeight: 700, color: "#64748b" }}>
                        · {v.sottoTipo}
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: "0.95rem", fontWeight: 800, color: "#1e1b18", marginTop: "0.2rem" }}>
                    {v.clientName}
                  </div>
                  {(v.telefono || v.email || v.note) && (
                    <div style={{ fontSize: "0.76rem", color: "#57534e", marginTop: "0.18rem", lineHeight: 1.4, overflowWrap: "anywhere" }}>
                      {[v.telefono ? `📞 ${v.telefono}` : "", v.email ? `✉️ ${v.email}` : "", v.note || ""]
                        .filter(Boolean)
                        .join(" · ")}
                    </div>
                  )}
                </div>
              </button>

              <div style={{ display: "flex", alignItems: "center", gap: "0.4rem", flexWrap: "wrap" }}>
                {v.telefono && (
                  <a
                    href={`tel:${cleanDigits}`}
                    style={{
                      padding: "0.38rem 0.65rem",
                      borderRadius: "8px",
                      border: "1px solid #cbd5e1",
                      background: "#f8fafc",
                      color: "#1e293b",
                      fontSize: "0.74rem",
                      fontWeight: 700,
                      textDecoration: "none",
                    }}
                  >
                    📞 Chiama
                  </a>
                )}
                {waDigits && (
                  <a
                    href={`https://wa.me/${waDigits}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{
                      padding: "0.38rem 0.65rem",
                      borderRadius: "8px",
                      border: "1px solid #bbf7d0",
                      background: "#f0fdf4",
                      color: "#166534",
                      fontSize: "0.74rem",
                      fontWeight: 800,
                      textDecoration: "none",
                    }}
                  >
                    💬 WhatsApp
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => handleOpenEdit(v)}
                  style={{
                    padding: "0.38rem 0.72rem",
                    borderRadius: "8px",
                    border: `1px solid ${VISIT_BORDER}`,
                    background: VISIT_BG,
                    color: VISIT_TEXT,
                    fontSize: "0.74rem",
                    fontWeight: 800,
                    cursor: "pointer",
                    fontFamily: "inherit",
                  }}
                >
                  Scheda →
                </button>
              </div>
            </div>
          );
        };

        const renderFilteredTurnoPanel = (turno: TurnoKey, heading: string, tp: TurnoPlan) => {
          const pagInTurno = filteredDayPlan.pagodinaEvents.filter((e) => {
            const k = getEventTurnoKey(e);
            return k === turno || k === "intera_giornata";
          });
          const gardenInTurno = filteredDayPlan.gardenEvents.filter((e) => {
            const k = getEventTurnoKey(e);
            return k === turno || k === "intera_giornata";
          });
          const lockedByOtherTurnoExclusive =
            showTdaRoomsBase &&
            !tp.exclusive &&
            trueDayPlan.tdaFullDayExclusive &&
            !tp.bianca.occupant &&
            !tp.tufo.occupant;
          const hasAnyInTurno = Boolean(
            tp.exclusive ||
              lockedByOtherTurnoExclusive ||
              tp.bianca.occupant ||
              tp.tufo.occupant ||
              tp.extraEvents.length > 0 ||
              pagInTurno.length > 0 ||
              gardenInTurno.length > 0
          );

          const showBianca =
            (showTdaRoomsBase && locationFilter !== "sala_tufo") || Boolean(tp.bianca.occupant);
          const showTufo =
            (showTdaRoomsBase && locationFilter !== "sala_bianca") || Boolean(tp.tufo.occupant);

          const renderFilteredSpace = (macroLabel: string, slot: SpaceSlot) => {
            if (!slot.occupant) {
              if (!showTdaRoomsBase) return null;
              return (
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "0.4rem",
                    padding: "0.45rem 0.65rem",
                    borderRadius: "9px",
                    background: GREEN_BG,
                    border: `1px solid ${GREEN_BORDER}`,
                  }}
                >
                  <span style={{ fontSize: "0.78rem", fontWeight: 800, color: "#1e1b18" }}>
                    {macroLabel}
                  </span>
                  <span style={{ fontSize: "0.74rem", fontWeight: 800, color: GREEN_TEXT }}>
                    ✓ Libera
                  </span>
                </div>
              );
            }
            const isOpt = slot.tone === "option";
            return (
              <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                <span style={{ fontSize: "0.68rem", fontWeight: 800, color: "#78716c", textTransform: "uppercase", letterSpacing: "0.4px" }}>
                  {macroLabel}
                </span>
                {renderSideOccupantBtn(
                  slot.occupant,
                  isOpt ? `⏳ Opzione · ${macroLabel}` : `🟠 ${macroLabel}`
                )}
              </div>
            );
          };

          return (
            <div
              style={{
                padding: "0.9rem 1rem",
                borderRadius: "14px",
                background: "#fbfaf7",
                border: "1px solid #e6dfd5",
                display: "flex",
                flexDirection: "column",
                gap: "0.6rem",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", borderBottom: "1px solid #eee8de", paddingBottom: "0.45rem" }}>
                <span style={{ fontSize: "0.86rem", fontWeight: 800, color: "#1e1b18", textTransform: "uppercase", letterSpacing: "0.5px" }}>
                  {heading}
                </span>
                <span style={{ fontSize: "0.72rem", fontWeight: 700, color: "#78716c" }}>
                  {tp.exclusive
                    ? "Esclusiva TDA"
                    : lockedByOtherTurnoExclusive
                      ? "Esclusiva di giornata"
                      : showTdaRoomsBase && !showBianca
                        ? tp.tufo.occupant
                          ? "Sala Tufo occupata"
                          : "Sala Tufo libera"
                        : showTdaRoomsBase && !showTufo
                          ? tp.bianca.occupant
                            ? "Sala Bianca occupata"
                            : "Sala Bianca libera"
                          : [tp.bianca.occupant, tp.tufo.occupant].filter(Boolean).length === 2
                            ? "2/2 sale piene"
                            : [tp.bianca.occupant, tp.tufo.occupant].filter(Boolean).length === 1
                              ? "1 sala libera"
                              : hasAnyInTurno
                                ? "Attività in corso"
                                : "Nessun evento"}
                </span>
              </div>

              {tp.exclusive ? (
                renderSideOccupantBtn(
                  tp.exclusive,
                  tp.bianca.tone === "option"
                    ? "⏳ Opzione Esclusiva Intera Location"
                    : "👑 Esclusiva Intera Location (TDA)"
                )
              ) : lockedByOtherTurnoExclusive ? (
                <div
                  style={{
                    padding: "0.5rem 0.65rem",
                    borderRadius: "8px",
                    background: TDA_SOFT_BG,
                    border: `1px solid ${TDA_CONFIRMED_BORDER}`,
                    color: TDA_SOFT_TEXT,
                    fontSize: "0.76rem",
                    fontWeight: 700,
                  }}
                >
                  🔒 Location impegnata dall&apos;esclusiva di giornata (La Terra degli Aranci non riapribile)
                </div>
              ) : (
                <>
                  {(showBianca || showTufo) && (
                    <div style={{ display: "flex", flexDirection: "column", gap: "0.4rem" }}>
                      {showBianca && renderFilteredSpace("Sala Bianca & Giardini", tp.bianca)}
                      {showTufo && renderFilteredSpace("Sala Tufo & Parco", tp.tufo)}
                    </div>
                  )}
                  {!hasAnyInTurno && !showBianca && !showTufo && (
                    <div style={{ fontSize: "0.78rem", color: "#78716c", fontStyle: "italic" }}>
                      Nessun evento in questo turno per i filtri selezionati.
                    </div>
                  )}
                </>
              )}

              {tp.extraEvents.map((ext) => {
                const isOptExt = Boolean(ext.isPending || ext.status === "opzione" || ext.isVerbalOption);
                return renderSideOccupantBtn(
                  ext,
                  isOptExt ? `⏳ Opzione · ${ext.sottoTipo || "Evento"}` : `🟠 Extra turno · ${ext.sottoTipo || "Evento"}`
                );
              })}

              {pagInTurno.map((vp) => {
                const isOpt = Boolean(vp.isPending || vp.status === "opzione" || vp.isVerbalOption);
                return renderSideOccupantBtn(
                  vp,
                  isOpt ? "⏳ Opzione · 🏡 Villa Pagodina" : "🏡 Villa Pagodina"
                );
              })}

              {gardenInTurno.map((ge) => renderSideOccupantBtn(ge, "🌿 Evento in Giardino (TDA)"))}
            </div>
          );
        };

        return (
          <section
            aria-label="Dettaglio giornata per turno"
            className="tda-cal-day-card"
            style={{
              background: "#ffffff",
              borderRadius: "20px",
              border: "1px solid #e5ddd1",
              padding: "1.15rem",
              boxShadow: "0 10px 28px rgba(0,0,0,0.03)",
              width: "100%",
              maxWidth: "100%",
              minWidth: 0,
              boxSizing: "border-box",
              display: "flex",
              flexDirection: "column",
              gap: "1rem",
            }}
          >
            {/* Header Giorno Specifico + Date Picker & Stato Location */}
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.75rem", borderBottom: "1px solid #f0ece4", paddingBottom: "0.9rem" }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: "0.7rem", fontWeight: 800, color: "#8c857b", textTransform: "uppercase", letterSpacing: "0.8px" }}>
                  Vista Giorno Specifico
                </div>
                <h2 className="tda-cal-day-title" style={{ margin: "0.15rem 0 0", fontSize: "1.4rem", fontFamily: "Georgia, serif", color: "#1e1b18", textTransform: "capitalize" }}>
                  {format(safeDayDate, "EEEE d MMMM yyyy", { locale: it })}
                </h2>
              </div>

              <div className="tda-cal-day-nav" style={{ display: "flex", alignItems: "center", gap: "0.4rem", flexWrap: "wrap" }}>
                <div className="tda-cal-day-date-row">
                  <button
                    type="button"
                    onClick={() => stepSelectedDay(-1, dayIso)}
                    aria-label="Giorno precedente"
                    title="Giorno precedente"
                    style={{
                      padding: "0.42rem 0.65rem",
                      borderRadius: "9px",
                      border: "1px solid #d4c8b8",
                      background: "#faf8f5",
                      color: "#1e1b18",
                      fontSize: "0.86rem",
                      fontWeight: 800,
                      cursor: "pointer",
                    }}
                  >
                    ‹
                  </button>
                  <input
                    type="date"
                    aria-label="Seleziona giorno specifico"
                    value={dayIso}
                    onChange={(e) => selectSpecificDay(e.target.value)}
                    style={{
                      padding: "0.4rem 0.65rem",
                      borderRadius: "9px",
                      border: "1px solid #d4c8b8",
                      background: "#ffffff",
                      color: "#1e1b18",
                      fontSize: "0.84rem",
                      fontWeight: 800,
                      fontFamily: "inherit",
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => stepSelectedDay(1, dayIso)}
                    aria-label="Giorno successivo"
                    title="Giorno successivo"
                    style={{
                      padding: "0.42rem 0.65rem",
                      borderRadius: "9px",
                      border: "1px solid #d4c8b8",
                      background: "#faf8f5",
                      color: "#1e1b18",
                      fontSize: "0.86rem",
                      fontWeight: 800,
                      cursor: "pointer",
                    }}
                  >
                    ›
                  </button>
                </div>

                <div className="tda-cal-day-quick-row">
                  <button
                    type="button"
                    onClick={() => selectSpecificDay(todayIsoStr)}
                    style={{
                      padding: "0.42rem 0.72rem",
                      borderRadius: "9px",
                      border: "1px solid #d4c8b8",
                      background: dayIso === todayIsoStr ? "#1e1b18" : "#ffffff",
                      color: dayIso === todayIsoStr ? "#ffffff" : "#544e45",
                      fontSize: "0.78rem",
                      fontWeight: 800,
                      cursor: "pointer",
                      fontFamily: "inherit",
                    }}
                  >
                    Oggi
                  </button>
                  <button
                    type="button"
                    onClick={() => selectSpecificDay(tomorrowIsoStr)}
                    style={{
                      padding: "0.42rem 0.72rem",
                      borderRadius: "9px",
                      border: "1px solid #d4c8b8",
                      background: dayIso === tomorrowIsoStr ? "#1e1b18" : "#ffffff",
                      color: dayIso === tomorrowIsoStr ? "#ffffff" : "#544e45",
                      fontSize: "0.78rem",
                      fontWeight: 800,
                      cursor: "pointer",
                      fontFamily: "inherit",
                    }}
                  >
                    Domani
                  </button>

                  {isSegreteria ? (
                    onFocusAppointmentDate ? (
                      <button
                        type="button"
                        onClick={() => onFocusAppointmentDate(dayIso)}
                        style={{
                          padding: "0.42rem 0.78rem",
                          borderRadius: "9px",
                          background: "#1e3a2f",
                          border: "none",
                          color: "#ffffff",
                          fontSize: "0.78rem",
                          fontWeight: 800,
                          cursor: "pointer",
                          fontFamily: "inherit",
                          whiteSpace: "nowrap",
                        }}
                      >
                        🎯 Apri in Focus Appuntamenti
                      </button>
                    ) : null
                  ) : !gcalWriteEnabled ? (
                    <a
                      href={buildGoogleCalendarDayUrl({
                        date: dayIso,
                        accountEmail: gcalAccountEmail,
                      })}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => {
                        e.preventDefault();
                        handleOpenGoogleCalendar(
                          buildGoogleCalendarDayUrl({
                            date: dayIso,
                            accountEmail: gcalAccountEmail,
                          }),
                          `📅 Aperto il ${format(safeDayDate, "dd/MM/yyyy")} su Google Calendar.`
                        );
                      }}
                      style={{
                        padding: "0.42rem 0.78rem",
                        borderRadius: "9px",
                        background: "#eff6ff",
                        border: "1px solid #bfdbfe",
                        color: "#1d4ed8",
                        fontSize: "0.78rem",
                        fontWeight: 800,
                        textDecoration: "none",
                        whiteSpace: "nowrap",
                      }}
                    >
                      📅 Apri giorno su Google Calendar
                    </a>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleChooseSlot({ iso: dayIso, formula: "esclusiva" })}
                      style={{
                        padding: "0.42rem 0.78rem",
                        borderRadius: "9px",
                        background: "#fff7ed",
                        border: `1px solid ${TDA_CONFIRMED_BORDER}`,
                        color: TDA_SOFT_TEXT,
                        fontSize: "0.78rem",
                        fontWeight: 800,
                        cursor: "pointer",
                        fontFamily: "inherit",
                        whiteSpace: "nowrap",
                      }}
                    >
                      ＋ Blocca su TDA
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Riepilogo occupazione reale delle 2 location nella data scelta */}
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 200px), 1fr))", gap: "0.65rem" }}>
              <div
                style={{
                  padding: "0.65rem 0.85rem",
                  borderRadius: "12px",
                  background: trueDayPlan.state === "saturo" ? TDA_SOFT_BG : DAY_STATE_STYLE[trueDayPlan.state].chipBg,
                  border: `1px solid ${trueDayPlan.state === "saturo" ? TDA_CONFIRMED_BORDER : DAY_STATE_STYLE[trueDayPlan.state].chipBorder}`,
                }}
              >
                <div style={{ fontSize: "0.66rem", fontWeight: 800, color: "#7c2d12", textTransform: "uppercase" }}>
                  🍊 La Terra degli Aranci
                </div>
                <div style={{ fontSize: "0.84rem", fontWeight: 800, color: "#1e1b18", marginTop: "2px" }}>
                  {trueDayPlan.tdaSummary}
                </div>
              </div>
              <div
                style={{
                  padding: "0.65rem 0.85rem",
                  borderRadius: "12px",
                  background:
                    trueDayPlan.pagodinaState === "piena" || trueDayPlan.pagodinaState === "parziale"
                      ? PAGODINA_SOFT_BG
                      : trueDayPlan.pagodinaState === "opzione"
                        ? OPTION_LIGHT_BG
                        : "#f8fafc",
                  border: `1px solid ${trueDayPlan.pagodinaState === "libera" ? "#cbd5e1" : PAGODINA_BORDER}`,
                }}
              >
                <div style={{ fontSize: "0.66rem", fontWeight: 800, color: PAGODINA_SOFT_TEXT, textTransform: "uppercase" }}>
                  🏡 Villa Pagodina
                </div>
                <div style={{ fontSize: "0.84rem", fontWeight: 800, color: "#1e1b18", marginTop: "2px" }}>
                  {trueDayPlan.pagodinaSummary}
                </div>
              </div>
            </div>

            {/* Quando NON è filtrato "Solo Visite", mostra prima i turni Pranzo / Cena filtrati */}
            {!isOnlyVisits && (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 270px), 1fr))", gap: "0.85rem" }}>
                {renderFilteredTurnoPanel("pranzo", "☀️ Pranzo", filteredDayPlan.pranzo)}
                {renderFilteredTurnoPanel("cena", "🌙 Cena", filteredDayPlan.cena)}
              </div>
            )}

            {/* Visite & Appuntamenti: sempre visibile con "Tutte le tipologie" o "Solo Visite" */}
            {(activeFilter === "tutti" || activeFilter === "visita") && (
              <div
                style={{
                  padding: "0.9rem 1rem",
                  borderRadius: "14px",
                  background: "#f8fbff",
                  border: `1px solid ${VISIT_BORDER}`,
                  display: "flex",
                  flexDirection: "column",
                  gap: "0.6rem",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "0.5rem" }}>
                  <span style={{ fontSize: "0.86rem", fontWeight: 800, color: VISIT_TEXT, textTransform: "uppercase", letterSpacing: "0.5px" }}>
                    🔵 Visite &amp; Appuntamenti
                  </span>
                  <span style={{ fontSize: "0.78rem", fontWeight: 800, color: VISIT_TEXT }}>
                    {orderedVisits.length} {orderedVisits.length === 1 ? "visita" : "visite"}
                  </span>
                </div>
                {orderedVisits.length === 0 ? (
                  <div style={{ fontSize: "0.82rem", color: "#64748b", fontStyle: "italic" }}>
                    Nessuna visita fissata per questo giorno con i filtri selezionati.
                  </div>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: "0.55rem" }}>
                    {orderedVisits.map(renderDayVisitRow)}
                  </div>
                )}
              </div>
            )}

            {/* Note interne escluse dal calendario condiviso (eventi privati filtrati a monte) */}
          </section>
        );
      })()}

      {/* LEGENDA EVENTI, BORDI CROMATICI E SIGLE SOTTO IL CALENDARIO */}
      <section
        aria-label="Legenda Eventi"
        style={{
          marginTop: "1rem",
          background: "#ffffff",
          borderRadius: "18px",
          border: "1px solid #e5ddd1",
          padding: "0.95rem 1.15rem",
          boxShadow: "0 6px 20px rgba(0,0,0,0.025)",
          display: "flex",
          flexDirection: "column",
          gap: "0.75rem",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.45rem" }}>
          <h2 style={{ margin: 0, fontSize: "0.96rem", fontFamily: "Georgia, serif", color: "#1e1b18", fontWeight: 700 }}>
            🎨 Legenda Eventi &amp; Sigle
          </h2>
          <span style={{ fontSize: "0.74rem", color: "#64748b", fontWeight: 600 }}>
            Lo sfondo distingue location/stato (Viola = Opzioni); il bordo colorato il tipo di evento; le sigle indicano sala, turno e stato amministrativo.
          </span>
        </div>

        <div className="tda-cal-events-legend" style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
          {EVENT_TYPE_LEGEND.map((cat) => (
            <div
              key={cat.key}
              data-legend-category={cat.key}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "0.45rem",
                padding: "0.38rem 0.72rem",
                borderRadius: "8px",
                background: "#faf7f2",
                border: `2px solid ${cat.borderColor}`,
                borderLeft: `6px solid ${cat.borderColor}`,
                color: "#1e1b18",
                fontSize: "0.76rem",
                fontWeight: 800,
              }}
            >
              <span aria-hidden="true">{cat.icon}</span>
              <span>{cat.label}</span>
            </div>
          ))}
        </div>

        <div
          aria-label="Legenda Sigle e Simboli"
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: "0.4rem",
            paddingTop: "0.65rem",
            borderTop: "1px solid #f0ece4",
          }}
        >
          {SIGLE_LEGEND_ITEMS.map((item) => (
            <div
              key={item.code}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "0.35rem",
                fontSize: "0.72rem",
                fontWeight: 700,
                color: "#44403c",
                background: "#faf8f5",
                border: "1px solid #e7e2d9",
                borderRadius: "7px",
                padding: "0.24rem 0.55rem",
              }}
            >
              <span
                style={{
                  display: "inline-block",
                  padding: "0 5px",
                  borderRadius: "4px",
                  background: item.bg,
                  color: item.fg,
                  border: `1px solid ${item.border}`,
                  fontWeight: 900,
                  fontSize: "0.66rem",
                  letterSpacing: "0.3px",
                }}
              >
                {item.code}
              </span>
              <span>{item.desc}</span>
            </div>
          ))}
        </div>
      </section>

      {/* MODALE SCHEDA UNICA EDITABILE ("DAL CALENDARIO SI FA TUTTO") */}
      {selectedEvent && editForm && schedaForm && (() => {
        const isReadOnlyGCalEvent = Boolean(selectedEvent.isGCal && !gcalWriteEnabled);
        const gcalEventDeepUrl = buildGoogleCalendarEventUrl({
          gcalId: selectedEvent.gcalId,
          calendarId: selectedEvent.gcalCalendarId,
          accountEmail: gcalAccountEmail,
          date: selectedEvent.data,
          htmlLink: selectedEvent.gcalHtmlLink,
        });
        const cleanDigits = String(schedaForm.telefono || selectedEvent.telefono || "").replace(/\D/g, "");
        const waDigits = cleanDigits
          ? cleanDigits.startsWith("39") || cleanDigits.length > 10
            ? cleanDigits
            : `39${cleanDigits}`
          : "";
        const totalOspitiLive = (schedaForm.adulti || 0) + (schedaForm.bambini || 0);
        const timeRangeModal = formatEventTimeRange(selectedEvent);
        const modalHeadline = selectedEvent.isOptionDeadline
          ? formatOptionDeadlinePreview(selectedEvent)
          : selectedEvent.title;

        return (
        <div
          onPointerDown={(e) => {
            modalPressedOutsideRef.current = e.target === e.currentTarget;
          }}
          onPointerUp={(e) => {
            if (modalPressedOutsideRef.current && e.target === e.currentTarget && !schedaSaving) {
              handleCloseSchedaModal();
            }
            modalPressedOutsideRef.current = false;
          }}
          style={{
            position: "fixed",
            top: 0,
            left: 0,
            width: "100vw",
            height: "100vh",
            background: "rgba(24,20,17,0.58)",
            backdropFilter: "blur(6px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 1000,
            padding: "1rem",
            overscrollBehavior: "contain",
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="tda-cal-modal-title"
            style={{
              background: "#ffffff",
              width: "100%",
              maxWidth: "760px",
              maxHeight: "93vh",
              overflowY: "auto",
              overscrollBehavior: "contain",
              borderRadius: "22px",
              border: "1px solid #e8e2d9",
              padding: "1.5rem",
              boxShadow: "0 24px 60px rgba(0,0,0,0.28)",
              position: "relative",
            }}
          >
            <button
              type="button"
              aria-label="Chiudi scheda"
              onClick={handleCloseSchedaModal}
              style={{
                position: "absolute",
                top: "1.1rem",
                right: "1.1rem",
                background: "#f5f0e8",
                border: "1px solid #e2d7c7",
                borderRadius: "50%",
                width: "36px",
                height: "36px",
                cursor: "pointer",
                fontWeight: "bold",
                fontSize: "1rem",
                color: "#1e1b18",
              }}
            >
              ✕
            </button>

            <div style={{ display: "flex", alignItems: "center", gap: "0.6rem", flexWrap: "wrap", paddingRight: "2.8rem" }}>
              <span style={{ fontSize: "0.7rem", textTransform: "uppercase", letterSpacing: "1.8px", color: "#c2410c", fontWeight: 800 }}>
                {isSegreteria ? "SCHEDA UNICA ACCOGLIENZA · ZERO DATI FINANZIARI" : "SCHEDA UNICA CALENDARIO · GESTIONE DIRETTA"}
              </span>
              <span
                role="status"
                aria-live="polite"
                style={{
                  fontSize: "0.68rem",
                  fontWeight: 800,
                  padding: "0.18rem 0.55rem",
                  borderRadius: "999px",
                  background:
                    autoSaveStatus === "error"
                      ? "#fef2f2"
                      : autoSaveStatus === "saving"
                        ? "#fffbeb"
                        : autoSaveStatus === "saved"
                          ? "#f0fdf4"
                          : "#f5f0e8",
                  color:
                    autoSaveStatus === "error"
                      ? "#b91c1c"
                      : autoSaveStatus === "saving"
                        ? "#92400e"
                        : autoSaveStatus === "saved"
                          ? "#166534"
                          : "#78716c",
                  border: `1px solid ${
                    autoSaveStatus === "error"
                      ? "#fecaca"
                      : autoSaveStatus === "saving"
                        ? "#fde68a"
                        : autoSaveStatus === "saved"
                          ? "#86efac"
                          : "#e2d7c7"
                  }`,
                }}
              >
                {autoSaveStatus === "saving"
                  ? "⏳ Salvataggio automatico..."
                  : autoSaveStatus === "saved"
                    ? `✅ Salvato automaticamente · ${autoSaveTime}`
                    : autoSaveStatus === "error"
                      ? "⚠️ Errore salvataggio"
                      : "⚡ Salvataggio automatico attivo"}
              </span>
            </div>
            <h2
              id="tda-cal-modal-title"
              style={{ margin: "0.25rem 2.6rem 0.65rem 0", color: "#1e1b18", fontSize: "1.45rem", fontFamily: "Georgia, serif", lineHeight: 1.25 }}
            >
              {modalHeadline}
            </h2>

            {/* BADGE RIEPILOGO IMMEDIATEZZA (ORARIO INIZIO-FINE, SIGLA, X, ?) */}
            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem", marginBottom: "0.95rem" }}>
              <span style={{ padding: "0.24rem 0.62rem", borderRadius: "999px", background: "#f5f0e8", border: "1px solid #e2d7c7", fontSize: "0.76rem", fontWeight: 800, color: "#1e1b18" }}>
                📅 {formatDateOnly(selectedEvent.data)}
              </span>
              <span style={{ padding: "0.24rem 0.62rem", borderRadius: "999px", background: "#f8fafc", border: "1px solid #cbd5e1", fontSize: "0.76rem", fontWeight: 800, color: "#0f172a", fontVariantNumeric: "tabular-nums" }}>
                🕒 {timeRangeModal || "Intera giornata"}
              </span>
              {selectedEvent.siglaSala && (
                <span style={{ padding: "0.24rem 0.62rem", borderRadius: "999px", background: "#1e1b18", color: "#ffffff", fontSize: "0.74rem", fontWeight: 900, letterSpacing: "0.3px" }}>
                  {selectedEvent.siglaSala} · {selectedEvent.salaFullLabel || selectedEvent.sala}
                </span>
              )}
              {selectedEvent.isConteggioChiuso && (
                <span style={{ padding: "0.24rem 0.62rem", borderRadius: "999px", background: "#0f172a", color: "#f8fafc", fontSize: "0.74rem", fontWeight: 800 }}>
                  X · Conteggio ripartizioni chiuso
                </span>
              )}
              {selectedEvent.awaitingDeposit && (
                <span style={{ padding: "0.24rem 0.62rem", borderRadius: "999px", background: "#fff7ed", color: "#9a3412", border: "1.5px solid #e58c2c", fontSize: "0.74rem", fontWeight: 800 }}>
                  ? · Conferma senza acconto
                </span>
              )}
              {selectedEvent.isOptionDeadline && selectedEvent.optionTargetDate && (
                <span style={{ padding: "0.24rem 0.62rem", borderRadius: "999px", background: OPTION_LIGHT_BG, color: OPTION_LIGHT_TEXT, border: `1px solid ${OPTION_LIGHT_BORDER}`, fontSize: "0.74rem", fontWeight: 800 }}>
                  ⏳ Data evento: {formatDateOnly(selectedEvent.optionTargetDate)}
                </span>
              )}
            </div>

            {/* BARRA CONTATTI INTERATTIVA 1-TAP + LINK STORICO CRM */}
            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.45rem", marginBottom: "1rem", paddingBottom: "0.85rem", borderBottom: "1px solid #f0ece4" }}>
              {cleanDigits && (
                <a
                  href={`tel:${cleanDigits}`}
                  style={{ padding: "0.42rem 0.78rem", borderRadius: "9px", background: "#fff7ed", border: "1px solid #fed7aa", color: "#9a3412", fontSize: "0.8rem", fontWeight: 800, textDecoration: "none" }}
                >
                  📞 {schedaForm.telefono || selectedEvent.telefono}
                </a>
              )}
              {(selectedEvent.telefoniSecondari || []).map((tel) => (
                <a
                  key={tel}
                  href={`tel:${tel.replace(/\D/g, "")}`}
                  style={{ padding: "0.42rem 0.72rem", borderRadius: "9px", background: "#fefce8", border: "1px solid #fde047", color: "#854d0e", fontSize: "0.78rem", fontWeight: 700, textDecoration: "none" }}
                >
                  📞 Alt: {tel}
                </a>
              ))}
              {waDigits && (
                <a
                  href={`https://wa.me/${waDigits}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ padding: "0.42rem 0.78rem", borderRadius: "9px", background: "#f0fdf4", border: "1px solid #bbf7d0", color: "#166534", fontSize: "0.8rem", fontWeight: 800, textDecoration: "none" }}
                >
                  💬 WhatsApp
                </a>
              )}
              {(schedaForm.email || selectedEvent.email) && (
                <a
                  href={`mailto:${schedaForm.email || selectedEvent.email}`}
                  style={{ padding: "0.42rem 0.78rem", borderRadius: "9px", background: "#eff6ff", border: "1px solid #bfdbfe", color: "#1d4ed8", fontSize: "0.8rem", fontWeight: 800, textDecoration: "none" }}
                >
                  ✉️ {schedaForm.email || selectedEvent.email}
                </a>
              )}
              {!isSegreteria && selectedEvent.clientId && (
                <Link
                  href={`/admin/clienti/${selectedEvent.clientId}`}
                  style={{ padding: "0.42rem 0.78rem", borderRadius: "9px", background: "#ffffff", border: "1px solid #d6d3d1", color: "#1e1b18", fontSize: "0.78rem", fontWeight: 800, textDecoration: "none" }}
                >
                  👤 Storico CRM ({formatClientCode(selectedEvent.clientId)})
                </Link>
              )}
              {!isSegreteria && isReadOnlyGCalEvent && (
                <a
                  href={gcalEventDeepUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => {
                    e.preventDefault();
                    handleOpenGoogleCalendar(
                      gcalEventDeepUrl,
                      "📅 Evento aperto su Google Calendar: sposta orario/data direttamente lì."
                    );
                  }}
                  style={{ padding: "0.42rem 0.78rem", borderRadius: "9px", background: "#eff6ff", border: "1px solid #93c5fd", color: "#1e3a8a", fontSize: "0.78rem", fontWeight: 800, textDecoration: "none" }}
                >
                  📅 Apri su GCal
                </a>
              )}
            </div>

            {/* SALTO DOPPIA DATA OPZIONE (se presente) */}
            {selectedEvent.isGCal && (selectedEvent.isOptionDeadline || selectedEvent.isPending) && !selectedEvent.awaitingDeposit && (
              <div
                style={{
                  marginBottom: "0.9rem",
                  padding: "0.62rem 0.85rem",
                  borderRadius: "10px",
                  background: OPTION_LIGHT_BG,
                  border: `1.5px solid ${OPTION_LIGHT_BORDER}`,
                  color: OPTION_LIGHT_TEXT,
                  fontSize: "0.82rem",
                  display: "flex",
                  flexWrap: "wrap",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "0.5rem",
                }}
              >
                {selectedEvent.isOptionDeadline && selectedEvent.optionTargetDate ? (
                  <>
                    <span>
                      <strong>⏳ Doppia Data Opzione:</strong> evento opzionato il{" "}
                      <strong>{formatDateOnly(selectedEvent.optionTargetDate)}</strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const target = selectedEvent.optionTargetDate!;
                        const [y, m] = target.split("-").map(Number);
                        if (y && m) setCurrentMonth(new Date(y, m - 1, 1));
                        setSelectedDayIso(target);
                        handleCloseSchedaModal();
                      }}
                      style={{
                        padding: "0.38rem 0.78rem",
                        borderRadius: "8px",
                        border: "none",
                        background: OPTION_LIGHT_BORDER,
                        color: "#ffffff",
                        fontSize: "0.76rem",
                        fontWeight: 800,
                        cursor: "pointer",
                        whiteSpace: "nowrap",
                        fontFamily: "inherit",
                      }}
                    >
                      📅 Vai alla data evento →
                    </button>
                  </>
                ) : !selectedEvent.isOptionDeadline && selectedEvent.scadenza ? (
                  <>
                    <span>
                      <strong>⏳ Doppia Data Opzione:</strong> scadenza il{" "}
                      <strong>{formatDateOnly(selectedEvent.scadenza)}</strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const target = selectedEvent.scadenza!;
                        const [y, m] = target.split("-").map(Number);
                        if (y && m) setCurrentMonth(new Date(y, m - 1, 1));
                        setSelectedDayIso(target);
                        handleCloseSchedaModal();
                      }}
                      style={{
                        padding: "0.38rem 0.78rem",
                        borderRadius: "8px",
                        border: "none",
                        background: OPTION_LIGHT_BORDER,
                        color: "#ffffff",
                        fontSize: "0.76rem",
                        fontWeight: 800,
                        cursor: "pointer",
                        whiteSpace: "nowrap",
                        fontFamily: "inherit",
                      }}
                    >
                      ⏳ Vai alla scadenza →
                    </button>
                  </>
                ) : (
                  <span>
                    <strong>⏳ Opzione 7gg:</strong> nessuna data evento collegata riconosciuta nel titolo.
                  </span>
                )}
              </div>
            )}

            {/* BLOCCO CONFERMA SENZA ACCONTO (?) */}
            {selectedEvent.awaitingDeposit && (
              <div
                style={{
                  marginBottom: "0.9rem",
                  padding: "0.62rem 0.85rem",
                  borderRadius: "10px",
                  background: "#fff7ed",
                  border: "1px solid #fed7aa",
                  fontSize: "0.8rem",
                  color: "#7c2d12",
                  display: "flex",
                  flexWrap: "wrap",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "0.5rem",
                }}
              >
                <span>
                  <strong>Data confermata senza acconto (?):</strong> registrando l&apos;acconto in Cassa il <strong>?</strong> scompare automaticamente.
                </span>
                {!isSegreteria && selectedEvent.quoteId && (
                  <Link
                    href={`/admin/eventi/${selectedEvent.quoteId}?tab=cassa`}
                    style={{
                      padding: "0.38rem 0.72rem",
                      borderRadius: "8px",
                      background: "#e58c2c",
                      color: "#ffffff",
                      fontSize: "0.76rem",
                      fontWeight: 800,
                      textDecoration: "none",
                      whiteSpace: "nowrap",
                    }}
                  >
                    💶 Registra Acconto →
                  </Link>
                )}
              </div>
            )}

            {/* BLOCCO OPZIONE RAPIDA 7GG ESISTENTE (proroga/rilascio/contratto — solo Admin) */}
            {!isSegreteria && selectedEvent.isQuickOption && (
              <div style={{ background: "#fffbeb", border: `1.5px solid ${COLOR_PENDING}`, borderRadius: "14px", padding: "0.85rem 1rem", marginBottom: "1rem" }}>
                <div style={{ fontWeight: 800, color: "#b45f0c", marginBottom: "0.4rem", fontSize: "0.88rem" }}>
                  {optionStatusLabel(selectedEvent)}
                  {selectedEvent.scadenza ? ` · Scade il ${formatDateOnly(selectedEvent.scadenza)}` : ""}
                </div>
                <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", alignItems: "center" }}>
                  <button
                    type="button"
                    onClick={() => router.push(buildContractFromOptionHref(selectedEvent))}
                    style={{ padding: "0.52rem 0.9rem", borderRadius: "10px", border: "none", background: "linear-gradient(135deg, #e58c2c 0%, #c2410c 100%)", color: "#ffffff", fontFamily: "inherit", fontSize: "0.82rem", fontWeight: 800, cursor: "pointer" }}
                  >
                    ⚡ Emetti Contratto da Opzione
                  </button>
                  <button
                    type="button"
                    disabled={optExtending}
                    onClick={() => handleExtendQuickOption(selectedEvent, { addDays: 7 })}
                    style={{ padding: "0.52rem 0.85rem", borderRadius: "10px", border: "1px solid #d8b4fe", background: "#f3e8ff", color: "#6b21a8", fontFamily: "inherit", fontSize: "0.82rem", fontWeight: 800, cursor: optExtending ? "wait" : "pointer" }}
                  >
                    ⏳ Proroga +7gg
                  </button>
                  <button
                    type="button"
                    disabled={optExtending}
                    onClick={() => handleExtendQuickOption(selectedEvent, { addDays: 15 })}
                    style={{ padding: "0.52rem 0.72rem", borderRadius: "10px", border: "1px solid #e9d5ff", background: "#ffffff", color: "#6b21a8", fontFamily: "inherit", fontSize: "0.8rem", fontWeight: 700, cursor: optExtending ? "wait" : "pointer" }}
                  >
                    +15gg
                  </button>
                  <button
                    type="button"
                    onClick={() => handleReleaseQuickOption(selectedEvent)}
                    style={{ padding: "0.52rem 0.82rem", borderRadius: "10px", border: "1px solid #fecaca", background: "#ffffff", color: "#b91c1c", fontFamily: "inherit", fontSize: "0.8rem", fontWeight: 700, cursor: "pointer" }}
                  >
                    🗑️ Rilascia Opzione
                  </button>
                </div>
                <div style={{ marginTop: "0.55rem", display: "flex", gap: "0.45rem", alignItems: "center", flexWrap: "wrap" }}>
                  <span style={{ fontSize: "0.74rem", color: "#78716c", fontWeight: 700 }}>Scadenza esatta:</span>
                  <input
                    type="date"
                    value={optCustomExpiry}
                    onChange={(e) => setOptCustomExpiry(e.target.value)}
                    style={{ padding: "0.3rem 0.5rem", borderRadius: "8px", border: "1px solid #d6d3d1", fontSize: "0.8rem", background: "#fff" }}
                  />
                  {optCustomExpiry && (
                    <button
                      type="button"
                      disabled={optExtending}
                      onClick={() => handleExtendQuickOption(selectedEvent, { newExpiryIso: optCustomExpiry })}
                      style={{ padding: "0.3rem 0.65rem", borderRadius: "8px", border: "1px solid #6b21a8", background: "#6b21a8", color: "#fff", fontSize: "0.78rem", fontWeight: 700, cursor: "pointer" }}
                    >
                      Applica
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* BLOCCO AMICI (solo Admin) */}
            {!isSegreteria && selectedEvent.isAmici && (
              <div style={{ background: "#eef2ff", border: "1.5px solid #6366f1", borderRadius: "12px", padding: "0.75rem 0.95rem", marginBottom: "0.95rem", display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: "0.5rem" }}>
                <div style={{ fontSize: "0.82rem", color: "#312e81", fontWeight: 700 }}>
                  <AmiciPill /> Evento Amici (preventivo-promemoria, no contratto formale)
                </div>
                <a
                  href="/admin/preventivi/nuovo"
                  style={{ padding: "0.45rem 0.85rem", borderRadius: "9px", background: "#4338ca", color: "#ffffff", fontSize: "0.78rem", fontWeight: 800, textDecoration: "none" }}
                >
                  🧾 Preventivo-Promemoria
                </a>
              </div>
            )}

            {/* BLOCCO OPZIONE PENDING ESISTENTE (copia link contratto — solo Admin) */}
            {!isSegreteria && selectedEvent.isPending && !selectedEvent.isQuickOption && !selectedEvent.isGCal && (
              <div style={{ background: "#f3e8ff", border: `1px solid ${OPTION_LIGHT_BORDER}`, borderRadius: "12px", padding: "0.78rem 0.95rem", marginBottom: "0.95rem" }}>
                <div style={{ fontWeight: 800, color: OPTION_LIGHT_TEXT, fontSize: "0.84rem", marginBottom: "0.45rem" }}>
                  ⏳ OPZIONE 7GG{selectedEvent.preventivo ? ` · Preventivo ${selectedEvent.preventivo}` : ""}
                  {selectedEvent.scadenza ? ` · Scade ${formatDateOnly(selectedEvent.scadenza)}` : ""}
                </div>
                <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
                  <button
                    type="button"
                    onClick={() => handleCopyLink(selectedEvent)}
                    style={{ padding: "0.45rem 0.82rem", borderRadius: "9px", border: "1px solid #d8b4fe", background: copiedId === selectedEvent.id ? "#f0fdf4" : "#ffffff", color: copiedId === selectedEvent.id ? "#15803d" : "#1e1b18", fontFamily: "inherit", fontSize: "0.8rem", fontWeight: 700, cursor: "pointer" }}
                  >
                    {copiedId === selectedEvent.id ? "Copiato! ✓" : "📋 Copia Link Contratto"}
                  </button>
                  <a
                    href={`https://wa.me/?text=${encodeURIComponent(selectedEvent.whatsappText || "")}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ padding: "0.45rem 0.82rem", borderRadius: "9px", border: "1px solid #d8b4fe", background: "#ffffff", color: "#1e1b18", fontSize: "0.8rem", fontWeight: 700, textDecoration: "none" }}
                  >
                    💬 Invia WhatsApp
                  </a>
                  <a
                    href={selectedEvent.contractUrl || selectedEvent.absoluteUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ padding: "0.45rem 0.82rem", borderRadius: "9px", border: "1px solid #d8b4fe", background: "#ffffff", color: "#1e1b18", fontSize: "0.8rem", fontWeight: 700, textDecoration: "none" }}
                  >
                    👁️ Apri Contratto
                  </a>
                </div>
              </div>
            )}

            {/* BLOCCO PDF CONTRATTO FIRMATO (solo Admin) */}
            {!isSegreteria && selectedEvent.isSigned && selectedEvent.signedPdfUrl && (
              <div style={{ background: "#f0fdf4", border: `1px solid ${COLOR_SIGNED_SEMI}`, borderRadius: "12px", padding: "0.65rem 0.9rem", marginBottom: "0.95rem", display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "0.5rem" }}>
                <span style={{ fontSize: "0.82rem", fontWeight: 800, color: "#15803d" }}>
                  ✅ Contratto firmato archiviato
                </span>
                <a
                  href={selectedEvent.signedPdfUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ padding: "0.38rem 0.78rem", borderRadius: "8px", border: "1px solid #bbf7d0", background: "#ffffff", color: "#15803d", fontSize: "0.78rem", fontWeight: 800, textDecoration: "none" }}
                >
                  📄 Apri PDF Firmato
                </a>
              </div>
            )}

            {/* ================================================================= */}
            {/* FORM SCHEDA UNICA EDITABILE IN-PLACE (ADMIN & SEGRETERIA)          */}
            {/* ================================================================= */}
            {(() => {
              const isAziendaScheda = schedaForm.tipoCliente === "azienda";
              const isWeddingScheda =
                !isAziendaScheda &&
                (schedaForm.sottoTipoEvento === "Matrimonio" ||
                  (schedaForm.tipoEvento === "wedding" && !schedaForm.sottoTipoEvento));
              return (
            <div style={{ display: "flex", flexDirection: "column", gap: "0.95rem" }}>
              {/* Sezione 1: Dati Cliente & Evento */}
              <div style={{ background: "#faf8f5", border: "1px solid #e7e0d4", borderRadius: "14px", padding: "0.95rem", display: "flex", flexDirection: "column", gap: "0.75rem" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.4rem" }}>
                  <span style={{ fontSize: "0.74rem", fontWeight: 800, color: "#78716c", textTransform: "uppercase", letterSpacing: "0.6px" }}>
                    1. {isAziendaScheda ? "Dati Azienda / Ente & Evento" : "Dati Cliente & Evento"}
                  </span>
                  <div style={{ display: "inline-flex", alignItems: "center", flexWrap: "wrap", gap: "0.35rem" }}>
                    {!isAziendaScheda && (
                      <button
                        type="button"
                        onClick={() =>
                          setSchedaForm({
                            ...schedaForm,
                            nome: schedaForm.cognome || "",
                            cognome: schedaForm.nome || "",
                          })
                        }
                        title="Scambia istantaneamente Nome e Cognome"
                        style={{
                          padding: "0.26rem 0.58rem",
                          borderRadius: "999px",
                          border: "1px solid #d6cebf",
                          background: "#ffffff",
                          color: "#57534e",
                          fontSize: "0.72rem",
                          fontWeight: 700,
                          cursor: "pointer",
                          fontFamily: "inherit",
                        }}
                      >
                        ⇄ Inverti Nome/Cognome
                      </button>
                    )}
                    <div style={{ display: "inline-flex", gap: "0.3rem" }}>
                      {(["privato", "azienda"] as const).map((tc) => (
                        <button
                          key={tc}
                          type="button"
                          aria-pressed={schedaForm.tipoCliente === tc}
                          onClick={() => {
                            if (tc === schedaForm.tipoCliente) return;
                            if (tc === "azienda") {
                              const nextCompany =
                                schedaForm.ragioneSociale ||
                                [schedaForm.nome, schedaForm.cognome].filter(Boolean).join(" ").trim();
                              setSchedaForm({
                                ...schedaForm,
                                tipoCliente: "azienda",
                                ragioneSociale: nextCompany,
                                referenteAziendale: schedaForm.referenteAziendale || schedaForm.partner || "",
                                nome: "",
                                cognome: "",
                                partner: "",
                                tipoEvento: "privato",
                                sottoTipoEvento:
                                  schedaForm.sottoTipoEvento === "Matrimonio" || !schedaForm.sottoTipoEvento
                                    ? "Evento Aziendale"
                                    : schedaForm.sottoTipoEvento,
                              });
                            } else {
                              const candidate =
                                schedaForm.referenteAziendale || schedaForm.ragioneSociale || "";
                              const reverted = classifyClientIdentityForScheda({
                                fullName: candidate,
                                savedTipoCliente: "privato",
                              });
                              setSchedaForm({
                                ...schedaForm,
                                tipoCliente: "privato",
                                ragioneSociale: "",
                                referenteAziendale: "",
                                nome: reverted.nome,
                                cognome: reverted.cognome,
                                partner: reverted.partner,
                              });
                            }
                          }}
                          style={{
                            padding: "0.26rem 0.62rem",
                            borderRadius: "999px",
                            border: schedaForm.tipoCliente === tc ? "1.5px solid #1e1b18" : "1px solid #d6d3d1",
                            background: schedaForm.tipoCliente === tc ? "#1e1b18" : "#ffffff",
                            color: schedaForm.tipoCliente === tc ? "#ffffff" : "#57534e",
                            fontSize: "0.72rem",
                            fontWeight: 800,
                            cursor: "pointer",
                            fontFamily: "inherit",
                          }}
                        >
                          {tc === "privato" ? "👤 Privato" : "🏢 Azienda"}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {isAziendaScheda ? (
                  <div className="tda-mobile-stack-1" style={{ display: "grid", gridTemplateColumns: "1.3fr 1fr", gap: "0.65rem" }}>
                    <div>
                      <label htmlFor="su-azienda" style={MODAL_LABEL}>
                        Nome Azienda / Ente <span aria-hidden="true">*</span>
                      </label>
                      <input
                        id="su-azienda"
                        name="ragioneSociale"
                        type="text"
                        autoComplete="organization"
                        value={schedaForm.ragioneSociale || ""}
                        onChange={(e) => setSchedaForm({ ...schedaForm, ragioneSociale: e.target.value })}
                        placeholder="Es. Agritalia, Cisalpina, Memodo Srl"
                        aria-describedby="su-azienda-help"
                        required
                        style={MODAL_INPUT}
                      />
                      <span id="su-azienda-help" style={{ display: "block", marginTop: "0.2rem", fontSize: "0.68rem", color: "#78716c" }}>
                        Denominazione aziendale o ente intestatario dell&apos;evento.
                      </span>
                    </div>
                    <div>
                      <label htmlFor="su-ref-azienda" style={MODAL_LABEL}>Referente Aziendale (opzionale)</label>
                      <input
                        id="su-ref-azienda"
                        name="referenteAziendale"
                        type="text"
                        autoComplete="name"
                        value={schedaForm.referenteAziendale || ""}
                        onChange={(e) => setSchedaForm({ ...schedaForm, referenteAziendale: e.target.value })}
                        placeholder="Es. Sabrina, Dott. Rossi"
                        style={MODAL_INPUT}
                      />
                    </div>
                  </div>
                ) : (
                  <div className="tda-mobile-stack-1" style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "0.65rem" }}>
                    <div>
                      <label htmlFor="su-nome" style={MODAL_LABEL}>Nome</label>
                      <input
                        id="su-nome"
                        name="nome"
                        type="text"
                        autoComplete="given-name"
                        value={schedaForm.nome || ""}
                        onChange={(e) => setSchedaForm({ ...schedaForm, nome: e.target.value })}
                        placeholder="Es. Erica (opzionale se solo cognome)"
                        style={MODAL_INPUT}
                      />
                    </div>
                    <div>
                      <label htmlFor="su-cognome" style={MODAL_LABEL}>Cognome</label>
                      <input
                        id="su-cognome"
                        name="cognome"
                        type="text"
                        autoComplete="family-name"
                        value={schedaForm.cognome || ""}
                        onChange={(e) => setSchedaForm({ ...schedaForm, cognome: e.target.value })}
                        placeholder="Es. Roberti, Moschini"
                        style={MODAL_INPUT}
                      />
                    </div>
                    <div>
                      <label htmlFor="su-partner" style={MODAL_LABEL}>Partner / 2° Nominativo</label>
                      <input
                        id="su-partner"
                        name="partner"
                        type="text"
                        value={schedaForm.partner || ""}
                        onChange={(e) => setSchedaForm({ ...schedaForm, partner: e.target.value })}
                        placeholder="Opzionale"
                        style={MODAL_INPUT}
                      />
                    </div>
                  </div>
                )}

                <div className="tda-mobile-stack-1" style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "0.65rem" }}>
                  <div>
                    <label htmlFor="su-tel" style={MODAL_LABEL}>Telefono</label>
                    <input
                      id="su-tel"
                      name="telefono"
                      type="tel"
                      inputMode="tel"
                      autoComplete="tel"
                      value={schedaForm.telefono || ""}
                      onChange={(e) => setSchedaForm({ ...schedaForm, telefono: e.target.value })}
                      placeholder="+39 333..."
                      style={MODAL_INPUT}
                    />
                  </div>
                  <div>
                    <label htmlFor="su-email" style={MODAL_LABEL}>Email</label>
                    <input
                      id="su-email"
                      name="email"
                      type="email"
                      autoComplete="email"
                      value={schedaForm.email || ""}
                      onChange={(e) => setSchedaForm({ ...schedaForm, email: e.target.value })}
                      placeholder="nome@email.it"
                      style={MODAL_INPUT}
                    />
                  </div>
                  <div>
                    <label htmlFor="su-tipo" style={MODAL_LABEL}>Tipo Evento</label>
                    <select
                      id="su-tipo"
                      name="sottoTipoEvento"
                      value={schedaForm.sottoTipoEvento || (isAziendaScheda ? "Evento Aziendale" : "Evento Privato")}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (val === "Evento Aziendale" && schedaForm.tipoCliente !== "azienda") {
                          const nextCompany =
                            schedaForm.ragioneSociale ||
                            [schedaForm.nome, schedaForm.cognome].filter(Boolean).join(" ").trim();
                          setSchedaForm({
                            ...schedaForm,
                            sottoTipoEvento: val,
                            tipoEvento: "privato",
                            tipoCliente: "azienda",
                            ragioneSociale: nextCompany,
                            referenteAziendale: schedaForm.referenteAziendale || schedaForm.partner || "",
                            nome: "",
                            cognome: "",
                            partner: "",
                          });
                        } else {
                          setSchedaForm({
                            ...schedaForm,
                            sottoTipoEvento: val,
                            tipoEvento: val === "Matrimonio" ? "wedding" : "privato",
                          });
                        }
                      }}
                      style={MODAL_INPUT}
                    >
                      {SCHEDA_EVENT_TYPES.map((t) => (
                        <option key={t} value={t}>{t}</option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="tda-mobile-stack-1" style={{ display: "grid", gridTemplateColumns: "1fr 1.2fr 1.2fr", gap: "0.65rem" }}>
                  <div>
                    <label htmlFor="su-data-ev" style={MODAL_LABEL}>Data Evento</label>
                    <input
                      id="su-data-ev"
                      type="date"
                      value={schedaForm.dataEvento || ""}
                      onChange={(e) => setSchedaForm({ ...schedaForm, dataEvento: e.target.value })}
                      style={MODAL_INPUT}
                    />
                  </div>
                  <div>
                    <label htmlFor="su-periodo" style={MODAL_LABEL}>Oppure Periodo Indicativo</label>
                    <input
                      id="su-periodo"
                      type="text"
                      value={schedaForm.periodoIndicativo || ""}
                      onChange={(e) => setSchedaForm({ ...schedaForm, periodoIndicativo: e.target.value })}
                      placeholder="Es. Venerdì di dicembre, Autunno 2027"
                      style={MODAL_INPUT}
                    />
                  </div>
                  <div>
                    <label htmlFor="su-sala" style={MODAL_LABEL}>Preferenza Sala &amp; Turno</label>
                    <select
                      id="su-sala"
                      value={schedaForm.preferenzaSalaTurno || "da_definire"}
                      onChange={(e) => setSchedaForm({ ...schedaForm, preferenzaSalaTurno: e.target.value })}
                      style={MODAL_INPUT}
                    >
                      {SCHEDA_SALA_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>{opt.label}</option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="tda-mobile-stack-1" style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "0.65rem", alignItems: "end" }}>
                  <div>
                    <label htmlFor="su-adulti" style={MODAL_LABEL}>Adulti Previsti</label>
                    <input
                      id="su-adulti"
                      type="number"
                      min={0}
                      max={2000}
                      value={schedaForm.adulti ?? ""}
                      onChange={(e) =>
                        setSchedaForm({
                          ...schedaForm,
                          adulti: e.target.value === "" ? undefined : Math.max(0, Number(e.target.value)),
                        })
                      }
                      placeholder="0"
                      style={MODAL_INPUT}
                    />
                  </div>
                  <div>
                    <label htmlFor="su-bambini" style={MODAL_LABEL}>Bambini Previsti</label>
                    <input
                      id="su-bambini"
                      type="number"
                      min={0}
                      max={500}
                      value={schedaForm.bambini ?? ""}
                      onChange={(e) =>
                        setSchedaForm({
                          ...schedaForm,
                          bambini: e.target.value === "" ? undefined : Math.max(0, Number(e.target.value)),
                        })
                      }
                      placeholder="0"
                      style={MODAL_INPUT}
                    />
                  </div>
                  <div style={{ padding: "0.65rem 0.75rem", borderRadius: "10px", background: "#ffffff", border: "1px dashed #d6cebf", fontSize: "0.84rem", fontWeight: 800, color: "#1e1b18", textAlign: "center" }}>
                    Totale Ospiti: {totalOspitiLive || "—"}
                  </div>
                </div>
              </div>

              {/* Sezione 2: Completa SOLO per Matrimoni/Wedding; snella per Azienda ed Eventi (Battesimo, Comunione, ecc.) */}
              <div style={{ background: "#faf8f5", border: "1px solid #e7e0d4", borderRadius: "14px", padding: "0.95rem", display: "flex", flexDirection: "column", gap: "0.7rem" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.35rem" }}>
                  <span style={{ fontSize: "0.74rem", fontWeight: 800, color: "#78716c", textTransform: "uppercase", letterSpacing: "0.6px" }}>
                    {isWeddingScheda
                      ? "2. Accoglienza, Stile, Rito & Questionario"
                      : isAziendaScheda
                        ? "2. Esigenze Evento Aziendale & Note"
                        : "2. Note & Dettagli Evento"}
                  </span>
                  {!isWeddingScheda && (
                    <span style={{ fontSize: "0.68rem", fontWeight: 700, color: "#78716c", background: "#f1ede6", borderRadius: "999px", padding: "0.18rem 0.55rem" }}>
                      {isAziendaScheda
                        ? "Questionario aziendale snello · campi wedding nascosti"
                        : "Campi wedding (stile e rito in villa) solo per Matrimoni"}
                    </span>
                  )}
                </div>

                {isWeddingScheda && (
                  <>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem" }}>
                      {SCHEDA_STILI.map((st) => {
                        const active = schedaForm.stile === st;
                        return (
                          <button
                            key={st}
                            type="button"
                            aria-pressed={active}
                            onClick={() => setSchedaForm({ ...schedaForm, stile: active ? "" : st })}
                            style={{
                              padding: "0.34rem 0.68rem",
                              borderRadius: "999px",
                              border: active ? "1.5px solid #e58c2c" : "1px solid #d6cebf",
                              background: active ? "#fff7ed" : "#ffffff",
                              color: active ? "#9a3412" : "#57534e",
                              fontSize: "0.75rem",
                              fontWeight: 700,
                              cursor: "pointer",
                              fontFamily: "inherit",
                            }}
                          >
                            {st}
                          </button>
                        );
                      })}
                    </div>

                    <div className="tda-mobile-stack-1" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.65rem" }}>
                      <div>
                        <label htmlFor="su-stile" style={MODAL_LABEL}>Stile / Atmosfera</label>
                        <input
                          id="su-stile"
                          name="stile"
                          type="text"
                          value={schedaForm.stile || ""}
                          onChange={(e) => setSchedaForm({ ...schedaForm, stile: e.target.value })}
                          placeholder="Es. Romantico, colori chiari..."
                          style={MODAL_INPUT}
                        />
                      </div>
                      <div>
                        <span style={MODAL_LABEL}>Rito in Villa</span>
                        <div style={{ display: "flex", gap: "0.35rem" }}>
                          {([
                            { v: "si", l: "💍 Sì" },
                            { v: "no", l: "No" },
                            { v: "da_definire", l: "Da def." },
                          ] as const).map((opt) => (
                            <button
                              key={opt.v}
                              type="button"
                              aria-pressed={schedaForm.ritoInVilla === opt.v}
                              onClick={() => setSchedaForm({ ...schedaForm, ritoInVilla: opt.v })}
                              style={{
                                flex: 1,
                                padding: "0.58rem 0.45rem",
                                borderRadius: "10px",
                                border: schedaForm.ritoInVilla === opt.v ? "1.5px solid #1e1b18" : "1px solid #e2d7c7",
                                background: schedaForm.ritoInVilla === opt.v ? "#1e1b18" : "#ffffff",
                                color: schedaForm.ritoInVilla === opt.v ? "#ffffff" : "#57534e",
                                fontSize: "0.8rem",
                                fontWeight: 800,
                                cursor: "pointer",
                                fontFamily: "inherit",
                              }}
                            >
                              {opt.l}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  </>
                )}

                <div>
                  <label htmlFor="su-note" style={MODAL_LABEL}>
                    {isAziendaScheda
                      ? "Note Logistica & Richieste (layout sala, audio/video, coffee break)"
                      : isWeddingScheda
                        ? "Note Libere & Desideri (mago, colori, preferenze alimentari)"
                        : "Note Libere & Richieste (animazione, colori, preferenze alimentari)"}
                  </label>
                  <textarea
                    id="su-note"
                    name="noteLibere"
                    value={schedaForm.noteLibere || ""}
                    onChange={(e) => setSchedaForm({ ...schedaForm, noteLibere: e.target.value })}
                    placeholder={
                      isAziendaScheda
                        ? "Es. disposizione sala, microfoni/proiettore, orari, coffee break o cena aziendale..."
                        : "Annotazioni emerse durante la telefonata o la visita..."
                    }
                    style={{ ...MODAL_INPUT, minHeight: "68px", resize: "vertical", fontWeight: 500 }}
                  />
                </div>

                <div>
                  <label htmlFor="su-quest" style={MODAL_LABEL}>
                    {isAziendaScheda
                      ? "Dettagli Operativi (in attesa del questionario dedicato)"
                      : isWeddingScheda
                        ? "Questionario Visita / Preferenze Sposi"
                        : "Preferenze Raccolte / Questionario Rapido"}
                  </label>
                  <textarea
                    id="su-quest"
                    name="questionarioNote"
                    value={schedaForm.questionarioNote || ""}
                    onChange={(e) => setSchedaForm({ ...schedaForm, questionarioNote: e.target.value })}
                    placeholder={
                      isAziendaScheda
                        ? "Riferimenti operativi, menu concordato o richieste specifiche dell'azienda..."
                        : "Richieste specifiche raccolte in sede o al telefono..."
                    }
                    style={{ ...MODAL_INPUT, minHeight: "56px", resize: "vertical", fontWeight: 500 }}
                  />
                </div>
              </div>

              {/* Sezione 3: Esito Post-Visita & Referente Interno */}
              <div style={{ background: "#faf8f5", border: "1px solid #e7e0d4", borderRadius: "14px", padding: "0.95rem", display: "flex", flexDirection: "column", gap: "0.7rem" }}>
                <span style={{ fontSize: "0.74rem", fontWeight: 800, color: "#78716c", textTransform: "uppercase", letterSpacing: "0.6px" }}>
                  3. Stato Post-Visita &amp; Referente Interno
                </span>
                <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem" }}>
                  {(["opzionato", "confermato", "rimandato_hot", "rimandato_cold", "da_valutare"] as const).map((es) => {
                    const meta = ESITO_META[es];
                    const active = schedaForm.esitoVisita === es;
                    return (
                      <button
                        key={es}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setSchedaForm({ ...schedaForm, esitoVisita: es })}
                        style={{
                          padding: "0.48rem 0.78rem",
                          borderRadius: "10px",
                          border: active ? `2px solid ${meta.border}` : "1px solid #d6cebf",
                          background: active ? meta.bg : "#ffffff",
                          color: active ? meta.fg : "#57534e",
                          fontSize: "0.8rem",
                          fontWeight: 800,
                          cursor: "pointer",
                          fontFamily: "inherit",
                        }}
                      >
                        {meta.shortIcon ? `${meta.shortIcon} ` : ""}{meta.label}
                      </button>
                    );
                  })}
                </div>

                <div className="tda-mobile-stack-1" style={{ display: "grid", gridTemplateColumns: "1fr 1.65fr", gap: "0.7rem", alignItems: "stretch" }}>
                  <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", background: "#ffffff", border: "1px solid #e2d7c7", borderRadius: "12px", padding: "0.72rem 0.8rem" }}>
                    <div>
                      <label htmlFor="su-ref" style={MODAL_LABEL}>Referente Interno</label>
                      <select
                        id="su-ref"
                        value={schedaForm.referenteInterno || defaultStaffName}
                        onChange={(e) => setSchedaForm({ ...schedaForm, referenteInterno: e.target.value })}
                        style={MODAL_INPUT}
                      >
                        {Array.from(new Set([...REFERENTI_INTERNI, defaultStaffName])).map((r) => (
                          <option key={r} value={r}>{r}</option>
                        ))}
                      </select>
                    </div>
                    <span style={{ fontSize: "0.68rem", color: "#78716c", marginTop: "0.45rem", lineHeight: 1.35 }}>
                      Sincronizzato in automatico nel CRM insieme a note e consenso.
                    </span>
                  </div>

                  {/* Consenso Privacy Cliente GDPR — Elegante, simmetrico e compatto (ZERO spunta staff) */}
                  <div style={{ background: "#ffffff", border: `1px solid ${selectedEvent.schedaUnica?.privacyConsent?.coreAccepted ? "#86efac" : "#e2d7c7"}`, borderRadius: "12px", padding: "0.72rem 0.8rem", display: "flex", flexDirection: "column", justifyContent: "space-between", gap: "0.52rem" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.4rem", flexWrap: "wrap" }}>
                      <span style={{ fontSize: "0.72rem", fontWeight: 800, color: "#44403c", textTransform: "uppercase", letterSpacing: "0.4px" }}>
                        Consenso Privacy Cliente (GDPR)
                      </span>
                      {selectedEvent.schedaUnica?.privacyConsent?.coreAccepted ? (
                        <span style={{ fontSize: "0.67rem", fontWeight: 800, padding: "0.14rem 0.5rem", borderRadius: "999px", background: "#dcfce7", color: "#166534", border: "1px solid #86efac" }}>
                          ✅ Firmato il{" "}
                          {new Date(selectedEvent.schedaUnica.privacyConsent.acceptedAt).toLocaleString("it-IT", {
                            day: "2-digit",
                            month: "2-digit",
                            hour: "2-digit",
                            minute: "2-digit",
                            timeZone: "Europe/Rome",
                          })}
                        </span>
                      ) : (
                        <span style={{ fontSize: "0.67rem", fontWeight: 800, padding: "0.14rem 0.5rem", borderRadius: "999px", background: "#fef3c7", color: "#92400e", border: "1px solid #fcd34d" }}>
                          ⏳ In attesa cliente
                        </span>
                      )}
                    </div>

                    {selectedEvent.schedaUnica?.privacyConsent?.coreAccepted && (
                      <div style={{ fontSize: "0.71rem", color: "#166534", fontWeight: 700, lineHeight: 1.3 }}>
                        Conservazione nel nostro ecosistema (&gt; 3 mesi):{" "}
                        {selectedEvent.schedaUnica.privacyConsent.ecosystemRetention ? "SÌ" : "NO"} ·{" "}
                        via {selectedEvent.schedaUnica.privacyConsent.channel}
                      </div>
                    )}

                    <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: "0.35rem" }}>
                      <button
                        type="button"
                        disabled={consentLoading}
                        onClick={handleToggleConsentQr}
                        style={{
                          padding: "0.44rem 0.25rem",
                          borderRadius: "8px",
                          border: qrDrawerOpen ? "1.5px solid #1e1b18" : "1px solid #d6cebf",
                          background: qrDrawerOpen ? "#1e1b18" : "#faf8f5",
                          color: qrDrawerOpen ? "#ffffff" : "#1e1b18",
                          fontSize: "0.71rem",
                          fontWeight: 800,
                          cursor: consentLoading ? "wait" : "pointer",
                          fontFamily: "inherit",
                          whiteSpace: "nowrap",
                        }}
                      >
                        📱 QR
                      </button>
                      <button
                        type="button"
                        disabled={consentLoading}
                        onClick={handleCopyConsentLink}
                        style={{
                          padding: "0.44rem 0.25rem",
                          borderRadius: "8px",
                          border: "1px solid #d6cebf",
                          background: consentCopied ? "#dcfce7" : "#faf8f5",
                          color: consentCopied ? "#166534" : "#1e1b18",
                          fontSize: "0.71rem",
                          fontWeight: 800,
                          cursor: consentLoading ? "wait" : "pointer",
                          fontFamily: "inherit",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {consentCopied ? "✓ Copiato" : "📋 Copia"}
                      </button>
                      <button
                        type="button"
                        disabled={consentLoading}
                        onClick={handleShareConsentWhatsApp}
                        style={{
                          padding: "0.44rem 0.25rem",
                          borderRadius: "8px",
                          border: "1px solid #86efac",
                          background: "#f0fdf4",
                          color: "#166534",
                          fontSize: "0.71rem",
                          fontWeight: 800,
                          cursor: consentLoading ? "wait" : "pointer",
                          fontFamily: "inherit",
                          whiteSpace: "nowrap",
                        }}
                      >
                        💬 WhatsApp
                      </button>
                      <button
                        type="button"
                        disabled={consentLoading || consentEmailSending}
                        onClick={handleSendConsentEmail}
                        style={{
                          padding: "0.44rem 0.25rem",
                          borderRadius: "8px",
                          border: "1px solid #bfdbfe",
                          background: "#eff6ff",
                          color: "#1e40af",
                          fontSize: "0.71rem",
                          fontWeight: 800,
                          cursor: consentLoading || consentEmailSending ? "wait" : "pointer",
                          fontFamily: "inherit",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {consentEmailSending ? "Invio..." : "✉️ Email"}
                      </button>
                    </div>

                    {consentFeedback && (
                      <div role="status" style={{ fontSize: "0.7rem", fontWeight: 700, color: consentFeedback.tone === "ok" ? "#166534" : "#b91c1c" }}>
                        {consentFeedback.tone === "ok" ? "✅ " : "⚠️ "}
                        {consentFeedback.text}
                      </div>
                    )}
                  </div>
                </div>

                {qrDrawerOpen && consentShareData && (
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "0.9rem",
                      flexWrap: "wrap",
                      background: "#ffffff",
                      border: "1.5px solid #c9a24b",
                      borderRadius: "12px",
                      padding: "0.75rem 0.9rem",
                    }}
                  >
                    <img
                      src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(consentShareData.qrSvg)}`}
                      alt={`QR Code consenso privacy univoco ${consentShareData.clientCode}`}
                      width={132}
                      height={132}
                      style={{ borderRadius: "10px", border: "1px solid #e8e2d9", flexShrink: 0, background: "#ffffff" }}
                    />
                    <div style={{ flex: 1, minWidth: "180px", display: "flex", flexDirection: "column", gap: "0.3rem" }}>
                      <span style={{ fontSize: "0.7rem", fontWeight: 800, color: "#92400e", textTransform: "uppercase", letterSpacing: "0.6px" }}>
                        QR Univoco · {consentShareData.clientCode}
                      </span>
                      <p style={{ margin: 0, fontSize: "0.8rem", color: "#44403c", lineHeight: 1.4 }}>
                        Fai inquadrare al cliente con il telefono: vedrà i dati già precompilati e confermerà la privacy in un tocco (salvataggio automatico).
                      </p>
                      <div style={{ display: "flex", gap: "0.45rem", flexWrap: "wrap", marginTop: "0.15rem" }}>
                        <a
                          href={consentShareData.mailtoUrl}
                          style={{ fontSize: "0.72rem", fontWeight: 700, color: "#1e40af", textDecoration: "underline" }}
                        >
                          Apri nel client email del PC
                        </a>
                        <a
                          href={consentShareData.consentUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          style={{ fontSize: "0.72rem", fontWeight: 700, color: "#57534e", textDecoration: "underline" }}
                        >
                          Anteprima pagina cliente ↗
                        </a>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Riferimento originale Google Calendar (compatto e chiaro) */}
              {selectedEvent.gcalRawSummary && (
                <div style={{ fontSize: "0.75rem", color: "#64748b", background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: "9px", padding: "0.5rem 0.75rem", lineHeight: 1.4 }}>
                  <strong>Titolo originale GCal:</strong> {selectedEvent.gcalRawSummary}
                  {selectedEvent.isGCal && (
                    <span> · Le modifiche vengono salvate automaticamente nel gestionale senza alterare Google Calendar.</span>
                  )}
                </div>
              )}

              {/* Feedback inline salvataggio */}
              {schedaFeedback && (
                <div
                  role="status"
                  style={{
                    padding: "0.62rem 0.85rem",
                    borderRadius: "10px",
                    fontSize: "0.84rem",
                    fontWeight: 800,
                    background: schedaFeedback.tone === "ok" ? "#f0fdf4" : "#fef2f2",
                    color: schedaFeedback.tone === "ok" ? "#166534" : "#991b1b",
                    border: `1px solid ${schedaFeedback.tone === "ok" ? "#bbf7d0" : "#fecaca"}`,
                  }}
                >
                  {schedaFeedback.tone === "ok" ? "✅ " : "⚠️ "}
                  {schedaFeedback.text}
                </div>
              )}

              {/* Conferma Esplicita Annullamento Evento (solo entità locali scrivibili — Admin) */}
              {!isSegreteria && !isReadOnlyGCalEvent && cancelConfirmOpen && (
                <div style={{ background: "#fef2f2", border: "1.5px solid #fca5a5", borderRadius: "12px", padding: "0.85rem", display: "flex", flexDirection: "column", gap: "0.55rem" }}>
                  <div style={{ fontWeight: 800, color: "#991b1b", fontSize: "0.88rem" }}>
                    ⚠️ Confermi l&apos;annullamento di &ldquo;{selectedEvent.clientName}&rdquo;?
                  </div>
                  <input
                    type="text"
                    value={cancelReason}
                    onChange={(e) => setCancelReason(e.target.value)}
                    placeholder="Motivo annullamento (opzionale)..."
                    style={{ width: "100%", padding: "0.5rem 0.7rem", borderRadius: "8px", border: "1px solid #fca5a5", background: "#ffffff", fontSize: "0.84rem", boxSizing: "border-box" }}
                  />
                  {cancelError && (
                    <div style={{ fontSize: "0.8rem", fontWeight: 700, color: "#b91c1c" }}>{cancelError}</div>
                  )}
                  <div style={{ display: "flex", gap: "0.5rem", justifyContent: "flex-end" }}>
                    <button type="button" onClick={() => { setCancelConfirmOpen(false); setCancelError(""); }} disabled={cancelPending} style={{ padding: "0.45rem 0.8rem", borderRadius: "8px", border: "1px solid #d1d5db", background: "#ffffff", color: "#374151", fontWeight: 700, fontSize: "0.8rem", cursor: "pointer" }}>
                      Torna indietro
                    </button>
                    <button type="button" onClick={handleConfirmCancelEvent} disabled={cancelPending} style={{ padding: "0.45rem 0.9rem", borderRadius: "8px", border: "none", background: "#dc2626", color: "#ffffff", fontWeight: 800, fontSize: "0.8rem", cursor: cancelPending ? "wait" : "pointer" }}>
                      {cancelPending ? "Annullamento..." : "🚫 Sì, Annulla"}
                    </button>
                  </div>
                </div>
              )}

              {/* BARRA AZIONI OPERATIVE DIRETTE ("DAL CALENDARIO SI FA TUTTO") */}
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.65rem", flexWrap: "wrap", paddingTop: "0.4rem", borderTop: "1px solid #f0ece4" }}>
                <div style={{ display: "flex", gap: "0.45rem", flexWrap: "wrap" }}>
                  {!isSegreteria ? (
                    <>
                      <Link
                        href={buildPreventivoHrefFromScheda(selectedEvent, schedaForm)}
                        prefetch={true}
                        style={{ padding: "0.58rem 0.88rem", borderRadius: "10px", background: "#ffffff", border: "1.5px solid #1e1b18", color: "#1e1b18", fontWeight: 800, fontSize: "0.8rem", textDecoration: "none" }}
                      >
                        🧾 Preventivo PDF
                      </Link>
                      <button
                        type="button"
                        onClick={() => {
                          const optSpec = salaSelectToOptionFields(schedaForm.preferenzaSalaTurno);
                          const targetDate = schedaForm.dataEvento || selectedEvent.optionTargetDate || (selectedEvent.tipo !== "visita" ? selectedEvent.data : "");
                          const preNome = getSchedaDisplayName(schedaForm, selectedEvent.clientName);
                          handleCloseSchedaModal();
                          setOptClientMode("new");
                          setOptSelectedClient(null);
                          setOptNome(preNome);
                          setOptTelefono(schedaForm.telefono || selectedEvent.telefono || "");
                          setOptEmail(schedaForm.email || selectedEvent.email || "");
                          setOptData(targetDate);
                          setOptFormula(optSpec.formula);
                          setOptTurno(optSpec.turno);
                          setOptScadenzaGiorni(7);
                          setOptNote(schedaForm.noteLibere || "");
                          setOptError("");
                          setOptionModalOpen(true);
                        }}
                        style={{ padding: "0.58rem 0.88rem", borderRadius: "10px", background: OPTION_LIGHT_BG, border: `1.5px solid ${OPTION_LIGHT_BORDER}`, color: OPTION_LIGHT_TEXT, fontWeight: 800, fontSize: "0.8rem", cursor: "pointer", fontFamily: "inherit" }}
                      >
                        ⏳ Fissa Opzione 7gg
                      </button>
                      {selectedEvent.contractUrl || selectedEvent.absoluteUrl ? (
                        <button
                          type="button"
                          onClick={() => handleCopyLink(selectedEvent)}
                          style={{ padding: "0.58rem 0.88rem", borderRadius: "10px", background: "#f0fdf4", border: "1px solid #86efac", color: "#166534", fontWeight: 800, fontSize: "0.8rem", cursor: "pointer", fontFamily: "inherit" }}
                        >
                          {copiedId === selectedEvent.id ? "Link Copiato! ✓" : "📋 Copia Link Contratto"}
                        </button>
                      ) : (
                        <Link
                          href={buildContractHrefFromScheda(selectedEvent, schedaForm)}
                          prefetch={true}
                          style={{ padding: "0.58rem 0.88rem", borderRadius: "10px", background: "#1e1b18", color: "#f6c177", fontWeight: 800, fontSize: "0.8rem", textDecoration: "none" }}
                        >
                          ✉️ Link Contratto
                        </Link>
                      )}
                      {selectedEvent.tipo !== "visita" && (selectedEvent.quoteId || selectedEvent.id) && (
                        <Link
                          href={`/admin/eventi/${encodeURIComponent(selectedEvent.quoteId || selectedEvent.id.replace(/^(pending|quick)-/, ""))}`}
                          prefetch={true}
                          style={{ padding: "0.58rem 0.82rem", borderRadius: "10px", background: "#f5f0e8", border: "1px solid #e2d7c7", color: "#44403c", fontWeight: 700, fontSize: "0.78rem", textDecoration: "none" }}
                        >
                          📋 Evento ({formatEventCode(selectedEvent.quoteId || selectedEvent.id, selectedEvent.contractCode)})
                        </Link>
                      )}
                      {!isReadOnlyGCalEvent && !cancelConfirmOpen && selectedEvent.tipo !== "visita" && (
                        <button
                          type="button"
                          onClick={() => setCancelConfirmOpen(true)}
                          style={{ padding: "0.58rem 0.8rem", background: "#fef2f2", border: "1px solid #fecaca", borderRadius: "10px", fontWeight: 800, fontSize: "0.78rem", color: "#b91c1c", cursor: "pointer", fontFamily: "inherit" }}
                        >
                          🚫 Annulla
                        </button>
                      )}
                    </>
                  ) : (
                    onFocusAppointmentDate && selectedEvent.data && (
                      <button
                        type="button"
                        onClick={() => {
                          const iso = selectedEvent.data;
                          handleCloseSchedaModal();
                          onFocusAppointmentDate(iso);
                        }}
                        style={{ padding: "0.58rem 0.92rem", background: "#1e3a2f", border: "none", borderRadius: "10px", fontWeight: 800, fontSize: "0.8rem", color: "#ffffff", cursor: "pointer", fontFamily: "inherit" }}
                      >
                        🎯 Visite del Giorno
                      </button>
                    )
                  )}
                </div>

                <div style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
                  {autoSaveStatus === "error" && (
                    <button
                      type="button"
                      disabled={schedaSaving}
                      onClick={handleSaveSchedaUnica}
                      style={{
                        padding: "0.58rem 0.95rem",
                        background: "#dc2626",
                        border: "none",
                        borderRadius: "10px",
                        fontWeight: 800,
                        fontSize: "0.8rem",
                        color: "#ffffff",
                        cursor: schedaSaving ? "wait" : "pointer",
                        fontFamily: "inherit",
                      }}
                    >
                      {schedaSaving ? "Salvataggio..." : "↻ Riprova Salvataggio"}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleCloseSchedaModal}
                    style={{ padding: "0.62rem 1.15rem", background: "#1e1b18", border: "none", borderRadius: "10px", fontWeight: 800, fontSize: "0.84rem", color: "#f6c177", cursor: "pointer", fontFamily: "inherit" }}
                  >
                    Chiudi
                  </button>
                </div>
              </div>
            </div>
              );
            })()}

          </div>
        </div>
        );
      })()}

      {/* SCELTA SLOT LIBERO: contratto completo oppure opzione rapida (solo Admin) */}
      {!isSegreteria && slotChoice && (
        <div style={MODAL_OVERLAY} onClick={() => setSlotChoice(null)}>
          <div
            role="dialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
            style={{ background: "#faf8f5", width: "100%", maxWidth: "450px", borderRadius: "20px", border: "1px solid #e8e2d9", borderTop: `4px solid ${COLOR_PENDING}`, padding: "1.6rem", boxShadow: "0 24px 60px rgba(0,0,0,0.25)" }}
          >
            <span style={{ fontSize: "0.7rem", textTransform: "uppercase", letterSpacing: "2px", color: "#e58c2c", fontWeight: 800 }}>
              Blocca data
            </span>
            <h3 style={{ margin: "0.2rem 0 1.1rem 0", fontFamily: "Georgia, serif", fontSize: "1.3rem", color: "#1e1b18" }}>
              {formatDateOnly(slotChoice.iso)}
              {slotChoice.turno ? ` · ${slotChoice.turno === "cena" ? "🌙 Cena" : "☀️ Pranzo"}` : ""}
              {slotChoice.exclusive ? " · 👑 Esclusiva" : ""}
            </h3>

            {/* SELEZIONE / AGGANCIO CLIENTE ESISTENTE */}
            <div style={{ marginBottom: "1.2rem", padding: "0.85rem", background: "#fcfbf9", borderRadius: "14px", border: "1px solid #eee9e0" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.45rem" }}>
                <span style={{ fontSize: "0.72rem", textTransform: "uppercase", letterSpacing: "0.8px", color: "#78716c", fontWeight: 800 }}>
                  👤 Aggancia Cliente Registrato (Opzionale)
                </span>
                {slotSelectedClient && (
                  <button
                    type="button"
                    onClick={() => {
                      setSlotSelectedClient(null);
                      setSlotClientSearch("");
                    }}
                    style={{ fontSize: "0.72rem", color: "#dc2626", background: "none", border: "none", cursor: "pointer", fontWeight: 700 }}
                  >
                    ✕ Sgancia
                  </button>
                )}
              </div>

              {slotSelectedClient ? (
                <div style={{ background: "#ecfdf5", border: "1.5px solid #a7f3d0", borderRadius: "10px", padding: "0.6rem 0.8rem", display: "flex", alignItems: "center", gap: "0.6rem" }}>
                  <span style={{ fontSize: "1.2rem" }}>✅</span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 800, fontSize: "0.88rem", color: "#065f46", textOverflow: "ellipsis", overflow: "hidden", whiteSpace: "nowrap" }}>
                      {slotSelectedClient.nome} {slotSelectedClient.cognome}
                      {slotSelectedClient.partner ? ` & ${slotSelectedClient.partner}` : ""}
                    </div>
                    <div style={{ fontSize: "0.74rem", color: "#047857" }}>
                      📞 {slotSelectedClient.telefono || "Nessun tel"} · 🏷️ {slotSelectedClient.provenienza || "Rubrica"}
                    </div>
                  </div>
                </div>
              ) : (
                <div>
                  <input
                    type="text"
                    placeholder="🔍 Cerca cliente, appuntamento o Open Day..."
                    value={slotClientSearch}
                    onChange={(e) => setSlotClientSearch(e.target.value)}
                    style={{
                      width: "100%",
                      padding: "0.55rem 0.75rem",
                      borderRadius: "8px",
                      border: "1px solid #d4c8b8",
                      fontSize: "0.85rem",
                      background: "#fff",
                    }}
                  />
                  {slotClientSearch.trim() && (
                    <div style={{ marginTop: "0.4rem", maxHeight: "140px", overflowY: "auto", border: "1px solid #e8e2d9", borderRadius: "8px", background: "#fff" }}>
                      {filteredSlotClients.length === 0 ? (
                        <div style={{ padding: "0.6rem", fontSize: "0.78rem", color: "#a8a29e", textAlign: "center" }}>
                          Nessun cliente registrato trovato con &quot;{slotClientSearch}&quot;.
                        </div>
                      ) : (
                        filteredSlotClients.slice(0, 5).map((cl) => (
                          <div
                            key={cl.id}
                            onClick={() => {
                              setSlotSelectedClient(cl);
                              setSlotClientSearch("");
                            }}
                            style={{
                              padding: "0.45rem 0.65rem",
                              borderBottom: "1px solid #f5f0e8",
                              cursor: "pointer",
                              display: "flex",
                              justifyContent: "space-between",
                              alignItems: "center",
                              fontSize: "0.82rem",
                            }}
                            onMouseEnter={(e) => (e.currentTarget.style.background = "#fff7ed")}
                            onMouseLeave={(e) => (e.currentTarget.style.background = "#fff")}
                          >
                            <div>
                              <strong style={{ color: "#1e1b18" }}>{cl.nome} {cl.cognome}</strong>
                              {cl.partner ? <span style={{ color: "#c2410c" }}> &amp; {cl.partner}</span> : null}
                              <div style={{ fontSize: "0.72rem", color: "#78716c" }}>📞 {cl.telefono}</div>
                            </div>
                            <span style={{ fontSize: "0.68rem", fontWeight: 700, padding: "0.1rem 0.4rem", borderRadius: "6px", background: cl.isDemo ? "#fef3c7" : "#f0fdf4", color: cl.isDemo ? "#b45309" : "#15803d" }}>
                              {cl.isDemo ? "🎭 Demo" : cl.provenienza || "Cliente"}
                            </span>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: "0.7rem" }}>
              {!gcalWriteEnabled ? (
                <>
                  <div style={{ background: "#eff6ff", border: "1px solid #93c5fd", borderRadius: "12px", padding: "0.75rem 0.9rem", fontSize: "0.8rem", color: "#1e3a8a", lineHeight: 1.45 }}>
                    🔒 <strong>Fonte Unica Google Calendar:</strong> per bloccare questa data o fissare un&apos;opzione (<code>?</code>) inseriscila sul giorno specifico di Google Calendar. Al rientro il gestionale si aggiorna da solo.
                  </div>
                  <a
                    href={buildGoogleCalendarDayUrl({
                      date: slotChoice.iso,
                      accountEmail: gcalAccountEmail,
                    })}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => {
                      e.preventDefault();
                      const url = buildGoogleCalendarDayUrl({
                        date: slotChoice.iso,
                        accountEmail: gcalAccountEmail,
                      });
                      const dateTxt = formatDateOnly(slotChoice.iso);
                      setSlotChoice(null);
                      handleOpenGoogleCalendar(
                        url,
                        `📅 Aperto il ${dateTxt} su Google Calendar: blocca la data o fissa l'opzione (?) lì.`
                      );
                    }}
                    style={{ padding: "0.95rem 1rem", borderRadius: "14px", border: "none", background: "linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%)", color: "#ffffff", fontFamily: "inherit", fontSize: "0.95rem", fontWeight: 800, cursor: "pointer", textAlign: "left", textDecoration: "none", display: "block" }}
                  >
                    📅 Blocca Data / Fissa Opzione su Google Calendar
                    <div style={{ fontSize: "0.76rem", fontWeight: 500, color: "#dbeafe", marginTop: "2px" }}>
                      Apre direttamente il giorno {formatDateOnly(slotChoice.iso)} su Google Calendar
                    </div>
                  </a>
                  <button
                    type="button"
                    onClick={() => handleChooseContract(slotChoice, slotSelectedClient)}
                    style={{ padding: "0.85rem 1rem", borderRadius: "14px", border: "1px solid #d6d3d1", background: "#ffffff", color: "#1e1b18", fontFamily: "inherit", fontSize: "0.88rem", fontWeight: 800, cursor: "pointer", textAlign: "left" }}
                  >
                    📄 Compila Preventivo / Contratto PDF nel CRM
                    <div style={{ fontSize: "0.74rem", fontWeight: 500, color: "#78716c", marginTop: "2px" }}>
                      {slotSelectedClient
                        ? `Precompila i Contratti per ${slotSelectedClient.nome} (data ${formatDateOnly(slotChoice.iso)})`
                        : "Apre i Contratti con data e turno già preimpostati"}
                    </div>
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => handleChooseContract(slotChoice, slotSelectedClient)}
                    style={{ padding: "0.95rem 1rem", borderRadius: "14px", border: "none", background: "linear-gradient(135deg, #1e1b18 0%, #2e2924 100%)", color: "#ffffff", fontFamily: "inherit", fontSize: "0.95rem", fontWeight: 800, cursor: "pointer", textAlign: "left" }}
                  >
                    ⚡ Emetti Contratto Completo
                    <div style={{ fontSize: "0.76rem", fontWeight: 500, color: "#d6cfc4", marginTop: "2px" }}>
                      {slotSelectedClient
                        ? `Apre i Contratti con data, turno e dati di ${slotSelectedClient.nome} già inseriti`
                        : "Apre i Contratti con data e turno già impostati"}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => openOptionModal({ iso: slotChoice.iso, turno: slotChoice.turno, formula: slotChoice.formula, client: slotSelectedClient })}
                    style={{ padding: "0.95rem 1rem", borderRadius: "14px", border: `1.5px solid ${COLOR_PENDING}`, background: "#fff7ed", color: "#b45f0c", fontFamily: "inherit", fontSize: "0.95rem", fontWeight: 800, cursor: "pointer", textAlign: "left" }}
                  >
                    ⏳ Fissa Opzione Rapida 7gg (Senza Prezzo)
                    <div style={{ fontSize: "0.76rem", fontWeight: 500, color: "#92400e", marginTop: "2px" }}>
                      {slotSelectedClient
                        ? `Blocca lo slot a nome di ${slotSelectedClient.nome}`
                        : "Solo nome, telefono e spazio: 5 secondi"}
                    </div>
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => setSlotChoice(null)}
                style={{ padding: "0.6rem", borderRadius: "12px", border: "none", background: "transparent", color: "#78716c", fontFamily: "inherit", fontWeight: 700, cursor: "pointer" }}
              >
                Chiudi
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODALE OPZIONE RAPIDA 7GG (solo Admin) */}
      {!isSegreteria && optionModalOpen && (
        <div style={MODAL_OVERLAY} onClick={() => !optSaving && setOptionModalOpen(false)}>
          <form
            role="dialog"
            aria-modal="true"
            aria-busy={optSaving}
            noValidate
            onSubmit={handleSaveQuickOption}
            onClick={(e) => e.stopPropagation()}
            style={{ background: "#faf8f5", width: "100%", maxWidth: "500px", maxHeight: "94vh", overflowY: "auto", borderRadius: "20px", border: "1px solid #e8e2d9", borderTop: `4px solid ${COLOR_PENDING}`, padding: "1.5rem", boxShadow: "0 24px 60px rgba(0,0,0,0.25)" }}
          >
            <span style={{ fontSize: "0.7rem", textTransform: "uppercase", letterSpacing: "2px", color: "#e58c2c", fontWeight: 800 }}>
              Opzione veloce · scade tra 7 giorni
            </span>
            <h3 style={{ margin: "0.2rem 0 1rem 0", fontFamily: "Georgia, serif", fontSize: "1.35rem", color: "#1e1b18" }}>
              ⚡ Fissa Opzione Rapida
            </h3>

            {/* SELETTORE MODALITÀ: CLIENTE ESISTENTE VS NUOVO */}
            <div style={{ marginBottom: "1rem" }}>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.5rem", marginBottom: "0.6rem" }}>
                <button
                  type="button"
                  onClick={() => setOptClientMode("existing")}
                  style={{
                    padding: "0.55rem 0.75rem",
                    borderRadius: "10px",
                    border: optClientMode === "existing" ? "2px solid #e58c2c" : "1px solid #d4c8b8",
                    background: optClientMode === "existing" ? "#fff7ed" : "#fff",
                    color: optClientMode === "existing" ? "#c2410c" : "#6a6764",
                    fontWeight: 800,
                    fontSize: "0.82rem",
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: "0.3rem",
                  }}
                >
                  <span>👤</span> Aggancia Registrato
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOptClientMode("new");
                    setOptSelectedClient(null);
                  }}
                  style={{
                    padding: "0.55rem 0.75rem",
                    borderRadius: "10px",
                    border: optClientMode === "new" ? "2px solid #e58c2c" : "1px solid #d4c8b8",
                    background: optClientMode === "new" ? "#fff7ed" : "#fff",
                    color: optClientMode === "new" ? "#c2410c" : "#6a6764",
                    fontWeight: 800,
                    fontSize: "0.82rem",
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: "0.3rem",
                  }}
                >
                  <span>➕</span> Nuovo Cliente
                </button>
              </div>

              {optClientMode === "existing" && (
                <div style={{ background: "#ffffff", border: "1px solid #e8e2d9", borderRadius: "12px", padding: "0.75rem" }}>
                  {optSelectedClient ? (
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", minWidth: 0 }}>
                        <span style={{ fontSize: "1.2rem" }}>✅</span>
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontWeight: 800, fontSize: "0.88rem", color: "#065f46", textOverflow: "ellipsis", overflow: "hidden", whiteSpace: "nowrap" }}>
                            {optSelectedClient.nome} {optSelectedClient.cognome}
                            {optSelectedClient.partner ? ` & ${optSelectedClient.partner}` : ""}
                          </div>
                          <div style={{ fontSize: "0.74rem", color: "#047857" }}>
                            📞 {optSelectedClient.telefono} {optSelectedClient.email ? `· ✉️ ${optSelectedClient.email}` : ""}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setOptSelectedClient(null);
                          setOptClientSearch("");
                        }}
                        style={{
                          fontSize: "0.72rem",
                          fontWeight: 700,
                          color: "#be123c",
                          background: "#fff1f2",
                          border: "1px solid #fecdd3",
                          borderRadius: "8px",
                          padding: "0.25rem 0.55rem",
                          cursor: "pointer",
                          whiteSpace: "nowrap",
                        }}
                      >
                        Cambia
                      </button>
                    </div>
                  ) : (
                    <div>
                      <label style={{ display: "block", fontSize: "0.72rem", textTransform: "uppercase", letterSpacing: "0.6px", fontWeight: 700, color: "#8a847c", marginBottom: "0.3rem" }}>
                        🔍 Cerca per nome, cognome, partner o telefono:
                      </label>
                      <input
                        type="text"
                        placeholder="Es. Esposito, Sofia, Mario, 333..."
                        value={optClientSearch}
                        onChange={(e) => setOptClientSearch(e.target.value)}
                        style={{
                          width: "100%",
                          padding: "0.55rem 0.75rem",
                          borderRadius: "8px",
                          border: "1px solid #d4c8b8",
                          fontSize: "0.85rem",
                          background: "#fff",
                        }}
                        autoFocus
                      />
                      <div style={{ marginTop: "0.4rem", maxHeight: "150px", overflowY: "auto", border: "1px solid #f0eee9", borderRadius: "8px" }}>
                        {filteredOptClients.length === 0 ? (
                          <div style={{ padding: "0.6rem", fontSize: "0.78rem", color: "#a8a29e", textAlign: "center" }}>
                            Nessun cliente registrato trovato.
                          </div>
                        ) : (
                          filteredOptClients.map((cl) => (
                            <div
                              key={cl.id}
                              onClick={() => {
                                setOptSelectedClient(cl);
                                setOptNome(`${cl.nome} ${cl.cognome}${cl.partner ? ` & ${cl.partner}` : ""}`.trim());
                                setOptTelefono(cl.telefono || "");
                                setOptEmail(cl.email || "");
                                setOptClientSearch("");
                              }}
                              style={{
                                padding: "0.45rem 0.65rem",
                                borderBottom: "1px solid #f5f0e8",
                                cursor: "pointer",
                                display: "flex",
                                justifyContent: "space-between",
                                alignItems: "center",
                                fontSize: "0.82rem",
                              }}
                              onMouseEnter={(e) => (e.currentTarget.style.background = "#fff7ed")}
                              onMouseLeave={(e) => (e.currentTarget.style.background = "#fff")}
                            >
                              <div>
                                <strong style={{ color: "#1e1b18" }}>{cl.nome} {cl.cognome}</strong>
                                {cl.partner ? <span style={{ color: "#c2410c" }}> &amp; {cl.partner}</span> : null}
                                <div style={{ fontSize: "0.72rem", color: "#78716c" }}>📞 {cl.telefono}</div>
                              </div>
                              <span style={{ fontSize: "0.68rem", fontWeight: 700, padding: "0.1rem 0.4rem", borderRadius: "999px", background: cl.isDemo ? "#fef3c7" : "#ecfdf5", color: cl.isDemo ? "#92400e" : "#065f46" }}>
                                {cl.isDemo ? "🎭 Demo" : cl.provenienza || "Cliente"}
                              </span>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div style={{ display: "grid", gap: "0.8rem" }}>
              <div>
                <label htmlFor="opt-nome" style={MODAL_LABEL}>Nome Cliente / Sposi *</label>
                <input id="opt-nome" type="text" value={optNome} onChange={(e) => setOptNome(e.target.value)} placeholder="Es. De Luca & Russo" style={MODAL_INPUT} />
              </div>

              <div className="tda-mobile-stack-1" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.8rem" }}>
                <div>
                  <label htmlFor="opt-tel" style={MODAL_LABEL}>Telefono *</label>
                  <input id="opt-tel" type="tel" inputMode="tel" autoComplete="tel" value={optTelefono} onChange={(e) => setOptTelefono(e.target.value)} placeholder="+39 333 1234567" style={MODAL_INPUT} />
                </div>
                <div>
                  <label htmlFor="opt-email" style={MODAL_LABEL}>Email (opzionale)</label>
                  <input id="opt-email" type="email" autoComplete="email" value={optEmail} onChange={(e) => setOptEmail(e.target.value)} style={MODAL_INPUT} />
                </div>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr", gap: "0.8rem" }}>
                <div>
                  <label htmlFor="opt-data" style={MODAL_LABEL}>Data Evento *</label>
                  <input id="opt-data" type="date" value={optData} onChange={(e) => setOptData(e.target.value)} style={MODAL_INPUT} />
                </div>
                <div>
                  <span style={MODAL_LABEL}>Tipo evento / Fascia *</span>
                  <div style={{ display: "flex", gap: "0.4rem", flexWrap: "wrap" }}>
                    <ChoiceChip active={optTurno === "intera_giornata"} onClick={() => setOptTurno("intera_giornata")}>🌅 Intera giornata</ChoiceChip>
                    <ChoiceChip active={optTurno === "pranzo"} onClick={() => setOptTurno("pranzo")}>☀️ Pranzo</ChoiceChip>
                    <ChoiceChip active={optTurno === "cena"} onClick={() => setOptTurno("cena")}>🌙 Cena</ChoiceChip>
                  </div>
                </div>
              </div>

              <div>
                <span style={MODAL_LABEL}>Spazio / Formula *</span>
                <div style={{ display: "flex", gap: "0.4rem", flexWrap: "wrap" }}>
                  <ChoiceChip active={optFormula === "esclusiva"} onClick={() => { setOptFormula("esclusiva"); setOptTurno("intera_giornata"); }}>👑 Esclusiva</ChoiceChip>
                  <ChoiceChip active={optFormula === "sala_bianca"} onClick={() => setOptFormula("sala_bianca")}>🏛️ {SEMI_ESCLUSIVA_FORMULE.sala_bianca.label}</ChoiceChip>
                  <ChoiceChip active={optFormula === "sala_tufo"} onClick={() => setOptFormula("sala_tufo")}>🏛️ {SEMI_ESCLUSIVA_FORMULE.sala_tufo.label}</ChoiceChip>
                  <ChoiceChip active={optFormula === "evento_in_giardino"} onClick={() => setOptFormula("evento_in_giardino")}>🌿 Evento in giardino (non esclusivo)</ChoiceChip>
                </div>
              </div>

              <div>
                <span style={MODAL_LABEL}>Durata opzione</span>
                <div style={{ display: "flex", gap: "0.4rem", flexWrap: "wrap" }}>
                  <ChoiceChip active={optScadenzaGiorni === 7} onClick={() => setOptScadenzaGiorni(7)}>⏳ 7 giorni (Standard)</ChoiceChip>
                  <ChoiceChip active={optScadenzaGiorni === 14} onClick={() => setOptScadenzaGiorni(14)}>📅 14 giorni</ChoiceChip>
                  <ChoiceChip active={optScadenzaGiorni === 15} onClick={() => setOptScadenzaGiorni(15)}>📅 15 giorni</ChoiceChip>
                </div>
              </div>

              <div>
                <label htmlFor="opt-note" style={MODAL_LABEL}>Note interne</label>
                <textarea id="opt-note" value={optNote} onChange={(e) => setOptNote(e.target.value)} rows={2} style={{ ...MODAL_INPUT, fontWeight: 500, resize: "vertical" }} />
              </div>
            </div>

            {optError && (
              <div role="alert" style={{ marginTop: "0.9rem", padding: "0.7rem 0.9rem", borderRadius: "10px", background: "#fef2f2", border: "1px solid #fecaca", color: "#991b1b", fontSize: "0.88rem", fontWeight: 600 }}>
                {optError}
              </div>
            )}

            <div style={{ display: "flex", gap: "0.7rem", marginTop: "1.2rem" }}>
              <button
                type="button"
                disabled={optSaving}
                onClick={() => setOptionModalOpen(false)}
                style={{ padding: "0.85rem 1.1rem", background: "#f5f0e8", border: "none", borderRadius: "12px", fontFamily: "inherit", fontWeight: 700, color: "#78716c", cursor: "pointer" }}
              >
                Annulla
              </button>
              <button
                type="submit"
                disabled={optSaving}
                style={{ flex: 1, padding: "0.85rem 1.2rem", background: "linear-gradient(135deg, #e58c2c 0%, #c2410c 100%)", border: "none", borderRadius: "12px", fontFamily: "inherit", fontWeight: 800, fontSize: "0.98rem", color: "#ffffff", cursor: optSaving ? "wait" : "pointer", opacity: optSaving ? 0.8 : 1, boxShadow: "0 6px 16px rgba(229,140,44,0.3)" }}
              >
                {optSaving ? "Salvataggio…" : `⏳ Fissa Opzione ${optScadenzaGiorni}gg`}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODALE ASSOCIAZIONE EVENTO GCAL A CLIENTE CRM (solo Admin) */}
      {!isSegreteria && associateModalOpen && (
        <div style={MODAL_OVERLAY} onClick={() => !assocPending && setAssociateModalOpen(false)}>
          <div
            role="dialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
            style={{
              background: "#faf8f5",
              width: "100%",
              maxWidth: "500px",
              borderRadius: "20px",
              border: "1px solid #e8e2d9",
              borderTop: "4px solid #e58c2c",
              padding: "1.8rem",
              boxShadow: "0 24px 60px rgba(0,0,0,0.25)",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.8rem" }}>
              <span style={{ fontSize: "0.75rem", textTransform: "uppercase", letterSpacing: "1.5px", color: "#e58c2c", fontWeight: 800 }}>
                SINCRONIZZAZIONE IBRIDA GCAL &bull; CRM
              </span>
              <button
                type="button"
                onClick={() => setAssociateModalOpen(false)}
                style={{ background: "none", border: "none", fontSize: "1.2rem", cursor: "pointer", color: "#78716c" }}
              >
                ✕
              </button>
            </div>

            <h3 style={{ margin: "0 0 0.4rem 0", fontFamily: "Georgia, serif", fontSize: "1.35rem", color: "#1e1b18" }}>
              Associa a Scheda Cliente CRM
            </h3>
            <p style={{ margin: "0 0 1.2rem 0", fontSize: "0.85rem", color: "#64748b" }}>
              Crea o collega l&apos;anagrafica cliente nel gestionale per questo evento proveniente da Google Calendar ({assocEvent?.title}).
            </p>

            <div style={{ display: "flex", flexDirection: "column", gap: "0.9rem" }}>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.8rem" }}>
                <div>
                  <label style={{ display: "block", fontSize: "0.78rem", fontWeight: 700, color: "#475569", marginBottom: "4px" }}>
                    Nome:
                  </label>
                  <input
                    type="text"
                    value={assocNome}
                    onChange={(e) => setAssocNome(e.target.value)}
                    style={{ width: "100%", padding: "0.6rem", borderRadius: "8px", border: "1px solid #cbd5e1" }}
                  />
                </div>
                <div>
                  <label style={{ display: "block", fontSize: "0.78rem", fontWeight: 700, color: "#475569", marginBottom: "4px" }}>
                    Cognome:
                  </label>
                  <input
                    type="text"
                    value={assocCognome}
                    onChange={(e) => setAssocCognome(e.target.value)}
                    style={{ width: "100%", padding: "0.6rem", borderRadius: "8px", border: "1px solid #cbd5e1" }}
                  />
                </div>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.8rem" }}>
                <div>
                  <label style={{ display: "block", fontSize: "0.78rem", fontWeight: 700, color: "#475569", marginBottom: "4px" }}>
                    Telefono / WhatsApp:
                  </label>
                  <input
                    type="text"
                    value={assocTelefono}
                    onChange={(e) => setAssocTelefono(e.target.value)}
                    style={{ width: "100%", padding: "0.6rem", borderRadius: "8px", border: "1px solid #cbd5e1" }}
                  />
                </div>
                <div>
                  <label style={{ display: "block", fontSize: "0.78rem", fontWeight: 700, color: "#475569", marginBottom: "4px" }}>
                    Email:
                  </label>
                  <input
                    type="email"
                    value={assocEmail}
                    onChange={(e) => setAssocEmail(e.target.value)}
                    placeholder="sposi@email.it"
                    style={{ width: "100%", padding: "0.6rem", borderRadius: "8px", border: "1px solid #cbd5e1" }}
                  />
                </div>
              </div>

              <div>
                <label style={{ display: "block", fontSize: "0.78rem", fontWeight: 700, color: "#475569", marginBottom: "4px" }}>
                  Note Gestionali / Accordi:
                </label>
                <textarea
                  rows={2}
                  value={assocNote}
                  onChange={(e) => setAssocNote(e.target.value)}
                  style={{ width: "100%", padding: "0.6rem", borderRadius: "8px", border: "1px solid #cbd5e1", fontSize: "0.85rem" }}
                />
              </div>

              {assocMessage && (
                <div style={{ padding: "0.6rem", borderRadius: "8px", fontSize: "0.85rem", fontWeight: 700, background: assocMessage.startsWith("✓") ? "#dcfce7" : "#fee2e2", color: assocMessage.startsWith("✓") ? "#166534" : "#991b1b" }}>
                  {assocMessage}
                </div>
              )}

              <div style={{ display: "flex", gap: "0.7rem", marginTop: "0.5rem" }}>
                <button
                  type="button"
                  disabled={assocPending}
                  onClick={() => setAssociateModalOpen(false)}
                  style={{ padding: "0.75rem 1.2rem", background: "#f5f0e8", border: "none", borderRadius: "10px", fontWeight: 700, color: "#78716c", cursor: "pointer" }}
                >
                  Annulla
                </button>
                <button
                  type="button"
                  disabled={assocPending}
                  onClick={handleConfirmAssociate}
                  style={{ flex: 1, padding: "0.75rem 1.2rem", background: "linear-gradient(135deg, #e58c2c 0%, #c2410c 100%)", border: "none", borderRadius: "10px", color: "#fff", fontWeight: 800, cursor: assocPending ? "wait" : "pointer" }}
                >
                  {assocPending ? "Salvataggio nel CRM..." : "✓ Salva & Associa nel CRM"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div
          role="status"
          style={{ position: "fixed", bottom: "1.5rem", left: "50%", transform: "translateX(-50%)", zIndex: 1200, background: "#1e1b18", color: "#ffe9c7", padding: "0.8rem 1.3rem", borderRadius: "14px", borderLeft: `4px solid ${COLOR_PENDING}`, fontWeight: 700, fontSize: "0.9rem", boxShadow: "0 12px 30px rgba(0,0,0,0.3)" }}
        >
          ✅ {toast}
        </div>
      )}

    </div>
  );
}
