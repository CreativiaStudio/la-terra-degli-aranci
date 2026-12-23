import { getServiceSupabase } from "@/lib/supabase";
import { getQuoteLocal } from "@/lib/localDb";
import { hydrateStoreFromCloud } from "@/lib/cloudStoreSync";
import { isDemoEntity } from "@/lib/demoRolePlay";
import { readMetaPayloadFromSupabase } from "@/lib/supabaseDb";
import { generateSignature } from "@/lib/crypto";
import { notFound } from "next/navigation";
import { format } from "date-fns";
import { it } from "date-fns/locale";
import { calculateServiceSplit } from "@/lib/servicesCatalog";
import AcceptQuoteButton from "./AcceptQuoteButton";
import QuotePrintActions from "./QuotePrintActions";

export const revalidate = 0;

function formatSafeDate(raw?: string | null): string {
  if (!raw) return "Da concordare";
  const d = new Date(raw.includes("T") ? raw : `${raw}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return String(raw);
  return format(d, "dd MMMM yyyy", { locale: it });
}

export default async function PreventivoPublicPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ saved?: string }>;
}) {
  const [{ id }, sp] = await Promise.all([
    params,
    searchParams ? searchParams : Promise.resolve({} as { saved?: string }),
  ]);
  const isDemoId = isDemoEntity({ id });
  let quote: any = null;

  if (isDemoId) {
    await hydrateStoreFromCloud({ force: true, scopes: ["r2"] }).catch(() => undefined);
  } else {
    try {
      const supabase = getServiceSupabase();
      const { data, error } = await supabase
        .from("quotes")
        .select("*")
        .eq("id", id)
        .maybeSingle();

      if (!error && data) {
        let clientRow: any = null;
        if (data.client_id) {
          const { data: cData } = await supabase
            .from("clients")
            .select("*")
            .eq("id", data.client_id)
            .maybeSingle();
          clientRow = cData || null;
        }
        quote = { ...data, clients: clientRow };
      }
    } catch {
      console.warn("Supabase fetch failed, reading local DB fallback...");
    }
  }

  let [localCopy, sbMeta] = await Promise.all([
    Promise.resolve(id ? getQuoteLocal(id) : null),
    !isDemoId && id
      ? readMetaPayloadFromSupabase<{ meta_preventivo?: any; sconto_fisso?: number; sotto_tipo_evento?: string }>(`quote_meta:${id}`).catch(() => null)
      : Promise.resolve(null),
  ]);
  if (!quote && !localCopy) {
    await hydrateStoreFromCloud({ force: true, scopes: ["r2"] }).catch(() => undefined);
    localCopy = id ? getQuoteLocal(id) : null;
  }
  if (!quote && localCopy) {
    quote = localCopy;
  }
  if (quote) {
    const mergedMeta = sbMeta?.meta_preventivo || localCopy?.meta_preventivo || quote.meta_preventivo;
    if (mergedMeta) {
      quote = { ...quote, meta_preventivo: mergedMeta };
    }
    if (sbMeta?.sotto_tipo_evento && !quote.sotto_tipo_evento) {
      quote = { ...quote, sotto_tipo_evento: sbMeta.sotto_tipo_evento };
    }
  }

  if (!quote) {
    return notFound();
  }

  const items: any[] = Array.isArray(quote.items) ? quote.items : [];
  const totaleServizi = items.reduce(
    (acc: number, item: any) =>
      acc +
      (Number(
        item.totale !== undefined
          ? item.totale
          : item.prezzo_unitario !== undefined
            ? item.prezzo_unitario
            : item.prezzo
      ) || 0),
    0
  );
  const totaleNetto = Number(quote.totale_calcolato ?? quote.prezzo ?? totaleServizi) || 0;
  const sconto = Math.max(0, totaleServizi - totaleNetto);
  const split = calculateServiceSplit(totaleNetto, "40_60");

  const clientName = [quote.clients?.nome, quote.clients?.cognome].filter(Boolean).join(" ").trim();
  const partnerName = String(quote.clients?.sposera_nome || quote.clients?.partner || "").trim();
  const intestatario = partnerName ? `${clientName} & ${partnerName}` : clientName || "Gentili Ospiti";

  const contractParams = new URLSearchParams();
  contractParams.set("open", "1");
  const resolvedClientId = quote.client_id || quote.clients?.id;
  if (resolvedClientId) contractParams.set("clientId", String(resolvedClientId));
  if (clientName) contractParams.set("nome", clientName);
  if (partnerName) contractParams.set("partner_nome", partnerName);
  if (quote.clients?.telefono) contractParams.set("telefono", String(quote.clients.telefono));
  if (quote.clients?.email) contractParams.set("email", String(quote.clients.email));
  if (quote.data_evento) contractParams.set("data", String(quote.data_evento).slice(0, 10));
  if (quote.turno) contractParams.set("turno", quote.turno === "cena" ? "cena" : "pranzo");
  contractParams.set("tipo_evento", quote.tipo_evento === "eventi" ? "eventi" : "wedding");
  if (totaleNetto > 0) contractParams.set("prezzo", String(totaleNetto));
  if (quote.tipo_esclusiva) contractParams.set("tipo_esclusiva", String(quote.tipo_esclusiva));
  if (quote.formula_opzione) contractParams.set("formula", String(quote.formula_opzione));
  if (quote.clients?.tipo_cliente === "azienda" || quote.tipo_cliente === "azienda") {
    contractParams.set("tipo_cliente", "azienda");
  }
  if (quote.clients?.ragione_sociale || quote.ragione_sociale) {
    contractParams.set("ragione_sociale", String(quote.clients?.ragione_sociale || quote.ragione_sociale));
  }
  if (quote.clients?.partita_iva || quote.partita_iva) {
    contractParams.set("partita_iva", String(quote.clients?.partita_iva || quote.partita_iva));
  }
  if (quote.sotto_tipo_evento) {
    contractParams.set("sotto_tipo_evento", String(quote.sotto_tipo_evento));
  }
  if (Number(quote.importo_caparra) > 0) {
    contractParams.set("caparra", String(quote.importo_caparra));
  }
  const contractUrl = `/admin/contratti?${contractParams.toString()}`;

  const predispostoDa =
    quote.meta_preventivo?.predisposto_da || "Ing. Roberto Sola — Direzione";
  const validitaGiorni = Number(quote.meta_preventivo?.validita_giorni) || 30;
  const opzioneGiorni = Number(quote.meta_preventivo?.opzione_giorni) || 7;
  const spaziList: string[] = Array.isArray(quote.spazi_riservati) ? quote.spazi_riservati : [];

  return (
    <div style={{ minHeight: "100vh", backgroundColor: "#faf8f5", padding: "2rem 1rem 3rem 1rem", fontFamily: "var(--font-primary)", color: "#2b2b2b" }}>
      <style>{`
        @media print {
          body { background: #ffffff !important; }
          .no-print { display: none !important; }
          .quote-sheet {
            box-shadow: none !important;
            border: none !important;
            padding: 0 !important;
            max-width: 100% !important;
          }
        }
      `}</style>

      <QuotePrintActions
        quoteId={String(quote.id)}
        shareSig={generateSignature("preventivo", String(quote.id))}
        clientName={intestatario}
        telefono={quote.clients?.telefono}
        contractUrl={contractUrl}
        savedJustNow={sp?.saved === "1"}
      />

      <div style={{ maxWidth: "880px", margin: "0 auto" }}>
        {/* Header Istituzionale */}
        <div style={{ textAlign: "center", marginBottom: "2rem" }}>
          <span style={{ textTransform: "uppercase", letterSpacing: "3px", fontSize: "0.82rem", color: "#e58c2c", fontWeight: 700 }}>
            La Terra degli Aranci • Napoli
          </span>
          <h1 style={{ color: "#1e1b18", fontSize: "2.35rem", margin: "0.45rem 0 0.5rem 0", fontWeight: 400, fontFamily: "serif" }}>
            Proposta per il Vostro {quote.tipo_evento === "wedding" ? "Ricevimento di Matrimonio" : (quote.sotto_tipo_evento || "Evento Privato")}
          </h1>
          <p style={{ color: "#777", fontSize: "1rem", maxWidth: "600px", margin: "0 auto" }}>
            Un Giardino di Emozioni nel Cuore di Napoli, curato in ogni minimo dettaglio.
          </p>
        </div>

        <div
          className="premium-card quote-sheet"
          style={{ padding: "2.8rem", borderRadius: "16px", boxShadow: "0 10px 40px rgba(0,0,0,0.04)", border: "1px solid #f0eee9", background: "#fff" }}
        >
          {/* Info Cliente & Evento */}
          <div style={{ borderBottom: "2px solid #f3efe8", paddingBottom: "1.6rem", marginBottom: "2rem", display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: "1.5rem" }}>
            <div>
              <small style={{ textTransform: "uppercase", letterSpacing: "1px", color: "#999", fontSize: "0.75rem", fontWeight: 700 }}>PROPOSTA RISERVATA A</small>
              <h3 style={{ fontSize: "1.35rem", margin: "0.25rem 0 0.2rem 0", color: "#1e1b18", fontFamily: "serif" }}>
                {intestatario}
              </h3>
              {quote.clients?.ragione_sociale && (
                <p style={{ margin: "0 0 0.15rem 0", color: "#555", fontWeight: 600, fontSize: "0.9rem" }}>{quote.clients.ragione_sociale}</p>
              )}
              {quote.clients?.email && <p style={{ margin: 0, color: "#666", fontSize: "0.92rem" }}>{quote.clients.email}</p>}
              {quote.clients?.telefono && <p style={{ margin: 0, color: "#666", fontSize: "0.92rem" }}>Tel: {quote.clients.telefono}</p>}
            </div>

            <div style={{ textAlign: "right" }}>
              <small style={{ textTransform: "uppercase", letterSpacing: "1px", color: "#999", fontSize: "0.75rem", fontWeight: 700 }}>DATA & SPAZI PREVISTI</small>
              <h3 style={{ fontSize: "1.3rem", margin: "0.25rem 0 0.2rem 0", color: "#e58c2c" }}>
                {formatSafeDate(quote.data_evento)}
              </h3>
              <p style={{ margin: "0 0 0.15rem 0", color: "#555", fontSize: "0.9rem", fontWeight: 600 }}>
                {spaziList.length > 0 ? spaziList.join(" · ") : "La Terra degli Aranci"}
                {quote.turno ? ` · ${quote.turno === "cena" ? "Cena" : "Pranzo"}` : ""}
                {Number(quote.numero_ospiti) > 0 ? ` · ${quote.numero_ospiti} ospiti` : ""}
              </p>
              <p style={{ margin: 0, color: "#888", fontSize: "0.82rem" }}>
                Rif. Proposta: <strong>{quote.codice_evento || `TDA-${String(quote.id).slice(0, 8).toUpperCase()}`}</strong>
              </p>
            </div>
          </div>

          {/* Voci & Servizi */}
          <div style={{ marginBottom: "2.2rem" }}>
            <h3 style={{ fontSize: "1.25rem", marginBottom: "1rem", color: "#1e1b18", borderBottom: "2px solid #e58c2c", paddingBottom: "0.4rem", display: "inline-block" }}>
              Dettaglio Proposta & Servizi Inclusi
            </h3>
            <table style={{ width: "100%", borderCollapse: "collapse", margin: "0.6rem 0" }}>
              <thead>
                <tr style={{ borderBottom: "1px solid #ddd", textAlign: "left", color: "#888", fontSize: "0.82rem", textTransform: "uppercase", letterSpacing: "1px" }}>
                  <th style={{ padding: "0.7rem 0" }}>Descrizione Voce</th>
                  <th style={{ padding: "0.7rem 0", textAlign: "right" }}>Importo (Netto IVA)</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item: any, idx: number) => {
                  const val = item.totale !== undefined ? item.totale : item.prezzo_unitario !== undefined ? item.prezzo_unitario : item.prezzo;
                  const subPersona =
                    item.pricing_mode === "persona" && item.tariffa_persona && item.persone_calcolo
                      ? `€ ${Number(item.tariffa_persona).toLocaleString("it-IT")} / persona × ${item.persone_calcolo} ospiti`
                      : null;
                  return (
                    <tr key={idx} style={{ borderBottom: "1px solid #f5f2ec" }}>
                      <td style={{ padding: "1rem 0", fontSize: "1rem", fontWeight: 500, color: "#2b2b2b" }}>
                        <div>{item.descrizione}</div>
                        {subPersona && (
                          <div style={{ fontSize: "0.78rem", color: "#78716c", marginTop: "0.18rem", fontWeight: 400 }}>
                            {subPersona}
                          </div>
                        )}
                      </td>
                      <td style={{ padding: "1rem 0", textAlign: "right", fontWeight: 700, color: "#1e1b18", fontSize: "1.02rem", whiteSpace: "nowrap" }}>
                        € {Number(val || 0).toLocaleString("it-IT", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Riepilogo Costi + Trasparenza IVA 40/60 */}
          <div style={{ background: "#faf8f5", padding: "1.8rem 2rem", borderRadius: "12px", border: "1px solid #ece7df" }}>
            <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "0.7rem", color: "#666", fontSize: "1rem" }}>
              <span>Subtotale Voci (Netto IVA)</span>
              <span>€ {totaleServizi.toLocaleString("it-IT", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}</span>
            </div>

            {sconto > 0 && (
              <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "0.7rem", color: "#b45f0c", fontSize: "1rem", fontWeight: 700 }}>
                <span>Vantaggio Riservato (Sconto)</span>
                <span>- € {sconto.toLocaleString("it-IT", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}</span>
              </div>
            )}

            <div style={{ display: "flex", justifyContent: "space-between", marginTop: "1rem", paddingTop: "1rem", borderTop: "2px solid #e58c2c", fontSize: "1.55rem", fontWeight: 800, color: "#1e1b18" }}>
              <span>TOTALE PROPOSTA (Netto IVA):</span>
              <span style={{ color: "#e58c2c" }}>
                € {totaleNetto.toLocaleString("it-IT", { minimumFractionDigits: 0, maximumFractionDigits: 2 })} + IVA
              </span>
            </div>

            <div style={{ marginTop: "1rem", paddingTop: "0.9rem", borderTop: "1px dashed #ddd", fontSize: "0.84rem", color: "#555", lineHeight: 1.55 }}>
              <strong>Nota Fiscale & IVA:</strong> Prezzi espressi al netto dell&apos;IVA di legge — <strong>60%</strong> quota somministrazione a cura di <strong>Iovino Banqueting S.r.l.</strong> (IVA 10%: € {split.iovinoIva.toLocaleString("it-IT")}) e <strong>40%</strong> quota concessione spazi a cura di <strong>Santo Stefano S.r.l.</strong> (IVA 22%: € {split.santoStefanoIva.toLocaleString("it-IT")}). Totale lordo indicativo IVA inclusa: <strong>€ {split.totalGross.toLocaleString("it-IT")}</strong>.
            </div>
          </div>

          {/* Condizioni, Validità & Firma Direzione */}
          <div style={{ marginTop: "1.8rem", display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: "1.2rem", fontSize: "0.85rem", color: "#555", lineHeight: 1.55 }}>
            <div style={{ background: "#fcfbf9", padding: "1rem 1.2rem", borderRadius: "10px", border: "1px solid #f0ece4" }}>
              <div style={{ fontWeight: 700, color: "#1e1b18", marginBottom: "0.35rem" }}>Condizioni della Proposta</div>
              <div>• Validità commerciale: <strong>{validitaGiorni} giorni</strong> dalla data di emissione.</div>
              <div>• Opzione di blocco data: <strong>{opzioneGiorni} giorni</strong> (con diritto di recesso entro 7 giorni dalla sottoscrizione).</div>
              <div>• La conferma definitiva avviene con la sottoscrizione del contratto e il versamento della caparra confirmatoria.</div>
              {quote.note_pulite && (
                <div style={{ marginTop: "0.5rem", fontStyle: "italic", color: "#333" }}>
                  Note: {quote.note_pulite}
                </div>
              )}
            </div>

            <div style={{ background: "#fcfbf9", padding: "1rem 1.2rem", borderRadius: "10px", border: "1px solid #f0ece4", display: "flex", flexDirection: "column", justifyContent: "space-between" }}>
              <div>
                <div style={{ fontWeight: 700, color: "#1e1b18", marginBottom: "0.35rem" }}>Direzione La Terra degli Aranci</div>
                <div>Predisposto da: <strong>{predispostoDa}</strong></div>
                <div>Napoli, {format(new Date(quote.created_at || Date.now()), "dd/MM/yyyy")}</div>
              </div>
              <div style={{ marginTop: "1.4rem", paddingTop: "0.5rem", borderTop: "1px solid #ccc", fontSize: "0.78rem", color: "#777" }}>
                Firma Direzione · Santo Stefano S.r.l. & Iovino Banqueting S.r.l.
              </div>
            </div>
          </div>

          {/* Azione Cliente (Nascosta in stampa PDF) */}
          <div className="no-print" style={{ marginTop: "2.5rem", textAlign: "center" }}>
            {quote.status === "inviato" || quote.status === "bozza" ? (
              <div>
                <p style={{ color: "#666", marginBottom: "1.2rem", fontSize: "1rem", lineHeight: 1.6 }}>
                  Se i dettagli della proposta rispecchiano i vostri desideri, potete confermarla qui sotto per avviare la preparazione del contratto digitale.
                </p>
                <AcceptQuoteButton quoteId={quote.id} />
              </div>
            ) : quote.status === "accettato" || quote.status === "convertito" ? (
              <div style={{ padding: "2rem", background: "#f3f8f2", color: "#2d5a27", borderRadius: "12px", border: "1px solid #d4edda" }}>
                <h3 style={{ margin: "0 0 0.5rem 0", fontSize: "1.45rem" }}>Proposta Accettata con Successo! 🎉</h3>
                <p style={{ margin: 0, fontSize: "1rem", lineHeight: 1.6 }}>
                  Grazie per la vostra conferma! La direzione de La Terra degli Aranci ha ricevuto l&apos;accettazione e vi invierà a breve il contratto digitale.
                </p>
              </div>
            ) : (
              <p style={{ color: "#666" }}>Stato proposta: <strong>{quote.status}</strong></p>
            )}
          </div>
        </div>

        <div style={{ textAlign: "center", marginTop: "2rem", color: "#888", fontSize: "0.85rem" }}>
          La Terra degli Aranci • Piazzetta S. Stefano, 7, 80127 Napoli NA • Tel: 081 714 8159
        </div>
      </div>
    </div>
  );
}
