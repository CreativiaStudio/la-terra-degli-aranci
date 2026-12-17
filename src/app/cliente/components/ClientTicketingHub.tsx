"use client";

import React, { useState, useEffect } from "react";
import { submitServiceTicketAction, getServiceTicketsForQuoteAction } from "../actions";
import { getEventFreezeStatus } from "@/lib/eventWindow";
import type { ServiceTicket } from "@/lib/localDb";

interface ClientTicketingHubProps {
  quoteId: string;
  clientName?: string;
  eventDate?: string | null;
  lang?: "it" | "en";
  isHistorical?: boolean;
  initialTickets?: ServiceTicket[];
}

const TICKET_CATEGORIES = [
  { id: "servizi", labelIt: "✨ Richiesta Servizio Extra", labelEn: "✨ Extra Service Request" },
  { id: "organizzazione", labelIt: "📋 Organizzazione & Timeline", labelEn: "📋 Organization & Timeline" },
  { id: "allestimenti", labelIt: "🌸 Allestimenti, Fiori & Musica", labelEn: "🌸 Decor, Flowers & Music" },
  { id: "logistica", labelIt: "🚌 Ospiti, Parcheggio & Logistica", labelEn: "🚌 Guests, Parking & Logistics" },
  { id: "amministrazione", labelIt: "📄 Contratto & Acconti", labelEn: "📄 Contract & Payments" },
];

const STATUS_BADGE: Record<
  ServiceTicket["status"],
  { bg: string; border: string; color: string; labelIt: string; labelEn: string }
> = {
  nuovo: {
    bg: "#fff7ed",
    border: "#fed7aa",
    color: "#c2410c",
    labelIt: "Inviato alla Direzione",
    labelEn: "Sent to Management",
  },
  in_valutazione: {
    bg: "#eff6ff",
    border: "#bfdbfe",
    color: "#1d4ed8",
    labelIt: "In Valutazione",
    labelEn: "Under Review",
  },
  approvato: {
    bg: "#f0fdf4",
    border: "#bbf7d0",
    color: "#166534",
    labelIt: "Approvato",
    labelEn: "Approved",
  },
  rifiutato: {
    bg: "#fef2f2",
    border: "#fecaca",
    color: "#b91c1c",
    labelIt: "Non Confermato",
    labelEn: "Declined",
  },
};

export default function ClientTicketingHub({
  quoteId,
  clientName = "Sposi",
  eventDate = null,
  lang = "it",
  isHistorical = false,
  initialTickets = [],
}: ClientTicketingHubProps) {
  const isEng = lang === "en";
  const freezeStatus = getEventFreezeStatus(eventDate);
  const isFrozen = freezeStatus.isFrozen;
  const freezeDateIt = freezeStatus.freezeDateIso
    ? freezeStatus.freezeDateIso.split("-").reverse().join("/")
    : null;
  const [tickets, setTickets] = useState<ServiceTicket[]>(initialTickets);
  const [category, setCategory] = useState<string>(isFrozen ? "logistica" : TICKET_CATEGORIES[0].id);
  const [subject, setSubject] = useState<string>("");
  const [message, setMessage] = useState<string>("");
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  useEffect(() => {
    if (!quoteId) return;
    let active = true;
    getServiceTicketsForQuoteAction(quoteId)
      .then((rows) => {
        if (active && Array.isArray(rows)) setTickets(rows);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [quoteId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subject.trim() || !message.trim() || submitting) return;

    setSubmitting(true);
    setFeedback(null);

    const catObj = TICKET_CATEGORIES.find((c) => c.id === category);
    const catLabel = isEng ? catObj?.labelEn || category : catObj?.labelIt || category;

    const isServiceRequest = category === "servizi" && !isFrozen;

    try {
      const res = await submitServiceTicketAction({
        quoteId,
        kind: isServiceRequest ? "servizi" : "comunicazione",
        servizi: isServiceRequest
          ? [
              {
                id: `req-${Date.now()}`,
                nome: subject.trim(),
                categoria: catLabel.replace(/^[^\wÀ-ÿ]+\s*/, ""),
                azione: "variazione",
                note: message.trim(),
              },
            ]
          : [],
        noteSposi: `[${catLabel}] ${subject.trim()}\n${message.trim()}`,
      });

      if (res.success) {
        setTickets((prev) => [res.ticket, ...prev]);
        setSubject("");
        setMessage("");
        setFeedback({
          type: "ok",
          text: isEng
            ? "Ticket sent! Roberto Sola and our Wedding Planner have received your request and will reply here."
            : "Ticket inviato con successo! Roberto Sola e la Direzione hanno ricevuto la richiesta e ti risponderanno qui.",
        });
      } else {
        setFeedback({
          type: "err",
          text: res.error || (isEng ? "Unable to submit request." : "Impossibile inviare il ticket."),
        });
      }
    } catch (err: any) {
      setFeedback({
        type: "err",
        text: err?.message || (isEng ? "Connection error." : "Errore di connessione."),
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1.8rem" }}>
      {/* Intestazione Ticketing Puro (senza chat libera) */}
      <div
        style={{
          background: "#ffffff",
          borderRadius: "20px",
          padding: "2rem",
          border: "1px solid #eee7de",
          boxShadow: "0 10px 30px rgba(0,0,0,0.03)",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "1rem", flexWrap: "wrap", marginBottom: "1.4rem" }}>
          <div>
            <span style={{ fontSize: "0.74rem", textTransform: "uppercase", letterSpacing: "2px", color: "#e58c2c", fontWeight: 800, display: "block", marginBottom: "0.3rem" }}>
              {isEng ? "OFFICIAL REQUEST & TICKETING DESK" : "SPORTELLO RICHIESTE & TICKETING UFFICIALE"}
            </span>
            <h2 style={{ margin: 0, fontSize: "1.65rem", fontFamily: "serif", color: "#1e1b18", fontWeight: 600 }}>
              {isHistorical
                ? isEng
                  ? "Club TDA Requests & Bookings"
                  : "Richieste & Prenotazioni Club TDA"
                : isEng
                  ? `Direct Requests for ${clientName}`
                  : `Richieste Ufficiali — ${clientName}`}
            </h2>
            <p style={{ margin: "0.45rem 0 0 0", color: "#6a6764", fontSize: "0.94rem", lineHeight: 1.55, maxWidth: "700px" }}>
              {isEng
                ? "Every request is logged as a tracked ticket directly in La Terra degli Aranci's management board: nothing gets lost, and every formal update is recorded alongside your event."
                : "Ogni vostra richiesta viene registrata come ticket tracciato direttamente nella regia de La Terra degli Aranci: nessun messaggio disperso, risposta chiara della Direzione e storico sempre disponibile."}
            </p>
          </div>
          <span
            style={{
              background: "#f0fdf4",
              border: "1px solid #bbf7d0",
              color: "#166534",
              padding: "0.45rem 0.95rem",
              borderRadius: "999px",
              fontSize: "0.78rem",
              fontWeight: 800,
              whiteSpace: "nowrap",
            }}
          >
            🎫 {tickets.length} {isEng ? "Tracked Tickets" : tickets.length === 1 ? "Ticket Registrato" : "Ticket Registrati"}
          </span>
        </div>

        {/* Form Apertura Nuovo Ticket */}
        {isFrozen && (
          <div
            style={{
              marginBottom: "1rem",
              padding: "0.85rem 1.1rem",
              borderRadius: "12px",
              background: "#fffbeb",
              border: "1px solid #fcd34d",
              color: "#92400e",
              fontSize: "0.88rem",
              lineHeight: 1.5,
            }}
          >
            🔒{" "}
            {isEng
              ? `Service changes are frozen (-10 days before event${freezeDateIt ? `, since ${freezeDateIt}` : ""}) for kitchen & supplier orders. Urgent communications on logistics, schedule, or administration remain open below.`
              : `A meno di 10 giorni dall'evento${freezeDateIt ? ` (dal ${freezeDateIt})` : ""} le modifiche ai servizi sono congelate per chiusura ordini fornitori. Restano pienamente attive le comunicazioni urgenti su logistica, orari e amministrazione.`}
          </div>
        )}
        <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: "1rem", background: "#faf8f5", padding: "1.5rem", borderRadius: "16px", border: "1px solid #eee7de" }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "1rem" }}>
            <div>
              <label style={{ fontSize: "0.82rem", fontWeight: 700, color: "#3c3834", display: "block", marginBottom: "0.35rem" }}>
                {isEng ? "Request Category" : "Categoria Richiesta"}
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                style={{ width: "100%", padding: "0.75rem 0.9rem", borderRadius: "10px", border: "1px solid #ded7cd", background: "#ffffff", fontSize: "0.92rem", fontFamily: "inherit" }}
              >
                {TICKET_CATEGORIES.map((c) => {
                  const disabledOpt = isFrozen && c.id === "servizi";
                  return (
                    <option key={c.id} value={c.id} disabled={disabledOpt}>
                      {isEng ? c.labelEn : c.labelIt}
                      {disabledOpt ? (isEng ? " (Frozen -10d)" : " (Congelato -10gg)") : ""}
                    </option>
                  );
                })}
              </select>
            </div>
            <div>
              <label style={{ fontSize: "0.82rem", fontWeight: 700, color: "#3c3834", display: "block", marginBottom: "0.35rem" }}>
                {isEng ? "Subject" : "Oggetto sintetico"}
              </label>
              <input
                type="text"
                required
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder={isEng ? "e.g. Add midnight pizza corner" : "Es. Richiesta angolo graffette calde o orario sopralluogo"}
                style={{ width: "100%", padding: "0.75rem 0.9rem", borderRadius: "10px", border: "1px solid #ded7cd", background: "#ffffff", fontSize: "0.92rem", fontFamily: "inherit" }}
              />
            </div>
          </div>

          <div>
            <label style={{ fontSize: "0.82rem", fontWeight: 700, color: "#3c3834", display: "block", marginBottom: "0.35rem" }}>
              {isEng ? "Details for Management & Wedding Planner" : "Dettagli della richiesta per Direzione e Wedding Planner"}
            </label>
            <textarea
              rows={3}
              required
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder={
                isEng
                  ? "Describe clearly what you would like to add, modify, or clarify..."
                  : "Descrivete in modo chiaro cosa desiderate valutare, aggiungere o chiarire per il vostro evento..."
              }
              style={{ width: "100%", padding: "0.8rem 0.95rem", borderRadius: "10px", border: "1px solid #ded7cd", background: "#ffffff", fontSize: "0.94rem", fontFamily: "inherit", lineHeight: 1.5 }}
            />
          </div>

          {feedback && (
            <div
              role="status"
              style={{
                padding: "0.85rem 1rem",
                borderRadius: "12px",
                background: feedback.type === "ok" ? "#f0fdf4" : "#fef2f2",
                border: `1px solid ${feedback.type === "ok" ? "#86efac" : "#fca5a5"}`,
                color: feedback.type === "ok" ? "#166534" : "#991b1b",
                fontSize: "0.9rem",
                fontWeight: 600,
              }}
            >
              {feedback.type === "ok" ? "✅ " : "⚠️ "}
              {feedback.text}
            </div>
          )}

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.8rem" }}>
            <span style={{ fontSize: "0.8rem", color: "#78716c" }}>
              {isEng
                ? "Notifies Roberto Sola & Ilaria Pellegrino (Wedding Planner) directly."
                : "Notifica immediata alla Direzione (Roberto Sola) e alla Wedding Planner (Ilaria Pellegrino)."}
            </span>
            <button
              type="submit"
              disabled={submitting || !subject.trim() || !message.trim()}
              style={{
                background: submitting ? "#d6cfc5" : "linear-gradient(135deg, #e58c2c 0%, #c8741e 100%)",
                color: "#ffffff",
                border: "none",
                padding: "0.85rem 1.8rem",
                borderRadius: "12px",
                fontWeight: 700,
                fontSize: "0.94rem",
                cursor: submitting ? "wait" : "pointer",
                boxShadow: "0 6px 16px rgba(229,140,44,0.28)",
              }}
            >
              {submitting
                ? isEng
                  ? "Sending Ticket..."
                  : "Invio Ticket..."
                : isEng
                  ? "🎫 Open Official Ticket"
                  : "🎫 Apri Ticket Ufficiale"}
            </button>
          </div>
        </form>
      </div>

      {/* Storico Ticket */}
      <div
        style={{
          background: "#ffffff",
          borderRadius: "20px",
          padding: "1.8rem 2rem",
          border: "1px solid #eee7de",
          boxShadow: "0 10px 30px rgba(0,0,0,0.03)",
        }}
      >
        <h3 style={{ margin: "0 0 1.2rem 0", fontSize: "1.2rem", color: "#1e1b18", fontFamily: "serif" }}>
          {isEng ? "Your Requests History" : "Storico delle Vostre Richieste"}
        </h3>

        {tickets.length === 0 ? (
          <div style={{ padding: "2rem", textAlign: "center", background: "#faf8f5", borderRadius: "14px", border: "1px dashed #ded7cd", color: "#78716c", fontSize: "0.92rem" }}>
            {isEng
              ? "No tickets opened yet. Use the form above whenever you want to submit a tracked request to our team."
              : "Nessun ticket aperto al momento. Utilizzate il modulo qui sopra ogni volta che volete inviare una richiesta tracciata alla nostra Direzione."}
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
            {tickets.map((t) => {
              const badge = STATUS_BADGE[t.status] || STATUS_BADGE.nuovo;
              const dateStr = t.created_at
                ? new Date(t.created_at).toLocaleDateString(isEng ? "en-GB" : "it-IT", {
                    day: "2-digit",
                    month: "short",
                    year: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                  })
                : "";
              const mainItem = Array.isArray(t.servizi) ? t.servizi[0] : undefined;
              return (
                <div
                  key={t.id}
                  style={{
                    border: "1px solid #eee7de",
                    borderRadius: "14px",
                    padding: "1.2rem 1.4rem",
                    background: "#fdfbf7",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.6rem", marginBottom: "0.6rem" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "0.6rem", flexWrap: "wrap" }}>
                      <strong style={{ color: "#1e1b18", fontSize: "1rem" }}>
                        {mainItem?.nome || (isEng ? "Event Request" : "Richiesta Evento")}
                      </strong>
                      {mainItem?.categoria && (
                        <span style={{ fontSize: "0.75rem", color: "#78716c", background: "#f3ede3", padding: "0.18rem 0.6rem", borderRadius: "999px", fontWeight: 600 }}>
                          {mainItem.categoria}
                        </span>
                      )}
                    </div>
                    <span
                      style={{
                        background: badge.bg,
                        border: `1px solid ${badge.border}`,
                        color: badge.color,
                        padding: "0.25rem 0.75rem",
                        borderRadius: "999px",
                        fontSize: "0.76rem",
                        fontWeight: 800,
                      }}
                    >
                      {isEng ? badge.labelEn : badge.labelIt}
                    </span>
                  </div>

                  {t.note_sposi && (
                    <p style={{ margin: "0 0 0.6rem 0", color: "#3c3834", fontSize: "0.92rem", lineHeight: 1.55, whiteSpace: "pre-line" }}>
                      {t.note_sposi}
                    </p>
                  )}

                  {t.note_direzione && (
                    <div style={{ marginTop: "0.75rem", background: "#ffffff", borderLeft: "3px solid #166534", borderRadius: "8px", padding: "0.75rem 1rem", fontSize: "0.88rem", color: "#14532d" }}>
                      <strong style={{ display: "block", marginBottom: "0.2rem" }}>
                        🏛️ {isEng ? "Management Reply:" : "Risposta della Direzione:"}
                      </strong>
                      {t.note_direzione}
                    </div>
                  )}

                  <div style={{ marginTop: "0.6rem", fontSize: "0.76rem", color: "#9c948a" }}>
                    Ticket #{String(t.id).slice(-8).toUpperCase()} {dateStr ? `· ${dateStr}` : ""}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
