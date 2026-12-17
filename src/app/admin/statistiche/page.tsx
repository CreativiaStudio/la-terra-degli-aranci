import { getClientsFast, getQuotesFast } from "@/lib/dataHelper";
import {
  fetchAllAppointmentsFromSupabase,
  fetchAllExtraQuotesFromSupabase,
  fetchAllServiceTicketsFromSupabase,
} from "@/lib/supabaseDb";
import { getOpenDayAdminData } from "@/lib/openDayCloudSync";
import { hydrateStoreFromCloud } from "@/lib/cloudStoreSync";
import { getStore } from "@/lib/localDb";
import { computeRealStatistics, getTodayIsoRome } from "@/lib/statisticheEngine";
import { isDemoEntity } from "@/lib/demoRolePlay";
import StatisticheClient from "./StatisticheClient";

export const revalidate = 0;
export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export default async function StatistichePage() {
  await hydrateStoreFromCloud().catch(() => undefined);
  const store = getStore();

  const [quotes, clients, sbAppointments, sbExtraQuotes, sbTickets, openDayData] = await Promise.all([
    getQuotesFast().catch(() => store.quotes || []),
    getClientsFast().catch(() => store.clients || []),
    fetchAllAppointmentsFromSupabase().catch(() => null),
    fetchAllExtraQuotesFromSupabase().catch(() => null),
    fetchAllServiceTicketsFromSupabase().catch(() => null),
    getOpenDayAdminData().catch(() => ({ stats: { totalScans: 0 }, openDayClients: [] })),
  ]);

  const appointments =
    Array.isArray(sbAppointments) && sbAppointments.length > 0
      ? sbAppointments
      : store.appointments || [];
  const extraQuotes =
    Array.isArray(sbExtraQuotes) && sbExtraQuotes.length > 0
      ? sbExtraQuotes
      : store.extra_quotes || [];
  const tickets =
    Array.isArray(sbTickets) && sbTickets.length > 0
      ? sbTickets
      : store.service_tickets || [];

  const bundle = computeRealStatistics({
    quotes: quotes || [],
    appointments,
    extraQuotes,
    tickets,
    openDayCount: Array.isArray(openDayData?.openDayClients) ? openDayData.openDayClients.length : 0,
    totalClientsCount: Array.isArray(clients) ? clients.filter((c) => !isDemoEntity(c)).length : 0,
    referenceDateIso: getTodayIsoRome(),
  });

  return (
    <div className="container" style={{ paddingTop: "2rem" }}>
      <StatisticheClient bundle={bundle} />
    </div>
  );
}
