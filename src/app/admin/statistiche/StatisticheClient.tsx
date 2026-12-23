"use client";

import React, { useMemo, useState, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  buildMonthlyBuckets,
  CATEGORY_LABELS,
  computeConversionByCategory,
  computeYoYComparison,
  LOCATION_LABELS,
  type RealStatisticsBundle,
  type StatCategoryKey,
  type StatLocationKey,
} from "@/lib/statisticheEngine";
import { syncGCalLiveAction } from "@/app/admin/calendario/gcalActions";

import ExecutiveStatsView from "@/components/admin/ExecutiveStatsView";

interface StatisticheClientProps {
  bundle: RealStatisticsBundle;
  crystallizedCount?: number;
}

const GIORNI_SET = ["Dom", "Lun", "Mar", "Mer", "Gio", "Ven", "Sab"];

function formatDateIt(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
}

export default function StatisticheClient({ bundle, crystallizedCount = 0 }: StatisticheClientProps) {
  const router = useRouter();
  const currentYear = Number(bundle.referenceDateIso?.slice(0, 4)) || 2026;
  const defaultYear = bundle.anniDisponibili.includes(currentYear)
    ? currentYear
    : bundle.anniDisponibili[bundle.anniDisponibili.length - 1] || currentYear;
  const [backfillBusy, setBackfillBusy] = useState(false);
  const [backfillMsg, setBackfillMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const handleBackfill2013 = async () => {
    if (backfillBusy) return;
    setBackfillBusy(true);
    setBackfillMsg(null);
    try {
      const res = await syncGCalLiveAction({
        fullSync: true,
        timeMinOverride: "2013-01-01T00:00:00.000Z",
      });
      if (res?.success) {
        setBackfillMsg({
          ok: true,
          text: `Storico importato e cristallizzato dal 2013 (${res.count ?? 0} eventi sincronizzati). Aggiornamento grafici...`,
        });
        router.refresh();
      } else {
        const err = String(res?.error || "");
        const needsOAuth = err.includes("non_connesso") || err.includes("refresh_token");
        setBackfillMsg({
          ok: false,
          text: needsOAuth
            ? "Collega prima Google Calendar da Calendario → Connetti Google (account segreteriatda@gmail.com), poi ripeti il click."
            : `Sincronizzazione storica non completata: ${err || "riprova tra poco"}.`,
        });
      }
    } catch (e: any) {
      setBackfillMsg({ ok: false, text: e?.message || "Errore durante l'importazione storica dal 2013." });
    } finally {
      setBackfillBusy(false);
    }
  };

  const [activeTab, setActiveTab] = useState<"panoramica" | "operativo" | "yoy" | "conversione" | "spazi">("panoramica");
  const [selectedYear, setSelectedYear] = useState<number | "all">(defaultYear);

  // Filtri Controllo Operativo
  const [filterPreset, setFilterPreset] = useState<string>("all");
  const [startDate, setStartDate] = useState<string>("");
  const [endDate, setEndDate] = useState<string>("");
  const [locationFilter, setLocationFilter] = useState<string>("all");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [searchText, setSearchText] = useState<string>("");
  const [showAllRows, setShowAllRows] = useState<boolean>(false);

  // Filtri Confronto YoY Mese per Mese
  const [yoyYearA, setYoyYearA] = useState<number>(currentYear);
  const [yoyYearB, setYoyYearB] = useState<number>(currentYear - 1);
  const [yoyMacro, setYoyMacro] = useState<"all" | "wedding" | "cerimonie" | "privato" | "corporate">("all");
  const [yoyLocation, setYoyLocation] = useState<"all" | "laterradegliaranci" | "villa_pagodina">("all");

  // Filtro Anno Conversione
  const [convYear, setConvYear] = useState<number | "all">(currentYear);

  // Gestione query param opzionale (?preset=openday)
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("preset") === "openday") {
      setFilterPreset("wedding2026");
      setCategoryFilter("wedding");
    }
  }, []);

  const commercialEvents = useMemo(
    () => bundle.events.filter((e) => !e.isAmici),
    [bundle.events]
  );

  // Preset 1-Click per le domande di Roberto
  const handleApplyPreset = (preset: string) => {
    setFilterPreset(preset);
    setShowAllRows(false);
    setSearchText("");
    if (preset === "estate2026") {
      setSelectedYear(2026);
      setStartDate("2026-06-01");
      setEndDate("2026-08-31");
      setCategoryFilter("wedding");
      setStatusFilter("all");
      setLocationFilter("all");
    } else if (preset === "wedding2027") {
      setSelectedYear(2027);
      setStartDate("2027-01-01");
      setEndDate("2027-12-31");
      setCategoryFilter("wedding");
      setStatusFilter("all");
      setLocationFilter("all");
    } else if (preset === "cerimonie2026") {
      setSelectedYear(2026);
      setStartDate("2026-01-01");
      setEndDate("2026-12-31");
      setCategoryFilter("cerimonie");
      setStatusFilter("all");
      setLocationFilter("all");
    } else if (preset === "cerimonie2027") {
      setSelectedYear(2027);
      setStartDate("2027-01-01");
      setEndDate("2027-12-31");
      setCategoryFilter("cerimonie");
      setStatusFilter("all");
      setLocationFilter("all");
    } else if (preset === "pagodina") {
      setSelectedYear("all");
      setStartDate("");
      setEndDate("");
      setCategoryFilter("all");
      setStatusFilter("all");
      setLocationFilter("villa_pagodina");
    } else if (preset === "opzioni") {
      setSelectedYear("all");
      setStartDate("");
      setEndDate("");
      setCategoryFilter("all");
      setStatusFilter("opzione_verbale");
      setLocationFilter("all");
    } else {
      setSelectedYear(defaultYear);
      setStartDate("");
      setEndDate("");
      setCategoryFilter("all");
      setStatusFilter("all");
      setLocationFilter("all");
    }
  };

  // Eventi filtrati nel tab Operativo (esclusi amici)
  const filteredEvents = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return commercialEvents.filter((e) => {
      if (startDate && e.data < startDate) return false;
      if (endDate && e.data > endDate) return false;
      if (!startDate && !endDate && selectedYear !== "all" && e.year !== selectedYear) return false;

      if (locationFilter !== "all") {
        if (locationFilter === "tda_all" && e.location === "villa_pagodina") return false;
        else if (locationFilter !== "tda_all" && e.location !== locationFilter) return false;
      }

      if (categoryFilter !== "all") {
        if (categoryFilter === "cerimonie") {
          if (e.category !== "comunione" && e.category !== "battesimo") return false;
        } else if (categoryFilter === "feste_private") {
          if (e.macroType !== "privato") return false;
        } else if (e.category !== categoryFilter) {
          return false;
        }
      }

      if (statusFilter !== "all" && e.stato !== statusFilter) return false;

      if (q) {
        const hay = `${e.cliente} ${e.titolo} ${e.telefono || ""} ${e.note || ""} ${e.locationLabel} ${e.categoryLabel}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }

      return true;
    });
  }, [commercialEvents, startDate, endDate, selectedYear, locationFilter, categoryFilter, statusFilter, searchText]);

  // Metriche operative reali sul perimetro filtrato
  const metrics = useMemo(() => {
    const totale = filteredEvents.length;
    const confermati = filteredEvents.filter((e) => !e.isVerbalOption).length;
    const opzioni = filteredEvents.filter((e) => e.isVerbalOption).length;
    const tda = filteredEvents.filter((e) => e.location !== "villa_pagodina").length;
    const pagodina = filteredEvents.filter((e) => e.location === "villa_pagodina").length;
    const salaBianca = filteredEvents.filter((e) => e.location === "sala_bianca").length;
    const salaTufo = filteredEvents.filter((e) => e.location === "sala_tufo").length;
    const wedding = filteredEvents.filter((e) => e.category === "wedding").length;
    const comunioni = filteredEvents.filter((e) => e.category === "comunione").length;
    const battesimi = filteredEvents.filter((e) => e.category === "battesimo").length;
    const privati = filteredEvents.filter((e) => e.macroType === "privato" || e.macroType === "corporate").length;
    const pranzi = filteredEvents.filter((e) => e.turno === "pranzo").length;
    const cene = filteredEvents.filter((e) => e.turno === "cena").length;
    return {
      totale,
      confermati,
      opzioni,
      tda,
      pagodina,
      salaBianca,
      salaTufo,
      wedding,
      comunioni,
      battesimi,
      privati,
      pranzi,
      cene,
    };
  }, [filteredEvents]);

  // Stagionalità mensile calcolata LIVE sul perimetro filtrato
  const monthlyBuckets = useMemo(() => buildMonthlyBuckets(filteredEvents), [filteredEvents]);
  const maxMonthVal = useMemo(
    () => Math.max(...monthlyBuckets.map((m) => m.eventi), 1),
    [monthlyBuckets]
  );

  // Confronto Storico Mese per Mese + YTD a Parità di Data
  const yoy = useMemo(
    () =>
      computeYoYComparison({
        events: bundle.events,
        yearA: yoyYearA,
        yearB: yoyYearB,
        referenceDateIso: bundle.referenceDateIso,
        macroFilter: yoyMacro,
        locationFilter: yoyLocation,
      }),
    [bundle.events, bundle.referenceDateIso, yoyYearA, yoyYearB, yoyMacro, yoyLocation]
  );

  const yoyMaxBar = useMemo(
    () => Math.max(...yoy.months.map((m) => Math.max(m.yearA, m.yearB)), 1),
    [yoy.months]
  );

  // Funnel Conversione Appuntamenti -> Eventi per Tipologia
  const conversionRows = useMemo(
    () =>
      computeConversionByCategory({
        events: bundle.events,
        appointments: bundle.appointments,
        year: convYear,
      }),
    [bundle.events, bundle.appointments, convYear]
  );

  const convSummary = useMemo(() => {
    const scopedAppts = bundle.appointments.filter((a) => convYear === "all" || a.year === convYear);
    const totalAppts = scopedAppts.length;
    const converted = scopedAppts.filter((a) => a.converted).length;
    const weddingAppts = scopedAppts.filter((a) => a.isWedding);
    const weddingConv = weddingAppts.filter((a) => a.converted).length;
    const privAppts = scopedAppts.filter((a) => !a.isWedding);
    const privConv = privAppts.filter((a) => a.converted).length;
    return {
      totalAppts,
      converted,
      rate: totalAppts > 0 ? Math.round((converted / totalAppts) * 1000) / 10 : null,
      weddingTotal: weddingAppts.length,
      weddingConv,
      weddingRate: weddingAppts.length > 0 ? Math.round((weddingConv / weddingAppts.length) * 1000) / 10 : null,
      privTotal: privAppts.length,
      privConv,
      privRate: privAppts.length > 0 ? Math.round((privConv / privAppts.length) * 1000) / 10 : null,
    };
  }, [bundle.appointments, convYear]);

  // Distribuzione per Spazi e Giorni della Settimana (Tab Spazi)
  const spaceBreakdown = useMemo(() => {
    const keys: StatLocationKey[] = [
      "laterradegliaranci",
      "sala_bianca",
      "sala_tufo",
      "giardino",
      "villa_pagodina",
    ];
    return keys.map((k) => {
      const list = filteredEvents.filter((e) => e.location === k);
      return {
        key: k,
        label: LOCATION_LABELS[k],
        count: list.length,
        confermati: list.filter((e) => !e.isVerbalOption).length,
        opzioni: list.filter((e) => e.isVerbalOption).length,
        pct: filteredEvents.length > 0 ? Math.round((list.length / filteredEvents.length) * 1000) / 10 : 0,
      };
    });
  }, [filteredEvents]);

  const weekdayBreakdown = useMemo(() => {
    const order = [1, 2, 3, 4, 5, 6, 0]; // Lun -> Dom
    const counts = order.map((dow) => ({
      dow,
      label: GIORNI_SET[dow],
      count: filteredEvents.filter((e) => e.dayOfWeek === dow).length,
      isWeekend: dow === 5 || dow === 6 || dow === 0,
    }));
    const max = Math.max(...counts.map((c) => c.count), 1);
    return { counts, max };
  }, [filteredEvents]);

  const visibleRows = showAllRows ? filteredEvents : filteredEvents.slice(0, 60);

  const yearsForPills = useMemo(() => {
    const base = bundle.anniDisponibili.filter((y) => y >= 2013);
    return base.length > 0 ? base : [currentYear - 1, currentYear, currentYear + 1];
  }, [bundle.anniDisponibili, currentYear]);

  const spanYears = Math.max(1, bundle.totaleAnniCoperti.maxYear - bundle.totaleAnniCoperti.minYear + 1);

  return (
    <div style={{ maxWidth: "1320px", margin: "0 auto", fontFamily: "'Outfit', sans-serif", paddingBottom: "4rem" }}>
      {/* HEADER E SELETTORE ANNI */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "1.5rem", flexWrap: "wrap", gap: "1rem" }}>
        <div style={{ flex: "1 1 500px", minWidth: 0 }}>
          <span style={{ textTransform: "uppercase", letterSpacing: "2px", fontSize: "0.8rem", color: "#e58c2c", fontWeight: 800 }}>
            STORICO COMPLETO {bundle.totaleAnniCoperti.minYear}–{bundle.totaleAnniCoperti.maxYear} ({spanYears} {spanYears === 1 ? "ANNO" : "ANNI"} DI DATI REALI)
          </span>
          <h1 style={{ margin: "0.3rem 0 0 0", color: "#1e1b18", fontSize: "2.25rem", fontFamily: "Georgia, serif" }}>
            📊 Statistiche Eventi, YoY &amp; Conversioni
          </h1>
          <p style={{ margin: "0.4rem 0 0 0", color: "#64748b", fontSize: "0.94rem" }}>
            Dati reali da Supabase EU &amp; Google Calendar ({formatDateIt(bundle.totaleAnniCoperti.minDate)} → {formatDateIt(bundle.totaleAnniCoperti.maxDate)}):{" "}
            <strong>{bundle.totaliGlobali.ricevimentiTotali} ricevimenti</strong> ({bundle.totaliGlobali.confermatiTotali} confermati, {bundle.totaliGlobali.opzioniTotali} opzioni ⏳) &bull;{" "}
            <strong>{bundle.totaliGlobali.appuntamentiTotali} appuntamenti</strong>
            {bundle.totaliGlobali.amiciTotali > 0 && ` • ${bundle.totaliGlobali.amiciTotali} eventi amici esclusi dai conteggi commerciali`}.
          </p>
        </div>

        {/* Badge Archivio Permanente + Import Storico 2013 + Link Calendario */}
        <div style={{ display: "flex", gap: "0.6rem", alignItems: "center", flexWrap: "wrap", flexShrink: 0 }}>
          <span
            style={{
              padding: "0.45rem 0.85rem",
              borderRadius: "999px",
              background: "#ecfdf5",
              border: "1px solid #a7f3d0",
              color: "#166534",
              fontSize: "0.8rem",
              fontWeight: 700,
            }}
          >
            🔒 Appuntamenti Cristallizzati: {crystallizedCount || bundle.totaliGlobali.appuntamentiTotali}
          </span>
          <button
            type="button"
            onClick={handleBackfill2013}
            disabled={backfillBusy}
            style={{
              padding: "0.48rem 0.95rem",
              background: backfillBusy ? "#d6cfc5" : "linear-gradient(135deg, #e58c2c 0%, #c8741e 100%)",
              color: "#fff",
              border: "none",
              borderRadius: "10px",
              fontSize: "0.82rem",
              fontWeight: 700,
              cursor: backfillBusy ? "wait" : "pointer",
            }}
          >
            {backfillBusy ? "⏳ Importazione 2013…" : "📥 Sincronizza Storico dal 2013"}
          </button>
          <Link
            href="/admin/calendario"
            style={{
              padding: "0.48rem 0.95rem",
              background: "#1e1b18",
              color: "#fff",
              borderRadius: "10px",
              fontSize: "0.82rem",
              fontWeight: 700,
              textDecoration: "none",
            }}
          >
            🗓️ Apri Calendario
          </Link>
        </div>
      </div>

      {backfillMsg && (
        <div
          role="status"
          style={{
            marginBottom: "1rem",
            padding: "0.8rem 1rem",
            borderRadius: "12px",
            background: backfillMsg.ok ? "#f0fdf4" : "#fffbeb",
            border: `1px solid ${backfillMsg.ok ? "#86efac" : "#fcd34d"}`,
            color: backfillMsg.ok ? "#166534" : "#92400e",
            fontSize: "0.88rem",
            fontWeight: 600,
          }}
        >
          {backfillMsg.ok ? "✅ " : "ℹ️ "}
          {backfillMsg.text}
        </div>
      )}

      {/* NAVIGAZIONE 5 TAB ANALITICHE */}
      <div
        className="tda-stats-tabs"
        style={{
          marginBottom: "1.4rem",
          background: "#f8f6f2",
          padding: "0.4rem",
          borderRadius: "14px",
          border: "1px solid #e7e1d6",
        }}
      >
        {[
          { key: "panoramica", label: "✨ Colpo d'Occhio" },
          { key: "operativo", label: "📊 Controllo Operativo" },
          { key: "yoy", label: "📈 Confronto YoY" },
          { key: "conversione", label: "🎯 Conversione Visite" },
          { key: "spazi", label: "🏛️ Spazi & Extra" },
        ].map((t) => {
          const active = activeTab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => setActiveTab(t.key as typeof activeTab)}
              style={{
                padding: "0.68rem 0.75rem",
                borderRadius: "10px",
                border: "none",
                background: active ? "#1e1b18" : "transparent",
                color: active ? "#ffffff" : "#475569",
                fontWeight: 700,
                fontSize: "0.84rem",
                cursor: "pointer",
                fontFamily: "inherit",
                transition: "all 0.15s ease",
              }}
            >
              {t.label}
            </button>
          );
        })}
      </div>

      {/* ===================================================================== */}
      {/* TAB 0: COLPO D'OCCHIO & TREND DIREZIONE (ROBERTO)                     */}
      {/* ===================================================================== */}
      {activeTab === "panoramica" && (
        <ExecutiveStatsView
          bundle={bundle}
          onOpenEventsFilter={(opts) => {
            setFilterPreset("custom");
            setShowAllRows(false);
            setStartDate("");
            setEndDate("");
            setStatusFilter("all");
            setSearchText("");
            setSelectedYear(opts.year !== undefined ? opts.year : "all");
            setCategoryFilter(opts.category || "all");
            setLocationFilter(opts.location || "all");
            setActiveTab("operativo");
          }}
        />
      )}

      {/* ===================================================================== */}
      {/* TAB 1: CONTROLLO OPERATIVO & REGISTRO EVENTI                          */}
      {/* ===================================================================== */}
      {activeTab === "operativo" && (
        <>
          {/* Selettore Anno + Preset 1-Click di Roberto */}
          <div
            style={{
              background: "#ffffff",
              borderRadius: "18px",
              border: "1px solid #e8e2d8",
              padding: "1.3rem 1.5rem",
              marginBottom: "1.6rem",
              boxShadow: "0 4px 16px rgba(0,0,0,0.03)",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.8rem", marginBottom: "1rem" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                <span style={{ fontSize: "1.15rem" }}>📅</span>
                <span style={{ fontSize: "0.82rem", fontWeight: 800, color: "#1e1b18", textTransform: "uppercase", letterSpacing: "1px" }}>
                  Anno di Riferimento ({bundle.totaleAnniCoperti.minYear}–{bundle.totaleAnniCoperti.maxYear}):
                </span>
              </div>

              <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", background: "#f1f5f9", padding: "5px", borderRadius: "12px" }}>
                {yearsForPills.map((y) => {
                  const isSel = selectedYear === y && !startDate && !endDate;
                  return (
                    <button
                      key={y}
                      type="button"
                      onClick={() => {
                        setSelectedYear(y);
                        setFilterPreset("all");
                        setStartDate("");
                        setEndDate("");
                        setShowAllRows(false);
                      }}
                      style={{
                        padding: "0.45rem 0.9rem",
                        borderRadius: "8px",
                        border: "none",
                        fontWeight: 700,
                        fontSize: "0.85rem",
                        cursor: "pointer",
                        background: isSel ? "#1e1b18" : "transparent",
                        color: isSel ? "#fff" : "#475569",
                      }}
                    >
                      {y} {y === currentYear ? "★" : ""}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => {
                    setSelectedYear("all");
                    setFilterPreset("all");
                    setStartDate("");
                    setEndDate("");
                    setShowAllRows(false);
                  }}
                  style={{
                    padding: "0.45rem 0.9rem",
                    borderRadius: "8px",
                    border: "none",
                    fontWeight: 700,
                    fontSize: "0.85rem",
                    cursor: "pointer",
                    background: selectedYear === "all" && !startDate && !endDate ? "#e58c2c" : "transparent",
                    color: selectedYear === "all" && !startDate && !endDate ? "#fff" : "#475569",
                  }}
                >
                  Tutti ({bundle.totaliGlobali.ricevimentiTotali})
                </button>
              </div>
            </div>

            {/* Domande Rapide 1-Click */}
            <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", alignItems: "center", marginBottom: "1rem" }}>
              {[
                { key: "estate2026", label: "⭐ Matrimoni Estate 2026 (Giu–Ago)" },
                { key: "wedding2027", label: "💍 Matrimoni 2027" },
                { key: "cerimonie2026", label: "🕊️ Comunioni & Battesimi 2026" },
                { key: "cerimonie2027", label: "🕊️ Comunioni & Battesimi 2027" },
                { key: "pagodina", label: "🏛️ Villa Pagodina (Tutti)" },
                { key: "opzioni", label: "⏳ Opzioni (7gg)" },
              ].map((p) => {
                const active = filterPreset === p.key;
                return (
                  <button
                    key={p.key}
                    type="button"
                    onClick={() => handleApplyPreset(p.key)}
                    style={{
                      padding: "0.48rem 0.85rem",
                      borderRadius: "10px",
                      border: active ? "2px solid #e58c2c" : "1px solid #e2e8f0",
                      background: active ? "#fff7ed" : "#faf8f5",
                      color: active ? "#b45f0c" : "#1e1b18",
                      fontWeight: 700,
                      fontSize: "0.82rem",
                      cursor: "pointer",
                    }}
                  >
                    {p.label}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => handleApplyPreset("all")}
                style={{
                  padding: "0.48rem 0.8rem",
                  borderRadius: "10px",
                  border: "1px solid #e2e8f0",
                  background: "#fff",
                  color: "#64748b",
                  fontWeight: 600,
                  fontSize: "0.8rem",
                  cursor: "pointer",
                }}
              >
                🔄 Reset
              </button>
            </div>

            {/* Barra Filtri Liberi */}
            <div
              style={{
                paddingTop: "0.95rem",
                borderTop: "1px solid #f1f5f9",
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(165px, 1fr))",
                gap: "0.75rem",
              }}
            >
              <div>
                <label style={{ display: "block", fontSize: "0.73rem", fontWeight: 700, color: "#64748b", marginBottom: "0.2rem" }}>
                  Dal giorno
                </label>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => {
                    setStartDate(e.target.value);
                    setFilterPreset("custom");
                  }}
                  style={{ width: "100%", padding: "0.45rem 0.6rem", borderRadius: "8px", border: "1px solid #cbd5e1", fontSize: "0.84rem" }}
                />
              </div>
              <div>
                <label style={{ display: "block", fontSize: "0.73rem", fontWeight: 700, color: "#64748b", marginBottom: "0.2rem" }}>
                  Al giorno
                </label>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => {
                    setEndDate(e.target.value);
                    setFilterPreset("custom");
                  }}
                  style={{ width: "100%", padding: "0.45rem 0.6rem", borderRadius: "8px", border: "1px solid #cbd5e1", fontSize: "0.84rem" }}
                />
              </div>
              <div>
                <label style={{ display: "block", fontSize: "0.73rem", fontWeight: 700, color: "#64748b", marginBottom: "0.2rem" }}>
                  Struttura / Sala
                </label>
                <select
                  value={locationFilter}
                  onChange={(e) => {
                    setLocationFilter(e.target.value);
                    setFilterPreset("custom");
                  }}
                  style={{ width: "100%", padding: "0.45rem 0.6rem", borderRadius: "8px", border: "1px solid #cbd5e1", fontSize: "0.84rem", background: "#fff" }}
                >
                  <option value="all">Tutte le Strutture</option>
                  <option value="tda_all">🌿 Tutte le sale TDA</option>
                  <option value="laterradegliaranci">🌿 TDA · Intera Location</option>
                  <option value="sala_bianca">🏛️ TDA · Sala Bianca</option>
                  <option value="sala_tufo">🏛️ TDA · Sala Tufo</option>
                  <option value="villa_pagodina">🏛️ Villa Pagodina</option>
                </select>
              </div>
              <div>
                <label style={{ display: "block", fontSize: "0.73rem", fontWeight: 700, color: "#64748b", marginBottom: "0.2rem" }}>
                  Tipologia Evento
                </label>
                <select
                  value={categoryFilter}
                  onChange={(e) => {
                    setCategoryFilter(e.target.value);
                    setFilterPreset("custom");
                  }}
                  style={{ width: "100%", padding: "0.45rem 0.6rem", borderRadius: "8px", border: "1px solid #cbd5e1", fontSize: "0.84rem", background: "#fff" }}
                >
                  <option value="all">Tutte le Tipologie</option>
                  <option value="wedding">💍 Matrimoni</option>
                  <option value="cerimonie">🕊️ Comunioni + Battesimi</option>
                  <option value="comunione">🕊️ Solo Comunioni</option>
                  <option value="battesimo">👶 Solo Battesimi</option>
                  <option value="diciottesimo">🎂 18 Anni</option>
                  <option value="laurea">🎓 Lauree</option>
                  <option value="compleanno">🎉 Compleanni</option>
                  <option value="corporate">🏢 Aziendali / Corporate</option>
                  <option value="privato">✨ Eventi generici (non identificabili)</option>
                  <option value="feste_private">🎊 Tutte le Feste &amp; Privati</option>
                </select>
              </div>
              <div>
                <label style={{ display: "block", fontSize: "0.73rem", fontWeight: 700, color: "#64748b", marginBottom: "0.2rem" }}>
                  Stato Blocco Data
                </label>
                <select
                  value={statusFilter}
                  onChange={(e) => {
                    setStatusFilter(e.target.value);
                    setFilterPreset("custom");
                  }}
                  style={{ width: "100%", padding: "0.45rem 0.6rem", borderRadius: "8px", border: "1px solid #cbd5e1", fontSize: "0.84rem", background: "#fff" }}
                >
                  <option value="all">Confermati + Opzioni</option>
                  <option value="confermato">✓ Solo Confermati (incl. ? senza acconto)</option>
                  <option value="opzione_verbale">⏳ Solo Opzioni</option>
                </select>
              </div>
              <div>
                <label style={{ display: "block", fontSize: "0.73rem", fontWeight: 700, color: "#64748b", marginBottom: "0.2rem" }}>
                  Cerca cliente / note
                </label>
                <input
                  type="text"
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  placeholder="Nome, cognome, telefono..."
                  style={{ width: "100%", padding: "0.45rem 0.6rem", borderRadius: "8px", border: "1px solid #cbd5e1", fontSize: "0.84rem" }}
                />
              </div>
            </div>
          </div>

          {/* 4 KPI OPERATIVI REALI */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(250px, 1fr))", gap: "1.1rem", marginBottom: "1.8rem" }}>
            <div style={{ background: "#fff", padding: "1.45rem", borderRadius: "16px", border: "1px solid #e2e8f0" }}>
              <span style={{ fontSize: "0.76rem", textTransform: "uppercase", letterSpacing: "1px", color: "#64748b", fontWeight: 700 }}>
                RICEVIMENTI NEL PERIMETRO
              </span>
              <div style={{ fontSize: "2.35rem", fontWeight: 800, color: "#1e1b18", marginTop: "0.25rem" }}>
                {metrics.totale}
              </div>
              <div style={{ marginTop: "0.7rem", paddingTop: "0.7rem", borderTop: "1px solid #f1f5f9", fontSize: "0.82rem", color: "#64748b" }}>
                ☀️ Pranzi: <strong>{metrics.pranzi}</strong> &bull; 🌙 Cene: <strong>{metrics.cene}</strong>
              </div>
            </div>

            <div style={{ background: "#fff", padding: "1.45rem", borderRadius: "16px", border: "1px solid #e2e8f0" }}>
              <span style={{ fontSize: "0.76rem", textTransform: "uppercase", letterSpacing: "1px", color: "#166534", fontWeight: 700 }}>
                CONFERMATI VS OPZIONI (?)
              </span>
              <div style={{ fontSize: "2.35rem", fontWeight: 800, color: "#16a34a", marginTop: "0.25rem" }}>
                {metrics.confermati}{" "}
                <span style={{ fontSize: "1.05rem", color: "#b45f0c", fontWeight: 700 }}>
                  / {metrics.opzioni} ?
                </span>
              </div>
              <div style={{ marginTop: "0.7rem", paddingTop: "0.7rem", borderTop: "1px solid #f1f5f9", fontSize: "0.82rem", color: "#64748b" }}>
                Quota bloccata:{" "}
                <strong>{metrics.totale > 0 ? Math.round((metrics.confermati / metrics.totale) * 100) : 0}%</strong> confermati
              </div>
            </div>

            <div style={{ background: "#fff", padding: "1.45rem", borderRadius: "16px", border: "1px solid #e2e8f0" }}>
              <span style={{ fontSize: "0.76rem", textTransform: "uppercase", letterSpacing: "1px", color: "#b45f0c", fontWeight: 700 }}>
                LOCATION &amp; SALE
              </span>
              <div style={{ fontSize: "2.35rem", fontWeight: 800, color: "#e58c2c", marginTop: "0.25rem" }}>
                {metrics.tda}{" "}
                <span style={{ fontSize: "1.05rem", color: "#7e22ce", fontWeight: 700 }}>
                  / {metrics.pagodina} VP
                </span>
              </div>
              <div style={{ marginTop: "0.7rem", paddingTop: "0.7rem", borderTop: "1px solid #f1f5f9", fontSize: "0.82rem", color: "#64748b" }}>
                TDA: <strong>{metrics.tda}</strong> (S.Bianca {metrics.salaBianca} · S.Tufo {metrics.salaTufo}) · Pagodina: <strong>{metrics.pagodina}</strong>
              </div>
            </div>

            <div style={{ background: "#fff", padding: "1.45rem", borderRadius: "16px", border: "1px solid #e2e8f0" }}>
              <span style={{ fontSize: "0.76rem", textTransform: "uppercase", letterSpacing: "1px", color: "#0369a1", fontWeight: 700 }}>
                MIX TIPOLOGIE REALI
              </span>
              <div style={{ fontSize: "2.35rem", fontWeight: 800, color: "#0369a1", marginTop: "0.25rem" }}>
                {metrics.wedding}{" "}
                <span style={{ fontSize: "1.05rem", color: "#64748b", fontWeight: 600 }}>Nozze</span>
              </div>
              <div style={{ marginTop: "0.7rem", paddingTop: "0.7rem", borderTop: "1px solid #f1f5f9", fontSize: "0.82rem", color: "#64748b" }}>
                🕊️ Comunioni: <strong>{metrics.comunioni}</strong> &bull; 👶 Battesimi: <strong>{metrics.battesimi}</strong> &bull; 🎉 Privati/Corp: <strong>{metrics.privati}</strong>
              </div>
            </div>
          </div>

          {/* GRAFICO STAGIONALITÀ 12 MESI CALCOLATO LIVE */}
          <div style={{ background: "#fff", borderRadius: "18px", border: "1px solid #e2e8f0", padding: "1.6rem 1.8rem", marginBottom: "1.8rem" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem", marginBottom: "1.2rem" }}>
              <div>
                <h2 style={{ margin: 0, fontSize: "1.2rem", color: "#1e1b18" }}>
                  📅 Stagionalità Mese per Mese — {selectedYear === "all" ? `Tutti gli Anni (${bundle.totaleAnniCoperti.minYear}–${bundle.totaleAnniCoperti.maxYear})` : `Anno ${selectedYear}`}
                </h2>
                <p style={{ margin: "0.2rem 0 0 0", fontSize: "0.84rem", color: "#64748b" }}>
                  Conteggio reale su Google Calendar (si aggiorna istantaneamente con i filtri sopra).
                </p>
              </div>
              <div style={{ fontSize: "0.8rem", color: "#64748b", display: "flex", gap: "0.9rem" }}>
                <span><strong style={{ color: "#e58c2c" }}>■</strong> Alta stagione (Mag–Ott)</span>
                <span><strong style={{ color: "#64748b" }}>■</strong> Bassa stagione</span>
              </div>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "repeat(12, minmax(56px, 1fr))", gap: "8px", alignItems: "flex-end", minHeight: "195px", overflowX: "auto", paddingTop: "0.8rem" }}>
              {monthlyBuckets.map((m) => {
                const h = m.eventi > 0 ? Math.max(14, Math.round((m.eventi / maxMonthVal) * 130)) : 4;
                const isPeak = m.meseNum >= 5 && m.meseNum <= 10;
                return (
                  <div
                    key={m.meseNum}
                    style={{ textAlign: "center", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "flex-end", height: "100%" }}
                    title={`${m.mese}: ${m.eventi} ricevimenti (${m.confermati} confermati, ${m.opzioni} opzioni, ${m.wedding} matrimoni, ☀️${m.pranzo} 🌙${m.cena})`}
                  >
                    <div style={{ fontSize: "0.82rem", fontWeight: 800, color: m.eventi > 0 ? "#1e1b18" : "#cbd5e1", marginBottom: "5px" }}>
                      {m.eventi > 0 ? m.eventi : "—"}
                    </div>
                    <div
                      style={{
                        width: "100%",
                        maxWidth: "42px",
                        height: `${h}px`,
                        background:
                          m.eventi === 0
                            ? "#f1f5f9"
                            : isPeak
                              ? "linear-gradient(180deg, #e58c2c 0%, #c2410c 100%)"
                              : "linear-gradient(180deg, #64748b 0%, #475569 100%)",
                        borderRadius: "6px 6px 0 0",
                      }}
                    />
                    <span style={{ fontSize: "0.76rem", color: "#334155", marginTop: "7px", fontWeight: isPeak ? 800 : 600 }}>
                      {m.meseShort}
                    </span>
                    <span style={{ fontSize: "0.66rem", color: "#94a3b8", whiteSpace: "nowrap" }}>
                      {m.eventi > 0 ? `☀️${m.pranzo} 🌙${m.cena}` : ""}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* REGISTRO EVENTI REALI CON LINK A DETTAGLIO EVENTO E SCHEDA CLIENTE */}
          <div style={{ background: "#fff", borderRadius: "18px", border: "1px solid #e2e8f0", padding: "1.5rem" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "1rem", flexWrap: "wrap", gap: "0.6rem" }}>
              <div>
                <h2 style={{ fontSize: "1.2rem", fontWeight: 700, margin: 0, color: "#1e1b18" }}>
                  📋 Registro Ricevimenti Reali ({filteredEvents.length})
                </h2>
                <p style={{ margin: "0.2rem 0 0 0", fontSize: "0.84rem", color: "#64748b" }}>
                  Collegato 1-a-1 alle schede Dettaglio Evento e al CRM Clienti su Supabase EU.
                </p>
              </div>
              {filteredEvents.length > 60 && (
                <button
                  type="button"
                  onClick={() => setShowAllRows((v) => !v)}
                  style={{
                    padding: "0.45rem 0.9rem",
                    borderRadius: "8px",
                    border: "1px solid #cbd5e1",
                    background: "#f8fafc",
                    color: "#1e1b18",
                    fontWeight: 700,
                    fontSize: "0.8rem",
                    cursor: "pointer",
                  }}
                >
                  {showAllRows ? "Mostra primi 60" : `Mostra tutti i ${filteredEvents.length} eventi`}
                </button>
              )}
            </div>

            {filteredEvents.length === 0 ? (
              <div style={{ textAlign: "center", padding: "2.5rem 1rem", background: "#f8fafc", borderRadius: "12px", border: "1px dashed #cbd5e1", color: "#64748b" }}>
                Nessun evento trovato con i filtri attivi. Premi <strong>Reset</strong> per tornare alla vista completa.
              </div>
            ) : (
              <div style={{ overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.88rem", textAlign: "left" }}>
                  <thead>
                    <tr style={{ borderBottom: "2px solid #e2e8f0", color: "#64748b", fontSize: "0.75rem", textTransform: "uppercase", letterSpacing: "0.05em" }}>
                      <th style={{ padding: "0.7rem" }}>Data &amp; Turno</th>
                      <th style={{ padding: "0.7rem" }}>Cliente &amp; Evento</th>
                      <th style={{ padding: "0.7rem" }}>Struttura</th>
                      <th style={{ padding: "0.7rem" }}>Tipologia</th>
                      <th style={{ padding: "0.7rem", textAlign: "center" }}>Stato</th>
                      <th style={{ padding: "0.7rem", textAlign: "right" }}>Schede</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleRows.map((e) => (
                      <tr key={e.id} style={{ borderBottom: "1px solid #f1f5f9" }}>
                        <td style={{ padding: "0.75rem 0.7rem", fontWeight: 700, color: "#1e1b18", whiteSpace: "nowrap" }}>
                          <div>{formatDateIt(e.data)}</div>
                          <div style={{ fontSize: "0.72rem", color: "#64748b", fontWeight: 500 }}>
                            {GIORNI_SET[e.dayOfWeek]} · {e.turnoLabel} {e.orario ? `(${e.orario})` : ""}
                          </div>
                        </td>
                        <td style={{ padding: "0.75rem 0.7rem" }}>
                          <div style={{ fontWeight: 700, color: "#1e1b18" }}>{e.cliente}</div>
                          {e.telefono && <div style={{ fontSize: "0.76rem", color: "#166534", fontWeight: 600 }}>📞 {e.telefono}</div>}
                        </td>
                        <td style={{ padding: "0.75rem 0.7rem" }}>
                          <span
                            style={{
                              fontSize: "0.74rem",
                              fontWeight: 700,
                              padding: "0.2rem 0.55rem",
                              borderRadius: "10px",
                              background: e.location === "villa_pagodina" ? "#faf5ff" : "#f0fdf4",
                              color: e.location === "villa_pagodina" ? "#7e22ce" : "#166534",
                              border: `1px solid ${e.location === "villa_pagodina" ? "#e9d5ff" : "#bbf7d0"}`,
                              whiteSpace: "nowrap",
                            }}
                          >
                            {e.locationLabel}
                          </span>
                        </td>
                        <td style={{ padding: "0.75rem 0.7rem" }}>
                          <span
                            style={{
                              fontSize: "0.74rem",
                              fontWeight: 700,
                              padding: "0.2rem 0.55rem",
                              borderRadius: "10px",
                              background: e.category === "wedding" ? "#fef3c7" : e.macroType === "cerimonie" ? "#e0f2fe" : "#f1f5f9",
                              color: e.category === "wedding" ? "#92400e" : e.macroType === "cerimonie" ? "#0369a1" : "#475569",
                              whiteSpace: "nowrap",
                            }}
                          >
                            {e.categoryLabel}
                          </span>
                        </td>
                        <td style={{ padding: "0.75rem 0.7rem", textAlign: "center" }}>
                          <span
                            style={{
                              fontSize: "0.72rem",
                              fontWeight: 800,
                              padding: "0.22rem 0.55rem",
                              borderRadius: "999px",
                              background: e.isVerbalOption
                                ? "#fffbeb"
                                : e.isUnpaidConfirmation
                                  ? "#fff7ed"
                                  : "#f0fdf4",
                              color: e.isVerbalOption
                                ? "#b45f0c"
                                : e.isUnpaidConfirmation
                                  ? "#9a3412"
                                  : "#166534",
                              border: `1px solid ${
                                e.isVerbalOption
                                  ? "#fde68a"
                                  : e.isUnpaidConfirmation
                                    ? "#fdba74"
                                    : "#bbf7d0"
                              }`,
                              whiteSpace: "nowrap",
                            }}
                          >
                            {e.isVerbalOption
                              ? "⏳ Opzione"
                              : e.isUnpaidConfirmation
                                ? "✓ Confermato (?)"
                                : "✓ Confermato"}
                          </span>
                        </td>
                        <td style={{ padding: "0.75rem 0.7rem", textAlign: "right", whiteSpace: "nowrap" }}>
                          <div style={{ display: "inline-flex", gap: "0.35rem" }}>
                            <Link
                              href={e.eventHref}
                              style={{
                                padding: "0.32rem 0.65rem",
                                background: "#1e1b18",
                                color: "#fff",
                                borderRadius: "7px",
                                fontSize: "0.74rem",
                                fontWeight: 700,
                                textDecoration: "none",
                              }}
                            >
                              Dettaglio Evento
                            </Link>
                            {e.clientHref && (
                              <Link
                                href={e.clientHref}
                                style={{
                                  padding: "0.32rem 0.6rem",
                                  background: "#f1f5f9",
                                  color: "#1e1b18",
                                  borderRadius: "7px",
                                  fontSize: "0.74rem",
                                  fontWeight: 700,
                                  textDecoration: "none",
                                }}
                              >
                                👤 CRM
                              </Link>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: CONFRONTO STORICO YOY MESE PER MESE & A PARITÀ DI DATA         */}
      {/* ===================================================================== */}
      {activeTab === "yoy" && (
        <>
          <div style={{ background: "#fff", borderRadius: "18px", border: "1px solid #e8e2d8", padding: "1.5rem", marginBottom: "1.6rem" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "1rem", marginBottom: "1.2rem" }}>
              <div>
                <h2 style={{ margin: 0, fontSize: "1.3rem", color: "#1e1b18" }}>
                  📈 Confronto Storico Mese per Mese &amp; a Parità di Data ({yoyYearA} vs {yoyYearB})
                </h2>
                <p style={{ margin: "0.25rem 0 0 0", fontSize: "0.86rem", color: "#64748b" }}>
                  Confronto reale sullo stesso identico periodo dell&apos;anno per rispettare la stagionalità (YTD al {yoy.ytdCutoffLabel}).
                </p>
              </div>
              <div style={{ display: "flex", gap: "0.45rem", flexWrap: "wrap" }}>
                {[
                  { a: 2026, b: 2025, label: "2026 vs 2025" },
                  { a: 2027, b: 2026, label: "2027 vs 2026" },
                  { a: 2025, b: 2024, label: "2025 vs 2024" },
                  { a: 2024, b: 2023, label: "2024 vs 2023" },
                ].map((pair) => {
                  const active = yoyYearA === pair.a && yoyYearB === pair.b;
                  return (
                    <button
                      key={pair.label}
                      type="button"
                      onClick={() => {
                        setYoyYearA(pair.a);
                        setYoyYearB(pair.b);
                      }}
                      style={{
                        padding: "0.45rem 0.85rem",
                        borderRadius: "9px",
                        border: active ? "2px solid #e58c2c" : "1px solid #cbd5e1",
                        background: active ? "#fff7ed" : "#fff",
                        color: active ? "#b45f0c" : "#334155",
                        fontWeight: 700,
                        fontSize: "0.82rem",
                        cursor: "pointer",
                      }}
                    >
                      {pair.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: "0.8rem", marginBottom: "1.4rem" }}>
              <div>
                <label style={{ display: "block", fontSize: "0.73rem", fontWeight: 700, color: "#64748b", marginBottom: "0.2rem" }}>
                  Anno Principale (A)
                </label>
                <select
                  value={yoyYearA}
                  onChange={(e) => setYoyYearA(Number(e.target.value))}
                  style={{ width: "100%", padding: "0.48rem 0.65rem", borderRadius: "8px", border: "1px solid #cbd5e1", background: "#fff" }}
                >
                  {yearsForPills.map((y) => (
                    <option key={y} value={y}>{y}</option>
                  ))}
                </select>
              </div>
              <div>
                <label style={{ display: "block", fontSize: "0.73rem", fontWeight: 700, color: "#64748b", marginBottom: "0.2rem" }}>
                  Anno Confronto (B)
                </label>
                <select
                  value={yoyYearB}
                  onChange={(e) => setYoyYearB(Number(e.target.value))}
                  style={{ width: "100%", padding: "0.48rem 0.65rem", borderRadius: "8px", border: "1px solid #cbd5e1", background: "#fff" }}
                >
                  {yearsForPills.map((y) => (
                    <option key={y} value={y}>{y}</option>
                  ))}
                </select>
              </div>
              <div>
                <label style={{ display: "block", fontSize: "0.73rem", fontWeight: 700, color: "#64748b", marginBottom: "0.2rem" }}>
                  Macro-Tipologia
                </label>
                <select
                  value={yoyMacro}
                  onChange={(e) => setYoyMacro(e.target.value as typeof yoyMacro)}
                  style={{ width: "100%", padding: "0.48rem 0.65rem", borderRadius: "8px", border: "1px solid #cbd5e1", background: "#fff" }}
                >
                  <option value="all">Tutti i Ricevimenti</option>
                  <option value="wedding">💍 Solo Matrimoni</option>
                  <option value="cerimonie">🕊️ Comunioni &amp; Battesimi</option>
                  <option value="privato">🎉 Feste Private (18 Anni, Lauree, Compleanni)</option>
                  <option value="corporate">🏢 Aziendali / Corporate</option>
                </select>
              </div>
              <div>
                <label style={{ display: "block", fontSize: "0.73rem", fontWeight: 700, color: "#64748b", marginBottom: "0.2rem" }}>
                  Struttura
                </label>
                <select
                  value={yoyLocation}
                  onChange={(e) => setYoyLocation(e.target.value as typeof yoyLocation)}
                  style={{ width: "100%", padding: "0.48rem 0.65rem", borderRadius: "8px", border: "1px solid #cbd5e1", background: "#fff" }}
                >
                  <option value="all">TDA + Villa Pagodina</option>
                  <option value="laterradegliaranci">🌿 Solo La Terra degli Aranci</option>
                  <option value="villa_pagodina">🏛️ Solo Villa Pagodina</option>
                </select>
              </div>
            </div>

            {/* KPI Confronto YTD a Parità di Data & Anno Intero */}
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: "1rem", marginBottom: "1.6rem" }}>
              <div style={{ background: "#faf8f5", border: "1px solid #e7e1d6", borderRadius: "14px", padding: "1.2rem 1.4rem" }}>
                <div style={{ fontSize: "0.75rem", fontWeight: 800, color: "#8a6a2f", textTransform: "uppercase" }}>
                  A PARITÀ DI DATA (01 Gen → {yoy.ytdCutoffLabel})
                </div>
                <div style={{ display: "flex", alignItems: "baseline", gap: "0.8rem", marginTop: "0.4rem" }}>
                  <span style={{ fontSize: "2.1rem", fontWeight: 800, color: "#1e1b18" }}>{yoy.ytdYearA}</span>
                  <span style={{ fontSize: "0.95rem", color: "#64748b" }}>({yoyYearA}) vs <strong>{yoy.ytdYearB}</strong> ({yoyYearB})</span>
                </div>
                <div style={{ marginTop: "0.45rem", fontSize: "0.88rem", fontWeight: 800, color: yoy.ytdDelta >= 0 ? "#16a34a" : "#dc2626" }}>
                  {yoy.ytdDelta >= 0 ? `▲ +${yoy.ytdDelta}` : `▼ ${yoy.ytdDelta}`} eventi
                  {yoy.ytdDeltaPct !== null ? ` (${yoy.ytdDeltaPct >= 0 ? "+" : ""}${yoy.ytdDeltaPct}%)` : ""}
                </div>
              </div>

              <div style={{ background: "#faf8f5", border: "1px solid #e7e1d6", borderRadius: "14px", padding: "1.2rem 1.4rem" }}>
                <div style={{ fontSize: "0.75rem", fontWeight: 800, color: "#475569", textTransform: "uppercase" }}>
                  INTERO ANNO IN CALENDARIO (Gen → Dic)
                </div>
                <div style={{ display: "flex", alignItems: "baseline", gap: "0.8rem", marginTop: "0.4rem" }}>
                  <span style={{ fontSize: "2.1rem", fontWeight: 800, color: "#e58c2c" }}>{yoy.fullYearA}</span>
                  <span style={{ fontSize: "0.95rem", color: "#64748b" }}>({yoyYearA}) vs <strong>{yoy.fullYearB}</strong> ({yoyYearB})</span>
                </div>
                <div style={{ marginTop: "0.45rem", fontSize: "0.88rem", fontWeight: 800, color: yoy.fullDelta >= 0 ? "#16a34a" : "#dc2626" }}>
                  {yoy.fullDelta >= 0 ? `▲ +${yoy.fullDelta}` : `▼ ${yoy.fullDelta}`} eventi
                  {yoy.fullDeltaPct !== null ? ` (${yoy.fullDeltaPct >= 0 ? "+" : ""}${yoy.fullDeltaPct}%)` : ""}
                </div>
              </div>
            </div>

            {/* Grafico a Barre Affiancate Mese per Mese */}
            <div style={{ display: "flex", gap: "1.2rem", fontSize: "0.82rem", marginBottom: "0.8rem", color: "#475569" }}>
              <span><strong style={{ color: "#e58c2c" }}>■</strong> {yoyYearA}</span>
              <span><strong style={{ color: "#94a3b8" }}>■</strong> {yoyYearB}</span>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(12, minmax(56px, 1fr))", gap: "8px", alignItems: "flex-end", minHeight: "185px", overflowX: "auto", paddingBottom: "0.4rem" }}>
              {yoy.months.map((m) => {
                const hA = m.yearA > 0 ? Math.max(10, Math.round((m.yearA / yoyMaxBar) * 125)) : 3;
                const hB = m.yearB > 0 ? Math.max(10, Math.round((m.yearB / yoyMaxBar) * 125)) : 3;
                return (
                  <div key={m.meseNum} style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "flex-end", height: "100%" }}>
                    <div style={{ fontSize: "0.7rem", fontWeight: 700, color: m.delta >= 0 ? "#16a34a" : "#dc2626", marginBottom: "4px" }}>
                      {m.yearA === 0 && m.yearB === 0 ? "" : m.delta >= 0 ? `+${m.delta}` : `${m.delta}`}
                    </div>
                    <div style={{ display: "flex", alignItems: "flex-end", gap: "4px", height: "130px" }}>
                      <div
                        title={`${m.mese} ${yoyYearB}: ${m.yearB}`}
                        style={{ width: "16px", height: `${hB}px`, background: "#cbd5e1", borderRadius: "4px 4px 0 0" }}
                      />
                      <div
                        title={`${m.mese} ${yoyYearA}: ${m.yearA}`}
                        style={{ width: "16px", height: `${hA}px`, background: "#e58c2c", borderRadius: "4px 4px 0 0" }}
                      />
                    </div>
                    <span style={{ fontSize: "0.74rem", fontWeight: 700, color: "#1e1b18", marginTop: "6px" }}>{m.meseShort}</span>
                    <span style={{ fontSize: "0.66rem", color: "#64748b" }}>{m.yearA}/{m.yearB}</span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* TABELLA PLURIENNALE COMPLETA 2023–2028 */}
          <div style={{ background: "#fff", borderRadius: "18px", border: "1px solid #e2e8f0", padding: "1.5rem" }}>
            <h2 style={{ margin: "0 0 0.3rem 0", fontSize: "1.2rem", color: "#1e1b18" }}>
              🗂️ Serie Storica Completa Google Calendar ({bundle.totaleAnniCoperti.minYear}–{bundle.totaleAnniCoperti.maxYear})
            </h2>
            <p style={{ margin: "0 0 1rem 0", fontSize: "0.84rem", color: "#64748b" }}>
              Ogni riga è calcolata dai record reali sincronizzati in Supabase EU (escluse note interne e appuntamenti).
            </p>
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.86rem", textAlign: "right" }}>
                <thead>
                  <tr style={{ borderBottom: "2px solid #e2e8f0", color: "#64748b", fontSize: "0.74rem", textTransform: "uppercase" }}>
                    <th style={{ padding: "0.65rem", textAlign: "left" }}>Anno</th>
                    <th style={{ padding: "0.65rem" }}>Totale</th>
                    <th style={{ padding: "0.65rem" }}>Confermati</th>
                    <th style={{ padding: "0.65rem" }}>Opzioni ?</th>
                    <th style={{ padding: "0.65rem" }}>💍 Nozze</th>
                    <th style={{ padding: "0.65rem" }}>🕊️ Comunioni</th>
                    <th style={{ padding: "0.65rem" }}>👶 Battesimi</th>
                    <th style={{ padding: "0.65rem" }}>🎂 18 Anni</th>
                    <th style={{ padding: "0.65rem" }}>🎓 Lauree</th>
                    <th style={{ padding: "0.65rem" }}>🎉 Compleanni</th>
                    <th style={{ padding: "0.65rem" }}>🏢 Aziendali</th>
                    <th style={{ padding: "0.65rem" }}>🏛️ Pagodina</th>
                  </tr>
                </thead>
                <tbody>
                  {bundle.multiYear.map((row) => (
                    <tr
                      key={row.year}
                      style={{
                        borderBottom: "1px solid #f1f5f9",
                        background: row.year === currentYear ? "#fffaf2" : "transparent",
                        fontWeight: row.year === currentYear ? 700 : 500,
                      }}
                    >
                      <td style={{ padding: "0.7rem", textAlign: "left", fontWeight: 800, color: "#1e1b18" }}>
                        {row.year} {row.year === currentYear ? "★" : ""}
                      </td>
                      <td style={{ padding: "0.7rem", fontWeight: 800, color: "#1e1b18" }}>{row.totale}</td>
                      <td style={{ padding: "0.7rem", color: "#16a34a", fontWeight: 700 }}>{row.confermati}</td>
                      <td style={{ padding: "0.7rem", color: "#b45f0c" }}>{row.opzioni}</td>
                      <td style={{ padding: "0.7rem", color: "#92400e", fontWeight: 700 }}>{row.wedding}</td>
                      <td style={{ padding: "0.7rem" }}>{row.comunioni}</td>
                      <td style={{ padding: "0.7rem" }}>{row.battesimi}</td>
                      <td style={{ padding: "0.7rem" }}>{row.diciottesimi}</td>
                      <td style={{ padding: "0.7rem" }}>{row.lauree}</td>
                      <td style={{ padding: "0.7rem" }}>{row.compleanni}</td>
                      <td style={{ padding: "0.7rem" }}>{row.corporate}</td>
                      <td style={{ padding: "0.7rem", color: "#7e22ce", fontWeight: 700 }}>{row.pagodina}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* ===================================================================== */}
      {/* TAB 3: CONVERSIONE REALE APPUNTAMENTI -> EVENTI PER TIPOLOGIA         */}
      {/* ===================================================================== */}
      {activeTab === "conversione" && (
        <div style={{ background: "#fff", borderRadius: "18px", border: "1px solid #e2e8f0", padding: "1.6rem" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.8rem", marginBottom: "1.3rem" }}>
            <div>
              <h2 style={{ margin: 0, fontSize: "1.3rem", color: "#1e1b18" }}>
                🎯 Tasso di Conversione Reale: Appuntamenti → Prenotazioni
              </h2>
              <p style={{ margin: "0.25rem 0 0 0", fontSize: "0.85rem", color: "#64748b" }}>
                Calcolato tramite il vero collegamento <code>client_id</code> tra appuntamenti in location e ricevimenti/opzioni su Supabase EU.
              </p>
            </div>
            <div style={{ display: "flex", gap: "5px", flexWrap: "wrap", background: "#f1f5f9", padding: "5px", borderRadius: "10px" }}>
              {([...yearsForPills, "all"] as Array<number | "all">).map((y) => (
                <button
                  key={String(y)}
                  type="button"
                  onClick={() => setConvYear(y)}
                  style={{
                    padding: "0.42rem 0.85rem",
                    borderRadius: "8px",
                    border: "none",
                    fontWeight: 700,
                    fontSize: "0.82rem",
                    cursor: "pointer",
                    background: convYear === y ? "#1e1b18" : "transparent",
                    color: convYear === y ? "#fff" : "#475569",
                  }}
                >
                  {y === "all" ? "Tutti gli Anni" : y}
                </button>
              ))}
            </div>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(230px, 1fr))", gap: "1rem", marginBottom: "1.6rem" }}>
            <div style={{ background: "#faf8f5", padding: "1.2rem", borderRadius: "14px", border: "1px solid #e7e1d6" }}>
              <div style={{ fontSize: "0.74rem", fontWeight: 800, color: "#64748b", textTransform: "uppercase" }}>CONVERSIONE COMPLESSIVA</div>
              <div style={{ fontSize: "2.2rem", fontWeight: 800, color: "#1e1b18", marginTop: "0.25rem" }}>
                {convSummary.rate !== null ? `${convSummary.rate}%` : "—"}
              </div>
              <div style={{ fontSize: "0.82rem", color: "#64748b" }}>
                <strong>{convSummary.converted}</strong> convertiti su <strong>{convSummary.totalAppts}</strong> appuntamenti
              </div>
            </div>

            <div style={{ background: "#fffbeb", padding: "1.2rem", borderRadius: "14px", border: "1px solid #fde68a" }}>
              <div style={{ fontSize: "0.74rem", fontWeight: 800, color: "#92400e", textTransform: "uppercase" }}>💍 CONVERSIONE WEDDING</div>
              <div style={{ fontSize: "2.2rem", fontWeight: 800, color: "#b45f0c", marginTop: "0.25rem" }}>
                {convSummary.weddingRate !== null ? `${convSummary.weddingRate}%` : "—"}
              </div>
              <div style={{ fontSize: "0.82rem", color: "#78350f" }}>
                <strong>{convSummary.weddingConv}</strong> coppie convertite su <strong>{convSummary.weddingTotal}</strong> visite
              </div>
            </div>

            <div style={{ background: "#f0f9ff", padding: "1.2rem", borderRadius: "14px", border: "1px solid #bae6fd" }}>
              <div style={{ fontSize: "0.74rem", fontWeight: 800, color: "#0369a1", textTransform: "uppercase" }}>🎉 CONVERSIONE EVENTI PRIVATI</div>
              <div style={{ fontSize: "2.2rem", fontWeight: 800, color: "#0369a1", marginTop: "0.25rem" }}>
                {convSummary.privRate !== null ? `${convSummary.privRate}%` : "—"}
              </div>
              <div style={{ fontSize: "0.82rem", color: "#075985" }}>
                <strong>{convSummary.privConv}</strong> clienti convertiti su <strong>{convSummary.privTotal}</strong> visite
              </div>
            </div>
          </div>

          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.88rem" }}>
              <thead>
                <tr style={{ borderBottom: "2px solid #e2e8f0", color: "#64748b", fontSize: "0.75rem", textTransform: "uppercase" }}>
                  <th style={{ padding: "0.7rem", textAlign: "left" }}>Tipologia Evento</th>
                  <th style={{ padding: "0.7rem", textAlign: "right" }}>Appuntamenti</th>
                  <th style={{ padding: "0.7rem", textAlign: "right" }}>Clienti Convertiti</th>
                  <th style={{ padding: "0.7rem", textAlign: "left", minWidth: "180px" }}>Tasso Conversione</th>
                  <th style={{ padding: "0.7rem", textAlign: "right" }}>Ricevimenti in Calendario</th>
                  <th style={{ padding: "0.7rem", textAlign: "right" }}>Confermati / Opzioni</th>
                </tr>
              </thead>
              <tbody>
                {conversionRows.map((r) => (
                  <tr key={r.category} style={{ borderBottom: "1px solid #f1f5f9" }}>
                    <td style={{ padding: "0.75rem 0.7rem", fontWeight: 700, color: "#1e1b18" }}>{r.label}</td>
                    <td style={{ padding: "0.75rem 0.7rem", textAlign: "right", fontWeight: 600 }}>{r.appuntamenti}</td>
                    <td style={{ padding: "0.75rem 0.7rem", textAlign: "right", fontWeight: 700, color: "#16a34a" }}>{r.convertiti}</td>
                    <td style={{ padding: "0.75rem 0.7rem" }}>
                      {r.tassoConversione !== null ? (
                        <div style={{ display: "flex", alignItems: "center", gap: "0.6rem" }}>
                          <div style={{ flex: 1, height: "8px", background: "#f1f5f9", borderRadius: "999px", overflow: "hidden" }}>
                            <div
                              style={{
                                width: `${Math.min(100, r.tassoConversione)}%`,
                                height: "100%",
                                background: r.tassoConversione >= 25 ? "#16a34a" : "#e58c2c",
                                borderRadius: "999px",
                              }}
                            />
                          </div>
                          <strong style={{ minWidth: "46px", fontSize: "0.84rem", color: "#1e1b18" }}>
                            {r.tassoConversione}%
                          </strong>
                        </div>
                      ) : (
                        <span style={{ color: "#94a3b8", fontSize: "0.8rem" }}>Nessuna visita tracciata</span>
                      )}
                    </td>
                    <td style={{ padding: "0.75rem 0.7rem", textAlign: "right", fontWeight: 800 }}>{r.eventiTotali}</td>
                    <td style={{ padding: "0.75rem 0.7rem", textAlign: "right", color: "#64748b" }}>
                      <strong style={{ color: "#16a34a" }}>{r.confermati}</strong> / <strong style={{ color: "#b45f0c" }}>{r.opzioni} ⏳</strong>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div style={{ marginTop: "1.2rem", padding: "0.9rem 1.1rem", background: "#ecfdf5", border: "1px solid #a7f3d0", borderRadius: "10px", fontSize: "0.82rem", color: "#166534", lineHeight: 1.5 }}>
            🔒 <strong>Appuntamenti storici cristallizzati ({crystallizedCount || bundle.totaliGlobali.appuntamentiTotali}) — protetti anche dopo la pulizia calendario:</strong> ogni visita sincronizzata viene salvata in snapshot permanente su Supabase EU così il tasso di conversione (appuntamenti → eventi confermati) resta intatto anche quando i vecchi appuntamenti verranno rimossi da Google Calendar. Copertura attuale: <strong>{bundle.totaleAnniCoperti.minYear}–{bundle.totaleAnniCoperti.maxYear}</strong> (per importare anche gli anni precedenti dal 2013 clicca <em>&laquo;Sincronizza Storico dal 2013&raquo;</em> in alto dopo il collegamento Google).
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 4: SPAZI, GIORNI SETTIMANA & SERVIZI EXTRA PIÙ VENDUTI            */}
      {/* ===================================================================== */}
      {activeTab === "spazi" && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(360px, 1fr))", gap: "1.5rem" }}>
          {/* Distribuzione Spazi */}
          <div style={{ background: "#fff", borderRadius: "18px", border: "1px solid #e2e8f0", padding: "1.5rem" }}>
            <h2 style={{ margin: "0 0 0.3rem 0", fontSize: "1.18rem", color: "#1e1b18" }}>
              🏛️ Occupazione Spazi &amp; Strutture ({selectedYear === "all" ? "Tutti gli Anni" : selectedYear})
            </h2>
            <p style={{ margin: "0 0 1.1rem 0", fontSize: "0.83rem", color: "#64748b" }}>
              Su <strong>{filteredEvents.length}</strong> ricevimenti del perimetro selezionato.
            </p>
            <div style={{ display: "flex", flexDirection: "column", gap: "0.85rem" }}>
              {spaceBreakdown.map((sp) => (
                <div key={sp.key}>
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.86rem", marginBottom: "0.3rem" }}>
                    <strong style={{ color: "#1e1b18" }}>{sp.label}</strong>
                    <span style={{ color: "#475569" }}>
                      <strong>{sp.count}</strong> ({sp.pct}%) · ✓{sp.confermati} ⏳{sp.opzioni}
                    </span>
                  </div>
                  <div style={{ height: "9px", background: "#f1f5f9", borderRadius: "999px", overflow: "hidden" }}>
                    <div
                      style={{
                        width: `${Math.min(100, sp.pct)}%`,
                        height: "100%",
                        background: sp.key === "villa_pagodina" ? "#7e22ce" : "#e58c2c",
                        borderRadius: "999px",
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Distribuzione Giorni della Settimana */}
          <div style={{ background: "#fff", borderRadius: "18px", border: "1px solid #e2e8f0", padding: "1.5rem" }}>
            <h2 style={{ margin: "0 0 0.3rem 0", fontSize: "1.18rem", color: "#1e1b18" }}>
              📆 Distribuzione per Giorno della Settimana
            </h2>
            <p style={{ margin: "0 0 1.2rem 0", fontSize: "0.83rem", color: "#64748b" }}>
              Evidenzia la saturazione di Venerdì, Sabato e Domenica rispetto agli infrasettimanali.
            </p>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(7, minmax(0, 1fr))", gap: "8px", alignItems: "flex-end", height: "180px", paddingTop: "1rem" }}>
              {weekdayBreakdown.counts.map((d) => {
                const h = d.count > 0 ? Math.max(14, Math.round((d.count / weekdayBreakdown.max) * 125)) : 4;
                return (
                  <div key={d.dow} style={{ textAlign: "center", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "flex-end", height: "100%" }}>
                    <span style={{ fontSize: "0.82rem", fontWeight: 800, color: "#1e1b18", marginBottom: "5px" }}>
                      {d.count}
                    </span>
                    <div
                      style={{
                        width: "100%",
                        maxWidth: "38px",
                        height: `${h}px`,
                        background: d.isWeekend ? "linear-gradient(180deg, #e58c2c 0%, #b45f0c 100%)" : "#94a3b8",
                        borderRadius: "6px 6px 0 0",
                      }}
                    />
                    <span style={{ fontSize: "0.78rem", fontWeight: d.isWeekend ? 800 : 600, color: "#334155", marginTop: "7px" }}>
                      {d.label}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Top Servizi Extra Più Richiesti / Venduti */}
          <div style={{ background: "#fff", borderRadius: "18px", border: "1px solid #e2e8f0", padding: "1.5rem", gridColumn: "1 / -1" }}>
            <h2 style={{ margin: "0 0 0.3rem 0", fontSize: "1.18rem", color: "#1e1b18" }}>
              ✨ Classifica Servizi Extra più Richiesti (Preventivi 2026, Allegato B &amp; Ticket Sposi)
            </h2>
            <p style={{ margin: "0 0 1rem 0", fontSize: "0.84rem", color: "#64748b" }}>
              Aggregazione in tempo reale dalle voci di catalogo aggiunte ai preventivi, ai preventivi extra e ai ticket dall&apos;Area Clienti.
            </p>
            {bundle.topExtraServices.length === 0 ? (
              <div style={{ padding: "1.4rem", background: "#faf8f5", borderRadius: "12px", border: "1px dashed #d6c5ae", color: "#78716c", fontSize: "0.88rem" }}>
                📊 <strong>Motore attivo e pronto:</strong> gli eventi importati dal vecchio Google Calendar non riportano le singole voci extra strutturate. Appena vengono salvati preventivi 2026 o approvati i primi ticket sposi, la classifica si popola automaticamente qui in ordine di frequenza.
              </div>
            ) : (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: "0.8rem" }}>
                {bundle.topExtraServices.map((srv, idx) => (
                  <div
                    key={srv.descrizione}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      padding: "0.75rem 1rem",
                      borderRadius: "10px",
                      background: "#faf8f5",
                      border: "1px solid #e7e1d6",
                    }}
                  >
                    <span style={{ fontWeight: 600, color: "#1e1b18", fontSize: "0.88rem" }}>
                      {idx + 1}. {srv.descrizione}
                    </span>
                    <span style={{ padding: "0.2rem 0.6rem", borderRadius: "999px", background: "#fff7ed", color: "#b45f0c", fontWeight: 800, fontSize: "0.8rem" }}>
                      {srv.conteggio}×
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
