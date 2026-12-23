/**
 * statisticheEngine.ts — Motore Analitico Deterministico 100% Dati Reali (Supabase EU + 4 Anni Google Calendar).
 *
 * ZERO dati fittizi, ZERO formule simulate, ZERO dipendenza da disco locale.
 * Fonti:
 *  - `quotes` (Supabase EU — eventi confermati e opzioni reali 2022–2028 + preventivi/contratti TDA)
 *  - `appointments` (Supabase EU — appuntamenti e visite reali sincronizzati da Google Calendar e Segreteria)
 *  - `extra_quotes` & `service_tickets` (Supabase EU — servizi extra realmente venduti/richiesti)
 */

import { isQuestionMarkUnpaidEvent } from "./gcalSmartParser";
import { isDemoEntity } from "./demoRolePlay";

export type StatCategoryKey =
  | "wedding"
  | "comunione"
  | "battesimo"
  | "diciottesimo"
  | "laurea"
  | "compleanno"
  | "anniversario"
  | "corporate"
  | "privato";

export type StatLocationKey =
  | "laterradegliaranci"
  | "sala_bianca"
  | "sala_tufo"
  | "giardino"
  | "villa_pagodina";

export interface StatEventRow {
  id: string;
  clientId: string | null;
  data: string; // YYYY-MM-DD
  year: number;
  month: number; // 1..12
  dayOfMonth: number; // 1..31
  dayOfWeek: number; // 0=Dom .. 6=Sab
  orario?: string;
  titolo: string;
  cliente: string;
  location: StatLocationKey;
  locationLabel: string;
  category: StatCategoryKey;
  categoryLabel: string;
  macroType: "wedding" | "cerimonie" | "privato" | "corporate";
  turno: "pranzo" | "cena";
  turnoLabel: string;
  stato: "confermato" | "opzione_verbale";
  isVerbalOption: boolean;
  isUnpaidConfirmation?: boolean;
  isAmici: boolean;
  telefono?: string;
  note?: string;
  eventHref: string;
  clientHref: string | null;
}

export interface StatAppointmentRow {
  id: string;
  clientId: string | null;
  data: string; // YYYY-MM-DD
  year: number;
  month: number; // 1..12
  category: StatCategoryKey;
  categoryLabel: string;
  isWedding: boolean;
  converted: boolean;
  convertedConfirmed: boolean;
}

export interface MonthlyBucket {
  mese: string;
  meseShort: string;
  meseNum: number; // 1..12
  eventi: number;
  confermati: number;
  opzioni: number;
  wedding: number;
  cerimonie: number;
  privati: number;
  corporate: number;
  pranzo: number;
  cena: number;
  tda: number;
  pagodina: number;
}

export interface MultiYearRow {
  year: number;
  totale: number;
  confermati: number;
  opzioni: number;
  amici: number;
  wedding: number;
  comunioni: number;
  battesimi: number;
  diciottesimi: number;
  lauree: number;
  compleanni: number;
  corporate: number;
  altriPrivati: number;
  tda: number;
  salaBianca: number;
  salaTufo: number;
  pagodina: number;
  appuntamenti: number;
  clientiConvertiti: number;
  tassoConversione: number | null;
}

export interface ConversionByCategoryRow {
  category: StatCategoryKey;
  label: string;
  appuntamenti: number;
  convertiti: number;
  eventiTotali: number;
  confermati: number;
  opzioni: number;
  tassoConversione: number | null;
}

export interface YoYMonthComparison {
  mese: string;
  meseShort: string;
  meseNum: number;
  yearA: number;
  yearB: number;
  delta: number;
  deltaPct: number | null;
  isWithinYtd: boolean;
}

export interface TopExtraServiceRow {
  descrizione: string;
  conteggio: number;
  fonte: "contratto" | "extra" | "ticket";
}

export interface RealStatisticsBundle {
  referenceDateIso: string; // YYYY-MM-DD (Europe/Rome)
  anniDisponibili: number[];
  totaleAnniCoperti: { minYear: number; maxYear: number; minDate: string; maxDate: string };
  totaliGlobali: {
    ricevimentiTotali: number; // confermati + opzioni (esclusi amici)
    confermatiTotali: number;
    opzioniTotali: number;
    amiciTotali: number;
    appuntamentiTotali: number;
    clientiConvertitiTotali: number;
    tassoConversioneGlobale: number | null;
    openDayLeadTotali: number;
    clientiCrmTotali: number;
  };
  events: StatEventRow[];
  appointments: StatAppointmentRow[];
  multiYear: MultiYearRow[];
  topExtraServices: TopExtraServiceRow[];
}

export const NOMI_MESI_IT = [
  "Gennaio",
  "Febbraio",
  "Marzo",
  "Aprile",
  "Maggio",
  "Giugno",
  "Luglio",
  "Agosto",
  "Settembre",
  "Ottobre",
  "Novembre",
  "Dicembre",
] as const;

export const CATEGORY_LABELS: Record<StatCategoryKey, string> = {
  wedding: "💍 Matrimonio",
  comunione: "🕊️ Comunione",
  battesimo: "👶 Battesimo",
  diciottesimo: "🎂 18 Anni",
  laurea: "🎓 Laurea",
  compleanno: "🎉 Compleanno",
  anniversario: "🥂 Anniversario",
  corporate: "🏢 Aziendale / Corporate",
  privato: "✨ Eventi generici (non identificabili)",
};

export const EVENT_CATEGORY_OPTIONS = [
  "Matrimonio",
  "Battesimo",
  "Comunione",
  "18 Anni",
  "Laurea",
  "Compleanno",
  "Anniversario",
  "Aziendale / Corporate",
  "Evento Privato",
] as const;

export const LOCATION_LABELS: Record<StatLocationKey, string> = {
  laterradegliaranci: "🌿 TDA · Intera Location",
  sala_bianca: "🏛️ TDA · Sala Bianca",
  sala_tufo: "🏛️ TDA · Sala Tufo",
  giardino: "🌳 TDA · Evento in Giardino",
  villa_pagodina: "🏛️ Villa Pagodina",
};

export function getTodayIsoRome(): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "Europe/Rome",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

function cleanIsoDate(raw: unknown): string {
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(raw ?? "").trim());
  return m ? m[1] : "";
}

function dayOfWeekUtc(iso: string): number {
  const d = new Date(`${iso}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? 0 : d.getUTCDay();
}

export function normalizeStatCategory(
  sottoTipo?: unknown,
  tipoEvento?: unknown,
  fallbackText?: unknown
): StatCategoryKey {
  const s = `${String(sottoTipo || "")} ${String(tipoEvento || "")} ${String(fallbackText || "")}`.toLowerCase();
  if (/\banniversar/.test(s)) return "anniversario";
  if (/\b(matrimon|wedding|nozze|sposi|promess[ae])\b/.test(s)) return "wedding";
  if (/\bcomunion/.test(s)) return "comunione";
  if (/\bbattesim|cresim/.test(s)) return "battesimo";
  if (/\b(18\s*anni|diciottesim|18esimo|18°)\b/.test(s)) return "diciottesimo";
  if (/\blaure[ae]\b/.test(s)) return "laurea";
  if (/\b(aziendal|corporate|convegn|meeting|gala|conferenz|team\s*building)\b/.test(s)) return "corporate";
  if (/\b(compleann|festa\s*\d+|40\s*anni|50\s*anni|30\s*anni|60\s*anni|party)\b/.test(s)) return "compleanno";
  if (String(tipoEvento || "").toLowerCase() === "wedding") return "wedding";
  return "privato";
}

export function macroTypeOf(cat: StatCategoryKey): "wedding" | "cerimonie" | "privato" | "corporate" {
  if (cat === "wedding") return "wedding";
  if (cat === "comunione" || cat === "battesimo") return "cerimonie";
  if (cat === "corporate") return "corporate";
  return "privato";
}

export function normalizeStatLocation(
  location?: unknown,
  formulaOpzione?: unknown,
  spaziRiservati?: unknown,
  calendarName?: unknown,
  summary?: unknown
): StatLocationKey {
  const loc = String(location || "").toLowerCase().trim();
  const formula = String(formulaOpzione || "").toLowerCase().trim();
  const spaziStr = Array.isArray(spaziRiservati) ? spaziRiservati.join(" ").toLowerCase() : "";
  const cal = String(calendarName || "").toLowerCase();
  const sum = String(summary || "").toLowerCase();

  if (loc === "villa_pagodina" || formula === "villa_pagodina" || cal.includes("pagodina") || spaziStr.includes("pagodina") || /\bpagodina\b/.test(sum)) {
    return "villa_pagodina";
  }
  if (loc === "sala_bianca" || formula === "sala_bianca" || spaziStr.includes("sala bianca")) {
    return "sala_bianca";
  }
  if (loc === "sala_tufo" || formula === "sala_tufo" || spaziStr.includes("sala tufo")) {
    return "sala_tufo";
  }
  if (loc === "giardino" || formula === "evento_in_giardino" || spaziStr.includes("evento in giardino")) {
    return "giardino";
  }
  return "laterradegliaranci";
}

function dedupeFullName(nome?: unknown, cognome?: unknown): string {
  const n = String(nome || "").trim();
  const c = String(cognome || "").trim();
  if (n && c && n.toLowerCase().endsWith(c.toLowerCase())) return n;
  return [n, c].filter(Boolean).join(" ").trim();
}

export function computeRealStatistics(input: {
  quotes: any[];
  appointments: any[];
  extraQuotes?: any[];
  tickets?: any[];
  openDayCount?: number;
  totalClientsCount?: number;
  referenceDateIso?: string;
}): RealStatisticsBundle {
  const referenceDateIso = input.referenceDateIso || getTodayIsoRome();
  const seenQuoteIds = new Set<string>();
  const events: StatEventRow[] = [];

  for (const q of input.quotes || []) {
    if (!q || !q.id || isDemoEntity(q)) continue;
    const id = String(q.id);
    if (seenQuoteIds.has(id)) continue;
    if (String(q.event_kind || "").toLowerCase() === "interno" || String(q.event_kind || "").toLowerCase() === "appuntamento") {
      continue;
    }
    const qStatusLow = String(q.status || "").toLowerCase().trim();
    if (
      [
        "annullato",
        "archiviato",
        "rifiutato",
        "rilasciato",
        "scaduto",
        "opzione_convertita",
        "bozza_visita",
      ].includes(qStatusLow)
    ) {
      continue;
    }

    const iso = cleanIsoDate(q.data_evento || q.start_at);
    if (!iso) continue;
    const year = Number(iso.slice(0, 4));
    const month = Number(iso.slice(5, 7));
    const dayOfMonth = Number(iso.slice(8, 10));
    if (!Number.isFinite(year) || year < 2013 || year > 2035) continue;

    seenQuoteIds.add(id);

    const isAmici = Boolean(q.is_amici || String(q.event_kind || "").toLowerCase() === "amici");
    const statusLow = String(q.status || "").toLowerCase();
    const isUnpaidConfirmation = !isAmici && isQuestionMarkUnpaidEvent(q);
    const isVerbal =
      !isAmici &&
      !isUnpaidConfirmation &&
      (Boolean(q.is_option_deadline) ||
        String(q.event_kind || "").toLowerCase() === "opzione" ||
        statusLow === "opzione" ||
        statusLow === "bozza" ||
        statusLow === "inviato");

    const category = normalizeStatCategory(q.sotto_tipo_evento, q.tipo_evento, q.gcal_raw_summary);
    const location = normalizeStatLocation(
      q.location,
      q.formula_opzione,
      q.spazi_riservati,
      q.calendar_name,
      q.gcal_raw_summary
    );

    const turno: "pranzo" | "cena" = String(q.turno || "").toLowerCase() === "cena" ? "cena" : "pranzo";
    const clientName =
      dedupeFullName(q.clients?.nome, q.clients?.cognome) ||
      String(q.client_nome || "").trim() ||
      "Cliente da definire";
    const partner = String(q.clients?.sposera_nome || q.clients?.partner || "").trim();
    const displayCliente = partner && !clientName.toLowerCase().includes(partner.toLowerCase())
      ? `${clientName} & ${partner}`
      : clientName;

    const rawStart = String(q.start_at || "");
    const orario = rawStart.includes("T") ? rawStart.slice(11, 16) : undefined;
    const clientId = q.client_id ? String(q.client_id) : q.clients?.id ? String(q.clients.id) : null;

    events.push({
      id,
      clientId,
      data: iso,
      year,
      month,
      dayOfMonth,
      dayOfWeek: dayOfWeekUtc(iso),
      orario,
      titolo: `${CATEGORY_LABELS[category].replace(/^[^\s]+\s/, "")} · ${displayCliente}`,
      cliente: displayCliente,
      location,
      locationLabel: LOCATION_LABELS[location],
      category,
      categoryLabel: CATEGORY_LABELS[category],
      macroType: macroTypeOf(category),
      turno,
      turnoLabel: turno === "cena" ? "🌙 Cena" : "☀️ Pranzo",
      stato: isVerbal ? "opzione_verbale" : "confermato",
      isVerbalOption: isVerbal,
      isUnpaidConfirmation,
      isAmici,
      telefono: q.clients?.telefono ? String(q.clients.telefono) : undefined,
      note: String(q.note_pulite || q.gcal_raw_summary || "").trim() || undefined,
      eventHref: `/admin/eventi/${id}`,
      clientHref: clientId ? `/admin/clienti/${clientId}` : null,
    });
  }

  events.sort((a, b) => a.data.localeCompare(b.data));

  // Clienti che hanno almeno un ricevimento commerciale (non amici) per il calcolo conversione reale
  const commercialEvents = events.filter((e) => !e.isAmici);
  const convertedClientIds = new Set<string>();
  const confirmedClientIds = new Set<string>();
  const convertedPhones = new Set<string>();
  const confirmedPhones = new Set<string>();
  const convertedEmails = new Set<string>();
  const confirmedEmails = new Set<string>();

  const normPhoneTail = (raw: unknown): string => {
    const digits = String(raw || "").replace(/\D/g, "");
    return digits.length >= 9 ? digits.slice(-9) : "";
  };
  const normEmailKey = (raw: unknown): string => String(raw || "").trim().toLowerCase();

  for (const ev of commercialEvents) {
    if (ev.clientId) {
      convertedClientIds.add(ev.clientId);
      if (!ev.isVerbalOption) confirmedClientIds.add(ev.clientId);
    }
    const ph = normPhoneTail(ev.telefono);
    if (ph) {
      convertedPhones.add(ph);
      if (!ev.isVerbalOption) confirmedPhones.add(ph);
    }
  }
  for (const q of input.quotes || []) {
    if (!q || isDemoEntity(q) || q.is_amici || String(q.event_kind || "").toLowerCase() === "amici") continue;
    const st = String(q.status || "").toLowerCase().trim();
    if (["annullato", "archiviato", "rifiutato", "rilasciato", "scaduto", "opzione_convertita", "bozza_visita"].includes(st)) continue;
    const mail = normEmailKey(q.clients?.email || q.client_email);
    const ph = normPhoneTail(q.clients?.telefono || q.telefono);
    if (mail) {
      convertedEmails.add(mail);
      if (!q.is_option_deadline && st !== "opzione" && st !== "bozza" && st !== "inviato") confirmedEmails.add(mail);
    }
    if (ph) {
      convertedPhones.add(ph);
      if (!q.is_option_deadline && st !== "opzione" && st !== "bozza" && st !== "inviato") confirmedPhones.add(ph);
    }
  }

  const seenApptIds = new Set<string>();
  const appointments: StatAppointmentRow[] = [];
  for (const a of input.appointments || []) {
    if (!a || !a.id || isDemoEntity(a)) continue;
    if (String(a.stato || "").toLowerCase() === "annullato") continue;
    const id = String(a.id);
    if (seenApptIds.has(id)) continue;
    const iso = cleanIsoDate(a.dataAppuntamento || a.data_appuntamento || a.dataOra || a.data_ora);
    if (!iso) continue;
    const year = Number(iso.slice(0, 4));
    const month = Number(iso.slice(5, 7));
    if (!Number.isFinite(year) || year < 2013 || year > 2035) continue;

    seenApptIds.add(id);
    const clientId = a.client_id ? String(a.client_id) : null;
    const apptPhone = normPhoneTail(a.telefono);
    const apptEmail = normEmailKey(a.email);
    const isWedding = String(a.tipo || "").toLowerCase() === "wedding";
    const category = normalizeStatCategory(
      a.sotto_tipo_evento || a.sottoTipoEvento,
      isWedding ? "wedding" : "privato",
      `${a.note || ""} ${a.gcal_raw_summary || ""}`
    );

    const converted = Boolean(
      (clientId && convertedClientIds.has(clientId)) ||
        (apptPhone && convertedPhones.has(apptPhone)) ||
        (apptEmail && convertedEmails.has(apptEmail))
    );
    const convertedConfirmed = Boolean(
      (clientId && confirmedClientIds.has(clientId)) ||
        (apptPhone && confirmedPhones.has(apptPhone)) ||
        (apptEmail && confirmedEmails.has(apptEmail))
    );

    appointments.push({
      id,
      clientId,
      data: iso,
      year,
      month,
      category,
      categoryLabel: CATEGORY_LABELS[category],
      isWedding: category === "wedding",
      converted,
      convertedConfirmed,
    });
  }

  // Anni presenti realmente nei dati (es. 2023..2028)
  const yearsSet = new Set<number>();
  for (const ev of events) yearsSet.add(ev.year);
  for (const ap of appointments) yearsSet.add(ap.year);
  if (yearsSet.size === 0) {
    yearsSet.add(2025);
    yearsSet.add(2026);
    yearsSet.add(2027);
  }
  const anniDisponibili = Array.from(yearsSet).sort((a, b) => a - b);

  // Riepilogo pluriennale 100% reale
  const multiYear: MultiYearRow[] = anniDisponibili.map((year) => {
    const yearEvAll = events.filter((e) => e.year === year);
    const yearEv = yearEvAll.filter((e) => !e.isAmici);
    const amici = yearEvAll.length - yearEv.length;
    const yearAppts = appointments.filter((a) => a.year === year);
    const convertedAppts = yearAppts.filter((a) => a.converted).length;

    return {
      year,
      totale: yearEv.length,
      confermati: yearEv.filter((e) => !e.isVerbalOption).length,
      opzioni: yearEv.filter((e) => e.isVerbalOption).length,
      amici,
      wedding: yearEv.filter((e) => e.category === "wedding").length,
      comunioni: yearEv.filter((e) => e.category === "comunione").length,
      battesimi: yearEv.filter((e) => e.category === "battesimo").length,
      diciottesimi: yearEv.filter((e) => e.category === "diciottesimo").length,
      lauree: yearEv.filter((e) => e.category === "laurea").length,
      compleanni: yearEv.filter((e) => e.category === "compleanno").length,
      corporate: yearEv.filter((e) => e.category === "corporate").length,
      altriPrivati: yearEv.filter((e) => e.category === "privato" || e.category === "anniversario").length,
      tda: yearEv.filter((e) => e.location !== "villa_pagodina").length,
      salaBianca: yearEv.filter((e) => e.location === "sala_bianca").length,
      salaTufo: yearEv.filter((e) => e.location === "sala_tufo").length,
      pagodina: yearEv.filter((e) => e.location === "villa_pagodina").length,
      appuntamenti: yearAppts.length,
      clientiConvertiti: convertedAppts,
      tassoConversione:
        yearAppts.length > 0 ? Math.round((convertedAppts / yearAppts.length) * 1000) / 10 : null,
    };
  });

  // Top Servizi Extra reali da quotes.items (non base), extra_quotes e service_tickets
  const extraCounter = new Map<string, TopExtraServiceRow>();
  const bumpExtra = (desc: unknown, fonte: TopExtraServiceRow["fonte"]) => {
    const clean = String(desc || "").trim();
    if (!clean) return;
    if (/^(canone\s+fitto|tariffa\s+base|ricevimento\s+matrimonio|menu\s+bambini)/i.test(clean)) return;
    const key = clean.toLowerCase();
    const cur = extraCounter.get(key);
    if (cur) cur.conteggio += 1;
    else extraCounter.set(key, { descrizione: clean, conteggio: 1, fonte });
  };
  for (const q of input.quotes || []) {
    if (!q || isDemoEntity(q)) continue;
    if (Array.isArray(q?.items)) {
      for (const it of q.items) bumpExtra(it?.descrizione, "contratto");
    }
  }
  for (const eq of input.extraQuotes || []) {
    if (!eq || isDemoEntity(eq)) continue;
    if (Array.isArray(eq?.items)) {
      for (const it of eq.items) bumpExtra(it?.descrizione, "extra");
    }
  }
  for (const t of input.tickets || []) {
    if (!t || isDemoEntity(t)) continue;
    if (Array.isArray(t?.servizi)) {
      for (const s of t.servizi) bumpExtra(s?.descrizione, "ticket");
    }
  }
  const topExtraServices = Array.from(extraCounter.values())
    .sort((a, b) => b.conteggio - a.conteggio)
    .slice(0, 15);

  const confermatiTotali = commercialEvents.filter((e) => !e.isVerbalOption).length;
  const opzioniTotali = commercialEvents.filter((e) => e.isVerbalOption).length;
  const amiciTotali = events.length - commercialEvents.length;
  const clientiConvertitiTotali = appointments.filter((a) => a.converted).length;

  const allDates = [...events.map((e) => e.data), ...appointments.map((a) => a.data)].sort();
  const distinctClientIds = new Set<string>();
  for (const e of events) if (e.clientId) distinctClientIds.add(e.clientId);
  for (const a of appointments) if (a.clientId) distinctClientIds.add(a.clientId);

  return {
    referenceDateIso,
    anniDisponibili,
    totaleAnniCoperti: {
      minYear: anniDisponibili[0] || 2013,
      maxYear: anniDisponibili[anniDisponibili.length - 1] || 2028,
      minDate: allDates[0] || referenceDateIso,
      maxDate: allDates[allDates.length - 1] || referenceDateIso,
    },
    totaliGlobali: {
      ricevimentiTotali: commercialEvents.length,
      confermatiTotali,
      opzioniTotali,
      amiciTotali,
      appuntamentiTotali: appointments.length,
      clientiConvertitiTotali,
      tassoConversioneGlobale:
        appointments.length > 0
          ? Math.round((clientiConvertitiTotali / appointments.length) * 1000) / 10
          : null,
      openDayLeadTotali: Number(input.openDayCount) || 0,
      clientiCrmTotali: Number(input.totalClientsCount) > 0
        ? Number(input.totalClientsCount)
        : distinctClientIds.size,
    },
    events,
    appointments,
    multiYear,
    topExtraServices,
  };
}

/** Calcola la distribuzione mensile 1..12 su qualunque elenco di eventi filtrati. */
export function buildMonthlyBuckets(events: StatEventRow[]): MonthlyBucket[] {
  const buckets: MonthlyBucket[] = NOMI_MESI_IT.map((mese, idx) => ({
    mese,
    meseShort: mese.slice(0, 3),
    meseNum: idx + 1,
    eventi: 0,
    confermati: 0,
    opzioni: 0,
    wedding: 0,
    cerimonie: 0,
    privati: 0,
    corporate: 0,
    pranzo: 0,
    cena: 0,
    tda: 0,
    pagodina: 0,
  }));

  for (const e of events) {
    if (e.isAmici) continue;
    const b = buckets[e.month - 1];
    if (!b) continue;
    b.eventi += 1;
    if (e.isVerbalOption) b.opzioni += 1;
    else b.confermati += 1;

    if (e.macroType === "wedding") b.wedding += 1;
    else if (e.macroType === "cerimonie") b.cerimonie += 1;
    else if (e.macroType === "corporate") b.corporate += 1;
    else b.privati += 1;

    if (e.turno === "cena") b.cena += 1;
    else b.pranzo += 1;

    if (e.location === "villa_pagodina") b.pagodina += 1;
    else b.tda += 1;
  }

  return buckets;
}

/**
 * Confronto Storico Mese per Mese + A Parità di Data (YTD: 01/01 -> MM/DD di riferimento)
 * tra Anno A e Anno B, applicando opzionalmente filtri di categoria o location.
 */
export function computeYoYComparison(params: {
  events: StatEventRow[];
  yearA: number;
  yearB: number;
  referenceDateIso: string; // es. "2026-12-12" -> confronto YTD 01-01 .. 12-12
  macroFilter?: "all" | "wedding" | "cerimonie" | "privato" | "corporate";
  locationFilter?: "all" | "laterradegliaranci" | "villa_pagodina";
}): {
  months: YoYMonthComparison[];
  ytdCutoffLabel: string;
  ytdYearA: number;
  ytdYearB: number;
  ytdDelta: number;
  ytdDeltaPct: number | null;
  fullYearA: number;
  fullYearB: number;
  fullDelta: number;
  fullDeltaPct: number | null;
} {
  const cutoffMd = params.referenceDateIso.slice(5, 10); // "MM-DD"
  const cutoffMonth = Number(cutoffMd.slice(0, 2)) || 12;
  const cutoffDay = Number(cutoffMd.slice(3, 5)) || 31;

  const matchesFilter = (e: StatEventRow): boolean => {
    if (e.isAmici) return false;
    if (params.macroFilter && params.macroFilter !== "all" && e.macroType !== params.macroFilter) return false;
    if (params.locationFilter === "villa_pagodina" && e.location !== "villa_pagodina") return false;
    if (params.locationFilter === "laterradegliaranci" && e.location === "villa_pagodina") return false;
    return true;
  };

  const evA = params.events.filter((e) => e.year === params.yearA && matchesFilter(e));
  const evB = params.events.filter((e) => e.year === params.yearB && matchesFilter(e));

  const ytdYearA = evA.filter((e) => e.data.slice(5, 10) <= cutoffMd).length;
  const ytdYearB = evB.filter((e) => e.data.slice(5, 10) <= cutoffMd).length;
  const ytdDelta = ytdYearA - ytdYearB;
  const ytdDeltaPct = ytdYearB > 0 ? Math.round((ytdDelta / ytdYearB) * 1000) / 10 : null;

  const fullYearA = evA.length;
  const fullYearB = evB.length;
  const fullDelta = fullYearA - fullYearB;
  const fullDeltaPct = fullYearB > 0 ? Math.round((fullDelta / fullYearB) * 1000) / 10 : null;

  const months: YoYMonthComparison[] = NOMI_MESI_IT.map((mese, idx) => {
    const mNum = idx + 1;
    const countA = evA.filter((e) => e.month === mNum).length;
    const countB = evB.filter((e) => e.month === mNum).length;
    const delta = countA - countB;
    return {
      mese,
      meseShort: mese.slice(0, 3),
      meseNum: mNum,
      yearA: countA,
      yearB: countB,
      delta,
      deltaPct: countB > 0 ? Math.round((delta / countB) * 1000) / 10 : null,
      isWithinYtd: mNum <= cutoffMonth,
    };
  });

  const ytdCutoffLabel = `${String(cutoffDay).padStart(2, "0")} ${NOMI_MESI_IT[cutoffMonth - 1] || ""}`;

  return {
    months,
    ytdCutoffLabel,
    ytdYearA,
    ytdYearB,
    ytdDelta,
    ytdDeltaPct,
    fullYearA,
    fullYearB,
    fullDelta,
    fullDeltaPct,
  };
}

/** Tasso di conversione reale Appuntamenti -> Eventi suddiviso per tipologia. */
export function computeConversionByCategory(params: {
  events: StatEventRow[];
  appointments: StatAppointmentRow[];
  year: number | "all";
}): ConversionByCategoryRow[] {
  const cats: StatCategoryKey[] = [
    "wedding",
    "comunione",
    "battesimo",
    "diciottesimo",
    "laurea",
    "compleanno",
    "anniversario",
    "corporate",
    "privato",
  ];

  const scopedEvents = params.events.filter(
    (e) => !e.isAmici && (params.year === "all" || e.year === params.year)
  );
  const scopedAppts = params.appointments.filter(
    (a) => params.year === "all" || a.year === params.year
  );

  return cats
    .map((cat) => {
      const evs = scopedEvents.filter((e) => e.category === cat);
      const aps = scopedAppts.filter((a) => a.category === cat);
      const conv = aps.filter((a) => a.converted).length;
      return {
        category: cat,
        label: CATEGORY_LABELS[cat],
        appuntamenti: aps.length,
        convertiti: conv,
        eventiTotali: evs.length,
        confermati: evs.filter((e) => !e.isVerbalOption).length,
        opzioni: evs.filter((e) => e.isVerbalOption).length,
        tassoConversione: aps.length > 0 ? Math.round((conv / aps.length) * 1000) / 10 : null,
      };
    })
    .filter((r) => r.eventiTotali > 0 || r.appuntamenti > 0)
    .sort((a, b) => b.eventiTotali - a.eventiTotali);
}

/* ------------------------------------------------------------------ */
/* Vista Esecutiva "Colpo d'Occhio Direzione" (Roberto)               */
/* ------------------------------------------------------------------ */

export type ExecutiveTrendDirection = "crescita" | "calo" | "stabile";

export interface ExecutiveLocationMetrics {
  total: number;
  confirmed: number;
  options: number;
  weddingTotal: number;
  weddingConfirmed: number;
  weddingOptions: number;
}

export interface ExecutiveYearPoint {
  year: number;
  isCurrent: boolean;
  isFuture: boolean;
  total: number;
  confirmed: number;
  options: number;
  weddingTotal: number;
  weddingConfirmed: number;
  weddingOptions: number;
  genericPrivateCount: number;
  classifiedCount: number;
  tda: ExecutiveLocationMetrics;
  pagodina: ExecutiveLocationMetrics;
  yoyDeltaWeddingPct: number | null;
  yoyDeltaTotalPct: number | null;
}

export interface ExecutiveMonthlyPaceBucket {
  mese: string;
  meseShort: string;
  meseNum: number;
  prevTotal: number;
  currTotal: number;
  nextTotal: number;
  prevWedding: number;
  currWedding: number;
  nextWedding: number;
}

export interface ExecutiveSummary {
  currentYear: number;
  prevYear: number;
  nextYear: number;
  weddingsYoY: {
    current: number;
    prev: number;
    currentConfirmed: number;
    currentOptions: number;
    delta: number;
    deltaPct: number | null;
    trend: ExecutiveTrendDirection;
  };
  eventsYoY: {
    current: number;
    prev: number;
    currentConfirmed: number;
    currentOptions: number;
    delta: number;
    deltaPct: number | null;
    trend: ExecutiveTrendDirection;
    tdaCurrent: number;
    pagodinaCurrent: number;
  };
  futureOutlook: {
    nextYear: number;
    nextYearWeddings: number;
    nextYearWeddingsConfirmed: number;
    nextYearWeddingsOptions: number;
    nextYearTotal: number;
    nextYearConfirmed: number;
    nextYearOptions: number;
    pctOfCurrentYearWeddings: number | null;
    beyondNextYearWeddings: number;
    beyondNextYearTotal: number;
    totalFutureWeddings: number;
    totalFutureEvents: number;
  };
  yearlySeries: ExecutiveYearPoint[];
  monthlyPace: {
    prevYear: number;
    currentYear: number;
    nextYear: number;
    months: ExecutiveMonthlyPaceBucket[];
  };
}

export interface CategoryMixSlice {
  key: string;
  categoryFilterKey: string;
  label: string;
  count: number;
  confirmed: number;
  options: number;
  pct: number;
  color: string;
}

export function computeExecutiveSummary(bundle: RealStatisticsBundle): ExecutiveSummary {
  const currentYear = Number(bundle.referenceDateIso?.slice(0, 4)) || 2026;
  const prevYear = currentYear - 1;
  const nextYear = currentYear + 1;

  const commercial = (bundle.events || []).filter((e) => !e.isAmici);
  const years = (bundle.anniDisponibili || [])
    .filter((y) => y >= 2013)
    .sort((a, b) => a - b);
  const effectiveYears = years.length > 0 ? years : [prevYear, currentYear, nextYear];

  const summarizeSubset = (list: StatEventRow[]): ExecutiveLocationMetrics => {
    const wed = list.filter((e) => e.category === "wedding");
    return {
      total: list.length,
      confirmed: list.filter((e) => !e.isVerbalOption).length,
      options: list.filter((e) => e.isVerbalOption).length,
      weddingTotal: wed.length,
      weddingConfirmed: wed.filter((e) => !e.isVerbalOption).length,
      weddingOptions: wed.filter((e) => e.isVerbalOption).length,
    };
  };

  const yearlySeries: ExecutiveYearPoint[] = effectiveYears.map((year) => {
    const list = commercial.filter((e) => e.year === year);
    const allStats = summarizeSubset(list);
    const tdaStats = summarizeSubset(list.filter((e) => e.location !== "villa_pagodina"));
    const pagodinaStats = summarizeSubset(list.filter((e) => e.location === "villa_pagodina"));
    const genericPrivateCount = list.filter((e) => e.category === "privato").length;

    return {
      year,
      isCurrent: year === currentYear,
      isFuture: year > currentYear,
      ...allStats,
      genericPrivateCount,
      classifiedCount: allStats.total - genericPrivateCount,
      tda: tdaStats,
      pagodina: pagodinaStats,
      yoyDeltaWeddingPct: null,
      yoyDeltaTotalPct: null,
    };
  });

  for (let i = 1; i < yearlySeries.length; i++) {
    const cur = yearlySeries[i];
    const prev = yearlySeries[i - 1];
    // Confronti YoY percentuali significativi sugli anni completi/correnti (storico completo dal 2013)
    if (!cur.isFuture && cur.year === prev.year + 1 && prev.year >= 2013) {
      if (prev.weddingTotal > 0) {
        cur.yoyDeltaWeddingPct =
          Math.round(((cur.weddingTotal - prev.weddingTotal) / prev.weddingTotal) * 1000) / 10;
      }
      if (prev.total > 0) {
        cur.yoyDeltaTotalPct = Math.round(((cur.total - prev.total) / prev.total) * 1000) / 10;
      }
    }
  }

  const curPoint = yearlySeries.find((y) => y.year === currentYear);
  const prevPoint = yearlySeries.find((y) => y.year === prevYear);
  const nextPoint = yearlySeries.find((y) => y.year === nextYear);
  const beyondPoints = yearlySeries.filter((y) => y.year > nextYear);

  const curWed = curPoint?.weddingTotal || 0;
  const prevWed = prevPoint?.weddingTotal || 0;
  const wedDelta = curWed - prevWed;
  const wedDeltaPct = prevWed > 0 ? Math.round((wedDelta / prevWed) * 1000) / 10 : null;

  const curTot = curPoint?.total || 0;
  const prevTot = prevPoint?.total || 0;
  const totDelta = curTot - prevTot;
  const totDeltaPct = prevTot > 0 ? Math.round((totDelta / prevTot) * 1000) / 10 : null;

  const nextWed = nextPoint?.weddingTotal || 0;
  const nextTot = nextPoint?.total || 0;
  const beyondWed = beyondPoints.reduce((acc, p) => acc + p.weddingTotal, 0);
  const beyondTot = beyondPoints.reduce((acc, p) => acc + p.total, 0);

  const monthlyPaceMonths: ExecutiveMonthlyPaceBucket[] = NOMI_MESI_IT.map((mese, idx) => {
    const mNum = idx + 1;
    const prevList = commercial.filter((e) => e.year === prevYear && e.month === mNum);
    const currList = commercial.filter((e) => e.year === currentYear && e.month === mNum);
    const nextList = commercial.filter((e) => e.year === nextYear && e.month === mNum);
    return {
      mese,
      meseShort: mese.slice(0, 3),
      meseNum: mNum,
      prevTotal: prevList.length,
      currTotal: currList.length,
      nextTotal: nextList.length,
      prevWedding: prevList.filter((e) => e.category === "wedding").length,
      currWedding: currList.filter((e) => e.category === "wedding").length,
      nextWedding: nextList.filter((e) => e.category === "wedding").length,
    };
  });

  const dirOf = (delta: number): ExecutiveTrendDirection =>
    delta > 0 ? "crescita" : delta < 0 ? "calo" : "stabile";

  return {
    currentYear,
    prevYear,
    nextYear,
    weddingsYoY: {
      current: curWed,
      prev: prevWed,
      currentConfirmed: curPoint?.weddingConfirmed || 0,
      currentOptions: curPoint?.weddingOptions || 0,
      delta: wedDelta,
      deltaPct: wedDeltaPct,
      trend: dirOf(wedDelta),
    },
    eventsYoY: {
      current: curTot,
      prev: prevTot,
      currentConfirmed: curPoint?.confirmed || 0,
      currentOptions: curPoint?.options || 0,
      delta: totDelta,
      deltaPct: totDeltaPct,
      trend: dirOf(totDelta),
      tdaCurrent: curPoint?.tda.total || 0,
      pagodinaCurrent: curPoint?.pagodina.total || 0,
    },
    futureOutlook: {
      nextYear,
      nextYearWeddings: nextWed,
      nextYearWeddingsConfirmed: nextPoint?.weddingConfirmed || 0,
      nextYearWeddingsOptions: nextPoint?.weddingOptions || 0,
      nextYearTotal: nextTot,
      nextYearConfirmed: nextPoint?.confirmed || 0,
      nextYearOptions: nextPoint?.options || 0,
      pctOfCurrentYearWeddings:
        curWed > 0 ? Math.round((nextWed / curWed) * 1000) / 10 : null,
      beyondNextYearWeddings: beyondWed,
      beyondNextYearTotal: beyondTot,
      totalFutureWeddings: nextWed + beyondWed,
      totalFutureEvents: nextTot + beyondTot,
    },
    yearlySeries,
    monthlyPace: {
      prevYear,
      currentYear,
      nextYear,
      months: monthlyPaceMonths,
    },
  };
}

export function computeCategoryMix(
  events: StatEventRow[],
  year: number | "all",
  locationFilter: "all" | "tda" | "pagodina" = "all"
): {
  total: number;
  classifiedTotal: number;
  genericPrivateTotal: number;
  slices: CategoryMixSlice[];
} {
  const scoped = (events || []).filter((e) => {
    if (e.isAmici) return false;
    if (year !== "all" && e.year !== year) return false;
    if (locationFilter === "tda" && e.location === "villa_pagodina") return false;
    if (locationFilter === "pagodina" && e.location !== "villa_pagodina") return false;
    return true;
  });

  const defs: Array<{
    key: string;
    categoryFilterKey: string;
    label: string;
    color: string;
    match: (cat: StatCategoryKey) => boolean;
  }> = [
    { key: "wedding", categoryFilterKey: "wedding", label: "💍 Matrimoni", color: "#e58c2c", match: (c) => c === "wedding" },
    { key: "battesimo", categoryFilterKey: "battesimo", label: "👶 Battesimi", color: "#0284c7", match: (c) => c === "battesimo" },
    { key: "comunione", categoryFilterKey: "comunione", label: "🕊️ Comunioni", color: "#16a34a", match: (c) => c === "comunione" },
    { key: "diciottesimo", categoryFilterKey: "diciottesimo", label: "🎂 18 Anni", color: "#9333ea", match: (c) => c === "diciottesimo" },
    { key: "laurea", categoryFilterKey: "laurea", label: "🎓 Lauree", color: "#dc2626", match: (c) => c === "laurea" },
    {
      key: "feste_corporate",
      categoryFilterKey: "feste_private",
      label: "🎉 Compleanni, Anniv. & Corp.",
      color: "#d97706",
      match: (c) => c === "compleanno" || c === "anniversario" || c === "corporate",
    },
    {
      key: "privato",
      categoryFilterKey: "privato",
      label: "✨ Eventi generici privati",
      color: "#94a3b8",
      match: (c) => c === "privato",
    },
  ];

  const total = scoped.length;
  const slices: CategoryMixSlice[] = defs
    .map((d) => {
      const matches = scoped.filter((e) => d.match(e.category));
      return {
        key: d.key,
        categoryFilterKey: d.categoryFilterKey,
        label: d.label,
        count: matches.length,
        confirmed: matches.filter((e) => !e.isVerbalOption).length,
        options: matches.filter((e) => e.isVerbalOption).length,
        pct: total > 0 ? Math.round((matches.length / total) * 1000) / 10 : 0,
        color: d.color,
      };
    })
    .filter((s) => s.count > 0);

  const genericPrivateTotal = slices.find((s) => s.key === "privato")?.count || 0;
  return {
    total,
    classifiedTotal: total - genericPrivateTotal,
    genericPrivateTotal,
    slices,
  };
}
