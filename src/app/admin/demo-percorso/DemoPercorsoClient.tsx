"use client";

import React, { useState, useTransition } from "react";
import type {
  DemoLiveTrack,
  DemoPhaseNumber,
  DemoScenarioSummary,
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
      {Boolean(scenario.quoteId) && (
        <a href={scenario.links.cassa} target="_blank" rel="noreferrer" style={btnStyle}>
          💶 Cassa
        </a>
      )}
      {scenario.phase === 1 && (
        <a
          href={scenario.links.segreteria}
          target="_blank"
          rel="noreferrer"
          style={{ ...btnStyle, background: "#ecfdf5", borderColor: "#10b981", color: "#065f46" }}
        >
          📱 Segreteria (iPad · Scheda Coppia)
        </a>
      )}
      {scenario.phase >= 4 && (
        <a
          href={scenario.links.planner}
          target="_blank"
          rel="noreferrer"
          style={{ ...btnStyle, background: "#f5f3ff", borderColor: "#8b5cf6", color: "#5b21b6" }}
        >
          🪄 Planner (Dossier Coppia)
        </a>
      )}
    </div>
  );
}

function PreventivoScenarioLinks({ scenario }: { scenario: DemoScenarioSummary }) {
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
      {scenario.links.calibraPreventivo && (
        <a
          href={scenario.links.calibraPreventivo}
          target="_blank"
          rel="noreferrer"
          style={{ ...btnStyle, background: "#fffbeb", borderColor: "#f59e0b", color: "#92400e" }}
        >
          🎯 Calibra Preventivo Definitivo
        </a>
      )}
      {scenario.links.propostaPubblica && (
        <a
          href={scenario.links.propostaPubblica}
          target="_blank"
          rel="noreferrer"
          style={{ ...btnStyle, background: "#fffbeb", borderColor: "#f59e0b", color: "#92400e" }}
        >
          📄 Apri Proposta Pubblica
        </a>
      )}
      {scenario.links.convertiContratto && (
        <a
          href={scenario.links.convertiContratto}
          target="_blank"
          rel="noreferrer"
          style={{ ...btnStyle, background: "#f0fdf4", borderColor: "#22c55e", color: "#166534" }}
        >
          ✍️ Converti in Contratto (sig)
        </a>
      )}
      <a href={scenario.links.registroPreventivi || "/admin/preventivi"} target="_blank" rel="noreferrer" style={btnStyle}>
        📋 Registro Preventivi
      </a>
      <a href={scenario.links.schedaCliente} target="_blank" rel="noreferrer" style={btnStyle}>
        🗂️ Scheda CRM
      </a>
    </div>
  );
}

const QUOTE_STATUS_BADGE: Record<string, { label: string; bg: string; color: string; border: string }> = {
  bozza_visita: { label: "BOZZA VISITA", bg: "#ffedd5", color: "#c2410c", border: "#fdba74" },
  inviato: { label: "INVIATO", bg: "#eff6ff", color: "#1d4ed8", border: "#93c5fd" },
  accettato: { label: "ACCETTATO", bg: "#ecfdf5", color: "#047857", border: "#6ee7b7" },
  convertito: { label: "CONVERTITO", bg: "#f3e8ff", color: "#6b21a8", border: "#d8b4fe" },
  firmato: { label: "FIRMATO", bg: "#f0fdf4", color: "#166534", border: "#86efac" },
};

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
  const preventiviStatics = scenarios
    .filter((s) => !s.isLive && s.track === "preventivi")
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
        text: "Pacchetto completo Percorsi A · B · C (10 Eventi + 3 Preventivi + 2 Live) inizializzato in locale/R2 con isolamento is_demo attivo.",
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

  const handleAdvancePhase = (track: DemoLiveTrack, phase: DemoPhaseNumber) => {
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
              Regia Demo Percorsi A · B · C · Ambientazione Isolata (is_demo)
            </div>
            <h1 style={{ margin: "0.35rem 0", fontSize: "1.75rem", fontFamily: "serif" }}>
              Ciclo Completo Cliente: Matrimonio, Eventi Privati &amp; Preventivi Autonomi
            </h1>
            <p style={{ margin: 0, color: "#d6d3d1", fontSize: "0.9rem", maxWidth: "780px" }}>
              10 clienti eventi (5 Matrimonio + 5 Battesimo/Evento), 2 clienti Live avanzabili con un clic e Percorso C dedicato ai Preventivi autonomi (Bozza Tablet → Inviato → Accettato → Contratto).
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
              {isPending ? "Aggiornamento..." : "✨ Inizializza / Ripristina Tutti gli Scenari (A·B·C)"}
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
            `📦 Scenari caricati: ${scenarios.length}/15 (${weddingStatics.length} Wedding · ${eventiStatics.length} Eventi · ${preventiviStatics.length} Preventivi · ${liveScenarios.length} Live)`,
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
            Clicca su <strong>Inizializza / Ripristina Tutti gli Scenari (A·B·C)</strong> in alto per creare subito i 10 clienti eventi + 3 preventivi autonomi + 2 clienti Live in totale sicurezza.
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
                          onClick={() => handleAdvancePhase(sc.track as DemoLiveTrack, st.num)}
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
          <section style={{ marginBottom: "2.25rem" }}>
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

          {/* Percorso C: Preventivi Autonomi (Stand-Alone) */}
          <section
            style={{
              background: "linear-gradient(180deg, #f8faf9 0%, #f1f5f3 100%)",
              border: "1px solid #bbf7d0",
              borderRadius: "20px",
              padding: "1.4rem 1.5rem",
            }}
          >
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                justifyContent: "space-between",
                alignItems: "flex-start",
                gap: "1rem",
                marginBottom: "1rem",
              }}
            >
              <div>
                <h2 style={{ margin: "0 0 0.3rem 0", fontSize: "1.2rem", fontFamily: "serif", color: "#1e1b18" }}>
                  📋 Percorso C — Preventivi Autonomi (Stand-Alone, slegati dagli Eventi)
                </h2>
                <p style={{ margin: 0, fontSize: "0.86rem", color: "#44403c", maxWidth: "720px" }}>
                  I preventivi viaggiano anche da soli, senza bloccare date sul Calendario né creare eventi: prova in autonomia Bozza Tablet, Proposta Listino 2026, Accettazione Live e Conversione in Contratto con sig.
                </p>
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
                <a
                  href="/admin/preventivi/nuovo"
                  target="_blank"
                  rel="noreferrer"
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "0.35rem",
                    padding: "0.55rem 0.9rem",
                    borderRadius: "10px",
                    fontSize: "0.8rem",
                    fontWeight: 700,
                    textDecoration: "none",
                    background: "linear-gradient(135deg, #059669 0%, #047857 100%)",
                    color: "#ffffff",
                  }}
                >
                  ➕ Crea Nuovo Preventivo (Listino 2026)
                </a>
                <a
                  href="/admin/preventivi"
                  target="_blank"
                  rel="noreferrer"
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "0.35rem",
                    padding: "0.55rem 0.9rem",
                    borderRadius: "10px",
                    fontSize: "0.8rem",
                    fontWeight: 700,
                    textDecoration: "none",
                    background: "#ffffff",
                    color: "#065f46",
                    border: "1px solid #6ee7b7",
                  }}
                >
                  📋 Apri Registro Preventivi
                </a>
              </div>
            </div>

            {preventiviStatics.length === 0 ? (
              <div style={{ ...cardBase, textAlign: "center", padding: "1.6rem 1.2rem", borderStyle: "dashed", borderColor: "#6ee7b7" }}>
                <p style={{ margin: 0, fontSize: "0.88rem", color: "#44403c" }}>
                  I 3 preventivi autonomi di Percorso C non sono ancora stati caricati nello snapshot locale/R2. Clicca su{" "}
                  <strong>Inizializza / Ripristina Tutti gli Scenari (A·B·C)</strong> in alto per attivarli subito.
                </p>
              </div>
            ) : (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))", gap: "1rem" }}>
                {preventiviStatics.map((sc) => {
                  const stKey = String(sc.quoteStatus || "inviato").toLowerCase();
                  const stBadge = QUOTE_STATUS_BADGE[stKey] || {
                    label: stKey.replace(/_/g, " ").toUpperCase(),
                    bg: "#f5f5f4",
                    color: "#44403c",
                    border: "#d6d3d1",
                  };
                  return (
                    <div
                      key={sc.key}
                      style={{
                        ...cardBase,
                        borderColor: "#a7f3d0",
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
                        <span
                          style={{
                            fontSize: "0.72rem",
                            fontWeight: 800,
                            padding: "0.2rem 0.55rem",
                            borderRadius: "999px",
                            background: "#ecfdf5",
                            color: "#065f46",
                            border: "1px solid #a7f3d0",
                          }}
                        >
                          {sc.badge}
                        </span>
                        <span
                          style={{
                            fontSize: "0.7rem",
                            fontWeight: 800,
                            padding: "0.18rem 0.5rem",
                            borderRadius: "999px",
                            background: stBadge.bg,
                            color: stBadge.color,
                            border: `1px solid ${stBadge.border}`,
                          }}
                        >
                          {stBadge.label}
                        </span>
                      </div>

                      <h3 style={{ margin: "0.5rem 0 0.25rem 0", fontSize: "1.05rem", color: "#1e1b18" }}>{sc.title}</h3>
                      <p style={{ margin: 0, fontSize: "0.82rem", color: "#57534e" }}>{sc.subtitle}</p>

                      <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem", marginTop: "0.65rem", fontSize: "0.75rem" }}>
                        <span style={{ background: "#f5f5f4", color: "#292524", padding: "0.18rem 0.5rem", borderRadius: "6px", fontWeight: 600 }}>
                          {sc.concordatoEuro > 0
                            ? `${euro(sc.concordatoEuro)} netto IVA`
                            : "€ 0 · Zero prezzi allo staff"}
                        </span>
                        {sc.eventSubType && (
                          <span style={{ background: "#f5f5f4", color: "#57534e", padding: "0.18rem 0.5rem", borderRadius: "6px", fontWeight: 600 }}>
                            {sc.eventSubType}
                          </span>
                        )}
                        {sc.eventDateIso && (
                          <span style={{ background: "#f5f5f4", color: "#57534e", padding: "0.18rem 0.5rem", borderRadius: "6px", fontWeight: 500 }}>
                            Data indicativa: {sc.eventDateIso}
                          </span>
                        )}
                      </div>

                      <PreventivoScenarioLinks scenario={sc} />
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
