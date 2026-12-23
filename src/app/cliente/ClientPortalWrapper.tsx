"use client";

import React, { useState, useEffect, useCallback } from "react";
import ClientDocuments from "./components/ClientDocuments";
import WeddingDiaryForm from "./components/WeddingDiaryForm";
import { computeDiaryProgress } from "./components/weddingDiaryFields";
import PaymentSchedule, { type ClientOfficialPayment } from "./components/PaymentSchedule";
import UpcomingEvents from "./components/UpcomingEvents";
import VenueGuide from "./components/VenueGuide";
import ClientTicketingHub from "./components/ClientTicketingHub";
import GuestManager from "./components/GuestManager";
import type { ServiceTicket } from "@/lib/localDb";
import type { SeatingPlanState } from "@/lib/seatingPlan";
import { getEventFreezeStatus } from "@/lib/eventWindow";
import { isDemoEntity } from "@/lib/demoRolePlay";
import {
  CLIENT_PHASE_DEFINITIONS,
  resolveClientPhase,
  type ClientPhaseNumber,
} from "@/lib/clientPhaseStandard";

interface ClientPortalWrapperProps {
  quote: any;
  clientQuotes?: any[];
  experiences?: any[];
  initialDiary?: any;
  initialSeatingPlan?: SeatingPlanState | null;
  initialTickets?: ServiceTicket[];
  signedPdf?: { available?: boolean } | null;
  contractUrl?: string;
  hasEconomicContract?: boolean;
  recordedPayments?: ClientOfficialPayment[];
  serviceChangesHistory?: any[];
  initialLang?: "it" | "en";
  mode?: "wedding" | "privato" | "storico";
}

export default function ClientPortalWrapper({
  quote,
  clientQuotes = [],
  experiences = [],
  initialDiary,
  initialSeatingPlan = null,
  initialTickets = [],
  signedPdf,
  contractUrl,
  hasEconomicContract,
  recordedPayments = [],
  serviceChangesHistory = [],
  initialLang = "it",
  mode = "wedding"
}: ClientPortalWrapperProps) {
  const [lang, setLang] = useState<"it" | "en">(initialLang);

  const eventDateStr = quote?.data_evento || "";
  // Calcolo se l'evento è storico (post-evento)
  const isHistorical =
    mode === "storico" ||
    (Boolean(eventDateStr) && new Date(eventDateStr).getTime() < new Date().setHours(0, 0, 0, 0));
  const isPrivato =
    mode === "privato" || (Boolean(quote?.tipo_evento) && quote.tipo_evento !== "wedding");
  const isWedding = !isPrivato;

  // L'Area Riservata operativa si sblocca SOLO dopo la firma digitale del contratto.
  // Gli eventi storici restano sempre accessibili (capsula del tempo / Club TDA).
  const isContractSigned = quote?.status === "firmato";
  const isAreaLocked = !isContractSigned && !isHistorical;

  const [activeTab, setActiveTab] = useState<"documenti" | "diary" | "acconti" | "guida" | "eventi-club" | "concierge" | "tavoli">(
    isHistorical ? "eventi-club" : "documenti"
  );

  const isEng = lang === "en";
  const clientName = quote?.clients?.nome ? `${quote.clients.nome} ${quote.clients.cognome || ''}` : "Sposi";

  // Percentuale di completamento del Wedding Diary (inizializzata dai dati server,
  // poi aggiornata in tempo reale dal form tramite callback).
  const [diaryProgress, setDiaryProgress] = useState<number>(() =>
    computeDiaryProgress(initialDiary?.answers)
  );
  const handleDiaryProgress = useCallback((pct: number) => {
    setDiaryProgress((prev) => (prev === pct ? prev : pct));
  }, []);

  // Il reminder del Wedding Diary è definito sotto, dopo `perms`.

  // I servizi sono concordati, inseriti e inviati esclusivamente dalla Direzione
  // (Roberto) tramite Allegato B. Gli sposi non possono mai modificarli in autonomia
  // dall'Area Cliente: la tabella delle voci resta sempre in sola lettura.

  // Calcolo giorni mancanti all'evento
  const [daysLeft, setDaysLeft] = useState<number | null>(null);

  useEffect(() => {
    if (eventDateStr) {
      const target = new Date(eventDateStr).getTime();
      const now = new Date().getTime();
      const diff = Math.ceil((target - now) / (1000 * 60 * 60 * 24));
      setDaysLeft(diff > 0 ? diff : 0);
    }
  }, [eventDateStr]);

  const isEventFrozen = getEventFreezeStatus(eventDateStr).isFrozen && !isHistorical;
  const currentPhase = resolveClientPhase({
    demoPhase: quote?.demo_phase,
    status: quote?.status,
    isHistorical,
    isFrozen: isEventFrozen,
    daysLeft,
  });
  const perms = currentPhase.permissions;
  const showDiaryBanner =
    isWedding &&
    !isHistorical &&
    perms.showDiary &&
    perms.diaryEditable &&
    activeTab !== "diary" &&
    diaryProgress < 80;

  // Avviso riutilizzabile per le sezioni operative bloccate in attesa di firma.
  const lockedSectionNotice = (
    <div
      style={{
        display: "flex",
        gap: "1rem",
        alignItems: "flex-start",
        background: "#fff8ee",
        border: "1px solid #f3d9b4",
        borderLeft: "4px solid #e58c2c",
        borderRadius: "16px",
        padding: "1.4rem 1.6rem",
        boxShadow: "0 8px 24px rgba(229,140,44,0.08)",
      }}
    >
      <span style={{ fontSize: "1.6rem", lineHeight: 1 }} aria-hidden="true">🔒</span>
      <div>
        <h3 style={{ margin: "0 0 0.4rem 0", color: "#9a5a10", fontSize: "1.05rem" }}>
          {isEng ? "Section locked until contract signature" : "Sezione bloccata in attesa di firma"}
        </h3>
        <p style={{ margin: 0, color: "#5a4a35", fontSize: "0.95rem", lineHeight: 1.6 }}>
          {isEng
            ? "This section will be editable directly by you as soon as the contract is signed. In the meantime, preliminary preferences can be noted by our office during your visit to the venue."
            : "Questa sezione sarà modificabile direttamente da voi non appena il contratto sarà firmato. Nel frattempo, le preferenze preliminari possono essere annotate dalla nostra segreteria durante la visita in villa."}
        </p>
      </div>
    </div>
  );

  return (
    <div style={{ minHeight: "100vh", background: "linear-gradient(180deg, #fbf9f5 0%, #f6f1e9 100%)", color: "#2c2a27", fontFamily: "'Outfit', sans-serif" }}>
      
      {/* Top Header Bar */}
      <header className="tda-portal-header" style={{
        background: "#ffffff",
        borderBottom: "1px solid #eae2d6",
        padding: "1.2rem 2.5rem",
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        flexWrap: "wrap",
        gap: "0.75rem",
        position: "sticky",
        top: 0,
        zIndex: 50,
        boxShadow: "0 4px 20px rgba(0,0,0,0.03)"
      }}>
        <div style={{ display: "flex", alignItems: "center", gap: "1rem" }}>
          {/* Logo Ufficiale La Terra degli Aranci */}
          <img 
            src="/tda-simbolo.png" 
            alt="La Terra degli Aranci Logo" 
            style={{ height: "46px", width: "auto", objectFit: "contain" }} 
          />
          <div>
            <span style={{ fontSize: "0.7rem", textTransform: "uppercase", letterSpacing: "2px", color: "#e58c2c", fontWeight: 700, display: "block" }}>
              ECOSISTEMA
            </span>
            <h1 style={{ fontSize: "1.25rem", margin: 0, fontWeight: 600, color: "#1e1b18", fontFamily: "serif" }}>
              La Terra degli Aranci
            </h1>
          </div>
        </div>

        {/* Controls: Language Switcher & Exit */}
        <div style={{ display: "flex", alignItems: "center", gap: "0.65rem", flexWrap: "wrap" }}>
          <div style={{ display: "flex", background: "#f3ede3", padding: "3px", borderRadius: "20px", border: "1px solid #e2d7c7" }}>
            <button
              type="button"
              onClick={() => setLang("it")}
              style={{
                padding: "0.4rem 0.9rem",
                borderRadius: "16px",
                border: "none",
                fontSize: "0.82rem",
                fontWeight: 600,
                background: lang === "it" ? "#ffffff" : "transparent",
                color: lang === "it" ? "#e58c2c" : "#666",
                cursor: "pointer",
                boxShadow: lang === "it" ? "0 2px 6px rgba(0,0,0,0.08)" : "none",
                transition: "all 0.2s"
              }}
            >
              🇮🇹 Italiano
            </button>
            <button
              type="button"
              onClick={() => setLang("en")}
              style={{
                padding: "0.4rem 0.9rem",
                borderRadius: "16px",
                border: "none",
                fontSize: "0.82rem",
                fontWeight: 600,
                background: lang === "en" ? "#ffffff" : "transparent",
                color: lang === "en" ? "#e58c2c" : "#666",
                cursor: "pointer",
                boxShadow: lang === "en" ? "0 2px 6px rgba(0,0,0,0.08)" : "none",
                transition: "all 0.2s"
              }}
            >
              🇬🇧 English
            </button>
          </div>

          <button
            type="button"
            onClick={async () => {
              try {
                await fetch("/api/auth/logout", { method: "POST" });
              } catch {}
              window.location.href = "/login";
            }}
            style={{
              padding: "0.5rem 1rem",
              borderRadius: "10px",
              border: "1px solid #dcd3c5",
              background: "#ffffff",
              color: "#666",
              fontSize: "0.85rem",
              cursor: "pointer",
              fontWeight: 500,
            }}
          >
            {isEng ? "Exit Portal ⏻" : "Esci dall'Area ⏻"}
          </button>
        </div>
      </header>

      {/* Main Container */}
      <main className="tda-portal-main" style={{ maxWidth: "1120px", margin: "0 auto", padding: "clamp(1rem, 3vw, 2.2rem)" }}>

        {/* Welcome Hero Banner */}
        <div
          className="tda-portal-hero tda-client-hero"
          style={{
            background: "linear-gradient(135deg, #1c1917 0%, #2f2822 100%)",
            color: "#ffffff",
            borderRadius: "22px",
            padding: "clamp(1.35rem, 3.5vw, 2.6rem)",
            marginBottom: "1.25rem",
            boxShadow: "0 16px 38px rgba(0,0,0,0.14)",
            border: "1px solid rgba(229,140,44,0.3)",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: "1.4rem",
          }}
        >
          <div style={{ flex: "1 1 340px", minWidth: 0 }}>
            <div style={{ display: "flex", alignItems: "center", gap: "0.6rem", flexWrap: "wrap", marginBottom: "0.7rem" }}>
              <span style={{ fontSize: "0.76rem", textTransform: "uppercase", letterSpacing: "2.4px", color: "#e58c2c", fontWeight: 700 }}>
                {isHistorical
                  ? (isEng ? "EXCLUSIVE VIP CLUB TDA" : "CLUB ESCLUSIVO LA TERRA DEGLI ARANCI")
                  : isPrivato
                  ? (isEng ? "PRIVATE EVENT PORTAL" : "PORTALE EVENTO PRIVATO")
                  : (isEng ? "WELCOME TO YOUR WEDDING JOURNEY" : "BENVENUTI A LA TERRA DEGLI ARANCI")}
              </span>
              <span
                style={{
                  fontSize: "0.72rem",
                  fontWeight: 700,
                  padding: "0.22rem 0.65rem",
                  borderRadius: "999px",
                  background: isHistorical
                    ? "rgba(229,140,44,0.22)"
                    : isContractSigned
                    ? "rgba(34,197,94,0.2)"
                    : "rgba(251,146,60,0.22)",
                  border: `1px solid ${isContractSigned ? "rgba(134,239,172,0.45)" : "rgba(251,191,36,0.45)"}`,
                  color: isContractSigned ? "#86efac" : "#fde68a",
                }}
              >
                {isHistorical
                  ? (isEng ? "✨ Club Archive" : "✨ Club Storico")
                  : isContractSigned
                  ? (isEng ? "✅ Contract Confirmed" : "✅ Contratto Confermato")
                  : (isEng ? "⏳ Date Reserved" : "⏳ Opzione Riservata")}
              </span>
            </div>
            <h2 style={{ fontSize: "clamp(1.65rem, 3.6vw, 2.35rem)", fontFamily: "serif", fontWeight: 400, margin: "0 0 0.7rem 0", color: "#ffffff", lineHeight: 1.2 }}>
              {isEng ? `Hello, ${clientName}` : `Benvenuti, ${clientName}`}
            </h2>
            <p style={{ color: "#d6cfc7", fontSize: "clamp(0.92rem, 1.8vw, 1.04rem)", lineHeight: 1.6, margin: 0, maxWidth: "660px" }}>
              {isHistorical
                ? (isEng
                    ? "Welcome to the Exclusive Ecosystem Club. Access priority 48h booking and 20% discounts for seasonal galas and dinners, or revisit your historical moments."
                    : "Benvenuti nel Club Esclusivo La Terra degli Aranci. Accedete con prelazione 48h e tariffe convenzionate (-20%) per tutti i concerti e le cene di gala presso la struttura, e consultate il vostro archivio dei ricordi.")
                : isPrivato
                ? (isEng
                    ? "Welcome to your personal space. Review your proposal, signed agreement, requests and venue guide with Roberto Sola and our team."
                    : "Benvenuti nel vostro spazio riservato. Qui potete consultare il riepilogo del preventivo e contratto, inviare richieste e consultare la guida ospiti con Roberto Sola ed il nostro staff.")
                : (isEng
                    ? "Here is your personal space where you can view your proposal, agreements, wedding diary, tables, requests and guest guide."
                    : "Questo è il vostro spazio riservato. Qui potete consultare preventivo e contratto, compilare il Wedding Diary, gestire tavoli, inviare richieste e preparare l'accoglienza con il nostro team.")}
            </p>
          </div>

          {/* Countdown Badge */}
          {daysLeft !== null && daysLeft > 0 && !isHistorical && (
            <div
              className="tda-portal-countdown"
              style={{
                flex: "0 1 215px",
                background: "rgba(229, 140, 44, 0.14)",
                border: "1px solid rgba(229, 140, 44, 0.42)",
                backdropFilter: "blur(10px)",
                borderRadius: "18px",
                padding: "1.2rem 1.5rem",
                textAlign: "center",
                minWidth: "175px",
              }}
            >
              <span style={{ fontSize: "2.5rem", fontWeight: 700, color: "#e58c2c", lineHeight: 1, display: "block" }}>
                {daysLeft}
              </span>
              <span style={{ fontSize: "0.82rem", textTransform: "uppercase", letterSpacing: "1px", color: "#e5dcd0", marginTop: "0.3rem", display: "block" }}>
                {isEng
                  ? (isPrivato ? "Days to your Event" : "Days to your Big Day")
                  : (isPrivato ? "Giorni al Vostro Evento" : "Giorni al Gran Giorno")}
              </span>
              <small style={{ fontSize: "0.75rem", color: "#b7afa5", display: "block", marginTop: "0.4rem" }}>
                📅 {new Date(eventDateStr).toLocaleDateString(isEng ? "en-US" : "it-IT", { day: "numeric", month: "long", year: "numeric" })}
              </small>
            </div>
          )}
        </div>

        {/* Percorso del Vostro Evento */}
        {!isHistorical && (() => {
          const steps = isWedding
            ? [
                { id: "opt", label: isEng ? "Date Reserved" : "Data Riservata", done: true },
                { id: "sig", label: isEng ? "Contract Signed" : "Contratto Firmato", done: isContractSigned },
                { id: "diary", label: isEng ? `Wedding Diary (${diaryProgress}%)` : `Wedding Diary (${diaryProgress}%)`, done: diaryProgress >= 80 },
                { id: "day", label: isEng ? "Wedding Day" : "Gran Giorno", done: false },
              ]
            : [
                { id: "opt", label: isEng ? "Date Reserved" : "Data Riservata", done: true },
                { id: "sig", label: isEng ? "Contract Signed" : "Contratto Firmato", done: isContractSigned },
                { id: "day", label: isEng ? "Event Day" : "Giorno dell'Evento", done: false },
              ];
          return (
            <div
              className="tda-client-journey"
              style={{
                background: "#ffffff",
                border: "1px solid #ece3d5",
                borderRadius: "16px",
                padding: "0.85rem 1.1rem",
                marginBottom: "1.35rem",
                boxShadow: "0 4px 16px rgba(0,0,0,0.03)",
              }}
            >
              {steps.map((st, idx) => (
                <div
                  key={st.id}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "0.55rem",
                    padding: "0.35rem 0.65rem",
                    borderRadius: "10px",
                    background: st.done ? "#f0fdf4" : "#faf8f5",
                    border: `1px solid ${st.done ? "#bbf7d0" : "#ece3d5"}`,
                    fontSize: "0.8rem",
                    fontWeight: 700,
                    color: st.done ? "#166534" : "#6a6764",
                  }}
                >
                  <span
                    style={{
                      width: "20px",
                      height: "20px",
                      borderRadius: "999px",
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      fontSize: "0.7rem",
                      fontWeight: 800,
                      background: st.done ? "#16a34a" : "#e7e1d6",
                      color: st.done ? "#ffffff" : "#514d48",
                      flexShrink: 0,
                    }}
                  >
                    {st.done ? "✓" : idx + 1}
                  </span>
                  <span>{st.label}</span>
                </div>
              ))}
            </div>
          );
        })()}

        {/* Banner Bloccante unico: nascosto nella tab Documenti (già presente il box firma in ClientDocuments) e in Fase 1 */}
        {isAreaLocked && activeTab !== "documenti" && currentPhase.phase !== 1 && (
          <div
            style={{
              background: "linear-gradient(135deg, #ffffff 0%, #fff7ed 100%)",
              border: "2px solid #f97316",
              borderRadius: "20px",
              padding: "2.2rem 2.5rem",
              marginBottom: "2rem",
              boxShadow: "0 12px 30px rgba(249, 115, 22, 0.15)",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "0.8rem", marginBottom: "0.7rem", flexWrap: "wrap" }}>
              <span style={{ fontSize: "1.8rem", lineHeight: 1 }} aria-hidden="true">🔒</span>
              <span
                style={{
                  fontSize: "0.75rem",
                  fontWeight: 800,
                  padding: "0.35rem 0.85rem",
                  borderRadius: "20px",
                  background: "#c2410c",
                  color: "#ffffff",
                  textTransform: "uppercase",
                  letterSpacing: "1.2px",
                }}
              >
                {isEng ? "Private Area Pending Signature" : "Area Riservata in Attesa di Firma"}
              </span>
            </div>

            <h3 style={{ fontSize: "1.55rem", color: "#1e1b18", margin: "0 0 0.6rem 0", fontWeight: 600 }}>
              {isEng
                ? "Date Reserved — Awaiting Digital Signature"
                : "Data Opzionata — In Attesa di Firma Digitale"}
            </h3>

            <p style={{ color: "#4a3c31", fontSize: "1rem", lineHeight: 1.65, margin: "0 0 1.5rem 0", maxWidth: "760px" }}>
              {isEng
                ? "Welcome to La Terra degli Aranci! Your date is currently reserved pending contract signature and deposit. The Wedding Diary is already active: tell us your tastes, the spaces you love and your ideas even before the visit or the signature. Only after the contract is signed will the strictly accounting and operational sections unlock (final table plan and payment schedule)."
                : "Benvenuti a La Terra degli Aranci! La vostra data è attualmente riservata in attesa di firma del contratto e acconto. Il Wedding Diary è già attivo e accessibile: raccontateci i vostri gusti, gli spazi che amate e le vostre idee già prima della visita o della firma contrattuale. Solo dopo la firma si sbloccheranno le sezioni strettamente contabili e operative (disposizione definitiva dei tavoli e piano acconti)."}
            </p>

            <div className="tda-sym-grid-2" style={{ display: "flex", flexWrap: "wrap", gap: "0.8rem", alignItems: "center" }}>
              <a
                href={contractUrl || "#"}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "0.7rem",
                  background: "linear-gradient(135deg, #e58c2c 0%, #d17a22 100%)",
                  color: "#ffffff",
                  padding: "1.05rem 2rem",
                  borderRadius: "14px",
                  fontWeight: 700,
                  fontSize: "1.02rem",
                  textDecoration: "none",
                  boxShadow: "0 8px 20px rgba(229,140,44,0.4)",
                }}
              >
                {isEng
                  ? "✍️ Sign the Contract"
                  : "✍️ Firma il Contratto"}
              </a>

              {isWedding && perms.showDiary && (
                <button
                  type="button"
                  onClick={() => setActiveTab("diary")}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "0.7rem",
                    background: "#ffffff",
                    color: "#b8761f",
                    padding: "1.05rem 2rem",
                    borderRadius: "14px",
                    fontWeight: 700,
                    fontSize: "1.02rem",
                    border: "2px solid #e58c2c",
                    cursor: "pointer",
                    boxShadow: "0 8px 20px rgba(229,140,44,0.15)",
                    fontFamily: "inherit",
                  }}
                >
                  📖 {isEng ? "Fill in the Wedding Diary (Preferences)" : "Compila il Wedding Diary (Preferenze)"}
                </button>
              )}
            </div>
          </div>
        )}

        {/* Reminder Banner: Wedding Diary incompleto (< 80%) */}
        {showDiaryBanner && (
          <div
            style={{
              position: "relative",
              display: "flex",
              alignItems: "center",
              gap: "1.25rem",
              flexWrap: "wrap",
              background: "linear-gradient(135deg, #fff8ee 0%, #fdf1e0 100%)",
              border: "1px solid #f3d9b4",
              borderLeft: "4px solid #e58c2c",
              borderRadius: "16px",
              padding: "1.15rem 1.4rem",
              marginBottom: "1.75rem",
              boxShadow: "0 8px 24px rgba(229,140,44,0.08)",
            }}
          >
            <span style={{ fontSize: "1.6rem", lineHeight: 1 }} aria-hidden="true">📖</span>

            <div style={{ flex: "1 1 320px", minWidth: "260px" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "0.6rem", flexWrap: "wrap", marginBottom: "0.3rem" }}>
                <span style={{ fontSize: "0.7rem", textTransform: "uppercase", letterSpacing: "2px", color: "#b8761f", fontWeight: 700 }}>
                  {isEng ? "WEDDING DIARY" : "WEDDING DIARY"}
                </span>
                <span
                  style={{
                    fontSize: "0.72rem",
                    fontWeight: 700,
                    color: "#9a5a10",
                    background: "#fdeacd",
                    border: "1px solid #f3d9b4",
                    borderRadius: "999px",
                    padding: "0.1rem 0.55rem",
                  }}
                >
                  {diaryProgress}%
                </span>
              </div>
              <p style={{ margin: 0, color: "#5a4a35", fontSize: "0.95rem", lineHeight: 1.55 }}>
                {isEng
                  ? "Complete your Wedding Diary: it will help our Wedding Planner six months before the event to craft the perfect direction of your wedding."
                  : "Completa il vostro Wedding Diary: aiuterà la nostra Wedding Planner a -6 mesi a preparare la regia perfetta del matrimonio."}
              </p>

              {/* Barra di avanzamento sobria */}
              <div style={{ height: "5px", background: "#f0e0c8", borderRadius: "999px", overflow: "hidden", marginTop: "0.65rem", maxWidth: "420px" }}>
                <div
                  style={{
                    width: `${diaryProgress}%`,
                    height: "100%",
                    borderRadius: "999px",
                    background: "linear-gradient(90deg, #f0b46a, #e58c2c)",
                    transition: "width 0.45s ease",
                  }}
                />
              </div>
            </div>

            <button
              type="button"
              onClick={() => setActiveTab("diary")}
              style={{
                padding: "0.72rem 1.3rem",
                borderRadius: "999px",
                border: "none",
                background: "linear-gradient(135deg, #e58c2c 0%, #d17a22 100%)",
                color: "#ffffff",
                fontWeight: 600,
                fontSize: "0.88rem",
                cursor: "pointer",
                whiteSpace: "nowrap",
                boxShadow: "0 6px 16px rgba(229,140,44,0.28)",
              }}
            >
              {isEng ? "Complete the Diary →" : "Completa il Diary →"}
            </button>
          </div>
        )}

        {/* Barra Standard Progressiva "Bibbia Fasi 1–5" */}
        <div
          aria-label="Percorso progressivo dell'evento"
          style={{
            background: "#ffffff",
            border: "1px solid #ece3d5",
            borderRadius: "16px",
            padding: "0.85rem 1.05rem",
            marginBottom: "1rem",
            boxShadow: "0 2px 10px rgba(30,27,24,0.03)",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem", marginBottom: "0.6rem" }}>
            <span style={{ fontSize: "0.78rem", fontWeight: 800, color: "#1e1b18" }}>
              {isEng ? currentPhase.titleEn : currentPhase.titleIt}
            </span>
            <span
              style={{
                fontSize: "0.7rem",
                fontWeight: 800,
                padding: "0.14rem 0.55rem",
                borderRadius: "999px",
                background: currentPhase.badgeBg,
                color: currentPhase.badgeColor,
                border: `1px solid ${currentPhase.badgeBorder}`,
              }}
            >
              {currentPhase.shortLabel}
            </span>
          </div>
          <div className="tda-client-journey">
            {([1, 2, 3, 4, 5] as ClientPhaseNumber[]).map((num) => {
              const def = CLIENT_PHASE_DEFINITIONS[num];
              const isCurrent = num === currentPhase.phase;
              const isDone = num < currentPhase.phase;
              return (
                <div
                  key={num}
                  style={{
                    padding: "0.35rem 0.6rem",
                    borderRadius: "10px",
                    fontSize: "0.72rem",
                    fontWeight: isCurrent ? 800 : 700,
                    textAlign: "center",
                    background: isCurrent ? "#1e1b18" : isDone ? "#f0fdf4" : "#faf8f5",
                    color: isCurrent ? "#ffffff" : isDone ? "#166534" : "#a8a29e",
                    border: `1px solid ${isCurrent ? "#1e1b18" : isDone ? "#bbf7d0" : "#ece3d5"}`,
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                  }}
                >
                  {isDone ? "✓ " : isCurrent ? "● " : ""}
                  {def.shortLabel}
                </div>
              );
            })}
          </div>
        </div>

        {/* Navigazione Unificata 1-Tap */}
        <div
          className="tab-nav tda-sym-tabs tda-client-nav"
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: "0.55rem",
            marginBottom: "1.6rem",
            background: "#ffffff",
            padding: "0.45rem",
            borderRadius: "16px",
            border: "1px solid #ece3d5",
            boxShadow: "0 4px 16px rgba(0,0,0,0.03)",
          }}
        >
          {/* Preventivo & Contratto (sempre disponibile) */}
          <button
            type="button"
            onClick={() => setActiveTab("documenti")}
            style={{
              padding: "0.75rem 1.15rem",
              borderRadius: "11px",
              border: "none",
              fontSize: "0.9rem",
              fontWeight: 700,
              cursor: "pointer",
              background: activeTab === "documenti" ? "#1e1b18" : "transparent",
              color: activeTab === "documenti" ? "#ffffff" : "#5a554e",
              transition: "all 0.2s",
            }}
          >
            {currentPhase.phase === 1
              ? (isEng ? "📋 Welcome & Visit" : "📋 Riepilogo Visita")
              : `📋 ${isHistorical ? (isEng ? "Historical Archive" : "Archivio Storico") : (isEng ? "Contract & Proposal" : "Preventivo & Contratto")}`}
          </button>

          {/* Piano Acconti (da Fase 2 in poi, non storico) */}
          {perms.showEstrattoConto && quote?.status === "firmato" && !isHistorical && (
            <button
              type="button"
              onClick={() => setActiveTab("acconti")}
              style={{
                padding: "0.75rem 1.15rem",
                borderRadius: "11px",
                border: "none",
                fontSize: "0.9rem",
                fontWeight: 700,
                cursor: "pointer",
                background: activeTab === "acconti" ? "#1e1b18" : "transparent",
                color: activeTab === "acconti" ? "#ffffff" : "#5a554e",
                transition: "all 0.2s",
              }}
            >
              💰 {isEng ? "Payment Schedule" : "Piano Acconti"}
            </button>
          )}

          {/* Wedding Diary: ESCLUSIVO per chi si sposa (visibile da Fase 2 in poi) */}
          {isWedding && !isHistorical && perms.showDiary && (
            <button
              type="button"
              onClick={() => setActiveTab("diary")}
              style={{
                padding: "0.75rem 1.15rem",
                borderRadius: "11px",
                border: activeTab === "diary" ? "none" : (diaryProgress < 80 ? "1px solid #e58c2c" : "none"),
                fontSize: "0.9rem",
                fontWeight: 700,
                cursor: "pointer",
                background: activeTab === "diary" ? "#e58c2c" : "transparent",
                color: activeTab === "diary" ? "#ffffff" : (diaryProgress < 80 ? "#b8761f" : "#5a554e"),
                transition: "all 0.2s",
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                gap: "0.45rem",
              }}
            >
              <span>{perms.diaryEditable ? "📖" : "🔒"}</span>
              <span>{isEng ? "Wedding Diary" : "Wedding Diary"}</span>
              {diaryProgress < 80 && (
                <span style={{ fontSize: "0.7rem", padding: "0.1rem 0.5rem", borderRadius: "999px", background: activeTab === "diary" ? "rgba(255,255,255,0.25)" : "#fdeacd", color: activeTab === "diary" ? "#ffffff" : "#9a5a10", fontWeight: 700 }}>
                  {diaryProgress}%
                </span>
              )}
            </button>
          )}

          {/* Invitati & Tavoli: ESCLUSIVO per chi si sposa (visibile da Fase 2 in poi) */}
          {isWedding && !isHistorical && perms.showTavoli && (
            <button
              type="button"
              onClick={() => setActiveTab("tavoli")}
              style={{
                padding: "0.75rem 1.15rem",
                borderRadius: "11px",
                border: "none",
                fontSize: "0.9rem",
                fontWeight: 700,
                cursor: "pointer",
                background: activeTab === "tavoli" ? "#166534" : "transparent",
                color: activeTab === "tavoli" ? "#ffffff" : "#5a554e",
                transition: "all 0.2s",
              }}
            >
              {perms.tavoliEditable ? "🪑" : "🔒"} {isEng ? "Guests & Tables" : "Invitati & Tavoli"}
            </button>
          )}

          {/* Richieste & Ticket (da Fase 3 in poi per eventi attivi) */}
          {!isHistorical && perms.showConciergeTickets && (
            <button
              type="button"
              onClick={() => setActiveTab("concierge")}
              style={{
                padding: "0.75rem 1.15rem",
                borderRadius: "11px",
                border: "none",
                fontSize: "0.9rem",
                fontWeight: 700,
                cursor: "pointer",
                background: activeTab === "concierge" ? "#1e1b18" : "transparent",
                color: activeTab === "concierge" ? "#ffffff" : "#5a554e",
                transition: "all 0.2s",
              }}
            >
              🎫 {isEng ? "Requests & Tickets" : "Richieste & Ticket"}
            </button>
          )}

          {/* Guida Ospiti (sempre disponibile) */}
          <button
            type="button"
            onClick={() => setActiveTab("guida")}
            style={{
              padding: "0.75rem 1.15rem",
              borderRadius: "11px",
              border: "none",
              fontSize: "0.9rem",
              fontWeight: 700,
              cursor: "pointer",
              background: activeTab === "guida" ? "#1e1b18" : "transparent",
              color: activeTab === "guida" ? "#ffffff" : "#5a554e",
              transition: "all 0.2s",
            }}
          >
            ℹ️ {isEng ? "Venue Guide & Info" : "Guida Location & Ospiti"}
          </button>

          {/* Sezioni Storiche Extra */}
          {isHistorical && (
            <>
              <button
                type="button"
                onClick={() => setActiveTab("eventi-club")}
                style={{
                  padding: "0.75rem 1.15rem",
                  borderRadius: "11px",
                  border: "none",
                  fontSize: "0.9rem",
                  fontWeight: 700,
                  cursor: "pointer",
                  background: activeTab === "eventi-club" ? "#166534" : "transparent",
                  color: activeTab === "eventi-club" ? "#ffffff" : "#5a554e",
                  transition: "all 0.2s",
                }}
              >
                🥂 {isEng ? "Upcoming Club Events" : "Eventi in Programma"}
              </button>
              {isWedding && perms.showDiary && (
                <button
                  type="button"
                  onClick={() => setActiveTab("diary")}
                  style={{
                    padding: "0.75rem 1.15rem",
                    borderRadius: "11px",
                    border: "none",
                    fontSize: "0.9rem",
                    fontWeight: 700,
                    cursor: "pointer",
                    background: activeTab === "diary" ? "#e58c2c" : "transparent",
                    color: activeTab === "diary" ? "#ffffff" : "#5a554e",
                    transition: "all 0.2s",
                  }}
                >
                  🕰️ {isEng ? "Your Memory Capsule" : "La Vostra Capsula del Tempo"}
                </button>
              )}
              <button
                type="button"
                onClick={() => setActiveTab("concierge")}
                style={{
                  padding: "0.75rem 1.15rem",
                  borderRadius: "11px",
                  border: "none",
                  fontSize: "0.9rem",
                  fontWeight: 700,
                  cursor: "pointer",
                  background: activeTab === "concierge" ? "#1e1b18" : "transparent",
                  color: activeTab === "concierge" ? "#ffffff" : "#5a554e",
                  transition: "all 0.2s",
                }}
              >
                🤵‍♂️ {isEng ? "Digital Concierge" : "Il Salotto Digitale"}
              </button>
            </>
          )}
        </div>

        {/* Tab Content Display */}
        {activeTab === "documenti" && (
          <ClientDocuments
            quote={quote}
            clientQuotes={clientQuotes}
            experiences={experiences}
            signedPdf={signedPdf}
            contractUrl={contractUrl}
            hasEconomicContract={hasEconomicContract}
            lang={lang}
            isHistoricalDashboard={isHistorical}
            isAreaLocked={isAreaLocked}
            serviceChangesHistory={serviceChangesHistory}
          />
        )}

        {activeTab === "diary" && isWedding && (
          <>
            {isAreaLocked && (
              <div
                style={{
                  display: "flex",
                  gap: "1rem",
                  alignItems: "flex-start",
                  background: "linear-gradient(135deg, #fff8ee 0%, #fdf1e0 100%)",
                  border: "1px solid #f3d9b4",
                  borderLeft: "4px solid #e58c2c",
                  borderRadius: "16px",
                  padding: "1.4rem 1.6rem",
                  marginBottom: "1.5rem",
                  boxShadow: "0 8px 24px rgba(229,140,44,0.1)",
                }}
              >
                <span style={{ fontSize: "1.7rem", lineHeight: 1 }} aria-hidden="true">🌟</span>
                <div>
                  <h3 style={{ margin: "0 0 0.4rem 0", color: "#9a5a10", fontSize: "1.08rem" }}>
                    {isEng
                      ? "Pre-Visit & Pre-Signature Wedding Diary"
                      : "Wedding Diary Pre-Visita & Pre-Firma"}
                  </h3>
                  <p style={{ margin: 0, color: "#5a4a35", fontSize: "0.95rem", lineHeight: 1.65 }}>
                    {isEng
                      ? "Express your wishes, style and ideas for your event here. Your notes are shared in real time with our office and Roberto Sola, so we can welcome you at our best and build the perfect proposal for you."
                      : "Esprimete qui i vostri desideri, lo stile e le idee per il vostro evento. Le vostre indicazioni saranno trasmesse in tempo reale alla nostra segreteria e a Roberto Sola per accogliervi al meglio e costruire la proposta perfetta per voi."}
                  </p>
                </div>
              </div>
            )}
            <WeddingDiaryForm
              clientId={quote?.client_id || ""}
              quoteId={quote?.id}
              initialData={initialDiary}
              lang={lang}
              isReadOnly={isHistorical}
              onProgressChange={handleDiaryProgress}
            />
          </>
        )}

        {activeTab === "eventi-club" && (
          <UpcomingEvents lang={lang} />
        )}

        {activeTab === "concierge" && (
          <ClientTicketingHub
            quoteId={quote?.id || ""}
            clientName={clientName}
            eventDate={eventDateStr}
            lang={lang}
            isHistorical={isHistorical}
            initialTickets={initialTickets}
          />
        )}

        {activeTab === "tavoli" && isWedding && (
          isAreaLocked ? (
            lockedSectionNotice
          ) : (
            <GuestManager
              lang={lang}
              clientId={quote?.client_id || quote?.clients?.id || ""}
              quoteId={quote?.id || ""}
              coupleName={clientName}
              eventDate={eventDateStr}
              isDemo={isDemoEntity(quote)}
              isFrozen={getEventFreezeStatus(eventDateStr).isFrozen && !isHistorical}
              initialPlan={initialSeatingPlan || initialDiary?.answers?.seating_plan || null}
            />
          )
        )}

        {activeTab === "acconti" && (
          <PaymentSchedule
            totalAmount={Number(quote?.totale_calcolato || 0)}
            importoCaparra={quote?.importo_caparra ?? undefined}
            importoSecondoAcconto={quote?.importo_secondo_acconto ?? undefined}
            tipoEvento={quote?.tipo_evento}
            isSigned={quote?.status === "firmato"}
            hasEconomicContract={hasEconomicContract}
            recordedPayments={recordedPayments}
            lang={lang}
            quoteId={quote?.id}
            clientName={clientName}
            eventDate={eventDateStr}
          />
        )}

        {activeTab === "guida" && (
          <VenueGuide lang={lang} onNavigateToConcierge={() => setActiveTab("concierge")} />
        )}

      </main>
    </div>
  );
}
