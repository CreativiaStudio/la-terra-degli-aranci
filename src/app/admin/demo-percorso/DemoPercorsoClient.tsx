"use client";

import React, { useState, useTransition } from "react";
import type {
  DemoPhaseNumber,
  DemoScenarioSummary,
  DemoTrack,
} from "@/lib/demoRolePlay";
import {
  advanceLiveDemoPhaseAction,
  purgeAllDemoRolePlayAction,
  seedAllDemoRolePlayAction,
} from "./actions";

const PHASE_STEPS: Array<{ num: DemoPhaseNumber; label: string; short: string }> = [
  { num: 1, label: "Fase 1 · Prenotazione", short: "F1" },
  { num: 2, label: "Fase 2 · Data '?'", short: "F2" },
  { num: 3, label: "Fase 3 · Acconto & '?' Out", short: "F3" },
  { num: 4, label: "Fase 4 · Planner & Allegato B", short: "F4" },
  { num: 5, label: "Fase 5 · Freeze -10gg & Saldo", short: "F5" },
];

const euro = (val: number) =>
  new Intl.NumberFormat("it-IT", {
    style: "currency",
    currency: "EUR",
    maximumFractionDigits: 0,
  }).format(Number(val) || 0);

function ScenarioLinks({ scenario }: { scenario: DemoScenarioSummary }) {
  const btnStyle: React.CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    gap: "0.3rem",
    padding: "0.35rem 0.65rem",
    borderRadius: "8px",
    fontSize: "0.75rem",
    fontWeight: 600,
    textDecoration: "none",
    border: "1px solid #e7e5e4",
    background: "#ffffff",
    color: "#1e1b18",
  };

  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem", marginTop: "0.75rem" }}>
      <a href={scenario.links.cliente} target="_blank" rel="noreferrer" style={{ ...btnStyle, background: "#fffbeb", borderColor: "#f59e0b", color: "#92400e" }}>
        👤 Portale Cliente
      </a>
      {scenario.links.estrattoConto && (
        <a href={scenario.links.estrattoConto} target="_blank" rel="noreferrer" style={{ ...btnStyle, background: "#f0fdf4", borderColor: "#22c55e", color: "#166534" }}>
          📄 Estratto Conto PDF
        </a>
      )}
      {scenario.links.regiaEvento && (
        <a href={scenario.links.regiaEvento} target="_blank" rel="noreferrer" style={btnStyle}>
          🎬 Regia Evento
        </a>
      )}
      <a href={scenario.links.schedaCliente} target="_blank" rel="noreferrer" style={btnStyle}>
        🗂️ Scheda CRM
      </a>
      <a href={scenario.links.calendario} target="_blank" rel="noreferrer" style={btnStyle}>
        📅 Calendario
      </a>
      <a href={scenario.links.cassa} target="_blank" rel="noreferrer" style={btnStyle}>
        💶 Cassa
      </a>
      {scenario.phase === 1 && (
        <a href={scenario.links.segreteria} target="_blank" rel="noreferrer" style={btnStyle}>
          📱 Segreteria (iPad)
        </a>
      )}
      {scenario.phase >= 4 && (
        <a href={scenario.links.planner} target="_blank" rel="noreferrer" style={btnStyle}>
          🪄 Planner
        </a>
      )}
    </div>
  );
}

export default function DemoPercorsoClient({
  initialScenarios,
}: {
  initialScenarios: DemoScenarioSummary[];
}) {
  const [scenarios, setScenarios] = useState<DemoScenarioSummary[]>(initialScenarios);
  const [statusBanner, setStatusBanner] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [isPending, startTransition] = useTransition();

  const liveScenarios = scenarios.filter((s) => s.isLive);
  const weddingStatics = scenarios
    .filter((s) => !s.isLive && s.track === "wedding")
    .sort((a, b) => a.phase - b.phase);
  const eventiStatics = scenarios
    .filter((s) => !s.isLive && s.track === "eventi")
    .sort((a, b) => a.phase - b.phase);

  const handleSeedAll = () => {
    setStatusBanner(null);
    startTransition(async () => {
      const res = await seedAllDemoRolePlayAction();
      if (!res.success) {
        setStatusBanner({ kind: "err", text: res.error || "Errore inizializzazione demo." });
        return;
      }
      setScenarios(res.scenarios || []);
      setStatusBanner({
        kind: "ok",
        text: "Pacchetto completo 10+2 scenari Role Play inizializzato in locale/R2 con isolamento is_demo attivo.",
      });
    });
  };

  const handlePurgeAll = () => {
    setStatusBanner(null);
    startTransition(async () => {
      const res = await purgeAllDemoRolePlayAction();
      if (!res.success) {
        setStatusBanner({ kind: "err", text: res.error || "Errore pulizia dati demo." });
        return;
      }
      setScenarios(res.scenarios || []);
      const p = res.purged;
      setStatusBanner({
        kind: "ok",
        text: `Pulizia completata (record reali intatti): rimossi ${p?.removedClients || 0} clienti demo, ${p?.removedQuotes || 0} preventivi/eventi, ${p?.removedAppointments || 0} appuntamenti, ${p?.removedPayments || 0} incassi.`,
      });
    });
  };

  const handleAdvancePhase = (track: DemoTrack, phase: DemoPhaseNumber) => {
    setStatusBanner(null);
    startTransition(async () => {
      const res = await advanceLiveDemoPhaseAction(track, phase);
      if (!res.success) {
        setStatusBanner({ kind: "err", text: res.error || "Errore cambio fase Live." });
        return;
      }
      setScenarios(res.scenarios || []);
      setStatusBanner({
        kind: "ok",
        text: `Cliente Live (${track === "wedding" ? "Matrimonio" : "Battesimo / Evento Privato"}) aggiornato alla Fase ${phase}/5.`,
      });
    });
  };

  const cardBase: React.CSSProperties = {
    background: "#ffffff",
    border: "1px solid #e7e5e4",
    borderRadius: "16px",
    padding: "1.15rem",
    boxShadow: "0 4px 18px rgba(30, 27, 24, 0.04)",
  };

  return (
    <div style={{ maxWidth: "1280px", margin: "0 auto", paddingBottom: "3rem" }}>
      {/* Header & Isolation Guard Banner */}
      <div
        style={{
          background: "linear-gradient(135deg, #1e1b18 0%, #292524 100%)",
          color: "#ffffff",
          borderRadius: "20px",
          padding: "1.6rem 1.8rem",
          marginBottom: "1.5rem",
          border: "1px solid rgba(229, 140, 44, 0.35)",
        }}
      >
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            justifyContent: "space-between",
            alignItems: "center",
            gap: "1rem",
          }}
        >
          <div>
            <div style={{ fontSize: "0.75rem", textTransform: "uppercase", letterSpacing: "1.5px", color: "#fbbf24", fontWeight: 700 }}>
              Regia Demo Role Play 5+5 · Ambientazione Isolata (is_demo)
            </div>
            <h1 style={{ margin: "0.35rem 0", fontSize: "1.75rem", fontFamily: "serif" }}>
              Ciclo Completo Cliente: 5 Fasi Matrimonio + 5 Fasi Battesimo/Evento
            </h1>
            <p style={{ margin: 0, color: "#d6d3d1", fontSize: "0.9rem", maxWidth: "780px" }}>
              10 clienti statici pronti per ogni singola fase e 2 clienti Live avanzabili con un clic dalla prenotazione in Villa fino al congelamento automatico a meno di 10 giorni dall&apos;evento.
            </p>
          </div>

          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.65rem" }}>
            <button
              type="button"
              onClick={handleSeedAll}
              disabled={isPending}
              style={{
                background: "linear-gradient(135deg, #e58c2c 0%, #c2410c 100%)",
                color: "#ffffff",
                border: "none",
                borderRadius: "12px",
                padding: "0.7rem 1.15rem",
                fontWeight: 700,
                fontSize: "0.86rem",
                cursor: isPending ? "wait" : "pointer",
              }}
            >
              {isPending ? "Aggiornamento..." : "✨ Inizializza / Ripristina 10+2 Scenari"}
            </button>
            <button
              type="button"
              onClick={handlePurgeAll}
              disabled={isPending}
              style={{
                background: "rgba(255,255,255,0.08)",
                color: "#fecaca",
                border: "1px solid rgba(248, 113, 113, 0.4)",
                borderRadius: "12px",
                padding: "0.7rem 1rem",
                fontWeight: 600,
                fontSize: "0.84rem",
                cursor: isPending ? "wait" : "pointer",
              }}
            >
              🧹 Pulisci Dati Demo
            </button>
          </div>
        </div>

        {/* Sicurezza & Isolamento Badges */}
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: "0.6rem",
            marginTop: "1.1rem",
            paddingTop: "1rem",
            borderTop: "1px solid rgba(255,255,255,0.1)",
          }}
        >
          {[
            "🛡️ Zero scritture su Supabase reale",
            "🔒 Google Calendar reale protetto (no push)",
            "📊 Statistiche & Cassa aziendale escluse",
            `📦 Scenari caricati: ${scenarios.length}/12 (${weddingStatics.length} Wedding · ${eventiStatics.length} Eventi · ${liveScenarios.length} Live)`,
          ].map((pill) => (
            <span
              key={pill}
              style={{
                fontSize: "0.76rem",
                background: "rgba(255,255,255,0.09)",
                padding: "0.3rem 0.7rem",
                borderRadius: "999px",
                color: "#f5f5f4",
                fontWeight: 500,
              }}
            >
              {pill}
            </span>
          ))}
        </div>
      </div>

      {statusBanner && (
        <div
          style={{
            marginBottom: "1.25rem",
            padding: "0.85rem 1.1rem",
            borderRadius: "12px",
            fontWeight: 600,
            fontSize: "0.88rem",
            background: statusBanner.kind === "ok" ? "#ecfdf5" : "#fef2f2",
            color: statusBanner.kind === "ok" ? "#065f46" : "#991b1b",
            border: `1px solid ${statusBanner.kind === "ok" ? "#a7f3d0" : "#fecaca"}`,
          }}
        >
          {statusBanner.text}
        </div>
      )}

      {scenarios.length === 0 ? (
        <div style={{ ...cardBase, textAlign: "center", padding: "3rem 1.5rem" }}>
          <h2 style={{ margin: "0 0 0.5rem 0", fontFamily: "serif", color: "#1e1b18" }}>
            Nessuno scenario Role Play caricato al momento
          </h2>
          <p style={{ margin: "0 0 1.25rem 0", color: "#57534e", fontSize: "0.92rem" }}>
            Clicca su <strong>Inizializza / Ripristina 10+2 Scenari</strong> in alto per creare subito i 10 clienti statici + 2 clienti Live in totale sicurezza.
          </p>
        </div>
      ) : (
        <>
          {/* Sezione Live Runner 1-Click */}
          <section style={{ marginBottom: "2rem" }}>
            <h2 style={{ margin: "0 0 0.85rem 0", fontSize: "1.2rem", fontFamily: "serif", color: "#1e1b18" }}>
              ⚡ Clienti Live Avanzabili 1-Clic (Simulatore in Diretta)
            </h2>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(460px, 1fr))", gap: "1rem" }}>
              {liveScenarios.map((sc) => (
                <div
                  key={sc.key}
                  style={{
                    ...cardBase,
                    borderColor: "#f59e0b",
                    background: "linear-gradient(180deg, #fffdf9 0%, #ffffff 100%)",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "0.75rem" }}>
                    <div>
                      <span
                        style={{
                          display: "inline-block",
                          fontSize: "0.72rem",
                          fontWeight: 800,
                          textTransform: "uppercase",
                          padding: "0.2rem 0.55rem",
                          borderRadius: "999px",
                          background: sc.track === "wedding" ? "#fef3c7" : "#e0f2fe",
                          color: sc.track === "wedding" ? "#92400e" : "#075985",
                        }}
                      >
                        {sc.badge}
                      </span>
                      <h3 style={{ margin: "0.45rem 0 0.2rem 0", fontSize: "1.12rem", color: "#1e1b18" }}>
                        {sc.title}
                      </h3>
                      <p style={{ margin: 0, fontSize: "0.83rem", color: "#57534e" }}>{sc.subtitle}</p>
                    </div>
                    <div style={{ textAlign: "right", fontSize: "0.78rem", color: "#44403c" }}>
                      <div><strong>Data:</strong> {sc.eventDateIso || "Visita in Villa"}</div>
                      <div><strong>Stage:</strong> {sc.stageLabel}</div>
                    </div>
                  </div>

                  {/* Stepper 1-5 Live */}
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem", marginTop: "0.9rem" }}>
                    {PHASE_STEPS.map((st) => {
                      const active = sc.phase === st.num;
                      return (
                        <button
                          key={st.num}
                          type="button"
                          disabled={isPending}
                          onClick={() => handleAdvancePhase(sc.track, st.num)}
                          title={st.label}
                          style={{
                            flex: "1 1 70px",
                            padding: "0.45rem 0.5rem",
                            borderRadius: "10px",
                            border: active ? "1px solid #d97706" : "1px solid #e7e5e4",
                            background: active ? "#d97706" : "#f5f5f4",
                            color: active ? "#ffffff" : "#292524",
                            fontWeight: active ? 800 : 600,
                            fontSize: "0.78rem",
                            cursor: isPending ? "wait" : "pointer",
                          }}
                        >
                          {st.short}
                        </button>
                      );
                    })}
                  </div>

                  {/* Stato Acconto '?' + Freeze -10gg + Dati Economici */}
                  <div
                    style={{
                      display: "flex",
                      flexWrap: "wrap",
                      gap: "0.5rem",
                      marginTop: "0.85rem",
                      fontSize: "0.78rem",
                    }}
                  >
                    <span
                      style={{
                        padding: "0.22rem 0.55rem",
                        borderRadius: "8px",
                        fontWeight: 700,
                        background: sc.hasQuestionMark ? "#fff7ed" : "#f0fdf4",
                        color: sc.hasQuestionMark ? "#c2410c" : "#166534",
                        border: `1px solid ${sc.hasQuestionMark ? "#fdba74" : "#bbf7d0"}`,
                      }}
                    >
                      {sc.hasQuestionMark
                        ? "? Data Fissata senza Acconto"
                        : sc.phase >= 3
                          ? "✓ Acconto Incassato — '?' Rimosso"
                          : "Appuntamento Pre-Contratto"}
                    </span>
                    <span
                      style={{
                        padding: "0.22rem 0.55rem",
                        borderRadius: "8px",
                        fontWeight: 700,
                        background: sc.freezeStatusLabel === "definitivo" || sc.freezeStatusLabel === "concluso" ? "#fef2f2" : "#f5f5f4",
                        color: sc.freezeStatusLabel === "definitivo" || sc.freezeStatusLabel === "concluso" ? "#991b1b" : "#44403c",
                      }}
                    >
                      Stato Finestra: {sc.freezeStatusLabel.toUpperCase()}
                    </span>
                    {sc.concordatoEuro > 0 && (
                      <span style={{ padding: "0.22rem 0.55rem", borderRadius: "8px", background: "#f5f5f4", color: "#1e1b18", fontWeight: 600 }}>
                        Concordato {euro(sc.concordatoEuro)} · Incassato {euro(sc.incassatoOfficialEuro)} · Residuo {euro(sc.residuoEuro)}
                        {sc.extraEuro > 0 ? ` · Extra ${euro(sc.extraEuro)}` : ""}
                      </span>
                    )}
                  </div>

                  <ScenarioLinks scenario={sc} />
                </div>
              ))}
            </div>
          </section>

          {/* Percorso A: 5 Fasi Matrimonio */}
          <section style={{ marginBottom: "2rem" }}>
            <h2 style={{ margin: "0 0 0.85rem 0", fontSize: "1.2rem", fontFamily: "serif", color: "#1e1b18" }}>
              💍 Percorso A — 5 Fasi Matrimonio (1° Acconto €1.500 + 2° Acconto €3.000 a -6 mesi + Saldo)
            </h2>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(360px, 1fr))", gap: "1rem" }}>
              {weddingStatics.map((sc) => (
                <div key={sc.key} style={cardBase}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem" }}>
                    <span
                      style={{
                        fontSize: "0.72rem",
                        fontWeight: 800,
                        padding: "0.2rem 0.55rem",
                        borderRadius: "999px",
                        background: "#fef3c7",
                        color: "#92400e",
                      }}
                    >
                      {sc.badge}
                    </span>
                    <span style={{ fontSize: "0.76rem", color: "#57534e", fontWeight: 600 }}>
                      {sc.eventDateIso || "Visita in Villa"}
                    </span>
                  </div>
                  <h3 style={{ margin: "0.5rem 0 0.25rem 0", fontSize: "1.05rem", color: "#1e1b18" }}>{sc.title}</h3>
                  <p style={{ margin: 0, fontSize: "0.82rem", color: "#57534e" }}>{sc.subtitle}</p>

                  <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem", marginTop: "0.65rem", fontSize: "0.75rem" }}>
                    {sc.hasQuestionMark && (
                      <span style={{ background: "#fff7ed", color: "#c2410c", border: "1px solid #fdba74", padding: "0.18rem 0.5rem", borderRadius: "6px", fontWeight: 700 }}>
                        ? Sfondo Arancione (Senza Acconto)
                      </span>
                    )}
                    {(sc.freezeStatusLabel === "definitivo" || sc.freezeStatusLabel === "concluso") && (
                      <span style={{ background: "#fef2f2", color: "#991b1b", border: "1px solid #fecaca", padding: "0.18rem 0.5rem", borderRadius: "6px", fontWeight: 700 }}>
                        🔒 Blocco -10gg ({sc.freezeStatusLabel.toUpperCase()})
                      </span>
                    )}
                    {sc.concordatoEuro > 0 && (
                      <span style={{ background: "#f5f5f4", color: "#292524", padding: "0.18rem 0.5rem", borderRadius: "6px", fontWeight: 600 }}>
                        {euro(sc.concordatoEuro)} · Inc. {euro(sc.incassatoOfficialEuro)} · Res. {euro(sc.residuoEuro)}
                        {sc.extraEuro > 0 ? ` · Extra ${euro(sc.extraEuro)}` : ""}
                      </span>
                    )}
                  </div>

                  <ScenarioLinks scenario={sc} />
                </div>
              ))}
            </div>
          </section>

          {/* Percorso B: 5 Fasi Battesimo / Evento Privato */}
          <section>
            <h2 style={{ margin: "0 0 0.85rem 0", fontSize: "1.2rem", fontFamily: "serif", color: "#1e1b18" }}>
              🕊️ Percorso B — 5 Fasi Battesimo &amp; Eventi Privati (Acconto Unico €1.000 + Saldo Finale)
            </h2>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(360px, 1fr))", gap: "1rem" }}>
              {eventiStatics.map((sc) => (
                <div key={sc.key} style={cardBase}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem" }}>
                    <span
                      style={{
                        fontSize: "0.72rem",
                        fontWeight: 800,
                        padding: "0.2rem 0.55rem",
                        borderRadius: "999px",
                        background: "#e0f2fe",
                        color: "#075985",
                      }}
                    >
                      {sc.badge}
                    </span>
                    <span style={{ fontSize: "0.76rem", color: "#57534e", fontWeight: 600 }}>
                      {sc.eventDateIso || "Visita in Sala Bianca"}
                    </span>
                  </div>
                  <h3 style={{ margin: "0.5rem 0 0.25rem 0", fontSize: "1.05rem", color: "#1e1b18" }}>{sc.title}</h3>
                  <p style={{ margin: 0, fontSize: "0.82rem", color: "#57534e" }}>{sc.subtitle}</p>

                  <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem", marginTop: "0.65rem", fontSize: "0.75rem" }}>
                    {sc.hasQuestionMark && (
                      <span style={{ background: "#fff7ed", color: "#c2410c", border: "1px solid #fdba74", padding: "0.18rem 0.5rem", borderRadius: "6px", fontWeight: 700 }}>
                        ? Sfondo Arancione (Senza Acconto)
                      </span>
                    )}
                    {(sc.freezeStatusLabel === "definitivo" || sc.freezeStatusLabel === "concluso") && (
                      <span style={{ background: "#fef2f2", color: "#991b1b", border: "1px solid #fecaca", padding: "0.18rem 0.5rem", borderRadius: "6px", fontWeight: 700 }}>
                        🔒 Blocco -10gg ({sc.freezeStatusLabel.toUpperCase()})
                      </span>
                    )}
                    {sc.concordatoEuro > 0 && (
                      <span style={{ background: "#f5f5f4", color: "#292524", padding: "0.18rem 0.5rem", borderRadius: "6px", fontWeight: 600 }}>
                        {euro(sc.concordatoEuro)} · Inc. {euro(sc.incassatoOfficialEuro)} · Res. {euro(sc.residuoEuro)}
                      </span>
                    )}
                  </div>

                  <ScenarioLinks scenario={sc} />
                </div>
              ))}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
