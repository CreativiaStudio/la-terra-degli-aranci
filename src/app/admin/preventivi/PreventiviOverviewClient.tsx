"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { format } from "date-fns";
import { it } from "date-fns/locale";

interface PreventiviOverviewClientProps {
  quotes: any[];
  signedPdfs?: any[];
}

export default function PreventiviOverviewClient({
  quotes,
  signedPdfs = [],
}: PreventiviOverviewClientProps) {
  const [filterStatus, setFilterStatus] = useState<string>("tutti");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);

  useEffect(() => {
    const handleGlobalClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (!target.closest("[data-actions-menu]")) {
        setOpenMenuId(null);
      }
    };
    window.addEventListener("click", handleGlobalClick);
    return () => window.removeEventListener("click", handleGlobalClick);
  }, []);

  // Identifica le bozze create da tablet segreteria
  const bozzeVisita = quotes.filter(
    (q) => q.status === "bozza_visita" || q.source === "tablet_segreteria"
  );

  const filteredQuotes = quotes.filter((q) => {
    if (filterStatus === "bozze") {
      return q.status === "bozza_visita" || q.source === "tablet_segreteria";
    }
    if (filterStatus === "convertito") {
      if (q.status !== "convertito" && q.status !== "firmato") return false;
    } else if (filterStatus !== "tutti" && q.status !== filterStatus) {
      return false;
    }

    if (searchQuery.trim() !== "") {
      const qLower = searchQuery.toLowerCase();
      const qDigits = searchQuery.replace(/\D/g, "").replace(/^0039(?=\d{7,})|^39(?=\d{9,})/, "");
      const nomeCompleto = `${q.clients?.nome || ""} ${q.clients?.cognome || ""}`.toLowerCase();
      const email = (q.clients?.email || "").toLowerCase();
      const telefono = (q.clients?.telefono || "").toLowerCase();
      const phoneDigits = telefono.replace(/\D/g, "").replace(/^0039(?=\d{7,})|^39(?=\d{9,})/, "");
      return (
        nomeCompleto.includes(qLower) ||
        email.includes(qLower) ||
        telefono.includes(qLower) ||
        (qDigits.length >= 3 && phoneDigits.includes(qDigits))
      );
    }

    return true;
  });

  const handleCopyLink = (quoteId: string) => {
    const origin = typeof window !== "undefined" ? window.location.origin : "http://localhost:3001";
    const publicUrl = `${origin}/preventivi/${quoteId}`;
    navigator.clipboard.writeText(publicUrl);
    setCopiedId(quoteId);
    setTimeout(() => setCopiedId(null), 2500);
  };

  const filterTabStyle = (status: string) => ({
    padding: "0.6rem 1.2rem",
    borderRadius: "20px",
    border: "none",
    fontWeight: "600" as const,
    fontSize: "0.85rem",
    cursor: "pointer",
    background: filterStatus === status ? "#1e1b18" : "#f1f5f9",
    color: filterStatus === status ? "white" : "#475569",
    transition: "all 0.2s ease",
  });

  return (
    <div style={{ maxWidth: "1250px", margin: "0 auto", fontFamily: "'Outfit', sans-serif" }}>
      {/* Header */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "2rem", flexWrap: "wrap", gap: "1rem" }}>
        <div>
          <span
            style={{
              textTransform: "uppercase",
              letterSpacing: "2px",
              fontSize: "0.85rem",
              color: "#e58c2c",
              fontWeight: "bold",
            }}
          >
            COMMERCIALE & PROPOSTE
          </span>
          <h1
            style={{
              margin: "0.3rem 0 0 0",
              color: "#514d48",
              fontSize: "2.2rem",
              fontFamily: "serif",
            }}
          >
            📋 Registro Preventivi, Contratti & Schede Tour Lead
          </h1>
          <p style={{ margin: 0, color: "#777" }}>
            Visualizza le proposte attive, converti le bozze da tablet segreteria in contratti digitali con firma crittografica.
          </p>
        </div>

        <Link href="/admin/preventivi/nuovo">
          <button
            type="button"
            style={{
              padding: "0.8rem 1.6rem",
              borderRadius: "12px",
              border: "none",
              background: "linear-gradient(135deg, #e58c2c 0%, #c2410c 100%)",
              color: "#fff",
              fontWeight: 700,
              fontSize: "0.95rem",
              cursor: "pointer",
              boxShadow: "0 4px 15px rgba(229,140,44,0.3)",
            }}
          >
            + Nuovo Preventivo
          </button>
        </Link>
      </div>

      {/* SEZIONE 1: BOZZE DA TABLET SEGRETERIA (EVIDENZIATE) */}
      {bozzeVisita.length > 0 && (
        <div
          style={{
            background: "linear-gradient(135deg, #fffbf5 0%, #fff7ed 100%)",
            border: "2px solid #fed7aa",
            borderRadius: "18px",
            padding: "1.8rem 2rem",
            marginBottom: "2.5rem",
            boxShadow: "0 8px 24px rgba(234, 88, 12, 0.08)",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "1.2rem", flexWrap: "wrap", gap: "0.8rem" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "0.8rem" }}>
              <span style={{ fontSize: "1.8rem" }}>📱</span>
              <div>
                <span style={{ fontSize: "0.75rem", textTransform: "uppercase", letterSpacing: "1.5px", color: "#c2410c", fontWeight: 800 }}>
                  IN ATTESA DI REVISIONE ROBERTO SOLA
                </span>
                <h3 style={{ margin: "0.2rem 0 0 0", color: "#1e1b18", fontSize: "1.3rem" }}>
                  Bozze Visita Lead Ricevute da Tablet Segreteria ({bozzeVisita.length})
                </h3>
              </div>
            </div>
            <span style={{ fontSize: "0.85rem", color: "#78350f", background: "#fef3c7", padding: "0.3rem 0.8rem", borderRadius: "12px", fontWeight: 700 }}>
              Zero dati finanziari visibili allo staff • Pronte per la quantificazione economica
            </span>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 280px), 1fr))", gap: "1.2rem" }}>
            {bozzeVisita.map((bozza) => {
              const client = bozza.clients || {};
              const ospiti = bozza.numero_ospiti || 100;
              const spazi = bozza.spazi_selezionati || [];
              const servizi = bozza.servizi_interesse || [];

              return (
                <div
                  key={bozza.id}
                  style={{
                    background: "#ffffff",
                    borderRadius: "14px",
                    border: "1px solid #fed7aa",
                    padding: "1.4rem",
                    display: "flex",
                    flexDirection: "column",
                    justifyContent: "space-between",
                    gap: "1rem",
                  }}
                >
                  <div>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: "0.6rem" }}>
                      <div>
                        <strong style={{ fontSize: "1.15rem", color: "#1e1b18", display: "block" }}>
                          {client.nome || "Coppia"} {client.cognome || "Lead"}
                        </strong>
                        <small style={{ color: "#64748b" }}>
                          📞 {client.telefono || "Nessun telefono"} • ✉️ {client.email || "Nessuna email"}
                        </small>
                      </div>
                      <span
                        style={{
                          background: "#ffedd5",
                          color: "#c2410c",
                          fontSize: "0.75rem",
                          fontWeight: 800,
                          padding: "0.25rem 0.6rem",
                          borderRadius: "10px",
                          textTransform: "uppercase",
                        }}
                      >
                        Bozza Visita
                      </span>
                    </div>

                    <div style={{ fontSize: "0.85rem", color: "#475569", display: "flex", flexDirection: "column", gap: "0.3rem", marginTop: "0.8rem" }}>
                      <div>
                        📅 <strong>Data Richiesta:</strong>{" "}
                        {bozza.data_evento ? format(new Date(bozza.data_evento), "dd MMMM yyyy", { locale: it }) : "Da concordare"} (
                        {bozza.turno === "pranzo" ? "Pranzo" : "Cena"})
                      </div>
                      <div>
                        👥 <strong>Invitati Stimati:</strong> {ospiti} persone
                      </div>
                      {bozza.stile_mood && (
                        <div>
                          🎨 <strong>Stile Desiderato:</strong> {bozza.stile_mood}
                        </div>
                      )}
                      {spazi.length > 0 && (
                        <div>
                          🏛️ <strong>Ambienti Scelti:</strong> {spazi.join(", ")}
                        </div>
                      )}
                      {servizi.length > 0 && (
                        <div>
                          ✨ <strong>Servizi d&apos;Interesse:</strong> {servizi.join(", ")}
                        </div>
                      )}
                      {bozza.note_visita_segreteria && (
                        <div style={{ background: "#f8fafc", padding: "0.5rem", borderRadius: "6px", fontStyle: "italic", marginTop: "4px" }}>
                          📝 Note Staff: &quot;{bozza.note_visita_segreteria}&quot;
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Azioni Direzionali */}
                  <div style={{ display: "flex", gap: "0.6rem", borderTop: "1px solid #f1f5f9", paddingTop: "0.8rem", flexWrap: "wrap" }}>
                    <Link
                      href={`/admin/preventivi/nuovo?from_lead=${bozza.id}&ospiti=${ospiti}&nome=${encodeURIComponent(client.nome || "")}&cognome=${encodeURIComponent(client.cognome || "")}&telefono=${encodeURIComponent(client.telefono || "")}&email=${encodeURIComponent(client.email || "")}&data=${bozza.data_evento || ""}`}
                      style={{ flex: 1 }}
                    >
                      <button
                        type="button"
                        style={{
                          width: "100%",
                          padding: "0.6rem",
                          borderRadius: "8px",
                          border: "1px solid #cbd5e1",
                          background: "#ffffff",
                          color: "#1e1b18",
                          fontSize: "0.82rem",
                          fontWeight: 700,
                          cursor: "pointer",
                        }}
                      >
                        🎯 Calibra Preventivo Definitivo
                      </button>
                    </Link>

                    <Link href={`/admin/contratti/converti?quote_id=${bozza.id}`} style={{ flex: 1 }}>
                      <button
                        type="button"
                        style={{
                          width: "100%",
                          padding: "0.6rem",
                          borderRadius: "8px",
                          border: "none",
                          background: "linear-gradient(135deg, #16a34a 0%, #15803d 100%)",
                          color: "#ffffff",
                          fontSize: "0.82rem",
                          fontWeight: 700,
                          cursor: "pointer",
                        }}
                      >
                        ✍️ Genera Contratto con `sig`
                      </button>
                    </Link>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* SEZIONE 2: TUTTI I PREVENTIVI E CONTRATTI */}
      <div className="premium-card" style={{ padding: "1.4rem", maxWidth: "100%", boxSizing: "border-box" }}>
        {/* Controlli & Filtri */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: "1rem",
            marginBottom: "1.5rem",
            borderBottom: "2px solid #f1f5f9",
            paddingBottom: "1rem",
          }}
        >
          <div className="tda-sym-tabs" style={{ display: "flex", gap: "0.6rem", flexWrap: "wrap" }}>
            <button type="button" onClick={() => setFilterStatus("tutti")} style={filterTabStyle("tutti")}>
              Tutti ({quotes.length})
            </button>
            <button type="button" onClick={() => setFilterStatus("bozze")} style={filterTabStyle("bozze")}>
              📱 Bozze Tour Segreteria ({bozzeVisita.length})
            </button>
            <button type="button" onClick={() => setFilterStatus("inviato")} style={filterTabStyle("inviato")}>
              ✉️ Preventivi Inviati ({quotes.filter((q) => q.status === "inviato").length})
            </button>
            <button type="button" onClick={() => setFilterStatus("accettato")} style={filterTabStyle("accettato")}>
              🤝 Accettati ({quotes.filter((q) => q.status === "accettato").length})
            </button>
            <button type="button" onClick={() => setFilterStatus("convertito")} style={filterTabStyle("convertito")}>
              🔒 Contratti con sig ({quotes.filter((q) => q.status === "convertito" || q.status === "firmato").length})
            </button>
          </div>

          <div>
            <input
              type="text"
              placeholder="🔍 Cerca cliente o email..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              style={{
                padding: "0.5rem 0.9rem",
                borderRadius: "8px",
                border: "1px solid #cbd5e1",
                fontSize: "0.88rem",
                width: "min(100%, 240px)",
              }}
            />
          </div>
        </div>

        {/* Tabella Preventivi */}
        {filteredQuotes.length === 0 ? (
          <div style={{ textAlign: "center", padding: "3rem", color: "#94a3b8" }}>
            Nessun preventivo trovato per i criteri selezionati.
          </div>
        ) : (
          <>
          <div className="tda-desktop-only-sm" style={{ overflowX: "auto", paddingBottom: "3.5rem" }}>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead>
                <tr
                  style={{
                    borderBottom: "2px solid #e2e8f0",
                    textAlign: "left",
                    color: "#64748b",
                    fontSize: "0.82rem",
                    textTransform: "uppercase",
                  }}
                >
                  <th style={{ padding: "0.65rem 0.55rem" }}>Cliente</th>
                  <th style={{ padding: "0.65rem 0.55rem" }}>Evento & Data</th>
                  <th style={{ padding: "0.65rem 0.55rem" }}>Totale Proposta</th>
                  <th style={{ padding: "0.65rem 0.55rem" }}>Stato Workflow</th>
                  <th style={{ padding: "0.65rem 0.55rem", textAlign: "right" }}>Azioni</th>
                </tr>
              </thead>
              <tbody>
                {filteredQuotes.map((quote) => {
                  const nomeRaw = (quote.clients?.nome || "").toLowerCase().replace(/[^a-z0-9]/g, "");
                  const cognomeRaw = (quote.clients?.cognome || "").toLowerCase().replace(/[^a-z0-9]/g, "");

                  const signedPdfMatch = signedPdfs.find((pdf) => {
                    const keyLower = pdf.key.toLowerCase().replace(/[^a-z0-9]/g, "");
                    return (nomeRaw && keyLower.includes(nomeRaw)) || (cognomeRaw && keyLower.includes(cognomeRaw));
                  });

                  const isBozzaVisita = quote.status === "bozza_visita" || quote.source === "tablet_segreteria";
                  const isScaduto = quote.status === "scaduto";
                  const isFirmato = quote.status === "firmato" || Boolean(signedPdfMatch);
                  const isAccettato = quote.status === "accettato" && !isFirmato;
                  const isConvertito = quote.status === "convertito" && !isFirmato;

                  return (
                    <tr key={quote.id} style={{ borderBottom: "1px solid #f1f5f9" }}>
                      <td style={{ padding: "0.8rem 0.55rem" }}>
                        <Link
                          href={`/admin/clienti/${quote.client_id || quote.clients?.id || quote.id}`}
                          style={{ textDecoration: "none", color: "inherit" }}
                          title="Apri Scheda Cliente Club TDA (CRM 360°)"
                        >
                          <strong
                            style={{
                              fontSize: "1rem",
                              color: "#1e1b18",
                              display: "inline-block",
                              cursor: "pointer",
                            }}
                          >
                            {quote.clients?.nome} {quote.clients?.cognome} ↗
                          </strong>
                        </Link>
                        <small style={{ color: "#64748b", display: "block" }}>{quote.clients?.email}</small>
                        {quote.clients?.telefono && (
                          <small style={{ display: "block", color: "#16a34a", fontWeight: 600 }}>
                            📱 {quote.clients.telefono}
                          </small>
                        )}
                      </td>

                      <td style={{ padding: "0.8rem 0.55rem" }}>
                        <span style={{ textTransform: "capitalize", fontWeight: 600, color: "#1e1b18" }}>
                          {quote.tipo_evento === "wedding" ? "💍 Matrimonio" : "🎉 Evento Privato"}
                        </span>
                        <small style={{ display: "block", color: "#64748b", marginTop: "2px" }}>
                          {quote.data_evento
                            ? format(new Date(quote.data_evento), "dd MMMM yyyy", { locale: it })
                            : "Data da concordare"}
                        </small>
                      </td>

                      <td style={{ padding: "0.8rem 0.55rem" }}>
                        <strong style={{ fontSize: "1.05rem", color: "#ea580c", whiteSpace: "nowrap" }}>
                          € {Number(quote.totale_calcolato ?? quote.prezzo ?? 0).toLocaleString("it-IT")}
                        </strong>
                        {Number(quote.sconto_fisso) > 0 && (
                          <small style={{ display: "block", color: "#16a34a" }}>
                            Sconto: €{Number(quote.sconto_fisso).toLocaleString("it-IT")}
                          </small>
                        )}
                      </td>

                      <td style={{ padding: "0.8rem 0.55rem" }}>
                        <span
                          style={{
                            padding: "0.35rem 0.8rem",
                            borderRadius: "20px",
                            fontSize: "0.75rem",
                            fontWeight: 700,
                            whiteSpace: "nowrap",
                            display: "inline-block",
                            background: isBozzaVisita
                              ? "#ffedd5"
                              : isScaduto
                              ? "#fee2e2"
                              : isFirmato
                              ? "#dcfce7"
                              : isAccettato
                              ? "#dcfce7"
                              : isConvertito
                              ? "#e0f2fe"
                              : "#fef3c7",
                            color: isBozzaVisita
                              ? "#c2410c"
                              : isScaduto
                              ? "#991b1b"
                              : isFirmato
                              ? "#166534"
                              : isAccettato
                              ? "#166534"
                              : isConvertito
                              ? "#0369a1"
                              : "#92400e",
                          }}
                        >
                          {isBozzaVisita
                            ? "📱 BOZZA TOUR SEGRETERIA"
                            : isScaduto
                            ? "OPZIONE SCADUTA"
                            : isFirmato
                            ? "CONTRATTO FIRMATO ✓"
                            : isAccettato
                            ? "PREVENTIVO ACCETTATO"
                            : isConvertito
                            ? "CONTRATTO GENERATO (SIG)"
                            : "INVIATO"}
                        </span>
                      </td>

                      <td style={{ padding: "0.8rem 0.55rem", textAlign: "right", whiteSpace: "nowrap" }}>
                        <div style={{ position: "relative", display: "inline-block" }} data-actions-menu>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setOpenMenuId(openMenuId === quote.id ? null : quote.id);
                            }}
                            title="Azioni Riservate Roberto"
                            style={{
                              padding: "0.42rem 0.72rem",
                              borderRadius: "8px",
                              border: "1px solid #dcd7cf",
                              background: openMenuId === quote.id ? "#1e1b18" : "#fff",
                              color: openMenuId === quote.id ? "#fff" : "#1e1b18",
                              fontSize: "0.82rem",
                              fontWeight: 700,
                              cursor: "pointer",
                              display: "inline-flex",
                              alignItems: "center",
                              gap: "0.3rem",
                              whiteSpace: "nowrap",
                              boxShadow: "0 1px 3px rgba(0,0,0,0.06)",
                            }}
                          >
                            <span>⋮ Azioni</span>
                            <span style={{ fontSize: "0.68rem", opacity: 0.7 }}>▾</span>
                          </button>

                          {openMenuId === quote.id && (
                            <div
                              style={{
                                position: "absolute",
                                right: 0,
                                top: "calc(100% + 4px)",
                                width: "235px",
                                background: "#fff",
                                borderRadius: "12px",
                                border: "1px solid #e2e8f0",
                                boxShadow: "0 12px 30px rgba(0,0,0,0.18)",
                                zIndex: 100,
                                padding: "0.45rem",
                                display: "flex",
                                flexDirection: "column",
                                gap: "0.2rem",
                                textAlign: "left",
                              }}
                            >
                              {/* 1. Scheda Cliente CRM */}
                              <Link
                                href={`/admin/clienti/${quote.client_id || quote.clients?.id || quote.id}`}
                                onClick={() => setOpenMenuId(null)}
                                style={{
                                  display: "flex",
                                  alignItems: "center",
                                  gap: "0.55rem",
                                  padding: "0.5rem 0.7rem",
                                  borderRadius: "7px",
                                  fontSize: "0.82rem",
                                  fontWeight: 600,
                                  color: "#1e1b18",
                                  textDecoration: "none",
                                }}
                              >
                                <span>👤</span>
                                <span>Scheda Cliente (CRM 360°)</span>
                              </Link>

                              {/* 2. Scheda Regia Evento */}
                              <Link
                                href={`/admin/eventi/${quote.id}`}
                                onClick={() => setOpenMenuId(null)}
                                style={{
                                  display: "flex",
                                  alignItems: "center",
                                  gap: "0.55rem",
                                  padding: "0.5rem 0.7rem",
                                  borderRadius: "7px",
                                  fontSize: "0.82rem",
                                  fontWeight: 600,
                                  color: "#1e1b18",
                                  textDecoration: "none",
                                }}
                              >
                                <span>🔎</span>
                                <span>Dettaglio Evento</span>
                              </Link>

                              {/* Divider */}
                              <div style={{ height: "1px", background: "#f1f5f9", margin: "0.2rem 0" }} />

                              {/* 3. Copia Link Preventivo */}
                              <button
                                type="button"
                                onClick={() => {
                                  handleCopyLink(quote.id);
                                  setOpenMenuId(null);
                                }}
                                style={{
                                  display: "flex",
                                  alignItems: "center",
                                  gap: "0.55rem",
                                  padding: "0.5rem 0.7rem",
                                  borderRadius: "7px",
                                  fontSize: "0.82rem",
                                  fontWeight: 600,
                                  color: "#1e1b18",
                                  border: "none",
                                  background: "transparent",
                                  cursor: "pointer",
                                  textAlign: "left",
                                  width: "100%",
                                }}
                              >
                                <span>🔗</span>
                                <span>{copiedId === quote.id ? "✓ Link Copiato!" : "Copia Link Preventivo"}</span>
                              </button>

                              {/* 4. Apri Proposta Online */}
                              <Link
                                href={`/preventivi/${quote.id}`}
                                target="_blank"
                                onClick={() => setOpenMenuId(null)}
                                style={{
                                  display: "flex",
                                  alignItems: "center",
                                  gap: "0.55rem",
                                  padding: "0.5rem 0.7rem",
                                  borderRadius: "7px",
                                  fontSize: "0.82rem",
                                  fontWeight: 600,
                                  color: "#1e1b18",
                                  textDecoration: "none",
                                }}
                              >
                                <span>👁️</span>
                                <span>Apri Proposta Online ↗</span>
                              </Link>

                              {/* 5. Invia su WhatsApp se c'è telefono */}
                              {quote.clients?.telefono && (
                                <a
                                  href={`https://wa.me/${String(quote.clients.telefono).replace(/[^0-9]/g, "")}?text=${encodeURIComponent(
                                    `Ciao ${quote.clients?.nome || ""}, sono Roberto de La Terra degli Aranci. Ecco il link per consultare la proposta concordata per il vostro evento: https://ecosistema.laterradegliaranci.it/preventivi/${quote.id}`
                                  )}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  onClick={() => setOpenMenuId(null)}
                                  style={{
                                    display: "flex",
                                    alignItems: "center",
                                    gap: "0.55rem",
                                    padding: "0.5rem 0.7rem",
                                    borderRadius: "7px",
                                    fontSize: "0.82rem",
                                    fontWeight: 700,
                                    color: "#15803d",
                                    textDecoration: "none",
                                  }}
                                >
                                  <span>💬</span>
                                  <span>Invia su WhatsApp</span>
                                </a>
                              )}

                              {/* Divider */}
                              <div style={{ height: "1px", background: "#f1f5f9", margin: "0.2rem 0" }} />

                              {/* 6. Servizi Extra / Variazione */}
                              <Link
                                href={`/admin/preventivi/${quote.id}/extra`}
                                onClick={() => setOpenMenuId(null)}
                                style={{
                                  display: "flex",
                                  alignItems: "center",
                                  gap: "0.55rem",
                                  padding: "0.5rem 0.7rem",
                                  borderRadius: "7px",
                                  fontSize: "0.82rem",
                                  fontWeight: 700,
                                  color: "#c2410c",
                                  textDecoration: "none",
                                }}
                              >
                                <span>➕</span>
                                <span>Preventivo Servizi Extra</span>
                              </Link>

                              {/* 7. Contratto o Modifica */}
                              {isBozzaVisita ? (
                                <>
                                  <Link
                                    href={`/admin/contratti/converti?quote_id=${quote.id}`}
                                    onClick={() => setOpenMenuId(null)}
                                    style={{
                                      display: "flex",
                                      alignItems: "center",
                                      gap: "0.55rem",
                                      padding: "0.5rem 0.7rem",
                                      borderRadius: "7px",
                                      fontSize: "0.82rem",
                                      fontWeight: 700,
                                      color: "#166534",
                                      textDecoration: "none",
                                    }}
                                  >
                                    <span>✍️</span>
                                    <span>Converti in Contratto</span>
                                  </Link>
                                  <Link
                                    href={`/admin/preventivi/nuovo?from_lead=${quote.id}`}
                                    onClick={() => setOpenMenuId(null)}
                                    style={{
                                      display: "flex",
                                      alignItems: "center",
                                      gap: "0.55rem",
                                      padding: "0.5rem 0.7rem",
                                      borderRadius: "7px",
                                      fontSize: "0.82rem",
                                      fontWeight: 600,
                                      color: "#1e1b18",
                                      textDecoration: "none",
                                    }}
                                  >
                                    <span>🎯</span>
                                    <span>Modifica Voci Proposta</span>
                                  </Link>
                                </>
                              ) : (
                                <Link
                                  href={`/admin/contratti/converti?quote_id=${quote.id}`}
                                  onClick={() => setOpenMenuId(null)}
                                  style={{
                                    display: "flex",
                                    alignItems: "center",
                                    gap: "0.55rem",
                                    padding: "0.5rem 0.7rem",
                                    borderRadius: "7px",
                                    fontSize: "0.82rem",
                                    fontWeight: 700,
                                    color: isFirmato ? "#1e1b18" : "#ea580c",
                                    textDecoration: "none",
                                  }}
                                >
                                  <span>{isFirmato ? "📄" : "✍️"}</span>
                                  <span>{isFirmato ? "Vedi Contratto Firmato" : "Emetti / Vedi Contratto"}</span>
                                </Link>
                              )}
                            </div>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="tda-mobile-only-sm">
            <div style={{ display: "grid", gap: "0.75rem" }}>
              {filteredQuotes.map((quote) => {
                const isBozzaVisita = quote.status === "bozza_visita" || quote.source === "tablet_segreteria";
                const isFirmato = quote.status === "firmato";
                return (
                  <div
                    key={`mob-q-${quote.id}`}
                    style={{
                      padding: "0.85rem",
                      borderRadius: "12px",
                      border: "1px solid #e2e8f0",
                      background: "#faf8f5",
                      display: "grid",
                      gap: "0.4rem",
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem" }}>
                      <Link
                        href={`/admin/clienti/${quote.client_id || quote.clients?.id || quote.id}`}
                        style={{ textDecoration: "none", color: "#1e1b18", fontWeight: 800, fontSize: "0.95rem" }}
                      >
                        {quote.clients?.nome} {quote.clients?.cognome} ↗
                      </Link>
                      <strong style={{ fontSize: "0.98rem", color: "#ea580c", whiteSpace: "nowrap" }}>
                        € {Number(quote.totale_calcolato ?? quote.prezzo ?? 0).toLocaleString("it-IT")}
                      </strong>
                    </div>
                    <div style={{ fontSize: "0.78rem", color: "#64748b" }}>
                      {quote.tipo_evento === "wedding" ? "💍 Matrimonio" : "🎉 Evento Privato"} ·{" "}
                      {quote.data_evento ? format(new Date(quote.data_evento), "dd MMM yyyy", { locale: it }) : "Data da concordare"}
                    </div>
                    <div className="tda-sym-grid-2" style={{ display: "flex", gap: "0.45rem", flexWrap: "wrap", marginTop: "0.2rem" }}>
                      <Link
                        href={`/preventivi/${quote.id}`}
                        target="_blank"
                        style={{ padding: "0.42rem 0.7rem", borderRadius: "8px", border: "1px solid #dcd7cf", background: "#fff", color: "#1e1b18", fontSize: "0.78rem", fontWeight: 700, textDecoration: "none" }}
                      >
                        👁️ Proposta
                      </Link>
                      <Link
                        href={isBozzaVisita ? `/admin/preventivi/nuovo?from_lead=${quote.id}` : `/admin/contratti/converti?quote_id=${quote.id}`}
                        style={{ padding: "0.42rem 0.7rem", borderRadius: "8px", background: isFirmato ? "#1e1b18" : "#ea580c", color: "#fff", fontSize: "0.78rem", fontWeight: 700, textDecoration: "none" }}
                      >
                        {isBozzaVisita ? "🎯 Compila" : isFirmato ? "📄 Contratto" : "✍️ Emetti"}
                      </Link>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
          </>
        )}
      </div>
    </div>
  );
}
