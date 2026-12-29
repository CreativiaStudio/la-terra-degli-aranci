import PreventivoForm, { type PreventivoInitialValues, type CrmClientOption } from "./PreventivoForm";
import Link from "next/link";
import { getClientsFast, getQuotesFast } from "@/lib/dataHelper";
import { getQuoteLocal } from "@/lib/localDb";

export const dynamic = "force-dynamic";

export default async function NuovoPreventivoPage({
  searchParams,
}: {
  searchParams?: Promise<{
    clientId?: string;
    from_lead?: string;
    nome?: string;
    cognome?: string;
    partner?: string;
    email?: string;
    telefono?: string;
    tipo?: string;
    tipo_cliente?: string;
    ragione_sociale?: string;
    sotto_tipo_evento?: string;
    turno?: string;
    spazio?: string;
    data?: string;
    ospiti?: string;
    bambini?: string;
  }>;
}) {
  const params = (searchParams ? await searchParams : {}) as Record<string, string | undefined>;
  const [sbClients, sbQuotes] = await Promise.all([
    getClientsFast().catch(() => []),
    params?.from_lead ? getQuotesFast().catch(() => []) : Promise.resolve([]),
  ]);

  const fromLead = String(params?.from_lead || "").trim();
  const matchedQuote: any = fromLead
    ? sbQuotes.find((q: any) => String(q.id) === fromLead) || getQuoteLocal(fromLead)
    : null;
  const matchedClientFromId: any =
    (params?.clientId
      ? sbClients.find((c: any) => String(c.id) === String(params.clientId))
      : null) ||
    (matchedQuote?.client_id
      ? sbClients.find((c: any) => String(c.id) === String(matchedQuote.client_id))
      : null) ||
    (fromLead && !matchedQuote
      ? sbClients.find((c: any) => String(c.id) === fromLead)
      : null);

  const clientData: any = matchedClientFromId || matchedQuote?.clients || {};
  const rawSpazio = String(params?.spazio || "").trim();
  const validSpazio =
    rawSpazio === "esclusiva" ||
    rawSpazio === "sala_bianca" ||
    rawSpazio === "sala_tufo" ||
    rawSpazio === "evento_in_giardino"
      ? rawSpazio
      : undefined;

  const initialValues: PreventivoInitialValues = {
    clientId: params?.clientId || clientData?.id || matchedQuote?.client_id || "",
    nome: params?.nome || clientData?.nome || "",
    cognome: params?.cognome || clientData?.cognome || "",
    partner: params?.partner || clientData?.partner || clientData?.sposera_nome || "",
    email: params?.email || clientData?.email || "",
    telefono: params?.telefono || clientData?.telefono || "",
    codice_fiscale: clientData?.codice_fiscale || "",
    tipoCliente:
      params?.tipo_cliente === "azienda" || clientData?.tipo_cliente === "azienda"
        ? "azienda"
        : "privato",
    ragioneSociale: params?.ragione_sociale || clientData?.ragione_sociale || "",
    tipoEvento:
      params?.tipo === "eventi" || matchedQuote?.tipo_evento === "eventi" ? "eventi" : "wedding",
    sottoTipoEvento: params?.sotto_tipo_evento || matchedQuote?.sotto_tipo_evento || undefined,
    turno: params?.turno === "cena" ? "cena" : params?.turno === "pranzo" ? "pranzo" : undefined,
    spazio: validSpazio,
    dataEvento:
      params?.data || (matchedQuote?.data_evento ? String(matchedQuote.data_evento).slice(0, 10) : ""),
    numeroOspiti:
      Number(params?.ospiti || matchedQuote?.numero_ospiti) || 100,
    numeroBambini: Number(params?.bambini) > 0 ? Number(params?.bambini) : 0,
    initialItems: Array.isArray(matchedQuote?.items) ? matchedQuote.items : undefined,
    noteProposta:
      matchedQuote?.note_cliente || matchedQuote?.meta_preventivo?.note_proposta || undefined,
  };

  const crmClients: CrmClientOption[] = (sbClients || [])
    .filter((c: any) => c && c.id && (c.nome || c.cognome || c.telefono || c.email))
    .map((c: any) => ({
      id: String(c.id),
      nome: String(c.nome || "").trim(),
      cognome: String(c.cognome || "").trim(),
      partner: String(c.partner || c.sposera_nome || "").trim() || undefined,
      email: String(c.email || "").trim(),
      telefono: String(c.telefono || "").trim(),
      codice_fiscale: String(c.codice_fiscale || "").trim() || undefined,
    }))
    .sort((a, b) => `${a.nome} ${a.cognome}`.localeCompare(`${b.nome} ${b.cognome}`));

  return (
    <div className="container">
      <div className="no-print" style={{ marginBottom: "2rem" }}>
        <Link href="/admin/preventivi" style={{ color: "#666", textDecoration: "none", fontWeight: "600" }}>
          ← Torna ai Preventivi
        </Link>
        <h1 style={{ margin: "0.8rem 0 0 0", fontSize: "2.3rem", fontFamily: "serif", color: "#1e1b18" }}>
          Preventivatore Ufficiale 2026
        </h1>
        <p style={{ color: "#666", marginTop: "0.4rem" }}>
          Componi la proposta ufficiale con i 3 Menu Matrimonio 2026 o per Eventi Privati/Aziendali, verifica la ripartizione IVA 40/60, stampa il PDF istituzionale e converti in contratto con un clic.
        </p>
      </div>

      <PreventivoForm initialValues={initialValues} crmClients={crmClients} />
    </div>
  );
}
