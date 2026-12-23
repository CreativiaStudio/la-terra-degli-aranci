/**
 * plannerTypes.ts — Tipi e helper puri (zero-prezzi) per la Regia Wedding & Event Planner.
 * Modulo client-safe senza dipendenze `fs` o database.
 */

import { computeDiaryProgress } from "@/app/cliente/components/weddingDiaryFields";
import { deriveEventStage } from "@/lib/eventStage";
import { getEventFreezeStatus } from "@/lib/eventWindow";
import { computeSeatingSummary, type SeatingPlanState, type SeatingSummary } from "@/lib/seatingPlan";

export interface PlannerSafeClient {
  id: string;
  nome: string;
  cognome: string;
  email: string;
  telefono: string;
  partner?: string;
  sposera_nome?: string;
}

export interface PlannerSafeService {
  nome: string;
  categoria?: string;
  quantita: number;
  note?: string;
}

/** Proiezione rigorosamente ZERO-PREZZI della quote lato server. */
export interface PlannerSafeQuote {
  id: string;
  client_id?: string;
  is_demo?: boolean;
  contract_code?: string;
  tipo_evento?: string;
  sotto_tipo_evento?: string;
  data_evento?: string;
  turno?: string;
  tipo_esclusiva?: string;
  formula_opzione?: string;
  spazi_riservati?: string[];
  spazi_selezionati?: string[];
  numero_ospiti?: number;
  ospiti_adulti?: number;
  ospiti_bambini?: number;
  ospiti_senza_glutine?: number;
  ospiti_vegani?: number;
  ospiti_vegetariani?: number;
  ospiti_intolleranze?: number;
  ospiti_staff?: number;
  note_ospiti?: string;
  note_visita_segreteria?: string;
  note_pulite?: string;
  rito_nota?: string;
  status?: string;
  fase_contratto?: string;
  opzione?: {
    attiva?: boolean;
    scadenza?: string;
  };
  partner_nome?: string;
  clients?: PlannerSafeClient;
  servizi: PlannerSafeService[];
}

export interface PlannerSafeTicket {
  id: string;
  quote_id?: string;
  status?: string;
  created_at?: string;
  updated_at?: string;
  titolo?: string;
  categoria?: string;
  descrizione?: string;
  note_sposi?: string;
  note_direzione?: string;
  servizi: Array<{ nome: string; quantita: number; note?: string }>;
}

export interface PlannerDiaryRecord {
  id: string;
  client_id?: string;
  quote_id?: string;
  answers?: Record<string, any>;
  completion_rate?: number;
  updated_at?: string;
}

export interface PlannerNoteInfo {
  note: string;
  author: string;
  updatedAt: string;
}

export interface PlannerEvent {
  id: string;
  clientId?: string;
  isDemo: boolean;
  contractCode?: string;
  coppia: string;
  tipoEvento: "wedding" | "eventi";
  sottoTipoEvento: string;
  dataEvento: string;
  dataItaliana: string;
  turnoLabel: string;
  turnoCode: "pranzo" | "cena" | "";
  formulaLabel: string;
  spazi: string[];
  ospiti: number | null;
  ospitiBreakdown: {
    adulti: number;
    bambini: number;
    senzaGlutine: number;
    vegani: number;
    vegetariani: number;
    intolleranze: number;
    staff: number;
  };
  telefono: string;
  email: string;
  status: string;
  stage: string;
  stageLabel: string;
  stageColor: string;
  opzioneScadenza: string | null;
  daysLeft: number | null;
  isPast: boolean;
  isFrozen: boolean;
  freezeDateIso: string | null;
  diaryProgress: number;
  diaryAnswers: Record<string, any>;
  seatingSummary: SeatingSummary | null;
  tickets: PlannerSafeTicket[];
  openTicketsCount: number;
  serviziContratto: PlannerSafeService[];
  paletteNome: string;
  paletteColori: string[];
  stile: string;
  ritoSintesi: string;
  musica: {
    rito: string;
    ingressoSposa: string;
    ingressoVilla: string;
    ingressoSala: string;
    torta: string;
    primoBallo: string;
    preferenzeGenerali: string;
  };
  cronoprogramma: Array<{ orario: string; fase: string; note?: string }>;
  cronoprogrammaPersonalizzato: boolean;
  fornitori: Array<{ nome: string; ruolo: string; note?: string }>;
  noteSegreteria: string;
  notePulite: string;
  noteRito: string;
  noteOspiti: string;
  noteClientiGenerali: string;
  notePlanner: PlannerNoteInfo;
  allergieNote: string;
}

export interface PlannerPrefEntry {
  id: string;
  clientId?: string;
  quoteId?: string;
  isDemo: boolean;
  nome: string;
  email: string;
  telefono: string;
  tipoEvento: string;
  dataIndicativa: string;
  ospiti: number | null;
  stile: string;
  spazi: string[];
  serviziInteresse: string[];
  note: string;
  updatedAt: string;
  sourceLabel: string;
  diaryProgress: number;
}

export const SPACE_LABELS: Record<string, string> = {
  sala_bianca: "Sala Bianca",
  sala_tufo: "Sala Tufo",
  giardino: "Giardino degli Aranci",
  giardino_aranci: "Giardino degli Aranci",
  villa_pagodina: "Villa Pagodina",
  terrazza: "Terrazza Panoramica",
  piscina: "Bordo Piscina",
  intera_location: "Intera Location in Esclusiva",
  esclusiva: "Intera Location in Esclusiva",
  evento_in_giardino: "Evento in Giardino",
};

const WEEKDAYS_IT = ["Dom", "Lun", "Mar", "Mer", "Gio", "Ven", "Sab"];
const MONTHS_IT = [
  "Gennaio", "Febbraio", "Marzo", "Aprile", "Maggio", "Giugno",
  "Luglio", "Agosto", "Settembre", "Ottobre", "Novembre", "Dicembre",
];

export function labelifySpace(raw: string): string {
  const clean = String(raw || "").trim();
  const key = clean.toLowerCase().replace(/[\s-]+/g, "_");
  return SPACE_LABELS[key] || clean.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export function formatItalianDate(iso?: string | null, withWeekday = true): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || "").trim());
  if (!m) return "Data da concordare";
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d, 12, 0, 0));
  if (Number.isNaN(dt.getTime())) return String(iso);
  const monthName = MONTHS_IT[mo - 1] || m[2];
  return withWeekday ? `${WEEKDAYS_IT[dt.getUTCDay()]} ${d} ${monthName} ${y}` : `${d} ${monthName} ${y}`;
}

export function formatShortDate(iso?: string | null): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || "").trim());
  if (!m) return "—";
  return `${m[3]}/${m[2]}/${m[1]}`;
}

export function formatItalianTimestamp(iso?: string | null): string {
  if (!iso) return "";
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return "";
  try {
    return dt.toLocaleString("it-IT", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "Europe/Rome",
    });
  } catch {
    return iso.slice(0, 16).replace("T", " ");
  }
}

export function normalizeWhatsappHref(telefono?: string, text?: string): string | null {
  let digits = String(telefono || "").replace(/\D/g, "");
  if (!digits) return null;
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.length >= 9 && digits.length <= 10 && (digits.startsWith("3") || digits.startsWith("0"))) {
    digits = `39${digits}`;
  }
  return text
    ? `https://wa.me/${digits}?text=${encodeURIComponent(text)}`
    : `https://wa.me/${digits}`;
}

function toStringArray(raw: unknown): string[] {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw.map((v) => String(v ?? "").trim()).filter(Boolean);
  if (typeof raw === "string") {
    return raw
      .split(/[,;\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

function uniqueStrings(list: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list) {
    const val = String(raw || "").trim();
    if (!val) continue;
    const key = val.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(val);
  }
  return out;
}

export function resolveCoppia(client?: PlannerSafeClient, quote?: PlannerSafeQuote): string {
  const nome = String(client?.nome ?? quote?.clients?.nome ?? "").trim();
  const cognome = String(client?.cognome ?? quote?.clients?.cognome ?? "").trim();
  const partner = String(
    client?.sposera_nome ?? client?.partner ?? quote?.partner_nome ?? ""
  ).trim();
  if (nome && partner && !nome.toLowerCase().includes(partner.toLowerCase())) {
    return cognome ? `${nome} & ${partner} ${cognome}` : `${nome} & ${partner}`;
  }
  return [nome, cognome].filter(Boolean).join(" ").trim() || "Ospiti TDA";
}

function defaultTimeline(turno: "pranzo" | "cena" | ""): Array<{ orario: string; fase: string; note?: string }> {
  if (turno === "pranzo") {
    return [
      { orario: "12:00", fase: "Arrivo ospiti e accoglienza nel Giardino degli Aranci" },
      { orario: "12:30", fase: "Aperitivo di benvenuto e isole gastronomiche" },
      { orario: "14:00", fase: "Ingresso sposi e apertura ricevimento in sala" },
      { orario: "17:00", fase: "Taglio torta e buffet dolci" },
      { orario: "18:00", fase: "Open bar, musica e saluti finali" },
    ];
  }
  return [
    { orario: "18:30", fase: "Arrivo ospiti e welcome drink nel giardino illuminato" },
    { orario: "19:30", fase: "Aperitivo serale tra gli agrumi" },
    { orario: "20:45", fase: "Ingresso in sala e servizio cena" },
    { orario: "23:15", fase: "Taglio torta, buffet dolci e confettata" },
    { orario: "23:45", fase: "Primo ballo e party serale" },
  ];
}

function resolveMusica(answers: Record<string, any>) {
  const str = (v: unknown) => {
    if (Array.isArray(v)) return v.filter(Boolean).join(", ");
    return typeof v === "string" ? v.trim() : "";
  };
  return {
    rito: str(answers.musica_e_atmosfera_del_rito_simbolico || answers.music_ceremony) || "Da definire",
    ingressoSposa: str(answers.canzone_ingresso_sposa || answers.music_entrance) || "Da definire",
    ingressoVilla: str(answers.brano_ingresso_villa) || "Da definire",
    ingressoSala: str(answers.brano_ingresso_pranzo_cena) || "Da definire",
    torta: str(answers.brano_ingresso_torta || answers.cake_cutting) || "Da definire",
    primoBallo: str(answers.canzone_primo_ballo || answers.first_dance) || "Da definire",
    preferenzeGenerali: str(answers.music_preferences || answers.music_preference || answers.musica_momento || answers.dj) || "",
  };
}

function resolvePalette(answers: Record<string, any>): { nome: string; colori: string[] } {
  const raw = answers.palette_colors ?? answers.palette_colori ?? answers.colori ?? answers.color_palette ?? answers.palette;
  let colori: string[] = [];
  let textName = String(answers.palette_name || answers.nome_palette || "").trim();

  if (Array.isArray(raw)) {
    for (const item of raw) {
      const s = String(item || "").trim();
      if (/^#[0-9a-fA-F]{3,8}$/.test(s)) colori.push(s);
      else if (s && !textName) textName = s;
    }
  } else if (typeof raw === "string" && raw.trim()) {
    const tokens = raw.split(/[,;]+/).map((s) => s.trim()).filter(Boolean);
    const hexes = tokens.filter((t) => /^#[0-9a-fA-F]{3,8}$/.test(t));
    if (hexes.length > 0) colori = hexes;
    else if (!textName) textName = raw.trim();
  }

  return { nome: textName || "Da definire con la coppia", colori };
}

function isRealPlannerQuote(q: PlannerSafeQuote): boolean {
  if (!q || !q.id || !q.data_evento) return false;
  const st = String(q.status || "").toLowerCase();
  const fase = String(q.fase_contratto || "").toLowerCase();
  const opzAttiva = q.opzione ? q.opzione.attiva !== false : false;
  if (st === "firmato" || st === "convertito") return true;
  if (st === "opzione" && (opzAttiva || fase === "opzione_rapida")) return true;
  return false;
}

export function buildPlannerEvents(params: {
  quotes: PlannerSafeQuote[];
  diaries: PlannerDiaryRecord[];
  clients: PlannerSafeClient[];
  tickets: PlannerSafeTicket[];
  plannerNotes: Record<string, PlannerNoteInfo>;
  todayIso: string;
}): PlannerEvent[] {
  const { quotes, diaries, clients, tickets, plannerNotes, todayIso } = params;
  const clientById = new Map<string, PlannerSafeClient>();
  for (const c of clients || []) {
    if (c?.id) clientById.set(String(c.id), c);
  }

  const events: PlannerEvent[] = [];

  for (const q of quotes || []) {
    if (!isRealPlannerQuote(q)) continue;
    const cid = String(q.client_id || q.clients?.id || "").trim();
    const client = (cid ? clientById.get(cid) : undefined) || q.clients;
    const diary = (diaries || []).find(
      (d) =>
        (d?.quote_id && String(d.quote_id) === String(q.id)) ||
        (cid && d?.client_id && String(d.client_id) === cid)
    );
    const answers = diary?.answers && typeof diary.answers === "object" ? diary.answers : {};
    const seatingRaw = answers.seating_plan as SeatingPlanState | undefined;
    const seatingSummary =
      seatingRaw && (Array.isArray(seatingRaw.tables) || Array.isArray(seatingRaw.guests))
        ? computeSeatingSummary(seatingRaw)
        : null;

    const freeze = getEventFreezeStatus(q.data_evento, todayIso);
    const stLower = String(q.status || "").toLowerCase();
    const stageInfo = deriveEventStage(q as any, {
      today: todayIso,
      isSigned: stLower === "firmato",
      hasPendingOption: stLower === "opzione",
    });

    const turnoRaw = String(q.turno || "").toLowerCase();
    const turnoCode: "pranzo" | "cena" | "" = turnoRaw.includes("cena")
      ? "cena"
      : turnoRaw.includes("pranzo")
        ? "pranzo"
        : "";
    const turnoLabel = turnoCode === "cena" ? "Cena · 19:30" : turnoCode === "pranzo" ? "Pranzo · 12:30" : "Turno da definire";

    const formulaRaw = String(q.formula_opzione || q.tipo_esclusiva || "").toLowerCase();
    const formulaLabel = formulaRaw.includes("esclusiva") && !formulaRaw.includes("semi")
      ? "Esclusiva Intera Villa"
      : formulaRaw.includes("tufo")
        ? "Semi-esclusiva · Sala Tufo"
        : formulaRaw.includes("bianca")
          ? "Semi-esclusiva · Sala Bianca"
          : formulaRaw.includes("giardino")
            ? "Evento in Giardino"
            : "Formula da confermare";

    const spaziRaw = uniqueStrings([
      ...toStringArray(q.spazi_riservati),
      ...toStringArray(q.spazi_selezionati),
      ...toStringArray(answers.preferred_spaces),
    ]);
    const spazi = spaziRaw.length > 0 ? uniqueStrings(spaziRaw.map(labelifySpace)) : ["Intera Location"];

    const qTickets = (tickets || [])
      .filter((t) => String(t?.quote_id || "").toLowerCase() === String(q.id).toLowerCase())
      .sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());

    const openTicketsCount = qTickets.filter((t) => {
      const s = String(t.status || "").toLowerCase();
      return s !== "approvato" && s !== "rifiutato" && s !== "chiuso";
    }).length;

    const palette = resolvePalette(answers);
    const diaryComputed = computeDiaryProgress(answers);
    const diaryProgress = diaryComputed > 0 ? diaryComputed : Number(diary?.completion_rate) || 0;

    const ritoParts = uniqueStrings([
      ...toStringArray(answers.rito_religioso),
      ...toStringArray(answers.rito_civile),
      ...toStringArray(answers.rito_simbolico),
      String(answers.rito_cerimonia || answers.ceremony_type || "").trim(),
    ]);

    const vendorGuests = (seatingRaw?.guests || [])
      .filter((g) => g.category === "Fornitore" && g.rsvp !== "rifiutato")
      .map((g) => ({
        nome: g.name,
        ruolo: g.group || "Fornitore",
        note: g.dietary && g.dietary !== "Nessuna" ? g.dietary : undefined,
      }));

    const customCrono = Array.isArray(answers.cronoprogramma) && answers.cronoprogramma.length > 0
      ? answers.cronoprogramma.map((row: any) => ({
          orario: String(row?.orario || "").trim() || "—",
          fase: String(row?.fase || row?.titolo || "").trim() || "Momento",
          note: row?.note ? String(row.note) : undefined,
        }))
      : null;

    const noteSaved = plannerNotes[q.id];
    const osp = Number(q.numero_ospiti);
    const validOspiti = Number.isFinite(osp) && osp > 0 ? osp : null;

    events.push({
      id: q.id,
      clientId: cid || undefined,
      isDemo: Boolean(q.is_demo) || String(q.id).startsWith("quote-demo-"),
      contractCode: q.contract_code,
      coppia: resolveCoppia(client, q),
      tipoEvento: q.tipo_evento === "eventi" ? "eventi" : "wedding",
      sottoTipoEvento: q.sotto_tipo_evento || (q.tipo_evento === "eventi" ? "Evento Privato" : "Matrimonio"),
      dataEvento: String(q.data_evento || "").slice(0, 10),
      dataItaliana: formatItalianDate(q.data_evento),
      turnoLabel,
      turnoCode,
      formulaLabel,
      spazi,
      ospiti: validOspiti ?? (seatingSummary && seatingSummary.totalGuests > 0 ? seatingSummary.totalGuests : null),
      ospitiBreakdown: {
        adulti: Number(q.ospiti_adulti) || seatingSummary?.adultsCount || 0,
        bambini: Number(q.ospiti_bambini) || seatingSummary?.childrenCount || 0,
        senzaGlutine: Number(q.ospiti_senza_glutine) || seatingSummary?.dietaryCounts?.["Senza Glutine (lieve)"] || 0,
        vegani: Number(q.ospiti_vegani) || seatingSummary?.dietaryCounts?.["Vegano"] || 0,
        vegetariani: Number(q.ospiti_vegetariani) || seatingSummary?.dietaryCounts?.["Vegetariano"] || 0,
        intolleranze: Number(q.ospiti_intolleranze) || 0,
        staff: Number(q.ospiti_staff) || seatingSummary?.vendorsCount || 0,
      },
      telefono: String(client?.telefono || q.clients?.telefono || "").trim(),
      email: String(client?.email || q.clients?.email || "").trim(),
      status: stLower,
      stage: stageInfo.stage,
      stageLabel: stageInfo.label,
      stageColor: stageInfo.badgeColor,
      opzioneScadenza: q.opzione?.scadenza ? String(q.opzione.scadenza).slice(0, 10) : null,
      daysLeft: freeze.daysLeft,
      isPast: freeze.isPast,
      isFrozen: freeze.isFrozen,
      freezeDateIso: freeze.freezeDateIso,
      diaryProgress,
      diaryAnswers: answers,
      seatingSummary,
      tickets: qTickets,
      openTicketsCount,
      serviziContratto: Array.isArray(q.servizi) ? q.servizi : [],
      paletteNome: palette.nome,
      paletteColori: palette.colori,
      stile: String(answers.Stile_evento || answers.stile_evento || answers.style || "").trim(),
      ritoSintesi: ritoParts.join(" · ") || "Da definire",
      musica: resolveMusica(answers),
      cronoprogramma: customCrono || defaultTimeline(turnoCode),
      cronoprogrammaPersonalizzato: Boolean(customCrono),
      fornitori: vendorGuests,
      noteSegreteria: String(q.note_visita_segreteria || "").trim(),
      notePulite: String(q.note_pulite || "").trim(),
      noteRito: String(q.rito_nota || "").trim(),
      noteOspiti: String(q.note_ospiti || "").trim(),
      noteClientiGenerali: String(answers.Note_che_ci_rappresentano || answers.general_notes || answers.notes || "").trim(),
      notePlanner: noteSaved
        ? { note: noteSaved.note || "", author: noteSaved.author || "Regia Planner", updatedAt: noteSaved.updatedAt || "" }
        : { note: "", author: "", updatedAt: "" },
      allergieNote: String(answers.dietary_notes || answers.note_intolleranze || "").trim(),
    });
  }

  events.sort((a, b) => {
    if (a.isPast !== b.isPast) return a.isPast ? 1 : -1;
    if (a.isPast) return b.dataEvento.localeCompare(a.dataEvento);
    return a.dataEvento.localeCompare(b.dataEvento);
  });

  return events;
}

export function buildPreFirmaPrefs(params: {
  events: PlannerEvent[];
  appointments: any[];
  diaries: PlannerDiaryRecord[];
  clients: PlannerSafeClient[];
}): PlannerPrefEntry[] {
  const { events, appointments, diaries, clients } = params;
  const eventClientIds = new Set(events.map((e) => String(e.clientId || "")).filter(Boolean));
  const eventIds = new Set(events.map((e) => String(e.id)));
  const clientById = new Map<string, PlannerSafeClient>();
  for (const c of clients || []) if (c?.id) clientById.set(String(c.id), c);

  const out: PlannerPrefEntry[] = [];
  const seenClients = new Set<string>();

  for (const d of diaries || []) {
    if (d.quote_id && eventIds.has(String(d.quote_id))) continue;
    const cid = String(d.client_id || "").trim();
    if (cid && (eventClientIds.has(cid) || seenClients.has(cid))) continue;
    const answers = d.answers && typeof d.answers === "object" ? d.answers : {};
    const progress = computeDiaryProgress(answers) || Number(d.completion_rate) || 0;
    const hasContent = progress > 0 || Boolean(answers.notes || answers.general_notes || answers.dietary_notes || answers.preferred_spaces);
    if (!hasContent) continue;
    if (cid) seenClients.add(cid);
    const client = cid ? clientById.get(cid) : undefined;
    const spazi = uniqueStrings(toStringArray(answers.preferred_spaces).map(labelifySpace));
    const servizi = uniqueStrings([
      ...toStringArray(answers.matrimonio_su_misura),
      ...toStringArray(answers.accogliere_accompagnare),
      ...toStringArray(answers.prima_dopo_matrimonio),
    ]);
    out.push({
      id: `pref-diary-${d.id}`,
      clientId: cid || undefined,
      quoteId: d.quote_id,
      isDemo: cid.startsWith("client-demo-") || String(d.id).includes("demo"),
      nome: resolveCoppia(client),
      email: String(client?.email || "").trim(),
      telefono: String(client?.telefono || "").trim(),
      tipoEvento: "Matrimonio / Diary",
      dataIndicativa: String(answers.la_nostra_data_perfetta || "").slice(0, 10),
      ospiti: null,
      stile: String(answers.Stile_evento || answers.stile_evento || answers.style || "").trim(),
      spazi,
      serviziInteresse: servizi,
      note: String(answers.Note_che_ci_rappresentano || answers.general_notes || answers.notes || "").trim(),
      updatedAt: String(d.updated_at || ""),
      sourceLabel: "Wedding Diary",
      diaryProgress: progress,
    });
  }

  for (const appt of appointments || []) {
    const cid = String(appt?.client_id || "").trim();
    if (cid && (eventClientIds.has(cid) || seenClients.has(cid))) continue;
    const pref = appt?.preferenze;
    if (!pref || typeof pref !== "object") continue;
    const hasPref = Boolean(pref.stile || pref.note || (Array.isArray(pref.spazi) && pref.spazi.length > 0));
    if (!hasPref) continue;
    if (cid) seenClients.add(cid);
    const client = cid ? clientById.get(cid) : undefined;
    out.push({
      id: `pref-appt-${appt.id}`,
      clientId: cid || undefined,
      isDemo: Boolean(appt.is_demo) || String(appt.id || "").includes("demo"),
      nome: resolveCoppia(client) !== "Ospiti TDA" ? resolveCoppia(client) : String(appt.nome || "Coppia in visita"),
      email: String(client?.email || appt.email || "").trim(),
      telefono: String(client?.telefono || appt.telefono || "").trim(),
      tipoEvento: String(appt.tipo_evento || "Visita Location"),
      dataIndicativa: String(pref.data_desiderata || appt.data_evento || "").slice(0, 10),
      ospiti: Number(pref.ospiti) > 0 ? Number(pref.ospiti) : null,
      stile: String(pref.stile || "").trim(),
      spazi: uniqueStrings(toStringArray(pref.spazi).map(labelifySpace)),
      serviziInteresse: uniqueStrings(toStringArray(pref.servizi)),
      note: String(pref.note || appt.note || "").trim(),
      updatedAt: String(appt.updated_at || appt.created_at || ""),
      sourceLabel: "Preferenze Visita",
      diaryProgress: 0,
    });
  }

  return out;
}
