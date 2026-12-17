"use client";

import { useState } from "react";
import ServiceItemsEditor, { ServiceItem } from "@/components/ServiceItemsEditor";
import { createQuoteChange } from "@/app/preventivi/modifica/actions";
import CopyLinkButton from "@/app/admin/contratti/converti/CopyLinkButton";
import type { ServiceTicket } from "@/lib/localDb";
import { updateServiceTicketStatusAction } from "@/app/admin/eventi/[id]/actions";

export default function ModificaServiziForm({
  quote,
  ticket = null,
}: {
  quote: any;
  ticket?: ServiceTicket | null;
}) {
  const totaleAttuale = Number(quote.totale_calcolato ?? quote.prezzo ?? 0) || 0;
  const canoneSeparatoEuro =
    quote.canone_cents != null
      ? Number(quote.canone_cents) / 100
      : quote.canone != null
        ? Number(quote.canone)
        : 0;
  const [items, setItems] = useState<ServiceItem[]>(() => {
    const rawItems: ServiceItem[] = Array.isArray(quote.items) ? [...quote.items] : [];
    const base: ServiceItem[] =
      rawItems.length > 0
        ? rawItems
        : totaleAttuale > 0 && canoneSeparatoEuro === 0
          ? [
              {
                id: "base-location",
                descrizione: "Concessione Location — La Terra degli Aranci",
                quantita: 1,
                prezzo_unitario: totaleAttuale,
                totale: totaleAttuale,
                splitKey: "ss100",
              },
            ]
          : [];
    const ticketServices = ticket?.servizi || [];
    ticketServices.forEach((s, idx) => {
      const descrizione = (s.nome || "").trim();
      const alreadyPresent = base.some(
        (item) =>
          (item.descrizione || "").trim().toLowerCase() === descrizione.toLowerCase()
      );
      if (!alreadyPresent && descrizione) {
        const unit = Number(s.prezzo_unitario) || 0;
        const qty = Number(s.quantita) || 1;
        base.push({
          id: `ticket-${ticket?.id || "unknown"}-${s.id || idx}`,
          descrizione: s.nome,
          prezzo_unitario: unit,
          quantita: qty,
          totale: unit * qty,
        });
      }
    });
    return base;
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [link, setLink] = useState("");

  const scontoEuro =
    quote.sconto_cents != null
      ? Number(quote.sconto_cents) / 100
      : Number(quote.sconto_fisso) || 0;
  const totaleServizi = items.reduce((acc, item) => {
    const direct = Number(item.totale);
    if (Number.isFinite(direct) && direct !== 0) return acc + direct;
    return acc + (Number(item.prezzo_unitario) || 0) * (Number(item.quantita) || 1);
  }, 0);
  const nuovoTotale = Math.max(0, Math.round((canoneSeparatoEuro + totaleServizi - scontoEuro) * 100) / 100);
  const delta = nuovoTotale - totaleAttuale;

  const handleSubmit = async () => {
    setLoading(true);
    setError("");
    const res = await createQuoteChange(quote.id, items, 'admin');
    if (res.success) {
      if (ticket) {
        await updateServiceTicketStatusAction({
          ticketId: ticket.id,
          status: 'approvato',
          allegatoBId: res.changeId,
          noteDirezione: 'Richiesta approvata con generazione Allegato B',
          quoteId: quote.id,
        });
      }
      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      setLink(`${origin}/preventivi/modifica/${res.changeId}?sig=${res.sig}`);
    } else {
      setError(res.error);
    }
    setLoading(false);
  };

  if (link) {
    return (
      <div className="premium-card" style={{ padding: "2rem" }}>
        <h2 style={{ marginTop: 0, color: "#e58c2c" }}>🔗 Link di Conferma Generato</h2>
        <p style={{ color: "#666" }}>
          Invia questo link al cliente: dovrà firmare digitalmente per rendere effettiva
          la modifica ed aggiornare il totale del contratto.
        </p>
        {ticket && (
          <div style={{ margin: "1rem 0", padding: "0.8rem 1rem", background: "#f0fdf4", border: "1px solid #bbf7d0", color: "#166534", borderRadius: "8px", fontWeight: 600, fontSize: "0.95rem" }}>
            ✅ Ticket Richiesta Sposi approvato ed associato all&apos;Allegato B.
          </div>
        )}
        <CopyLinkButton link={link} />
      </div>
    );
  }

  return (
    <div className="premium-card" style={{ padding: "2rem" }}>
      {ticket && (
        <div
          style={{
            marginBottom: "1.5rem",
            padding: "1rem 1.2rem",
            borderRadius: "10px",
            background: "#eef6ff",
            border: "1px solid #b6d8f5",
            color: "#1a4e7a",
          }}
        >
          🎫 Modifica originata dalla Richiesta Sposi di {ticket.client_name}: {ticket.servizi.length} voci richieste. Note sposi: &quot;{ticket.note_sposi}&quot;
        </div>
      )}
      <h2 style={{ marginTop: 0, color: "#e58c2c" }}>Componi la Modifica</h2>
      <ServiceItemsEditor items={items} numeroOspiti={quote.numero_ospiti || 100} onChange={setItems} />

      <div style={{ marginTop: "2rem", background: "#faf8f5", padding: "1.5rem", borderRadius: "12px", border: "1px solid #eee" }}>
        <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "0.6rem", color: "#666" }}>
          <span>Totale Attuale</span>
          <span>€ {totaleAttuale.toLocaleString('it-IT')}</span>
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", fontSize: "1.4rem", fontWeight: "bold", color: "#e58c2c" }}>
          <span>Nuovo Totale</span>
          <span>€ {nuovoTotale.toLocaleString('it-IT')}</span>
        </div>
      </div>

      {error && <div style={{ color: "#d93838", marginTop: "1rem", fontWeight: 600 }}>{error}</div>}

      <button
        type="button"
        onClick={handleSubmit}
        disabled={loading || delta === 0}
        style={{
          marginTop: "1.5rem",
          padding: "1rem 2rem",
          background: delta === 0 ? "#ccc" : "#e58c2c",
          color: "#ffffff",
          border: "none",
          borderRadius: "10px",
          fontSize: "1rem",
          fontWeight: "bold",
          cursor: loading || delta === 0 ? "not-allowed" : "pointer"
        }}
      >
        {loading ? "Generazione link..." : "🔗 Genera Link di Conferma per il Cliente"}
      </button>
    </div>
  );
}
