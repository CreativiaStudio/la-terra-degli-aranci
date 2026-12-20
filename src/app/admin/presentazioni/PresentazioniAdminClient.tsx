"use client";

import React, { useState, useMemo, useRef, useEffect } from "react";
import type { Presentation, PresentationSlide } from "@/lib/presentazioni";
import {
  buildMonthlyChartSeries,
  ensureMonthlyBackfill,
  getAvailableAnalyticsYears,
  toRomeYearMonth,
  type PresentationAnalyticsState,
  type SlugAnalytics,
} from "@/lib/presentazioniAnalyticsUtils";

interface PresentazioniAdminClientProps {
  initialPresentations: Presentation[];
  initialAnalytics: PresentationAnalyticsState;
}

const PUBLIC_BASE = "https://ecosistema.laterradegliaranci.it";

function formatDateIt(iso: string | null | undefined): string {
  if (!iso) return "Mai";
  try {
    return new Date(iso).toLocaleString("it-IT", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "Europe/Rome",
    });
  } catch {
    return iso;
  }
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // In caso di permessi negati si prova il fallback legacy qui sotto.
  }

  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    textarea.style.pointerEvents = "none";
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const copied = document.execCommand("copy");
    document.body.removeChild(textarea);
    return copied;
  } catch {
    return false;
  }
}

export default function PresentazioniAdminClient({
  initialPresentations,
  initialAnalytics,
}: PresentazioniAdminClientProps) {
  const [presentations, setPresentations] = useState<Presentation[]>(initialPresentations);
  const [analytics, setAnalytics] = useState<PresentationAnalyticsState>(() =>
    ensureMonthlyBackfill(initialAnalytics)
  );
  const [refreshingStats, setRefreshingStats] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const currentMonthKey = useMemo(() => toRomeYearMonth(), []);
  const currentYear = Number(currentMonthKey.slice(0, 4)) || 2026;
  const currentMonthIndex = Math.max(0, Math.min(11, (Number(currentMonthKey.slice(5, 7)) || 1) - 1));

  const normalizedAnalytics = useMemo(() => ensureMonthlyBackfill(analytics), [analytics]);
  const availableYears = useMemo(
    () => getAvailableAnalyticsYears(normalizedAnalytics, currentYear),
    [normalizedAnalytics, currentYear]
  );

  const [selectedYear, setSelectedYear] = useState<number>(() => availableYears[0] || currentYear);
  const [selectedSlug, setSelectedSlug] = useState<string>("all");

  const monthlySeries = useMemo(
    () => buildMonthlyChartSeries(normalizedAnalytics, selectedYear, selectedSlug),
    [normalizedAnalytics, selectedYear, selectedSlug]
  );

  const pickDefaultMonthIdx = (series: ReturnType<typeof buildMonthlyChartSeries>, yr: number): number => {
    for (let i = series.length - 1; i >= 0; i--) {
      if (series[i].totalViews > 0) return i;
    }
    return yr === currentYear ? currentMonthIndex : 0;
  };

  const [selectedMonthIdx, setSelectedMonthIdx] = useState<number>(() =>
    pickDefaultMonthIdx(monthlySeries, selectedYear)
  );

  const handleSelectYear = (yr: number) => {
    setSelectedYear(yr);
    const nextSeries = buildMonthlyChartSeries(normalizedAnalytics, yr, selectedSlug);
    setSelectedMonthIdx(pickDefaultMonthIdx(nextSeries, yr));
  };

  const handleSelectSlug = (slug: string) => {
    setSelectedSlug(slug);
    const nextSeries = buildMonthlyChartSeries(normalizedAnalytics, selectedYear, slug);
    setSelectedMonthIdx(pickDefaultMonthIdx(nextSeries, selectedYear));
  };

  // Stato Editor Modale (Bottega Noce)
  const [editingSlug, setEditingSlug] = useState<string | null>(null);
  const [draft, setDraft] = useState<Presentation | null>(null);
  const [uploadingSlides, setUploadingSlides] = useState(false);
  const [savingManifest, setSavingManifest] = useState(false);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
    };
  }, []);

  const showToast = (msg: string) => {
    setToast(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 2800);
  };

  const kpi = useMemo(() => {
    const entries = Object.values(normalizedAnalytics.bySlug || {});
    const qrTotal = entries.reduce((acc, s) => acc + (s.qrScansTotal || 0), 0);
    const qrUnique = entries.reduce((acc, s) => acc + (s.qrScansUnique || 0), 0);
    const directTotal = entries.reduce((acc, s) => acc + (s.directViewsTotal || 0), 0);
    const directUnique = entries.reduce((acc, s) => acc + (s.directViewsUnique || 0), 0);
    const curBucket = normalizedAnalytics.byMonth?.[currentMonthKey];
    const currentMonthQrTotal = curBucket?.qrScansTotal || 0;
    const currentMonthQrUnique = curBucket?.qrScansUnique || 0;
    const currentMonthDirectTotal = curBucket?.directViewsTotal || 0;
    return {
      qrTotal,
      qrUnique,
      directTotal,
      directUnique,
      currentMonthQrTotal,
      currentMonthQrUnique,
      currentMonthDirectTotal,
      currentMonthTotal: currentMonthQrTotal + currentMonthDirectTotal,
      activeCount: presentations.length,
    };
  }, [normalizedAnalytics, currentMonthKey, presentations.length]);

  const yearTotals = useMemo(
    () =>
      monthlySeries.reduce(
        (acc, m) => ({
          qrTotal: acc.qrTotal + m.qrScansTotal,
          qrUnique: acc.qrUnique + m.qrScansUnique,
          directTotal: acc.directTotal + m.directViewsTotal,
          directUnique: acc.directUnique + m.directViewsUnique,
          totalViews: acc.totalViews + m.totalViews,
        }),
        { qrTotal: 0, qrUnique: 0, directTotal: 0, directUnique: 0, totalViews: 0 }
      ),
    [monthlySeries]
  );

  const selectedPoint = monthlySeries[selectedMonthIdx] || monthlySeries[0];

  const handleRefreshStats = async () => {
    setRefreshingStats(true);
    try {
      const res = await fetch("/api/presentazioni/track", { cache: "no-store" });
      const data = await res.json();
      if (data?.success && data.analytics) {
        setAnalytics(ensureMonthlyBackfill(data.analytics));
        showToast("Statistiche aggiornate!");
      }
    } catch {
      showToast("Errore aggiornamento statistiche");
    } finally {
      setRefreshingStats(false);
    }
  };

  const handleCopyQrLink = async (slug: string) => {
    const url =
      slug === "hub"
        ? `${PUBLIC_BASE}/presentazioni?src=qr`
        : `${PUBLIC_BASE}/presentazioni/${slug}?src=qr`;
    try {
      const copied = await copyToClipboard(url);
      showToast(copied ? "Link QR copiato negli appunti!" : "Impossibile copiare automaticamente il link");
    } catch {
      showToast("Impossibile copiare automaticamente il link");
    }
  };

  const openEditor = (p: Presentation) => {
    setEditingSlug(p.slug);
    setDraft(JSON.parse(JSON.stringify(p)));
  };

  const closeEditor = () => {
    setEditingSlug(null);
    setDraft(null);
  };

  const moveSlide = (index: number, direction: -1 | 1) => {
    if (!draft) return;
    const target = index + direction;
    if (target < 0 || target >= draft.slides.length) return;
    const nextSlides = [...draft.slides];
    const [moved] = nextSlides.splice(index, 1);
    nextSlides.splice(target, 0, moved);
    const reindexed = nextSlides.map((s, idx) => ({ ...s, id: idx + 1 }));
    setDraft({
      ...draft,
      slides: reindexed,
      totalSlides: reindexed.length,
      coverImage: reindexed[0]?.imageUrl || draft.coverImage,
    });
  };

  const removeSlide = (index: number) => {
    if (!draft) return;
    if (draft.slides.length <= 1) {
      showToast("Deve rimanere almeno 1 slide nella presentazione.");
      return;
    }
    const nextSlides = draft.slides
      .filter((_, i) => i !== index)
      .map((s, idx) => ({ ...s, id: idx + 1 }));
    setDraft({
      ...draft,
      slides: nextSlides,
      totalSlides: nextSlides.length,
      coverImage: nextSlides[0]?.imageUrl || draft.coverImage,
    });
  };

  const handleUploadSlides = async (files: FileList | null) => {
    if (!files || files.length === 0 || !draft) return;
    const selected = Array.from(files);
    setUploadingSlides(true);
    try {
      const added: PresentationSlide[] = [];
      for (let i = 0; i < selected.length; i++) {
        const fd = new FormData();
        fd.append("file", selected[i]);
        fd.append("slug", draft.slug);

        const res = await fetch("/api/admin/presentazioni/upload-slide", {
          method: "POST",
          body: fd,
        });
        const data = await res.json();
        if (data?.success && data.url) {
          const nextNum = draft.slides.length + added.length + 1;
          added.push({
            id: nextNum,
            title: `Slide ${nextNum}`,
            imageUrl: data.url,
          });
        }
      }

      if (added.length > 0) {
        const merged = [...draft.slides, ...added].map((s, idx) => ({ ...s, id: idx + 1 }));
        setDraft({
          ...draft,
          slides: merged,
          totalSlides: merged.length,
          coverImage: merged[0]?.imageUrl || draft.coverImage,
        });
        showToast(`${added.length} slide caricate su Cloudflare R2!`);
      }

      if (added.length < selected.length) {
        showToast(`${selected.length - added.length} file non caricati: verifica il formato immagine.`);
      }
    } catch {
      showToast("Errore durante il caricamento su R2");
    } finally {
      setUploadingSlides(false);
    }
  };

  const handleSaveDraft = async () => {
    if (!draft || !editingSlug) return;
    setSavingManifest(true);
    try {
      const updatedList = presentations.map((p) => (p.slug === editingSlug ? draft : p));
      const res = await fetch("/api/admin/presentazioni", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ presentations: updatedList }),
      });
      const data = await res.json();
      if (data?.success && Array.isArray(data.presentations)) {
        setPresentations(data.presentations);
        closeEditor();
        showToast("Presentazione salvata e pubblicata su R2!");
      } else {
        showToast(data?.error || "Errore durante il salvataggio");
      }
    } catch {
      showToast("Errore di rete durante il salvataggio");
    } finally {
      setSavingManifest(false);
    }
  };

  const getStatsFor = (slug: string): SlugAnalytics =>
    analytics.bySlug?.[slug] || {
      qrScansTotal: 0,
      qrScansUnique: 0,
      directViewsTotal: 0,
      directViewsUnique: 0,
      lastScanAt: null,
    };

  const slugTitleMap = useMemo(() => {
    const map: Record<string, string> = { hub: "Hub Tutte le Presentazioni" };
    for (const p of presentations) map[p.slug] = p.title;
    return map;
  }, [presentations]);

  return (
    <div style={{ padding: "clamp(0.9rem, 2.5vw, 2rem)", maxWidth: "1400px", margin: "0 auto", color: "#242220" }}>
      {/* Header */}
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          justifyContent: "space-between",
          alignItems: "center",
          gap: "1rem",
          marginBottom: "1.75rem",
        }}
      >
        <div>
          <h1 style={{ fontSize: "1.75rem", fontWeight: 700, margin: "0 0 0.35rem 0", color: "#242220" }}>
            Presentazioni &amp; QR Code
          </h1>
          <p style={{ margin: 0, color: "#6e6a63", fontSize: "0.95rem" }}>
            Gestione slide e testi per <strong>Bottega Noce</strong> • Statistiche scansioni e stampa QR brandizzati per{" "}
            <strong>Roberto Sola</strong>.
          </p>
        </div>

        <div style={{ display: "flex", gap: "0.75rem", alignItems: "center" }}>
          <a
            href="/presentazioni"
            target="_blank"
            rel="noopener noreferrer"
            style={{
              padding: "0.6rem 1rem",
              borderRadius: "10px",
              border: "1px solid #dfd8ce",
              background: "#ffffff",
              color: "#242220",
              textDecoration: "none",
              fontSize: "0.88rem",
              fontWeight: 600,
            }}
          >
            🌐 Apri Hub Pubblico
          </a>
          <button
            type="button"
            onClick={handleRefreshStats}
            disabled={refreshingStats}
            style={{
              padding: "0.6rem 1.1rem",
              borderRadius: "10px",
              border: "none",
              background: "linear-gradient(90deg, #e58c2c 0%, #d47b1e 100%)",
              color: "#ffffff",
              fontSize: "0.88rem",
              fontWeight: 600,
              cursor: refreshingStats ? "wait" : "pointer",
              boxShadow: "0 2px 8px rgba(229,140,44,0.28)",
            }}
          >
            {refreshingStats ? "⏳ Aggiornamento..." : "🔄 Aggiorna Statistiche"}
          </button>
        </div>
      </div>

      {/* KPI Top Bar */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
          gap: "1rem",
          marginBottom: "1.5rem",
        }}
      >
        {[
          {
            label: "Totale Scansioni QR",
            value: kpi.qrTotal,
            sub: `Storico permanente · +${kpi.currentMonthQrTotal} questo mese`,
            color: "#e58c2c",
          },
          {
            label: "Scansioni QR Uniche",
            value: kpi.qrUnique,
            sub: `Dispositivi distinti · +${kpi.currentMonthQrUnique} questo mese`,
            color: "#8c6a28",
          },
          {
            label: "Aperture Link Diretti",
            value: kpi.directTotal,
            sub: `WhatsApp, sito o email · ${kpi.directUnique} unici`,
            color: "#2d5a27",
          },
          {
            label: "Attività Mese Corrente",
            value: kpi.currentMonthTotal,
            sub: `${kpi.currentMonthQrTotal} QR + ${kpi.currentMonthDirectTotal} Diretti · ${kpi.activeCount} presentazioni`,
            color: "#242220",
          },
        ].map((card) => (
          <div
            key={card.label}
            style={{
              background: "#ffffff",
              border: "1px solid #ece7e0",
              borderRadius: "14px",
              padding: "1.15rem 1.3rem",
              boxShadow: "0 4px 14px rgba(0,0,0,0.03)",
            }}
          >
            <div style={{ fontSize: "0.82rem", color: "#6e6a63", fontWeight: 600, marginBottom: "0.35rem" }}>
              {card.label}
            </div>
            <div style={{ fontSize: "2rem", fontWeight: 700, color: card.color, lineHeight: 1.1 }}>
              {card.value}
            </div>
            <div style={{ fontSize: "0.76rem", color: "#8e8880", marginTop: "0.35rem" }}>{card.sub}</div>
          </div>
        ))}
      </div>

      {/* Dashboard Andamento Mensile Permanente */}
      <div
        style={{
          background: "#ffffff",
          border: "1px solid #ece7e0",
          borderRadius: "16px",
          padding: "clamp(1rem, 2vw, 1.45rem)",
          marginBottom: "2rem",
          boxShadow: "0 4px 16px rgba(0,0,0,0.03)",
        }}
      >
        {/* Header Dashboard */}
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            justifyContent: "space-between",
            alignItems: "center",
            gap: "0.9rem",
            marginBottom: "1rem",
          }}
        >
          <div>
            <h2 style={{ margin: "0 0 0.25rem 0", fontSize: "1.12rem", fontWeight: 700, color: "#242220" }}>
              📈 Andamento Mensile Scansioni &amp; Link
            </h2>
            <p style={{ margin: 0, fontSize: "0.82rem", color: "#6e6a63" }}>
              Archivio mensile permanente su Cloudflare R2 · i contatori totali non vengono mai azzerati.
            </p>
          </div>

          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.55rem", alignItems: "center" }}>
            <div style={{ display: "inline-flex", gap: "0.35rem", background: "#faf8f5", padding: "0.25rem", borderRadius: "10px", border: "1px solid #ece7e0" }}>
              {availableYears.map((yr) => {
                const active = yr === selectedYear;
                return (
                  <button
                    key={yr}
                    type="button"
                    onClick={() => handleSelectYear(yr)}
                    style={{
                      padding: "0.38rem 0.75rem",
                      borderRadius: "7px",
                      border: "none",
                      background: active ? "#e58c2c" : "transparent",
                      color: active ? "#ffffff" : "#514d48",
                      fontSize: "0.82rem",
                      fontWeight: 700,
                      cursor: "pointer",
                    }}
                  >
                    {yr}
                  </button>
                );
              })}
            </div>

            <select
              aria-label="Filtra presentazione per andamento mensile"
              value={selectedSlug}
              onChange={(e) => handleSelectSlug(e.target.value)}
              style={{
                padding: "0.46rem 0.75rem",
                borderRadius: "9px",
                border: "1px solid #dfd8ce",
                background: "#ffffff",
                color: "#242220",
                fontSize: "0.83rem",
                fontWeight: 600,
                cursor: "pointer",
                maxWidth: "100%",
              }}
            >
              <option value="all">Tutte le Presentazioni</option>
              <option value="hub">Hub Tutte le Presentazioni</option>
              {presentations.map((p) => (
                <option key={p.slug} value={p.slug}>
                  {p.title}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Legenda & Totale Anno */}
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            justifyContent: "space-between",
            alignItems: "center",
            gap: "0.75rem",
            padding: "0.65rem 0.9rem",
            background: "#faf8f5",
            borderRadius: "10px",
            border: "1px solid #f0ebe3",
            marginBottom: "1rem",
            fontSize: "0.8rem",
          }}
        >
          <div style={{ display: "flex", flexWrap: "wrap", gap: "1rem", alignItems: "center" }}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem", fontWeight: 600 }}>
              <span style={{ width: "10px", height: "10px", borderRadius: "3px", background: "#e58c2c", display: "inline-block" }} />
              QR Totali
            </span>
            <span style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem", fontWeight: 600 }}>
              <span style={{ width: "10px", height: "10px", borderRadius: "3px", background: "#9a7328", display: "inline-block" }} />
              QR Uniche
            </span>
            <span style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem", fontWeight: 600 }}>
              <span style={{ width: "10px", height: "10px", borderRadius: "3px", background: "#2d5a27", display: "inline-block" }} />
              Link Diretti
            </span>
          </div>

          <div
            style={{
              fontWeight: 700,
              color: "#514d48",
              background: "#ffffff",
              border: "1px solid #e6dfd5",
              borderRadius: "999px",
              padding: "0.25rem 0.75rem",
              fontSize: "0.78rem",
            }}
          >
            Totale {selectedYear}: {yearTotals.qrTotal} QR ({yearTotals.qrUnique} uniche) · {yearTotals.directTotal} Link Diretti
          </div>
        </div>

        {/* Grafico SVG raggruppato 12 mesi */}
        {(() => {
          const svgW = 760;
          const svgH = 265;
          const padLeft = 40;
          const padRight = 18;
          const padTop = 28;
          const padBottom = 38;
          const plotW = svgW - padLeft - padRight;
          const plotH = svgH - padTop - padBottom;
          const slotW = plotW / 12;

          const rawMax = Math.max(
            ...monthlySeries.map((m) => Math.max(m.qrScansTotal, m.qrScansUnique, m.directViewsTotal)),
            0
          );
          const niceMax = Math.max(4, Math.ceil(rawMax / 4) * 4);
          const yTicks = [0, 0.25, 0.5, 0.75, 1];
          const barW = Math.min(12, Math.max(8, Math.floor((slotW - 14) / 3)));
          const barGap = 2;
          const groupW = barW * 3 + barGap * 2;

          return (
            <div style={{ overflowX: "auto", WebkitOverflowScrolling: "touch" }}>
              <div style={{ minWidth: "520px" }}>
                <svg
                  viewBox={`0 0 ${svgW} ${svgH}`}
                  style={{ width: "100%", height: "auto", display: "block" }}
                  role="img"
                  aria-label={`Grafico andamento mensile ${selectedYear}`}
                >
                  {/* Griglia orizzontale Y */}
                  {yTicks.map((ratio) => {
                    const y = padTop + plotH * (1 - ratio);
                    const tickVal = Math.round(niceMax * ratio);
                    return (
                      <g key={ratio}>
                        <line
                          x1={padLeft}
                          y1={y}
                          x2={svgW - padRight}
                          y2={y}
                          stroke={ratio === 0 ? "#d6cec2" : "#eee7dd"}
                          strokeDasharray={ratio === 0 ? undefined : "4 4"}
                          strokeWidth="1"
                        />
                        <text
                          x={padLeft - 8}
                          y={y + 4}
                          textAnchor="end"
                          fontSize="11"
                          fill="#8e8880"
                          fontWeight="600"
                        >
                          {tickVal}
                        </text>
                      </g>
                    );
                  })}

                  {/* Colonne 12 mesi */}
                  {monthlySeries.map((pt, idx) => {
                    const slotX = padLeft + idx * slotW;
                    const groupX = slotX + (slotW - groupW) / 2;
                    const isSelected = idx === selectedMonthIdx;

                    const hQrTotal = (pt.qrScansTotal / niceMax) * plotH;
                    const hQrUnique = (pt.qrScansUnique / niceMax) * plotH;
                    const hDirect = (pt.directViewsTotal / niceMax) * plotH;
                    const baseY = padTop + plotH;
                    const maxBarH = Math.max(hQrTotal, hQrUnique, hDirect);

                    const renderBar = (x: number, height: number, fill: string) => {
                      if (height <= 0) {
                        return (
                          <rect
                            x={x}
                            y={baseY - 2}
                            width={barW}
                            height={2}
                            rx={1}
                            fill="#efeae1"
                          />
                        );
                      }
                      const barH = Math.max(4, height);
                      return (
                        <rect
                          x={x}
                          y={baseY - barH}
                          width={barW}
                          height={barH}
                          rx={3}
                          fill={fill}
                        />
                      );
                    };

                    return (
                      <g
                        key={pt.monthKey}
                        onClick={() => setSelectedMonthIdx(idx)}
                        style={{ cursor: "pointer" }}
                      >
                        <rect
                          x={slotX + 3}
                          y={padTop - 8}
                          width={slotW - 6}
                          height={plotH + 34}
                          rx={8}
                          fill={isSelected ? "rgba(229, 140, 44, 0.1)" : "transparent"}
                          stroke={isSelected ? "rgba(229, 140, 44, 0.45)" : "transparent"}
                          strokeWidth="1"
                        />
                        {pt.totalViews > 0 && (
                          <text
                            x={slotX + slotW / 2}
                            y={Math.max(14, baseY - maxBarH - 6)}
                            textAnchor="middle"
                            fontSize="10.5"
                            fontWeight="700"
                            fill={isSelected ? "#b45309" : "#514d48"}
                          >
                            {pt.totalViews}
                          </text>
                        )}
                        {renderBar(groupX, hQrTotal, "#e58c2c")}
                        {renderBar(groupX + barW + barGap, hQrUnique, "#9a7328")}
                        {renderBar(groupX + (barW + barGap) * 2, hDirect, "#2d5a27")}
                        <text
                          x={slotX + slotW / 2}
                          y={svgH - 12}
                          textAnchor="middle"
                          fontSize="11.5"
                          fontWeight={isSelected ? "800" : "600"}
                          fill={isSelected ? "#b45309" : "#6e6a63"}
                        >
                          {pt.shortLabel}
                        </text>
                      </g>
                    );
                  })}
                </svg>
              </div>
            </div>
          );
        })()}

        {/* Dettaglio Mese Selezionato */}
        {selectedPoint && (
          <div
            style={{
              marginTop: "1rem",
              padding: "0.95rem 1.1rem",
              background: "linear-gradient(135deg, #fffdf9 0%, #f8f4ec 100%)",
              border: "1px solid #eadfcd",
              borderRadius: "12px",
            }}
          >
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                justifyContent: "space-between",
                alignItems: "center",
                gap: "0.75rem",
                marginBottom: "0.75rem",
              }}
            >
              <div style={{ fontSize: "0.96rem", fontWeight: 700, color: "#242220" }}>
                📅 Dettaglio {selectedPoint.fullLabel}
                {selectedPoint.monthKey === currentMonthKey && (
                  <span
                    style={{
                      marginLeft: "0.5rem",
                      fontSize: "0.7rem",
                      fontWeight: 700,
                      color: "#8c6a28",
                      background: "rgba(197,160,89,0.2)",
                      padding: "2px 8px",
                      borderRadius: "999px",
                    }}
                  >
                    Mese in corso
                  </span>
                )}
              </div>

              <div style={{ display: "flex", flexWrap: "wrap", gap: "0.55rem", fontSize: "0.8rem" }}>
                <span style={{ background: "#fff", border: "1px solid #eadfcd", borderRadius: "8px", padding: "0.25rem 0.6rem" }}>
                  QR Totali: <strong style={{ color: "#e58c2c" }}>{selectedPoint.qrScansTotal}</strong>
                </span>
                <span style={{ background: "#fff", border: "1px solid #eadfcd", borderRadius: "8px", padding: "0.25rem 0.6rem" }}>
                  QR Uniche: <strong style={{ color: "#8c6a28" }}>{selectedPoint.qrScansUnique}</strong>
                </span>
                <span style={{ background: "#fff", border: "1px solid #eadfcd", borderRadius: "8px", padding: "0.25rem 0.6rem" }}>
                  Link Diretti: <strong style={{ color: "#2d5a27" }}>{selectedPoint.directViewsTotal}</strong>
                </span>
                <span style={{ background: "#fff", border: "1px solid #eadfcd", borderRadius: "8px", padding: "0.25rem 0.6rem" }}>
                  Totale Aperture: <strong>{selectedPoint.totalViews}</strong>
                </span>
              </div>
            </div>

            <div>
              <div style={{ fontSize: "0.78rem", fontWeight: 700, color: "#6e6a63", marginBottom: "0.45rem" }}>
                Cosa è stato scansionato nel mese:
              </div>
              {(() => {
                const breakdown = Object.entries(selectedPoint.bySlug || {})
                  .map(([slug, counts]) => ({
                    slug,
                    title: slugTitleMap[slug] || slug,
                    qrTotal: counts.qrScansTotal || 0,
                    qrUnique: counts.qrScansUnique || 0,
                    directTotal: counts.directViewsTotal || 0,
                    total: (counts.qrScansTotal || 0) + (counts.directViewsTotal || 0),
                  }))
                  .filter((row) => row.total > 0)
                  .sort((a, b) => b.total - a.total);

                if (breakdown.length === 0) {
                  return (
                    <div style={{ fontSize: "0.82rem", color: "#8e8880" }}>
                      Nessuna scansione registrata in questo mese.
                    </div>
                  );
                }

                return (
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
                    {breakdown.map((item) => (
                      <div
                        key={item.slug}
                        style={{
                          background: "#ffffff",
                          border: "1px solid #e6dfd5",
                          borderRadius: "9px",
                          padding: "0.42rem 0.72rem",
                          fontSize: "0.79rem",
                          display: "inline-flex",
                          flexWrap: "wrap",
                          alignItems: "center",
                          gap: "0.4rem",
                        }}
                      >
                        <strong style={{ color: "#242220" }}>{item.title}</strong>
                        <span style={{ color: "#6e6a63" }}>
                          {item.qrTotal} QR ({item.qrUnique} uniche) · {item.directTotal} link
                        </span>
                      </div>
                    ))}
                  </div>
                );
              })()}
            </div>
          </div>
        )}
      </div>

      {/* Lista Presentazioni + Hub QR */}
      <div style={{ display: "flex", flexDirection: "column", gap: "1.25rem", marginBottom: "2.5rem" }}>
        {/* Card Hub Centrale */}
        {(() => {
          const hubStats = getStatsFor("hub");
          return (
            <div
              style={{
                background: "linear-gradient(135deg, #fffdf9 0%, #f6f1e7 100%)",
                border: "1px solid rgba(197,160,89,0.45)",
                borderRadius: "16px",
                padding: "1.25rem 1.5rem",
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "1.25rem",
              }}
            >
              <div style={{ flex: "1 1 320px" }}>
                <span
                  style={{
                    display: "inline-block",
                    fontSize: "0.72rem",
                    fontWeight: 700,
                    textTransform: "uppercase",
                    letterSpacing: "0.08em",
                    color: "#8c6a28",
                    background: "rgba(197,160,89,0.18)",
                    padding: "3px 10px",
                    borderRadius: "999px",
                    marginBottom: "0.5rem",
                  }}
                >
                  QR Generale • Tutte le {presentations.length} Presentazioni
                </span>
                <h2 style={{ margin: "0 0 0.3rem 0", fontSize: "1.2rem", fontWeight: 700 }}>
                  Hub di Smistamento (/presentazioni)
                </h2>
                <p style={{ margin: "0 0 0.35rem 0", fontSize: "0.86rem", color: "#66625b" }}>
                  Porta il cliente alla pagina con tutti i {presentations.length} format. Ideale per brochure generiche o accoglienza in villa.
                </p>
                <p style={{ margin: "0 0 0.75rem 0", fontSize: "0.78rem", color: "#8c6a28", wordBreak: "break-all" }}>
                  🔗 {PUBLIC_BASE}/presentazioni?src=qr
                </p>
                <div style={{ display: "flex", gap: "1.2rem", flexWrap: "wrap", fontSize: "0.85rem" }}>
                  <span>📱 QR Uniche: <strong>{hubStats.qrScansUnique}</strong></span>
                  <span>🔁 QR Totali: <strong>{hubStats.qrScansTotal}</strong></span>
                  <span>🔗 Link Diretti: <strong>{hubStats.directViewsTotal}</strong></span>
                  <span style={{ color: "#8e8880" }}>Ultima: {formatDateIt(hubStats.lastScanAt)}</span>
                </div>
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: "1rem", flexWrap: "wrap" }}>
                <img
                  src="/api/admin/presentazioni/qr?slug=hub&format=png&size=360"
                  alt="QR Code Hub Presentazioni"
                  width={140}
                  height={140}
                  style={{ borderRadius: "10px", border: "1px solid #e6dfd5", background: "#fff" }}
                />
                <div style={{ display: "flex", flexDirection: "column", gap: "0.45rem" }}>
                  <a
                    href="/api/admin/presentazioni/qr?slug=hub&format=png&download=1"
                    style={btnPrimarySmall}
                  >
                    ⬇️ PNG Stampa
                  </a>
                  <a
                    href="/api/admin/presentazioni/qr?slug=hub&format=svg&download=1"
                    style={btnSecondarySmall}
                  >
                    ⬇️ SVG Vettoriale
                  </a>
                  <button type="button" onClick={() => handleCopyQrLink("hub")} style={btnGhostSmall}>
                    📋 Copia Link QR
                  </button>
                </div>
              </div>
            </div>
          );
        })()}

        {/* Le Presentazioni Specifiche */}
        {presentations.map((p) => {
          const stats = getStatsFor(p.slug);
          return (
            <div
              key={p.slug}
              style={{
                background: "#ffffff",
                border: "1px solid #ece7e0",
                borderRadius: "16px",
                padding: "1.25rem 1.5rem",
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "1.5rem",
                boxShadow: "0 4px 16px rgba(0,0,0,0.03)",
              }}
            >
              {/* Cover + Info + Stats */}
              <div style={{ display: "flex", gap: "1.25rem", flex: "1 1 460px", flexWrap: "wrap", alignItems: "center" }}>
                <div
                  style={{
                    width: "180px",
                    aspectRatio: "16 / 9",
                    borderRadius: "10px",
                    overflow: "hidden",
                    border: "1px solid #ece7e0",
                    background: "#efeae1",
                    flexShrink: 0,
                  }}
                >
                  <img
                    src={p.coverImage}
                    alt={p.title}
                    style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
                  />
                </div>

                <div style={{ flex: "1 1 250px" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", marginBottom: "0.35rem", flexWrap: "wrap" }}>
                    {p.badge && (
                      <span
                        style={{
                          fontSize: "0.7rem",
                          fontWeight: 700,
                          textTransform: "uppercase",
                          letterSpacing: "0.06em",
                          color: "#8c6a28",
                          background: "#f7f1e3",
                          padding: "2px 8px",
                          borderRadius: "6px",
                        }}
                      >
                        {p.badge}
                      </span>
                    )}
                    <span style={{ fontSize: "0.78rem", color: "#8e8880", fontWeight: 600 }}>
                      {p.slides.length} slide
                    </span>
                  </div>

                  <h3 style={{ margin: "0 0 0.25rem 0", fontSize: "1.15rem", fontWeight: 700 }}>{p.title}</h3>
                  <p style={{ margin: "0 0 0.7rem 0", fontSize: "0.85rem", color: "#66625b" }}>{p.subtitle}</p>

                  {/* Stats Pill Row */}
                  <div
                    style={{
                      display: "flex",
                      gap: "1rem",
                      flexWrap: "wrap",
                      fontSize: "0.82rem",
                      padding: "0.45rem 0.75rem",
                      background: "#faf8f5",
                      borderRadius: "8px",
                      border: "1px solid #f0ebe3",
                    }}
                  >
                    <span>
                      📱 QR Uniche: <strong style={{ color: "#e58c2c" }}>{stats.qrScansUnique}</strong>
                    </span>
                    <span>
                      🔁 QR Totali: <strong>{stats.qrScansTotal}</strong>
                    </span>
                    <span>
                      🔗 Diretti: <strong>{stats.directViewsTotal}</strong>
                    </span>
                    <span style={{ color: "#8e8880" }}>Ultima: {formatDateIt(stats.lastScanAt)}</span>
                  </div>
                </div>
              </div>

              {/* QR Preview + Azioni */}
              <div style={{ display: "flex", alignItems: "center", gap: "1rem", flexWrap: "wrap", width: "min(100%, 380px)" }}>
                <img
                  src={`/api/admin/presentazioni/qr?slug=${encodeURIComponent(p.slug)}&format=png&size=360`}
                  alt={`QR Code ${p.title}`}
                  width={140}
                  height={140}
                  style={{ borderRadius: "10px", border: "1px solid #e6dfd5", background: "#fff" }}
                />

                <div className="tda-sym-grid-2" style={{ display: "flex", flexDirection: "column", gap: "0.45rem", flex: "1 1 180px", minWidth: 0 }}>
                  <a
                    href={`/api/admin/presentazioni/qr?slug=${encodeURIComponent(p.slug)}&format=png&download=1`}
                    style={btnPrimarySmall}
                  >
                    ⬇️ PNG Stampa
                  </a>
                  <a
                    href={`/api/admin/presentazioni/qr?slug=${encodeURIComponent(p.slug)}&format=svg&download=1`}
                    style={btnSecondarySmall}
                  >
                    ⬇️ SVG Vettoriale
                  </a>
                  <button type="button" onClick={() => openEditor(p)} style={btnGhostSmall}>
                    ✏️ Modifica Presentazione
                  </button>
                  <div style={{ display: "flex", gap: "0.4rem" }}>
                    <button
                      type="button"
                      onClick={() => handleCopyQrLink(p.slug)}
                      style={{ ...btnGhostSmall, flex: 1 }}
                      title="Copia link con tracking QR"
                    >
                      📋 Copia Link QR
                    </button>
                    <a
                      href={`${PUBLIC_BASE}/presentazioni/${encodeURIComponent(p.slug)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={btnGhostSmall}
                      title="Apri presentazione"
                    >
                      🔗 Apri
                    </a>
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Tabella Ultime Scansioni */}
      <div
        style={{
          background: "#ffffff",
          border: "1px solid #ece7e0",
          borderRadius: "16px",
          padding: "1.35rem 1.5rem",
          boxShadow: "0 4px 14px rgba(0,0,0,0.03)",
        }}
      >
        <h2 style={{ margin: "0 0 1rem 0", fontSize: "1.1rem", fontWeight: 700 }}>
          📊 Ultime Scansioni &amp; Aperture
        </h2>
        {!analytics.recentEvents || analytics.recentEvents.length === 0 ? (
          <p style={{ margin: 0, color: "#8e8880", fontSize: "0.9rem" }}>
            Nessuna scansione registrata finora. Appena un cliente inquadra un QR Code dai preventivi apparirà qui in tempo reale.
          </p>
        ) : (
          <>
          <div className="tda-desktop-only-sm" style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.86rem" }}>
              <thead>
                <tr style={{ borderBottom: "1px solid #ece7e0", textAlign: "left", color: "#6e6a63" }}>
                  <th style={{ padding: "0.6rem 0.5rem" }}>Data / Ora</th>
                  <th style={{ padding: "0.6rem 0.5rem" }}>Presentazione</th>
                  <th style={{ padding: "0.6rem 0.5rem" }}>Sorgente</th>
                  <th style={{ padding: "0.6rem 0.5rem" }}>Dispositivo</th>
                  <th style={{ padding: "0.6rem 0.5rem" }}>Tipo</th>
                </tr>
              </thead>
              <tbody>
                {analytics.recentEvents.slice(0, 30).map((ev, idx) => (
                  <tr key={`${ev.timestamp}-${idx}`} style={{ borderBottom: "1px solid #f5f2ed" }}>
                    <td style={{ padding: "0.55rem 0.5rem", whiteSpace: "nowrap" }}>{formatDateIt(ev.timestamp)}</td>
                    <td style={{ padding: "0.55rem 0.5rem", fontWeight: 600 }}>
                      {slugTitleMap[ev.slug] || ev.slug}
                    </td>
                    <td style={{ padding: "0.55rem 0.5rem" }}>
                      {ev.source === "qr" ? (
                        <span style={{ color: "#b45309", fontWeight: 700 }}>📱 QR Code</span>
                      ) : (
                        <span style={{ color: "#2d5a27" }}>🔗 Link Diretto</span>
                      )}
                    </td>
                    <td style={{ padding: "0.55rem 0.5rem", color: "#66625b" }}>{ev.device}</td>
                    <td style={{ padding: "0.55rem 0.5rem" }}>
                      {ev.isUnique ? (
                        <span
                          style={{
                            background: "#ecfdf5",
                            color: "#047857",
                            padding: "2px 8px",
                            borderRadius: "999px",
                            fontSize: "0.75rem",
                            fontWeight: 600,
                          }}
                        >
                          Nuova
                        </span>
                      ) : (
                        <span style={{ color: "#8e8880", fontSize: "0.78rem" }}>Ritorno</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="tda-mobile-only-sm">
            <div style={{ display: "grid", gap: "0.55rem" }}>
              {analytics.recentEvents.slice(0, 30).map((ev, idx) => (
                <div key={`mob-scan-${ev.timestamp}-${idx}`} style={{ padding: "0.7rem 0.85rem", borderRadius: "10px", border: "1px solid #ece7e0", background: "#faf8f5", display: "grid", gap: "0.25rem", fontSize: "0.82rem" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.4rem" }}>
                    <strong style={{ color: "#1e1b18" }}>{slugTitleMap[ev.slug] || ev.slug}</strong>
                    <span style={{ fontSize: "0.72rem", fontWeight: 700, color: ev.source === "qr" ? "#b45309" : "#2d5a27" }}>
                      {ev.source === "qr" ? "📱 QR" : "🔗 Link"}
                    </span>
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", color: "#6e6a63", fontSize: "0.76rem", flexWrap: "wrap", gap: "0.35rem" }}>
                    <span>{formatDateIt(ev.timestamp)} · {ev.device}</span>
                    <span>{ev.isUnique ? "✨ Nuova" : "Ritorno"}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
          </>
        )}
      </div>

      {/* Modale Editor Presentazione (Bottega Noce) */}
      {draft && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(20, 18, 15, 0.65)",
            backdropFilter: "blur(4px)",
            zIndex: 2000,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "1.5rem",
          }}
        >
          <div
            style={{
              background: "#ffffff",
              borderRadius: "18px",
              width: "100%",
              maxWidth: "980px",
              maxHeight: "90vh",
              display: "flex",
              flexDirection: "column",
              overflow: "hidden",
              boxShadow: "0 24px 60px rgba(0,0,0,0.28)",
            }}
          >
            {/* Header Modale */}
            <div
              style={{
                padding: "1.15rem 1.5rem",
                borderBottom: "1px solid #ece7e0",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                background: "#faf8f5",
              }}
            >
              <div>
                <h2 style={{ margin: 0, fontSize: "1.2rem", fontWeight: 700 }}>
                  ✏️ Modifica Presentazione — {draft.slug}
                </h2>
                <span style={{ fontSize: "0.8rem", color: "#6e6a63" }}>
                  Le modifiche alle slide vengono ottimizzate in WebP 2K su Cloudflare R2.
                </span>
              </div>
              <button
                type="button"
                onClick={closeEditor}
                style={{
                  background: "none",
                  border: "1px solid #dfd8ce",
                  borderRadius: "8px",
                  padding: "0.35rem 0.7rem",
                  cursor: "pointer",
                  fontWeight: 600,
                }}
              >
                ✕ Chiudi
              </button>
            </div>

            {/* Body Scrollabile */}
            <div style={{ padding: "1.5rem", overflowY: "auto", flex: 1 }}>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 240px), 1fr))",
                  gap: "1rem",
                  marginBottom: "1.5rem",
                }}
              >
                <div>
                  <label style={labelStyle}>Titolo</label>
                  <input
                    type="text"
                    value={draft.title}
                    onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                    style={inputStyle}
                  />
                </div>
                <div>
                  <label style={labelStyle}>Badge Categoria</label>
                  <input
                    type="text"
                    value={draft.badge || ""}
                    onChange={(e) => setDraft({ ...draft, badge: e.target.value })}
                    style={inputStyle}
                  />
                </div>
                <div style={{ gridColumn: "1 / -1" }}>
                  <label style={labelStyle}>Sottotitolo</label>
                  <input
                    type="text"
                    value={draft.subtitle}
                    onChange={(e) => setDraft({ ...draft, subtitle: e.target.value })}
                    style={inputStyle}
                  />
                </div>
                <div style={{ gridColumn: "1 / -1" }}>
                  <label style={labelStyle}>Descrizione (SEO &amp; Anteprima)</label>
                  <textarea
                    rows={2}
                    value={draft.description}
                    onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                    style={{ ...inputStyle, resize: "vertical" }}
                  />
                </div>
              </div>

              {/* Gestione Slide */}
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: "0.75rem",
                  marginBottom: "1rem",
                }}
              >
                <h3 style={{ margin: 0, fontSize: "1rem", fontWeight: 700 }}>
                  Slide ({draft.slides.length})
                </h3>
                <label
                  style={{
                    padding: "0.5rem 1rem",
                    borderRadius: "8px",
                    background: uploadingSlides ? "#d6d0c7" : "#2d5a27",
                    color: "#ffffff",
                    fontSize: "0.85rem",
                    fontWeight: 600,
                    cursor: uploadingSlides ? "wait" : "pointer",
                  }}
                >
                  {uploadingSlides ? "⏳ Caricamento su R2..." : "➕ Carica Nuove Slide (PNG / JPG / WebP)"}
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    disabled={uploadingSlides}
                    onChange={(e) => {
                      void handleUploadSlides(e.target.files);
                      e.target.value = "";
                    }}
                    style={{ display: "none" }}
                  />
                </label>
              </div>

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fill, minmax(170px, 1fr))",
                  gap: "0.85rem",
                }}
              >
                {draft.slides.map((slide, idx) => (
                  <div
                    key={`${slide.imageUrl}-${idx}`}
                    style={{
                      border: "1px solid #ece7e0",
                      borderRadius: "10px",
                      overflow: "hidden",
                      background: "#faf8f5",
                    }}
                  >
                    <div style={{ aspectRatio: "16 / 9", background: "#18191b" }}>
                      <img
                        src={slide.imageUrl}
                        alt={`Slide ${idx + 1}`}
                        style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
                      />
                    </div>
                    <div
                      style={{
                        padding: "0.45rem 0.5rem",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        fontSize: "0.78rem",
                      }}
                    >
                      <span style={{ fontWeight: 700 }}>Slide {idx + 1}</span>
                      <div style={{ display: "flex", gap: "0.25rem" }}>
                        <button
                          type="button"
                          onClick={() => moveSlide(idx, -1)}
                          disabled={idx === 0}
                          style={miniIconBtn}
                          title="Sposta indietro"
                        >
                          ←
                        </button>
                        <button
                          type="button"
                          onClick={() => moveSlide(idx, 1)}
                          disabled={idx === draft.slides.length - 1}
                          style={miniIconBtn}
                          title="Sposta avanti"
                        >
                          →
                        </button>
                        <button
                          type="button"
                          onClick={() => removeSlide(idx)}
                          style={{ ...miniIconBtn, color: "#b91c1c" }}
                          title="Rimuovi slide"
                        >
                          🗑️
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Footer Modale */}
            <div
              style={{
                padding: "1rem 1.5rem",
                borderTop: "1px solid #ece7e0",
                display: "flex",
                justifyContent: "flex-end",
                gap: "0.75rem",
                background: "#faf8f5",
              }}
            >
              <button type="button" onClick={closeEditor} style={btnSecondarySmall}>
                Annulla
              </button>
              <button
                type="button"
                onClick={handleSaveDraft}
                disabled={savingManifest || uploadingSlides}
                style={{
                  ...btnPrimarySmall,
                  border: "none",
                  cursor: savingManifest ? "wait" : "pointer",
                  padding: "0.55rem 1.25rem",
                }}
              >
                {savingManifest ? "⏳ Salvataggio..." : "💾 Salva Modifiche"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Toast */}
      {toast && (
        <div
          style={{
            position: "fixed",
            bottom: "24px",
            right: "24px",
            background: "#1e1b18",
            color: "#ffffff",
            padding: "0.75rem 1.25rem",
            borderRadius: "12px",
            fontSize: "0.9rem",
            fontWeight: 600,
            boxShadow: "0 10px 30px rgba(0,0,0,0.25)",
            border: "1px solid #c5a059",
            zIndex: 3000,
          }}
        >
          {toast}
        </div>
      )}
    </div>
  );
}

const btnPrimarySmall: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  gap: "0.35rem",
  padding: "0.48rem 0.85rem",
  borderRadius: "8px",
  background: "linear-gradient(90deg, #e58c2c 0%, #d47b1e 100%)",
  color: "#ffffff",
  textDecoration: "none",
  fontSize: "0.82rem",
  fontWeight: 600,
  textAlign: "center",
};

const btnSecondarySmall: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  gap: "0.35rem",
  padding: "0.45rem 0.85rem",
  borderRadius: "8px",
  background: "#ffffff",
  border: "1px solid #dfd8ce",
  color: "#242220",
  textDecoration: "none",
  fontSize: "0.82rem",
  fontWeight: 600,
  cursor: "pointer",
  textAlign: "center",
};

const btnGhostSmall: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  padding: "0.4rem 0.65rem",
  borderRadius: "8px",
  background: "#faf8f5",
  border: "1px solid #e6dfd5",
  color: "#242220",
  textDecoration: "none",
  fontSize: "0.8rem",
  fontWeight: 600,
  cursor: "pointer",
};

const labelStyle: React.CSSProperties = {
  display: "block",
  fontSize: "0.8rem",
  fontWeight: 700,
  color: "#514d48",
  marginBottom: "0.3rem",
};

const inputStyle: React.CSSProperties = {
  width: "100%",
  padding: "0.55rem 0.75rem",
  borderRadius: "8px",
  border: "1px solid #dfd8ce",
  fontSize: "0.9rem",
  color: "#242220",
  boxSizing: "border-box",
};

const miniIconBtn: React.CSSProperties = {
  background: "#ffffff",
  border: "1px solid #dfd8ce",
  borderRadius: "5px",
  padding: "0.15rem 0.4rem",
  cursor: "pointer",
  fontSize: "0.75rem",
  fontWeight: 600,
};
