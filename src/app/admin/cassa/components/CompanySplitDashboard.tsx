"use client";

import React from "react";
import { formatEuro } from "@/lib/contractPayments";

export interface CompanySplitDashboardProps {
  scope: "evento" | "globale";
  ssSpCents: number;
  iovSpCents: number;
  totSpCents: number;
  ssIncCents: number;
  iovIncCents: number;
  totIncCents: number;
  ssResCents: number;
  iovResCents: number;
  totResCents: number;
}

export default function CompanySplitDashboard({
  scope,
  ssSpCents,
  iovSpCents,
  totSpCents,
  ssIncCents,
  iovIncCents,
  totIncCents,
  ssResCents,
  iovResCents,
  totResCents,
}: CompanySplitDashboardProps) {
  const ssPct = totSpCents > 0 ? Math.round((ssSpCents / totSpCents) * 100) : 0;
  const iovPct = totSpCents > 0 ? 100 - ssPct : 0;

  const totCollectedPct =
    totSpCents > 0
      ? Math.min(100, Math.round((totIncCents / totSpCents) * 100))
      : totIncCents > 0
      ? 100
      : 0;
  const ssCollectedPct =
    ssSpCents > 0
      ? Math.min(100, Math.round((ssIncCents / ssSpCents) * 100))
      : ssIncCents > 0
      ? 100
      : 0;
  const iovCollectedPct =
    iovSpCents > 0
      ? Math.min(100, Math.round((iovIncCents / iovSpCents) * 100))
      : iovIncCents > 0
      ? 100
      : 0;

  const ssExcessCents = Math.max(0, ssIncCents - ssSpCents);
  const iovExcessCents = Math.max(0, iovIncCents - iovSpCents);

  const transfer =
    ssExcessCents > 0
      ? {
          from: "Santo Stefano S.r.l.",
          to: "Iovino Banqueting S.r.l.",
          amountCents: ssExcessCents,
          fromBg: "#fff7ed",
          fromColor: "#c2410c",
          toBg: "#f0fdf4",
          toColor: "#15803d",
        }
      : iovExcessCents > 0
      ? {
          from: "Iovino Banqueting S.r.l.",
          to: "Santo Stefano S.r.l.",
          amountCents: iovExcessCents,
          fromBg: "#f0fdf4",
          fromColor: "#15803d",
          toBg: "#fff7ed",
          toColor: "#c2410c",
        }
      : null;

  const numStyle: React.CSSProperties = {
    fontVariantNumeric: "tabular-nums",
    whiteSpace: "nowrap",
  };

  return (
    <div className="tda-cassa-split-wrap">
      {/* 1. QUADRO ESECUTIVO + BARRA SPLIT PROPORZIONALE */}
      <section className="tda-cassa-split-hero">
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-start",
            flexWrap: "wrap",
            gap: "0.75rem",
            marginBottom: "1rem",
          }}
        >
          <div>
            <span
              style={{
                fontSize: "0.72rem",
                textTransform: "uppercase",
                letterSpacing: "1.4px",
                fontWeight: 800,
                color: "#78716c",
                display: "block",
              }}
            >
              {scope === "evento"
                ? "CONTABILITÀ UFFICIALE · SINGOLO EVENTO"
                : "CONTABILITÀ UFFICIALE · TUTTI GLI EVENTI REALI"}
            </span>
            <h3
              style={{
                margin: "0.2rem 0 0 0",
                color: "#1e1b18",
                fontSize: "1.25rem",
                lineHeight: 1.25,
              }}
            >
              {scope === "evento"
                ? "Quadro Economico & Split Societario Evento"
                : "Quadro Economico & Split Societario Consolidato (Solo Eventi Reali)"}
            </h3>
          </div>
          <span
            style={{
              padding: "0.3rem 0.75rem",
              borderRadius: "999px",
              background: "#f3efe9",
              color: "#57534e",
              fontSize: "0.76rem",
              fontWeight: 800,
              whiteSpace: "nowrap",
            }}
          >
            Incassato complessivo: {totCollectedPct}%
          </span>
        </div>

        <div className="tda-cassa-kpi-3">
          <div className="tda-cassa-kpi-chip" style={{ borderColor: "#e5e0d8", background: "#fcfbf9" }}>
            <span className="tda-cassa-kpi-label" style={{ color: "#57534e" }}>
              Totale Contratto Ufficiale
            </span>
            <strong className="tda-cassa-kpi-value" style={{ color: "#1e1b18", ...numStyle }}>
              {formatEuro(totSpCents / 100)}
            </strong>
          </div>

          <div className="tda-cassa-kpi-chip" style={{ borderColor: "#bbf7d0", background: "#f0fdf4" }}>
            <span className="tda-cassa-kpi-label" style={{ color: "#166534" }}>
              Totale Già Incassato ({totCollectedPct}%)
            </span>
            <strong className="tda-cassa-kpi-value" style={{ color: "#15803d", ...numStyle }}>
              {formatEuro(totIncCents / 100)}
            </strong>
          </div>

          <div
            className="tda-cassa-kpi-chip"
            style={{
              borderColor: totResCents > 0 ? "#bfdbfe" : "#bbf7d0",
              background: totResCents > 0 ? "#eff6ff" : "#f0fdf4",
            }}
          >
            <span
              className="tda-cassa-kpi-label"
              style={{ color: totResCents > 0 ? "#1e40af" : "#166534" }}
            >
              Ancora da Incassare
            </span>
            <strong
              className="tda-cassa-kpi-value"
              style={{ color: totResCents > 0 ? "#1d4ed8" : "#15803d", ...numStyle }}
            >
              {formatEuro(totResCents / 100)}
            </strong>
          </div>
        </div>

        {/* Barra proporzionale Santo Stefano vs Iovino */}
        <div style={{ marginTop: "1.15rem" }}>
          <div
            className="tda-cassa-ratio-bar"
            role="img"
            aria-label={`Ripartizione contrattuale: Santo Stefano S.r.l. ${ssPct}%, Iovino Banqueting S.r.l. ${iovPct}%`}
          >
            <div
              style={{
                width: `${ssPct}%`,
                background: "linear-gradient(90deg, #ea580c 0%, #f97316 100%)",
                transition: "width 0.3s ease",
              }}
            />
            <div
              style={{
                width: `${iovPct}%`,
                background: "linear-gradient(90deg, #16a34a 0%, #22c55e 100%)",
                transition: "width 0.3s ease",
              }}
            />
          </div>

          <div className="tda-cassa-ratio-legend">
            <div style={{ display: "flex", alignItems: "center", gap: "0.45rem", minWidth: 0 }}>
              <span
                aria-hidden="true"
                style={{
                  width: "10px",
                  height: "10px",
                  borderRadius: "999px",
                  background: "#ea580c",
                  flexShrink: 0,
                }}
              />
              <span style={{ fontSize: "0.84rem", color: "#44403c", lineHeight: 1.35 }}>
                <strong style={{ color: "#c2410c" }}>Santo Stefano S.r.l.</strong> (Location · IVA 22%):{" "}
                <strong style={numStyle}>
                  {ssPct}% · {formatEuro(ssSpCents / 100)}
                </strong>
              </span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: "0.45rem", minWidth: 0 }}>
              <span
                aria-hidden="true"
                style={{
                  width: "10px",
                  height: "10px",
                  borderRadius: "999px",
                  background: "#16a34a",
                  flexShrink: 0,
                }}
              />
              <span style={{ fontSize: "0.84rem", color: "#44403c", lineHeight: 1.35 }}>
                <strong style={{ color: "#15803d" }}>Iovino Banqueting S.r.l.</strong> (Ristorazione · IVA 10%):{" "}
                <strong style={numStyle}>
                  {iovPct}% · {formatEuro(iovSpCents / 100)}
                </strong>
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* 2. DUE CARD SOCIETARIE DISTINTE FIANCO A FIANCO */}
      <div className="tda-cassa-company-grid">
        {/* SANTO STEFANO S.R.L. */}
        <article className="tda-cassa-company-card" style={{ borderColor: "#fed7aa" }}>
          <div className="tda-cassa-company-head" style={{ background: "#fff7ed", borderBottom: "1px solid #fed7aa" }}>
            <div style={{ minWidth: 0 }}>
              <span
                style={{
                  fontSize: "0.7rem",
                  textTransform: "uppercase",
                  letterSpacing: "0.9px",
                  fontWeight: 800,
                  color: "#c2410c",
                  display: "block",
                }}
              >
                🏛️ LOCATION &amp; STRUTTURA · IVA 22%
              </span>
              <h4 style={{ margin: "0.2rem 0 0 0", color: "#1e1b18", fontSize: "1.22rem" }}>
                Santo Stefano S.r.l.
              </h4>
            </div>
            <span
              style={{
                padding: "0.3rem 0.7rem",
                borderRadius: "999px",
                background: "#ffedd5",
                border: "1px solid #fdba74",
                color: "#9a3412",
                fontWeight: 800,
                fontSize: "0.78rem",
                whiteSpace: "nowrap",
                flexShrink: 0,
              }}
            >
              {ssPct}% del contratto
            </span>
          </div>

          <div className="tda-cassa-company-body">
            <div className="tda-cassa-metric-row">
              <span className="tda-cassa-metric-label">Spettanza contrattuale</span>
              <strong style={{ fontSize: "1.28rem", fontWeight: 800, color: "#c2410c", ...numStyle }}>
                {formatEuro(ssSpCents / 100)}
              </strong>
            </div>

            <div className="tda-cassa-metric-row">
              <span className="tda-cassa-metric-label">Incassato su c/c Santo Stefano</span>
              <strong style={{ fontSize: "1.05rem", fontWeight: 800, color: "#15803d", ...numStyle }}>
                {formatEuro(ssIncCents / 100)}
              </strong>
            </div>

            <div className="tda-cassa-metric-row" style={{ borderBottom: "none", paddingBottom: 0 }}>
              <span className="tda-cassa-metric-label">
                {ssExcessCents > 0 ? "Eccedenza incassata oltre spettanza" : "Residuo da incassare"}
              </span>
              <strong
                style={{
                  fontSize: "1.05rem",
                  fontWeight: 800,
                  color: ssExcessCents > 0 ? "#b45309" : ssResCents > 0 ? "#1d4ed8" : "#15803d",
                  ...numStyle,
                }}
              >
                {ssExcessCents > 0
                  ? `+${formatEuro(ssExcessCents / 100)}`
                  : formatEuro(ssResCents / 100)}
              </strong>
            </div>

            <div style={{ marginTop: "0.95rem" }}>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.76rem", fontWeight: 700, color: "#78716c", marginBottom: "0.35rem" }}>
                <span>Avanzamento incasso</span>
                <span style={{ color: "#c2410c", ...numStyle }}>Incassato: {ssCollectedPct}% della spettanza</span>
              </div>
              <div style={{ height: "10px", borderRadius: "999px", background: "#ffedd5", overflow: "hidden" }}>
                <div
                  style={{
                    width: `${ssCollectedPct}%`,
                    height: "100%",
                    borderRadius: "999px",
                    background: "linear-gradient(90deg, #ea580c 0%, #fb923c 100%)",
                    transition: "width 0.3s ease",
                  }}
                />
              </div>
            </div>
          </div>
        </article>

        {/* IOVINO BANQUETING S.R.L. */}
        <article className="tda-cassa-company-card" style={{ borderColor: "#bbf7d0" }}>
          <div className="tda-cassa-company-head" style={{ background: "#f0fdf4", borderBottom: "1px solid #bbf7d0" }}>
            <div style={{ minWidth: 0 }}>
              <span
                style={{
                  fontSize: "0.7rem",
                  textTransform: "uppercase",
                  letterSpacing: "0.9px",
                  fontWeight: 800,
                  color: "#15803d",
                  display: "block",
                }}
              >
                🍽️ RISTORAZIONE &amp; CUCINA · IVA 10%
              </span>
              <h4 style={{ margin: "0.2rem 0 0 0", color: "#1e1b18", fontSize: "1.22rem" }}>
                Iovino Banqueting S.r.l.
              </h4>
            </div>
            <span
              style={{
                padding: "0.3rem 0.7rem",
                borderRadius: "999px",
                background: "#dcfce7",
                border: "1px solid #86efac",
                color: "#166534",
                fontWeight: 800,
                fontSize: "0.78rem",
                whiteSpace: "nowrap",
                flexShrink: 0,
              }}
            >
              {iovPct}% del contratto
            </span>
          </div>

          <div className="tda-cassa-company-body">
            <div className="tda-cassa-metric-row">
              <span className="tda-cassa-metric-label">Spettanza contrattuale</span>
              <strong style={{ fontSize: "1.28rem", fontWeight: 800, color: "#15803d", ...numStyle }}>
                {formatEuro(iovSpCents / 100)}
              </strong>
            </div>

            <div className="tda-cassa-metric-row">
              <span className="tda-cassa-metric-label">Incassato su c/c Iovino</span>
              <strong style={{ fontSize: "1.05rem", fontWeight: 800, color: "#15803d", ...numStyle }}>
                {formatEuro(iovIncCents / 100)}
              </strong>
            </div>

            <div className="tda-cassa-metric-row" style={{ borderBottom: "none", paddingBottom: 0 }}>
              <span className="tda-cassa-metric-label">
                {iovExcessCents > 0 ? "Eccedenza incassata oltre spettanza" : "Residuo da incassare"}
              </span>
              <strong
                style={{
                  fontSize: "1.05rem",
                  fontWeight: 800,
                  color: iovExcessCents > 0 ? "#b45309" : iovResCents > 0 ? "#1d4ed8" : "#15803d",
                  ...numStyle,
                }}
              >
                {iovExcessCents > 0
                  ? `+${formatEuro(iovExcessCents / 100)}`
                  : formatEuro(iovResCents / 100)}
              </strong>
            </div>

            <div style={{ marginTop: "0.95rem" }}>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.76rem", fontWeight: 700, color: "#78716c", marginBottom: "0.35rem" }}>
                <span>Avanzamento incasso</span>
                <span style={{ color: "#15803d", ...numStyle }}>Incassato: {iovCollectedPct}% della spettanza</span>
              </div>
              <div style={{ height: "10px", borderRadius: "999px", background: "#dcfce7", overflow: "hidden" }}>
                <div
                  style={{
                    width: `${iovCollectedPct}%`,
                    height: "100%",
                    borderRadius: "999px",
                    background: "linear-gradient(90deg, #16a34a 0%, #4ade80 100%)",
                    transition: "width 0.3s ease",
                  }}
                />
              </div>
            </div>
          </div>
        </article>
      </div>

      {/* 3. CONGUAGLIO INTER-SOCIETARIO REALE */}
      <section className="tda-cassa-conguaglio">
        <div style={{ minWidth: 0, flex: "1 1 320px" }}>
          <span
            style={{
              fontSize: "0.72rem",
              textTransform: "uppercase",
              letterSpacing: "1.6px",
              color: "#f59e0b",
              fontWeight: 800,
              display: "block",
            }}
          >
            {scope === "evento"
              ? "CONGUAGLIO INTER-SOCIETARIO REALE · QUESTO EVENTO"
              : "CONGUAGLIO INTER-SOCIETARIO REALE · CONSOLIDATO"}
          </span>

          {transfer ? (
            <>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: "0.5rem",
                  marginTop: "0.55rem",
                }}
              >
                <span
                  style={{
                    padding: "0.3rem 0.75rem",
                    borderRadius: "999px",
                    background: transfer.fromBg,
                    color: transfer.fromColor,
                    fontWeight: 800,
                    fontSize: "0.84rem",
                  }}
                >
                  {transfer.from}
                </span>
                <span style={{ color: "#f59e0b", fontWeight: 900, fontSize: "0.95rem" }} aria-hidden="true">
                  ──▶
                </span>
                <span
                  style={{
                    padding: "0.3rem 0.75rem",
                    borderRadius: "999px",
                    background: transfer.toBg,
                    color: transfer.toColor,
                    fontWeight: 800,
                    fontSize: "0.84rem",
                  }}
                >
                  {transfer.to}
                </span>
              </div>
              <p style={{ margin: "0.45rem 0 0 0", fontSize: "0.86rem", color: "#d6d3d1", lineHeight: 1.45 }}>
                {transfer.from} ha incassato oltre la propria spettanza contrattuale: giroconto inter-societario consigliato a favore di {transfer.to}.
              </p>
            </>
          ) : totResCents === 0 && totSpCents > 0 ? (
            <>
              <h4 style={{ margin: "0.35rem 0 0.25rem 0", fontSize: "1.18rem", color: "#ffffff" }}>
                ✅ Pareggio Perfetto
              </h4>
              <p style={{ margin: 0, fontSize: "0.86rem", color: "#d6d3d1", lineHeight: 1.45 }}>
                Entrambe le società hanno incassato esattamente la propria spettanza contrattuale.
              </p>
            </>
          ) : (
            <>
              <h4 style={{ margin: "0.35rem 0 0.25rem 0", fontSize: "1.15rem", color: "#ffffff" }}>
                ✅ Nessun giroconto inter-societario dovuto al momento
              </h4>
              <p style={{ margin: 0, fontSize: "0.86rem", color: "#d6d3d1", lineHeight: 1.45 }}>
                Gli incassi ricevuti finora rientrano nelle rispettive spettanze. Restano da incassare dal cliente:{" "}
                <strong style={{ color: "#fdba74", ...numStyle }}>
                  Santo Stefano ({formatEuro(ssResCents / 100)})
                </strong>{" "}
                e{" "}
                <strong style={{ color: "#86efac", ...numStyle }}>
                  Iovino Banqueting ({formatEuro(iovResCents / 100)})
                </strong>
                .
              </p>
            </>
          )}
        </div>

        <div style={{ textAlign: "right", flexShrink: 0 }}>
          <span
            style={{
              fontSize: "0.7rem",
              color: "#a8a29e",
              textTransform: "uppercase",
              letterSpacing: "1px",
              display: "block",
            }}
          >
            Giroconto Dovuto
          </span>
          <strong
            style={{
              fontSize: "1.85rem",
              fontWeight: 800,
              color: transfer ? "#fb923c" : "#4ade80",
              ...numStyle,
            }}
          >
            {formatEuro((transfer ? transfer.amountCents : 0) / 100)}
          </strong>
        </div>
      </section>
    </div>
  );
}
