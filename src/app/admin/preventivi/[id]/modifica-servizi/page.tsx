import Link from "next/link";
import { notFound } from "next/navigation";
import { format } from "date-fns";
import { it } from "date-fns/locale";
import { getQuoteForAdmin, getQuoteChangesHistory } from "@/app/preventivi/modifica/actions";
import { hydrateStoreFromCloud } from "@/lib/cloudStoreSync";
import { getEventFreezeStatus } from "@/lib/eventWindow";
import { isQuestionMarkUnpaidEvent } from "@/lib/gcalSmartParser";
import { getAllServiceTicketsLocal } from "@/lib/localDb";
import type { ServiceTicket } from "@/lib/localDb";
import ModificaServiziForm from "./ModificaServiziForm";

export const revalidate = 0;

export default async function ModificaServiziPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ticketId?: string }>;
}) {
  const { id } = await params;
  const { ticketId } = await searchParams;
  await hydrateStoreFromCloud({ scopes: ["r2", "tickets"] }).catch(() => undefined);
  const quote = await getQuoteForAdmin(id);
  if (!quote) return notFound();

  const canonicalId = String(quote.id || id);
  const ticket: ServiceTicket | null = ticketId
    ? getAllServiceTicketsLocal().find((t) => t.id === ticketId) || null
    : null;

  const isFirmato = quote.status === 'firmato' || isQuestionMarkUnpaidEvent(quote);
  const freezeStatus = getEventFreezeStatus(quote.data_evento);
  const withinWindow = !freezeStatus.isFrozen;
  const freezeDateIt = freezeStatus.freezeDateIso
    ? freezeStatus.freezeDateIso.split("-").reverse().join("/")
    : null;
  const history = await getQuoteChangesHistory(canonicalId);
  const statementPdfUrl = `/api/estratto-conto?quoteId=${encodeURIComponent(canonicalId)}`;

  return (
    <div className="container">
      <div style={{ marginBottom: "2rem", display: "flex", justifyContent: "space-between", alignItems: "flex-end", flexWrap: "wrap", gap: "1rem" }}>
        <div>
          <div style={{ display: "flex", gap: "1rem", flexWrap: "wrap" }}>
            <Link href="/admin" style={{ color: "#666", textDecoration: "none", fontWeight: "600" }}>← Dashboard Direzionale</Link>
            <Link href={`/admin/eventi/${canonicalId}`} style={{ color: "#b8761f", textDecoration: "none", fontWeight: "600" }}>← Scheda Evento</Link>
          </div>
          <h1 style={{ margin: "1rem 0 0 0", fontSize: "2.2rem" }}>Modifica Servizi Post-Firma</h1>
          <p style={{ color: "#666", marginTop: "0.5rem" }}>
            {quote.clients?.nome} {quote.clients?.cognome} - TDA-{canonicalId.slice(0, 8).toUpperCase()}
          </p>
        </div>
        <a
          href={statementPdfUrl}
          target="_blank"
          rel="noopener noreferrer"
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "0.5rem",
            padding: "0.75rem 1.2rem",
            borderRadius: "10px",
            background: freezeStatus.isFrozen ? "#92400e" : "#1e1b18",
            color: "#ffffff",
            textDecoration: "none",
            fontWeight: 700,
            fontSize: "0.9rem",
          }}
        >
          📊 Estratto Conto PDF ({freezeStatus.isFrozen ? "Definitivo -10gg" : "Provvisorio"})
        </a>
      </div>

      {!isFirmato ? (
        <div className="premium-card" style={{ padding: "2rem", textAlign: "center", color: "#856404", background: "#fff3cd" }}>
          Questo preventivo non ha ancora un contratto firmato: la modifica servizi è disponibile solo dopo la firma.
        </div>
      ) : !withinWindow ? (
        <div className="premium-card" style={{ padding: "2rem", textAlign: "center", color: "#92400e", background: "#fef3c7", border: "1px solid #fcd34d" }}>
          <strong>🔒 Estratto Conto Definitivo — Blocco -10 Giorni</strong>
          <p style={{ margin: "0.5rem 0 0" }}>
            {freezeStatus.isPast
              ? "L'evento si è già svolto: i servizi sono storicizzati in modo definitivo."
              : `A partire dal ${freezeDateIt || "-10 giorni dall'evento"} i servizi sono congelati definitivamente per la chiusura degli ordini di cucina e fornitori.`}
          </p>
        </div>
      ) : (
        <ModificaServiziForm quote={quote} ticket={ticket} />
      )}

      <div className="premium-card" style={{ padding: "2rem", marginTop: "2rem" }}>
        <h2 style={{ marginTop: 0, color: "#514d48", fontSize: "1.3rem" }}>📜 Storico Modifiche</h2>
        {history.length === 0 ? (
          <p style={{ color: "#888" }}>Nessuna modifica registrata per questo preventivo.</p>
        ) : (
          <table style={{ width: "100%", borderCollapse: "collapse", marginTop: "1rem" }}>
            <thead>
              <tr style={{ borderBottom: "2px solid #eee", textAlign: "left", color: "#888", fontSize: "0.85rem", textTransform: "uppercase" }}>
                <th style={{ padding: "0.8rem" }}>Data</th>
                <th style={{ padding: "0.8rem" }}>Iniziata da</th>
                <th style={{ padding: "0.8rem" }}>Totale Prima → Dopo</th>
                <th style={{ padding: "0.8rem" }}>Stato</th>
                <th style={{ padding: "0.8rem" }}>Allegato</th>
              </tr>
            </thead>
            <tbody>
              {history.map((c: any) => (
                <tr key={c.id} style={{ borderBottom: "1px solid #f0eee9" }}>
                  <td style={{ padding: "0.8rem" }}>{format(new Date(c.created_at), 'dd/MM/yyyy HH:mm', { locale: it })}</td>
                  <td style={{ padding: "0.8rem", textTransform: "capitalize" }}>{c.initiated_by}</td>
                  <td style={{ padding: "0.8rem" }}>
                    € {Number(c.totale_before).toLocaleString('it-IT')} → € {Number(c.totale_after).toLocaleString('it-IT')}
                  </td>
                  <td style={{ padding: "0.8rem" }}>
                    <span style={{
                      padding: "0.3rem 0.6rem", borderRadius: "6px", fontSize: "0.8rem", fontWeight: "bold",
                      background: c.status === 'confermato' ? "#d4edda" : "#fff3cd",
                      color: c.status === 'confermato' ? "#155724" : "#856404"
                    }}>
                      {c.status === 'confermato' ? 'Confermata' : 'In attesa di firma'}
                    </span>
                  </td>
                  <td style={{ padding: "0.8rem" }}>
                    {c.pdf_url ? <a href={c.pdf_url} target="_blank" rel="noopener noreferrer">📄 PDF</a> : '-'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
