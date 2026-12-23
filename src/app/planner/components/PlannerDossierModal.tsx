"use client";

import React, { useEffect, useState } from "react";
import {
  WEDDING_DIARY_SECTIONS,
  isDiaryFieldFilled,
} from "@/app/cliente/components/weddingDiaryFields";
import { DIETARY_COLOR_MAP } from "@/lib/seatingPlan";
import {
  formatItalianTimestamp,
  formatShortDate,
  normalizeWhatsappHref,
  type PlannerEvent,
} from "./plannerTypes";

type DossierTab = "sintesi" | "diario" | "tavoli" | "scaletta" | "ticket_note";

interface PlannerDossierModalProps {
  event: PlannerEvent;
  editingNotes: string;
  onChangeNotes: (value: string) => void;
  onSaveNotes: () => void;
  notesSaving: boolean;
  notesSavedBanner: boolean;
  onClose: () => void;
}

function formatDiaryValue(val: unknown): string {
  if (val === null || val === undefined) return "";
  if (Array.isArray(val)) return val.map((v) => String(v || "").trim()).filter(Boolean).join(" · ");
  return String(val).trim();
}

export default function PlannerDossierModal({
  event,
  editingNotes,
  onChangeNotes,
  onSaveNotes,
  notesSaving,
  notesSavedBanner,
  onClose,
}: PlannerDossierModalProps) {
  const [tab, setTab] = useState<DossierTab>("sintesi");
  const [ticketFilter, setTicketFilter] = useState<"tutti" | "aperti" | "chiusi">("tutti");

  useEffect(() => {
    setTab("sintesi");
  }, [event.id]);

  // Chiusura con tasto Escape e blocco dello scroll della pagina di sfondo
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  const waHref = normalizeWhatsappHref(
    event.telefono,
    `Ciao ${event.coppia}, vi scrivo dalla regia de La Terra degli Aranci per definire i dettagli del vostro evento del ${event.dataItaliana}.`
  );

  const missingItems: string[] = [];
  if (event.diaryProgress === 0) missingItems.push("Diario scelte ancora da iniziare");
  if (event.musica.primoBallo === "Da definire" && event.tipoEvento === "wedding") {
    missingItems.push("Brano primo ballo mancante");
  }
  if (!event.seatingSummary || event.seatingSummary.totalGuests === 0) {
    missingItems.push("Lista invitati e tavoli non ancora compilata");
  } else if (event.seatingSummary.unassignedCount > 0) {
    missingItems.push(`${event.seatingSummary.unassignedCount} invitati ancora senza tavolo`);
  }
  if (!event.stile) missingItems.push("Stile e palette ancora da confermare");

  const filteredTickets = event.tickets.filter((t) => {
    const s = String(t.status || "").toLowerCase();
    const isClosed = s === "approvato" || s === "rifiutato" || s === "chiuso";
    if (ticketFilter === "aperti") return !isClosed;
    if (ticketFilter === "chiusi") return isClosed;
    return true;
  });

  const tabs: Array<{ key: DossierTab; label: string; badge?: string | number }> = [
    { key: "sintesi", label: "Sintesi & Scadenze" },
    { key: "diario", label: "Scelte & Diario", badge: `${event.diaryProgress}%` },
    {
      key: "tavoli",
      label: "Ospiti & Tavoli",
      badge: event.seatingSummary ? event.seatingSummary.totalGuests : event.ospiti ?? undefined,
    },
    { key: "scaletta", label: "Scaletta & Musica" },
    {
      key: "ticket_note",
      label: "Ticket & Note",
      badge: event.openTicketsCount > 0 ? event.openTicketsCount : undefined,
    },
  ];

  const cardBox: React.CSSProperties = {
    background: "#ffffff",
    border: "1px solid #e7e2d9",
    borderRadius: "14px",
    padding: "1.05rem 1.15rem",
    minWidth: 0,
  };

  const sectionLabel: React.CSSProperties = {
    fontSize: "0.7rem",
    textTransform: "uppercase",
    letterSpacing: "1.4px",
    fontWeight: 800,
    color: "#7c3aed",
    marginBottom: "0.55rem",
    display: "block",
  };

  const countdownText = event.isPast
    ? "Concluso"
    : event.daysLeft === 0
      ? "Oggi!"
      : event.daysLeft !== null
        ? `-${event.daysLeft} gg`
        : "—";

  return (
    <div
      className="tda-planner-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="planner-dossier-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="tda-planner-modal-sheet">
        {/* Header Sticky */}
        <header
          style={{
            background: "linear-gradient(135deg, #1e1b18 0%, #312c26 100%)",
            color: "#ffffff",
            padding: "1.2rem 1.4rem",
            borderBottom: "3px solid #8b5cf6",
            flexShrink: 0,
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", gap: "1rem", alignItems: "flex-start", flexWrap: "wrap" }}>
            <div style={{ minWidth: 0, flex: "1 1 280px" }}>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem", alignItems: "center", marginBottom: "0.45rem" }}>
                <span
                  style={{
                    fontSize: "0.68rem",
                    fontWeight: 800,
                    padding: "0.18rem 0.55rem",
                    borderRadius: "999px",
                    background: event.stageColor,
                    color: "#ffffff",
                    textTransform: "uppercase",
                    letterSpacing: "0.4px",
                  }}
                >
                  {event.stageLabel}
                </span>
                <span
                  style={{
                    fontSize: "0.68rem",
                    fontWeight: 700,
                    padding: "0.18rem 0.55rem",
                    borderRadius: "999px",
                    background: "rgba(255,255,255,0.14)",
                    color: "#f5efe6",
                  }}
                >
                  {event.tipoEvento === "wedding" ? "💍 Matrimonio" : `🎉 ${event.sottoTipoEvento}`}
                </span>
                <span
                  style={{
                    fontSize: "0.68rem",
                    fontWeight: 800,
                    padding: "0.18rem 0.55rem",
                    borderRadius: "999px",
                    background: event.isFrozen && !event.isPast ? "#dc2626" : "rgba(139,92,246,0.35)",
                    color: "#ffffff",
                  }}
                >
                  {event.isFrozen && !event.isPast ? "🔒 Freeze -10gg · " : ""}
                  {countdownText}
                </span>
                {event.isDemo && (
                  <span style={{ fontSize: "0.66rem", fontWeight: 800, padding: "0.15rem 0.5rem", borderRadius: "999px", background: "#f59e0b", color: "#1e1b18" }}>
                    DEMO
                  </span>
                )}
              </div>

              <h2
                id="planner-dossier-title"
                style={{
                  margin: 0,
                  fontSize: "clamp(1.3rem, 2.4vw, 1.75rem)",
                  fontFamily: "Georgia, 'Playfair Display', serif",
                  fontWeight: 600,
                  color: "#ffffff",
                  lineHeight: 1.2,
                }}
              >
                {event.coppia}
              </h2>
              <div style={{ marginTop: "0.35rem", fontSize: "0.86rem", color: "#e7e0d6", display: "flex", flexWrap: "wrap", gap: "0.5rem 1rem" }}>
                <span>📅 {event.dataItaliana}</span>
                <span>🕐 {event.turnoLabel}</span>
                <span>🏛️ {event.formulaLabel}</span>
                {event.contractCode && <span style={{ fontFamily: "monospace", opacity: 0.85 }}>#{event.contractCode}</span>}
              </div>
            </div>

            <div className="tda-planner-no-print" style={{ display: "flex", gap: "0.5rem", alignItems: "center", flexWrap: "wrap" }}>
              {waHref && (
                <a
                  href={waHref}
                  target="_blank"
                  rel="noreferrer"
                  style={{
                    padding: "0.5rem 0.85rem",
                    borderRadius: "10px",
                    background: "#16a34a",
                    color: "#ffffff",
                    fontSize: "0.8rem",
                    fontWeight: 700,
                    textDecoration: "none",
                    whiteSpace: "nowrap",
                  }}
                >
                  💬 WhatsApp
                </a>
              )}
              <button
                type="button"
                onClick={() => window.print()}
                style={{
                  padding: "0.5rem 0.85rem",
                  borderRadius: "10px",
                  border: "1px solid rgba(255,255,255,0.28)",
                  background: "rgba(255,255,255,0.1)",
                  color: "#ffffff",
                  fontSize: "0.8rem",
                  fontWeight: 700,
                  cursor: "pointer",
                  fontFamily: "inherit",
                  whiteSpace: "nowrap",
                }}
              >
                🖨️ Stampa Scheda
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Chiudi Dossier"
                style={{
                  width: "38px",
                  height: "38px",
                  borderRadius: "10px",
                  border: "1px solid rgba(255,255,255,0.28)",
                  background: "rgba(255,255,255,0.12)",
                  color: "#ffffff",
                  fontSize: "1.1rem",
                  fontWeight: 700,
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                ✕
              </button>
            </div>
          </div>
        </header>

        {/* Tabs Navigation */}
        <nav
          className="tda-planner-no-print"
          aria-label="Sezioni del Dossier Evento"
          style={{
            background: "#ffffff",
            borderBottom: "1px solid #e7e2d9",
            padding: "0.6rem 1.2rem",
            display: "flex",
            gap: "0.4rem",
            overflowX: "auto",
            flexShrink: 0,
          }}
        >
          {tabs.map((t) => {
            const active = tab === t.key;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => setTab(t.key)}
                aria-pressed={active}
                style={{
                  padding: "0.48rem 0.85rem",
                  borderRadius: "999px",
                  border: `1px solid ${active ? "#7c3aed" : "#e5e0d8"}`,
                  background: active ? "#7c3aed" : "#faf8f5",
                  color: active ? "#ffffff" : "#44403c",
                  fontSize: "0.8rem",
                  fontWeight: 700,
                  cursor: "pointer",
                  whiteSpace: "nowrap",
                  fontFamily: "inherit",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "0.35rem",
                  flexShrink: 0,
                }}
              >
                <span>{t.label}</span>
                {t.badge !== undefined && (
                  <span
                    style={{
                      fontSize: "0.68rem",
                      padding: "0.08rem 0.38rem",
                      borderRadius: "999px",
                      background: active ? "rgba(255,255,255,0.24)" : "#ede9fe",
                      color: active ? "#ffffff" : "#6d28d9",
                    }}
                  >
                    {t.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Scrollable Content */}
        <div
          className="tda-planner-modal-scroll"
          style={{ flex: 1, overflowY: "auto", padding: "1.25rem 1.35rem", display: "grid", gap: "1rem", alignContent: "start" }}
        >
          {/* TAB 1: SINTESI & SCADENZE */}
          {tab === "sintesi" && (
            <>
              <div className="tda-planner-dossier-grid">
                <div style={cardBox}>
                  <span style={sectionLabel}>Tappe Chiave</span>
                  <div style={{ display: "grid", gap: "0.45rem", fontSize: "0.86rem", color: "#2c2a27" }}>
                    <div><strong>Data evento:</strong> {event.dataItaliana}</div>
                    <div><strong>Turno:</strong> {event.turnoLabel}</div>
                    <div>
                      <strong>Freeze -10 giorni:</strong>{" "}
                      {event.freezeDateIso ? formatShortDate(event.freezeDateIso) : "—"}{" "}
                      {event.isFrozen && !event.isPast && (
                        <span style={{ color: "#b91c1c", fontWeight: 700 }}>(Attivo)</span>
                      )}
                    </div>
                    {event.opzioneScadenza && (
                      <div style={{ color: "#6d28d9", fontWeight: 700 }}>
                        <strong>Scadenza Opzione:</strong> {formatShortDate(event.opzioneScadenza)}
                      </div>
                    )}
                    <div><strong>Ospiti stimati:</strong> {event.ospiti ?? "Da confermare"}</div>
                  </div>
                </div>

                <div style={cardBox}>
                  <span style={sectionLabel}>Contatti &amp; Spazi Riservati</span>
                  <div style={{ display: "grid", gap: "0.45rem", fontSize: "0.86rem", color: "#2c2a27" }}>
                    <div><strong>Telefono:</strong> {event.telefono || "Non inserito"}</div>
                    <div><strong>Email:</strong> {event.email || "Non inserita"}</div>
                    <div>
                      <strong>Ambienti:</strong>{" "}
                      <span style={{ display: "inline-flex", flexWrap: "wrap", gap: "0.3rem", marginTop: "0.2rem" }}>
                        {event.spazi.map((sp) => (
                          <span
                            key={sp}
                            style={{
                              fontSize: "0.74rem",
                              fontWeight: 700,
                              padding: "0.14rem 0.5rem",
                              borderRadius: "999px",
                              background: "#f5f3ff",
                              color: "#5b21b6",
                              border: "1px solid #ddd6fe",
                            }}
                          >
                            {sp}
                          </span>
                        ))}
                      </span>
                    </div>
                  </div>
                </div>

                <div style={cardBox}>
                  <span style={sectionLabel}>Prontezza Dossier</span>
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.86rem", fontWeight: 800, color: "#1e1b18", marginBottom: "0.35rem" }}>
                    <span>Diario scelte compilato</span>
                    <span>{event.diaryProgress}%</span>
                  </div>
                  <div style={{ height: "8px", borderRadius: "999px", background: "#ede9fe", overflow: "hidden", marginBottom: "0.65rem" }}>
                    <div style={{ width: `${Math.min(100, event.diaryProgress)}%`, height: "100%", background: "linear-gradient(90deg, #7c3aed, #a78bfa)" }} />
                  </div>
                  {missingItems.length === 0 ? (
                    <div style={{ fontSize: "0.82rem", color: "#15803d", fontWeight: 700 }}>
                      ✅ Tutte le sezioni principali risultano avviate.
                    </div>
                  ) : (
                    <ul style={{ margin: 0, paddingLeft: "1.1rem", fontSize: "0.8rem", color: "#9a3412", display: "grid", gap: "0.25rem" }}>
                      {missingItems.map((m) => <li key={m}>{m}</li>)}
                    </ul>
                  )}
                </div>
              </div>

              {/* Stile, Rito & Palette */}
              <div className="tda-planner-dossier-grid">
                <div style={cardBox}>
                  <span style={sectionLabel}>Stile, Atmosfera &amp; Rito</span>
                  <div style={{ display: "grid", gap: "0.45rem", fontSize: "0.86rem" }}>
                    <div><strong>Stile:</strong> {event.stile || "Da definire con la coppia"}</div>
                    <div><strong>Rito:</strong> {event.ritoSintesi}</div>
                    <div>
                      <strong>Palette:</strong> {event.paletteNome}
                      {event.paletteColori.length > 0 && (
                        <div style={{ display: "flex", gap: "0.4rem", marginTop: "0.35rem", flexWrap: "wrap" }}>
                          {event.paletteColori.map((hex) => (
                            <span
                              key={hex}
                              title={hex}
                              style={{
                                width: "26px",
                                height: "26px",
                                borderRadius: "8px",
                                background: hex,
                                border: "1px solid rgba(0,0,0,0.12)",
                                display: "inline-block",
                              }}
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                <div style={cardBox}>
                  <span style={sectionLabel}>Servizi &amp; Allestimenti (Zero Prezzi)</span>
                  {event.serviziContratto.length === 0 ? (
                    <p style={{ margin: 0, fontSize: "0.84rem", color: "#78716c" }}>
                      Nessuna voce operativa dettagliata collegata a questo evento.
                    </p>
                  ) : (
                    <ul style={{ margin: 0, paddingLeft: "1.1rem", fontSize: "0.84rem", display: "grid", gap: "0.3rem" }}>
                      {event.serviziContratto.map((srv, idx) => (
                        <li key={`${srv.nome}-${idx}`}>
                          <strong>{srv.nome}</strong>
                          {srv.quantita > 1 ? ` ×${srv.quantita}` : ""}
                          {srv.note ? <span style={{ color: "#78716c" }}> — {srv.note}</span> : null}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>

              {event.openTicketsCount > 0 && (
                <div
                  style={{
                    background: "#fff7ed",
                    border: "1px solid #fdba74",
                    borderRadius: "14px",
                    padding: "0.95rem 1.15rem",
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    flexWrap: "wrap",
                    gap: "0.6rem",
                  }}
                >
                  <div style={{ fontSize: "0.88rem", color: "#9a3412", fontWeight: 700 }}>
                    ⚠️ Ci sono {event.openTicketsCount} richieste/ticket ancora aperti per questa coppia.
                  </div>
                  <button
                    type="button"
                    onClick={() => setTab("ticket_note")}
                    style={{
                      padding: "0.42rem 0.85rem",
                      borderRadius: "8px",
                      border: "none",
                      background: "#ea580c",
                      color: "#ffffff",
                      fontSize: "0.78rem",
                      fontWeight: 700,
                      cursor: "pointer",
                    }}
                  >
                    Apri Ticket →
                  </button>
                </div>
              )}
            </>
          )}

          {/* TAB 2: SCELTE & DIARIO COMPLETO (24 campi ufficiali) */}
          {tab === "diario" && (() => {
            const officialKeys = new Set(
              WEDDING_DIARY_SECTIONS.flatMap((s) => s.fields.map((f) => f.name))
            );
            const EXTRA_LABELS: Record<string, string> = {
              stile_evento: "Stile dell'evento",
              palette_colori: "Palette cromatica",
              palette: "Palette cromatica",
              rito_cerimonia: "Rito / Cerimonia",
              ceremony_type: "Tipo di cerimonia",
              musica_momento: "Musica & Atmosfera",
              music_preferences: "Preferenze musicali",
              note_intolleranze: "Esigenze alimentari",
              dietary_notes: "Esigenze alimentari",
              preferred_spaces: "Ambienti preferiti",
              general_notes: "Note generali",
              notes: "Note",
            };
            const extraEntries = Object.entries(event.diaryAnswers || {}).filter(
              ([k, v]) => !officialKeys.has(k) && k !== "seating_plan" && k !== "cronoprogramma" && formatDiaryValue(v)
            );
            return (
            <>
              <div style={{ fontSize: "0.84rem", color: "#57534e" }}>
                Sintesi integrale delle scelte espresse dalla coppia / dal cliente (24 campi ufficiali del Diario Evento + preferenze rapide).
                Le voci non ancora scelte compaiono come <em>Da definire</em>.
              </div>

              {extraEntries.length > 0 && (
                <div style={cardBox}>
                  <span style={sectionLabel}>Preferenze &amp; Scelte Salvate (Riepilogo Rapido)</span>
                  <div className="tda-planner-dossier-grid">
                    {extraEntries.map(([key, val]) => (
                      <div
                        key={key}
                        style={{
                          background: "#faf5ff",
                          border: "1px solid #ddd6fe",
                          borderRadius: "10px",
                          padding: "0.65rem 0.8rem",
                        }}
                      >
                        <div style={{ fontSize: "0.72rem", fontWeight: 700, color: "#6d28d9", marginBottom: "0.2rem" }}>
                          {EXTRA_LABELS[key] || key.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())}
                        </div>
                        <div style={{ fontSize: "0.85rem", fontWeight: 700, color: "#1e1b18" }}>
                          {formatDiaryValue(val)}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div style={{ display: "grid", gap: "0.9rem" }}>
                {WEDDING_DIARY_SECTIONS.map((section) => {
                  const filledCount = section.fields.filter((f) => isDiaryFieldFilled(event.diaryAnswers[f.name])).length;
                  return (
                    <div key={section.id} style={cardBox}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.7rem", flexWrap: "wrap", gap: "0.4rem" }}>
                        <h3 style={{ margin: 0, fontSize: "0.98rem", color: "#1e1b18", display: "flex", alignItems: "center", gap: "0.45rem" }}>
                          <span>{section.icon}</span>
                          <span>{section.titleIt}</span>
                        </h3>
                        <span
                          style={{
                            fontSize: "0.7rem",
                            fontWeight: 800,
                            padding: "0.14rem 0.5rem",
                            borderRadius: "999px",
                            background: filledCount > 0 ? "#dcfce7" : "#f5f5f4",
                            color: filledCount > 0 ? "#166534" : "#78716c",
                          }}
                        >
                          {filledCount}/{section.fields.length} scelte
                        </span>
                      </div>

                      <div className="tda-planner-dossier-grid">
                        {section.fields.map((field) => {
                          const rawVal = event.diaryAnswers[field.name];
                          const text = formatDiaryValue(rawVal);
                          return (
                            <div
                              key={field.name}
                              style={{
                                background: text ? "#faf5ff" : "#faf8f5",
                                border: `1px solid ${text ? "#ddd6fe" : "#ece7df"}`,
                                borderRadius: "10px",
                                padding: "0.65rem 0.8rem",
                              }}
                            >
                              <div style={{ fontSize: "0.72rem", fontWeight: 700, color: "#6b7280", marginBottom: "0.2rem" }}>
                                {field.labelIt}
                              </div>
                              <div style={{ fontSize: "0.85rem", fontWeight: text ? 700 : 400, color: text ? "#1e1b18" : "#9ca3af", fontStyle: text ? "normal" : "italic" }}>
                                {text || "Da definire"}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>

              {event.noteClientiGenerali && (
                <div style={cardBox}>
                  <span style={sectionLabel}>Note Libere della Coppia / Cliente</span>
                  <p style={{ margin: 0, fontSize: "0.86rem", color: "#2c2a27", whiteSpace: "pre-wrap" }}>
                    {event.noteClientiGenerali}
                  </p>
                </div>
              )}
            </>
            );
          })()}

          {/* TAB 3: OSPITI, TAVOLI & CUCINA */}
          {tab === "tavoli" && (
            <>
              <div className="tda-planner-dossier-grid">
                <div style={cardBox}>
                  <span style={sectionLabel}>Riepilogo Invitati</span>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: "0.55rem", fontSize: "0.84rem" }}>
                    <div><strong>Totale:</strong> {event.seatingSummary?.totalGuests ?? event.ospiti ?? "—"}</div>
                    <div><strong>Adulti:</strong> {event.ospitiBreakdown.adulti || "—"}</div>
                    <div><strong>Bambini (3-12):</strong> {event.ospitiBreakdown.bambini || 0}</div>
                    <div><strong>Staff / Fornitori:</strong> {event.ospitiBreakdown.staff || 0}</div>
                    {event.seatingSummary && (
                      <>
                        <div><strong>Confermati:</strong> {event.seatingSummary.confirmedGuests}</div>
                        <div><strong>In attesa:</strong> {event.seatingSummary.pendingGuests}</div>
                        <div><strong>Seggioloni:</strong> {event.seatingSummary.highChairsCount}</div>
                        <div><strong>Senza tavolo:</strong> {event.seatingSummary.unassignedCount}</div>
                      </>
                    )}
                  </div>
                </div>

                <div style={cardBox}>
                  <span style={sectionLabel}>Esigenze Alimentari &amp; Cucina</span>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem", marginBottom: "0.65rem" }}>
                    <span style={{ fontSize: "0.76rem", fontWeight: 700, padding: "0.2rem 0.55rem", borderRadius: "999px", background: "#fffbeb", color: "#92400e", border: "1px solid #fcd34d" }}>
                      Senza glutine (lieve): {event.ospitiBreakdown.senzaGlutine}
                    </span>
                    <span style={{ fontSize: "0.76rem", fontWeight: 700, padding: "0.2rem 0.55rem", borderRadius: "999px", background: "#ecfdf5", color: "#065f46", border: "1px solid #6ee7b7" }}>
                      Vegetariani: {event.ospitiBreakdown.vegetariani}
                    </span>
                    <span style={{ fontSize: "0.76rem", fontWeight: 700, padding: "0.2rem 0.55rem", borderRadius: "999px", background: "#f0fdf4", color: "#14532d", border: "1px solid #86efac" }}>
                      Vegani: {event.ospitiBreakdown.vegani}
                    </span>
                    <span style={{ fontSize: "0.76rem", fontWeight: 700, padding: "0.2rem 0.55rem", borderRadius: "999px", background: "#fef2f2", color: "#991b1b", border: "1px solid #fca5a5" }}>
                      Intolleranze: {event.ospitiBreakdown.intolleranze}
                    </span>
                  </div>
                  {(event.allergieNote || event.noteOspiti) && (
                    <p style={{ margin: "0 0 0.5rem 0", fontSize: "0.82rem", color: "#44403c", whiteSpace: "pre-wrap" }}>
                      {event.allergieNote || event.noteOspiti}
                    </p>
                  )}
                  <div style={{ fontSize: "0.72rem", color: "#78716c", background: "#faf8f5", padding: "0.45rem 0.65rem", borderRadius: "8px", border: "1px solid #e7e2d9" }}>
                    ℹ️ Nota cucina: la struttura dispone di cucina unica; per intolleranze severe è previsto il confezionamento esterno dedicato comunicato preventivamente.
                  </div>
                </div>
              </div>

              {!event.seatingSummary || event.seatingSummary.kitchenByTable.length === 0 ? (
                <div style={{ ...cardBox, textAlign: "center", color: "#78716c", fontSize: "0.88rem" }}>
                  Nessuna disposizione tavoli ancora salvata dalla coppia nel Portale Cliente.
                </div>
              ) : (
                <div style={{ display: "grid", gap: "0.75rem" }}>
                  {event.seatingSummary.overCapacityTables.length > 0 && (
                    <div style={{ background: "#fef2f2", border: "1px solid #fca5a5", color: "#991b1b", padding: "0.75rem 1rem", borderRadius: "10px", fontSize: "0.82rem", fontWeight: 700 }}>
                      ⚠️ Tavoli oltre capienza: {event.seatingSummary.overCapacityTables.join(", ")}
                    </div>
                  )}
                  <div className="tda-planner-dossier-grid">
                    {event.seatingSummary.kitchenByTable.map((t) => (
                      <div key={t.tableId} style={cardBox}>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: "0.5rem", marginBottom: "0.35rem" }}>
                          <strong style={{ fontSize: "0.95rem", color: "#1e1b18" }}>{t.name}</strong>
                          <span style={{ fontSize: "0.75rem", fontWeight: 800, color: t.occupied > t.capacity ? "#b91c1c" : "#6d28d9" }}>
                            {t.occupied}/{t.capacity} posti
                          </span>
                        </div>
                        <div style={{ fontSize: "0.74rem", color: "#78716c", marginBottom: "0.45rem" }}>
                          {t.zone} · {t.shape === "imperial" ? "Imperiale" : t.shape === "sweetheart" ? "Tavolo Sposi" : "Rotondo"}
                          {t.highChairs > 0 ? ` · ${t.highChairs} seggioloni` : ""}
                        </div>
                        {t.dietaryGuests.length > 0 && (
                          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.28rem", marginBottom: "0.4rem" }}>
                            {t.dietaryGuests.map((dg, i) => {
                              const s = DIETARY_COLOR_MAP[dg.dietary] || { bg: "#fff7ed", color: "#9a3412", border: "#fdba74" };
                              return (
                                <span
                                  key={`${dg.name}-${i}`}
                                  style={{
                                    fontSize: "0.68rem",
                                    fontWeight: 700,
                                    padding: "0.1rem 0.42rem",
                                    borderRadius: "999px",
                                    background: s.bg,
                                    color: s.color,
                                    border: `1px solid ${s.border}`,
                                  }}
                                >
                                  {dg.name}: {dg.dietary}
                                </span>
                              );
                            })}
                          </div>
                        )}
                        {t.notes && <div style={{ fontSize: "0.76rem", color: "#57534e", fontStyle: "italic" }}>📝 {t.notes}</div>}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}

          {/* TAB 4: SCALETTA, MUSICA & FORNITORI */}
          {tab === "scaletta" && (
            <div className="tda-planner-dossier-grid">
              <div style={cardBox}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.4rem", flexWrap: "wrap", marginBottom: "0.55rem" }}>
                  <span style={{ ...sectionLabel, marginBottom: 0 }}>Cronoprogramma Evento</span>
                  <span
                    style={{
                      fontSize: "0.66rem",
                      fontWeight: 800,
                      padding: "0.12rem 0.45rem",
                      borderRadius: "999px",
                      background: event.cronoprogrammaPersonalizzato ? "#dcfce7" : "#f5f5f4",
                      color: event.cronoprogrammaPersonalizzato ? "#166534" : "#78716c",
                    }}
                  >
                    {event.cronoprogrammaPersonalizzato ? "Personalizzata dagli sposi" : "Bozza standard turno"}
                  </span>
                </div>
                <div style={{ display: "grid", gap: "0.5rem" }}>
                  {event.cronoprogramma.map((row, idx) => (
                    <div
                      key={`${row.orario}-${idx}`}
                      style={{ display: "flex", gap: "0.75rem", alignItems: "flex-start", paddingBottom: "0.45rem", borderBottom: "1px dashed #ece7df" }}
                    >
                      <span style={{ fontWeight: 800, color: "#7c3aed", fontSize: "0.84rem", minWidth: "48px", fontVariantNumeric: "tabular-nums" }}>
                        {row.orario}
                      </span>
                      <div style={{ fontSize: "0.84rem", color: "#1e1b18" }}>
                        <div style={{ fontWeight: 700 }}>{row.fase}</div>
                        {row.note && <div style={{ color: "#78716c", fontSize: "0.78rem" }}>{row.note}</div>}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div style={{ display: "grid", gap: "0.9rem", alignContent: "start" }}>
                <div style={cardBox}>
                  <span style={sectionLabel}>Colonna Sonora &amp; Momenti Musicali</span>
                  <div style={{ display: "grid", gap: "0.42rem", fontSize: "0.84rem" }}>
                    <div><strong>Rito simbolico:</strong> {event.musica.rito}</div>
                    <div><strong>Ingresso sposa:</strong> {event.musica.ingressoSposa}</div>
                    <div><strong>Ingresso in villa:</strong> {event.musica.ingressoVilla}</div>
                    <div><strong>Ingresso in sala:</strong> {event.musica.ingressoSala}</div>
                    <div><strong>Taglio torta:</strong> {event.musica.torta}</div>
                    <div><strong>Primo ballo:</strong> {event.musica.primoBallo}</div>
                    {event.musica.preferenzeGenerali && (
                      <div><strong>Preferenze generali:</strong> {event.musica.preferenzeGenerali}</div>
                    )}
                  </div>
                </div>

                <div style={cardBox}>
                  <span style={sectionLabel}>Fornitori Segnalati</span>
                  {event.fornitori.length === 0 ? (
                    <p style={{ margin: 0, fontSize: "0.82rem", color: "#78716c" }}>
                      Nessun fornitore ancora registrato nella lista ospiti (categoria <em>Fornitore</em>).
                    </p>
                  ) : (
                    <div style={{ display: "grid", gap: "0.35rem", fontSize: "0.84rem" }}>
                      {event.fornitori.map((f, idx) => (
                        <div key={`${f.nome}-${idx}`}>
                          <strong>{f.nome}</strong> · <span style={{ color: "#6b7280" }}>{f.ruolo}</span>
                          {f.note ? <span style={{ color: "#9a3412" }}> ({f.note})</span> : null}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* TAB 5: TICKET & NOTE CONDIVISE */}
          {tab === "ticket_note" && (
            <div style={{ display: "grid", gap: "1rem" }}>
              {/* Nota Condivisa Planner <-> Direzione */}
              <div style={cardBox}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", flexWrap: "wrap", gap: "0.4rem", marginBottom: "0.45rem" }}>
                  <span style={{ ...sectionLabel, marginBottom: 0 }}>Note Operative Condivise (Planner ↔ Direzione)</span>
                  {event.notePlanner.updatedAt && (
                    <span style={{ fontSize: "0.72rem", color: "#78716c" }}>
                      Ultimo agg.: {event.notePlanner.author || "Regia"} · {formatItalianTimestamp(event.notePlanner.updatedAt)}
                    </span>
                  )}
                </div>
                <textarea
                  value={editingNotes}
                  onChange={(e) => onChangeNotes(e.target.value)}
                  rows={4}
                  placeholder="Scrivi qui indicazioni operative per la sala, la cucina, il coordinamento sposi o la direzione..."
                  style={{
                    width: "100%",
                    boxSizing: "border-box",
                    borderRadius: "10px",
                    border: "1px solid #d6cebf",
                    padding: "0.7rem 0.85rem",
                    fontSize: "0.86rem",
                    fontFamily: "inherit",
                    resize: "vertical",
                  }}
                />
                <div className="tda-planner-no-print" style={{ display: "flex", alignItems: "center", gap: "0.7rem", marginTop: "0.55rem", flexWrap: "wrap" }}>
                  <button
                    type="button"
                    onClick={onSaveNotes}
                    disabled={notesSaving}
                    style={{
                      padding: "0.5rem 1.05rem",
                      borderRadius: "10px",
                      border: "none",
                      background: "linear-gradient(135deg, #7c3aed 0%, #6d28d9 100%)",
                      color: "#ffffff",
                      fontSize: "0.82rem",
                      fontWeight: 700,
                      cursor: notesSaving ? "wait" : "pointer",
                      fontFamily: "inherit",
                    }}
                  >
                    {notesSaving ? "Salvataggio..." : "💾 Salva Nota Condivisa"}
                  </button>
                  {notesSavedBanner && (
                    <span style={{ fontSize: "0.8rem", fontWeight: 700, color: "#15803d" }}>
                      ✅ Nota sincronizzata
                    </span>
                  )}
                </div>
              </div>

              {/* Note Contesto da Segreteria / Contratto */}
              {(event.noteSegreteria || event.notePulite || event.noteRito) && (
                <div className="tda-planner-dossier-grid">
                  {event.noteSegreteria && (
                    <div style={cardBox}>
                      <span style={sectionLabel}>Appunti Visita / Segreteria</span>
                      <p style={{ margin: 0, fontSize: "0.82rem", color: "#44403c", whiteSpace: "pre-wrap" }}>{event.noteSegreteria}</p>
                    </div>
                  )}
                  {(event.notePulite || event.noteRito) && (
                    <div style={cardBox}>
                      <span style={sectionLabel}>Note Evento &amp; Rito</span>
                      {event.noteRito && <p style={{ margin: "0 0 0.4rem 0", fontSize: "0.82rem" }}><strong>Rito:</strong> {event.noteRito}</p>}
                      {event.notePulite && <p style={{ margin: 0, fontSize: "0.82rem", color: "#44403c", whiteSpace: "pre-wrap" }}>{event.notePulite}</p>}
                    </div>
                  )}
                </div>
              )}

              {/* Ticket / Richieste Servizi (zero prezzi) */}
              <div style={cardBox}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem", marginBottom: "0.65rem" }}>
                  <span style={{ ...sectionLabel, marginBottom: 0 }}>Ticket &amp; Richieste ({event.tickets.length})</span>
                  <div style={{ display: "flex", gap: "0.3rem" }}>
                    {(["tutti", "aperti", "chiusi"] as const).map((k) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => setTicketFilter(k)}
                        style={{
                          padding: "0.24rem 0.6rem",
                          borderRadius: "999px",
                          border: `1px solid ${ticketFilter === k ? "#7c3aed" : "#e5e0d8"}`,
                          background: ticketFilter === k ? "#7c3aed" : "#faf8f5",
                          color: ticketFilter === k ? "#ffffff" : "#57534e",
                          fontSize: "0.72rem",
                          fontWeight: 700,
                          cursor: "pointer",
                          textTransform: "capitalize",
                        }}
                      >
                        {k}
                      </button>
                    ))}
                  </div>
                </div>

                {filteredTickets.length === 0 ? (
                  <p style={{ margin: 0, fontSize: "0.82rem", color: "#78716c" }}>
                    Nessun ticket in questa categoria.
                  </p>
                ) : (
                  <div style={{ display: "grid", gap: "0.55rem" }}>
                    {filteredTickets.map((t) => {
                      const st = String(t.status || "aperto").toLowerCase();
                      const isOk = st === "approvato";
                      const isRej = st === "rifiutato";
                      return (
                        <div
                          key={t.id}
                          style={{
                            border: "1px solid #e7e2d9",
                            borderRadius: "10px",
                            padding: "0.7rem 0.85rem",
                            background: "#fcfbf9",
                          }}
                        >
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.4rem", flexWrap: "wrap" }}>
                            <strong style={{ fontSize: "0.85rem", color: "#1e1b18" }}>{t.titolo || t.categoria || "Richiesta servizi"}</strong>
                            <span
                              style={{
                                fontSize: "0.68rem",
                                fontWeight: 800,
                                padding: "0.14rem 0.48rem",
                                borderRadius: "999px",
                                textTransform: "uppercase",
                                background: isOk ? "#dcfce7" : isRej ? "#fee2e2" : "#ffedd5",
                                color: isOk ? "#166534" : isRej ? "#991b1b" : "#c2410c",
                              }}
                            >
                              {t.status || "Aperto"}
                            </span>
                          </div>
                          {t.servizi.length > 0 && (
                            <div style={{ marginTop: "0.3rem", fontSize: "0.78rem", color: "#57534e" }}>
                              {t.servizi.map((s) => `${s.nome}${s.quantita > 1 ? ` ×${s.quantita}` : ""}`).join(" · ")}
                            </div>
                          )}
                          {t.note_sposi && <div style={{ marginTop: "0.3rem", fontSize: "0.8rem", color: "#2c2a27" }}><strong>Coppia:</strong> {t.note_sposi}</div>}
                          {t.note_direzione && <div style={{ marginTop: "0.25rem", fontSize: "0.8rem", color: "#6d28d9" }}><strong>Direzione:</strong> {t.note_direzione}</div>}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
