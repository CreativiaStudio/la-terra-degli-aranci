"use client";

import React, { useState } from "react";
import Link from "next/link";

interface QuotePrintActionsProps {
  quoteId: string;
  shareSig?: string;
  clientName: string;
  telefono?: string;
  contractUrl: string;
  savedJustNow?: boolean;
}

export default function QuotePrintActions({
  quoteId,
  shareSig,
  clientName,
  telefono,
  contractUrl,
  savedJustNow = false,
}: QuotePrintActionsProps) {
  const [copied, setCopied] = useState(false);

  const handlePrintPdf = () => {
    if (typeof window !== "undefined") {
      window.print();
    }
  };

  const sigQuery = shareSig ? `?sig=${encodeURIComponent(shareSig)}` : "";

  const handleCopyLink = async () => {
    if (typeof window === "undefined") return;
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/preventivi/${quoteId}${sigQuery}`);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      // ignore
    }
  };

  const cleanPhone = String(telefono || "").replace(/\D/g, "");
  const waPhone = cleanPhone.startsWith("39") ? cleanPhone : cleanPhone ? `39${cleanPhone}` : "";
  const shareUrl = `https://ecosistema.laterradegliaranci.it/preventivi/${quoteId}${sigQuery}`;
  const waText = encodeURIComponent(
    `Gentile ${clientName || "Cliente"}, ecco il link alla vostra proposta personalizzata presso La Terra degli Aranci:\n${shareUrl}\nRestiamo a completa disposizione per ogni dettaglio.`
  );
  const waHref = waPhone ? `https://wa.me/${waPhone}?text=${waText}` : `https://wa.me/?text=${waText}`;

  return (
    <div
      className="no-print"
      style={{
        maxWidth: "880px",
        margin: "0 auto 1.5rem auto",
        padding: "1rem 1.25rem",
        background: "#1e1b18",
        color: "#fff",
        borderRadius: "14px",
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        flexWrap: "wrap",
        gap: "0.75rem",
        boxShadow: "0 10px 30px rgba(0,0,0,0.12)",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: "0.7rem", flexWrap: "wrap" }}>
        {savedJustNow && (
          <span style={{ background: "#166534", color: "#dcfce7", padding: "0.25rem 0.7rem", borderRadius: "999px", fontSize: "0.78rem", fontWeight: 700 }}>
            ✅ Salvato su Supabase
          </span>
        )}
        <span style={{ fontSize: "0.88rem", color: "#f6c177", fontWeight: 600 }}>
          Strumenti Preventivo TDA-{quoteId.slice(0, 8).toUpperCase()}
        </span>
      </div>

      <div style={{ display: "flex", gap: "0.55rem", flexWrap: "wrap" }}>
        <button
          type="button"
          onClick={handlePrintPdf}
          style={{
            padding: "0.55rem 1rem",
            background: "#e58c2c",
            color: "#fff",
            border: "none",
            borderRadius: "8px",
            fontWeight: 700,
            fontSize: "0.86rem",
            cursor: "pointer",
            fontFamily: "inherit",
          }}
        >
          🖨️ Stampa / Salva PDF
        </button>

        <button
          type="button"
          onClick={handleCopyLink}
          style={{
            padding: "0.55rem 0.9rem",
            background: "#332e2a",
            color: "#fff",
            border: "1px solid #57504a",
            borderRadius: "8px",
            fontWeight: 600,
            fontSize: "0.84rem",
            cursor: "pointer",
            fontFamily: "inherit",
          }}
        >
          {copied ? "✅ Link copiato" : "🔗 Copia Link"}
        </button>

        <a
          href={waHref}
          target="_blank"
          rel="noopener noreferrer"
          style={{
            padding: "0.55rem 0.9rem",
            background: "#15803d",
            color: "#fff",
            borderRadius: "8px",
            fontWeight: 700,
            fontSize: "0.84rem",
            textDecoration: "none",
          }}
        >
          💬 WhatsApp
        </a>

        <Link
          href={contractUrl}
          style={{
            padding: "0.55rem 0.95rem",
            background: "#f6c177",
            color: "#1e1b18",
            borderRadius: "8px",
            fontWeight: 800,
            fontSize: "0.84rem",
            textDecoration: "none",
          }}
        >
          📄 Converti in Contratto →
        </Link>
      </div>
    </div>
  );
}
