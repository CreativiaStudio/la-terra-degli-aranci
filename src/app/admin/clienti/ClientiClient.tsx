"use client";

import React, { useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  createEventForClientAction,
  purgeDemoDataAction,
  type ClientiFormula,
} from "./actions";
import TagEditorModal, { TAG_STYLES } from "./TagEditorModal";

const CLIENTS_PAGE_SIZE = 50;

export interface ClienteEventoRow {
  id: string;
  codice?: string;
  isAppointment?: boolean;
  titolo: string;
  data: string | null;
  formula: string;
  stage: string;
  stageLabel: string;
  badgeColor: string;
}

export interface ClienteRow {
  id: string;
  codiceCliente?: string;
  nome: string;
  cognome: string;
  partner?: string;
  email: string;
  telefono: string;
  telefoniSecondari?: string[];
  emailSecondarie?: string[];
  tipoCliente?: "azienda" | "privato";
  /** Tag assegnati: VIP Club TDA, Sposi, Privato, Preventivo, Nuovo. */
  tags: string[];
  provenienza?: string;
  isClub: boolean;
  isOpenDay?: boolean;
  isDemo?: boolean;
  eventiCount: number;
  ltvCents: number;
  eventi: ClienteEventoRow[];
  /** true se il cliente ha un evento confermato/in regia/svolto o una quote firmata. */
  hasSignedContract: boolean;
  primaryPhase?: string;
  phaseLabel?: string;
  phaseBg?: string;
  phaseColor?: string;
  phaseBorder?: string;
  hasContract?: boolean;
  hasEventoAttivo?: boolean;
  hasOpzione?: boolean;
  isSoloPreventivo?: boolean;
  isSoloAppuntamento?: boolean;
  isStaleCleanupCandidate?: boolean;
  daysInactive?: number | null;
}

interface ClientiClientProps {
  clienti: ClienteRow[];
}

function whatsappHref(telefono: string): string {
  return `https://wa.me/${String(telefono).replace(/[^0-9]/g, "")}`;
}

function formatDate(value: string | null): string {
  if (!value) return "Da definire";
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) return value;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

/** Mesi in italiano per le etichette dei filtri (es. "Maggio 2026"). */
const MESI_ITALIANI = [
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

/** Estrae la chiave mese "YYYY-MM" da una data evento. */
function eventMonthKey(value: string | null | undefined): string | null {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})/.exec(String(value));
  if (!match) return null;
  return `${match[1]}-${match[2]}`;
}

/** Etichetta italiana del mese, es. "Maggio 2026". */
function formatMonthLabel(key: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(key);
  if (!match) return key;
  const mese = MESI_ITALIANI[Number(match[2]) - 1];
  return mese ? `${mese} ${match[1]}` : key;
}

/** Data evento come Date locale (mezzanotte), senza slittamenti di fuso orario. */
function parseEventDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value));
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(date.getTime()) ? null : date;
}

function isWeddingEvent(ev: ClienteEventoRow): boolean {
  return /matrimoni|sposi|nozze|wedding/i.test(String(ev?.titolo || ""));
}

function clienteHasWedding(cliente: ClienteRow): boolean {
  if ((cliente.tags || []).some((tag) => /sposi|matrimon/i.test(tag))) return true;
  return (cliente.eventi || []).some(isWeddingEvent);
}

function clienteHasPrivato(cliente: ClienteRow): boolean {
  if ((cliente.tags || []).some((tag) => /privato/i.test(tag))) return true;
  return (cliente.eventi || []).some((ev) => !isWeddingEvent(ev));
}

/** Evento di riferimento per il messaggio: il prossimo, altrimenti il più recente. */
function getEventoRiferimento(cliente: ClienteRow): ClienteEventoRow | null {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const validi = (cliente.eventi || []).filter((ev) => parseEventDate(ev.data));
  const futuri = validi
    .filter((ev) => {
      const data = parseEventDate(ev.data);
      return data ? data.getTime() >= today.getTime() : false;
    })
    .sort((a, b) => String(a.data).localeCompare(String(b.data)));
  if (futuri.length > 0) return futuri[0];
  const passati = [...validi].sort((a, b) => String(b.data).localeCompare(String(a.data)));
  return passati[0] ?? null;
}

/** Data estesa in italiano, es. "18 Giugno 2027". */
function formatLongDate(value: string | null | undefined): string {
  if (!value) return "una data da definire";
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value));
  if (!match) return String(value);
  const mese = MESI_ITALIANI[Number(match[2]) - 1];
  if (!mese) return String(value);
  return `${Number(match[3])} ${mese} ${match[1]}`;
}

/** Numero normalizzato per wa.me: prefisso internazionale 39 per i numeri italiani. */
function whatsappPhone(telefono: string): string {
  const digits = String(telefono || "").replace(/\D/g, "");
  let cleanPhone = digits;
  if (cleanPhone.startsWith("00")) cleanPhone = cleanPhone.slice(2);
  if (cleanPhone.startsWith("0")) cleanPhone = `39${cleanPhone}`;
  return cleanPhone;
}

/** Nome della coppia per titolo modale e saluto del messaggio. */
function nomeCoppia(cliente: ClienteRow): string {
  const nome = String(cliente.nome || "").trim();
  const partner = String(cliente.partner || "").trim();
  if (nome && partner) return `${nome} e ${partner}`;
  return nome || partner || "carissimi";
}

/** Testo sartoriale precompilato per l'invito a definire l'organizzazione delle nozze. */
function buildNozzeMessage(cliente: ClienteRow): string {
  const evento = getEventoRiferimento(cliente);
  const data = evento ? formatLongDate(evento.data) : "una data da definire";
  return `Ciao ${nomeCoppia(cliente)}! Sono Roberto de La Terra degli Aranci. In vista del vostro matrimonio del ${data}, è arrivato il momento di vederci con calma in villa per iniziare a definire insieme tutti i dettagli: allestimenti, mise en place, timeline e menu. Quando vi farebbe piacere passare in settimana per un caffè insieme? Fatemi sapere! Un caro saluto, Roberto Sola`;
}

/** Riepilogo pulito dei tipi di evento (senza duplicati), es. "Matrimonio + Battesimo". */
function getEventTypesSummary(eventi: ClienteEventoRow[]): string {
  if (!eventi || eventi.length === 0) return "";
  const tipi: string[] = [];
  for (const ev of eventi) {
    const titolo = String(ev?.titolo || "").trim();
    if (titolo && !tipi.includes(titolo)) tipi.push(titolo);
  }
  return tipi.join(" + ");
}

/**
 * Cellula compatta "Eventi Agganciati": mostra in evidenza l'evento corrente attivo
 * (dalla firma del contratto fino al giorno dell'evento).
 * Lo storico degli eventi passati già conclusi è archiviato nella Scheda CRM del cliente.
 */
function EventiCell({ eventi }: { eventi: ClienteEventoRow[] }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const btnRef = useRef<HTMLButtonElement | null>(null);

  const todayIso = new Date().toISOString().slice(0, 10);

  // Filtra eventi attivi/correnti: non conclusi e con data odierna o futura
  const eventiAttivi = (eventi || []).filter(
    (ev) => ev.stage !== "svolto" && (!ev.data || ev.data >= todayIso)
  );
  const eventiPassati = (eventi || []).filter(
    (ev) => ev.stage === "svolto" || (ev.data && ev.data < todayIso)
  );

  if (eventiAttivi.length === 0) {
    if (eventiPassati.length > 0) {
      return (
        <span style={{ fontSize: "0.78rem", color: "#8a847c" }} title="Evento passato concluso: consulta lo storico completo nella Scheda CRM">
          Nessun evento attivo <small style={{ color: "#a8a29e" }}>({eventiPassati.length} nello storico)</small>
        </span>
      );
    }
    return <span style={{ fontSize: "0.78rem", color: "#a8a29e" }}>Nessun evento collegato</span>;
  }

  const primo = eventiAttivi[0];
  const altri = eventiAttivi.slice(1);

  const toggle = () => {
    if (!open && btnRef.current) {
      const rect = btnRef.current.getBoundingClientRect();
      const width = 300;
      const left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12));
      setPos({ top: rect.bottom + 6, left });
    }
    setOpen((v) => !v);
  };

  const badgeStyle: React.CSSProperties = {
    fontSize: "0.7rem",
    fontWeight: 700,
    padding: "0.18rem 0.5rem",
    borderRadius: "6px",
    textDecoration: "none",
    whiteSpace: "nowrap",
  };

  const eventHref = (ev: ClienteEventoRow) =>
    ev.isAppointment
      ? ev.data
        ? `/admin/calendario?month=${ev.data.slice(0, 7)}`
        : "/segreteria"
      : `/admin/eventi/${ev.id}`;

  return (
    <div style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem", flexWrap: "wrap", maxWidth: "100%" }}>
      <a
        href={eventHref(primo)}
        title={`${primo.codice ? `[${primo.codice}] ` : ""}${primo.titolo} · ${formatDate(primo.data)} · ${primo.formula}`}
        style={{ ...badgeStyle, background: primo.badgeColor, color: "#ffffff" }}
      >
        {primo.stageLabel} · {formatDate(primo.data)}
      </a>

      {altri.length > 0 && (
        <button
          ref={btnRef}
          type="button"
          onClick={toggle}
          title={`Mostra altri ${altri.length} eventi attivi`}
          aria-expanded={open}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "0.15rem",
            fontSize: "0.68rem",
            fontWeight: 700,
            padding: "0.16rem 0.45rem",
            borderRadius: 999,
            border: "1px solid #e8e2d9",
            background: open ? "#1e1b18" : "#fff",
            color: open ? "#f6c177" : "#c2410c",
            cursor: "pointer",
            whiteSpace: "nowrap",
          }}
        >
          ▾ +{altri.length} altri attivi
        </button>
      )}

      {open && altri.length > 0 && (
        <>
          <div
            onClick={() => setOpen(false)}
            style={{ position: "fixed", inset: 0, zIndex: 900 }}
          />
          <div
            style={{
              position: "fixed",
              top: pos.top,
              left: pos.left,
              width: 300,
              maxHeight: 300,
              overflowY: "auto",
              zIndex: 901,
              background: "#fff",
              border: "1px solid #e8e2d9",
              borderRadius: 12,
              boxShadow: "0 14px 34px rgba(0,0,0,0.18)",
              padding: "0.5rem",
            }}
          >
            <div
              style={{
                fontSize: "0.68rem",
                textTransform: "uppercase",
                letterSpacing: "1px",
                color: "#8a847c",
                fontWeight: 700,
                padding: "0.25rem 0.5rem 0.5rem",
              }}
            >
              Eventi attivi in corso ({altri.length})
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: "0.2rem" }}>
              {altri.map((ev) => (
                <a
                  key={ev.id}
                  href={eventHref(ev)}
                  title={`Apri dettaglio: ${ev.codice ? `[${ev.codice}] ` : ""}${ev.titolo}`}
                  style={{
                    display: "block",
                    padding: "0.45rem 0.5rem",
                    borderRadius: 8,
                    textDecoration: "none",
                    color: "#1e1b18",
                    background: "#faf8f5",
                    border: "1px solid #f0eee9",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", gap: "0.5rem", alignItems: "baseline" }}>
                    <span style={{ fontSize: "0.8rem", fontWeight: 700 }}>
                      {ev.titolo} {ev.codice ? <small style={{ color: "#8a847c" }}>({ev.codice})</small> : null}
                    </span>
                    <span style={{ fontSize: "0.72rem", color: "#8a847c", whiteSpace: "nowrap" }}>{formatDate(ev.data)}</span>
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: "0.5rem", alignItems: "center", marginTop: "0.2rem" }}>
                    <span
                      style={{
                        fontSize: "0.64rem",
                        fontWeight: 700,
                        padding: "0.1rem 0.4rem",
                        borderRadius: 999,
                        background: ev.badgeColor,
                        color: "#fff",
                      }}
                    >
                      {ev.stageLabel}
                    </span>
                    <span style={{ fontSize: "0.7rem", fontWeight: 700, color: "#c2410c" }}>
                      {ev.isAppointment ? "Vedi agenda →" : "Dettaglio Evento →"}
                    </span>
                  </div>
                </a>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

export default function ClientiClient({ clienti }: ClientiClientProps) {
  const router = useRouter();
  const [search, setSearch] = useState("");
  const [selectedMonth, setSelectedMonth] = useState("all");
  const [selectedType, setSelectedType] = useState<"all" | "wedding" | "privato">("all");
  const [selectedStage, setSelectedStage] = useState<string>("all");
  const [modalOpen, setModalOpen] = useState(false);
  const [tagsCliente, setTagsCliente] = useState<ClienteRow | null>(null);
  const [invitoCliente, setInvitoCliente] = useState<ClienteRow | null>(null);
  const [invitoTesto, setInvitoTesto] = useState("");
  const [formClienteId, setFormClienteId] = useState("");
  const [formData, setFormData] = useState("");
  const [formTurno, setFormTurno] = useState<"pranzo" | "cena">("pranzo");
  const [formFormula, setFormFormula] = useState<ClientiFormula>("sala_bianca");
  const [formTipo, setFormTipo] = useState<"wedding" | "eventi">("wedding");
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();
  const [currentPage, setCurrentPage] = useState(1);
  const [expandedClientId, setExpandedClientId] = useState<string | null>(null);
  const tableTopRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setCurrentPage(1);
  }, [search, selectedMonth, selectedType, selectedStage]);

  /** Mesi (YYYY-MM) in cui esiste almeno un evento, in ordine cronologico. */
  const monthOptions = useMemo(() => {
    const mesi = new Set<string>();
    for (const c of clienti) {
      for (const ev of c.eventi || []) {
        const key = eventMonthKey(ev.data);
        if (key) mesi.add(key);
      }
    }
    return Array.from(mesi).sort();
  }, [clienti]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const rangeEnd = new Date(today);
    if (selectedMonth === "prossimi_30") rangeEnd.setDate(rangeEnd.getDate() + 30);
    if (selectedMonth === "prossimi_60") rangeEnd.setDate(rangeEnd.getDate() + 60);

    return clienti.filter((c) => {
      const allPhones = [c.telefono, ...(c.telefoniSecondari || [])].filter(Boolean);
      const allEmails = [c.email, ...(c.emailSecondarie || [])].filter(Boolean);
      const qDigits = q.replace(/\D/g, "");
      const phoneMatch =
        qDigits.length >= 4 &&
        allPhones.some((p) => String(p).replace(/\D/g, "").includes(qDigits));
      if (
        q &&
        !phoneMatch &&
        !`${c.nome} ${c.cognome} ${c.partner || ""} ${allEmails.join(" ")} ${allPhones.join(" ")}`.toLowerCase().includes(q)
      ) {
        return false;
      }

      if (selectedType === "wedding" && !clienteHasWedding(c)) return false;
      if (selectedType === "privato" && !clienteHasPrivato(c)) return false;

      if (selectedStage === "firmato" && !c.hasSignedContract) return false;
      if (selectedStage === "contratto" && !(c.hasContract || c.hasSignedContract)) return false;
      if (selectedStage === "evento_attivo" && !c.hasEventoAttivo) return false;
      if (selectedStage === "opzione" && !(c.hasOpzione || c.eventi?.some((ev) => ev.stage === "opzione"))) return false;
      if (selectedStage === "solo_preventivo" && !c.isSoloPreventivo) return false;
      if (selectedStage === "solo_appuntamento" && !c.isSoloAppuntamento) return false;
      if (selectedStage === "da_pulire" && !c.isStaleCleanupCandidate) return false;
      if (selectedStage === "lead" && (c.hasSignedContract || c.hasContract || c.hasOpzione || c.isSoloPreventivo || c.eventi?.some((ev) => ev.stage === "opzione"))) return false;
      if (selectedStage === "openday" && !c.isOpenDay && !c.tags?.some((t) => t.toLowerCase().includes("open"))) return false;
      if (selectedStage === "demo" && !c.isDemo) return false;
      if (selectedStage === "reali" && c.isDemo) return false;
      if (selectedStage === "svolto" && !c.eventi?.some((ev) => ev.stage === "svolto")) return false;

      if (selectedMonth === "prossimi_30" || selectedMonth === "prossimi_60") {
        const hasEventoInRange = (c.eventi || []).some((ev) => {
          const data = parseEventDate(ev.data);
          return data ? data.getTime() >= today.getTime() && data.getTime() <= rangeEnd.getTime() : false;
        });
        if (!hasEventoInRange) return false;
      } else if (selectedMonth !== "all") {
        const hasMese = (c.eventi || []).some((ev) => eventMonthKey(ev.data) === selectedMonth);
        if (!hasMese) return false;
      }

      return true;
    });
  }, [clienti, search, selectedMonth, selectedType, selectedStage]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / CLIENTS_PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const pageStartIdx = (safePage - 1) * CLIENTS_PAGE_SIZE;
  const paginatedClients = useMemo(
    () => filtered.slice(pageStartIdx, pageStartIdx + CLIENTS_PAGE_SIZE),
    [filtered, pageStartIdx]
  );

  const handleChangePage = (nextPage: number) => {
    const clamped = Math.max(1, Math.min(totalPages, nextPage));
    setCurrentPage(clamped);
    tableTopRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const totalClients = clienti.length;
  const clubMembers = clienti.filter((c) => c.isClub).length;
  const repeatClients = clienti.filter((c) => c.eventiCount > 1).length;
  const loyaltyRate = totalClients > 0 ? Math.round((repeatClients / totalClients) * 100) : 0;

  const phaseCounts = useMemo(
    () => ({
      solo_appuntamento: clienti.filter((c) => c.isSoloAppuntamento).length,
      solo_preventivo: clienti.filter((c) => c.isSoloPreventivo).length,
      opzione: clienti.filter((c) => c.hasOpzione || c.eventi?.some((ev) => ev.stage === "opzione")).length,
      contratto: clienti.filter((c) => c.hasContract || c.hasSignedContract).length,
      evento_attivo: clienti.filter((c) => c.hasEventoAttivo).length,
      svolto: clienti.filter((c) => c.eventi?.some((ev) => ev.stage === "svolto")).length,
      da_pulire: clienti.filter((c) => c.isStaleCleanupCandidate).length,
    }),
    [clienti]
  );

  const quickPhasePills: Array<{ key: string; label: string; count: number; accent: string; bg: string; border: string }> = [
    { key: "all", label: "Tutti", count: totalClients, accent: "#1e1b18", bg: "#f5f5f4", border: "#d6d3d1" },
    { key: "solo_appuntamento", label: "📅 Prenotato / Visita", count: phaseCounts.solo_appuntamento, accent: "#1d4ed8", bg: "#eff6ff", border: "#bfdbfe" },
    { key: "solo_preventivo", label: "📋 Solo Preventivo", count: phaseCounts.solo_preventivo, accent: "#0e7490", bg: "#ecfeff", border: "#a5f3fc" },
    { key: "opzione", label: "⏳ Con Opzione", count: phaseCounts.opzione, accent: "#5b21b6", bg: "#ede9fe", border: "#c4b5fd" },
    { key: "contratto", label: "✍️ Con Contratto", count: phaseCounts.contratto, accent: "#15803d", bg: "#dcfce7", border: "#86efac" },
    { key: "evento_attivo", label: "🎉 Evento Attivo", count: phaseCounts.evento_attivo, accent: "#6d28d9", bg: "#f3e8ff", border: "#d8b4fe" },
    { key: "svolto", label: "🏛️ Svolti / Storico", count: phaseCounts.svolto, accent: "#0f766e", bg: "#f0fdfa", border: "#99f6e4" },
    { key: "da_pulire", label: "🧹 Da Pulire >90gg", count: phaseCounts.da_pulire, accent: "#9a3412", bg: "#fff7ed", border: "#fdba74" },
  ];

  const openModal = (clienteId?: string) => {
    setError("");
    setFormClienteId(clienteId || clienti[0]?.id || "");
    setFormData("");
    setFormTurno("pranzo");
    setFormFormula("sala_bianca");
    setFormTipo("wedding");
    setModalOpen(true);
  };

  /** Apre la modale di personalizzazione dell'invito nozze (solo clienti con contratto firmato). */
  const openInvito = (cliente: ClienteRow) => {
    setInvitoCliente(cliente);
    setInvitoTesto(buildNozzeMessage(cliente));
  };

  const closeInvito = () => {
    setInvitoCliente(null);
    setInvitoTesto("");
  };

  /** Invia il testo personalizzato su WhatsApp in una nuova scheda e chiude la modale. */
  const handleInvioInvito = () => {
    if (!invitoCliente) return;
    const telefono = whatsappPhone(invitoCliente.telefono);
    if (!telefono) return;
    const url = `https://wa.me/${telefono}?text=${encodeURIComponent(invitoTesto)}`;
    window.open(url, "_blank", "noopener,noreferrer");
    closeInvito();
  };

  const [isPurging, setIsPurging] = useState(false);
  const hasDemoData = useMemo(() => clienti.some((c) => c.isDemo), [clienti]);

  const handlePurgeDemo = async () => {
    const ok = window.confirm(
      "Sei sicuro di voler rimuovere tutti i dati demo (scenari dimostrativi)?\n\nI contatti reali dell'Open Day e tutti gli eventi reali rimarranno 100% INTATTI."
    );
    if (!ok) return;

    setIsPurging(true);
    try {
      const res = await purgeDemoDataAction();
      if (res.success) {
        alert(
          `Dati demo rimossi con successo!\n- Clienti demo rimossi: ${res.removed?.removedClients ?? 0}\n- Preventivi demo rimossi: ${res.removed?.removedQuotes ?? 0}\n- Incassi demo rimossi: ${res.removed?.removedPayments ?? 0}\n- Preventivi extra rimossi: ${res.removed?.removedExtraQuotes ?? 0}\n\nI contatti reali Open Day sono preservati.`
        );
        router.refresh();
      } else {
        alert(`Errore nella rimozione dei dati demo: ${res.error || "Errore sconosciuto"}`);
      }
    } catch (e: any) {
      alert(`Errore: ${e.message || e}`);
    } finally {
      setIsPurging(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (!formClienteId) {
      setError("Seleziona un cliente esistente.");
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(formData)) {
      setError("Inserisci una data evento valida.");
      return;
    }
    startTransition(async () => {
      const res = await createEventForClientAction({
        clientId: formClienteId,
        data_evento: formData,
        turno: formTurno,
        formula: formFormula,
        tipo_evento: formTipo,
      });
      if (res.success && res.contractUrl) {
        window.location.href = res.contractUrl;
      } else {
        setError(res.error || "Impossibile creare l'evento.");
      }
    });
  };

  const kpiCard = (label: string, value: string, accent: string) => (
    <div
      className="premium-card"
      style={{
        padding: "1.4rem 1.6rem",
        borderLeft: `4px solid ${accent}`,
        display: "flex",
        flexDirection: "column",
        gap: "0.3rem",
      }}
    >
      <span style={{ fontSize: "0.78rem", textTransform: "uppercase", letterSpacing: "1px", color: "#8a847c", fontWeight: 700 }}>
        {label}
      </span>
      <span style={{ fontSize: "1.9rem", fontWeight: 800, color: "#1e1b18", lineHeight: 1.1 }}>{value}</span>
    </div>
  );

  return (
    <div style={{ width: "100%", maxWidth: "1250px", minWidth: 0, margin: "0 auto", boxSizing: "border-box", fontFamily: "'Outfit', sans-serif" }}>
      {/* Intestazione */}
      <div style={{ marginBottom: "1.5rem" }}>
        <span style={{ textTransform: "uppercase", letterSpacing: "2px", fontSize: "0.85rem", color: "#e58c2c", fontWeight: "bold" }}>
          PILASTRO CLIENTI & CLUB TDA
        </span>
        <h1 style={{ margin: "0.3rem 0 0 0", color: "#514d48", fontSize: "2.2rem", fontFamily: "serif" }}>
          👥 Rubrica Clienti & Club TDA
        </h1>
        <p style={{ margin: 0, color: "#777" }}>
          Anagrafica unificata e fidelizzazione degli ospiti che hanno scelto La Terra degli Aranci. Gli importi e il valore storico (LTV) sono disponibili nella scheda CRM di ogni cliente.
        </p>
      </div>

      {/* KPI */}
      <div className="tda-kpi-grid-compact" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(145px, 1fr))", gap: "1.2rem", marginBottom: "1.8rem" }}>
        {kpiCard("Clienti Registrati", String(totalClients), "#e58c2c")}
        {kpiCard("Membri Club TDA", String(clubMembers), "#1e1b18")}
        {kpiCard("Eventi Ripetuti / Fidelizzati", String(repeatClients), "#16a34a")}
        {kpiCard("Tasso Fidelizzazione", `${loyaltyRate}%`, "#0284c7")}
      </div>

      {/* Barra superiore */}
      <div className="premium-card" style={{ padding: "1.2rem 1.5rem", marginBottom: "1.6rem" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "1rem" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "0.85rem", flexWrap: "wrap", flex: "1 1 320px", minWidth: 0 }}>
            <input
              type="text"
              placeholder="🔍 Cerca per nome, email o telefono..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ padding: "0.7rem 1.2rem", borderRadius: "8px", border: "1px solid #ddd", width: "min(100%, 320px)", flex: "1 1 220px", boxSizing: "border-box", fontSize: "0.95rem" }}
            />
            <div className="tda-sym-grid-2" style={{ display: "flex", alignItems: "flex-end", gap: "0.75rem", flexWrap: "wrap" }}>
            <div style={{ minWidth: 0 }}>
            <label style={{ display: "flex", flexDirection: "column", gap: "0.2rem", fontSize: "0.7rem", textTransform: "uppercase", letterSpacing: "0.6px", fontWeight: 700, color: "#8a847c", textAlign: "left" }}>
              Mese evento
              <select
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(e.target.value)}
                style={{
                  padding: "0.62rem 0.9rem",
                  borderRadius: "8px",
                  border: "1px solid #ddd",
                  background: "#fff",
                  color: "#514d48",
                  fontSize: "0.9rem",
                  fontWeight: 600,
                  width: "100%",
                  minWidth: 0,
                  boxSizing: "border-box",
                  cursor: "pointer",
                }}
              >
                <option value="all">Tutti i Mesi</option>
                <option value="prossimi_30">Prossimi 30 giorni</option>
                <option value="prossimi_60">Prossimi 60 giorni</option>
                {monthOptions.map((key) => (
                  <option key={key} value={key}>
                    {formatMonthLabel(key)}
                  </option>
                ))}
              </select>
            </label>
            </div>
            <div style={{ minWidth: 0 }}>
            <label style={{ display: "flex", flexDirection: "column", gap: "0.2rem", fontSize: "0.7rem", textTransform: "uppercase", letterSpacing: "0.6px", fontWeight: 700, color: "#8a847c", textAlign: "left" }}>
              Tipo evento
              <select
                value={selectedType}
                onChange={(e) => setSelectedType(e.target.value as "all" | "wedding" | "privato")}
                style={{
                  padding: "0.62rem 0.9rem",
                  borderRadius: "8px",
                  border: "1px solid #ddd",
                  background: "#fff",
                  color: "#514d48",
                  fontSize: "0.9rem",
                  fontWeight: 600,
                  width: "100%",
                  minWidth: 0,
                  boxSizing: "border-box",
                  cursor: "pointer",
                }}
              >
                <option value="all">Tutti i tipi</option>
                <option value="wedding">Solo Matrimoni / Sposi</option>
                <option value="privato">Solo Eventi Privati</option>
              </select>
            </label>
            </div>
            <div style={{ minWidth: 0 }}>
            <label style={{ display: "flex", flexDirection: "column", gap: "0.2rem", fontSize: "0.7rem", textTransform: "uppercase", letterSpacing: "0.6px", fontWeight: 700, color: "#8a847c", textAlign: "left" }}>
              Fase pratica / Stato
              <select
                value={selectedStage}
                onChange={(e) => setSelectedStage(e.target.value)}
                style={{
                  padding: "0.62rem 0.9rem",
                  borderRadius: "8px",
                  border: "1px solid #ddd",
                  background: "#fff",
                  color: "#514d48",
                  fontSize: "0.9rem",
                  fontWeight: 600,
                  width: "100%",
                  minWidth: 0,
                  boxSizing: "border-box",
                  cursor: "pointer",
                }}
              >
                <option value="all">Tutti i Contatti</option>
                <option value="reali">🛡️ Solo Contatti REALI (No Demo)</option>
                <option value="demo">🎭 Scenari DEMO (Roberto &amp; Rosaria)</option>
                <option value="openday">💍 Registrati Open Day (Reali)</option>
                <option value="solo_appuntamento">📅 Prenotato / Visita</option>
                <option value="solo_preventivo">📋 Solo Preventivo</option>
                <option value="opzione">⏳ Con Opzione</option>
                <option value="contratto">✍️ Con Contratto</option>
                <option value="firmato">🟢 Contratti Firmati</option>
                <option value="evento_attivo">🎉 Evento Attivo</option>
                <option value="lead">🌿 Nuovi Lead &amp; Visite</option>
                <option value="svolto">🏛️ Eventi Svolti / Storico</option>
                <option value="da_pulire">🧹 Da Pulire (&gt;90gg inattivi)</option>
              </select>
            </label>
            </div>
            <div style={{ minWidth: 0 }}>
            <span
              style={{
                display: "flex",
                justifyContent: "center",
                alignItems: "center",
                padding: "0.62rem 1rem",
                borderRadius: "8px",
                background: "#fff7ed",
                border: "1px solid #ffedd5",
                color: "#c2410c",
                fontSize: "0.9rem",
                whiteSpace: "nowrap",
                boxSizing: "border-box",
                width: "100%",
              }}
            >
              Trovati: <strong style={{ marginLeft: "4px", marginRight: "4px" }}>{filtered.length}</strong> {filtered.length === 1 ? "cliente" : "clienti"}
            </span>
            </div>
            </div>
          </div>

          <div className="tda-sym-grid-2" style={{ display: "flex", gap: "0.6rem", alignItems: "center", flexWrap: "wrap" }}>
            {hasDemoData && (
              <button
                type="button"
                onClick={handlePurgeDemo}
                disabled={isPurging}
                title="Rimuove solo i 4 scenari dimostrativi lasciando i contatti Open Day e reali al 100% intatti"
                style={{
                  padding: "0.7rem 1.1rem",
                  background: "#fff1f2",
                  color: "#be123c",
                  border: "1px solid #fecdd3",
                  borderRadius: "10px",
                  fontWeight: 700,
                  fontSize: "0.88rem",
                  cursor: isPurging ? "wait" : "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "0.4rem",
                }}
              >
                {isPurging ? "⏳ Pulizia..." : "🗑️ Rimuovi Dati Demo"}
              </button>
            )}

            <button
              type="button"
              onClick={() => openModal()}
              style={{
                padding: "0.7rem 1.3rem",
                background: "linear-gradient(135deg, #e58c2c 0%, #d17a22 100%)",
                color: "white",
                border: "none",
                borderRadius: "10px",
                fontWeight: 700,
                cursor: "pointer",
                boxShadow: "0 4px 12px rgba(229,140,44,0.3)",
              }}
            >
              ⚡ Nuovo Evento per Cliente Esistente
            </button>
          </div>
        </div>

        {/* Barra filtri rapidi per fase del ciclo di vita (layout fluido su ogni schermo) */}
        <div
          role="group"
          aria-label="Filtra clienti per fase nel CRM"
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: "0.45rem",
            marginTop: "0.95rem",
            paddingTop: "0.85rem",
            borderTop: "1px solid #f0eee9",
            alignItems: "center",
          }}
        >
          {quickPhasePills.map((pill) => {
            const active = selectedStage === pill.key;
            return (
              <button
                key={pill.key}
                type="button"
                aria-pressed={active}
                onClick={() => setSelectedStage(active && pill.key !== "all" ? "all" : pill.key)}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "0.35rem",
                  padding: "0.38rem 0.72rem",
                  borderRadius: "999px",
                  border: `1px solid ${active ? pill.accent : pill.border}`,
                  background: active ? pill.accent : pill.bg,
                  color: active ? "#ffffff" : pill.accent,
                  fontSize: "0.78rem",
                  fontWeight: 700,
                  cursor: "pointer",
                  whiteSpace: "nowrap",
                  fontFamily: "inherit",
                  transition: "all 0.14s ease",
                }}
              >
                <span>{pill.label}</span>
                <span
                  style={{
                    fontSize: "0.7rem",
                    padding: "0.06rem 0.4rem",
                    borderRadius: "999px",
                    background: active ? "rgba(255,255,255,0.22)" : "#ffffff",
                    color: active ? "#ffffff" : pill.accent,
                    fontVariantNumeric: "tabular-nums",
                  }}
                >
                  {pill.count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Tabella Clienti */}
      <div ref={tableTopRef} className="premium-card" style={{ padding: "1rem" }}>
        <div className="tda-desktop-only" style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", textAlign: "left" }}>
          <thead>
            <tr style={{ borderBottom: "2px solid #e8e2d9", color: "#78716c", fontSize: "0.75rem", textTransform: "uppercase", letterSpacing: "0.5px" }}>
              <th style={{ padding: "0.8rem 0.7rem" }}>Cliente</th>
              <th style={{ padding: "0.8rem 0.7rem" }}>Contatti</th>
              <th style={{ padding: "0.8rem 0.7rem" }}>Eventi Agganciati</th>
              <th style={{ padding: "0.8rem 0.7rem", textAlign: "right" }}>Azione</th>
            </tr>
          </thead>
          <tbody>
            {paginatedClients.length === 0 ? (
              <tr>
                <td colSpan={4} style={{ padding: "2.5rem", textAlign: "center", color: "#94a3b8" }}>
                  Nessun cliente trovato con i criteri di ricerca.
                </td>
              </tr>
            ) : (
              paginatedClients.map((c) => (
                <tr key={c.id} style={{ borderBottom: "1px solid #f0eee9", verticalAlign: "top" }}>
                  <td style={{ padding: "0.9rem 0.7rem" }}>
                    <div>
                      <div style={{ display: "inline-flex", alignItems: "center", gap: "0.45rem", flexWrap: "wrap" }}>
                        <Link
                          href={`/admin/clienti/${c.id}`}
                          prefetch={false}
                          style={{
                            fontSize: "0.95rem",
                            color: c.nome === "Cliente da definire" ? "#9a3412" : "#1e1b18",
                            display: "inline-block",
                            fontWeight: 700,
                            textDecoration: "none",
                          }}
                          title="Apri Scheda CRM 360°"
                        >
                          {c.nome} {c.cognome}
                          {c.partner ? (
                            <span style={{ color: "#c2410c", fontWeight: 700 }}> &amp; {c.partner}</span>
                          ) : null}
                        </Link>
                        {c.codiceCliente && (
                          <span
                            title="ID univoco Cliente CRM"
                            style={{
                              fontSize: "0.65rem",
                              fontWeight: 700,
                              color: "#78716c",
                              background: "#f5f5f4",
                              border: "1px solid #e7e5e4",
                              padding: "0.1rem 0.4rem",
                              borderRadius: "6px",
                              fontFamily: "monospace",
                            }}
                          >
                            {c.codiceCliente}
                          </span>
                        )}
                        {c.nome === "Cliente da definire" && (
                          <span
                            title="Nome non presente nel titolo Google Calendar: clicca per completare la scheda"
                            style={{
                              fontSize: "0.64rem",
                              fontWeight: 700,
                              color: "#9a3412",
                              background: "#ffedd5",
                              border: "1px solid #fdba74",
                              padding: "0.1rem 0.42rem",
                              borderRadius: "999px",
                            }}
                          >
                            ⚠️ Da completare
                          </span>
                        )}
                        {c.isDemo && (
                          <span
                            style={{
                              background: "linear-gradient(135deg, #fef3c7 0%, #fde68a 100%)",
                              color: "#92400e",
                              border: "1px solid #f59e0b",
                              fontSize: "0.64rem",
                              fontWeight: 800,
                              padding: "0.12rem 0.45rem",
                              borderRadius: "999px",
                              letterSpacing: "0.5px",
                              display: "inline-flex",
                              alignItems: "center",
                              gap: "0.2rem",
                            }}
                          >
                            🎭 DEMO
                          </span>
                        )}
                        {c.tipoCliente === "azienda" && !c.isDemo && (
                          <span
                            style={{
                              background: "#eff6ff",
                              color: "#1e40af",
                              border: "1px solid #bfdbfe",
                              fontSize: "0.64rem",
                              fontWeight: 800,
                              padding: "0.12rem 0.45rem",
                              borderRadius: "999px",
                              letterSpacing: "0.5px",
                              display: "inline-flex",
                              alignItems: "center",
                              gap: "0.2rem",
                            }}
                          >
                            🏢 AZIENDA
                          </span>
                        )}
                        {c.isOpenDay && !c.isDemo && (
                          <span
                            style={{
                              background: "#ecfdf5",
                              color: "#065f46",
                              border: "1px solid #a7f3d0",
                              fontSize: "0.64rem",
                              fontWeight: 800,
                              padding: "0.12rem 0.45rem",
                              borderRadius: "999px",
                              letterSpacing: "0.5px",
                              display: "inline-flex",
                              alignItems: "center",
                              gap: "0.2rem",
                            }}
                          >
                            💍 OPEN DAY
                          </span>
                        )}
                      </div>
                    </div>
                    <div style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap", marginTop: "0.35rem", alignItems: "center" }}>
                      {c.phaseLabel && (
                        <span
                          title="Fase attuale del contatto nel percorso cliente"
                          style={{
                            fontSize: "0.66rem",
                            fontWeight: 800,
                            padding: "0.14rem 0.5rem",
                            borderRadius: "999px",
                            background: c.phaseBg || "#f5f5f4",
                            color: c.phaseColor || "#57534e",
                            border: `1px solid ${c.phaseBorder || "#e7e5e4"}`,
                            whiteSpace: "nowrap",
                          }}
                        >
                          {c.phaseLabel}
                        </span>
                      )}
                      {c.tags.length === 0 ? (
                        <span style={{ fontSize: "0.72rem", color: "#a8a29e" }}>—</span>
                      ) : (
                        <>
                          {(c.tags.length > 3 ? c.tags.slice(0, 3) : c.tags).map((tag) => {
                            const s = TAG_STYLES[tag] || { bg: "#f5f5f4", color: "#57534e", border: "#e7e5e4" };
                            return (
                              <span
                                key={tag}
                                style={{
                                  fontSize: "0.68rem",
                                  fontWeight: 700,
                                  padding: "0.15rem 0.5rem",
                                  borderRadius: "999px",
                                  background: s.bg,
                                  color: s.color,
                                  border: `1px solid ${s.border}`,
                                  whiteSpace: "nowrap",
                                }}
                              >
                                {tag}
                              </span>
                            );
                          })}
                          {c.tags.length > 3 && (
                            <button
                              type="button"
                              onClick={() => setTagsCliente(c)}
                              title={`Altre etichette: ${c.tags.slice(3).join(", ")}`}
                              aria-label={`Mostra le altre ${c.tags.length - 3} etichette di ${c.nome} ${c.cognome}`}
                              style={{
                                fontSize: "0.68rem",
                                fontWeight: 700,
                                padding: "0.15rem 0.5rem",
                                borderRadius: "999px",
                                background: "#f5f5f4",
                                color: "#57534e",
                                border: "1px solid #e7e5e4",
                                cursor: "pointer",
                                whiteSpace: "nowrap",
                              }}
                            >
                              +{c.tags.length - 3} altri
                            </button>
                          )}
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => setTagsCliente(c)}
                        title="Modifica etichette"
                        aria-label={`Modifica etichette di ${c.nome} ${c.cognome}`}
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          justifyContent: "center",
                          padding: "0.1rem 0.4rem",
                          borderRadius: 999,
                          border: "1px solid #e8e2d9",
                          background: "#fff",
                          color: "#c2410c",
                          fontSize: "0.72rem",
                          fontWeight: 700,
                          cursor: "pointer",
                          lineHeight: 1.4,
                          flexShrink: 0,
                        }}
                      >
                        🏷️
                      </button>
                    </div>
                    {(c.provenienza || c.isStaleCleanupCandidate) && (
                      <div style={{ display: "flex", flexWrap: "wrap", gap: "0.45rem", marginTop: "0.28rem", fontSize: "0.7rem", color: "#78716c", alignItems: "center" }}>
                        {c.provenienza && <span>📍 {c.provenienza}</span>}
                        {c.isStaleCleanupCandidate && typeof c.daysInactive === "number" && (
                          <span style={{ color: "#9a3412", fontWeight: 700, background: "#fff7ed", border: "1px solid #fed7aa", borderRadius: "999px", padding: "0.06rem 0.42rem" }}>
                            🧹 Inattivo da {c.daysInactive}gg
                          </span>
                        )}
                      </div>
                    )}
                  </td>

                  <td style={{ padding: "0.9rem 0.7rem" }}>
                    <small style={{ display: "block", color: "#6a6764", fontSize: "0.78rem" }}>{c.email || "—"}</small>
                    {c.telefono ? (
                      <div style={{ marginTop: "0.2rem" }}>
                        <div style={{ display: "inline-flex", alignItems: "center", gap: "0.45rem" }}>
                          <a
                            href={`tel:${c.telefono}`}
                            style={{ fontSize: "0.78rem", color: "#514d48", fontWeight: 700, textDecoration: "none" }}
                          >
                            📞 {c.telefono}
                          </a>
                          <a
                            href={whatsappHref(c.telefono)}
                            target="_blank"
                            rel="noreferrer"
                            title={`Apri chat WhatsApp con ${c.nome}`}
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              justifyContent: "center",
                              width: "20px",
                              height: "20px",
                              borderRadius: "50%",
                              background: "#25D366",
                              color: "#ffffff",
                              textDecoration: "none",
                              boxShadow: "0 1px 3px rgba(37,211,102,0.35)",
                              flexShrink: 0,
                            }}
                          >
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
                              <path d="M.057 24l1.687-6.163c-1.041-1.804-1.588-3.849-1.587-5.946.003-6.556 5.338-11.891 11.893-11.891 3.181.001 6.167 1.24 8.413 3.488 2.245 2.248 3.481 5.236 3.48 8.414-.003 6.557-5.338 11.892-11.893 11.892-1.99-.001-3.951-.5-5.688-1.448l-6.305 1.654zm6.597-3.807c1.676.995 3.276 1.591 5.392 1.592 5.448 0 9.886-4.434 9.889-9.885.002-5.462-4.415-9.89-9.881-9.892-5.452 0-9.887 4.434-9.889 9.884-.001 2.225.651 3.891 1.746 5.634l-.999 3.648 3.742-.981zm11.387-5.464c-.074-.124-.272-.198-.57-.347-.297-.149-1.758-.868-2.031-.967-.272-.099-.47-.149-.669.149-.198.297-.768.967-.941 1.165-.173.198-.347.223-.644.074-.297-.149-1.255-.462-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.297-.347.446-.521.151-.172.2-.296.3-.495.099-.198.05-.372-.025-.521-.075-.148-.669-1.611-.916-2.206-.242-.579-.487-.501-.669-.51l-.57-.01c-.198 0-.52.074-.792.372s-1.04 1.016-1.04 2.479 1.065 2.876 1.213 3.074c.149.198 2.095 3.2 5.076 4.487.709.306 1.263.489 1.694.626.712.226 1.36.194 1.872.118.571-.085 1.758-.719 2.006-1.413.248-.695.248-1.29.173-1.414z"/>
                            </svg>
                          </a>
                        </div>
                        {(c.telefoniSecondari || []).length > 0 && (
                          <div style={{ display: "flex", gap: "0.3rem", flexWrap: "wrap", marginTop: "0.22rem" }}>
                            {(c.telefoniSecondari || []).map((altTel) => (
                              <a
                                key={altTel}
                                href={`tel:${altTel}`}
                                title="Numero alternativo coniuge/contatto"
                                style={{
                                  fontSize: "0.7rem",
                                  color: "#9a3412",
                                  background: "#fff7ed",
                                  border: "1px solid #fed7aa",
                                  borderRadius: "999px",
                                  padding: "0.08rem 0.45rem",
                                  fontWeight: 700,
                                  textDecoration: "none",
                                }}
                              >
                                📞 Alt: {altTel}
                              </a>
                            ))}
                          </div>
                        )}
                        {c.hasSignedContract === true && (
                          <div style={{ marginTop: "0.28rem" }}>
                            <button
                              type="button"
                              onClick={() => openInvito(c)}
                              title={`Prepara l'invito WhatsApp a ${c.nome} per l'organizzazione delle nozze`}
                              style={{
                                display: "inline-flex",
                                alignItems: "center",
                                gap: "0.25rem",
                                padding: "0.22rem 0.6rem",
                                borderRadius: 999,
                                border: "none",
                                background: "#16a34a",
                                color: "#ffffff",
                                fontSize: "0.72rem",
                                fontWeight: 700,
                                cursor: "pointer",
                                whiteSpace: "nowrap",
                                boxShadow: "0 2px 5px rgba(22,163,74,0.22)",
                              }}
                            >
                              💬 Invito Nozze WA
                            </button>
                          </div>
                        )}
                      </div>
                    ) : (
                      <small style={{ color: "#a8a29e" }}>Telefono non disponibile</small>
                    )}
                  </td>

                  <td style={{ padding: "0.9rem 0.7rem" }}>
                    <EventiCell eventi={c.eventi} />
                    {c.eventi && c.eventi.length > 0 && (
                      <div
                        style={{
                          marginTop: "0.28rem",
                          fontSize: "0.72rem",
                          color: "#78716c",
                          fontWeight: 600,
                          display: "flex",
                          alignItems: "center",
                          gap: "0.35rem",
                        }}
                      >
                        <span
                          style={{
                            display: "inline-block",
                            padding: "0.1rem 0.45rem",
                            borderRadius: "999px",
                            background: "#fff7ed",
                            color: "#c2410c",
                            border: "1px solid #ffedd5",
                            fontSize: "0.68rem",
                            fontWeight: 700,
                          }}
                        >
                          {c.eventiCount} {c.eventiCount === 1 ? "evento" : "eventi"}
                        </span>
                        <span>{getEventTypesSummary(c.eventi) || "Nessun dettaglio"}</span>
                      </div>
                    )}
                  </td>

                  <td style={{ padding: "0.9rem 0.7rem", textAlign: "right", whiteSpace: "nowrap" }}>
                    <Link
                      href={`/admin/clienti/${c.id}`}
                      prefetch={false}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "0.35rem",
                        padding: "0.45rem 0.9rem",
                        background: "#fff7ed",
                        color: "#c2410c",
                        border: "1px solid #ffedd5",
                        borderRadius: "8px",
                        fontSize: "0.8rem",
                        fontWeight: 700,
                        textDecoration: "none",
                      }}
                      title="Apri Scheda CRM 360°"
                    >
                      👤 Scheda CRM
                    </Link>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
        </div>

        {/* Vista Mobile & Tablet (< 1024px): Card compatte espandibili al tocco */}
        <div className="tda-mobile-only">
          {paginatedClients.length === 0 ? (
            <div style={{ padding: "2rem", textAlign: "center", color: "#94a3b8" }}>
              Nessun cliente trovato con i criteri di ricerca.
            </div>
          ) : (
            <div style={{ display: "grid", gap: "0.75rem" }}>
              {paginatedClients.map((c) => {
                const isCardExpanded = expandedClientId === c.id;
                return (
                  <div
                    key={`mob-${c.id}`}
                    style={{
                      background: "#faf8f5",
                      border: "1px solid #e8e2d9",
                      borderRadius: "14px",
                      padding: "0.85rem",
                      display: "grid",
                      gap: "0.55rem",
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "0.5rem" }}>
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <Link
                          href={`/admin/clienti/${c.id}`}
                          prefetch={false}
                          style={{
                            fontSize: "0.98rem",
                            color: c.nome === "Cliente da definire" ? "#9a3412" : "#1e1b18",
                            fontWeight: 800,
                            textDecoration: "none",
                            display: "inline-block",
                          }}
                        >
                          {c.nome} {c.cognome}
                          {c.partner ? <span style={{ color: "#c2410c" }}> &amp; {c.partner}</span> : null}
                        </Link>
                        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem", marginTop: "0.3rem", alignItems: "center" }}>
                          {c.codiceCliente && (
                            <span style={{ fontSize: "0.66rem", fontWeight: 700, color: "#78716c", background: "#f5f5f4", border: "1px solid #e7e5e4", padding: "0.1rem 0.4rem", borderRadius: "6px", fontFamily: "monospace" }}>
                              {c.codiceCliente}
                            </span>
                          )}
                          {c.nome === "Cliente da definire" && (
                            <span style={{ fontSize: "0.64rem", fontWeight: 700, color: "#9a3412", background: "#ffedd5", border: "1px solid #fdba74", padding: "0.1rem 0.42rem", borderRadius: "999px" }}>
                              ⚠️ Da completare
                            </span>
                          )}
                          {c.isDemo && (
                            <span style={{ background: "#fef3c7", color: "#92400e", border: "1px solid #f59e0b", fontSize: "0.64rem", fontWeight: 800, padding: "0.1rem 0.45rem", borderRadius: "999px" }}>
                              🎭 DEMO
                            </span>
                          )}
                          {c.tipoCliente === "azienda" && !c.isDemo && (
                          <span
                            style={{
                              background: "#eff6ff",
                              color: "#1e40af",
                              border: "1px solid #bfdbfe",
                              fontSize: "0.64rem",
                              fontWeight: 800,
                              padding: "0.12rem 0.45rem",
                              borderRadius: "999px",
                              letterSpacing: "0.5px",
                              display: "inline-flex",
                              alignItems: "center",
                              gap: "0.2rem",
                            }}
                          >
                            🏢 AZIENDA
                          </span>
                        )}
                        {c.isOpenDay && !c.isDemo && (
                            <span style={{ background: "#ecfdf5", color: "#065f46", border: "1px solid #a7f3d0", fontSize: "0.64rem", fontWeight: 800, padding: "0.1rem 0.45rem", borderRadius: "999px" }}>
                              💍 OPEN DAY
                            </span>
                          )}
                          {c.phaseLabel && (
                            <span
                              style={{
                                fontSize: "0.64rem",
                                fontWeight: 800,
                                padding: "0.1rem 0.45rem",
                                borderRadius: "999px",
                                background: c.phaseBg || "#f5f5f4",
                                color: c.phaseColor || "#57534e",
                                border: `1px solid ${c.phaseBorder || "#e7e5e4"}`,
                              }}
                            >
                              {c.phaseLabel}
                            </span>
                          )}
                        </div>
                        {(c.provenienza || c.isStaleCleanupCandidate) && (
                          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem", marginTop: "0.26rem", fontSize: "0.68rem", color: "#78716c", alignItems: "center" }}>
                            {c.provenienza && <span>📍 {c.provenienza}</span>}
                            {c.isStaleCleanupCandidate && typeof c.daysInactive === "number" && (
                              <span style={{ color: "#9a3412", fontWeight: 700, background: "#fff7ed", border: "1px solid #fed7aa", borderRadius: "999px", padding: "0.05rem 0.38rem" }}>
                                🧹 Inattivo {c.daysInactive}gg
                              </span>
                            )}
                          </div>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => setExpandedClientId((prev) => (prev === c.id ? null : c.id))}
                        aria-expanded={isCardExpanded}
                        style={{
                          padding: "0.42rem 0.7rem",
                          borderRadius: "10px",
                          border: "1px solid #e2d9cd",
                          background: isCardExpanded ? "#1e1b18" : "#ffffff",
                          color: isCardExpanded ? "#ffffff" : "#1e1b18",
                          fontSize: "0.76rem",
                          fontWeight: 800,
                          cursor: "pointer",
                          whiteSpace: "nowrap",
                          fontFamily: "inherit",
                        }}
                      >
                        {isCardExpanded ? "Chiudi ▲" : "Dettagli ▾"}
                      </button>
                    </div>

                    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.4rem" }}>
                      <EventiCell eventi={c.eventi} />
                      {c.eventi && c.eventi.length > 0 && (
                        <span style={{ fontSize: "0.72rem", fontWeight: 700, color: "#c2410c", background: "#fff7ed", border: "1px solid #ffedd5", padding: "0.14rem 0.45rem", borderRadius: "999px" }}>
                          {c.eventiCount} {c.eventiCount === 1 ? "evento" : "eventi"}
                        </span>
                      )}
                    </div>

                    {isCardExpanded && (
                      <div style={{ borderTop: "1px solid #e8e2d9", paddingTop: "0.6rem", display: "grid", gap: "0.55rem" }}>
                        <div style={{ fontSize: "0.82rem", color: "#514d48" }}>
                          {c.email && <div style={{ color: "#6a6764", marginBottom: "0.2rem" }}>✉️ {c.email}</div>}
                          {c.telefono ? (
                            <div style={{ display: "flex", alignItems: "center", gap: "0.45rem", flexWrap: "wrap" }}>
                              <a href={`tel:${c.telefono}`} style={{ color: "#1e1b18", fontWeight: 700, textDecoration: "none" }}>
                                📞 {c.telefono}
                              </a>
                              <a
                                href={whatsappHref(c.telefono)}
                                target="_blank"
                                rel="noreferrer"
                                style={{ padding: "0.2rem 0.55rem", borderRadius: "999px", background: "#25D366", color: "#fff", fontSize: "0.74rem", fontWeight: 700, textDecoration: "none" }}
                              >
                                💬 WhatsApp
                              </a>
                              {c.hasSignedContract === true && (
                                <button
                                  type="button"
                                  onClick={() => openInvito(c)}
                                  style={{ padding: "0.2rem 0.55rem", borderRadius: "999px", border: "none", background: "#16a34a", color: "#fff", fontSize: "0.74rem", fontWeight: 700, cursor: "pointer" }}
                                >
                                  💬 Invito Nozze WA
                                </button>
                              )}
                            </div>
                          ) : (
                            <span style={{ color: "#a8a29e" }}>Telefono non disponibile</span>
                          )}
                        </div>

                        {c.eventi && c.eventi.length > 0 && (
                          <div style={{ fontSize: "0.78rem", color: "#57534e" }}>
                            {getEventTypesSummary(c.eventi) || "Nessun dettaglio"}
                          </div>
                        )}

                        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem", alignItems: "center" }}>
                          {c.tags.map((tag) => {
                            const s = TAG_STYLES[tag] || { bg: "#f5f5f4", color: "#57534e", border: "#e7e5e4" };
                            return (
                              <span key={tag} style={{ fontSize: "0.68rem", fontWeight: 700, padding: "0.14rem 0.45rem", borderRadius: "999px", background: s.bg, color: s.color, border: `1px solid ${s.border}` }}>
                                {tag}
                              </span>
                            );
                          })}
                          <button
                            type="button"
                            onClick={() => setTagsCliente(c)}
                            style={{ fontSize: "0.72rem", fontWeight: 700, padding: "0.16rem 0.5rem", borderRadius: "999px", border: "1px solid #e8e2d9", background: "#fff", color: "#c2410c", cursor: "pointer" }}
                          >
                            🏷️ Etichette
                          </button>
                        </div>

                        <Link
                          href={`/admin/clienti/${c.id}`}
                          prefetch={false}
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            gap: "0.4rem",
                            padding: "0.58rem 0.9rem",
                            background: "#fff7ed",
                            color: "#c2410c",
                            border: "1px solid #ffedd5",
                            borderRadius: "10px",
                            fontSize: "0.86rem",
                            fontWeight: 800,
                            textDecoration: "none",
                          }}
                        >
                          👤 Apri Scheda CRM 360° →
                        </Link>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {filtered.length > CLIENTS_PAGE_SIZE && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: "0.75rem",
              padding: "1rem 0.5rem 0.35rem 0.5rem",
              borderTop: "1px solid #f0eee9",
              marginTop: "0.5rem",
            }}
          >
            <div style={{ fontSize: "0.82rem", color: "#78716c", fontWeight: 600 }}>
              Mostrati <strong>{pageStartIdx + 1}</strong>–
              <strong>{Math.min(pageStartIdx + CLIENTS_PAGE_SIZE, filtered.length)}</strong> di{" "}
              <strong>{filtered.length}</strong> clienti
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => handleChangePage(safePage - 1)}
                style={{
                  padding: "0.45rem 0.85rem",
                  borderRadius: "8px",
                  border: "1px solid #e2d9cd",
                  background: safePage <= 1 ? "#faf8f5" : "#ffffff",
                  color: safePage <= 1 ? "#b8b0a6" : "#1e1b18",
                  fontWeight: 700,
                  fontSize: "0.82rem",
                  cursor: safePage <= 1 ? "not-allowed" : "pointer",
                  fontFamily: "inherit",
                }}
              >
                ← Precedente
              </button>
              <span style={{ fontSize: "0.82rem", fontWeight: 700, color: "#514d48", padding: "0 0.4rem" }}>
                Pagina {safePage} di {totalPages}
              </span>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => handleChangePage(safePage + 1)}
                style={{
                  padding: "0.45rem 0.85rem",
                  borderRadius: "8px",
                  border: "1px solid #e2d9cd",
                  background: safePage >= totalPages ? "#faf8f5" : "#ffffff",
                  color: safePage >= totalPages ? "#b8b0a6" : "#1e1b18",
                  fontWeight: 700,
                  fontSize: "0.82rem",
                  cursor: safePage >= totalPages ? "not-allowed" : "pointer",
                  fontFamily: "inherit",
                }}
              >
                Successiva →
              </button>
            </div>
          </div>
        )}
      </div>

      {/* MODALE NUOVO EVENTO */}
      {modalOpen && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.6)",
            backdropFilter: "blur(4px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 1000,
            padding: "2rem",
          }}
        >
          <div
            style={{
              background: "#ffffff",
              width: "100%",
              maxWidth: "560px",
              borderRadius: "16px",
              boxShadow: "0 20px 50px rgba(0,0,0,0.3)",
              padding: "2.2rem",
              position: "relative",
            }}
          >
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              style={{
                position: "absolute",
                top: "1.2rem",
                right: "1.2rem",
                background: "#f0eee9",
                border: "none",
                fontSize: "1.1rem",
                width: "36px",
                height: "36px",
                borderRadius: "50%",
                cursor: "pointer",
                fontWeight: "bold",
              }}
            >
              ✕
            </button>

            <span style={{ fontSize: "0.78rem", textTransform: "uppercase", letterSpacing: "2px", color: "#e58c2c", fontWeight: 700 }}>
              NUOVO EVENTO
            </span>
            <h2 style={{ margin: "0.3rem 0 1.4rem 0", color: "#514d48", fontSize: "1.6rem", fontFamily: "serif" }}>
              Crea evento per cliente esistente
            </h2>

            <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
              <label style={{ display: "flex", flexDirection: "column", gap: "0.35rem", fontSize: "0.85rem", color: "#514d48", fontWeight: 600 }}>
                Cliente
                <select
                  value={formClienteId}
                  onChange={(e) => setFormClienteId(e.target.value)}
                  required
                  style={{ padding: "0.65rem 0.8rem", borderRadius: "8px", border: "1px solid #ddd", fontSize: "0.95rem", background: "#fff" }}
                >
                  <option value="">— Seleziona cliente —</option>
                  {clienti.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.nome} {c.cognome} {c.telefono ? `· ${c.telefono}` : ""}
                    </option>
                  ))}
                </select>
              </label>

              <div className="tda-mobile-stack-1" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "1rem" }}>
                <label style={{ display: "flex", flexDirection: "column", gap: "0.35rem", fontSize: "0.85rem", color: "#514d48", fontWeight: 600 }}>
                  Tipo evento
                  <select
                    value={formTipo}
                    onChange={(e) => setFormTipo(e.target.value as "wedding" | "eventi")}
                    style={{ padding: "0.65rem 0.8rem", borderRadius: "8px", border: "1px solid #ddd", fontSize: "0.95rem", background: "#fff" }}
                  >
                    <option value="wedding">Matrimonio (Wedding)</option>
                    <option value="eventi">Evento Privato</option>
                  </select>
                </label>

                <label style={{ display: "flex", flexDirection: "column", gap: "0.35rem", fontSize: "0.85rem", color: "#514d48", fontWeight: 600 }}>
                  Data evento
                  <input
                    type="date"
                    value={formData}
                    onChange={(e) => setFormData(e.target.value)}
                    required
                    style={{ padding: "0.65rem 0.8rem", borderRadius: "8px", border: "1px solid #ddd", fontSize: "0.95rem" }}
                  />
                </label>
              </div>

              <div className="tda-mobile-stack-1" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "1rem" }}>
                <label style={{ display: "flex", flexDirection: "column", gap: "0.35rem", fontSize: "0.85rem", color: "#514d48", fontWeight: 600 }}>
                  Turno
                  <select
                    value={formTurno}
                    onChange={(e) => setFormTurno(e.target.value as "pranzo" | "cena")}
                    style={{ padding: "0.65rem 0.8rem", borderRadius: "8px", border: "1px solid #ddd", fontSize: "0.95rem", background: "#fff" }}
                  >
                    <option value="pranzo">Pranzo (12:30)</option>
                    <option value="cena">Cena (19:30)</option>
                  </select>
                </label>

                <label style={{ display: "flex", flexDirection: "column", gap: "0.35rem", fontSize: "0.85rem", color: "#514d48", fontWeight: 600 }}>
                  Formula
                  <select
                    value={formFormula}
                    onChange={(e) => setFormFormula(e.target.value as ClientiFormula)}
                    style={{ padding: "0.65rem 0.8rem", borderRadius: "8px", border: "1px solid #ddd", fontSize: "0.95rem", background: "#fff" }}
                  >
                    <option value="esclusiva">Esclusiva Villa</option>
                    <option value="sala_bianca">Semi-esclusiva · Sala Bianca</option>
                    <option value="sala_tufo">Semi-esclusiva · Sala Tufo</option>
                  </select>
                </label>
              </div>

              {error && (
                <div style={{ color: "#b91c1c", background: "#fef2f2", border: "1px solid #fecaca", borderRadius: "8px", padding: "0.6rem 0.8rem", fontSize: "0.85rem", fontWeight: 600 }}>
                  {error}
                </div>
              )}

              <div style={{ display: "flex", gap: "0.8rem", marginTop: "0.4rem" }}>
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  disabled={pending}
                  style={{ flex: 1, padding: "0.85rem", borderRadius: "10px", border: "1px solid #ddd", background: "#fff", color: "#555", fontWeight: 600, cursor: pending ? "not-allowed" : "pointer" }}
                >
                  Annulla
                </button>
                <button
                  type="submit"
                  disabled={pending}
                  style={{
                    flex: 2,
                    padding: "0.85rem",
                    borderRadius: "10px",
                    border: "none",
                    background: pending ? "#d6c3ac" : "linear-gradient(135deg, #e58c2c 0%, #d17a22 100%)",
                    color: "#fff",
                    fontWeight: 700,
                    cursor: pending ? "not-allowed" : "pointer",
                  }}
                >
                  {pending ? "Creazione in corso..." : "✍️ Crea Quote & Vai al Contratto"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODALE INVITO ORGANIZZAZIONE NOZZE (solo clienti con contratto firmato) */}
      {invitoCliente && (() => {
        const evento = getEventoRiferimento(invitoCliente);
        const formulaEvento = evento ? String(evento.formula || "").trim() : "";
        const dettagliEvento = evento
          ? [formatLongDate(evento.data), formulaEvento].filter(Boolean).join(" · ")
          : "Data evento da definire";
        const telefonoValido = whatsappPhone(invitoCliente.telefono) !== "";

        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="invito-nozze-title"
            onClick={closeInvito}
            style={{
              position: "fixed",
              inset: 0,
              background: "rgba(0,0,0,0.6)",
              backdropFilter: "blur(4px)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              zIndex: 1000,
              padding: "2rem",
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              style={{
                background: "#FAF8F5",
                width: "100%",
                maxWidth: "620px",
                borderRadius: "16px",
                border: "1px solid #e8e2d9",
                boxShadow: "0 20px 50px rgba(0,0,0,0.3)",
                padding: "2.2rem",
                position: "relative",
              }}
            >
              <button
                type="button"
                onClick={closeInvito}
                aria-label="Chiudi la modale"
                style={{
                  position: "absolute",
                  top: "1.2rem",
                  right: "1.2rem",
                  background: "#f0eee9",
                  border: "none",
                  fontSize: "1.1rem",
                  width: "36px",
                  height: "36px",
                  borderRadius: "50%",
                  cursor: "pointer",
                  fontWeight: "bold",
                  color: "#514d48",
                }}
              >
                ✕
              </button>

              <span style={{ fontSize: "0.78rem", textTransform: "uppercase", letterSpacing: "2px", color: "#e58c2c", fontWeight: 700 }}>
                INVITO ORGANIZZAZIONE NOZZE
              </span>
              <h2
                id="invito-nozze-title"
                style={{ margin: "0.3rem 0 0.8rem 0", color: "#514d48", fontSize: "1.5rem", fontFamily: "serif", paddingRight: "2.2rem" }}
              >
                💬 Invito Organizzazione Nozze — {nomeCoppia(invitoCliente)}
              </h2>

              <div
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "0.4rem",
                  padding: "0.4rem 0.85rem",
                  borderRadius: 999,
                  background: "#fff7ed",
                  border: "1px solid #ffedd5",
                  color: "#c2410c",
                  fontSize: "0.8rem",
                  fontWeight: 700,
                  marginBottom: "1rem",
                }}
              >
                <span>📅</span>
                <span>{dettagliEvento}</span>
              </div>

              <label
                htmlFor="invito-nozze-testo"
                style={{ display: "block", fontSize: "0.72rem", textTransform: "uppercase", letterSpacing: "0.6px", fontWeight: 700, color: "#8a847c", marginBottom: "0.4rem" }}
              >
                Messaggio WhatsApp personalizzabile
              </label>
              <textarea
                id="invito-nozze-testo"
                value={invitoTesto}
                onChange={(e) => setInvitoTesto(e.target.value)}
                rows={9}
                style={{
                  width: "100%",
                  boxSizing: "border-box",
                  padding: "0.85rem 1rem",
                  borderRadius: "10px",
                  border: "1px solid #ddd",
                  background: "#ffffff",
                  color: "#2B2B2B",
                  fontSize: "0.9rem",
                  lineHeight: 1.55,
                  fontFamily: "inherit",
                  resize: "vertical",
                }}
              />

              <p style={{ margin: "0.6rem 0 1.2rem 0", color: "#8a847c", fontSize: "0.76rem", lineHeight: 1.4 }}>
                Puoi modificare liberamente il testo prima dell&apos;invio: il messaggio verrà aperto in WhatsApp già compilato e potrai inviarlo tu.
              </p>

              {!telefonoValido && (
                <div style={{ color: "#b91c1c", background: "#fef2f2", border: "1px solid #fecaca", borderRadius: "8px", padding: "0.6rem 0.8rem", fontSize: "0.85rem", fontWeight: 600, marginBottom: "0.8rem" }}>
                  Telefono non disponibile: impossibile aprire WhatsApp per questo cliente.
                </div>
              )}

              <div style={{ display: "flex", gap: "0.8rem" }}>
                <button
                  type="button"
                  onClick={closeInvito}
                  style={{
                    flex: 1,
                    padding: "0.85rem",
                    borderRadius: "10px",
                    border: "1px solid #ddd",
                    background: "#ffffff",
                    color: "#555",
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  Chiudi / Annulla
                </button>
                <button
                  type="button"
                  onClick={handleInvioInvito}
                  disabled={!telefonoValido || invitoTesto.trim() === ""}
                  style={{
                    flex: 2,
                    padding: "0.85rem",
                    borderRadius: "10px",
                    border: "none",
                    background: !telefonoValido || invitoTesto.trim() === "" ? "#b9c9b6" : "linear-gradient(135deg, #16a34a 0%, #12813c 100%)",
                    color: "#ffffff",
                    fontWeight: 700,
                    cursor: !telefonoValido || invitoTesto.trim() === "" ? "not-allowed" : "pointer",
                    boxShadow: "0 4px 12px rgba(22,163,74,0.25)",
                  }}
                >
                  🚀 Apri in WhatsApp e Invia
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* MODALE MODIFICA ETICHETTE */}
      {tagsCliente && (
        <TagEditorModal
          clientId={tagsCliente.id}
          clientName={`${tagsCliente.nome} ${tagsCliente.cognome}`.trim()}
          initialTags={tagsCliente.tags}
          onClose={() => setTagsCliente(null)}
          onSaved={() => router.refresh()}
        />
      )}
    </div>
  );
}
