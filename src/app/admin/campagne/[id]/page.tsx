import { notFound } from "next/navigation";
import {
  getCampaignFullDetail,
  getEcosystemEmailAudience,
} from "@/lib/emailCampaigns";
import { checkSesHealth, getSesConfigSummary } from "@/lib/emailSes";
import CampagneClient from "../CampagneClient";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function SingleCampaignPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  let decodedId = "";
  try {
    decodedId = decodeURIComponent(id || "").trim();
  } catch {
    notFound();
  }
  if (!decodedId) notFound();

  const [detail, audience, sesHealth] = await Promise.all([
    getCampaignFullDetail(decodedId),
    getEcosystemEmailAudience({ campaignId: decodedId }),
    checkSesHealth().catch((err: any) => ({
      ok: false,
      configured: getSesConfigSummary().configured,
      detail: err?.message || "Errore verifica stato invio email",
    })),
  ]);

  if (!detail) {
    notFound();
  }

  return (
    <CampagneClient
      sesConfig={getSesConfigSummary()}
      sesHealth={sesHealth}
      initialDetail={detail}
      initialAudience={audience}
    />
  );
}
