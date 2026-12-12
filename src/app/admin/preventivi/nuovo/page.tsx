import PreventivoForm, { type PreventivoInitialValues, type CrmClientOption } from "./PreventivoForm";
import Link from "next/link";
import { getClientsFast } from "@/lib/dataHelper";

export const dynamic = "force-dynamic";

export default async function NuovoPreventivoPage({
  searchParams,
}: {
  searchParams?: Promise<{
    clientId?: string;
    nome?: string;
    cognome?: string;
    partner?: string;
    email?: string;
    telefono?: string;
    tipo?: string;
    data?: string;
    ospiti?: string;
  }>;
}) {
  const [params, sbClients] = await Promise.all([
    searchParams ? searchParams : Promise.resolve({} as Record<string, string | undefined>),
    getClientsFast().catch(() => []),
  ]);

  const initialValues: PreventivoInitialValues = {
    clientId: params?.clientId || "",
    nome: params?.nome || "",
    cognome: params?.cognome || "",
    partner: params?.partner || "",
    email: params?.email || "",
    telefono: params?.telefono || "",
    tipoEvento: params?.tipo === "eventi" ? "eventi" : "wedding",
    dataEvento: params?.data || "",
    numeroOspiti: params?.ospiti ? Number(params.ospiti) || 100 : 100,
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
