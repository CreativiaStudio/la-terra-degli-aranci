"use client";

import React, { useMemo, useState } from "react";
import { savePlannerNoteAction } from "./actions";
import PlannerDossierModal from "./components/PlannerDossierModal";
import {
  buildPlannerEvents,
  buildPreFirmaPrefs,
  formatItalianDate,
  formatShortDate,
  normalizeWhatsappHref,
  type PlannerDiaryRecord,
  type PlannerEvent,
  type PlannerNoteInfo,
  type PlannerSafeClient,
  type PlannerSafeQuote,
  type PlannerSafeTicket,
} from "./components/plannerTypes";

interface PlannerClientProps {
  appointments: any[];
  diaries: PlannerDiaryRecord[];
  quotes: PlannerSafeQuote[];
  clients: PlannerSafeClient[];
  tickets: PlannerSafeTicket[];
  initialPlannerNotes?: Record<string, PlannerNoteInfo>;
  initialFocusQuoteId?: string;
  initialFocusClientId?: string;
}

type EventFilter =
  | "prossimi"
  | "meno6mesi"
  | "confermati"
  | "opzioni"
  | "ticket"
  | "freeze"
  | "wedding"
  | "privato"
  | "storico";

type SortMode = "data" | "ticket" | "diario_asc" | "ospiti";

export default function PlannerClient({
  appointments,
  diaries,
  quotes,
  clients,
  tickets,
  initialPlannerNotes = {},
  initialFocusQuoteId,
  initialFocusClientId,
}: PlannerClientProps) {
  const todayIsoRome = useMemo(() => {
    try {
      return new Intl.DateTimeFormat("sv-SE", {
        timeZone: "Europe/Rome",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date());
    } catch {
      return new Date().toISOString().slice(0, 10);
    }
  }, []);

  const initialEvents = useMemo(
    () =>
      buildPlannerEvents({
        quotes,
        diaries,
        clients,
        tickets,
        plannerNotes: initialPlannerNotes,
        todayIso: todayIsoRome,
      }),
    [quotes, diaries, clients, tickets, initialPlannerNotes, todayIsoRome]
  );

  const preFirmaPrefs = useMemo(
    () => buildPreFirmaPrefs({ events: initialEvents, appointments, diaries, clients }),
    [initialEvents, appointments, diaries, clients]
  );

  const initialFocusedEvent = useMemo(() => {
    if (initialFocusQuoteId) {
      const exact = initialEvents.find((e) => e.id === initialFocusQuoteId);
      if (exact) return exact;
    }
    if (initialFocusClientId) {
      const byClient = initialEvents.find((e) => e.clientId === initialFocusClientId);
      if (byClient) return byClient;
    }
    return null;
  }, [initialEvents, initialFocusQuoteId, initialFocusClientId]);

  const [events, setEvents] = useState<PlannerEvent[]>(initialEvents);
  const [focusedEventId, setFocusedEventId] = useState<string | null>(initialFocusedEvent?.id ?? null);
  const [viewTab, setViewTab] = useState<"eventi" | "prefirma">("eventi");
  const [activeFilter, setActiveFilter] = useState<EventFilter>(() =>
    initialFocusedEvent?.isPast ? "storico" : "prossimi"
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [sortMode, setSortMode] = useState<SortMode>("data");
  const [selectedEventForDossier, setSelectedEventForDossier] = useState<PlannerEvent | null>(
    initialFocusedEvent
  );
  const [editingNotes, setEditingNotes] = useState(
    initialFocusedEvent?.notePlanner.note || ""
  );
  const [notesSaving, setNotesSaving] = useState(false);
  const [notesSavedBanner, setNotesSavedBanner] = useState(false);

  const focusedEvent = useMemo(
    () => (focusedEventId ? events.find((e) => e.id === focusedEventId) || null : null),
    [events, focusedEventId]
  );

  const openDossier = (evt: PlannerEvent) => {
    setSelectedEventForDossier(evt);
    setEditingNotes(evt.notePlanner.note);
    setNotesSavedBanner(false);
  };

  const handleSaveNotes = async () => {
    if (!selectedEventForDossier || notesSaving) return;
    setNotesSaving(true);
    setNotesSavedBanner(false);
    try {
      const res = await savePlannerNoteAction({
        quoteId: selectedEventForDossier.id,
        note: editingNotes,
      });
      if (res.success && res.entry) {
        const updatedInfo: PlannerNoteInfo = {
          note: res.entry.note,
          author: res.entry.author,
          updatedAt: res.entry.updatedAt,
        };
        setEvents((prev) =>
          prev.map((e) =>
            e.id === selectedEventForDossier.id ? { ...e, notePlanner: updatedInfo } : e
          )
        );
        setSelectedEventForDossier((prev) =>
          prev ? { ...prev, notePlanner: updatedInfo } : null
        );
        setNotesSavedBanner(true);
      }
    } finally {
      setNotesSaving(false);
    }
  };

  const kpis = useMemo(() => {
    const upcoming = events.filter((e) => !e.isPast);
    const within6m = upcoming.filter((e) => e.daysLeft !== null && e.daysLeft <= 180);
    const urgent45 = upcoming.filter((e) => e.daysLeft !== null && e.daysLeft <= 45);
    const openTickets = events.reduce((acc, e) => acc + e.openTicketsCount, 0);
    const compiledDiaries = upcoming.filter((e) => e.diaryProgress > 0).length;
    return {
      upcomingCount: upcoming.length,
      within6mCount: within6m.length,
      urgent45Count: urgent45.length,
      openTickets,
      compiledDiaries,
    };
  }, [events]);

  const filterCounts = useMemo(() => ({
    prossimi: events.filter((e) => !e.isPast).length,
    meno6mesi: events.filter((e) => !e.isPast && e.daysLeft !== null && e.daysLeft <= 180).length,
    confermati: events.filter((e) => !e.isPast && (e.status === "firmato" || e.status === "convertito")).length,
    opzioni: events.filter((e) => !e.isPast && e.status === "opzione").length,
    ticket: events.filter((e) => e.openTicketsCount > 0).length,
    freeze: events.filter((e) => !e.isPast && e.isFrozen).length,
    wedding: events.filter((e) => !e.isPast && e.tipoEvento === "wedding").length,
    privato: events.filter((e) => !e.isPast && e.tipoEvento === "eventi").length,
    storico: events.filter((e) => e.isPast).length,
  }), [events]);

  const filteredEvents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = events.filter((e) => {
      if (activeFilter === "prossimi" && e.isPast) return false;
      if (activeFilter === "meno6mesi" && (e.isPast || e.daysLeft === null || e.daysLeft > 180)) return false;
      if (activeFilter === "confermati" && (e.isPast || (e.status !== "firmato" && e.status !== "convertito"))) return false;
      if (activeFilter === "opzioni" && (e.isPast || e.status !== "opzione")) return false;
      if (activeFilter === "ticket" && e.openTicketsCount === 0) return false;
      if (activeFilter === "freeze" && (e.isPast || !e.isFrozen)) return false;
      if (activeFilter === "wedding" && (e.isPast || e.tipoEvento !== "wedding")) return false;
      if (activeFilter === "privato" && (e.isPast || e.tipoEvento !== "eventi")) return false;
      if (activeFilter === "storico" && !e.isPast) return false;

      if (q) {
        const hay = `${e.coppia} ${e.email} ${e.telefono} ${e.contractCode || ""} ${e.spazi.join(" ")} ${e.sottoTipoEvento}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      if (sortMode === "ticket") return b.openTicketsCount - a.openTicketsCount || a.dataEvento.localeCompare(b.dataEvento);
      if (sortMode === "diario_asc") return a.diaryProgress - b.diaryProgress || a.dataEvento.localeCompare(b.dataEvento);
      if (sortMode === "ospiti") return (b.ospiti || 0) - (a.ospiti || 0);
      if (activeFilter === "storico") return b.dataEvento.localeCompare(a.dataEvento);
      return a.dataEvento.localeCompare(b.dataEvento);
    });
  }, [events, activeFilter, searchQuery, sortMode]);

  const filteredPrefs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return preFirmaPrefs;
    return preFirmaPrefs.filter((p) =>
      `${p.nome} ${p.email} ${p.telefono} ${p.stile} ${p.spazi.join(" ")}`.toLowerCase().includes(q)
    );
  }, [preFirmaPrefs, searchQuery]);

  const filterChips: Array<{ key: EventFilter; label: string; count: number }> = [
    { key: "prossimi", label: "Prossimi", count: filterCounts.prossimi },
    { key: "meno6mesi", label: "Finestra -6 Mesi", count: filterCounts.meno6mesi },
    { key: "confermati", label: "Confermati", count: filterCounts.confermati },
    { key: "opzioni", label: "Opzioni", count: filterCounts.opzioni },
    { key: "freeze", label: "Freeze -10gg", count: filterCounts.freeze },
    { key: "ticket", label: "Con Ticket", count: filterCounts.ticket },
    { key: "wedding", label: "Matrimoni", count: filterCounts.wedding },
    { key: "privato", label: "Eventi Privati", count: filterCounts.privato },
    { key: "storico", label: "Storico", count: filterCounts.storico },
  ];

  const kpiBox = (label: string, value: string | number, sub: string, accent: string) => (
    <div
      style={{
        background: "#ffffff",
        border: "1px solid #e7e2d9",
        borderTop: `3px solid ${accent}`,
        borderRadius: "16px",
        padding: "1rem 1.15rem",
        boxShadow: "0 3px 10px rgba(30,27,24,0.03)",
        minWidth: 0,
      }}
    >
      <div style={{ fontSize: "0.7rem", textTransform: "uppercase", letterSpacing: "1.1px", fontWeight: 800, color: "#78716c" }}>
        {label}
      </div>
      <div style={{ fontSize: "1.75rem", fontWeight: 800, color: "#1e1b18", lineHeight: 1.15, marginTop: "0.2rem", fontVariantNumeric: "tabular-nums" }}>
        {value}
      </div>
      <div style={{ fontSize: "0.74rem", color: "#6b7280", marginTop: "0.2rem" }}>{sub}</div>
    </div>
  );

  return (
    <div style={{ display: "grid", gap: "1.15rem", minWidth: 0 }}>
      {/* Banner Focus Deep-Link (compatibile con verifica Demo Percorso) */}
      {focusedEvent && (
        <div
          className="tda-planner-no-print"
          style={{
            background: "linear-gradient(135deg, #f5f3ff 0%, #ede9fe 100%)",
            border: "1.5px solid #c4b5fd",
            borderRadius: "16px",
            padding: "0.95rem 1.2rem",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: "0.8rem",
          }}
        >
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: "0.7rem", textTransform: "uppercase", letterSpacing: "1.2px", fontWeight: 800, color: "#6d28d9" }}>
              Coppia in Focus · Vista Planner (Zero Prezzi)
            </div>
            <div style={{ fontSize: "1.02rem", fontWeight: 800, color: "#1e1b18", marginTop: "0.15rem" }}>
              {focusedEvent.coppia} — {focusedEvent.dataItaliana} ({focusedEvent.turnoLabel})
            </div>
          </div>
          <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
            <button
              type="button"
              onClick={() => openDossier(focusedEvent)}
              style={{
                padding: "0.48rem 0.9rem",
                borderRadius: "10px",
                border: "none",
                background: "#7c3aed",
                color: "#ffffff",
                fontSize: "0.8rem",
                fontWeight: 700,
                cursor: "pointer",
              }}
            >
              Apri Dossier 360°
            </button>
            <button
              type="button"
              onClick={() => setFocusedEventId(null)}
              style={{
                padding: "0.48rem 0.8rem",
                borderRadius: "10px",
                border: "1px solid #c4b5fd",
                background: "#ffffff",
                color: "#5b21b6",
                fontSize: "0.8rem",
                fontWeight: 700,
                cursor: "pointer",
              }}
            >
              Mostra tutti
            </button>
          </div>
        </div>
      )}

      {/* KPI Strip (senza bug su eventi passati né badge AI fittizi) */}
      <section className="tda-planner-kpi-grid tda-planner-no-print" aria-label="Indicatori Regia Eventi">
        {kpiBox("Eventi Prossimi", kpis.upcomingCount, `${kpis.compiledDiaries} con diario avviato`, "#7c3aed")}
        {kpiBox("Finestra -6 Mesi", kpis.within6mCount, "Pronti per regia operativa", "#2563eb")}
        {kpiBox("Prossimi 45 Giorni", kpis.urgent45Count, "Priorità scaletta & cucina", "#ea580c")}
        {kpiBox("Ticket Aperti", kpis.openTickets, "Richieste da verificare", kpis.openTickets > 0 ? "#dc2626" : "#16a34a")}
      </section>

      {/* Switcher Vista: Eventi & Dossier vs Pre-Firma / Visite (zero duplicazioni) */}
      <div
        className="tda-planner-no-print"
        style={{
          background: "#ffffff",
          border: "1px solid #e7e2d9",
          borderRadius: "18px",
          padding: "1rem 1.15rem",
          display: "grid",
          gap: "0.85rem",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.75rem" }}>
          <div style={{ display: "inline-flex", background: "#f5f2eb", padding: "0.28rem", borderRadius: "12px", gap: "0.25rem", flexWrap: "wrap" }}>
            <button
              type="button"
              onClick={() => setViewTab("eventi")}
              style={{
                padding: "0.48rem 0.95rem",
                borderRadius: "9px",
                border: "none",
                background: viewTab === "eventi" ? "#1e1b18" : "transparent",
                color: viewTab === "eventi" ? "#ffffff" : "#57534e",
                fontWeight: 700,
                fontSize: "0.84rem",
                cursor: "pointer",
                fontFamily: "inherit",
              }}
            >
              🎉 Panoramica Eventi &amp; Dossier ({events.length})
            </button>
            <button
              type="button"
              onClick={() => setViewTab("prefirma")}
              style={{
                padding: "0.48rem 0.95rem",
                borderRadius: "9px",
                border: "none",
                background: viewTab === "prefirma" ? "#1e1b18" : "transparent",
                color: viewTab === "prefirma" ? "#ffffff" : "#57534e",
                fontWeight: 700,
                fontSize: "0.84rem",
                cursor: "pointer",
                fontFamily: "inherit",
              }}
            >
              💌 Pre-Firma / Visite ({preFirmaPrefs.length})
            </button>
          </div>

          <div style={{ display: "flex", gap: "0.6rem", flexWrap: "wrap", alignItems: "center", flex: "1 1 280px", justifyContent: "flex-end" }}>
            <input
              type="search"
              placeholder="🔍 Cerca coppia, codice, sala..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              style={{
                padding: "0.52rem 0.9rem",
                borderRadius: "10px",
                border: "1px solid #d6cebf",
                fontSize: "0.85rem",
                width: "min(100%, 260px)",
                boxSizing: "border-box",
                fontFamily: "inherit",
              }}
            />
            {viewTab === "eventi" && (
              <select
                value={sortMode}
                onChange={(e) => setSortMode(e.target.value as SortMode)}
                aria-label="Ordina eventi"
                style={{
                  padding: "0.52rem 0.75rem",
                  borderRadius: "10px",
                  border: "1px solid #d6cebf",
                  background: "#ffffff",
                  fontSize: "0.84rem",
                  fontWeight: 600,
                  color: "#44403c",
                  fontFamily: "inherit",
                  cursor: "pointer",
                }}
              >
                <option value="data">Ordina: Data evento</option>
                <option value="ticket">Ordina: Urgenza Ticket</option>
                <option value="diario_asc">Ordina: Diario da completare</option>
                <option value="ospiti">Ordina: Numero ospiti</option>
              </select>
            )}
          </div>
        </div>

        {viewTab === "eventi" && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.42rem", paddingTop: "0.7rem", borderTop: "1px solid #f0ece4" }}>
            {filterChips.map((chip) => {
              const active = activeFilter === chip.key;
              return (
                <button
                  key={chip.key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setActiveFilter(chip.key)}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "0.35rem",
                    padding: "0.36rem 0.72rem",
                    borderRadius: "999px",
                    border: `1px solid ${active ? "#7c3aed" : "#e5e0d8"}`,
                    background: active ? "#7c3aed" : "#faf8f5",
                    color: active ? "#ffffff" : "#44403c",
                    fontSize: "0.78rem",
                    fontWeight: 700,
                    cursor: "pointer",
                    whiteSpace: "nowrap",
                    fontFamily: "inherit",
                  }}
                >
                  <span>{chip.label}</span>
                  <span
                    style={{
                      fontSize: "0.68rem",
                      padding: "0.05rem 0.36rem",
                      borderRadius: "999px",
                      background: active ? "rgba(255,255,255,0.24)" : "#ffffff",
                      color: active ? "#ffffff" : "#6d28d9",
                      fontVariantNumeric: "tabular-nums",
                    }}
                  >
                    {chip.count}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* CONTENUTO TAB 1: Griglia fluida di card cliccabili */}
      {viewTab === "eventi" && (
        filteredEvents.length === 0 ? (
          <div
            style={{
              background: "#ffffff",
              border: "1px dashed #d6cebf",
              borderRadius: "18px",
              padding: "3rem 1.5rem",
              textAlign: "center",
              color: "#6b7280",
            }}
          >
            <div style={{ fontSize: "2rem", marginBottom: "0.4rem" }}>🗂️</div>
            <div style={{ fontWeight: 700, color: "#1e1b18", marginBottom: "0.3rem" }}>
              Nessun evento corrisponde ai filtri selezionati.
            </div>
            <button
              type="button"
              onClick={() => {
                setActiveFilter("prossimi");
                setSearchQuery("");
              }}
              style={{
                marginTop: "0.6rem",
                padding: "0.48rem 1rem",
                borderRadius: "10px",
                border: "1px solid #d8b4fe",
                background: "#f5f3ff",
                color: "#6d28d9",
                fontWeight: 700,
                fontSize: "0.82rem",
                cursor: "pointer",
              }}
            >
              Azzera filtri
            </button>
          </div>
        ) : (
          <div className="tda-planner-grid tda-planner-no-print">
            {filteredEvents.map((evt) => {
              const isUrgent = !evt.isPast && evt.daysLeft !== null && evt.daysLeft <= 45;
              const waHref = normalizeWhatsappHref(
                evt.telefono,
                `Ciao ${evt.coppia}, vi scrivo dalla regia de La Terra degli Aranci per il vostro evento del ${evt.dataItaliana}.`
              );
              const totalDietary =
                evt.ospitiBreakdown.senzaGlutine +
                evt.ospitiBreakdown.vegetariani +
                evt.ospitiBreakdown.vegani +
                evt.ospitiBreakdown.intolleranze;

              return (
                <div
                  key={evt.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => openDossier(evt)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      openDossier(evt);
                    }
                  }}
                  aria-label={`Apri Dossier completo di ${evt.coppia} (${evt.dataItaliana})`}
                  className="tda-planner-card"
                  style={{
                    borderColor: evt.isFrozen && !evt.isPast
                      ? "#fca5a5"
                      : isUrgent
                        ? "#fdba74"
                        : "#e7e2d9",
                    gap: "0.7rem",
                  }}
                >
                  {/* Zona 1: Tipologia + Stage + Countdown */}
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.4rem", flexWrap: "wrap" }}>
                    <div style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap", alignItems: "center" }}>
                      <span
                        style={{
                          fontSize: "0.66rem",
                          fontWeight: 800,
                          padding: "0.16rem 0.5rem",
                          borderRadius: "999px",
                          background: evt.stageColor,
                          color: "#ffffff",
                          textTransform: "uppercase",
                          letterSpacing: "0.3px",
                        }}
                      >
                        {evt.stageLabel}
                      </span>
                      <span
                        style={{
                          fontSize: "0.66rem",
                          fontWeight: 700,
                          padding: "0.16rem 0.48rem",
                          borderRadius: "999px",
                          background: evt.tipoEvento === "wedding" ? "#fff1f2" : "#eff6ff",
                          color: evt.tipoEvento === "wedding" ? "#be123c" : "#1d4ed8",
                        }}
                      >
                        {evt.tipoEvento === "wedding" ? "💍 Matrimonio" : `🎉 ${evt.sottoTipoEvento}`}
                      </span>
                      {evt.isDemo && (
                        <span style={{ fontSize: "0.62rem", fontWeight: 800, padding: "0.12rem 0.42rem", borderRadius: "999px", background: "#fef3c7", color: "#92400e", border: "1px solid #f59e0b" }}>
                          DEMO
                        </span>
                      )}
                    </div>

                    <span
                      style={{
                        fontSize: "0.72rem",
                        fontWeight: 800,
                        padding: "0.18rem 0.52rem",
                        borderRadius: "999px",
                        whiteSpace: "nowrap",
                        background: evt.isPast
                          ? "#f5f5f4"
                          : evt.isFrozen
                            ? "#fee2e2"
                            : isUrgent
                              ? "#ffedd5"
                              : "#f3e8ff",
                        color: evt.isPast
                          ? "#78716c"
                          : evt.isFrozen
                            ? "#b91c1c"
                            : isUrgent
                              ? "#c2410c"
                              : "#6d28d9",
                      }}
                    >
                      {evt.isPast
                        ? "Concluso"
                        : evt.isFrozen
                          ? `🔒 Freeze · -${evt.daysLeft}gg`
                          : evt.daysLeft !== null
                            ? `${evt.daysLeft} gg`
                            : "—"}
                    </span>
                  </div>

                  {/* Zona 2: Coppia + Data italiana + Turno */}
                  <div>
                    <h3
                      style={{
                        margin: 0,
                        fontSize: "1.14rem",
                        fontFamily: "Georgia, 'Playfair Display', serif",
                        color: "#1e1b18",
                        lineHeight: 1.25,
                      }}
                    >
                      {evt.coppia}
                    </h3>
                    <div style={{ marginTop: "0.25rem", fontSize: "0.84rem", color: "#57534e", fontWeight: 600 }}>
                      📅 {evt.dataItaliana} · {evt.turnoLabel}
                    </div>
                  </div>

                  {/* Zona 3: Chip sintetici compatti (spazi, ospiti, dieta, ticket, opzione) */}
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem", alignItems: "center" }}>
                    <span style={{ fontSize: "0.72rem", fontWeight: 700, padding: "0.14rem 0.48rem", borderRadius: "8px", background: "#faf8f5", border: "1px solid #e7e2d9", color: "#44403c" }}>
                      🏛️ {evt.spazi.slice(0, 2).join(", ")}{evt.spazi.length > 2 ? ` +${evt.spazi.length - 2}` : ""}
                    </span>
                    <span style={{ fontSize: "0.72rem", fontWeight: 700, padding: "0.14rem 0.48rem", borderRadius: "8px", background: "#faf8f5", border: "1px solid #e7e2d9", color: "#44403c" }}>
                      👥 {evt.ospiti !== null ? `${evt.ospiti} ospiti` : "Ospiti da conf."}
                    </span>
                    {totalDietary > 0 && (
                      <span style={{ fontSize: "0.72rem", fontWeight: 700, padding: "0.14rem 0.48rem", borderRadius: "8px", background: "#fffbeb", border: "1px solid #fcd34d", color: "#92400e" }}>
                        🍽️ {totalDietary} esigenze
                      </span>
                    )}
                    {evt.openTicketsCount > 0 && (
                      <span style={{ fontSize: "0.72rem", fontWeight: 800, padding: "0.14rem 0.48rem", borderRadius: "8px", background: "#fff7ed", border: "1px solid #fdba74", color: "#c2410c" }}>
                        🎫 {evt.openTicketsCount} ticket
                      </span>
                    )}
                    {evt.opzioneScadenza && !evt.isPast && (
                      <span style={{ fontSize: "0.72rem", fontWeight: 700, padding: "0.14rem 0.48rem", borderRadius: "8px", background: "#ede9fe", border: "1px solid #c4b5fd", color: "#5b21b6" }}>
                        ⏳ Scad. {formatShortDate(evt.opzioneScadenza)}
                      </span>
                    )}
                  </div>

                  {/* Zona 4: Prontezza Diario + Quick WhatsApp + CTA Dossier */}
                  <div style={{ marginTop: "auto", paddingTop: "0.65rem", borderTop: "1px solid #f0ece4", display: "grid", gap: "0.5rem" }}>
                    <div>
                      <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.72rem", fontWeight: 700, color: "#6b7280", marginBottom: "0.22rem" }}>
                        <span>Diario scelte</span>
                        <span style={{ color: evt.diaryProgress >= 60 ? "#15803d" : "#6d28d9" }}>{evt.diaryProgress}%</span>
                      </div>
                      <div style={{ height: "6px", borderRadius: "999px", background: "#ede9fe", overflow: "hidden" }}>
                        <div
                          style={{
                            width: `${Math.min(100, evt.diaryProgress)}%`,
                            height: "100%",
                            background: evt.diaryProgress >= 60
                              ? "linear-gradient(90deg, #16a34a, #4ade80)"
                              : "linear-gradient(90deg, #7c3aed, #a78bfa)",
                          }}
                        />
                      </div>
                    </div>

                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem" }}>
                      {evt.seatingSummary && evt.seatingSummary.totalGuests > 0 ? (
                        <span style={{ fontSize: "0.72rem", fontWeight: 700, color: "#57534e" }}>
                          🪑 {evt.seatingSummary.assignedCount}/{evt.seatingSummary.totalGuests} seduti
                        </span>
                      ) : (
                        <span style={{ fontSize: "0.72rem", color: "#a8a29e" }}>
                          Tavoli da avviare
                        </span>
                      )}

                      <div style={{ display: "flex", alignItems: "center", gap: "0.45rem" }}>
                        {waHref && (
                          <a
                            href={waHref}
                            target="_blank"
                            rel="noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            title={`Scrivi su WhatsApp a ${evt.coppia}`}
                            style={{
                              width: "28px",
                              height: "28px",
                              borderRadius: "50%",
                              background: "#dcfce7",
                              color: "#15803d",
                              display: "inline-flex",
                              alignItems: "center",
                              justifyContent: "center",
                              textDecoration: "none",
                              fontSize: "0.85rem",
                            }}
                          >
                            💬
                          </a>
                        )}
                        <span style={{ fontSize: "0.78rem", fontWeight: 800, color: "#6d28d9" }}>
                          Apri Dossier →
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )
      )}

      {/* CONTENUTO TAB 2: Pre-Firma / Visite (solo coppie non ancora in Panoramica Eventi!) */}
      {viewTab === "prefirma" && (
        filteredPrefs.length === 0 ? (
          <div style={{ background: "#ffffff", border: "1px dashed #d6cebf", borderRadius: "18px", padding: "2.5rem 1.5rem", textAlign: "center", color: "#6b7280" }}>
            Nessuna scheda preferenze pre-firma in attesa.
          </div>
        ) : (
          <div className="tda-planner-grid tda-planner-no-print">
            {filteredPrefs.map((pref) => (
              <div
                key={pref.id}
                style={{
                  background: "#ffffff",
                  border: "1px solid #e7e2d9",
                  borderRadius: "16px",
                  padding: "1.1rem 1.2rem",
                  display: "grid",
                  gap: "0.55rem",
                  alignContent: "start",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.4rem", flexWrap: "wrap" }}>
                  <span style={{ fontSize: "0.68rem", fontWeight: 800, padding: "0.14rem 0.5rem", borderRadius: "999px", background: "#fff7ed", color: "#c2410c", border: "1px solid #fed7aa" }}>
                    {pref.sourceLabel}
                  </span>
                  {pref.diaryProgress > 0 && (
                    <span style={{ fontSize: "0.72rem", fontWeight: 800, color: "#6d28d9" }}>
                      Diario {pref.diaryProgress}%
                    </span>
                  )}
                </div>

                <div>
                  <h3 style={{ margin: 0, fontSize: "1.05rem", color: "#1e1b18", fontFamily: "Georgia, 'Playfair Display', serif" }}>
                    {pref.nome}
                  </h3>
                  <div style={{ fontSize: "0.78rem", color: "#6b7280", marginTop: "0.2rem" }}>
                    {pref.tipoEvento}
                    {pref.dataIndicativa ? ` · Data desiderata: ${formatItalianDate(pref.dataIndicativa, false)}` : ""}
                  </div>
                </div>

                {(pref.stile || pref.spazi.length > 0) && (
                  <div style={{ fontSize: "0.8rem", color: "#44403c", display: "grid", gap: "0.22rem" }}>
                    {pref.stile && <div><strong>Stile:</strong> {pref.stile}</div>}
                    {pref.spazi.length > 0 && <div><strong>Spazi:</strong> {pref.spazi.join(", ")}</div>}
                  </div>
                )}

                {pref.serviziInteresse.length > 0 && (
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "0.28rem" }}>
                    {pref.serviziInteresse.slice(0, 4).map((srv) => (
                      <span key={srv} style={{ fontSize: "0.68rem", fontWeight: 700, padding: "0.12rem 0.45rem", borderRadius: "999px", background: "#f5f3ff", color: "#5b21b6" }}>
                        {srv}
                      </span>
                    ))}
                    {pref.serviziInteresse.length > 4 && (
                      <span style={{ fontSize: "0.68rem", fontWeight: 700, padding: "0.12rem 0.45rem", borderRadius: "999px", background: "#f5f5f4", color: "#57534e" }}>
                        +{pref.serviziInteresse.length - 4} altri
                      </span>
                    )}
                  </div>
                )}

                {pref.note && (
                  <p style={{ margin: 0, fontSize: "0.8rem", color: "#57534e", background: "#faf8f5", padding: "0.55rem 0.7rem", borderRadius: "8px", border: "1px solid #ece7df" }}>
                    {pref.note.length > 160 ? `${pref.note.slice(0, 160)}…` : pref.note}
                  </p>
                )}

                <div style={{ fontSize: "0.76rem", color: "#6b7280", display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
                  {pref.telefono && <span>📞 {pref.telefono}</span>}
                  {pref.email && <span>✉️ {pref.email}</span>}
                </div>
              </div>
            ))}
          </div>
        )
      )}

      {/* Drawer / Modale Dossier 360° */}
      {selectedEventForDossier && (
        <PlannerDossierModal
          event={selectedEventForDossier}
          editingNotes={editingNotes}
          onChangeNotes={setEditingNotes}
          onSaveNotes={handleSaveNotes}
          notesSaving={notesSaving}
          notesSavedBanner={notesSavedBanner}
          onClose={() => setSelectedEventForDossier(null)}
        />
      )}
    </div>
  );
}
