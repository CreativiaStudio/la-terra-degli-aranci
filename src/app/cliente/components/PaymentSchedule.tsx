"use client";

import React, { useState } from "react";
import { sixMonthsBefore } from "@/lib/contractPayments";
import { SANTO_STEFANO_CORP, IOVINO_CORP } from "@/lib/fiscalCalculator";

export interface ClientOfficialPayment {
  id: string;
  importo: number;
  data_pagamento?: string;
  metodo?: string;
  causale?: string;
  societa?: string;
}

interface PaymentScheduleProps {
  totalAmount?: number;
  importoCaparra?: number;
  importoSecondoAcconto?: number;
  tipoEvento?: string;
  isSigned?: boolean;
  hasEconomicContract?: boolean;
  recordedPayments?: ClientOfficialPayment[];
  lang?: "it" | "en";
  quoteId?: string;
  clientName?: string;
  eventDate?: string;
}

function formatDate(iso?: string | null): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso ?? ""));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "—";
}

function getDaysDiff(scadenzaIso?: string | null): number | null {
  if (!scadenzaIso) return null;
  const dScad = new Date(scadenzaIso).getTime();
  const dNow = new Date().setHours(0, 0, 0, 0);
  if (!Number.isFinite(dScad)) return null;
  return Math.ceil((dScad - dNow) / (1000 * 3600 * 24));
}

export default function PaymentSchedule({
  totalAmount = 0,
  importoCaparra,
  importoSecondoAcconto,
  tipoEvento,
  isSigned = true,
  hasEconomicContract,
  recordedPayments = [],
  lang = "it",
  quoteId,
  clientName,
  eventDate,
}: PaymentScheduleProps) {
  const isEng = lang === "en";
  const [copiedIban, setCopiedIban] = useState<string | null>(null);

  const handleCopyIban = (iban: string, key: string) => {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText(iban.replace(/\s+/g, ""));
    }
    setCopiedIban(key);
    setTimeout(() => setCopiedIban(null), 2500);
  };

  const handleDownloadReceipt = (stepIndex: number, amount: number) => {
    const qId = quoteId || "demo-firmato";
    window.open(
      `/api/ricevuta?quoteId=${encodeURIComponent(qId)}&step=${stepIndex}&importo=${amount}`,
      "_blank"
    );
  };

  const isPlanActive = (hasEconomicContract ?? totalAmount > 0) && totalAmount > 0;
  if (!isPlanActive) {
    return (
      <div style={{ background: "#ffffff", borderRadius: "18px", padding: "clamp(1.1rem, 3vw, 2.2rem)", boxShadow: "0 10px 30px rgba(0,0,0,0.03)", border: "1px solid #eee7de" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: "0.75rem", marginBottom: "0.8rem" }}>
          <div>
            <span style={{ fontSize: "0.8rem", textTransform: "uppercase", letterSpacing: "2px", color: "#e58c2c", fontWeight: 700 }}>
              {isEng ? "PAYMENT PLAN & DEPOSITS" : "PIANO ACCONTI & SCADENZE"}
            </span>
            <h2 style={{ fontSize: "1.65rem", color: "#1e1b18", marginTop: "0.3rem", marginBottom: 0 }}>
              💶 {isEng ? "Deposits & Schedule" : "Scadenzario Acconti & Coordinate Bancarie"}
            </h2>
          </div>
          {quoteId && (
            <a
              href={`/api/estratto-conto?quoteId=${encodeURIComponent(quoteId)}`}
              target="_blank"
              rel="noopener noreferrer"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "0.45rem",
                padding: "0.6rem 1rem",
                borderRadius: "10px",
                background: "#1e1b18",
                color: "#ffffff",
                textDecoration: "none",
                fontWeight: 700,
                fontSize: "0.84rem",
              }}
            >
              📊 {isEng ? "Statement PDF" : "Estratto Conto PDF"}
            </a>
          )}
        </div>
        <div style={{ background: "#fcfaf6", border: "1px solid #eadfcd", borderRadius: "14px", padding: "1.2rem 1.35rem", color: "#5a4a35", fontSize: "0.94rem", lineHeight: 1.6 }}>
          <strong>ℹ️ {isEng ? "No digital payment plan active yet" : "Nessun piano rate digitale attivo al momento"}</strong>
          <div style={{ marginTop: "0.3rem", color: "#78716c", fontSize: "0.88rem" }}>
            {isEng
              ? "As soon as the agreed quotation and contract amounts are recorded with Roberto Sola, you will find your official installments and receipts here."
              : "Non appena il contratto economico sarà finalizzato con Roberto Sola, troverete qui tutte le rate, lo stato dei versamenti reali e le ricevute."}
          </div>
        </div>
      </div>
    );
  }

  const isWedding = !tipoEvento || String(tipoEvento).trim().toLowerCase() === "wedding";
  const defaultCaparraTarget = isWedding ? 1500 : 1000;
  const caparra =
    importoCaparra != null && Number.isFinite(Number(importoCaparra))
      ? Math.max(0, Math.min(Number(importoCaparra), totalAmount))
      : Math.min(defaultCaparraTarget, totalAmount);
  const secondoAcconto =
    importoSecondoAcconto != null && Number.isFinite(Number(importoSecondoAcconto))
      ? Math.max(0, Math.min(Number(importoSecondoAcconto), Math.max(0, totalAmount - caparra)))
      : isWedding
        ? Math.min(3000, Math.max(0, totalAmount - caparra))
        : 0;
  const saldo = Math.max(0, totalAmount - caparra - secondoAcconto);

  const totalPaid = recordedPayments.reduce((acc, p) => acc + (Number(p?.importo) || 0), 0);
  const caparraPaid = isSigned && caparra > 0 && totalPaid >= caparra;
  const secondoPaid = isSigned && secondoAcconto > 0 && totalPaid >= caparra + secondoAcconto;
  const saldoPaid = isSigned && saldo > 0 && totalPaid >= totalAmount;

  // Calcolo date reali
  const dataSecondoAcconto = eventDate ? sixMonthsBefore(eventDate) : null;
  const daysDiffSecondo = dataSecondoAcconto ? getDaysDiff(dataSecondoAcconto) : null;

  // Banner scadenza attiva per la coppia (solo se il 2° acconto è dovuto e non ancora saldato)
  const isSecondoOverdue = !secondoPaid && secondoAcconto > 0 && daysDiffSecondo !== null && daysDiffSecondo < 0;
  const isSecondoUpcoming = !secondoPaid && secondoAcconto > 0 && daysDiffSecondo !== null && daysDiffSecondo >= 0 && daysDiffSecondo <= 30;

  const payments: Array<{
    step: string;
    amount: number;
    dueDate: string;
    company: string;
    iban: string | null;
    banca: string | null;
    ibanKey: string | null;
    status: string;
    isOverdue?: boolean;
    isUpcoming?: boolean;
    daysDiff?: number | null;
    desc: string;
  }> = [
    {
      step: isEng
        ? `1. First Deposit (€${caparra.toLocaleString("it-IT")})`
        : "1. Caparra / 1° Acconto",
      amount: caparra,
      dueDate: isEng ? "Upon Contract Signing" : "Alla firma del contratto",
      company: SANTO_STEFANO_CORP.ragioneSociale,
      iban: SANTO_STEFANO_CORP.iban,
      banca: SANTO_STEFANO_CORP.banca,
      ibanKey: "ss",
      status: caparraPaid ? "paid" : "pending",
      desc: isEng
        ? "Confirmation deposit to hold the date and secure venue exclusivity."
        : "Versamento di conferma per la prenotazione della data ed esclusiva location.",
    },
    ...(secondoAcconto > 0
      ? [
          {
            step: isEng ? "2. Second Deposit" : "2. Secondo Acconto",
            amount: secondoAcconto,
            dueDate: dataSecondoAcconto
              ? `${isEng ? "Due on" : "Scadenza il"} ${formatDate(dataSecondoAcconto)} (-6 mesi)`
              : isEng
              ? "6 Months Before Event"
              : "6 Mesi prima dell'evento",
            company: IOVINO_CORP.ragioneSociale,
            iban: IOVINO_CORP.iban,
            banca: IOVINO_CORP.banca,
            ibanKey: "iovino",
            status: secondoPaid ? "paid" : "upcoming",
            isOverdue: isSecondoOverdue,
            isUpcoming: isSecondoUpcoming,
            daysDiff: daysDiffSecondo,
            desc: isEng
              ? "Intermediate deposit for culinary logistics and event preparation."
              : "Versamento intermedio per approvvigionamenti cucina e pianificazione logistica evento.",
          },
        ]
      : []),
    {
      step: isEng
        ? `${secondoAcconto > 0 ? "3" : "2"}. Final Balance`
        : `${secondoAcconto > 0 ? "3" : "2"}. Saldo Finale`,
      amount: saldo,
      dueDate: isEng ? "10 Days Before Event" : "10 Giorni prima dell'evento",
      company: "La Terra degli Aranci — Direzione Eventi",
      iban: null,
      banca: null,
      ibanKey: null,
      status: saldoPaid ? "paid" : "upcoming",
      desc: isEng
        ? "Final balance aligned with your Account Statement (services frozen at -10 days)."
        : "Saldo calcolato sull'Estratto Conto definitivo congelato a -10 giorni dall'evento.",
    },
  ];

  return (
    <div style={{ background: "#ffffff", borderRadius: "18px", padding: "clamp(1.1rem, 3vw, 2.2rem)", boxShadow: "0 10px 30px rgba(0,0,0,0.03)", border: "1px solid #eee7de" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: "0.75rem", marginBottom: "1.6rem" }}>
        <div>
          <span style={{ fontSize: "0.8rem", textTransform: "uppercase", letterSpacing: "2px", color: "#e58c2c", fontWeight: 700 }}>
            {isEng ? "PAYMENT PLAN & DEPOSITS" : "PIANO ACCONTI & SCADENZE"}
          </span>
          <h2 style={{ fontSize: "1.65rem", color: "#1e1b18", marginTop: "0.3rem", marginBottom: 0 }}>
            💶 {isEng ? "Deposits & Invoices Schedule" : "Scadenzario Acconti & Coordinate Bancarie"}
          </h2>
          <p style={{ color: "#6a6764", fontSize: "0.94rem", marginTop: "0.4rem", marginBottom: 0 }}>
            {isEng
              ? "Clear overview of your payments, upcoming deadlines, official bank details, and downloadable receipts."
              : "Trasparenza completa sulle scadenze dei pagamenti, acconti versati, coordinate bancarie ufficiali e relative ricevute fiscali."}
          </p>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "0.75rem", flexWrap: "wrap" }}>
          {quoteId && (
            <a
              href={`/api/estratto-conto?quoteId=${encodeURIComponent(quoteId)}`}
              target="_blank"
              rel="noopener noreferrer"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "0.45rem",
                padding: "0.6rem 1rem",
                borderRadius: "10px",
                background: "#1e1b18",
                color: "#ffffff",
                textDecoration: "none",
                fontWeight: 700,
                fontSize: "0.84rem",
                whiteSpace: "nowrap",
              }}
            >
              📊 {isEng ? "Statement PDF" : "Estratto Conto PDF"}
            </a>
          )}
          <div style={{ background: "#faf8f5", border: "1px solid #eadfcd", borderRadius: "12px", padding: "0.65rem 0.95rem", fontSize: "0.82rem", color: "#514d48" }}>
            <div>{isEng ? "Recorded Payments:" : "Versato registrato:"} <strong style={{ color: "#166534" }}>€ {totalPaid.toLocaleString("it-IT")}</strong></div>
            <div>{isEng ? "Remaining:" : "Residuo:"} <strong style={{ color: "#e58c2c" }}>€ {Math.max(0, totalAmount - totalPaid).toLocaleString("it-IT")}</strong></div>
          </div>
        </div>
      </div>

      {/* Banner Avviso Scadenza Imminente / Superata */}
      {isSecondoOverdue && (
        <div
          style={{
            marginBottom: "1.8rem",
            padding: "1.2rem 1.4rem",
            borderRadius: "14px",
            background: "#fef2f2",
            border: "1.5px solid #fca5a5",
            color: "#991b1b",
            display: "flex",
            alignItems: "center",
            gap: "1rem",
            boxShadow: "0 4px 14px rgba(220, 38, 38, 0.08)",
          }}
        >
          <span style={{ fontSize: "1.8rem" }}>🚨</span>
          <div>
            <div style={{ fontWeight: 800, fontSize: "1.05rem" }}>
              {isEng ? "Second Deposit Overdue" : "Secondo Acconto: Scadenza Superata"}
            </div>
            <div style={{ fontSize: "0.9rem", marginTop: "0.2rem", color: "#b91c1c" }}>
              {isEng
                ? `The 2nd deposit of € ${secondoAcconto.toLocaleString("it-IT")} was due on ${formatDate(dataSecondoAcconto)}. Please proceed with the bank transfer using the official details below.`
                : `Il 2° Acconto di € ${secondoAcconto.toLocaleString("it-IT")} risultava in scadenza il ${formatDate(dataSecondoAcconto)} (${Math.abs(daysDiffSecondo!)} giorni fa). Vi invitiamo ad effettuare il bonifico sulle coordinate ufficiali indicate di seguito.`}
            </div>
          </div>
        </div>
      )}

      {isSecondoUpcoming && !isSecondoOverdue && (
        <div
          style={{
            marginBottom: "1.8rem",
            padding: "1.2rem 1.4rem",
            borderRadius: "14px",
            background: "#fffbeb",
            border: "1.5px solid #fde68a",
            color: "#92400e",
            display: "flex",
            alignItems: "center",
            gap: "1rem",
            boxShadow: "0 4px 14px rgba(217, 119, 6, 0.08)",
          }}
        >
          <span style={{ fontSize: "1.8rem" }}>⏳</span>
          <div>
            <div style={{ fontWeight: 800, fontSize: "1.05rem" }}>
              {isEng
                ? `Second Deposit Due in ${daysDiffSecondo} Days`
                : `Promemoria: Secondo Acconto in Scadenza tra ${daysDiffSecondo} Giorni`}
            </div>
            <div style={{ fontSize: "0.9rem", marginTop: "0.2rem", color: "#b45309" }}>
              {isEng
                ? `The 2nd deposit of € ${secondoAcconto.toLocaleString("it-IT")} is due on ${formatDate(dataSecondoAcconto)}. You can find the official IBAN below for the bank transfer.`
                : `Il 2° Acconto di € ${secondoAcconto.toLocaleString("it-IT")} scade il ${formatDate(dataSecondoAcconto)} (a -6 mesi dall'evento). Di seguito trovate l'IBAN ufficiale per disporre il bonifico.`}
            </div>
          </div>
        </div>
      )}

      {/* Lista delle rate */}
      <div style={{ display: "flex", flexDirection: "column", gap: "1.2rem" }}>
        {payments.map((p, idx) => (
          <div
            key={idx}
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              padding: "1.4rem",
              borderRadius: "14px",
              background: p.status === "paid" ? "#f0fdf4" : p.isOverdue ? "#fef2f2" : p.isUpcoming ? "#fffbeb" : "#faf8f5",
              border: `1px solid ${p.status === "paid" ? "#bbf7d0" : p.isOverdue ? "#fca5a5" : p.isUpcoming ? "#fde68a" : "#eee8df"}`,
              flexWrap: "wrap",
              gap: "1rem",
            }}
          >
            <div style={{ flex: "1 1 240px" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "0.8rem", marginBottom: "0.3rem", flexWrap: "wrap" }}>
                <span style={{ fontWeight: 700, fontSize: "1.1rem", color: "#1e1b18" }}>{p.step}</span>
                <span
                  style={{
                    fontSize: "0.75rem",
                    fontWeight: 700,
                    padding: "0.25rem 0.7rem",
                    borderRadius: "20px",
                    background: p.status === "paid" ? "#166534" : p.isOverdue ? "#b91c1c" : p.isUpcoming ? "#c2410c" : "#475569",
                    color: "#ffffff",
                    textTransform: "uppercase",
                  }}
                >
                  {p.status === "paid"
                    ? isEng
                      ? "Paid & Verified"
                      : "Ricevuto & Verificato"
                    : p.isOverdue
                    ? isEng
                      ? `Overdue (${Math.abs(p.daysDiff!)}d)`
                      : `Scaduto (${Math.abs(p.daysDiff!)}gg fa)`
                    : p.isUpcoming
                    ? isEng
                      ? `Due in ${p.daysDiff}d`
                      : `In scadenza (${p.daysDiff}gg)`
                    : isEng
                    ? "Upcoming"
                    : "Da Inviare"}
                </span>
              </div>
              <p style={{ fontSize: "0.88rem", color: "#666", margin: "0 0 0.4rem 0" }}>{p.desc}</p>
              <div style={{ fontSize: "0.82rem", color: "#555" }}>
                🏛️ <strong>{isEng ? "Payee:" : "Beneficiario:"}</strong> {p.company}
              </div>
              <small style={{ color: "#888", display: "block", marginTop: "0.2rem" }}>
                📅 {isEng ? "Due:" : "Scadenza:"} <strong>{p.dueDate}</strong>
              </small>
            </div>

            <div style={{ textAlign: "right", minWidth: "min(100%, 150px)" }}>
              <span style={{ fontSize: "1.4rem", fontWeight: 800, color: p.status === "paid" ? "#166534" : "#e58c2c" }}>
                € {p.amount.toLocaleString("it-IT")}
              </span>

              {p.status === "paid" && (
                <button
                  type="button"
                  onClick={() => handleDownloadReceipt(idx + 1, p.amount)}
                  style={{
                    display: "block",
                    marginTop: "0.4rem",
                    background: "none",
                    border: "none",
                    color: "#166534",
                    fontSize: "0.82rem",
                    fontWeight: 700,
                    cursor: "pointer",
                    textDecoration: "underline",
                    marginLeft: "auto",
                  }}
                >
                  📄 {isEng ? "Download Receipt" : "Scarica Ricevuta Fiscale"}
                </button>
              )}

              {p.iban && p.status !== "paid" && (
                <div style={{ marginTop: "0.6rem" }}>
                  <button
                    type="button"
                    onClick={() => handleCopyIban(p.iban!, p.ibanKey!)}
                    style={{
                      background: copiedIban === p.ibanKey ? "#166534" : "#1e1b18",
                      color: "#fff",
                      border: "none",
                      padding: "0.45rem 0.85rem",
                      borderRadius: "8px",
                      fontSize: "0.8rem",
                      fontWeight: 700,
                      cursor: "pointer",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "0.4rem",
                      transition: "background 0.2s ease",
                    }}
                  >
                    {copiedIban === p.ibanKey ? "✅ IBAN Copiato!" : "📋 Copia IBAN"}
                  </button>
                </div>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* Schede Coordinate Bancarie Ufficiali */}
      <div style={{ marginTop: "2.4rem", borderTop: "1px solid #eee8df", paddingTop: "2rem" }}>
        <h3 style={{ fontSize: "1.2rem", color: "#1e1b18", marginBottom: "0.5rem" }}>
          🏦 {isEng ? "Official Bank Details for Transfers" : "Coordinate Bancarie Ufficiali per Bonifici"}
        </h3>
        <p style={{ fontSize: "0.85rem", color: "#6a6764", marginBottom: "1.2rem" }}>
          {isEng
            ? "To ensure correct accounting and compliance, please always include the event name and date in the payment description."
            : "Ai sensi del disciplinare di gestione, ogni acconto va intestato alla società di competenza indicando nella causale il nome degli sposi e la data evento."}
        </p>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 280px), 1fr))", gap: "1.2rem" }}>
          {/* Santo Stefano S.r.l. */}
          <div style={{ padding: "1.2rem", borderRadius: "12px", background: "#f8fafc", border: "1.5px solid #e2e8f0" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: "0.6rem" }}>
              <div>
                <span style={{ fontSize: "0.7rem", textTransform: "uppercase", letterSpacing: "1px", fontWeight: 800, color: "#2563eb" }}>
                  1° ACCONTO & FITTO LOCATION
                </span>
                <div style={{ fontWeight: 800, fontSize: "1.05rem", color: "#1e293b", marginTop: "0.15rem" }}>
                  {SANTO_STEFANO_CORP.ragioneSociale}
                </div>
              </div>
              <button
                type="button"
                onClick={() => handleCopyIban(SANTO_STEFANO_CORP.iban, "box_ss")}
                style={{
                  background: copiedIban === "box_ss" ? "#166534" : "#2563eb",
                  color: "#fff",
                  border: "none",
                  padding: "0.35rem 0.7rem",
                  borderRadius: "6px",
                  fontSize: "0.75rem",
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                {copiedIban === "box_ss" ? "✅ Copiato!" : "📋 Copia IBAN"}
              </button>
            </div>
            <div style={{ fontSize: "0.82rem", color: "#475569", lineHeight: 1.6 }}>
              <div><strong>Banca:</strong> {SANTO_STEFANO_CORP.banca}</div>
              <div style={{ fontFamily: "monospace", fontSize: "0.9rem", fontWeight: 700, color: "#0f172a", marginTop: "0.2rem", wordBreak: "break-all" }}>
                {SANTO_STEFANO_CORP.iban}
              </div>
              <div style={{ marginTop: "0.4rem", fontSize: "0.78rem", color: "#64748b" }}>
                <strong>Causale consigliata:</strong> 1° Acconto Caparra {clientName ? `— ${clientName}` : ""} {eventDate ? `(${formatDate(eventDate)})` : ""}
              </div>
            </div>
          </div>

          {/* 2° Acconto Cucina & Logistica (solo se previsto dal piano dell'evento) */}
          {secondoAcconto > 0 && (
          <div style={{ padding: "1.2rem", borderRadius: "12px", background: "#f8fafc", border: "1.5px solid #e2e8f0" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: "0.6rem" }}>
              <div>
                <span style={{ fontSize: "0.7rem", textTransform: "uppercase", letterSpacing: "1px", fontWeight: 800, color: "#7c3aed" }}>
                  2° ACCONTO LOGISTICA &amp; CUCINA
                </span>
                <div style={{ fontWeight: 800, fontSize: "1.05rem", color: "#1e293b", marginTop: "0.15rem" }}>
                  {IOVINO_CORP.ragioneSociale}
                </div>
              </div>
              <button
                type="button"
                onClick={() => handleCopyIban(IOVINO_CORP.iban, "box_iov")}
                style={{
                  background: copiedIban === "box_iov" ? "#166534" : "#7c3aed",
                  color: "#fff",
                  border: "none",
                  padding: "0.35rem 0.7rem",
                  borderRadius: "6px",
                  fontSize: "0.75rem",
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                {copiedIban === "box_iov" ? "✅ Copiato!" : "📋 Copia IBAN"}
              </button>
            </div>
            <div style={{ fontSize: "0.82rem", color: "#475569", lineHeight: 1.6 }}>
              <div><strong>Banca:</strong> {IOVINO_CORP.banca}</div>
              <div style={{ fontFamily: "monospace", fontSize: "0.9rem", fontWeight: 700, color: "#0f172a", marginTop: "0.2rem", wordBreak: "break-all" }}>
                {IOVINO_CORP.iban}
              </div>
              <div style={{ marginTop: "0.4rem", fontSize: "0.78rem", color: "#64748b" }}>
                <strong>Causale consigliata:</strong> 2° Acconto Ricevimento {clientName ? `— ${clientName}` : ""} {eventDate ? `(${formatDate(eventDate)})` : ""}
              </div>
            </div>
          </div>
          )}
        </div>
      </div>
    </div>
  );
}
