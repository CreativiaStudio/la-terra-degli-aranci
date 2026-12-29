import { loadConsentPublicViewData } from "@/lib/privacyConsentServer";
import ConsensoClientForm from "./ConsensoClientForm";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function ConsensoPrivacyPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const loaded = await loadConsentPublicViewData(token);

  if (!loaded.ok) {
    return (
      <main
        style={{
          minHeight: "100vh",
          background: "linear-gradient(180deg, #FAF8F5 0%, #F2EBE0 100%)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: "1.5rem",
          fontFamily: "'Outfit', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
        }}
      >
        <section
          style={{
            maxWidth: "460px",
            width: "100%",
            background: "#FFFFFF",
            border: "1px solid #E6DCC8",
            borderRadius: "20px",
            padding: "2rem 1.5rem",
            textAlign: "center",
            boxShadow: "0 14px 40px rgba(30,27,24,0.08)",
          }}
        >
          <p
            style={{
              margin: 0,
              fontSize: "0.72rem",
              letterSpacing: "1.8px",
              fontWeight: 800,
              textTransform: "uppercase",
              color: "#C2410C",
            }}
          >
            La Terra degli Aranci
          </p>
          <h1 style={{ fontFamily: "Georgia, serif", fontSize: "1.45rem", color: "#1E1B18", margin: "0.5rem 0" }}>
            Link non disponibile
          </h1>
          <p style={{ color: "#57534E", fontSize: "0.95rem", lineHeight: 1.5, margin: 0 }}>
            {loaded.error}
          </p>
        </section>
      </main>
    );
  }

  return <ConsensoClientForm token={token} initialData={loaded.data} />;
}
