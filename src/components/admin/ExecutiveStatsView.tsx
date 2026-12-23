"use client";

import React, { useMemo, useState } from "react";
import {
  computeCategoryMix,
  computeExecutiveSummary,
  type RealStatisticsBundle,
} from "@/lib/statisticheEngine";

interface ExecutiveStatsViewProps {
  bundle: RealStatisticsBundle;
  onOpenEventsFilter: (opts: {
    year?: number | "all";
    category?: string;
    location?: string;
  }) => void;
}

export default function ExecutiveStatsView({
  bundle,
  onOpenEventsFilter,
}: ExecutiveStatsViewProps) {
  const summary = useMemo(() => computeExecutiveSummary(bundle), [bundle]);

  const [chartMetric, setChartMetric] = useState<"wedding" | "all">("wedding");
  const [chartLocation, setChartLocation] = useState<"all" | "tda" | "pagodina">("all");
  const [selectedYearFocus, setSelectedYearFocus] = useState<number | "all">(summary.currentYear);
  const [mixYear, setMixYear] = useState<number | "all">(summary.currentYear);
  const [hoveredMonthIdx, setHoveredMonthIdx] = useState<number>(5); // Giugno di default

  const availableYearsDesc = useMemo(
    () => [...bundle.anniDisponibili].sort((a, b) => b - a),
    [bundle.anniDisponibili]
  );

  const selectAnalysisYear = (yr: number | "all") => {
    setSelectedYearFocus(yr);
    setMixYear(yr);
  };

  // Serie annuale filtrata per metrica e sede
  const seriesData = useMemo(() => {
    const pts = summary.yearlySeries.map((y) => {
      const src =
        chartLocation === "tda"
          ? y.tda
          : chartLocation === "pagodina"
            ? y.pagodina
            : y;
      const total = chartMetric === "wedding" ? src.weddingTotal : src.total;
      const confirmed = chartMetric === "wedding" ? src.weddingConfirmed : src.confirmed;
      const options = chartMetric === "wedding" ? src.weddingOptions : src.options;
      return {
        year: y.year,
        isCurrent: y.isCurrent,
        isFuture: y.isFuture,
        total,
        confirmed,
        options,
      };
    });

    // Calcola delta YoY su tutti gli anni storici consecutivi con dati
    const minBaseline = 2013;
    return pts.map((p, idx) => {
      const prev = idx > 0 ? pts[idx - 1] : null;
      let yoyPct: number | null = null;
      if (
        prev &&
        !p.isFuture &&
        p.year === prev.year + 1 &&
        prev.year >= minBaseline &&
        prev.total > 0
      ) {
        yoyPct = Math.round(((p.total - prev.total) / prev.total) * 1000) / 10;
      }
      return { ...p, yoyPct };
    });
  }, [summary.yearlySeries, chartMetric, chartLocation]);

  const maxBarVal = useMemo(
    () => Math.max(...seriesData.map((d) => d.total), 10),
    [seriesData]
  );

  const focusedPoint =
    selectedYearFocus === "all"
      ? seriesData.find((d) => d.isCurrent) || seriesData[seriesData.length - 1]
      : seriesData.find((d) => d.year === selectedYearFocus) ||
        seriesData.find((d) => d.isCurrent) ||
        seriesData[seriesData.length - 1];

  // Dati dinamici KPI in base all'anno selezionato (oppure cumulativo se "all")
  const kpiStats = useMemo(() => {
    const isAll = selectedYearFocus === "all";
    const yearNum = isAll ? summary.currentYear : selectedYearFocus;
    const prevYr = yearNum - 1;
    const nextYr = yearNum + 1;

    const ptCur = summary.yearlySeries.find((y) => y.year === yearNum);
    const ptPrev = summary.yearlySeries.find((y) => y.year === prevYr);
    const ptNext = summary.yearlySeries.find((y) => y.year === nextYr);
    const beyondPts = summary.yearlySeries.filter((y) => y.year > nextYr);

    const wedCur = isAll
      ? summary.yearlySeries.reduce((s, y) => s + y.weddingTotal, 0)
      : ptCur?.weddingTotal || 0;
    const wedCurConf = isAll
      ? summary.yearlySeries.reduce((s, y) => s + y.weddingConfirmed, 0)
      : ptCur?.weddingConfirmed || 0;
    const wedCurOpt = isAll
      ? summary.yearlySeries.reduce((s, y) => s + y.weddingOptions, 0)
      : ptCur?.weddingOptions || 0;
    const wedPrev = ptPrev?.weddingTotal || 0;
    const wedDelta = wedCur - wedPrev;
    const wedDeltaPct = !isAll && wedPrev > 0 ? Math.round((wedDelta / wedPrev) * 1000) / 10 : null;

    const evtCur = isAll
      ? summary.yearlySeries.reduce((s, y) => s + y.total, 0)
      : ptCur?.total || 0;
    const evtPrev = ptPrev?.total || 0;
    const evtDelta = evtCur - evtPrev;
    const evtDeltaPct = !isAll && evtPrev > 0 ? Math.round((evtDelta / evtPrev) * 1000) / 10 : null;
    const tdaCur = isAll
      ? summary.yearlySeries.reduce((s, y) => s + y.tda.total, 0)
      : ptCur?.tda.total || 0;
    const pagCur = isAll
      ? summary.yearlySeries.reduce((s, y) => s + y.pagodina.total, 0)
      : ptCur?.pagodina.total || 0;

    const nextWed = ptNext?.weddingTotal || 0;
    const nextWedConf = ptNext?.weddingConfirmed || 0;
    const nextWedOpt = ptNext?.weddingOptions || 0;
    const beyondWed = beyondPts.reduce((s, y) => s + y.weddingTotal, 0);
    const nextAll = ptNext?.total || 0;
    const futureAll = nextAll + beyondPts.reduce((s, y) => s + y.total, 0);
    const nextPct = !isAll && wedCur > 0 ? Math.round((nextWed / wedCur) * 1000) / 10 : null;

    return {
      isAll,
      yearNum,
      prevYr,
      nextYr,
      wedCur,
      wedCurConf,
      wedCurOpt,
      wedPrev,
      wedDelta,
      wedDeltaPct,
      evtCur,
      evtPrev,
      evtDelta,
      evtDeltaPct,
      tdaCur,
      pagCur,
      nextWed,
      nextWedConf,
      nextWedOpt,
      beyondWed,
      futureAll,
      nextPct,
    };
  }, [selectedYearFocus, summary]);

  // Dati Donut Tipologie
  const categoryMix = useMemo(
    () => computeCategoryMix(bundle.events, mixYear, chartLocation),
    [bundle.events, mixYear, chartLocation]
  );

  // Calcolo archi Donut SVG (circonferenza = 2 * PI * 68)
  const donutSegments = useMemo(() => {
    const radius = 68;
    const circumference = 2 * Math.PI * radius;
    let cumulativeOffset = 0;
    return categoryMix.slices.map((sl) => {
      const fraction = categoryMix.total > 0 ? sl.count / categoryMix.total : 0;
      const dashLength = fraction * circumference;
      const seg = {
        ...sl,
        radius,
        circumference,
        dashArray: `${Math.max(0, dashLength)} ${circumference}`,
        dashOffset: -cumulativeOffset,
      };
      cumulativeOffset += dashLength;
      return seg;
    });
  }, [categoryMix]);

  // Dati Curva Ritmo Mensile 3 Anni (Prev vs Current vs Next)
  const paceMonths = summary.monthlyPace.months;
  const maxPaceVal = useMemo(() => {
    const vals = paceMonths.flatMap((m) =>
      chartMetric === "wedding"
        ? [m.prevWedding, m.currWedding, m.nextWedding]
        : [m.prevTotal, m.currTotal, m.nextTotal]
    );
    return Math.max(...vals, 5);
  }, [paceMonths, chartMetric]);

  const focusedMonth = paceMonths[hoveredMonthIdx] || paceMonths[5];

  const renderTrendPill = (delta: number, deltaPct: number | null, prevYear: number) => {
    const isUp = delta > 0;
    const isDown = delta < 0;
    const bg = isUp ? "#dcfce7" : isDown ? "#fee2e2" : "#f1f5f9";
    const color = isUp ? "#166534" : isDown ? "#b91c1c" : "#475569";
    const arrow = isUp ? "▲" : isDown ? "▼" : "●";
    const label = isUp ? "IN CRESCITA" : isDown ? "IN CALO" : "STABILE";
    return (
      <span
        title={`${label} vs ${prevYear}`}
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: "0.3rem",
          padding: "0.24rem 0.58rem",
          borderRadius: "999px",
          background: bg,
          color,
          fontSize: "0.72rem",
          fontWeight: 800,
          marginTop: 0,
          whiteSpace: "nowrap",
          width: "fit-content",
          maxWidth: "100%",
        }}
      >
        {arrow} {delta >= 0 ? `+${delta}` : delta}
        {deltaPct !== null ? ` (${deltaPct >= 0 ? "+" : ""}${deltaPct}%)` : ""} vs {prevYear}
      </span>
    );
  };

  // Coordinate SVG Chart 1 (Yearly Bar + Trend Line — scala dinamica per 2013..2028)
  const barSvgW = Math.max(680, seriesData.length * 64 + 80);
  const barSvgH = 315;
  const barPadLeft = 42;
  const barPadRight = 24;
  const barPadTop = 44;
  const barPadBottom = 52;
  const plotW = barSvgW - barPadLeft - barPadRight;
  const plotH = barSvgH - barPadTop - barPadBottom;
  const colSlotW = seriesData.length > 0 ? plotW / seriesData.length : plotW;
  const barWidth = Math.min(54, Math.max(26, colSlotW * 0.56));
  const futureStartIdx = seriesData.findIndex((d) => d.isFuture);
  const niceMaxBar = Math.ceil(maxBarVal / 10) * 10 || 10;

  // Coordinate SVG Chart 3 (Monthly Pace 3-Year Curves)
  const lineSvgW = 940;
  const lineSvgH = 265;
  const linePadL = 42;
  const linePadR = 26;
  const linePadT = 26;
  const linePadB = 38;
  const linePlotW = lineSvgW - linePadL - linePadR;
  const linePlotH = lineSvgH - linePadT - linePadB;
  const niceMaxPace = Math.ceil(maxPaceVal / 5) * 5 || 5;

  const paceX = (idx: number) => linePadL + (idx / 11) * linePlotW;
  const paceY = (val: number) =>
    linePadT + linePlotH - (Math.max(0, val) / niceMaxPace) * linePlotH;

  const buildPolyline = (getter: (m: (typeof paceMonths)[number]) => number) =>
    paceMonths.map((m, idx) => `${paceX(idx).toFixed(1)},${paceY(getter(m)).toFixed(1)}`).join(" ");

  const currAreaPath = (() => {
    const getter = (m: (typeof paceMonths)[number]) =>
      chartMetric === "wedding" ? m.currWedding : m.currTotal;
    const first = `${paceX(0).toFixed(1)},${(linePadT + linePlotH).toFixed(1)}`;
    const pts = paceMonths
      .map((m, idx) => `${paceX(idx).toFixed(1)},${paceY(getter(m)).toFixed(1)}`)
      .join(" L ");
    const last = `${paceX(11).toFixed(1)},${(linePadT + linePlotH).toFixed(1)}`;
    return `M ${first} L ${pts} L ${last} Z`;
  })();

  const futurePct = Math.min(100, Math.round(kpiStats.nextPct || 0));

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1.4rem" }}>
      {/* SELETTORE ANNO GLOBALE (AGGIORNA KPI, DONUT E GRAFICO STORICO) */}
      <div
        style={{
          background: "#ffffff",
          borderRadius: "14px",
          border: "1px solid #e7e1d6",
          padding: "0.75rem 1rem",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "0.65rem",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "0.45rem", flexWrap: "wrap" }}>
          <span style={{ fontSize: "0.76rem", fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.06em", color: "#57534e" }}>
            📅 Anno in Analisi:
          </span>
          <button
            type="button"
            onClick={() => selectAnalysisYear("all")}
            style={{
              padding: "0.36rem 0.8rem",
              borderRadius: "999px",
              border: selectedYearFocus === "all" ? "1.5px solid #1e1b18" : "1px solid #e2e8f0",
              background: selectedYearFocus === "all" ? "#1e1b18" : "#f8fafc",
              color: selectedYearFocus === "all" ? "#ffffff" : "#475569",
              fontSize: "0.8rem",
              fontWeight: 700,
              cursor: "pointer",
            }}
          >
            Tutti ({bundle.totaleAnniCoperti.minYear}–{bundle.totaleAnniCoperti.maxYear})
          </button>
          {availableYearsDesc.map((yr) => {
            const active = selectedYearFocus === yr;
            return (
              <button
                key={`exec-yr-${yr}`}
                type="button"
                onClick={() => selectAnalysisYear(yr)}
                style={{
                  padding: "0.36rem 0.78rem",
                  borderRadius: "999px",
                  border: active ? "1.5px solid #e58c2c" : "1px solid #e2e8f0",
                  background: active ? "#e58c2c" : "#ffffff",
                  color: active ? "#ffffff" : "#334155",
                  fontSize: "0.8rem",
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                {yr}{yr === summary.currentYear ? " ★" : ""}
              </button>
            );
          })}
        </div>
        <span style={{ fontSize: "0.76rem", color: "#64748b", fontWeight: 600 }}>
          {selectedYearFocus === "all"
            ? "Vista cumulativa dell'intero storico"
            : `KPI e mix aggiornati sul ${selectedYearFocus}`}
        </span>
      </div>

      {/* FASCIA 4 KPI TREND DIREZIONALI (COLPO D'OCCHIO IN 5 SECONDI) */}
      <div className="tda-stats-kpi-grid">
        {/* KPI 1: Matrimoni Anno Selezionato vs Precedente */}
        <div
          style={{
            background: "linear-gradient(135deg, #ffffff 0%, #fffaf2 100%)",
            borderRadius: "16px",
            border: "1px solid #f5d8b2",
            padding: "1.15rem 1.2rem",
            boxShadow: "0 6px 20px rgba(229,140,44,0.06)",
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
            gap: "0.65rem",
            minWidth: 0,
          }}
        >
          <div>
            <div
              style={{
                fontSize: "0.7rem",
                fontWeight: 800,
                textTransform: "uppercase",
                letterSpacing: "0.06em",
                color: "#92400e",
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              {kpiStats.isAll ? "💍 MATRIMONI TOTALI" : `💍 MATRIMONI ${kpiStats.yearNum} VS ${kpiStats.prevYr}`}
            </div>
            <div style={{ marginTop: "0.35rem" }}>
              <div style={{ fontSize: "2.25rem", fontWeight: 900, color: "#1e1b18", lineHeight: 1.05 }}>
                {kpiStats.wedCur}
              </div>
              <div style={{ fontSize: "0.8rem", color: "#64748b", fontWeight: 600, marginTop: "0.2rem" }}>
                {kpiStats.isAll
                  ? `nozze complessive (${bundle.totaleAnniCoperti.minYear}–${bundle.totaleAnniCoperti.maxYear})`
                  : `nozze nel ${kpiStats.yearNum} (${kpiStats.wedPrev} nel ${kpiStats.prevYr})`}
              </div>
            </div>
          </div>

          <div>
            {kpiStats.isAll ? (
              <span style={{ fontSize: "0.76rem", fontWeight: 700, color: "#92400e" }}>
                Archivio storico cumulativo
              </span>
            ) : (
              renderTrendPill(kpiStats.wedDelta, kpiStats.wedDeltaPct, kpiStats.prevYr)
            )}
          </div>

          <div
            style={{
              marginTop: "auto",
              paddingTop: "0.6rem",
              borderTop: "1px solid rgba(245,216,178,0.55)",
              fontSize: "0.76rem",
              color: "#64748b",
            }}
          >
            ✓ <strong>{kpiStats.wedCurConf}</strong> conf. &middot; ⏳ <strong>{kpiStats.wedCurOpt}</strong> opzioni
          </div>
        </div>

        {/* KPI 2: Prospettiva Matrimoni Anno Successivo */}
        <div
          style={{
            background: "linear-gradient(135deg, #ffffff 0%, #f0fdf4 100%)",
            borderRadius: "16px",
            border: "1px solid #bbf7d0",
            padding: "1.15rem 1.2rem",
            boxShadow: "0 6px 20px rgba(22,163,74,0.06)",
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
            gap: "0.65rem",
            minWidth: 0,
          }}
        >
          <div>
            <div
              style={{
                fontSize: "0.7rem",
                fontWeight: 800,
                textTransform: "uppercase",
                letterSpacing: "0.06em",
                color: "#166534",
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              🔮 PROSPETTIVA {kpiStats.nextYr}
            </div>
            <div style={{ marginTop: "0.35rem" }}>
              <div style={{ fontSize: "2.25rem", fontWeight: 900, color: "#16a34a", lineHeight: 1.05 }}>
                {kpiStats.nextWed}
              </div>
              <div style={{ fontSize: "0.8rem", color: "#475569", fontWeight: 600, marginTop: "0.2rem" }}>
                matrimoni {kpiStats.nextYr}
                {kpiStats.beyondWed > 0 ? ` (+${kpiStats.beyondWed} oltre)` : ""}
              </div>
            </div>
          </div>

          <div>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                fontSize: "0.72rem",
                fontWeight: 700,
                color: "#166534",
                marginBottom: "0.3rem",
                whiteSpace: "nowrap",
                gap: "0.5rem",
              }}
            >
              <span>Copertura vs {kpiStats.yearNum}</span>
              <span>{kpiStats.nextPct ?? 0}%</span>
            </div>
            <div style={{ height: "8px", borderRadius: "999px", background: "#dcfce7", overflow: "hidden" }}>
              <div
                style={{
                  width: `${futurePct}%`,
                  height: "100%",
                  borderRadius: "999px",
                  background: "linear-gradient(90deg, #16a34a 0%, #22c55e 100%)",
                }}
              />
            </div>
          </div>

          <div
            style={{
              marginTop: "auto",
              paddingTop: "0.6rem",
              borderTop: "1px solid rgba(187,247,208,0.7)",
              fontSize: "0.76rem",
              color: "#475569",
            }}
          >
            ✓ <strong>{kpiStats.nextWedConf}</strong> conf. &middot; ⏳ <strong>{kpiStats.nextWedOpt}</strong> opz. &middot;{" "}
            <strong>{kpiStats.futureAll}</strong> futuri
          </div>
        </div>

        {/* KPI 3: Tutti i Ricevimenti Anno Selezionato */}
        <div
          style={{
            background: "#ffffff",
            borderRadius: "16px",
            border: "1px solid #e2e8f0",
            padding: "1.15rem 1.2rem",
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
            gap: "0.65rem",
            minWidth: 0,
          }}
        >
          <div>
            <div
              style={{
                fontSize: "0.7rem",
                fontWeight: 800,
                textTransform: "uppercase",
                letterSpacing: "0.06em",
                color: "#334155",
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              {kpiStats.isAll ? "🎉 RICEVIMENTI TOTALI" : `🎉 RICEVIMENTI ${kpiStats.yearNum}`}
            </div>
            <div style={{ marginTop: "0.35rem" }}>
              <div style={{ fontSize: "2.25rem", fontWeight: 900, color: "#1e1b18", lineHeight: 1.05 }}>
                {kpiStats.evtCur}
              </div>
              <div style={{ fontSize: "0.8rem", color: "#64748b", fontWeight: 600, marginTop: "0.2rem" }}>
                {kpiStats.isAll
                  ? `eventi totali (${bundle.totaleAnniCoperti.minYear}–${bundle.totaleAnniCoperti.maxYear})`
                  : `eventi nel ${kpiStats.yearNum} (${kpiStats.evtPrev} nel ${kpiStats.prevYr})`}
              </div>
            </div>
          </div>

          <div>
            {kpiStats.isAll ? (
              <span style={{ fontSize: "0.76rem", fontWeight: 700, color: "#475569" }}>
                TDA + Villa Pagodina
              </span>
            ) : (
              renderTrendPill(kpiStats.evtDelta, kpiStats.evtDeltaPct, kpiStats.prevYr)
            )}
          </div>

          <div
            style={{
              marginTop: "auto",
              paddingTop: "0.6rem",
              borderTop: "1px solid #f1f5f9",
              fontSize: "0.76rem",
              color: "#64748b",
            }}
          >
            🌿 TDA: <strong>{kpiStats.tdaCur}</strong> &middot; 🏛️ Pagodina:{" "}
            <strong>{kpiStats.pagCur}</strong>
          </div>
        </div>

        {/* KPI 4: Archivio Storico Permanente */}
        <div
          style={{
            background: "linear-gradient(135deg, #1e1b18 0%, #332d27 100%)",
            borderRadius: "16px",
            padding: "1.15rem 1.2rem",
            color: "#ffffff",
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
            gap: "0.65rem",
            minWidth: 0,
          }}
        >
          <div>
            <div
              style={{
                fontSize: "0.7rem",
                fontWeight: 800,
                textTransform: "uppercase",
                letterSpacing: "0.06em",
                color: "#f6c177",
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              🔒 ARCHIVIO PERMANENTE
            </div>
            <div style={{ marginTop: "0.35rem" }}>
              <div style={{ fontSize: "2.25rem", fontWeight: 900, color: "#ffffff", lineHeight: 1.05 }}>
                {bundle.totaliGlobali.ricevimentiTotali}
              </div>
              <div style={{ fontSize: "0.8rem", color: "#d6cfc7", fontWeight: 600, marginTop: "0.2rem" }}>
                ricevimenti salvati ({bundle.totaleAnniCoperti.minYear}–{bundle.totaleAnniCoperti.maxYear})
              </div>
            </div>
          </div>

          <div>
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "0.3rem",
                padding: "0.24rem 0.58rem",
                borderRadius: "999px",
                background: "rgba(34,197,94,0.18)",
                border: "1px solid rgba(134,239,172,0.45)",
                color: "#86efac",
                fontSize: "0.72rem",
                fontWeight: 700,
                whiteSpace: "nowrap",
                width: "fit-content",
                maxWidth: "100%",
              }}
            >
              ● Storico cumulativo · mai azzerato
            </span>
          </div>

          <div
            style={{
              marginTop: "auto",
              paddingTop: "0.6rem",
              borderTop: "1px solid rgba(255,255,255,0.12)",
              fontSize: "0.76rem",
              color: "#d6cfc7",
            }}
          >
            👤 <strong>{bundle.totaliGlobali.clientiCrmTotali}</strong> CRM &middot; 🗓️{" "}
            <strong>{bundle.totaliGlobali.appuntamentiTotali}</strong> visite
          </div>
        </div>
      </div>

      {/* BARRA FILTRI RAPIDI PER I GRAFICI */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "0.8rem",
          background: "#ffffff",
          padding: "0.85rem 1.2rem",
          borderRadius: "14px",
          border: "1px solid #e7e1d6",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
          <span style={{ fontSize: "0.78rem", fontWeight: 800, color: "#64748b", textTransform: "uppercase" }}>
            Mostra nei grafici:
          </span>
          {(
            [
              { key: "wedding", label: "💍 Solo Matrimoni" },
              { key: "all", label: "🎉 Tutti i Ricevimenti" },
            ] as const
          ).map((opt) => (
            <button
              key={opt.key}
              type="button"
              onClick={() => setChartMetric(opt.key)}
              style={{
                padding: "0.42rem 0.9rem",
                borderRadius: "9px",
                border: chartMetric === opt.key ? "2px solid #e58c2c" : "1px solid #cbd5e1",
                background: chartMetric === opt.key ? "#fff7ed" : "#fff",
                color: chartMetric === opt.key ? "#b45f0c" : "#334155",
                fontWeight: 700,
                fontSize: "0.84rem",
                cursor: "pointer",
                fontFamily: "inherit",
              }}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "0.45rem", flexWrap: "wrap" }}>
          <span style={{ fontSize: "0.78rem", fontWeight: 800, color: "#64748b", textTransform: "uppercase" }}>
            Sede:
          </span>
          {(
            [
              { key: "all", label: "Tutte le Location" },
              { key: "tda", label: "🌿 Solo TDA" },
              { key: "pagodina", label: "🏛️ Villa Pagodina" },
            ] as const
          ).map((loc) => (
            <button
              key={loc.key}
              type="button"
              onClick={() => setChartLocation(loc.key)}
              style={{
                padding: "0.4rem 0.8rem",
                borderRadius: "9px",
                border: chartLocation === loc.key ? "2px solid #1e1b18" : "1px solid #cbd5e1",
                background: chartLocation === loc.key ? "#1e1b18" : "#fff",
                color: chartLocation === loc.key ? "#fff" : "#334155",
                fontWeight: 700,
                fontSize: "0.8rem",
                cursor: "pointer",
                fontFamily: "inherit",
              }}
            >
              {loc.label}
            </button>
          ))}
        </div>
      </div>

      {/* GRIGLIA 2 GRAFICI PRINCIPALI: ANDAMENTO PLURIENNALE + DONUT TIPOLOGIE */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: "1.2rem", alignItems: "stretch" }}>
        {/* GRAFICO 1: ANDAMENTO STORICO & PROSPETTIVA FUTURA (SVG) */}
        <div
          style={{
            flex: "1.45 1 480px",
            minWidth: 0,
            background: "#ffffff",
            borderRadius: "18px",
            border: "1px solid #e2e8f0",
            padding: "1.4rem 1.5rem",
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
          }}
        >
          <div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: "0.6rem", marginBottom: "0.8rem" }}>
              <div>
                <h2 style={{ margin: 0, fontSize: "1.18rem", color: "#1e1b18" }}>
                  📊 {chartMetric === "wedding" ? "Andamento Matrimoni" : "Andamento Ricevimenti"} — Storico &amp; Prospettiva Futura
                </h2>
                <p style={{ margin: "0.2rem 0 0 0", fontSize: "0.82rem", color: "#64748b" }}>
                  Confronto visivo tra gli anni conclusi, il {summary.currentYear} e i ricevimenti già in agenda per il {summary.nextYear}–{summary.nextYear + 1}.
                </p>
              </div>
              <div style={{ display: "flex", gap: "0.75rem", fontSize: "0.75rem", color: "#475569", flexWrap: "wrap" }}>
                <span><strong style={{ color: "#e58c2c" }}>■</strong> Confermati</span>
                <span><strong style={{ color: "#fcd34d" }}>■</strong> Opzioni ?</span>
                <span><strong style={{ color: "#16a34a" }}>■</strong> Prospettiva {summary.nextYear}+</span>
              </div>
            </div>

            <div style={{ width: "100%", overflowX: "auto", WebkitOverflowScrolling: "touch" }}>
              <svg
                viewBox={`0 0 ${barSvgW} ${barSvgH}`}
                role="img"
                aria-label="Grafico andamento eventi per anno e prospettiva futura"
                style={{ width: seriesData.length > 8 ? `${barSvgW}px` : "100%", minWidth: "100%", height: "auto", display: "block" }}
              >
                {/* Sfondo zona prospettiva futura */}
                {futureStartIdx >= 0 && (
                  <g>
                    <rect
                      x={barPadLeft + futureStartIdx * colSlotW - 4}
                      y={barPadTop - 24}
                      width={plotW - futureStartIdx * colSlotW + 8}
                      height={plotH + 34}
                      rx={10}
                      fill="#f0fdf4"
                    />
                    <line
                      x1={barPadLeft + futureStartIdx * colSlotW - 4}
                      y1={barPadTop - 22}
                      x2={barPadLeft + futureStartIdx * colSlotW - 4}
                      y2={barPadTop + plotH + 6}
                      stroke="#86efac"
                      strokeWidth="1.5"
                      strokeDasharray="5 4"
                    />
                    <text
                      x={barPadLeft + futureStartIdx * colSlotW + (plotW - futureStartIdx * colSlotW) / 2}
                      y={barPadTop - 10}
                      textAnchor="middle"
                      fontSize="10"
                      fontWeight="800"
                      fill="#15803d"
                    >
                      PROSPETTIVA FUTURA (IN ACQUISIZIONE)
                    </text>
                  </g>
                )}

                {futureStartIdx > 0 && (
                  <text
                    x={barPadLeft + (futureStartIdx * colSlotW) / 2}
                    y={barPadTop - 10}
                    textAnchor="middle"
                    fontSize="10"
                    fontWeight="800"
                    fill="#64748b"
                  >
                    STORICO &amp; ANNO IN CORSO
                  </text>
                )}

                {/* Griglia orizzontale */}
                {[0, 0.25, 0.5, 0.75, 1].map((t) => {
                  const val = Math.round(niceMaxBar * t);
                  const yPos = barPadTop + plotH - t * plotH;
                  return (
                    <g key={t}>
                      <line
                        x1={barPadLeft}
                        y1={yPos}
                        x2={barSvgW - barPadRight}
                        y2={yPos}
                        stroke={t === 0 ? "#cbd5e1" : "#f1f5f9"}
                        strokeWidth={t === 0 ? "1.5" : "1"}
                      />
                      <text
                        x={barPadLeft - 8}
                        y={yPos + 4}
                        textAnchor="end"
                        fontSize="10"
                        fill="#94a3b8"
                        fontWeight="600"
                      >
                        {val}
                      </text>
                    </g>
                  );
                })}

                {/* Linea di tendenza tra i totali */}
                {seriesData.length >= 2 && (
                  <polyline
                    fill="none"
                    stroke="#1e1b18"
                    strokeOpacity="0.25"
                    strokeWidth="2"
                    strokeDasharray="4 4"
                    points={seriesData
                      .map((d, i) => {
                        const cx = barPadLeft + i * colSlotW + colSlotW / 2;
                        const cy = barPadTop + plotH - (d.total / niceMaxBar) * plotH;
                        return `${cx},${cy}`;
                      })
                      .join(" ")}
                  />
                )}

                {/* Barre Impilate per Anno */}
                {seriesData.map((d, idx) => {
                  const cx = barPadLeft + idx * colSlotW + colSlotW / 2;
                  const bx = cx - barWidth / 2;
                  const totalH = d.total > 0 ? Math.max(6, (d.total / niceMaxBar) * plotH) : 3;
                  const confH = d.total > 0 ? Math.round((d.confirmed / d.total) * totalH) : 0;
                  const optH = Math.max(0, totalH - confH);
                  const topY = barPadTop + plotH - totalH;
                  const isSel = focusedPoint?.year === d.year;

                  const confColor = d.isFuture
                    ? "#16a34a"
                    : d.isCurrent
                      ? "#e58c2c"
                      : "#64748b";
                  const optColor = d.isFuture
                    ? "#a7f3d0"
                    : d.isCurrent
                      ? "#fde68a"
                      : "#cbd5e1";

                  return (
                    <g
                      key={d.year}
                      style={{ cursor: "pointer" }}
                      onClick={() => setSelectedYearFocus(d.year)}
                      onMouseEnter={() => setSelectedYearFocus(d.year)}
                    >
                      {isSel && (
                        <rect
                          x={bx - 6}
                          y={barPadTop - 2}
                          width={barWidth + 12}
                          height={plotH + 34}
                          rx={8}
                          fill={d.isFuture ? "rgba(22,163,74,0.08)" : "rgba(229,140,44,0.08)"}
                          stroke={d.isFuture ? "#86efac" : "#fed7aa"}
                          strokeWidth="1.2"
                        />
                      )}
                      {/* Segmento Confermati */}
                      {confH > 0 && (
                        <rect
                          x={bx}
                          y={topY + optH}
                          width={barWidth}
                          height={confH}
                          rx={optH > 0 ? 0 : 6}
                          fill={confColor}
                        />
                      )}
                      {/* Segmento Opzioni Verbali */}
                      {optH > 0 && (
                        <rect
                          x={bx}
                          y={topY}
                          width={barWidth}
                          height={optH}
                          rx={6}
                          fill={optColor}
                        />
                      )}
                      {d.total === 0 && (
                        <rect
                          x={bx}
                          y={barPadTop + plotH - 3}
                          width={barWidth}
                          height={3}
                          rx={1.5}
                          fill="#e2e8f0"
                        />
                      )}

                      {/* Valore totale sopra barra */}
                      <text
                        x={cx}
                        y={topY - 7}
                        textAnchor="middle"
                        fontSize="13.5"
                        fontWeight="900"
                        fill={d.isFuture ? "#15803d" : "#1e1b18"}
                      >
                        {d.total}
                      </text>

                      {/* Pill YoY o In acquisizione */}
                      {d.yoyPct !== null && (
                        <text
                          x={cx}
                          y={topY - 22}
                          textAnchor="middle"
                          fontSize="10"
                          fontWeight="800"
                          fill={d.yoyPct >= 0 ? "#16a34a" : "#dc2626"}
                        >
                          {d.yoyPct >= 0 ? `▲+${d.yoyPct}%` : `▼${d.yoyPct}%`}
                        </text>
                      )}

                      {/* Etichetta Anno */}
                      <text
                        x={cx}
                        y={barPadTop + plotH + 19}
                        textAnchor="middle"
                        fontSize="12.5"
                        fontWeight={d.isCurrent || isSel ? "900" : "700"}
                        fill={d.isFuture ? "#15803d" : "#1e1b18"}
                      >
                        {d.year}
                        {d.isCurrent ? " ★" : ""}
                      </text>
                      <text
                        x={cx}
                        y={barPadTop + plotH + 33}
                        textAnchor="middle"
                        fontSize="9.5"
                        fontWeight="600"
                        fill="#64748b"
                      >
                        ✓{d.confirmed} ?{d.options}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>
          </div>

          {/* Barra interattiva anno selezionato + drill-down */}
          {focusedPoint && (
            <div
              style={{
                marginTop: "0.75rem",
                padding: "0.7rem 0.95rem",
                borderRadius: "10px",
                background: "#faf8f5",
                border: "1px solid #e7e1d6",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: "0.6rem",
                fontSize: "0.83rem",
              }}
            >
              <div>
                <strong style={{ color: "#1e1b18" }}>
                  Anno {focusedPoint.year}
                  {focusedPoint.isFuture ? " (Prospettiva)" : focusedPoint.isCurrent ? " (In corso)" : ""}:
                </strong>{" "}
                <strong>{focusedPoint.total}</strong>{" "}
                {chartMetric === "wedding" ? "matrimoni" : "ricevimenti"} ({focusedPoint.confirmed} confermati,{" "}
                {focusedPoint.options} opzioni ?)
              </div>
              <button
                type="button"
                onClick={() =>
                  onOpenEventsFilter({
                    year: focusedPoint.year,
                    category: chartMetric === "wedding" ? "wedding" : "all",
                    location:
                      chartLocation === "tda"
                        ? "tda_all"
                        : chartLocation === "pagodina"
                          ? "villa_pagodina"
                          : "all",
                  })
                }
                style={{
                  padding: "0.38rem 0.78rem",
                  borderRadius: "8px",
                  border: "none",
                  background: "#1e1b18",
                  color: "#fff",
                  fontWeight: 700,
                  fontSize: "0.78rem",
                  cursor: "pointer",
                  fontFamily: "inherit",
                }}
              >
                Vedi elenco {focusedPoint.year} →
              </button>
            </div>
          )}
        </div>

        {/* GRAFICO 2: COMPOSIZIONE TIPOLOGIE (SVG DONUT CHART) */}
        <div
          style={{
            flex: "1 1 340px",
            minWidth: 0,
            background: "#ffffff",
            borderRadius: "18px",
            border: "1px solid #e2e8f0",
            padding: "1.4rem 1.5rem",
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
          }}
        >
          <div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: "0.5rem", marginBottom: "0.9rem" }}>
              <div>
                <h2 style={{ margin: 0, fontSize: "1.15rem", color: "#1e1b18" }}>
                  🍰 Mix Tipologie Evento
                </h2>
                <p style={{ margin: "0.18rem 0 0 0", fontSize: "0.8rem", color: "#64748b" }}>
                  Clicca su una voce per aprire i ricevimenti o classificare i generici.
                </p>
              </div>
              <select
                value={String(mixYear)}
                onChange={(e) => {
                  const val = e.target.value;
                  setMixYear(val === "all" ? "all" : Number(val));
                }}
                aria-label="Anno Mix Tipologie"
                style={{
                  padding: "0.35rem 0.65rem",
                  borderRadius: "9px",
                  border: "1px solid #cbd5e1",
                  background: "#f8fafc",
                  color: "#1e1b18",
                  fontWeight: 700,
                  fontSize: "0.78rem",
                  cursor: "pointer",
                  fontFamily: "inherit",
                }}
              >
                <option value="all">Tutti gli anni ({bundle.totaleAnniCoperti.minYear}–{bundle.totaleAnniCoperti.maxYear})</option>
                {[...bundle.anniDisponibili].sort((a, b) => b - a).map((yr) => (
                  <option key={yr} value={String(yr)}>
                    {yr}{yr === summary.currentYear ? " (corrente)" : ""}
                  </option>
                ))}
              </select>
            </div>

            <div style={{ display: "flex", flexWrap: "wrap", gap: "1rem", alignItems: "center", justifyContent: "center" }}>
              {/* SVG Donut */}
              <div style={{ width: "176px", height: "176px", flexShrink: 0 }}>
                <svg viewBox="0 0 200 200" style={{ width: "100%", height: "100%", display: "block" }}>
                  <circle cx="100" cy="100" r="68" fill="none" stroke="#f1f5f9" strokeWidth="26" />
                  {donutSegments.map((seg) => (
                    <circle
                      key={seg.key}
                      cx="100"
                      cy="100"
                      r={seg.radius}
                      fill="none"
                      stroke={seg.color}
                      strokeWidth="26"
                      strokeDasharray={seg.dashArray}
                      strokeDashoffset={seg.dashOffset}
                      transform="rotate(-90 100 100)"
                      style={{ cursor: "pointer" }}
                      onClick={() =>
                        onOpenEventsFilter({
                          year: mixYear,
                          category: seg.categoryFilterKey,
                          location:
                            chartLocation === "tda"
                              ? "tda_all"
                              : chartLocation === "pagodina"
                                ? "villa_pagodina"
                                : "all",
                        })
                      }
                    />
                  ))}
                  <text x="100" y="96" textAnchor="middle" fontSize="28" fontWeight="900" fill="#1e1b18">
                    {categoryMix.total}
                  </text>
                  <text x="100" y="116" textAnchor="middle" fontSize="11" fontWeight="700" fill="#64748b">
                    {mixYear === "all" ? "Tutti gli anni" : `Eventi ${mixYear}`}
                  </text>
                </svg>
              </div>

              {/* Legenda cliccabile */}
              <div style={{ flex: "1 1 200px", minWidth: 0, display: "flex", flexDirection: "column", gap: "0.42rem" }}>
                {categoryMix.slices.map((sl) => (
                  <button
                    key={sl.key}
                    type="button"
                    onClick={() =>
                      onOpenEventsFilter({
                        year: mixYear,
                        category: sl.categoryFilterKey,
                        location:
                          chartLocation === "tda"
                            ? "tda_all"
                            : chartLocation === "pagodina"
                              ? "villa_pagodina"
                              : "all",
                      })
                    }
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: "0.5rem",
                      padding: "0.34rem 0.55rem",
                      borderRadius: "8px",
                      border: sl.key === "privato" ? "1px dashed #cbd5e1" : "1px solid #f1f5f9",
                      background: sl.key === "privato" ? "#f8fafc" : "#fff",
                      cursor: "pointer",
                      textAlign: "left",
                      fontFamily: "inherit",
                      width: "100%",
                    }}
                  >
                    <span style={{ display: "inline-flex", alignItems: "center", gap: "0.45rem", fontSize: "0.8rem", fontWeight: 700, color: "#1e1b18" }}>
                      <span style={{ width: "10px", height: "10px", borderRadius: "3px", background: sl.color, flexShrink: 0 }} />
                      {sl.label}
                    </span>
                    <span style={{ fontSize: "0.78rem", fontWeight: 800, color: "#334155", whiteSpace: "nowrap" }}>
                      {sl.count} <span style={{ color: "#94a3b8", fontWeight: 600 }}>({sl.pct}%)</span>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>

          {categoryMix.genericPrivateTotal > 0 && (
            <div
              style={{
                marginTop: "0.9rem",
                padding: "0.62rem 0.8rem",
                borderRadius: "10px",
                background: "#f8fafc",
                border: "1px solid #e2e8f0",
                fontSize: "0.78rem",
                color: "#475569",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: "0.4rem",
              }}
            >
              <span>
                ℹ️ <strong>{categoryMix.genericPrivateTotal}</strong> eventi senza parola chiave su GCal
              </span>
              <button
                type="button"
                onClick={() =>
                  onOpenEventsFilter({
                    year: mixYear,
                    category: "privato",
                    location:
                      chartLocation === "tda"
                        ? "tda_all"
                        : chartLocation === "pagodina"
                          ? "villa_pagodina"
                          : "all",
                  })
                }
                style={{
                  border: "none",
                  background: "transparent",
                  color: "#c2410c",
                  fontWeight: 800,
                  fontSize: "0.78rem",
                  cursor: "pointer",
                  padding: 0,
                  fontFamily: "inherit",
                }}
              >
                Esplora e classifica →
              </button>
            </div>
          )}
        </div>
      </div>

      {/* GRAFICO 3: RITMO STAGIONALE 3 ANNI A CONFRONTO (CURVE MENSILI) */}
      <div
        style={{
          background: "#ffffff",
          borderRadius: "18px",
          border: "1px solid #e2e8f0",
          padding: "1.4rem 1.6rem",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: "0.8rem", marginBottom: "0.9rem" }}>
          <div>
            <h2 style={{ margin: 0, fontSize: "1.18rem", color: "#1e1b18" }}>
              📈 Ritmo Stagionale Mese su Mese — {summary.prevYear} vs {summary.currentYear} vs {summary.nextYear} ({chartMetric === "wedding" ? "Matrimoni" : "Tutti i Ricevimenti"})
            </h2>
            <p style={{ margin: "0.2rem 0 0 0", fontSize: "0.82rem", color: "#64748b" }}>
              Passa o tocca un mese per confrontare l&apos;alta stagione (fascia evidenziata Mag–Ott) con i mesi già prenotati per il {summary.nextYear}.
            </p>
          </div>
          <div style={{ display: "flex", gap: "0.9rem", alignItems: "center", flexWrap: "wrap", fontSize: "0.78rem", fontWeight: 700 }}>
            <span style={{ color: "#64748b" }}>— - {summary.prevYear}</span>
            <span style={{ color: "#d97706" }}>━━ {summary.currentYear}</span>
            <span style={{ color: "#16a34a" }}>●━ {summary.nextYear} (Futuro)</span>
          </div>
        </div>

        {/* Badge live del mese selezionato/hovered */}
        {focusedMonth && (
          <div
            style={{
              display: "inline-flex",
              flexWrap: "wrap",
              alignItems: "center",
              gap: "0.8rem",
              padding: "0.45rem 0.9rem",
              borderRadius: "10px",
              background: "#faf8f5",
              border: "1px solid #e7e1d6",
              fontSize: "0.82rem",
              marginBottom: "0.6rem",
            }}
          >
            <strong style={{ color: "#1e1b18" }}>📅 {focusedMonth.mese}:</strong>
            <span style={{ color: "#64748b" }}>
              {summary.prevYear}:{" "}
              <strong>{chartMetric === "wedding" ? focusedMonth.prevWedding : focusedMonth.prevTotal}</strong>
            </span>
            <span style={{ color: "#b45f0c" }}>
              {summary.currentYear}:{" "}
              <strong>{chartMetric === "wedding" ? focusedMonth.currWedding : focusedMonth.currTotal}</strong>
            </span>
            <span style={{ color: "#15803d" }}>
              {summary.nextYear}:{" "}
              <strong>{chartMetric === "wedding" ? focusedMonth.nextWedding : focusedMonth.nextTotal}</strong>
            </span>
          </div>
        )}

        <div style={{ width: "100%", overflow: "hidden" }}>
          <svg
            viewBox={`0 0 ${lineSvgW} ${lineSvgH}`}
            role="img"
            aria-label="Confronto curve mensili tra anno passato, anno corrente e anno prossimo"
            style={{ width: "100%", height: "auto", display: "block" }}
          >
            <defs>
              <linearGradient id="tdaCurrAreaGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#e58c2c" stopOpacity="0.22" />
                <stop offset="100%" stopColor="#e58c2c" stopOpacity="0.02" />
              </linearGradient>
            </defs>

            {/* Fascia Alta Stagione Maggio (idx 4) -> Ottobre (idx 9) */}
            <rect
              x={paceX(4) - 18}
              y={linePadT - 8}
              width={paceX(9) - paceX(4) + 36}
              height={linePlotH + 14}
              rx={10}
              fill="#fffaf2"
            />
            <text
              x={(paceX(4) + paceX(9)) / 2}
              y={linePadT + 8}
              textAnchor="middle"
              fontSize="10"
              fontWeight="800"
              fill="#c2410c"
              fillOpacity="0.7"
            >
              ALTA STAGIONE (MAG–OTT)
            </text>

            {/* Griglia valori */}
            {[0, 0.25, 0.5, 0.75, 1].map((t) => {
              const v = Math.round(niceMaxPace * t);
              const y = linePadT + linePlotH - t * linePlotH;
              return (
                <g key={t}>
                  <line
                    x1={linePadL}
                    y1={y}
                    x2={lineSvgW - linePadR}
                    y2={y}
                    stroke={t === 0 ? "#cbd5e1" : "#f1f5f9"}
                    strokeWidth={t === 0 ? "1.5" : "1"}
                  />
                  <text x={linePadL - 8} y={y + 4} textAnchor="end" fontSize="10" fill="#94a3b8" fontWeight="600">
                    {v}
                  </text>
                </g>
              );
            })}

            {/* Area Anno Corrente */}
            <path d={currAreaPath} fill="url(#tdaCurrAreaGrad)" />

            {/* Linea Anno Precedente */}
            <polyline
              fill="none"
              stroke="#94a3b8"
              strokeWidth="2.2"
              strokeDasharray="6 4"
              points={buildPolyline((m) => (chartMetric === "wedding" ? m.prevWedding : m.prevTotal))}
            />

            {/* Linea Anno Corrente */}
            <polyline
              fill="none"
              stroke="#e58c2c"
              strokeWidth="3.2"
              strokeLinejoin="round"
              strokeLinecap="round"
              points={buildPolyline((m) => (chartMetric === "wedding" ? m.currWedding : m.currTotal))}
            />

            {/* Linea Anno Prossimo (Futuro) */}
            <polyline
              fill="none"
              stroke="#16a34a"
              strokeWidth="3"
              strokeLinejoin="round"
              strokeLinecap="round"
              points={buildPolyline((m) => (chartMetric === "wedding" ? m.nextWedding : m.nextTotal))}
            />

            {/* Colonne interattive + Pallini */}
            {paceMonths.map((m, idx) => {
              const x = paceX(idx);
              const vPrev = chartMetric === "wedding" ? m.prevWedding : m.prevTotal;
              const vCurr = chartMetric === "wedding" ? m.currWedding : m.currTotal;
              const vNext = chartMetric === "wedding" ? m.nextWedding : m.nextTotal;
              const isHover = hoveredMonthIdx === idx;
              const slotW = linePlotW / 11;

              return (
                <g
                  key={m.meseNum}
                  style={{ cursor: "pointer" }}
                  onMouseEnter={() => setHoveredMonthIdx(idx)}
                  onClick={() => setHoveredMonthIdx(idx)}
                >
                  <rect
                    x={x - slotW / 2}
                    y={linePadT}
                    width={slotW}
                    height={linePlotH + 28}
                    fill="transparent"
                  />
                  {isHover && (
                    <line
                      x1={x}
                      y1={linePadT}
                      x2={x}
                      y2={linePadT + linePlotH}
                      stroke="#1e1b18"
                      strokeOpacity="0.2"
                      strokeDasharray="3 3"
                    />
                  )}
                  <circle cx={x} cy={paceY(vPrev)} r={isHover ? 4.5 : 3} fill="#94a3b8" />
                  <circle cx={x} cy={paceY(vCurr)} r={isHover ? 6 : 4} fill="#e58c2c" stroke="#fff" strokeWidth="1.5" />
                  <circle cx={x} cy={paceY(vNext)} r={isHover ? 6 : 4} fill="#16a34a" stroke="#fff" strokeWidth="1.5" />

                  <text
                    x={x}
                    y={linePadT + linePlotH + 20}
                    textAnchor="middle"
                    fontSize="11.5"
                    fontWeight={isHover || (idx >= 4 && idx <= 9) ? "800" : "600"}
                    fill={isHover ? "#1e1b18" : "#475569"}
                  >
                    {m.meseShort}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      </div>

      {/* NOTA METODOLOGICA SINTETICA E RASSICURANTE PER ROBERTO */}
      <div
        style={{
          padding: "0.95rem 1.2rem",
          borderRadius: "14px",
          background: "#faf8f5",
          border: "1px solid #e7e1d6",
          fontSize: "0.82rem",
          color: "#475569",
          lineHeight: 1.5,
        }}
      >
        📌 <strong>Copertura dati reali ({bundle.totaleAnniCoperti.minYear}–{bundle.totaleAnniCoperti.maxYear}):</strong> tutte le statistiche includono l&apos;intero storico disponibile su Supabase EU (matrimoni, comunioni, battesimi, eventi privati e appuntamenti). Dopo la riconnessione di Google Calendar è possibile importare gli anni dal <strong>2013</strong> con il pulsante <em>&laquo;Sincronizza Storico dal 2013&raquo;</em>: gli appuntamenti storici vengono cristallizzati automaticamente su archivio permanente per preservare il tasso di conversione anche dopo la pulizia del calendario. I ricevimenti passati che indicavano solo il cognome confluiscono in <strong>Eventi generici (non identificabili)</strong> e possono essere classificati da <em>Dettaglio Evento</em>.
      </div>
    </div>
  );
}
