import {
  ensureDefaultConcertoCampaign,
  getCampaignFullDetail,
  getEcosystemEmailAudience,
  listCampaignsWithStats,
} from "@/lib/emailCampaigns";
import { checkSesHealth, getSesConfigSummary } from "@/lib/emailSes";
import CampagneClient from "./CampagneClient";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function CampagneEmailPage({
  searchParams,
}: {
  searchParams?: Promise<{ id?: string }>;
}) {
  const params = await searchParams;
  const defaultCamp = await ensureDefaultConcertoCampaign();

  const [campaignsList, sesHealth] = await Promise.all([
    listCampaignsWithStats(),
    checkSesHealth().catch((err: any) => ({
      ok: false,
      configured: getSesConfigSummary().configured,
      detail: err?.message || "Errore verifica stato invio email",
    })),
  ]);

  const activeId =
    (params?.id && campaignsList.some((c) => c.campaign.id === params.id)
      ? params.id
      : campaignsList[0]?.campaign.id) || defaultCamp.id;

  const [initialDetail, initialAudience] = await Promise.all([
    getCampaignFullDetail(activeId),
    getEcosystemEmailAudience({ campaignId: activeId }),
  ]);

  return (
    <CampagneClient
      sesConfig={getSesConfigSummary()}
      sesHealth={sesHealth}
      initialCampaigns={campaignsList}
      initialDetail={initialDetail}
      initialAudience={initialAudience}
    />
  );
}
