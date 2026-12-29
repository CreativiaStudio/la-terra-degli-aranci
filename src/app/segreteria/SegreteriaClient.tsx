"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import type { Appointment, AppointmentPreferences, QuickCalendarOptionLocal } from "@/lib/localDb";
import type { CalendarioPagePayload } from "@/lib/calendarioLoader";
import CalendarioClient from "@/app/admin/calendario/CalendarioClient";
import {
  saveAppointmentPreferencesAction,
  updateAppointmentStatoAction,
  updateAppointmentDetailsAction,
  toggleAppointmentTourServiceAction,
  type AppointmentPreferencesInput,
} from "./actions";

/* ------------------------------------------------------------------ */
/* Props                                                               */
/* ------------------------------------------------------------------ */

interface ReservationLite {
  quoteId: string;
  date: string;
  turno?: string;
  tipo: "esclusiva" | "semi_esclusiva";
  spazi: string[];
  source: string;
}

interface SegreteriaClientProps {
  initialAppointments: Appointment[];
  initialReservations: ReservationLite[];
  calendarData: CalendarioPagePayload;
  initialTab?: TabId;
  initialFocusAppointmentId?: string;
  initialFocusClientId?: string;
  initialCalendarDate?: string;
  currentStaffName?: string;
}

function resolveFocusedAppointment(
  appointments: Appointment[],
  appointmentId?: string,
  clientId?: string
): Appointment | null {
  if (appointmentId) {
    const exact = appointments.find((a) => a.id === appointmentId);
    if (exact) return exact;
  }
  if (clientId) {
    const byClient = appointments.find((a) => a.client_id === clientId);
    if (byClient) return byClient;
  }
  return null;
}

type CategoriaFilter = "tutti" | "wedding" | "privato";
type FocusRange = "oggi" | "domani" | "dopodomani" | "settimana" | "giorno" | "tutti";
type LocationScope = "tutte" | "tda" | "pagodina";
type TabId = "calendar" | "agenda" | "tour";

/* ------------------------------------------------------------------ */
/* Opzioni modale Preferenze (tocco rapido)                            */
/* ------------------------------------------------------------------ */

const STILI_OPZIONI = [
  "Botanico Chic & Agrumi",
  "Romantico & Lucine Calde",
  "Minimal Moderno",
  "Country Rustico",
  "Luxury Glamour",
];

const SPAZI_OPZIONI = [
  "Agrumeto Storico",
  "Giardino delle Promesse",
  "Sala Tufo",
  "Sala Bianca",
  "Terrazza Taglio Torta",
  "After Party Lounge",
];

const CERIMONIA_OPZIONI = ["Rito Simbolico in Location", "Cerimonia in Chiesa", "Solo Ricevimento"];

const SERVIZI_OPZIONI = [
  "Open Bar Illimitato",
  "Graffette Calde",
  "Fontane Luminose Fredde",
  "Musica Live Buffet",
  "DJ Set Dopocena",
  "Carretto Gelato",
  "Angolo Sigari & Rum",
  "Animazione Bimbi",
];

/* ------------------------------------------------------------------ */
/* Tour Fotografico Servizi — spazi struttura + servizi esclusivi TDA  */
/* ------------------------------------------------------------------ */

type TourCategory = "spazi" | "gastronomia" | "scenografie" | "rito" | "openbar" | "musica";

interface TourItem {
  id: string;
  name: string;
  category: TourCategory;
  moment: string;
  description: string;
  gallery: string[];
  isVenue?: boolean;
}

const TOUR_CATEGORIES: { key: TourCategory | "tutti"; label: string }[] = [
  { key: "tutti", label: "🌟 Tutti" },
  { key: "spazi", label: "🏛️ Spazi Struttura" },
  { key: "gastronomia", label: "🍽️ Gastronomia & Angoli" },
  { key: "scenografie", label: "✨ Scenografie & Fuochi" },
  { key: "rito", label: "💍 Rito Civile" },
  { key: "openbar", label: "🍹 Open Bar & Party" },
  { key: "musica", label: "🎵 Musica & Luci" },
];

const PB = "/media/project-builder";

function galleryOf(...names: string[]): string[] {
  return names.map((n) => `${PB}/${n}`);
}

/**
 * Catalogo del Tour Fotografico Servizi: i 6 spazi della struttura + i servizi
 * più amati ed emozionanti del catalogo TDA, con foto HD e gallerie.
 */
const TOUR_ITEMS: TourItem[] = [
  /* ---------------------------- Spazi ---------------------------- */
  {
    id: "agrumeto",
    name: "L'Agrumeto Storico",
    category: "spazi",
    isVenue: true,
    moment: "Accoglienza & Gran Buffet di Benvenuto",
    description:
      "Oasi botanica centenaria immersa nel profumo delle zagare e degli aranci secolari di Napoli, con isole gastronomiche dal vivo.",
    gallery: galleryOf("agrumeto_hero.jpg", "agrumeto_1.jpg", "agrumeto_2.jpg", "agrumeto_3.jpg"),
  },
  {
    id: "giardino_promesse",
    name: "Il Giardino delle Promesse",
    category: "spazi",
    isVenue: true,
    moment: "Rito Civile & Cerimonia Simbolica",
    description:
      "Spazio romantico all'aperto affacciato sul panorama verde della collina, con passerella in corteccia e arco botanico.",
    gallery: galleryOf("giardino_promesse_hero.jpg", "giardino_promesse_1.jpg", "giardino_promesse_2.jpg", "giardino_promesse_3.jpg"),
  },
  {
    id: "sala_tufo",
    name: "La Sala Tufo",
    category: "spazi",
    isVenue: true,
    moment: "Banchetto & Cena di Gala",
    description:
      "Le storiche pareti in tufo napoletano a vista custodiscono l'atmosfera più intima ed elegante per il pranzo o la cena seduta.",
    gallery: galleryOf("sala_tufo_hero.jpg", "sala_tufo_1.jpg", "sala_tufo_2.jpg", "sala_tufo_3.jpg"),
  },
  {
    id: "sala_bianca",
    name: "La Sala Bianca",
    category: "spazi",
    isVenue: true,
    moment: "Ricevimento Panoramico & Luce Naturale",
    description:
      "Ampie vetrate continue che affacciano sul parco, pavimento in cotto chiaro e design luminoso contemporaneo.",
    gallery: galleryOf("sala_bianca_hero.jpg", "sala_bianca_1.jpg", "sala_bianca_2.jpg", "sala_bianca_3.jpg"),
  },
  {
    id: "taglio_torta",
    name: "La Terrazza del Taglio Torta",
    category: "spazi",
    isVenue: true,
    moment: "Il Momento Clou Sotto le Stelle",
    description:
      "La terrazza panoramica all'imbrunire, con scenografia di luci architetturali, fontane luminose fredde e gran buffet dolci.",
    gallery: galleryOf("taglio_torta_hero.jpg", "taglio_torta_1.jpg", "taglio_torta_2.jpg", "taglio_torta_3.jpg"),
  },
  {
    id: "after_party",
    name: "L'After Party & Lounge",
    category: "spazi",
    isVenue: true,
    moment: "Musica, DJ Set & Dopocena",
    description:
      "Area dopocena per ballare fino a tarda notte con open bar, lounge esterna e l'iconico carretto delle graffette calde.",
    gallery: galleryOf("after_party_hero.jpg", "after_party_1.jpg", "after_party_2.jpg", "after_party_3.jpg"),
  },

  /* ------------------------ Gastronomia ------------------------- */
  {
    id: "angolo_mozzarella",
    name: "Angolo Mozzarella Live (Show Cooking)",
    category: "gastronomia",
    moment: "Gran Buffet di Benvenuto in Agrumeto",
    description:
      "Il casaro prepara dal vivo mozzarelle e trecce filate davanti agli ospiti, tra degustazioni calde e profumo di latte.",
    gallery: galleryOf("agrumeto_hero.jpg", "agrumeto_2.jpg", "agrumeto_3.jpg"),
  },
  {
    id: "angolo_spritz",
    name: "Angolo Spritz & Cocktail Bar d'Accoglienza",
    category: "gastronomia",
    moment: "Welcome Drink in Giardino",
    description:
      "Barman dedicati servono Spritz, cocktail d'autore e analcolici freschi durante l'accoglienza degli invitati.",
    gallery: galleryOf("agrumeto_1.jpg", "agrumeto_2.jpg", "giardino_promesse_3.jpg"),
  },
  {
    id: "champagneria",
    name: "Champagneria & Bollicine d'Élite",
    category: "gastronomia",
    moment: "Aperitivo & Taglio Torta",
    description:
      "Angolo di bollicine d'élite con calici serviti al momento, ideale per brindisi eleganti e per il taglio della torta.",
    gallery: galleryOf("taglio_torta_1.jpg", "sala_bianca_hero.jpg", "agrumeto_1.jpg"),
  },
  {
    id: "carretto_gelato",
    name: "Carretto dei Gelati Artigianali Napoletani",
    category: "gastronomia",
    moment: "Buffet Dolci & Pomeriggio estivo",
    description:
      "Il classico carretto napoletano con gelati artigianali, granite e coni preparati al momento davanti agli ospiti.",
    gallery: galleryOf("sala_bianca_1.jpg", "sala_bianca_2.jpg", "agrumeto_3.jpg"),
  },
  {
    id: "carretto_graffette",
    name: "Carretto delle Graffette Calde al Momento",
    category: "gastronomia",
    moment: "Taglio Torta / After Party",
    description:
      "Graffette calde fritte a vista, cosparse di zucchero e cannella: il dolce profumo che conquista gli invitati a fine serata.",
    gallery: galleryOf("after_party_1.jpg", "after_party_2.jpg", "taglio_torta_1.jpg"),
  },
  {
    id: "angolo_sigari",
    name: "Angolo Sigari Cubani, Rum Pregiati & Cioccolato",
    category: "gastronomia",
    moment: "Dopocena & Relax",
    description:
      "Lounge dopocena dedicata agli appassionati: sigari cubani, selezione di rum pregiati e praline di cioccolato.",
    gallery: galleryOf("after_party_2.jpg", "sala_tufo_2.jpg", "after_party_hero.jpg"),
  },
  {
    id: "angolo_sushi",
    name: "Angolo Sushi & Crudi di Mare",
    category: "gastronomia",
    moment: "Isole gastronomiche in Agrumeto",
    description:
      "Sushi, sashimi e crudi di mare freschissimi preparati al momento da sushi man dedicati, serviti su isole scenografiche.",
    gallery: galleryOf("agrumeto_2.jpg", "agrumeto_hero.jpg", "agrumeto_1.jpg"),
  },
  {
    id: "angolo_fritti",
    name: "Angolo Fritti Caldi Napoletani in Cartoccio",
    category: "gastronomia",
    moment: "Gran Buffet in Agrumeto",
    description:
      "Frittatina, crocchè, zeppoline e fritti di mare serviti caldi in cartoccio, il sapore autentico di Napoli.",
    gallery: galleryOf("agrumeto_3.jpg", "agrumeto_1.jpg", "giardino_promesse_1.jpg"),
  },

  /* ------------------------ Scenografie ------------------------- */
  {
    id: "fuochi_freddi",
    name: "Fuochi Freddi & Fontane Luminose",
    category: "scenografie",
    moment: "Taglio Torta sotto le stelle",
    description:
      "Scintille fredde pirotecniche e fontane luminose scenografiche che incorniciano il momento del taglio della torta.",
    gallery: galleryOf("taglio_torta_hero.jpg", "taglio_torta_2.jpg", "after_party_3.jpg"),
  },
  {
    id: "tensostruttura",
    name: "Tensostruttura Panoramica Giardino",
    category: "scenografie",
    moment: "Piano B di lusso e copertura totale",
    description:
      "Tensostruttura trasparente con chiusura superiore e laterale riscaldata: eleganza e comfort con qualsiasi meteo.",
    gallery: galleryOf("giardino_promesse_hero.jpg", "agrumeto_hero.jpg", "sala_bianca_hero.jpg"),
  },
  {
    id: "spot_giardino",
    name: "Spot Colorati & Cielo Stellato di Lucine in Giardino",
    category: "scenografie",
    moment: "Atmosfera serale romantica",
    description:
      "Giochi di luce colorata e un cielo di lucine calde avvolgono il giardino, creando un'atmosfera fiabesca e romantica.",
    gallery: galleryOf("giardino_promesse_2.jpg", "agrumeto_2.jpg", "giardino_promesse_3.jpg"),
  },

  /* ---------------------------- Rito ---------------------------- */
  {
    id: "rito_civile",
    name: "Rito Civile in Villa nel Giardino delle Promesse",
    category: "rito",
    moment: "Cerimonia con passerella e arco floreale",
    description:
      "Cerimonia civile o simbolica in villa, con passerella, arco floreale e allestimento scenografico nel Giardino delle Promesse.",
    gallery: galleryOf("giardino_promesse_hero.jpg", "giardino_promesse_1.jpg", "giardino_promesse_2.jpg", "giardino_promesse_3.jpg"),
  },

  /* -------------------------- Open Bar -------------------------- */
  {
    id: "after_party_openbar",
    name: "After Party in Sala Tufo con Open Bar Illimitato",
    category: "openbar",
    moment: "Notte fonda con cocktail internazionali e barman",
    description:
      "Dopo la cena, la Sala Tufo si trasforma: open bar illimitato, barman professionisti e cocktail internazionali fino a notte.",
    gallery: galleryOf("after_party_hero.jpg", "sala_tufo_hero.jpg", "after_party_3.jpg"),
  },
  {
    id: "animazione_bimbi",
    name: "Animazione Bambini con Area Giochi Riservata",
    category: "openbar",
    moment: "Per tutto l'evento con animatori dedicati",
    description:
      "Spazio giochi riservato e animatori dedicati intrattengono i più piccoli, così gli adulti godono appieno della festa.",
    gallery: galleryOf("sala_bianca_2.jpg", "agrumeto_1.jpg", "giardino_promesse_1.jpg"),
  },

  /* ------------------------- Musica & Luci ---------------------- */
  {
    id: "illuminazione_dance",
    name: "Illuminazione Dance Floor, Teste Mobili & Sfera a Specchi",
    category: "musica",
    moment: "Dopocena danzante",
    description:
      "Impianto luci professionali con teste mobili, sfera a specchi e scenografie luminose per una pista da ballo da sogno.",
    gallery: galleryOf("after_party_3.jpg", "after_party_1.jpg", "sala_tufo_3.jpg"),
  },
  {
    id: "service_musica",
    name: "Service Musica Live con Fonico & Band",
    category: "musica",
    moment: "Musica d'atmosfera durante il banchetto",
    description:
      "Fonico dedicato e postazione per band live: colonna sonora dal vivo che accompagna il banchetto e la festa.",
    gallery: galleryOf("sala_tufo_1.jpg", "sala_tufo_2.jpg", "after_party_1.jpg"),
  },
];

/* ------------------------------------------------------------------ */
/* Helper puri                                                         */
/* ------------------------------------------------------------------ */

const GIORNI = ["Dom", "Lun", "Mar", "Mer", "Gio", "Ven", "Sab"];

function toIsoDate(date: Date): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "Europe/Rome",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(date);
  } catch {
    const y = date.getUTCFullYear();
    const m = String(date.getUTCMonth() + 1).padStart(2, "0");
    const d = String(date.getUTCDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
}

function addDays(iso: string, days: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  const date = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Etichetta breve con giorno della settimana: 'Gio 08/10'. */
function formatDataBreve(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return "Data da definire";
  const dow = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0)).getUTCDay();
  return `${GIORNI[dow]} ${m[3]}/${m[2]}`;
}

/** Etichetta estesa in italiano: 'giovedì 8 ottobre 2026'. */
function formatDataLunga(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return "Data da definire";
  const date = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0));
  return date.toLocaleDateString("it-IT", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Europe/Rome",
  });
}

/** Etichetta di una data candidata: 'Sabato 17/07/2027'. */
function formatDataCandidata(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  const date = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0));
  const wd = date.toLocaleDateString("it-IT", { weekday: "long", timeZone: "Europe/Rome" });
  const cap = wd.charAt(0).toUpperCase() + wd.slice(1);
  return `${cap} ${m[3]}/${m[2]}/${m[1]}`;
}

/* ------------------------------------------------------------------ */
/* Disponibilità location — calcolo puro e deterministico              */
/* ------------------------------------------------------------------ */

type DayStatus = "libero" | "opzionato" | "semi" | "occupato";

interface DayAvailability {
  status: DayStatus;
  pranzoOccupato: boolean;
  cenaOccupato: boolean;
  label: string;
  color: string;
  bg: string;
  border: string;
}

const STATUS_META: Record<DayStatus, { label: string; color: string; bg: string; border: string }> = {
  libero: { label: "Villa Libera", color: "#166534", bg: "#dcfce7", border: "#86efac" },
  opzionato: { label: "Opzione 7 giorni", color: "#92400e", bg: "#fef3c7", border: "#fcd34d" },
  semi: { label: "Parzialmente occupata", color: "#92400e", bg: "#fef3c7", border: "#fbbf24" },
  occupato: { label: "Occupata · Matrimonio/Evento", color: "#991b1b", bg: "#fee2e2", border: "#fca5a5" },
};

function turnoIsPranzo(t?: string): boolean {
  const v = String(t ?? "").toLowerCase();
  return v === "" || v === "pranzo" || v === "entrambi";
}

function turnoIsCena(t?: string): boolean {
  const v = String(t ?? "").toLowerCase();
  return v === "" || v === "cena" || v === "entrambi";
}

/**
 * Calcola lo stato di disponibilità di un giorno incrociando le prenotazioni
 * attive (contratti/preventivi) con le opzioni rapide da calendario.
 *
 * Precedenza: esclusiva (🔴) > semi-esclusiva nel turno (🟡) > opzione 7gg (🟡) > libero (🟢).
 */
function computeDayAvailability(
  iso: string,
  reservations: ReservationLite[],
  quickOptions: QuickCalendarOptionLocal[]
): DayAvailability {
  const optionIds = new Set(
    quickOptions.map((o) => String(o.quoteId || "").toLowerCase()).filter(Boolean)
  );
  const isOption = (r: ReservationLite): boolean => {
    const q = String(r.quoteId || "").toLowerCase();
    if (!q) return false;
    if (optionIds.has(q)) return true;
    return Array.from(optionIds).some((id) => id.startsWith(q) || q.startsWith(id));
  };

  const sameDay = reservations.filter((r) => r.date === iso);
  const booked = sameDay.filter((r) => !isOption(r));
  const exclusive = booked.some((r) => r.tipo === "esclusiva");
  const semis = booked.filter((r) => r.tipo === "semi_esclusiva");
  const pranzoOccupato = semis.some((r) => turnoIsPranzo(r.turno));
  const cenaOccupato = semis.some((r) => turnoIsCena(r.turno));
  const hasOption =
    quickOptions.some((o) => o.data_evento === iso && !o.scaduta) ||
    sameDay.some((r) => isOption(r));

  let status: DayStatus = "libero";
  if (exclusive) status = "occupato";
  else if (pranzoOccupato || cenaOccupato) status = "semi";
  else if (hasOption) status = "opzionato";

  const base = STATUS_META[status];
  let label = base.label;
  if (status === "semi") {
    if (pranzoOccupato && cenaOccupato) label = "Occupata (pranzo e cena)";
    else if (pranzoOccupato) label = "Pranzo impegnato · cena libera";
    else label = "Cena impegnata · pranzo libero";
  }

  return {
    status,
    pranzoOccupato,
    cenaOccupato,
    label,
    color: base.color,
    bg: base.bg,
    border: base.border,
  };
}

/* ------------------------------------------------------------------ */
/* Calendario — utilità mese                                           */
/* ------------------------------------------------------------------ */

const MESI_IT = [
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
];

const GIORNI_SETTIMANA = ["Lun", "Mar", "Mer", "Gio", "Ven", "Sab", "Dom"];

interface YearMonth {
  year: number;
  /** Mese 0-11 (convenzione JavaScript). */
  month: number;
}

function ymKey(ym: YearMonth): string {
  return `${ym.year}-${String(ym.month + 1).padStart(2, "0")}`;
}

/** Interpreta 'YYYY-MM' oppure 'Luglio 2027' e restituisce anno+mese. */
function parseMese(value?: string | null): YearMonth | null {
  const s = String(value ?? "").trim();
  if (!s) return null;

  const iso = /^(\d{4})-(\d{1,2})\b/.exec(s);
  if (iso) {
    const m = Number(iso[2]);
    if (m >= 1 && m <= 12) return { year: Number(iso[1]), month: m - 1 };
  }

  const norm = normalize(s);
  const idx = MESI_IT.findIndex((m) => norm.includes(normalize(m)));
  if (idx >= 0) {
    const yearMatch = /\b(\d{4}|\d{2})\b/.exec(s);
    const year = yearMatch
      ? Number(yearMatch[1].length === 2 ? `20${yearMatch[1]}` : yearMatch[1])
      : NaN;
    if (Number.isFinite(year)) return { year, month: idx };
  }

  return null;
}

function addMonths(ym: YearMonth, delta: number): YearMonth {
  const total = ym.year * 12 + ym.month + delta;
  return { year: Math.floor(total / 12), month: ((total % 12) + 12) % 12 };
}

function monthLabel(ym: YearMonth): string {
  return `${MESI_IT[ym.month]} ${ym.year}`;
}

/** Griglia del mese (settimane Lunedì→Domenica): date ISO `YYYY-MM-DD` o `null`. */
function buildMonthGrid(ym: YearMonth): (string | null)[] {
  const first = new Date(ym.year, ym.month, 1);
  const offset = (first.getDay() + 6) % 7; // Lunedì = 0
  const daysInMonth = new Date(ym.year, ym.month + 1, 0).getDate();
  const cells: (string | null)[] = [];
  for (let i = 0; i < offset; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) {
    cells.push(toIsoDate(new Date(ym.year, ym.month, d)));
  }
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

function whatsappNumber(raw: string): string {
  let digits = String(raw || "").replace(/[^\d+]/g, "");
  if (digits.startsWith("+")) digits = digits.slice(1);
  else if (digits.startsWith("00")) digits = digits.slice(2);
  else if (digits.length >= 9 && digits.length <= 10 && digits.startsWith("3")) digits = `39${digits}`;
  return digits.replace(/\D/g, "");
}

function normalize(value: unknown): string {
  return String(value ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function fullName(a: Appointment): string {
  const n = String(a.nome || "").trim();
  const c = String(a.cognome || "").trim();
  if (n && c && n.toLowerCase().endsWith(c.toLowerCase())) return n;
  return [n, c].filter(Boolean).join(" ").trim() || "Cliente";
}

function partnerName(a: Appointment): string {
  return [a.partnerNome, a.partnerCognome].filter(Boolean).join(" ").trim();
}

function displayName(a: Appointment): string {
  const nome = fullName(a);
  const partner = partnerName(a);
  if (a.tipo === "wedding" && partner) return `${nome} & ${partner}`;
  return nome;
}

function buildHaystack(a: Appointment): string {
  return normalize(
    [
      a.nome,
      a.cognome,
      fullName(a),
      a.partnerNome,
      a.partnerCognome,
      partnerName(a),
      a.telefono,
      String(a.telefono).replace(/\D/g, ""),
      a.email,
      a.dataEventoPresunta,
      a.note,
    ].join(" | ")
  );
}

function hasPreferences(a: Appointment): boolean {
  const p = a.preferenze;
  if (!p) return false;
  return Boolean(
    p.stileMood ||
      p.tipoCerimonia ||
      p.musicaNote ||
      p.celiaciNote ||
      p.noteGenerali ||
      (Array.isArray(p.spaziSelezionati) && p.spaziSelezionati.length > 0) ||
      (Array.isArray(p.serviziInteresse) && p.serviziInteresse.length > 0) ||
      (Array.isArray(p.preferenzeServizi) && p.preferenzeServizi.length > 0) ||
      (Array.isArray(p.dateCandidate) && p.dateCandidate.length > 0)
  );
}

const INTERESSE_LABEL: Record<Appointment["interesse"], string> = {
  esclusiva: "Esclusiva Location",
  semi_esclusiva: "Semi-Esclusività",
  sala_bianca: "Semi-Esclusività Sala Bianca",
  sala_tufo: "Semi-Esclusività Sala Tufo",
  da_definire: "Formula da consigliare",
};

const STATO_LABEL: Record<Appointment["stato"], string> = {
  da_confermare: "🟡 Da confermare",
  confermato: "🟢 Confermato",
  effettuato: "🟣 Effettuato",
  annullato: "⚪ Annullato",
};

const STATO_STYLE: Record<Appointment["stato"], CSSProperties> = {
  da_confermare: { background: "#fef3c7", color: "#92400e", border: "1px solid #fcd34d" },
  confermato: { background: "#dcfce7", color: "#166534", border: "1px solid #86efac" },
  effettuato: { background: "#ede9fe", color: "#5b21b6", border: "1px solid #c4b5fd" },
  annullato: { background: "#f0eee9", color: "#6a6764", border: "1px solid #dbd6cd" },
};

const cardStyle: CSSProperties = {
  background: "#fff",
  border: "1px solid #efe7db",
  borderRadius: "18px",
  boxShadow: "0 10px 30px rgba(0,0,0,0.04)",
};

/* ------------------------------------------------------------------ */
/* Componente principale                                               */
/* ------------------------------------------------------------------ */

export default function SegreteriaClient({
  initialAppointments,
  initialReservations,
  calendarData,
  initialTab,
  initialFocusAppointmentId,
  initialFocusClientId,
  initialCalendarDate,
  currentStaffName,
}: SegreteriaClientProps) {
  const initialMatchedFocus = resolveFocusedAppointment(
    initialAppointments,
    initialFocusAppointmentId,
    initialFocusClientId
  );
  const [list, setList] = useState<Appointment[]>(initialAppointments);
  const reservations = initialReservations;
  const quickOptions = calendarData.quickOptions;
  const [focusedAppointmentId, setFocusedAppointmentId] = useState<string | null>(
    initialMatchedFocus?.id ?? null
  );
  const [focusMissingDismissed, setFocusMissingDismissed] = useState(false);
  const [calendarFocusDate, setCalendarFocusDate] = useState<string | null>(
    initialCalendarDate || initialMatchedFocus?.dataAppuntamento || null
  );
  const [activeTab, setActiveTab] = useState<TabId>(
    initialTab || (initialMatchedFocus ? "agenda" : "calendar")
  );
  const [categoria, setCategoria] = useState<CategoriaFilter>("tutti");
  const [focusRange, setFocusRange] = useState<FocusRange>("tutti");
  const todayIso = useMemo(() => toIsoDate(new Date()), []);
  const tomorrowIso = useMemo(() => addDays(todayIso, 1), [todayIso]);
  const dayAfterTomorrowIso = useMemo(() => addDays(todayIso, 2), [todayIso]);
  const weekEndIso = useMemo(() => addDays(todayIso, 7), [todayIso]);
  const [focusDate, setFocusDate] = useState<string>(todayIso);
  const [locationScope, setLocationScope] = useState<LocationScope>("tutte");
  const [query, setQuery] = useState("");
  const [visibleCount, setVisibleCount] = useState(25);
  const [editing, setEditing] = useState<Appointment | null>(null);
  const [detailsEditing, setDetailsEditing] = useState<Appointment | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  /** Visita attualmente "in corso" nel tour fotografico. */
  const [activeAppointmentId, setActiveAppointmentId] = useState<string | null>(
    initialMatchedFocus?.id ?? null
  );
  /** Chiave `${appointmentId}::${serviceTitle}` dell'assegnazione in corso. */
  const [tourPendingKey, setTourPendingKey] = useState<string | null>(null);

  const focusedAppointment = useMemo(
    () => (focusedAppointmentId ? list.find((a) => a.id === focusedAppointmentId) || null : null),
    [list, focusedAppointmentId]
  );
  const hasMissingFocus = Boolean(
    (initialFocusAppointmentId || initialFocusClientId) &&
      !focusedAppointment &&
      !focusMissingDismissed
  );

  const showFeedback = (tone: "ok" | "err", text: string) => {
    setFeedback({ tone, text });
    window.setTimeout(() => setFeedback(null), 4500);
  };

  const indexed = useMemo(() => list.map((a) => ({ a, hay: buildHaystack(a) })), [list]);

  // 1) Ricerca testuale (nome, telefono, email, note)
  const searched = useMemo(() => {
    const terms = normalize(query).split(/\s+/).filter(Boolean);
    if (terms.length === 0) return indexed.map(({ a }) => a);
    return indexed.filter(({ hay }) => terms.every((t) => hay.includes(t))).map(({ a }) => a);
  }, [indexed, query]);

  // Conteggi live per finestra temporale (dopo ricerca testuale e filtro location)
  const searchedByLoc = useMemo(() => {
    if (locationScope === "tutte") return searched;
    return searched.filter((a) => {
      const isPagodina = normalize(
        `${a.note || ""} ${a.preferenze?.noteGenerali || ""}`
      ).includes("pagodina");
      return locationScope === "pagodina" ? isPagodina : !isPagodina;
    });
  }, [searched, locationScope]);

  const rangeCounts = useMemo(() => {
    return {
      oggi: searchedByLoc.filter((a) => a.dataAppuntamento === todayIso).length,
      domani: searchedByLoc.filter((a) => a.dataAppuntamento === tomorrowIso).length,
      dopodomani: searchedByLoc.filter((a) => a.dataAppuntamento === dayAfterTomorrowIso).length,
      settimana: searchedByLoc.filter(
        (a) => Boolean(a.dataAppuntamento && a.dataAppuntamento >= todayIso && a.dataAppuntamento <= weekEndIso)
      ).length,
      tutti: searchedByLoc.length,
    };
  }, [searchedByLoc, todayIso, tomorrowIso, dayAfterTomorrowIso, weekEndIso]);

  // 2) Focus Giorno / Finestra temporale
  const preCategoria = useMemo(() => {
    return searchedByLoc.filter((a) => {
      const d = a.dataAppuntamento || "";
      if (focusRange === "oggi" && d !== todayIso) return false;
      if (focusRange === "domani" && d !== tomorrowIso) return false;
      if (focusRange === "dopodomani" && d !== dayAfterTomorrowIso) return false;
      if (focusRange === "settimana" && (!d || d < todayIso || d > weekEndIso)) return false;
      if (focusRange === "giorno" && d !== focusDate) return false;
      return true;
    });
  }, [searchedByLoc, focusRange, todayIso, tomorrowIso, dayAfterTomorrowIso, weekEndIso, focusDate]);

  const counts = useMemo(() => {
    const wedding = preCategoria.filter((a) => a.tipo === "wedding").length;
    return { tutti: preCategoria.length, wedding, privato: preCategoria.length - wedding };
  }, [preCategoria]);

  // 3) Categoria
  const filtered = useMemo(
    () => (categoria === "tutti" ? preCategoria : preCategoria.filter((a) => a.tipo === categoria)),
    [preCategoria, categoria]
  );

  // Ordine di lavoro: oggi+futuro in avanti, archivio passato in coda.
  const sorted = useMemo(() => {
    return filtered.slice().sort((a, b) => {
      const aPast = Boolean(a.dataAppuntamento && a.dataAppuntamento < todayIso);
      const bPast = Boolean(b.dataAppuntamento && b.dataAppuntamento < todayIso);
      if (aPast !== bPast) return aPast ? 1 : -1;
      const ka = `${a.dataAppuntamento} ${a.orarioAppuntamento}`;
      const kb = `${b.dataAppuntamento} ${b.orarioAppuntamento}`;
      const cmp = ka.localeCompare(kb);
      return aPast ? -cmp : cmp;
    });
  }, [filtered, todayIso]);

  // Raggruppamento giorno per giorno per la vista Focus Appuntamenti
  const groupedDays = useMemo(() => {
    const visible = sorted.slice(0, visibleCount);
    const groups: Array<{ dateKey: string; items: Appointment[] }> = [];
    const byKey = new Map<string, Appointment[]>();
    for (const item of visible) {
      const key = item.dataAppuntamento || "Senza data";
      let bucket = byKey.get(key);
      if (!bucket) {
        bucket = [];
        byKey.set(key, bucket);
        groups.push({ dateKey: key, items: bucket });
      }
      bucket.push(item);
    }
    return groups;
  }, [sorted, visibleCount]);

  const kpi = useMemo(() => {
    const wedding = list.filter((a) => a.tipo === "wedding").length;
    const privato = list.filter((a) => a.tipo === "privato").length;
    const oggi = list.filter((a) => a.dataAppuntamento === todayIso).length;
    return { oggi, wedding, privato, total: list.length };
  }, [list, todayIso]);

  const handleStatus = async (id: string, next: Appointment["stato"]) => {
    setPendingId(id);
    try {
      const res = await updateAppointmentStatoAction(id, next);
      if (res.success) {
        setList((prev) => prev.map((a) => (a.id === id ? { ...a, stato: next } : a)));
        showFeedback("ok", "Stato dell'appuntamento aggiornato.");
      } else {
        showFeedback("err", res.error || "Impossibile aggiornare lo stato.");
      }
    } finally {
      setPendingId(null);
    }
  };

  const handlePreferencesSaved = (appointmentId: string, preferenze: AppointmentPreferences) => {
    setList((prev) =>
      prev.map((a) => (a.id === appointmentId ? { ...a, preferenze } : a))
    );
  };

  const handleDetailsSaved = (updated: Appointment) => {
    setList((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
    setDetailsEditing(null);
    showFeedback("ok", "Appuntamento aggiornato con successo.");
  };

  const activeAppointment = useMemo(
    () => list.find((a) => a.id === activeAppointmentId) || null,
    [list, activeAppointmentId]
  );

  /**
   * Aggiorna lo stato locale dopo un toggle del tour: allinea `preferenzeServizi`
   * e applica la stessa aggiunta/rimozione su `serviziInteresse`.
   */
  const applyTourServices = (
    appointmentId: string,
    allServices: string[],
    title: string,
    added: boolean
  ) => {
    setList((prev) =>
      prev.map((a) => {
        if (a.id !== appointmentId) return a;
        const currentInterest = a.preferenze?.serviziInteresse ?? [];
        const lower = title.toLowerCase();
        const nextInterest = added
          ? currentInterest.some((s) => s.toLowerCase() === lower)
            ? currentInterest
            : [...currentInterest, title]
          : currentInterest.filter((s) => s.toLowerCase() !== lower);
        return {
          ...a,
          preferenze: {
            stileMood: a.preferenze?.stileMood ?? "",
            spaziSelezionati: a.preferenze?.spaziSelezionati ?? [],
            tipoCerimonia: a.preferenze?.tipoCerimonia ?? "",
            serviziInteresse: nextInterest,
            preferenzeServizi: allServices,
            musicaNote: a.preferenze?.musicaNote ?? "",
            celiaciNote: a.preferenze?.celiaciNote ?? "",
            noteGenerali: a.preferenze?.noteGenerali ?? "",
            updated_at: new Date().toISOString(),
          },
        };
      })
    );
  };

  const handleTourAssign = async (
    appointmentId: string,
    serviceTitle: string,
    makeActive = false
  ) => {
    if (makeActive) setActiveAppointmentId(appointmentId);
    setTourPendingKey(`${appointmentId}::${serviceTitle}`);
    try {
      const res = await toggleAppointmentTourServiceAction(appointmentId, serviceTitle);
      if (res.success) {
        applyTourServices(appointmentId, res.allServices, serviceTitle, res.active);
        showFeedback(
          "ok",
          res.active
            ? `"${serviceTitle}" assegnato alla visita.`
            : `"${serviceTitle}" rimosso dalla visita.`
        );
      } else {
        showFeedback("err", res.message || "Impossibile aggiornare la preferenza.");
      }
    } catch {
      showFeedback("err", "Errore di connessione. Riprova.");
    } finally {
      setTourPendingKey(null);
    }
  };

  const handleStartTourFor = (appointmentId: string) => {
    setActiveAppointmentId(appointmentId);
    setActiveTab("tour");
  };

  return (
    <div style={{ maxWidth: "1250px", margin: "0 auto", fontFamily: "'Outfit', sans-serif" }}>
      {/* Testata rassicurante */}
      <div style={{ marginBottom: "1.4rem" }}>
        <span
          style={{
            textTransform: "uppercase",
            letterSpacing: "2px",
            fontSize: "0.8rem",
            color: "#e58c2c",
            fontWeight: 800,
          }}
        >
          Postazione Tablet · Segreteria & Accoglienza
        </span>
        <h1
          style={{
            margin: "0.3rem 0 0",
            fontFamily: "Georgia, 'Playfair Display', serif",
            fontSize: "2.1rem",
            color: "#1e1b18",
          }}
        >
          👋 Benvenuta in Segreteria
        </h1>
        <p style={{ margin: "0.35rem 0 0", color: "#6a6764", maxWidth: "760px", fontSize: "1rem" }}>
          Dal Calendario puoi gestire tutto: clicca su un evento o appuntamento per aprire la Scheda Unica
          editabile con dati cliente, ospiti adulti/bambini, stile, rito, questionario ed esito post-visita.
        </p>
      </div>

      {/* Tab di navigazione lineare */}
      <div
        className="tda-sym-tabs"
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: "0.35rem",
          background: "#f5f2eb",
          border: "1px solid #e7e2d9",
          padding: "0.35rem",
          borderRadius: "14px",
          marginBottom: "1.4rem",
        }}
      >
        {[
          { id: "calendar" as const, icon: "📅", label: "Calendario & Disponibilità" },
          { id: "agenda" as const, icon: "🎯", label: "Focus Appuntamenti" },
          { id: "tour" as const, icon: "🌿", label: "Tour Fotografico Servizi" },
        ].map((t) => {
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              style={{
                flex: "1 1 200px",
                minHeight: "46px",
                padding: "0.55rem 0.9rem",
                borderRadius: "10px",
                border: active ? "1px solid #1e1b18" : "1px solid transparent",
                background: active ? "#1e1b18" : "transparent",
                color: active ? "#ffffff" : "#57534e",
                fontWeight: 700,
                fontSize: "0.92rem",
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: "0.5rem",
                fontFamily: "inherit",
                whiteSpace: "nowrap",
                transition: "all 0.16s ease",
              }}
            >
              <span style={{ fontSize: "1.05rem" }}>{t.icon}</span>
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {feedback && (
        <div
          role="status"
          style={{
            marginBottom: "1.2rem",
            padding: "0.85rem 1.1rem",
            borderRadius: "12px",
            fontWeight: 800,
            fontSize: "0.95rem",
            background: feedback.tone === "ok" ? "#f0fdf4" : "#fef2f2",
            color: feedback.tone === "ok" ? "#166534" : "#991b1b",
            border: `1px solid ${feedback.tone === "ok" ? "#bbf7d0" : "#fecaca"}`,
          }}
        >
          {feedback.tone === "ok" ? "✅ " : "⚠️ "}
          {feedback.text}
        </div>
      )}

      {/* ============================= AGENDA ============================= */}
      {activeTab === "agenda" && (
        <div>
          {/* Scheda Accoglienza Coppia in Focus (Deep-link da Demo Percorsi / CRM) */}
          {focusedAppointment && (
            <CoppiaFocusCard
              appointment={focusedAppointment}
              todayIso={todayIso}
              tomorrowIso={tomorrowIso}
              pending={pendingId === focusedAppointment.id}
              onClearFocus={() => setFocusedAppointmentId(null)}
              onStatus={handleStatus}
              onOpenPreferences={() => setEditing(focusedAppointment)}
              onStartTour={() => handleStartTourFor(focusedAppointment.id)}
              onEditDetails={() => setDetailsEditing(focusedAppointment)}
              onOpenCalendarDate={() => {
                setCalendarFocusDate(focusedAppointment.dataAppuntamento || todayIso);
                setActiveTab("calendar");
              }}
            />
          )}

          {hasMissingFocus && (
            <div
              role="status"
              style={{
                marginBottom: "1.3rem",
                padding: "1rem 1.25rem",
                borderRadius: "14px",
                background: "#fffbeb",
                border: "1px solid #fcd34d",
                color: "#92400e",
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "0.75rem",
                fontSize: "0.92rem",
                fontWeight: 600,
              }}
            >
              <span>
                ⚠️ Appuntamento richiesto non trovato nell&apos;agenda attuale (potrebbe essere stato rimosso o ripulito dalla demo).
              </span>
              <button
                type="button"
                onClick={() => setFocusMissingDismissed(true)}
                style={{
                  minHeight: "40px",
                  padding: "0.45rem 0.9rem",
                  borderRadius: "10px",
                  border: "1px solid #d97706",
                  background: "#ffffff",
                  color: "#92400e",
                  fontWeight: 800,
                  cursor: "pointer",
                  fontFamily: "inherit",
                }}
              >
                📋 Mostra tutta l&apos;agenda
              </button>
            </div>
          )}

          {focusedAppointment && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                flexWrap: "wrap",
                gap: "0.5rem",
                margin: "0.25rem 0 0.9rem",
                paddingTop: "0.75rem",
                borderTop: "1px solid #e7e0d4",
              }}
            >
              <span style={{ fontWeight: 800, fontSize: "0.95rem", color: "#57534e" }}>
                📋 Altre visite in agenda
              </span>
              <span style={{ fontSize: "0.8rem", color: "#78716c" }}>
                Scorri sotto per consultare o filtrare l&apos;intera agenda della segreteria
              </span>
            </div>
          )}

          {/* KPI semplici */}
          <div
            className="tda-kpi-grid-compact"
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))",
              gap: "0.85rem",
              marginBottom: "1.3rem",
            }}
          >
            <KpiCard
              label="☀️ Appuntamenti di Oggi"
              value={String(kpi.oggi)}
              accent="#e58c2c"
              highlight={kpi.oggi > 0}
            />
            <KpiCard label="💍 Wedding" value={String(kpi.wedding)} accent="#be185d" />
            <KpiCard label="🎉 Eventi Privati" value={String(kpi.privato)} accent="#7c3aed" />
            <KpiCard label="📅 Totale in Agenda" value={String(kpi.total)} accent="#1e3a2f" />
          </div>

          {/* Filtri lineari e compatti */}
          <div
            style={{
              background: "#ffffff",
              border: "1px solid #e7e2d9",
              borderRadius: "16px",
              padding: "1rem 1.15rem",
              marginBottom: "1.2rem",
              display: "grid",
              gap: "0.75rem",
              boxShadow: "0 2px 10px rgba(30,27,24,0.03)",
            }}
          >
            <input
              type="search"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setVisibleCount(25);
              }}
              placeholder="🔍 Cerca cliente, coppia, telefono o nota…"
              aria-label="Cerca appuntamenti"
              style={{
                width: "100%",
                boxSizing: "border-box",
                padding: "0.62rem 0.9rem",
                borderRadius: "10px",
                border: "1px solid #d6cebf",
                fontFamily: "inherit",
                fontSize: "0.9rem",
                background: "#fcfbf9",
                color: "#1e1b18",
              }}
            />

            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem", alignItems: "center" }}>
              {(
                [
                  { id: "oggi" as const, label: "Oggi", count: rangeCounts.oggi },
                  { id: "domani" as const, label: "Domani", count: rangeCounts.domani },
                  { id: "dopodomani" as const, label: "Dopodomani", count: rangeCounts.dopodomani },
                  { id: "settimana" as const, label: "Prossimi 7gg", count: rangeCounts.settimana },
                  { id: "giorno" as const, label: "🗓️ Giorno Specifico", count: undefined },
                  { id: "tutti" as const, label: "Tutti", count: rangeCounts.tutti },
                ] as const
              ).map((r) => {
                const active = focusRange === r.id;
                return (
                  <FilterPill
                    key={r.id}
                    active={active}
                    onClick={() => {
                      setFocusRange(r.id);
                      setVisibleCount(25);
                    }}
                    tone="orange"
                  >
                    <span>{r.label}</span>
                    {r.count !== undefined && (
                      <span
                        style={{
                          fontSize: "0.7rem",
                          padding: "0.04rem 0.4rem",
                          borderRadius: "999px",
                          background: active ? "rgba(255,255,255,0.22)" : "#f3efe8",
                          color: active ? "#fff" : "#57534e",
                          fontVariantNumeric: "tabular-nums",
                        }}
                      >
                        {r.count}
                      </span>
                    )}
                  </FilterPill>
                );
              })}
            </div>

            {focusRange === "giorno" && (
              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  alignItems: "center",
                  gap: "0.5rem",
                  background: "#faf8f5",
                  border: "1px solid #eadfcd",
                  borderRadius: "12px",
                  padding: "0.55rem 0.75rem",
                }}
              >
                <span style={{ fontSize: "0.82rem", fontWeight: 800, color: "#6e6a63" }}>
                  Seleziona data:
                </span>
                <button
                  type="button"
                  onClick={() => setFocusDate((d) => addDays(d, -1))}
                  aria-label="Giorno precedente"
                  style={{
                    minHeight: "38px",
                    padding: "0 0.8rem",
                    borderRadius: "9px",
                    border: "1px solid #d6cebf",
                    background: "#ffffff",
                    fontWeight: 800,
                    cursor: "pointer",
                  }}
                >
                  ‹
                </button>
                <input
                  type="date"
                  value={focusDate}
                  onChange={(e) => e.target.value && setFocusDate(e.target.value)}
                  aria-label="Data Focus Appuntamenti"
                  style={{
                    minHeight: "38px",
                    padding: "0.35rem 0.7rem",
                    borderRadius: "9px",
                    border: "1px solid #e58c2c",
                    background: "#ffffff",
                    fontWeight: 800,
                    fontFamily: "inherit",
                  }}
                />
                <button
                  type="button"
                  onClick={() => setFocusDate((d) => addDays(d, 1))}
                  aria-label="Giorno successivo"
                  style={{
                    minHeight: "38px",
                    padding: "0 0.8rem",
                    borderRadius: "9px",
                    border: "1px solid #d6cebf",
                    background: "#ffffff",
                    fontWeight: 800,
                    cursor: "pointer",
                  }}
                >
                  ›
                </button>
                <button
                  type="button"
                  onClick={() => setFocusDate(todayIso)}
                  style={{
                    minHeight: "38px",
                    padding: "0 0.8rem",
                    borderRadius: "9px",
                    border: "1px solid #d6cebf",
                    background: focusDate === todayIso ? "#1e1b18" : "#ffffff",
                    color: focusDate === todayIso ? "#ffffff" : "#514d48",
                    fontWeight: 700,
                    fontSize: "0.82rem",
                    cursor: "pointer",
                  }}
                >
                  Torna a Oggi
                </button>
              </div>
            )}

            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem", alignItems: "center", paddingTop: "0.65rem", borderTop: "1px solid #f0ece4" }}>
              {([
                { key: "tutti" as const, label: "Tutte le tipologie", count: counts.tutti },
                { key: "wedding" as const, label: "💍 Wedding", count: counts.wedding },
                { key: "privato" as const, label: "🎉 Eventi Privati", count: counts.privato },
              ]).map((t) => (
                <FilterPill
                  key={t.key}
                  active={categoria === t.key}
                  onClick={() => {
                    setCategoria(t.key);
                    setVisibleCount(25);
                  }}
                  tone="dark"
                >
                  <span>{t.label}</span>
                  <span
                    style={{
                      background: categoria === t.key ? "rgba(255,255,255,0.22)" : "#f3efe8",
                      color: categoria === t.key ? "#fff" : "#57534e",
                      borderRadius: "999px",
                      padding: "0.04rem 0.4rem",
                      fontSize: "0.7rem",
                      fontVariantNumeric: "tabular-nums",
                    }}
                  >
                    {t.count}
                  </span>
                </FilterPill>
              ))}

              <span style={{ width: "1px", height: "22px", background: "#e7e2d9", margin: "0 0.25rem" }} />

              {(
                [
                  { id: "tutte" as const, label: "Tutte le Location" },
                  { id: "tda" as const, label: "🍊 La Terra degli Aranci" },
                  { id: "pagodina" as const, label: "🏡 Villa Pagodina" },
                ] as const
              ).map((loc) => (
                <FilterPill
                  key={loc.id}
                  active={locationScope === loc.id}
                  onClick={() => {
                    setLocationScope(loc.id);
                    setVisibleCount(25);
                  }}
                  tone="dark"
                >
                  {loc.label}
                </FilterPill>
              ))}
            </div>
          </div>

          {/* Elenco appuntamenti raggruppato giorno per giorno */}
          <div style={{ display: "grid", gap: "1.3rem" }}>
            {groupedDays.map((group) => {
              const isTodayGroup = group.dateKey === todayIso;
              const isTomorrowGroup = group.dateKey === tomorrowIso;
              const isDayAfterTomorrowGroup = group.dateKey === dayAfterTomorrowIso;
              const dayHeading =
                group.dateKey === "Senza data"
                  ? "Data da definire"
                  : formatDataLunga(group.dateKey).replace(/^./, (c) => c.toUpperCase());

              return (
                <div key={group.dateKey} style={{ display: "grid", gap: "0.65rem" }}>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      flexWrap: "wrap",
                      gap: "0.5rem",
                      padding: "0.42rem 0.85rem",
                      borderRadius: "10px",
                      background: isTodayGroup ? "#fff7ed" : "#f6f3ed",
                      border: `1px solid ${isTodayGroup ? "#fdba74" : "#e7e2d9"}`,
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
                      <span style={{ fontWeight: 700, fontSize: "0.9rem", color: "#1e1b18", fontFamily: "Georgia, 'Playfair Display', serif" }}>
                        {dayHeading}
                      </span>
                      {isTodayGroup && (
                        <span style={{ fontSize: "0.66rem", fontWeight: 800, background: "#c2410c", color: "#fff", padding: "2px 8px", borderRadius: "999px", letterSpacing: "0.4px" }}>
                          OGGI
                        </span>
                      )}
                      {isTomorrowGroup && (
                        <span style={{ fontSize: "0.66rem", fontWeight: 800, background: "#1e1b18", color: "#fff", padding: "2px 8px", borderRadius: "999px", letterSpacing: "0.4px" }}>
                          DOMANI
                        </span>
                      )}
                      {isDayAfterTomorrowGroup && (
                        <span style={{ fontSize: "0.66rem", fontWeight: 800, background: "#57534e", color: "#fff", padding: "2px 8px", borderRadius: "999px", letterSpacing: "0.4px" }}>
                          DOPODOMANI
                        </span>
                      )}
                    </div>
                    <span style={{ fontSize: "0.76rem", fontWeight: 700, color: "#78716c" }}>
                      {group.items.length} {group.items.length === 1 ? "visita" : "visite"}
                    </span>
                  </div>

                  {group.items.map((a) => (
                    <AppuntamentoCard
                      key={a.id}
                      appointment={a}
                      todayIso={todayIso}
                      tomorrowIso={tomorrowIso}
                      dayAfterTomorrowIso={dayAfterTomorrowIso}
                      pending={pendingId === a.id}
                      onStatus={handleStatus}
                      onOpenPreferences={() => setEditing(a)}
                      onStartTour={() => handleStartTourFor(a.id)}
                      onEditDetails={() => setDetailsEditing(a)}
                    />
                  ))}
                </div>
              );
            })}

            {sorted.length > visibleCount && (
              <button
                type="button"
                onClick={() => setVisibleCount((c) => c + 25)}
                style={{
                  minHeight: "48px",
                  padding: "0.75rem 1.25rem",
                  borderRadius: "14px",
                  border: "1px solid #d6cebf",
                  background: "#ffffff",
                  color: "#1e1b18",
                  fontWeight: 800,
                  fontSize: "0.95rem",
                  cursor: "pointer",
                  fontFamily: "inherit",
                  boxShadow: "0 4px 12px rgba(0,0,0,0.04)",
                }}
              >
                Mostra altri {Math.min(25, sorted.length - visibleCount)} appuntamenti ({sorted.length - visibleCount} rimanenti) ▾
              </button>
            )}

            {sorted.length === 0 && (
              <div
                style={{
                  background: "#fff",
                  border: "1px dashed #e0ddd9",
                  borderRadius: "16px",
                  padding: "2.6rem",
                  textAlign: "center",
                  color: "#9a948c",
                  fontSize: "1rem",
                }}
              >
                {list.length === 0
                  ? "Nessun appuntamento in agenda. Le visite appariranno qui."
                  : "Nessun appuntamento corrisponde ai filtri scelti."}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ============================ CALENDARIO ============================ */}
      {activeTab === "calendar" && (
        <CalendarioClient
          key={calendarFocusDate || "default"}
          roleMode="segreteria"
          quotes={calendarData.quotes}
          signedPdfs={[]}
          pendingContracts={calendarData.pendingContracts}
          quickOptions={calendarData.quickOptions}
          localAppointments={calendarData.localAppointments}
          gcalEvents={calendarData.gcalEvents}
          gcalAuth={calendarData.gcalAuth}
          gcalAnomalies={[]}
          gcalWriteEnabled={false}
          registeredClients={[]}
          paidQuoteIds={calendarData.paidQuoteIds}
          loadedWindow={calendarData.loadedWindow}
          calendarRev={calendarData.calendarRev}
          schedaOverrides={calendarData.schedaOverrides}
          currentStaffName={currentStaffName}
          initialMonth={calendarFocusDate ? calendarFocusDate.slice(0, 7) : undefined}
          initialDate={calendarFocusDate || undefined}
          initialView="griglia"
          onFocusAppointmentDate={(iso) => {
            setFocusRange("giorno");
            setFocusDate(iso);
            setVisibleCount(50);
            setActiveTab("agenda");
          }}
        />
      )}

      {/* ============================== TOUR ============================== */}
      {activeTab === "tour" && (
        <TourFotografico
          appointments={list}
          activeAppointmentId={activeAppointmentId}
          onSelectAppointment={setActiveAppointmentId}
          onToggleService={handleTourAssign}
          pendingKey={tourPendingKey}
        />
      )}

      {/* Modale Preferenze */}
      {editing && (
        <PreferenzeModal
          appointment={editing}
          reservations={reservations}
          quickOptions={quickOptions}
          onClose={() => setEditing(null)}
          onSaved={(prefs) => {
            handlePreferencesSaved(editing.id, prefs);
            showFeedback("ok", "Preferenze salvate! La coppia le troverà pronte nel proprio Wedding Diary.");
          }}
        />
      )}

      {/* Modale Modifica / Sposta Appuntamento */}
      {detailsEditing && (
        <ModificaDettagliModal
          appointment={detailsEditing}
          onClose={() => setDetailsEditing(null)}
          onUpdated={handleDetailsSaved}
          onError={(msg) => showFeedback("err", msg)}
        />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* KPI Card                                                            */
/* ------------------------------------------------------------------ */

function KpiCard({
  label,
  value,
  accent,
  highlight = false,
}: {
  label: string;
  value: string;
  accent: string;
  highlight?: boolean;
}) {
  return (
    <div
      style={{
        background: highlight ? "#fffaf5" : "#ffffff",
        border: "1px solid #e7e2d9",
        borderTop: `3px solid ${accent}`,
        borderRadius: "14px",
        padding: "0.9rem 1.1rem",
        boxShadow: "0 2px 8px rgba(30,27,24,0.03)",
        minWidth: 0,
      }}
    >
      <div
        style={{
          fontSize: "0.68rem",
          textTransform: "uppercase",
          letterSpacing: "1px",
          color: "#78716c",
          fontWeight: 800,
        }}
      >
        {label}
      </div>
      <div style={{ fontSize: "1.65rem", fontWeight: 800, color: "#1e1b18", marginTop: "0.18rem", fontVariantNumeric: "tabular-nums" }}>
        {value}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Filtro a pillola                                                    */
/* ------------------------------------------------------------------ */

function FilterPill({
  active,
  onClick,
  tone,
  children,
}: {
  active: boolean;
  onClick: () => void;
  tone: "orange" | "dark";
  children: React.ReactNode;
}) {
  const activeStyles: CSSProperties =
    tone === "orange"
      ? { background: "#c2410c", color: "#ffffff", border: "1px solid #c2410c" }
      : { background: "#1e1b18", color: "#ffffff", border: "1px solid #1e1b18" };

  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      style={{
        cursor: "pointer",
        minHeight: "36px",
        padding: "0.36rem 0.78rem",
        borderRadius: "999px",
        border: active ? activeStyles.border : "1px solid #e2dbd0",
        background: active ? activeStyles.background : "#faf8f5",
        color: active ? activeStyles.color : "#44403c",
        fontWeight: 700,
        fontSize: "0.8rem",
        fontFamily: "inherit",
        display: "inline-flex",
        alignItems: "center",
        gap: "0.35rem",
        whiteSpace: "nowrap",
        transition: "all 0.14s ease",
      }}
    >
      {children}
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* Scheda Accoglienza Coppia in Focus (Vista Segreteria iPad)          */
/* ------------------------------------------------------------------ */

function CoppiaFocusCard({
  appointment: a,
  todayIso,
  tomorrowIso,
  pending,
  onClearFocus,
  onStatus,
  onOpenPreferences,
  onStartTour,
  onEditDetails,
  onOpenCalendarDate,
}: {
  appointment: Appointment;
  todayIso: string;
  tomorrowIso: string;
  pending: boolean;
  onClearFocus: () => void;
  onStatus: (id: string, stato: Appointment["stato"]) => void;
  onOpenPreferences: () => void;
  onStartTour: () => void;
  onEditDetails: () => void;
  onOpenCalendarDate: () => void;
}) {
  const isWedding = a.tipo === "wedding";
  const partner = partnerName(a);
  const wa = whatsappNumber(a.telefono);
  const isToday = a.dataAppuntamento === todayIso;
  const isTomorrow = a.dataAppuntamento === tomorrowIso;
  const prefs = a.preferenze;
  const saved = hasPreferences(a);
  const prefServices = Array.from(
    new Set([
      ...(Array.isArray(prefs?.preferenzeServizi) ? prefs.preferenzeServizi : []),
      ...(Array.isArray(prefs?.serviziInteresse) ? prefs.serviziInteresse : []),
    ])
  );
  const prefSpaces = Array.isArray(prefs?.spaziSelezionati) ? prefs.spaziSelezionati : [];
  const prefDates = Array.isArray(prefs?.dateCandidate) ? prefs.dateCandidate : [];

  const waMessage = encodeURIComponent(
    `Gentile ${fullName(a)}, le confermiamo il suo appuntamento presso La Terra degli Aranci per ${formatDataBreve(
      a.dataAppuntamento
    )} alle ${a.orarioAppuntamento || "--:--"}. La aspettiamo! Per qualsiasi necessità può rispondere a questo messaggio.`
  );

  return (
    <section
      aria-label="Scheda Accoglienza Coppia in Focus"
      style={{
        background: "linear-gradient(180deg, #f4fbf7 0%, #ffffff 42%)",
        border: "2px solid #10b981",
        borderRadius: "20px",
        padding: "1.4rem 1.5rem",
        marginBottom: "1.5rem",
        boxShadow: "0 14px 36px rgba(16, 185, 129, 0.14)",
        display: "grid",
        gap: "1.1rem",
      }}
    >
      {/* Intestazione Focus */}
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          justifyContent: "space-between",
          alignItems: "center",
          gap: "0.75rem",
          paddingBottom: "0.85rem",
          borderBottom: "1px solid #d1fae5",
        }}
      >
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.55rem" }}>
          <span
            style={{
              background: "#1e3a2f",
              color: "#f5efe6",
              borderRadius: "999px",
              padding: "0.3rem 0.85rem",
              fontSize: "0.74rem",
              fontWeight: 800,
              letterSpacing: "0.6px",
              textTransform: "uppercase",
            }}
          >
            🎯 Coppia in Focus · Vista Segreteria iPad · Zero Prezzi
          </span>
          <span
            style={{
              ...STATO_STYLE[a.stato],
              borderRadius: "999px",
              padding: "0.28rem 0.8rem",
              fontSize: "0.78rem",
              fontWeight: 800,
            }}
          >
            {STATO_LABEL[a.stato]}
          </span>
        </div>

        <button
          type="button"
          onClick={onClearFocus}
          style={{
            minHeight: "40px",
            padding: "0.4rem 0.9rem",
            borderRadius: "10px",
            border: "1px solid #cbd5e1",
            background: "#ffffff",
            color: "#334155",
            fontWeight: 700,
            fontSize: "0.84rem",
            cursor: "pointer",
            fontFamily: "inherit",
          }}
        >
          📋 Mostra tutta l&apos;agenda
        </button>
      </div>

      {/* Identità + Visita */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
          gap: "1rem",
          alignItems: "start",
        }}
      >
        <div style={{ display: "grid", gap: "0.45rem" }}>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.5rem" }}>
            <span
              style={{
                background: isWedding ? "#fce7f3" : "#ede9fe",
                color: isWedding ? "#9d174d" : "#5b21b6",
                padding: "0.24rem 0.75rem",
                borderRadius: "999px",
                fontSize: "0.78rem",
                fontWeight: 800,
              }}
            >
              {isWedding ? "💍 Wedding" : "🎉 Evento Privato"}
            </span>
            {a.sotto_tipo_evento && (
              <span
                style={{
                  background: "#faf7f2",
                  border: "1px solid #e5ddd1",
                  borderRadius: "999px",
                  padding: "0.2rem 0.65rem",
                  fontSize: "0.76rem",
                  fontWeight: 700,
                  color: "#57534e",
                }}
              >
                {a.sotto_tipo_evento}
              </span>
            )}
          </div>

          <h2
            style={{
              margin: 0,
              fontFamily: "Georgia, 'Playfair Display', serif",
              fontSize: "1.75rem",
              color: "#1e1b18",
            }}
          >
            {displayName(a)}
          </h2>
          {isWedding && partner && (
            <div style={{ fontSize: "0.95rem", color: "#57534e", fontWeight: 600 }}>
              💞 {fullName(a)} &amp; {partner}
            </div>
          )}

          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.6rem", alignItems: "center", marginTop: "0.25rem", fontSize: "0.92rem" }}>
            {a.telefono && (
              <a href={`tel:${a.telefono.replace(/[^\d+]/g, "")}`} style={{ color: "#1e1b18", fontWeight: 700, textDecoration: "none" }}>
                📞 {a.telefono}
              </a>
            )}
            {wa && (
              <a
                href={`https://wa.me/${wa}?text=${waMessage}`}
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  background: "#25d366",
                  color: "#fff",
                  padding: "0.3rem 0.85rem",
                  borderRadius: "999px",
                  fontWeight: 800,
                  fontSize: "0.82rem",
                  textDecoration: "none",
                }}
              >
                💬 WhatsApp
              </a>
            )}
            {a.email && (
              <a href={`mailto:${a.email}`} style={{ color: "#44403c", fontWeight: 600, textDecoration: "none" }}>
                ✉️ {a.email}
              </a>
            )}
          </div>
        </div>

        <div
          style={{
            background: "#faf8f5",
            border: "1px solid #eadfcd",
            borderRadius: "14px",
            padding: "0.95rem 1.1rem",
            display: "grid",
            gap: "0.45rem",
            fontSize: "0.92rem",
          }}
        >
          <div style={{ fontWeight: 800, color: "#1e1b18", fontSize: "1rem" }}>
            📅 {(isToday ? "OGGI · " : isTomorrow ? "DOMANI · " : "") + formatDataLunga(a.dataAppuntamento)} · 🕐 {a.orarioAppuntamento || "--:--"}
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.45rem" }}>
            <span style={{ background: "#fff", border: "1px solid #e5ddd1", borderRadius: "999px", padding: "0.2rem 0.65rem", fontSize: "0.8rem", fontWeight: 700, color: "#7c3f08" }}>
              🎯 {INTERESSE_LABEL[a.interesse]}
            </span>
            {a.ospitiPrevisti ? (
              <span style={{ background: "#fff", border: "1px solid #e5ddd1", borderRadius: "999px", padding: "0.2rem 0.65rem", fontSize: "0.8rem", fontWeight: 700, color: "#44403c" }}>
                👥 {a.ospitiPrevisti} ospiti previsti
              </span>
            ) : null}
            <span style={{ background: "#fff", border: "1px solid #e5ddd1", borderRadius: "999px", padding: "0.2rem 0.65rem", fontSize: "0.8rem", fontWeight: 700, color: "#44403c" }}>
              📆 Periodo evento: {a.dataEventoPresunta || "Da definire"}
            </span>
          </div>
          {a.note && <NoteBlock note={a.note} />}
        </div>
      </div>

      {/* Riepilogo Preferenze Visita già registrate */}
      <div
        style={{
          background: "#f8faf9",
          border: "1px solid #d1fae5",
          borderRadius: "14px",
          padding: "1rem 1.15rem",
          display: "grid",
          gap: "0.65rem",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem" }}>
          <h3 style={{ margin: 0, fontSize: "1rem", color: "#065f46", fontWeight: 800 }}>
            📝 Scheda Accoglienza &amp; Preferenze Visita (sincronizzata con Wedding Diary)
          </h3>
          {saved && (
            <span style={{ fontSize: "0.78rem", fontWeight: 800, color: "#166534", background: "#dcfce7", padding: "0.18rem 0.65rem", borderRadius: "999px" }}>
              ✅ Dati già raccolti
            </span>
          )}
        </div>

        {!saved ? (
          <p style={{ margin: 0, fontSize: "0.9rem", color: "#57534e" }}>
            Nessuna preferenza ancora salvata: usa i pulsanti qui sotto durante la visita per compilare la scheda o avviare il Tour Fotografico iPad. La coppia ritroverà tutto pronto nella propria Area Clienti.
          </p>
        ) : (
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
              gap: "0.75rem",
              fontSize: "0.88rem",
            }}
          >
            {prefs?.stileMood && (
              <div>
                <div style={{ fontSize: "0.73rem", textTransform: "uppercase", fontWeight: 800, color: "#64748b" }}>🎨 Stile / Mood</div>
                <div style={{ fontWeight: 700, color: "#1e1b18", marginTop: "0.15rem" }}>{prefs.stileMood}</div>
              </div>
            )}
            {prefs?.tipoCerimonia && (
              <div>
                <div style={{ fontSize: "0.73rem", textTransform: "uppercase", fontWeight: 800, color: "#64748b" }}>💍 Tipo Cerimonia</div>
                <div style={{ fontWeight: 700, color: "#1e1b18", marginTop: "0.15rem" }}>{prefs.tipoCerimonia}</div>
              </div>
            )}
            {prefSpaces.length > 0 && (
              <div>
                <div style={{ fontSize: "0.73rem", textTransform: "uppercase", fontWeight: 800, color: "#64748b" }}>🏛️ Spazi Selezionati</div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: "0.3rem", marginTop: "0.2rem" }}>
                  {prefSpaces.map((sp) => (
                    <span key={sp} style={{ background: "#eff6ff", color: "#1d4ed8", borderRadius: "999px", padding: "0.15rem 0.55rem", fontSize: "0.76rem", fontWeight: 700 }}>
                      {sp}
                    </span>
                  ))}
                </div>
              </div>
            )}
            {prefServices.length > 0 && (
              <div>
                <div style={{ fontSize: "0.73rem", textTransform: "uppercase", fontWeight: 800, color: "#64748b" }}>🌿 Servizi d&apos;Interesse / Tour</div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: "0.3rem", marginTop: "0.2rem" }}>
                  {prefServices.map((sv) => (
                    <span key={sv} style={{ background: "#dcfce7", color: "#166534", borderRadius: "999px", padding: "0.15rem 0.55rem", fontSize: "0.76rem", fontWeight: 700 }}>
                      {sv}
                    </span>
                  ))}
                </div>
              </div>
            )}
            {prefDates.length > 0 && (
              <div>
                <div style={{ fontSize: "0.73rem", textTransform: "uppercase", fontWeight: 800, color: "#64748b" }}>📆 Date Candidate</div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: "0.3rem", marginTop: "0.2rem" }}>
                  {prefDates.map((d) => (
                    <span key={d} style={{ background: "#fff7ed", color: "#c2410c", border: "1px solid #fed7aa", borderRadius: "999px", padding: "0.15rem 0.55rem", fontSize: "0.76rem", fontWeight: 700 }}>
                      {formatDataCandidata(d)}
                    </span>
                  ))}
                </div>
              </div>
            )}
            {prefs?.musicaNote && (
              <div>
                <div style={{ fontSize: "0.73rem", textTransform: "uppercase", fontWeight: 800, color: "#64748b" }}>🎵 Musica</div>
                <div style={{ fontWeight: 600, color: "#1e1b18", marginTop: "0.15rem" }}>{prefs.musicaNote}</div>
              </div>
            )}
            {prefs?.celiaciNote && (
              <div>
                <div style={{ fontSize: "0.73rem", textTransform: "uppercase", fontWeight: 800, color: "#92400e" }}>🍽️ Preferenze &amp; intolleranze alimentari lievi</div>
                <div style={{ fontWeight: 600, color: "#78350f", marginTop: "0.15rem" }}>{prefs.celiaciNote}</div>
              </div>
            )}
            {prefs?.noteGenerali && (
              <div style={{ gridColumn: "1 / -1" }}>
                <div style={{ fontSize: "0.73rem", textTransform: "uppercase", fontWeight: 800, color: "#64748b" }}>🗒️ Note Generali</div>
                <div style={{ fontWeight: 500, color: "#334155", marginTop: "0.15rem" }}>{prefs.noteGenerali}</div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Barra azioni rapide iPad */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: "0.6rem", alignItems: "center" }}>
        <button
          type="button"
          onClick={onOpenPreferences}
          style={{
            minHeight: "52px",
            padding: "0.65rem 1.2rem",
            borderRadius: "12px",
            border: "none",
            background: saved
              ? "linear-gradient(135deg, #1e3a2f 0%, #2f5a48 100%)"
              : "linear-gradient(135deg, #e58c2c 0%, #c9791f 100%)",
            color: "#fff",
            fontWeight: 800,
            fontSize: "0.95rem",
            cursor: "pointer",
            fontFamily: "inherit",
            boxShadow: "0 6px 18px rgba(30,58,47,0.2)",
          }}
        >
          {saved ? "✏️ Modifica Preferenze Visita" : "📝 Inserisci Preferenze Visita"}
        </button>

        <button
          type="button"
          onClick={onStartTour}
          style={{
            minHeight: "52px",
            padding: "0.65rem 1.2rem",
            borderRadius: "12px",
            border: "1px solid #10b981",
            background: "#ecfdf5",
            color: "#065f46",
            fontWeight: 800,
            fontSize: "0.94rem",
            cursor: "pointer",
            fontFamily: "inherit",
          }}
        >
          🌿 Avvia Tour Fotografico iPad con questa Coppia
        </button>

        <button
          type="button"
          disabled={pending}
          onClick={onEditDetails}
          style={{
            minHeight: "48px",
            padding: "0.55rem 1rem",
            borderRadius: "12px",
            border: "1px solid #d6cebf",
            background: "#ffffff",
            color: "#1e1b18",
            fontWeight: 700,
            fontSize: "0.88rem",
            cursor: pending ? "wait" : "pointer",
            fontFamily: "inherit",
          }}
        >
          ✏️ Modifica / Sposta Visita
        </button>

        <button
          type="button"
          onClick={onOpenCalendarDate}
          style={{
            minHeight: "48px",
            padding: "0.55rem 1rem",
            borderRadius: "12px",
            border: "1px solid #bfdbfe",
            background: "#eff6ff",
            color: "#1d4ed8",
            fontWeight: 800,
            fontSize: "0.88rem",
            cursor: "pointer",
            fontFamily: "inherit",
          }}
        >
          📅 Vedi questa Data sul Calendario
        </button>

        {a.stato !== "confermato" && (
          <button
            type="button"
            disabled={pending}
            onClick={() => onStatus(a.id, "confermato")}
            style={{ ...quickBtn("#166534"), minHeight: "44px", fontSize: "0.85rem" }}
          >
            ✅ Conferma
          </button>
        )}
        {a.stato !== "effettuato" && (
          <button
            type="button"
            disabled={pending}
            onClick={() => onStatus(a.id, "effettuato")}
            style={{ ...quickBtn("#5b21b6"), minHeight: "44px", fontSize: "0.85rem" }}
          >
            🟣 Effettuato
          </button>
        )}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Card appuntamento                                                   */
/* ------------------------------------------------------------------ */

function AppuntamentoCard({
  appointment: a,
  todayIso,
  tomorrowIso,
  dayAfterTomorrowIso,
  pending,
  onStatus,
  onOpenPreferences,
  onStartTour,
  onEditDetails,
}: {
  appointment: Appointment;
  todayIso: string;
  tomorrowIso: string;
  dayAfterTomorrowIso: string;
  pending: boolean;
  onStatus: (id: string, stato: Appointment["stato"]) => void;
  onOpenPreferences: () => void;
  onStartTour: () => void;
  onEditDetails: () => void;
}) {
  const isWedding = a.tipo === "wedding";
  const partner = partnerName(a);
  const wa = whatsappNumber(a.telefono);
  const isToday = a.dataAppuntamento === todayIso;
  const isTomorrow = a.dataAppuntamento === tomorrowIso;
  const isDayAfter = a.dataAppuntamento === dayAfterTomorrowIso;
  const isPast = Boolean(a.dataAppuntamento && a.dataAppuntamento < todayIso);
  const saved = hasPreferences(a);
  const [mobExpanded, setMobExpanded] = useState(false);

  const waMessage = encodeURIComponent(
    `Gentile ${fullName(a)}, le confermiamo il suo appuntamento presso La Terra degli Aranci per ${formatDataBreve(
      a.dataAppuntamento
    )} alle ${a.orarioAppuntamento || "--:--"}. La aspettiamo! Per qualsiasi necessità può rispondere a questo messaggio.`
  );

  const dateBadge: CSSProperties = isToday
    ? { background: "#fff7ed", color: "#c2410c", border: "1px solid #fdba74" }
    : isTomorrow || isDayAfter
      ? { background: "#f5f2eb", color: "#44403c", border: "1px solid #dcd4c6" }
      : { background: isPast ? "#f5f5f4" : "#faf8f5", color: "#57534e", border: "1px solid #e7e2d9" };

  return (
    <div
      className="tda-segreteria-card"
      style={{
        background: "#ffffff",
        border: "1px solid #e7e2d9",
        borderLeft: isToday ? "4px solid #c2410c" : "4px solid #e7e2d9",
        borderRadius: "14px",
        padding: "1rem 1.15rem",
        boxShadow: "0 2px 8px rgba(30,27,24,0.03)",
        opacity: a.stato === "annullato" ? 0.62 : 1,
      }}
    >
      {/* Colonna 1: Orario, Data & Tipologia */}
      <div style={{ display: "grid", gap: "0.35rem", justifyItems: "start" }}>
        <div
          style={{
            fontWeight: 800,
            fontSize: "1.22rem",
            color: isToday ? "#c2410c" : "#1e1b18",
            fontVariantNumeric: "tabular-nums",
            lineHeight: 1.15,
          }}
        >
          {a.orarioAppuntamento || "--:--"}
        </div>
        <span
          style={{
            ...dateBadge,
            borderRadius: "999px",
            padding: "0.18rem 0.6rem",
            fontWeight: 700,
            fontSize: "0.72rem",
            whiteSpace: "nowrap",
          }}
        >
          {isToday
            ? `Oggi · ${formatDataBreve(a.dataAppuntamento)}`
            : isTomorrow
              ? `Domani · ${formatDataBreve(a.dataAppuntamento)}`
              : isDayAfter
                ? `Dopodomani · ${formatDataBreve(a.dataAppuntamento)}`
                : formatDataBreve(a.dataAppuntamento)}
        </span>
        <span
          style={{
            background: isWedding ? "#fff1f2" : "#eff6ff",
            color: isWedding ? "#be123c" : "#1d4ed8",
            border: `1px solid ${isWedding ? "#fecdd3" : "#bfdbfe"}`,
            padding: "0.16rem 0.56rem",
            borderRadius: "999px",
            fontSize: "0.7rem",
            fontWeight: 700,
            whiteSpace: "nowrap",
          }}
        >
          {isWedding ? "💍 Matrimonio" : "🎉 Evento Privato"}
        </span>
      </div>

      {/* Colonna 2: Identità, Contatti, Periodo Evento & Note */}
      <div style={{ minWidth: 0, display: "grid", gap: "0.4rem" }}>
        <div style={{ display: "flex", alignItems: "baseline", gap: "0.5rem", flexWrap: "wrap" }}>
          <span
            style={{
              fontWeight: 600,
              fontSize: "1.08rem",
              color: "#1e1b18",
              fontFamily: "Georgia, 'Playfair Display', serif",
            }}
          >
            {displayName(a)}
          </span>
          {isWedding && partner && (
            <span style={{ fontSize: "0.82rem", color: "#78716c" }}>
              ({fullName(a)} &amp; {partner})
            </span>
          )}
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.45rem", alignItems: "center", fontSize: "0.82rem" }}>
          {a.telefono ? (
            <>
              <a
                href={`tel:${a.telefono.replace(/[^\d+]/g, "")}`}
                style={{ color: "#1e1b18", fontWeight: 700, textDecoration: "none" }}
              >
                📞 {a.telefono}
              </a>
              {wa && (
                <a
                  href={`https://wa.me/${wa}?text=${waMessage}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{
                    background: "#ecfdf5",
                    color: "#15803d",
                    border: "1px solid #bbf7d0",
                    padding: "0.18rem 0.6rem",
                    borderRadius: "999px",
                    fontWeight: 700,
                    fontSize: "0.74rem",
                    textDecoration: "none",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "0.25rem",
                  }}
                >
                  💬 WhatsApp
                </a>
              )}
            </>
          ) : (
            <span style={{ color: "#a8a29e" }}>Telefono n.d.</span>
          )}
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem", fontSize: "0.74rem", alignItems: "center" }}>
          <span
            style={{
              background: "#faf8f5",
              border: "1px solid #e7e2d9",
              borderRadius: "999px",
              padding: "0.14rem 0.56rem",
              fontWeight: 700,
              color: "#57534e",
            }}
          >
            {INTERESSE_LABEL[a.interesse]}
          </span>
          {a.ospitiPrevisti ? (
            <span
              style={{
                background: "#faf8f5",
                border: "1px solid #e7e2d9",
                borderRadius: "999px",
                padding: "0.14rem 0.56rem",
                color: "#57534e",
                fontWeight: 600,
              }}
            >
              👥 {a.ospitiPrevisti} ospiti
            </span>
          ) : null}
          {a.dataEventoPresunta && (
            <span
              style={{
                background: "#faf8f5",
                border: "1px solid #e7e2d9",
                borderRadius: "999px",
                padding: "0.14rem 0.56rem",
                color: "#57534e",
                fontWeight: 600,
              }}
            >
              📆 Periodo: {a.dataEventoPresunta}
            </span>
          )}
          {saved && (
            <span
              style={{
                background: "#f0fdf4",
                border: "1px solid #bbf7d0",
                borderRadius: "999px",
                padding: "0.14rem 0.56rem",
                color: "#15803d",
                fontWeight: 700,
              }}
            >
              ✓ Preferenze salvate
            </span>
          )}
        </div>

        <div className={mobExpanded ? undefined : "tda-desktop-only"}>
          {a.note && <NoteBlock note={a.note} />}
        </div>
      </div>

      {/* Colonna 3: Stato + Gerarchia Azioni Lineare */}
      <div className="tda-seg-actions-wrap" style={{ display: "grid", gap: "0.45rem", justifyItems: "stretch" }}>
        <span
          style={{
            ...STATO_STYLE[a.stato],
            borderRadius: "999px",
            padding: "0.24rem 0.7rem",
            fontSize: "0.74rem",
            fontWeight: 800,
            textAlign: "center",
          }}
        >
          {STATO_LABEL[a.stato]}
        </span>

        {/* Azione Primaria */}
        <button
          type="button"
          onClick={onOpenPreferences}
          style={{
            minHeight: "40px",
            padding: "0.45rem 0.85rem",
            borderRadius: "10px",
            border: "none",
            background: saved ? "#1e3a2f" : "#1e1b18",
            color: "#ffffff",
            fontWeight: 700,
            fontSize: "0.84rem",
            cursor: "pointer",
            fontFamily: "inherit",
          }}
        >
          {saved ? "✏️ Modifica Preferenze" : "📝 Inserisci Preferenze"}
        </button>

        <button
          type="button"
          className="tda-mobile-only"
          onClick={() => setMobExpanded((v) => !v)}
          aria-expanded={mobExpanded}
          style={{
            minHeight: "36px",
            borderRadius: "9px",
            border: "1px solid #d6cebf",
            background: "#faf8f5",
            color: "#44403c",
            fontWeight: 700,
            fontSize: "0.78rem",
            cursor: "pointer",
            fontFamily: "inherit",
          }}
        >
          {mobExpanded ? "Nascondi azioni ▲" : "Altre azioni e note ▾"}
        </button>

        <div className={mobExpanded ? undefined : "tda-desktop-only"}>
          <div style={{ display: "grid", gap: "0.4rem" }}>
            {/* Azioni Secondarie 2-up pulite */}
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.35rem" }}>
              <button
                type="button"
                disabled={pending}
                onClick={onEditDetails}
                style={{
                  minHeight: "36px",
                  padding: "0.32rem 0.55rem",
                  borderRadius: "9px",
                  border: "1px solid #d6cebf",
                  background: "#ffffff",
                  color: "#1e1b18",
                  fontWeight: 700,
                  fontSize: "0.76rem",
                  cursor: pending ? "wait" : "pointer",
                  fontFamily: "inherit",
                  whiteSpace: "nowrap",
                }}
              >
                ✏️ Modifica / Sposta
              </button>
              <button
                type="button"
                onClick={onStartTour}
                style={{
                  minHeight: "36px",
                  padding: "0.32rem 0.55rem",
                  borderRadius: "9px",
                  border: "1px solid #d6cebf",
                  background: "#f8faf9",
                  color: "#1e3a2f",
                  fontWeight: 700,
                  fontSize: "0.76rem",
                  cursor: "pointer",
                  fontFamily: "inherit",
                  whiteSpace: "nowrap",
                }}
              >
                🌿 Tour Foto
              </button>
            </div>

            {/* Cambio Stato rapido compatto */}
            <div style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap" }}>
              {a.stato !== "confermato" && (
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => onStatus(a.id, "confermato")}
                  style={{ ...quickBtn("#166534"), flex: "1 1 0", minHeight: "32px", fontSize: "0.74rem", padding: "0.26rem 0.5rem" }}
                >
                  ✓ Conferma
                </button>
              )}
              {a.stato !== "effettuato" && (
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => onStatus(a.id, "effettuato")}
                  style={{ ...quickBtn("#5b21b6"), flex: "1 1 0", minHeight: "32px", fontSize: "0.74rem", padding: "0.26rem 0.5rem" }}
                >
                  Effettuato
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function quickBtn(color: string): CSSProperties {
  return {
    background: "#fff",
    color,
    border: `1px solid ${color}33`,
    padding: "0.45rem 0.75rem",
    borderRadius: "9px",
    fontWeight: 700,
    fontSize: "0.8rem",
    cursor: "pointer",
    fontFamily: "inherit",
  };
}

/* ------------------------------------------------------------------ */
/* Blocco note (testo integrale, senza troncamento CSS)                */
/* ------------------------------------------------------------------ */

const NOTE_COLLAPSE_LIMIT = 200;

function NoteBlock({ note }: { note: string }) {
  const [expanded, setExpanded] = useState(false);
  const clean = String(note || "");
  const isLong = clean.length > NOTE_COLLAPSE_LIMIT;
  const shown = isLong && !expanded ? `${clean.slice(0, NOTE_COLLAPSE_LIMIT).trimEnd()}…` : clean;

  return (
    <div style={{ marginTop: "0.35rem" }}>
      <div
        style={{
          whiteSpace: "pre-wrap",
          wordBreak: "break-word",
          lineHeight: 1.45,
          color: "#44403c",
          background: "#fcfaf7",
          borderLeft: "3px solid #e58c2c",
          padding: "0.45rem 0.65rem",
          borderRadius: "6px",
          fontSize: "0.85rem",
        }}
      >
        📝 {shown}
      </div>
      {isLong && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          style={{
            marginTop: "0.3rem",
            background: "transparent",
            border: "none",
            color: "#c2410c",
            fontWeight: 800,
            fontSize: "0.8rem",
            cursor: "pointer",
            fontFamily: "inherit",
            padding: 0,
          }}
        >
          {expanded ? "▲ Riduci" : "▼ Espandi"}
        </button>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Modale Modifica / Sposta Appuntamento (Segreteria)                  */
/* ------------------------------------------------------------------ */

interface AppuntamentoFormState {
  tipo: Appointment["tipo"];
  nome: string;
  cognome: string;
  partnerNome: string;
  partnerCognome: string;
  telefono: string;
  email: string;
  dataAppuntamento: string;
  orarioAppuntamento: string;
  dataEventoPresunta: string;
  interesse: Appointment["interesse"];
  ospitiPrevisti: string;
  canale: Appointment["canale"];
  stato: Appointment["stato"];
  note: string;
}

const modalInput: CSSProperties = {
  padding: "0.7rem 0.85rem",
  borderRadius: "10px",
  border: "1px solid #e0ddd9",
  fontFamily: "inherit",
  fontSize: "0.95rem",
  background: "#fff",
  color: "#2c2a27",
  width: "100%",
  boxSizing: "border-box",
};

const modalLabel: CSSProperties = {
  display: "grid",
  gap: "0.25rem",
  fontSize: "0.78rem",
  fontWeight: 800,
  color: "#6a6764",
};

function formFromSegreteriaAppointment(a: Appointment): AppuntamentoFormState {
  return {
    tipo: a.tipo,
    nome: a.nome || "",
    cognome: a.cognome || "",
    partnerNome: a.partnerNome || "",
    partnerCognome: a.partnerCognome || "",
    telefono: a.telefono || "",
    email: a.email || "",
    dataAppuntamento: a.dataAppuntamento || "",
    orarioAppuntamento: a.orarioAppuntamento || "",
    dataEventoPresunta: a.dataEventoPresunta || "",
    interesse: a.interesse,
    ospitiPrevisti: a.ospitiPrevisti && a.ospitiPrevisti > 0 ? String(a.ospitiPrevisti) : "",
    canale: a.canale,
    stato: a.stato,
    note: a.note || "",
  };
}

function ModificaDettagliModal({
  appointment,
  onClose,
  onUpdated,
  onError,
}: {
  appointment: Appointment;
  onClose: () => void;
  onUpdated: (appointment: Appointment) => void;
  onError: (msg: string) => void;
}) {
  const [form, setForm] = useState<AppuntamentoFormState>(() => formFromSegreteriaAppointment(appointment));
  const [saving, setSaving] = useState(false);

  const set = <K extends keyof AppuntamentoFormState>(key: K, value: AppuntamentoFormState[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  const handleSubmit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    setSaving(true);
    try {
      const isWedding = form.tipo === "wedding";
      const dataOra = form.dataAppuntamento && form.orarioAppuntamento
        ? `${form.dataAppuntamento}T${form.orarioAppuntamento}`
        : form.dataAppuntamento;

      const res = await updateAppointmentDetailsAction(appointment.id, {
        tipo: form.tipo,
        nome: form.nome,
        cognome: form.cognome || undefined,
        partnerNome: isWedding ? form.partnerNome || undefined : undefined,
        partnerCognome: isWedding ? form.partnerCognome || undefined : undefined,
        telefono: form.telefono,
        email: form.email || undefined,
        dataOra,
        dataAppuntamento: form.dataAppuntamento,
        orarioAppuntamento: form.orarioAppuntamento,
        dataEventoPresunta: form.dataEventoPresunta || undefined,
        interesse: form.interesse,
        ospitiPrevisti: form.ospitiPrevisti ? Number(form.ospitiPrevisti) : undefined,
        canale: form.canale,
        stato: form.stato,
        note: form.note || undefined,
      });

      if (res.success && res.appointment) {
        onUpdated(res.appointment);
      } else {
        onError(res.error || "Impossibile salvare le modifiche.");
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Modifica appuntamento"
      onClick={onClose}
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(30,27,24,0.55)",
        display: "flex",
        alignItems: "flex-start",
        justifyContent: "center",
        padding: "3vh 1rem",
        overflowY: "auto",
        zIndex: 1200,
      }}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(ev) => ev.stopPropagation()}
        style={{
          background: "#fcfbfa",
          borderRadius: "20px",
          width: "min(820px, 100%)",
          padding: "1.7rem 1.9rem 2rem",
          boxShadow: "0 24px 60px rgba(0,0,0,0.3)",
          border: "1px solid #efe7db",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "1rem" }}>
          <div>
            <span style={{ textTransform: "uppercase", letterSpacing: "2px", fontSize: "0.74rem", color: "#e58c2c", fontWeight: 800 }}>
              Segreteria · Modifica rapida
            </span>
            <h2 style={{ margin: "0.25rem 0 0", fontFamily: "Georgia, 'Playfair Display', serif", fontSize: "1.6rem", color: "#1e1b18" }}>
              ✏️ Modifica / Sposta Appuntamento
            </h2>
            <p style={{ margin: "0.2rem 0 0", color: "#6a6764", fontSize: "0.9rem" }}>
              {displayName(appointment)} · attualmente {formatDataLunga(appointment.dataAppuntamento)}
              {appointment.orarioAppuntamento ? ` · ore ${appointment.orarioAppuntamento}` : ""}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Chiudi"
            style={{ background: "transparent", border: "none", fontSize: "1.5rem", cursor: "pointer", color: "#6a6764", lineHeight: 1 }}
          >
            ✕
          </button>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "0.85rem", marginTop: "1.3rem" }}>
          <label style={modalLabel}>
            Categoria *
            <select value={form.tipo} onChange={(ev) => set("tipo", ev.target.value as Appointment["tipo"])} style={modalInput}>
              <option value="wedding">💍 Wedding (Matrimonio)</option>
              <option value="privato">🎉 Evento Privato</option>
            </select>
          </label>
          <label style={modalLabel}>
            Nome referente / sposo/a *
            <input value={form.nome} onChange={(ev) => set("nome", ev.target.value)} style={modalInput} required />
          </label>
          <label style={modalLabel}>
            Cognome
            <input value={form.cognome} onChange={(ev) => set("cognome", ev.target.value)} style={modalInput} />
          </label>

          {form.tipo === "wedding" && (
            <>
              <label style={modalLabel}>
                Nome partner
                <input value={form.partnerNome} onChange={(ev) => set("partnerNome", ev.target.value)} style={modalInput} />
              </label>
              <label style={modalLabel}>
                Cognome partner
                <input value={form.partnerCognome} onChange={(ev) => set("partnerCognome", ev.target.value)} style={modalInput} />
              </label>
            </>
          )}

          <label style={modalLabel}>
            Telefono cellulare *
            <input value={form.telefono} onChange={(ev) => set("telefono", ev.target.value)} style={modalInput} required />
          </label>
          <label style={modalLabel}>
            Email
            <input type="email" value={form.email} onChange={(ev) => set("email", ev.target.value)} style={modalInput} />
          </label>

          <label style={modalLabel}>
            Data appuntamento *
            <input type="date" value={form.dataAppuntamento} onChange={(ev) => set("dataAppuntamento", ev.target.value)} style={modalInput} required />
          </label>
          <label style={modalLabel}>
            Orario
            <input type="time" value={form.orarioAppuntamento} onChange={(ev) => set("orarioAppuntamento", ev.target.value)} style={modalInput} />
          </label>
          <label style={modalLabel}>
            Periodo evento presunto
            <input value={form.dataEventoPresunta} onChange={(ev) => set("dataEventoPresunta", ev.target.value)} style={modalInput} placeholder="Es. Luglio 2027" />
          </label>

          <label style={modalLabel}>
            Interesse / Formula
            <select value={form.interesse} onChange={(ev) => set("interesse", ev.target.value as Appointment["interesse"])} style={modalInput}>
              <option value="da_definire">Da consigliare</option>
              <option value="esclusiva">Esclusiva Location</option>
              <option value="semi_esclusiva">Semi-Esclusività</option>
              <option value="sala_bianca">Semi-Esclusività Sala Bianca</option>
              <option value="sala_tufo">Semi-Esclusività Sala Tufo</option>
            </select>
          </label>
          <label style={modalLabel}>
            Ospiti previsti
            <input type="number" min="0" value={form.ospitiPrevisti} onChange={(ev) => set("ospitiPrevisti", ev.target.value)} style={modalInput} />
          </label>
          <label style={modalLabel}>
            Canale di provenienza
            <select value={form.canale} onChange={(ev) => set("canale", ev.target.value as Appointment["canale"])} style={modalInput}>
              <option value="telefono">📞 Telefono</option>
              <option value="sito_web">🌐 Sito Web</option>
              <option value="whatsapp">💬 WhatsApp</option>
              <option value="instagram">📸 Instagram</option>
              <option value="passaparola">🗣️ Passaparola</option>
            </select>
          </label>
          <label style={modalLabel}>
            Stato
            <select value={form.stato} onChange={(ev) => set("stato", ev.target.value as Appointment["stato"])} style={modalInput}>
              <option value="da_confermare">🟡 Da confermare</option>
              <option value="confermato">🟢 Confermato</option>
              <option value="effettuato">🟣 Effettuato</option>
              <option value="annullato">⚪ Annullato</option>
            </select>
          </label>
        </div>

        <label style={{ ...modalLabel, marginTop: "0.9rem" }}>
          Note
          <textarea
            value={form.note}
            onChange={(ev) => set("note", ev.target.value)}
            rows={4}
            style={{ ...modalInput, minHeight: "120px", resize: "vertical", lineHeight: 1.5 }}
            placeholder="Es. interessati alla Sala Tufo, chiedono info sul banqueting…"
          />
        </label>

        <div style={{ display: "flex", justifyContent: "flex-end", gap: "0.6rem", marginTop: "1.4rem" }}>
          <button
            type="button"
            onClick={onClose}
            style={{
              padding: "0.7rem 1.2rem",
              borderRadius: "12px",
              border: "1px solid #e0ddd9",
              background: "#f0eee9",
              color: "#44403c",
              fontWeight: 800,
              fontSize: "0.95rem",
              cursor: "pointer",
              fontFamily: "inherit",
            }}
          >
            Annulla
          </button>
          <button
            type="submit"
            disabled={saving}
            style={{
              padding: "0.7rem 1.4rem",
              borderRadius: "12px",
              border: "1px solid #c9791f",
              background: "linear-gradient(135deg, #e58c2c 0%, #c9791f 100%)",
              color: "#fff",
              fontWeight: 800,
              fontSize: "0.95rem",
              cursor: saving ? "wait" : "pointer",
              opacity: saving ? 0.75 : 1,
              fontFamily: "inherit",
            }}
          >
            {saving ? "Salvataggio…" : "Salva Modifiche"}
          </button>
        </div>
      </form>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Calendario mensile disponibilità (riutilizzabile)                   */
/* ------------------------------------------------------------------ */

const monthNavBtn: CSSProperties = {
  width: "46px",
  height: "46px",
  borderRadius: "12px",
  border: "1px solid #e0ddd9",
  background: "#fff",
  color: "#1e3a2f",
  fontWeight: 800,
  fontSize: "1rem",
  cursor: "pointer",
  fontFamily: "inherit",
};

function CalendarioMese({
  month,
  onPrev,
  onNext,
  onToday,
  reservations,
  quickOptions,
  selectedDates = [],
  highlightIso,
  onDayClick,
  disableOccupied = false,
  dayCellMinHeight = 76,
}: {
  month: YearMonth;
  onPrev: () => void;
  onNext: () => void;
  onToday?: () => void;
  reservations: ReservationLite[];
  quickOptions: QuickCalendarOptionLocal[];
  selectedDates?: string[];
  highlightIso?: string;
  onDayClick?: (iso: string) => void;
  disableOccupied?: boolean;
  dayCellMinHeight?: number;
}) {
  const cells = useMemo(() => buildMonthGrid(month), [month]);
  const todayIso = toIsoDate(new Date());

  return (
    <div>
      {/* Header del mese */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "0.6rem",
          marginBottom: "0.9rem",
        }}
      >
        <button type="button" onClick={onPrev} aria-label="Mese precedente" style={monthNavBtn}>
          ◀
        </button>
        <div style={{ textAlign: "center" }}>
          <div
            style={{
              fontFamily: "Georgia, 'Playfair Display', serif",
              fontSize: "1.5rem",
              fontWeight: 800,
              color: "#1e3a2f",
            }}
          >
            {monthLabel(month)}
          </div>
          {onToday && (
            <button
              type="button"
              onClick={onToday}
              style={{ ...monthNavBtn, width: "auto", height: "auto", padding: "0.2rem 0.7rem", fontSize: "0.72rem", marginTop: "0.25rem" }}
            >
              Oggi
            </button>
          )}
        </div>
        <button type="button" onClick={onNext} aria-label="Mese successivo" style={monthNavBtn}>
          ▶
        </button>
      </div>

      {/* Giorni della settimana */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: "0.3rem", marginBottom: "0.3rem" }}>
        {GIORNI_SETTIMANA.map((g) => (
          <div
            key={g}
            style={{
              textAlign: "center",
              fontSize: "0.7rem",
              fontWeight: 800,
              color: "#9a948c",
              textTransform: "uppercase",
              letterSpacing: "0.5px",
            }}
          >
            {g}
          </div>
        ))}
      </div>

      {/* Griglia giorni */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: "0.3rem" }}>
        {cells.map((iso, idx) => {
          if (!iso) return <div key={`empty-${idx}`} style={{ minHeight: dayCellMinHeight }} />;
          const av = computeDayAvailability(iso, reservations, quickOptions);
          const isSelected = selectedDates.includes(iso);
          const isToday = iso === todayIso;
          const isHighlight = highlightIso === iso;
          const clickable = Boolean(onDayClick) && (!disableOccupied || av.status !== "occupato");
          const dayNum = Number(iso.slice(8, 10));
          const dow = new Date(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, dayNum).getDay();
          return (
            <button
              key={iso}
              type="button"
              disabled={!clickable}
              onClick={() => clickable && onDayClick?.(iso)}
              aria-label={`${formatDataCandidata(iso)} — ${av.label}`}
              aria-pressed={isSelected}
              style={{
                position: "relative",
                minHeight: dayCellMinHeight,
                borderRadius: "12px",
                border: isSelected
                  ? "3px solid #3b82f6"
                  : isHighlight
                    ? "3px solid #1e3a2f"
                    : `1px solid ${av.border}`,
                background: av.bg,
                color: av.color,
                cursor: clickable ? "pointer" : "default",
                opacity: av.status === "occupato" && disableOccupied ? 0.55 : 1,
                fontFamily: "inherit",
                padding: "0.35rem 0.2rem",
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                gap: "0.05rem",
              }}
            >
              {isToday && (
                <span style={{ position: "absolute", top: "3px", left: "4px", fontSize: "0.52rem", fontWeight: 800 }}>
                  OGGI
                </span>
              )}
              {isSelected && (
                <span style={{ position: "absolute", top: "1px", right: "3px", fontSize: "0.8rem" }}>🌟</span>
              )}
              <span style={{ fontSize: "1rem", fontWeight: 800, lineHeight: 1 }}>{dayNum}</span>
              <span style={{ fontSize: "0.58rem", fontWeight: 700, opacity: 0.85 }}>{GIORNI[dow]}</span>
              <span style={{ fontSize: "0.8rem", lineHeight: 1 }} aria-hidden>
                {av.status === "libero" ? "🟢" : av.status === "occupato" ? "🔴" : "🟡"}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function LegendaDisponibilita() {
  const voci: { bg: string; border: string; label: string }[] = [
    { bg: "#dcfce7", border: "#86efac", label: "🟢 Villa Libera" },
    { bg: "#fef3c7", border: "#fcd34d", label: "🟡 Opzionata / Parzialmente occupata" },
    { bg: "#fee2e2", border: "#fca5a5", label: "🔴 Occupata (matrimonio/evento)" },
    { bg: "#dbeafe", border: "#3b82f6", label: "🌟 Data Candidata Sposi" },
  ];
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: "0.6rem" }}>
      {voci.map((v) => (
        <span
          key={v.label}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "0.4rem",
            background: v.bg,
            border: `1px solid ${v.border}`,
            borderRadius: "999px",
            padding: "0.35rem 0.8rem",
            fontSize: "0.8rem",
            fontWeight: 700,
            color: "#3f3a35",
          }}
        >
          {v.label}
        </span>
      ))}
    </div>
  );
}

function CalendarioDisponibilita({
  reservations,
  quickOptions,
}: {
  reservations: ReservationLite[];
  quickOptions: QuickCalendarOptionLocal[];
}) {
  const todayIso = toIsoDate(new Date());
  const todayParts = todayIso.split("-");
  const [month, setMonth] = useState<YearMonth>({
    year: Number(todayParts[0]) || 2026,
    month: (Number(todayParts[1]) || 1) - 1,
  });
  const [dayDetail, setDayDetail] = useState<string | null>(null);

  const detail = dayDetail ? computeDayAvailability(dayDetail, reservations, quickOptions) : null;

  return (
    <div>
      <div style={{ marginBottom: "1.2rem" }}>
        <h2
          style={{
            fontFamily: "Georgia, 'Playfair Display', serif",
            fontSize: "1.8rem",
            margin: "0 0 0.35rem 0",
            color: "#1e1b18",
          }}
        >
          📆 Calendario Disponibilità Location
        </h2>
        <p style={{ color: "#57534e", fontSize: "1rem", margin: 0 }}>
          Il colpo d&apos;occhio mensile della villa: usa questa vista per rispondere al telefono e comunicare subito le
          date libere, opzionate o già occupate.
        </p>
      </div>

      <div style={{ marginBottom: "1.2rem" }}>
        <LegendaDisponibilita />
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 280px), 1fr))",
          gap: "1.2rem",
          alignItems: "start",
        }}
      >
        <div style={{ ...cardStyle, padding: "1.3rem 1.4rem" }}>
          <CalendarioMese
            month={month}
            onPrev={() => setMonth((m) => addMonths(m, -1))}
            onNext={() => setMonth((m) => addMonths(m, 1))}
            onToday={() => setMonth({ year: Number(todayParts[0]) || 2026, month: (Number(todayParts[1]) || 1) - 1 })}
            reservations={reservations}
            quickOptions={quickOptions}
            highlightIso={dayDetail ?? undefined}
            onDayClick={setDayDetail}
            dayCellMinHeight={90}
          />
        </div>

        <div style={{ ...cardStyle, padding: "1.3rem 1.4rem" }}>
          <h3 style={{ margin: "0 0 0.7rem", fontSize: "1.05rem", color: "#1e3a2f" }}>
            {dayDetail ? formatDataCandidata(dayDetail) : "Dettaglio giornata"}
          </h3>
          {detail && dayDetail ? (
            <div style={{ display: "grid", gap: "0.6rem" }}>
              <span
                style={{
                  background: detail.bg,
                  border: `1px solid ${detail.border}`,
                  color: detail.color,
                  borderRadius: "12px",
                  padding: "0.7rem 0.9rem",
                  fontWeight: 800,
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "0.5rem",
                }}
              >
                {detail.status === "libero"
                  ? "🟢"
                  : detail.status === "occupato"
                    ? "🔴"
                    : "🟡"}{" "}
                {detail.label}
              </span>
              {detail.status === "semi" && (
                <div style={{ display: "grid", gap: "0.3rem", fontSize: "0.9rem", color: "#57534e" }}>
                  <span>{detail.pranzoOccupato ? "🍽️ Pranzo: impegnato" : "🍽️ Pranzo: libero"}</span>
                  <span>{detail.cenaOccupato ? "🌙 Cena: impegnata" : "🌙 Cena: libera"}</span>
                </div>
              )}
            </div>
          ) : (
            <p style={{ color: "#9a948c", fontSize: "0.92rem", margin: 0 }}>
              Tocca un giorno nel calendario per vedere lo stato di disponibilità e comunicarlo al telefono.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Catalogo servizi & spazi integrato nella scheda preferenze          */
/* ------------------------------------------------------------------ */

function CatalogoServizi({
  selected,
  onToggle,
}: {
  selected: string[];
  onToggle: (title: string) => void;
}) {
  const [category, setCategory] = useState<TourCategory | "tutti">("tutti");
  const [search, setSearch] = useState("");
  const [lightbox, setLightbox] = useState<{ gallery: string[]; index: number; title: string } | null>(null);

  const filtered = useMemo(() => {
    const terms = normalize(search).split(/\s+/).filter(Boolean);
    return TOUR_ITEMS.filter((item) => {
      if (category !== "tutti" && item.category !== category) return false;
      if (terms.length === 0) return true;
      const hay = normalize(`${item.name} ${item.moment} ${item.description}`);
      return terms.every((t) => hay.includes(t));
    });
  }, [category, search]);

  const categoryIcon: Record<TourCategory, string> = {
    spazi: "🏛️",
    gastronomia: "🍽️",
    scenografie: "✨",
    rito: "💍",
    openbar: "🍹",
    musica: "🎵",
  };

  const isSelected = (item: TourItem) => selected.some((s) => s.toLowerCase() === item.name.toLowerCase());

  const move = (delta: number) =>
    setLightbox((prev) => {
      if (!prev) return prev;
      const next = (prev.index + delta + prev.gallery.length) % prev.gallery.length;
      return { ...prev, index: next };
    });

  return (
    <div>
      {/* Riepilogo servizi selezionati */}
      <div style={{ marginBottom: "1rem" }}>
        <div style={{ fontWeight: 800, color: "#166534", fontSize: "0.9rem", marginBottom: "0.6rem" }}>
          {selected.length} {selected.length === 1 ? "servizio/spazio desiderato" : "servizi/spazi desiderati"}
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.45rem" }}>
          {selected.map((s) => (
            <span
              key={s}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "0.45rem",
                background: "#f0fdf4",
                border: "1px solid #86efac",
                color: "#166534",
                borderRadius: "999px",
                padding: "0.45rem 0.85rem",
                fontWeight: 800,
                fontSize: "0.85rem",
              }}
            >
              ✨ {s}
              <button
                type="button"
                onClick={() => onToggle(s)}
                aria-label={`Rimuovi ${s}`}
                style={{ border: "none", background: "transparent", color: "#166534", fontWeight: 800, cursor: "pointer", fontSize: "1rem", lineHeight: 1, padding: 0 }}
              >
                ✕
              </button>
            </span>
          ))}
          {selected.length === 0 && (
            <span style={{ color: "#9a948c", fontStyle: "italic", fontSize: "0.9rem" }}>
              Nessun servizio ancora desiderato: tocca ➕ sulle card qui sotto.
            </span>
          )}
        </div>
      </div>

      {/* Ricerca + filtri */}
      <div style={{ display: "grid", gap: "0.7rem", marginBottom: "1rem" }}>
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="🔍 Cerca servizio o spazio…"
          aria-label="Cerca servizio o spazio"
          style={{
            width: "100%",
            boxSizing: "border-box",
            padding: "0.8rem 1rem",
            borderRadius: "12px",
            border: "1px solid #e0ddd9",
            fontFamily: "inherit",
            fontSize: "1rem",
            background: "#fff",
            color: "#2c2a27",
          }}
        />
        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.45rem" }}>
          {TOUR_CATEGORIES.map((c) => (
            <FilterPill key={c.key} active={category === c.key} onClick={() => setCategory(c.key)} tone={c.key === "tutti" ? "orange" : "dark"}>
              {c.label}
            </FilterPill>
          ))}
        </div>
      </div>

      {/* Card catalogo */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(250px, 1fr))", gap: "1rem" }}>
        {filtered.map((item) => {
          const preferred = isSelected(item);
          return (
            <div
              key={item.id}
              style={{
                background: "#fff",
                borderRadius: "16px",
                overflow: "hidden",
                boxShadow: "0 6px 18px rgba(0,0,0,0.06)",
                border: preferred ? "2px solid #16a34a" : "1px solid #e5dfd5",
                display: "flex",
                flexDirection: "column",
              }}
            >
              <button
                type="button"
                onClick={() => setLightbox({ gallery: item.gallery, index: 0, title: item.name })}
                aria-label={`Ingrandisci ${item.name}`}
                style={{ padding: 0, border: "none", background: "none", cursor: "zoom-in", position: "relative", height: "160px", width: "100%" }}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={item.gallery[0]} alt={item.name} style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
                <span
                  style={{
                    position: "absolute",
                    top: "8px",
                    left: "8px",
                    background: "rgba(30,27,24,0.85)",
                    color: "#fcfbf9",
                    padding: "3px 8px",
                    borderRadius: "8px",
                    fontSize: "0.68rem",
                    fontWeight: 700,
                  }}
                >
                  {categoryIcon[item.category]} {item.moment}
                </span>
                {preferred && (
                  <span style={{ position: "absolute", top: "8px", right: "8px", background: "#16a34a", color: "#fff", padding: "3px 8px", borderRadius: "8px", fontSize: "0.68rem", fontWeight: 800 }}>
                    ✅ Desiderato
                  </span>
                )}
              </button>

              <div style={{ padding: "0.9rem", flex: 1, display: "flex", flexDirection: "column" }}>
                <h4 style={{ fontFamily: "Georgia, 'Playfair Display', serif", fontSize: "1.02rem", margin: "0 0 0.4rem", color: "#1e1b18" }}>
                  {item.name}
                </h4>
                <p style={{ color: "#57534e", fontSize: "0.84rem", lineHeight: 1.45, margin: "0 0 0.8rem" }}>{item.description}</p>
                <button
                  type="button"
                  onClick={() => onToggle(item.name)}
                  style={{
                    marginTop: "auto",
                    width: "100%",
                    minHeight: "48px",
                    borderRadius: "12px",
                    border: "none",
                    background: preferred
                      ? "linear-gradient(135deg, #16a34a 0%, #15803d 100%)"
                      : "linear-gradient(135deg, #e58c2c 0%, #c9791f 100%)",
                    color: "#fff",
                    fontWeight: 800,
                    fontSize: "0.9rem",
                    cursor: "pointer",
                    fontFamily: "inherit",
                    lineHeight: 1.25,
                  }}
                >
                  {preferred ? "✅ Desiderato dagli sposi · Rimuovi ✕" : "➕ Aggiungi ai desideri"}
                </button>
              </div>
            </div>
          );
        })}

        {filtered.length === 0 && (
          <div style={{ gridColumn: "1 / -1", background: "#fff", border: "1px dashed #e0ddd9", borderRadius: "14px", padding: "2rem", textAlign: "center", color: "#9a948c" }}>
            Nessun servizio o spazio corrisponde alla ricerca.
          </div>
        )}
      </div>

      {lightbox && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={lightbox.title}
          onClick={() => setLightbox(null)}
          style={{ position: "fixed", inset: 0, background: "rgba(20,18,16,0.94)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1300, padding: "2rem" }}
        >
          <button
            type="button"
            onClick={() => setLightbox(null)}
            aria-label="Chiudi"
            style={{ position: "absolute", top: "1.2rem", right: "1.4rem", background: "rgba(255,255,255,0.14)", color: "#fff", border: "none", borderRadius: "999px", width: "52px", height: "52px", fontSize: "1.5rem", cursor: "pointer" }}
          >
            ✕
          </button>
          <button type="button" onClick={(e) => { e.stopPropagation(); move(-1); }} aria-label="Foto precedente" style={lightboxNav("left")}>
            ‹
          </button>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={lightbox.gallery[lightbox.index]}
            alt={lightbox.title}
            onClick={(e) => e.stopPropagation()}
            style={{ maxWidth: "min(1100px, 92vw)", maxHeight: "86vh", objectFit: "contain", borderRadius: "14px", boxShadow: "0 30px 80px rgba(0,0,0,0.5)" }}
          />
          <button type="button" onClick={(e) => { e.stopPropagation(); move(1); }} aria-label="Foto successiva" style={lightboxNav("right")}>
            ›
          </button>
          <div style={{ position: "absolute", bottom: "1.4rem", left: "50%", transform: "translateX(-50%)", color: "#f5efe6", fontWeight: 700, fontSize: "0.95rem", background: "rgba(0,0,0,0.35)", padding: "0.45rem 1rem", borderRadius: "999px" }}>
            {lightbox.title} · {lightbox.index + 1}/{lightbox.gallery.length}
          </div>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Tour fotografico + lightbox                                         */
/* ------------------------------------------------------------------ */

function TourFotografico({
  appointments,
  activeAppointmentId,
  onSelectAppointment,
  onToggleService,
  pendingKey,
}: {
  appointments: Appointment[];
  activeAppointmentId: string | null;
  onSelectAppointment: (id: string | null) => void;
  onToggleService: (appointmentId: string, serviceTitle: string, makeActive?: boolean) => void;
  pendingKey: string | null;
}) {
  const [lightbox, setLightbox] = useState<{ gallery: string[]; index: number; title: string } | null>(null);
  const [category, setCategory] = useState<TourCategory | "tutti">("tutti");
  const [search, setSearch] = useState("");

  const todayIso = toIsoDate(new Date());
  const activeAppointment = appointments.find((a) => a.id === activeAppointmentId) || null;
  const activeName = activeAppointment ? displayName(activeAppointment) : null;
  const selectVisitRef = useRef<HTMLSelectElement | null>(null);

  // Filtra solo le visite recenti e future (max 80) per evitare migliaia di nodi <option> su iPad
  const selectableAppointments = useMemo(() => {
    const cutoff = addDays(todayIso, -14);
    const recent = appointments
      .filter((a) => !a.dataAppuntamento || a.dataAppuntamento >= cutoff)
      .sort((a, b) => String(a.dataAppuntamento || "9999").localeCompare(String(b.dataAppuntamento || "9999")))
      .slice(0, 80);
    if (activeAppointment && !recent.some((a) => a.id === activeAppointment.id)) {
      return [activeAppointment, ...recent];
    }
    return recent;
  }, [appointments, todayIso, activeAppointment]);

  const filtered = useMemo(() => {
    const terms = normalize(search).split(/\s+/).filter(Boolean);
    return TOUR_ITEMS.filter((item) => {
      if (category !== "tutti" && item.category !== category) return false;
      if (terms.length === 0) return true;
      const hay = normalize(`${item.name} ${item.moment} ${item.description}`);
      return terms.every((t) => hay.includes(t));
    });
  }, [category, search]);

  const preferredList = (): string[] => {
    const p = activeAppointment?.preferenze;
    if (!p) return [];
    if (Array.isArray(p.preferenzeServizi) && p.preferenzeServizi.length > 0) return p.preferenzeServizi;
    return Array.isArray(p.serviziInteresse) ? p.serviziInteresse : [];
  };

  const isPreferred = (item: TourItem): boolean =>
    preferredList().some((s) => s.toLowerCase() === item.name.toLowerCase());

  const close = () => setLightbox(null);
  const move = (delta: number) =>
    setLightbox((prev) => {
      if (!prev) return prev;
      const next = (prev.index + delta + prev.gallery.length) % prev.gallery.length;
      return { ...prev, index: next };
    });

  const categoryIcon: Record<TourCategory, string> = {
    spazi: "🏛️",
    gastronomia: "🍽️",
    scenografie: "✨",
    rito: "💍",
    openbar: "🍹",
    musica: "🎵",
  };

  return (
    <div>
      {/* Banner Visita Sposi in Corso */}
      <div
        style={{
          position: "sticky",
          top: "0.5rem",
          zIndex: 6,
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "1rem",
          background: "linear-gradient(135deg, #1e3a2f 0%, #2f5a48 100%)",
          color: "#f5efe6",
          borderRadius: "16px",
          padding: "1rem 1.3rem",
          marginBottom: "1.4rem",
          boxShadow: "0 12px 30px rgba(30,58,47,0.25)",
        }}
      >
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: "0.74rem", letterSpacing: "1.5px", textTransform: "uppercase", fontWeight: 800, color: "#f0c98a" }}>
            👤 Visita Sposi in Corso
          </div>
          <div style={{ fontFamily: "Georgia, 'Playfair Display', serif", fontSize: "1.35rem", fontWeight: 700 }}>
            {activeName || "Nessuna visita selezionata"}
          </div>
          {activeAppointment && (
            <div style={{ fontSize: "0.85rem", opacity: 0.85 }}>
              {formatDataBreve(activeAppointment.dataAppuntamento)}
              {activeAppointment.orarioAppuntamento ? ` · ore ${activeAppointment.orarioAppuntamento}` : ""} ·{" "}
              {preferredList().length} servizi preferiti
            </div>
          )}
        </div>
        <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.74rem", fontWeight: 800, color: "#f0c98a", minWidth: "min(340px, 100%)" }}>
          Cambia coppia del tour
          <select
            ref={selectVisitRef}
            value={activeAppointmentId ?? ""}
            onChange={(e) => onSelectAppointment(e.target.value || null)}
            style={{
              padding: "0.7rem 0.9rem",
              borderRadius: "10px",
              border: "1px solid rgba(255,255,255,0.35)",
              background: "#ffffff",
              color: "#1e1b18",
              fontWeight: 700,
              fontSize: "0.95rem",
              fontFamily: "inherit",
              width: "100%",
            }}
          >
            <option value="">— Seleziona una visita ({selectableAppointments.length} prossime) —</option>
            {selectableAppointments.map((a) => (
              <option key={a.id} value={a.id}>
                {displayName(a)} · {formatDataBreve(a.dataAppuntamento)}
                {a.dataAppuntamento === todayIso ? " ☀️ Oggi" : ""}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div style={{ marginBottom: "1.2rem" }}>
        <h2
          style={{
            fontFamily: "Georgia, 'Playfair Display', serif",
            fontSize: "1.8rem",
            margin: "0 0 0.35rem 0",
            color: "#1e1b18",
          }}
        >
          🌿 Tour Fotografico Servizi
        </h2>
        <p style={{ color: "#57534e", fontSize: "1rem", margin: 0 }}>
          Mostra agli sposi gli spazi della villa e tutti i servizi esclusivi del catalogo, con foto in alta
          definizione. Tocca una card per assegnare la preferenza alla visita in corso.
        </p>
      </div>

      {/* Ricerca + filtri categoria */}
      <div style={{ display: "grid", gap: "0.8rem", marginBottom: "1.4rem" }}>
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="🔍 Cerca servizio o spazio…"
          aria-label="Cerca servizio o spazio"
          style={{
            width: "100%",
            boxSizing: "border-box",
            padding: "0.85rem 1rem",
            borderRadius: "12px",
            border: "1px solid #e0ddd9",
            fontFamily: "inherit",
            fontSize: "1.02rem",
            background: "#fff",
            color: "#2c2a27",
          }}
        />
        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
          {TOUR_CATEGORIES.map((c) => (
            <FilterPill
              key={c.key}
              active={category === c.key}
              onClick={() => setCategory(c.key)}
              tone={c.key === "tutti" ? "orange" : "dark"}
            >
              {c.label}
            </FilterPill>
          ))}
        </div>
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 280px), 1fr))",
          gap: "1.4rem",
        }}
      >
        {filtered.map((item) => {
          const preferred = isPreferred(item);
          const pending = Boolean(
            activeAppointment && pendingKey === `${activeAppointment.id}::${item.name}`
          );
          return (
            <div
              key={item.id}
              style={{
                background: "#fff",
                borderRadius: "18px",
                overflow: "hidden",
                boxShadow: "0 8px 24px rgba(0,0,0,0.06)",
                border: preferred ? "2px solid #16a34a" : "1px solid #e5dfd5",
                display: "flex",
                flexDirection: "column",
              }}
            >
              <button
                type="button"
                onClick={() => setLightbox({ gallery: item.gallery, index: 0, title: item.name })}
                style={{ padding: 0, border: "none", background: "none", cursor: "zoom-in", position: "relative", height: "230px", width: "100%" }}
                aria-label={`Ingrandisci ${item.name}`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={item.gallery[0]}
                  alt={item.name}
                  style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
                />
                <span
                  style={{
                    position: "absolute",
                    top: "12px",
                    left: "12px",
                    background: "rgba(30, 27, 24, 0.85)",
                    color: "#fcfbf9",
                    padding: "4px 10px",
                    borderRadius: "8px",
                    fontSize: "0.75rem",
                    fontWeight: 700,
                    border: "1px solid rgba(229,140,44,0.4)",
                  }}
                >
                  {categoryIcon[item.category]} {item.moment}
                </span>
                {preferred && (
                  <span
                    style={{
                      position: "absolute",
                      top: "12px",
                      right: "12px",
                      background: "#16a34a",
                      color: "#fff",
                      padding: "4px 10px",
                      borderRadius: "8px",
                      fontSize: "0.75rem",
                      fontWeight: 800,
                    }}
                  >
                    ✅ Preferito
                  </span>
                )}
                <span
                  style={{
                    position: "absolute",
                    bottom: "12px",
                    right: "12px",
                    background: "rgba(255,255,255,0.92)",
                    color: "#1e1b18",
                    padding: "4px 10px",
                    borderRadius: "8px",
                    fontSize: "0.75rem",
                    fontWeight: 800,
                  }}
                >
                  🔍 Alta definizione
                </span>
              </button>

              <div style={{ padding: "1.3rem", flex: 1, display: "flex", flexDirection: "column" }}>
                <h3
                  style={{
                    fontFamily: "Georgia, 'Playfair Display', serif",
                    fontSize: "1.3rem",
                    margin: "0 0 0.5rem 0",
                    color: "#1e1b18",
                  }}
                >
                  {item.name}
                </h3>
                <p style={{ color: "#57534e", fontSize: "0.92rem", lineHeight: 1.5, margin: "0 0 1rem 0" }}>
                  {item.description}
                </p>

                <div style={{ display: "flex", gap: "0.5rem", marginTop: "auto", overflowX: "auto" }}>
                  {item.gallery.map((src, idx) => (
                    <button
                      key={src + idx}
                      type="button"
                      onClick={() => setLightbox({ gallery: item.gallery, index: idx, title: item.name })}
                      style={{
                        padding: 0,
                        border: "1px solid #e5dfd5",
                        borderRadius: "10px",
                        overflow: "hidden",
                        cursor: "pointer",
                        flex: "0 0 74px",
                        height: "58px",
                        background: "#f5f2eb",
                      }}
                      aria-label={`Apri foto ${idx + 1} di ${item.name}`}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={src} alt="" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
                    </button>
                  ))}
                </div>

                {/* Box preferenza (cerchiato in rosso nello screenshot) */}
                <div
                  style={{
                    marginTop: "1.1rem",
                    padding: "0.9rem 1rem",
                    borderRadius: "14px",
                    border: "2px solid #e58c2c",
                    background: preferred ? "#f0fdf4" : "#fff7ed",
                  }}
                >
                  {activeAppointment ? (
                    preferred ? (
                      <button
                        type="button"
                        disabled={pending}
                        onClick={() => onToggleService(activeAppointment.id, item.name)}
                        style={{
                          width: "100%",
                          minHeight: "54px",
                          borderRadius: "12px",
                          border: "none",
                          background: "linear-gradient(135deg, #16a34a 0%, #15803d 100%)",
                          color: "#fff",
                          fontWeight: 800,
                          fontSize: "0.95rem",
                          cursor: pending ? "wait" : "pointer",
                          opacity: pending ? 0.7 : 1,
                          fontFamily: "inherit",
                          lineHeight: 1.3,
                        }}
                      >
                        {pending ? "Aggiornamento… ⏳" : `✅ Preferenza assegnata a ${activeName} · ✕ Rimuovi`}
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={pending}
                        onClick={() => onToggleService(activeAppointment.id, item.name)}
                        style={{
                          width: "100%",
                          minHeight: "54px",
                          borderRadius: "12px",
                          border: "none",
                          background: "linear-gradient(135deg, #e58c2c 0%, #c9791f 100%)",
                          color: "#fff",
                          fontWeight: 800,
                          fontSize: "0.98rem",
                          cursor: pending ? "wait" : "pointer",
                          opacity: pending ? 0.7 : 1,
                          fontFamily: "inherit",
                        }}
                      >
                        {pending ? "Assegnazione… ⏳" : `➕ Assegna a ${activeName}`}
                      </button>
                    )
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        if (typeof window !== "undefined") {
                          window.scrollTo({ top: 0, behavior: "smooth" });
                        }
                        selectVisitRef.current?.focus();
                      }}
                      style={{
                        width: "100%",
                        minHeight: "50px",
                        padding: "0.75rem 0.9rem",
                        borderRadius: "10px",
                        border: "1.5px dashed #d6c5ae",
                        background: "#fbf8f3",
                        color: "#7c3f08",
                        fontWeight: 700,
                        fontFamily: "inherit",
                        fontSize: "0.9rem",
                        cursor: "pointer",
                      }}
                    >
                      👤 Seleziona la visita in alto per assegnare ↑
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}

        {filtered.length === 0 && (
          <div
            style={{
              gridColumn: "1 / -1",
              background: "#fff",
              border: "1px dashed #e0ddd9",
              borderRadius: "16px",
              padding: "2.4rem",
              textAlign: "center",
              color: "#9a948c",
            }}
          >
            Nessun servizio o spazio corrisponde alla ricerca.
          </div>
        )}
      </div>

      {lightbox && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={lightbox.title}
          onClick={close}
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(20,18,16,0.92)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 1200,
            padding: "2rem",
          }}
        >
          <button
            type="button"
            onClick={close}
            aria-label="Chiudi"
            style={{
              position: "absolute",
              top: "1.2rem",
              right: "1.4rem",
              background: "rgba(255,255,255,0.14)",
              color: "#fff",
              border: "none",
              borderRadius: "999px",
              width: "52px",
              height: "52px",
              fontSize: "1.5rem",
              cursor: "pointer",
            }}
          >
            ✕
          </button>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              move(-1);
            }}
            aria-label="Foto precedente"
            style={lightboxNav("left")}
          >
            ‹
          </button>

          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={lightbox.gallery[lightbox.index]}
            alt={lightbox.title}
            onClick={(e) => e.stopPropagation()}
            style={{
              maxWidth: "min(1200px, 92vw)",
              maxHeight: "86vh",
              objectFit: "contain",
              borderRadius: "14px",
              boxShadow: "0 30px 80px rgba(0,0,0,0.5)",
            }}
          />

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              move(1);
            }}
            aria-label="Foto successiva"
            style={lightboxNav("right")}
          >
            ›
          </button>

          <div
            style={{
              position: "absolute",
              bottom: "1.4rem",
              left: "50%",
              transform: "translateX(-50%)",
              color: "#f5efe6",
              fontWeight: 700,
              fontSize: "0.95rem",
              background: "rgba(0,0,0,0.35)",
              padding: "0.45rem 1rem",
              borderRadius: "999px",
            }}
          >
            {lightbox.title} · {lightbox.index + 1}/{lightbox.gallery.length}
          </div>
        </div>
      )}
    </div>
  );
}

function lightboxNav(side: "left" | "right"): CSSProperties {
  const style: CSSProperties = {
    position: "absolute",
    top: "50%",
    transform: "translateY(-50%)",
    background: "rgba(255,255,255,0.14)",
    color: "#fff",
    border: "none",
    borderRadius: "999px",
    width: "58px",
    height: "58px",
    fontSize: "2rem",
    lineHeight: 1,
    cursor: "pointer",
  };
  if (side === "left") style.left = "1.4rem";
  else style.right = "1.4rem";
  return style;
}

/* ------------------------------------------------------------------ */
/* Modale Compila Preferenze (touch-friendly)                          */
/* ------------------------------------------------------------------ */

function preferencesFromAppointment(a: Appointment): AppointmentPreferencesInput {
  const p = a.preferenze;
  return {
    stileMood: p?.stileMood || "",
    spaziSelezionati: Array.isArray(p?.spaziSelezionati) ? p!.spaziSelezionati : [],
    tipoCerimonia: p?.tipoCerimonia || "",
    serviziInteresse: Array.isArray(p?.serviziInteresse) ? p!.serviziInteresse : [],
    preferenzeServizi: Array.isArray(p?.preferenzeServizi) ? p!.preferenzeServizi : [],
    dateCandidate: Array.isArray(p?.dateCandidate) ? p!.dateCandidate : [],
    mesePreferenza: p?.mesePreferenza || "",
    musicaNote: p?.musicaNote || "",
    celiaciNote: p?.celiaciNote || "",
    noteGenerali: p?.noteGenerali || "",
  };
}

function PreferenzeModal({
  appointment,
  reservations,
  quickOptions,
  onClose,
  onSaved,
}: {
  appointment: Appointment;
  reservations: ReservationLite[];
  quickOptions: QuickCalendarOptionLocal[];
  onClose: () => void;
  onSaved: (prefs: AppointmentPreferences) => void;
}) {
  const [prefs, setPrefs] = useState<AppointmentPreferencesInput>(() => preferencesFromAppointment(appointment));
  const [saveState, setSaveState] = useState<"saved" | "saving" | "error">("saved");
  const [message, setMessage] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [calMonth, setCalMonth] = useState<YearMonth>(() => {
    const parsed = parseMese(prefs.mesePreferenza) || parseMese(appointment.dataEventoPresunta);
    if (parsed) return parsed;
    const t = new Date();
    return { year: t.getFullYear(), month: t.getMonth() };
  });

  const isWedding = appointment.tipo === "wedding";
  const wa = whatsappNumber(appointment.telefono);

  const prefsRef = useRef(prefs);
  const onSavedRef = useRef(onSaved);
  const dirtyRef = useRef(false);
  const debounceRef = useRef<number | null>(null);

  useEffect(() => {
    prefsRef.current = prefs;
  }, [prefs]);

  useEffect(() => {
    onSavedRef.current = onSaved;
  }, [onSaved]);

  // Evita che un debounce pendente scatti dopo la chiusura del componente.
  useEffect(() => {
    return () => {
      if (debounceRef.current) window.clearTimeout(debounceRef.current);
    };
  }, []);

  const persist = useCallback(
    async (next: AppointmentPreferencesInput) => {
      setSaveState("saving");
      try {
        const res = await saveAppointmentPreferencesAction(appointment.id, next);
        if (res.success) {
          setSaveState("saved");
          dirtyRef.current = false;
          onSavedRef.current({
            ...next,
            updated_at: new Date().toISOString(),
          } as AppointmentPreferences);
        } else {
          setSaveState("error");
          setMessage({ tone: "err", text: res.message || "Errore durante il salvataggio." });
        }
      } catch {
        setSaveState("error");
        setMessage({ tone: "err", text: "Errore di connessione. Riprova." });
      }
    },
    [appointment.id]
  );

  /** Aggiorna lo state e pianifica il salvataggio (immediato o debounced 500ms). */
  const applyChange = useCallback(
    (updater: (prev: AppointmentPreferencesInput) => AppointmentPreferencesInput, immediate: boolean) => {
      const next = updater(prefsRef.current);
      prefsRef.current = next;
      dirtyRef.current = true;
      setPrefs(next);
      if (debounceRef.current) {
        window.clearTimeout(debounceRef.current);
        debounceRef.current = null;
      }
      if (immediate) {
        void persist(next);
      } else {
        debounceRef.current = window.setTimeout(() => {
          debounceRef.current = null;
          void persist(next);
        }, 500);
      }
    },
    [persist]
  );

  const toggle = (key: "spaziSelezionati" | "serviziInteresse" | "preferenzeServizi", value: string) =>
    applyChange((prev) => {
      const current = prev[key] ?? [];
      const next = current.includes(value)
        ? current.filter((v) => v !== value)
        : [...current, value];
      // `preferenzeServizi` e `serviziInteresse` restano allineati tra loro.
      if (key === "preferenzeServizi") {
        const interest = prev.serviziInteresse ?? [];
        const nextInterest = next.includes(value)
          ? interest.includes(value)
            ? interest
            : [...interest, value]
          : interest.filter((v) => v !== value);
        return { ...prev, preferenzeServizi: next, serviziInteresse: nextInterest };
      }
      const tour = prev.preferenzeServizi ?? [];
      const nextTour = next.includes(value)
        ? tour.includes(value)
          ? tour
          : [...tour, value]
        : tour.filter((v) => v !== value);
      return { ...prev, [key]: next, preferenzeServizi: nextTour };
    }, true);

  const setSingle = (key: "stileMood" | "tipoCerimonia", value: string) =>
    applyChange((prev) => ({ ...prev, [key]: prev[key] === value ? "" : value }), true);

  const setNote = (key: "musicaNote" | "celiaciNote" | "noteGenerali", value: string) =>
    applyChange((prev) => ({ ...prev, [key]: value }), false);

  const dateCandidates = prefs.dateCandidate ?? [];

  const changeMonth = (delta: number) => {
    const next = addMonths(calMonth, delta);
    setCalMonth(next);
    applyChange((prev) => ({ ...prev, mesePreferenza: ymKey(next) }), false);
  };

  const toggleDateCandidate = (iso: string) => {
    if (!dateCandidates.includes(iso) && dateCandidates.length >= 4) {
      setMessage({
        tone: "err",
        text: "Puoi selezionare fino a 4 date candidate per la coppia. Rimuovine una per aggiungerne un'altra.",
      });
      window.setTimeout(() => setMessage(null), 3500);
      return;
    }
    applyChange((prev) => {
      const current = prev.dateCandidate ?? [];
      const next = current.includes(iso) ? current.filter((d) => d !== iso) : [...current, iso];
      return { ...prev, dateCandidate: next, mesePreferenza: ymKey(calMonth) };
    }, true);
  };

  const flushAndClose = useCallback(() => {
    if (debounceRef.current) {
      window.clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    if (dirtyRef.current) {
      void persist(prefsRef.current);
    }
    onClose();
  }, [persist, onClose]);

  const tourServices = prefs.preferenzeServizi ?? [];
  const statusLabel =
    saveState === "saving"
      ? "⏳ Salvataggio in corso..."
      : saveState === "error"
        ? "⚠️ Salvataggio non riuscito"
        : "🟢 Salvato automaticamente ✓";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Compila Preferenze Sposi / Visita"
      onClick={flushAndClose}
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(30,27,24,0.55)",
        display: "flex",
        alignItems: "flex-start",
        justifyContent: "center",
        padding: "3vh 1rem",
        overflowY: "auto",
        zIndex: 1100,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          background: "#fcfbfa",
          borderRadius: "20px",
          width: "min(900px, 100%)",
          padding: "1.6rem 1.8rem 2rem",
          boxShadow: "0 24px 60px rgba(0,0,0,0.3)",
          border: "1px solid #efe7db",
        }}
      >
        {/* Testata */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "1rem" }}>
          <div>
            <span
              style={{
                textTransform: "uppercase",
                letterSpacing: "2px",
                fontSize: "0.74rem",
                color: "#e58c2c",
                fontWeight: 800,
              }}
            >
              {isWedding ? "Compila Preferenze Sposi / Visita" : "Compila Preferenze Referente / Visita"}
            </span>
            <h2
              style={{
                margin: "0.25rem 0 0",
                fontFamily: "Georgia, 'Playfair Display', serif",
                fontSize: "1.6rem",
                color: "#1e1b18",
              }}
            >
              📝 {displayName(appointment)}
            </h2>
            <p style={{ margin: "0.2rem 0 0", color: "#6a6764", fontSize: "0.9rem" }}>
              Visita del {formatDataLunga(appointment.dataAppuntamento)}
              {appointment.orarioAppuntamento ? ` · ore ${appointment.orarioAppuntamento}` : ""}
            </p>
          </div>
          <div style={{ display: "grid", justifyItems: "end", gap: "0.5rem" }}>
            <button
              type="button"
              onClick={flushAndClose}
              aria-label="Chiudi"
              style={{
                background: "transparent",
                border: "none",
                fontSize: "1.5rem",
                cursor: "pointer",
                color: "#6a6764",
                lineHeight: 1,
              }}
            >
              ✕
            </button>
            <span
              role="status"
              style={{
                whiteSpace: "nowrap",
                fontWeight: 800,
                fontSize: "0.82rem",
                padding: "0.4rem 0.8rem",
                borderRadius: "999px",
                background:
                  saveState === "error" ? "#fef2f2" : saveState === "saving" ? "#fffbeb" : "#f0fdf4",
                color:
                  saveState === "error" ? "#991b1b" : saveState === "saving" ? "#92400e" : "#166534",
                border: `1px solid ${
                  saveState === "error" ? "#fecaca" : saveState === "saving" ? "#fcd34d" : "#bbf7d0"
                }`,
              }}
            >
              {statusLabel}
            </span>
            {wa && (
              <a
                href={`https://wa.me/${wa}?text=${encodeURIComponent(
                  `Gentile ${displayName(appointment)}, le scriviamo da La Terra degli Aranci per la sua visita del ${formatDataLunga(
                    appointment.dataAppuntamento
                  )}. Come possiamo aiutarla?`
                )}`}
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "0.35rem",
                  background: "#25d366",
                  color: "#fff",
                  borderRadius: "999px",
                  padding: "0.4rem 0.9rem",
                  fontWeight: 800,
                  fontSize: "0.8rem",
                  textDecoration: "none",
                }}
              >
                💬 WhatsApp rapido
              </a>
            )}
          </div>
        </div>

        {message && (
          <div
            role="status"
            style={{
              marginTop: "1.1rem",
              padding: "0.9rem 1.1rem",
              borderRadius: "12px",
              fontWeight: 800,
              background: message.tone === "ok" ? "#f0fdf4" : "#fef2f2",
              color: message.tone === "ok" ? "#166534" : "#991b1b",
              border: `1px solid ${message.tone === "ok" ? "#bbf7d0" : "#fecaca"}`,
            }}
          >
            {message.tone === "ok" ? "✅ " : "⚠️ "}
            {message.text}
          </div>
        )}

        {/* Date Desiderate & Disponibilità Calendario */}
        <ModalSection
          icon="📆"
          title="Date Desiderate & Disponibilità Calendario"
          hint="Controlla le date in un attimo. Tocca un giorno libero o opzionato per aggiungerlo alle date candidate (max 4)."
        >
          <div style={{ width: "100%" }}>
            <div style={{ ...cardStyle, padding: "1rem 1.1rem", marginBottom: "0.9rem" }}>
              <CalendarioMese
                month={calMonth}
                onPrev={() => changeMonth(-1)}
                onNext={() => changeMonth(1)}
                reservations={reservations}
                quickOptions={quickOptions}
                selectedDates={dateCandidates}
                onDayClick={toggleDateCandidate}
                disableOccupied
                dayCellMinHeight={68}
              />
            </div>

            <LegendaDisponibilita />

            <div style={{ marginTop: "1rem" }}>
              <div style={{ fontWeight: 800, color: "#1e3a2f", fontSize: "0.9rem", marginBottom: "0.5rem" }}>
                {dateCandidates.length}/4 date candidate scelte
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
                {dateCandidates.map((d) => (
                  <span
                    key={d}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "0.45rem",
                      background: "#eff6ff",
                      border: "2px solid #3b82f6",
                      color: "#1d4ed8",
                      borderRadius: "999px",
                      padding: "0.5rem 0.9rem",
                      fontWeight: 800,
                      fontSize: "0.85rem",
                    }}
                  >
                    📆 {formatDataCandidata(d)}
                    <button
                      type="button"
                      onClick={() => toggleDateCandidate(d)}
                      aria-label={`Rimuovi ${formatDataCandidata(d)}`}
                      style={{ border: "none", background: "transparent", color: "#1d4ed8", fontWeight: 800, cursor: "pointer", fontSize: "1rem", lineHeight: 1, padding: 0 }}
                    >
                      ✕
                    </button>
                  </span>
                ))}
                {dateCandidates.length === 0 && (
                  <span style={{ color: "#9a948c", fontStyle: "italic", fontSize: "0.9rem" }}>
                    Nessuna data candidata: tocca un giorno nel calendario per aggiungerla.
                  </span>
                )}
              </div>
            </div>
          </div>
        </ModalSection>

        {/* Catalogo Servizi & Spazi integrato nella scheda */}
        <ModalSection
          icon="🌿"
          title="Tour Fotografico Servizi & Spazi (integrato)"
          hint="Sfoglia spazi e servizi con foto HD: tocca ➕ per aggiungerli ai desideri degli sposi."
        >
          <div style={{ width: "100%" }}>
            <CatalogoServizi selected={tourServices} onToggle={(title) => toggle("preferenzeServizi", title)} />
          </div>
        </ModalSection>

        {/* Stile & Mood */}
        <ModalSection icon="🎨" title="Stile & Mood" hint="Scegliete l'atmosfera che sognano.">
          {STILI_OPZIONI.map((val) => (
            <ChoicePill key={val} selected={prefs.stileMood === val} onClick={() => setSingle("stileMood", val)}>
              {val}
            </ChoicePill>
          ))}
        </ModalSection>

        {/* Spazi preferiti */}
        <ModalSection icon="🏛️" title="Spazi Preferiti" hint="Gli ambienti che li hanno emozionati. Puoi sceglierne più di uno.">
          {SPAZI_OPZIONI.map((val) => (
            <ChoicePill
              key={val}
              selected={prefs.spaziSelezionati.includes(val)}
              onClick={() => toggle("spaziSelezionati", val)}
            >
              {val}
            </ChoicePill>
          ))}
        </ModalSection>

        {/* Tipo cerimonia */}
        <ModalSection icon="💍" title="Tipo di Cerimonia" hint="Come immaginano il momento del rito.">
          {CERIMONIA_OPZIONI.map((val) => (
            <ChoicePill key={val} selected={prefs.tipoCerimonia === val} onClick={() => setSingle("tipoCerimonia", val)}>
              {val}
            </ChoicePill>
          ))}
        </ModalSection>

        {/* Servizi speciali */}
        <ModalSection icon="✨" title="Desideri & Servizi Speciali" hint="Senza prezzi: la direzione preparerà la proposta.">
          {SERVIZI_OPZIONI.map((val) => (
            <ChoicePill
              key={val}
              selected={prefs.serviziInteresse.includes(val)}
              onClick={() => toggle("serviziInteresse", val)}
            >
              {val}
            </ChoicePill>
          ))}
        </ModalSection>

        {/* Note testuali */}
        <ModalSection icon="🎵" title="Musica & Colonna Sonora" hint="Brani, artista o stile musicale desiderato.">
          <TextArea
            value={prefs.musicaNote}
            onChange={(v) => setNote("musicaNote", v)}
            placeholder="Es. Ingresso sposa con arpa, DJ set dopocena anni '90…"
          />
        </ModalSection>

        <ModalSection
          icon="🍽️"
          title="Preferenze Alimentari & Intolleranze Lievi"
          hint="Indica scelte vegetariane, vegane o intolleranze lievi da segnalare allo chef (la struttura non dispone di cucina separata per allergie gravi)."
        >
          <TextArea
            value={prefs.celiaciNote}
            onChange={(v) => setNote("celiaciNote", v)}
            placeholder="Es. 2 ospiti vegetariani, 1 vegano, 1 intollerante al lattosio…"
          />
        </ModalSection>

        <ModalSection icon="📝" title="Impressioni Generali della Visita" hint="Sensazioni, richieste speciali, dettagli emersi.">
          <TextArea
            value={prefs.noteGenerali}
            onChange={(v) => setNote("noteGenerali", v)}
            placeholder="Es. molto colpiti dall'agrumeto al tramonto, vorrebbero cerimonia all'aperto…"
          />
        </ModalSection>

        {/* Azioni */}
        <div style={{ display: "flex", gap: "1rem", marginTop: "1.6rem", flexWrap: "wrap" }}>
          <button
            type="button"
            onClick={flushAndClose}
            style={{
              flex: "2 1 320px",
              minHeight: "60px",
              borderRadius: "14px",
              border: "none",
              background: "linear-gradient(135deg, #e58c2c 0%, #c9791f 100%)",
              color: "#fff",
              fontWeight: 800,
              fontSize: "1.1rem",
              cursor: "pointer",
              boxShadow: "0 6px 20px rgba(229,140,44,0.35)",
              fontFamily: "inherit",
            }}
          >
            ✅ Chiudi e salva
          </button>

          <button
            type="button"
            onClick={() => void persist(prefsRef.current)}
            style={{
              flex: "1 1 140px",
              minHeight: "60px",
              borderRadius: "14px",
              border: "1px solid #d6cebf",
              background: "#fff",
              color: "#57534e",
              fontWeight: 700,
              fontSize: "1rem",
              cursor: "pointer",
              fontFamily: "inherit",
            }}
          >
            💾 Salva ora
          </button>
        </div>
      </div>
    </div>
  );
}

function ModalSection({
  icon,
  title,
  hint,
  children,
}: {
  icon: string;
  title: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div style={{ marginTop: "1.6rem" }}>
      <div style={{ marginBottom: "0.7rem" }}>
        <h3
          style={{
            margin: 0,
            fontSize: "1.08rem",
            color: "#1e3a2f",
            display: "flex",
            alignItems: "center",
            gap: "0.5rem",
          }}
        >
          <span>{icon}</span>
          <span>{title}</span>
        </h3>
        {hint && <small style={{ color: "#9a948c", fontSize: "0.8rem" }}>{hint}</small>}
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "0.55rem" }}>{children}</div>
    </div>
  );
}

function ChoicePill({
  selected,
  onClick,
  children,
}: {
  selected: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      style={{
        minHeight: "48px",
        padding: "0.6rem 1.05rem",
        borderRadius: "999px",
        border: selected ? "2px solid #e58c2c" : "1px solid #e3dace",
        background: selected ? "#fff7ec" : "#fff",
        color: selected ? "#c2410c" : "#4a4642",
        fontWeight: selected ? 800 : 600,
        fontSize: "0.92rem",
        cursor: "pointer",
        fontFamily: "inherit",
        display: "inline-flex",
        alignItems: "center",
        gap: "0.4rem",
      }}
    >
      {selected && <span aria-hidden>✓</span>}
      {children}
    </button>
  );
}

function TextArea({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
}) {
  return (
    <textarea
      rows={3}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      style={{
        width: "100%",
        boxSizing: "border-box",
        padding: "0.85rem 1rem",
        borderRadius: "12px",
        border: "1px solid #ded7cd",
        fontFamily: "inherit",
        fontSize: "0.98rem",
        color: "#2c2a27",
        background: "#fff",
        resize: "vertical",
      }}
    />
  );
}
