import PreventivoForm, { type PreventivoInitialValues } from "./PreventivoForm";
import Link from "next/link";

export const dynamic = "force-dynamic";

export default async function NuovoPreventivoPage({
  searchParams,
}: {
  searchParams?: Promise<{
    nome?: string;
    cognome?: string;
    email?: string;
    telefono?: string;
    tipo?: string;
    data?: string;
    ospiti?: string;
  }>;
}) {
  const params = searchParams ? await searchParams : {};
  const initialValues: PreventivoInitialValues = {
    nome: params?.nome || "",
    cognome: params?.cognome || "",
    email: params?.email || "",
    telefono: params?.telefono || "",
    tipoEvento: params?.tipo === "eventi" ? "eventi" : "wedding",
    dataEvento: params?.data || "",
    numeroOspiti: params?.ospiti ? Number(params.ospiti) || 100 : 100,
  };

  return (
    <div className="container">
      <div style={{ marginBottom: "2rem" }}>
        <Link href="/admin" style={{ color: "#666", textDecoration: "none", fontWeight: "600" }}>← Torna alla Dashboard Direzionale</Link>
        <h1 style={{ margin: "1rem 0 0 0", fontSize: "2.5rem" }}>Componi Preventivo</h1>
        <p style={{ color: "#666", marginTop: "0.5rem" }}>Crea un nuovo preventivo da inviare al cliente. Una volta accettato, potrà essere convertito in contratto con un click.</p>
      </div>

      <PreventivoForm initialValues={initialValues} />
    </div>
  );
}
