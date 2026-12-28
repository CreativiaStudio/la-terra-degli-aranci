import { redirect } from "next/navigation";
import {
  ensureDefaultConcertoCampaign,
  getEcosystemEmailAudience,
  listCampaignsWithStats,
} from "@/lib/emailCampaigns";
import { checkSesHealth, getSesConfigSummary } from "@/lib/emailSes";
import CampagneListClient from "./CampagneListClient";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function CampagneEmailListPage({
  searchParams,
}: {
  searchParams?: Promise<{ id?: string }>;
}) {
  const params = await searchParams;
  if (params?.id) {
    redirect(`/admin/campagne/${encodeURIComponent(params.id)}`);
  }

  await ensureDefaultConcertoCampaign();

  const [campaignsList, sesHealth, audience] = await Promise.all([
    listCampaignsWithStats(),
    checkSesHealth().catch((err: any) => ({
      ok: false,
      configured: getSesConfigSummary().configured,
      detail: err?.message || "Errore verifica stato invio email",
    })),
    getEcosystemEmailAudience(),
  ]);

  const eventiImportedCount = audience.contacts.filter(
    (c) =>
      !c.isUnsubscribed &&
      !c.isSuppressed &&
      c.tags.some((t) => t.toLowerCase() === "eventi imported")
  ).length;

  return (
    <CampagneListClient
      sesConfig={getSesConfigSummary()}
      sesHealth={sesHealth}
      initialCampaigns={campaignsList}
      audienceSummary={{
        totalRawWithEmail: audience.totalRawWithEmail,
        eligibleCount: audience.eligibleCount,
        unsubscribedCount: audience.unsubscribedCount,
        suppressedCount: audience.suppressedCount,
        eventiImportedCount,
      }}
    />
  );
}
