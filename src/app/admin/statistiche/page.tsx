import { after } from "next/server";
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
import {
  crystallizeAppointmentsSnapshot,
  loadCrystallizedAppointmentsSnapshot,
  mergeAppointmentsWithSnapshot,
} from "@/lib/statsRetention";
import { isDemoEntity } from "@/lib/demoRolePlay";
import StatisticheClient from "./StatisticheClient";

export const revalidate = 0;
export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export default async function StatistichePage() {
  await hydrateStoreFromCloud().catch(() => undefined);
  const store = getStore();

  const [quotes, clients, sbAppointments, sbExtraQuotes, sbTickets, openDayData, crystallizedSnapshot] =
    await Promise.all([
      getQuotesFast().catch(() => store.quotes || []),
      getClientsFast().catch(() => store.clients || []),
      fetchAllAppointmentsFromSupabase().catch(() => null),
      fetchAllExtraQuotesFromSupabase().catch(() => null),
      fetchAllServiceTicketsFromSupabase().catch(() => null),
      getOpenDayAdminData().catch(() => ({ stats: { totalScans: 0 }, openDayClients: [] })),
      loadCrystallizedAppointmentsSnapshot().catch(() => []),
    ]);

  const appointments =
    Array.isArray(sbAppointments) && sbAppointments.length > 0
      ? sbAppointments
      : store.appointments || [];
  const mergedAppointments = mergeAppointmentsWithSnapshot(appointments, crystallizedSnapshot);

  // Cristallizza in background gli appuntamenti storici reali per proteggere il tasso di conversione
  // anche quando Roberto eliminerà i vecchi appuntamenti dal calendario attivo.
  try {
    after(() => crystallizeAppointmentsSnapshot(appointments).catch(() => undefined));
  } catch {
    void crystallizeAppointmentsSnapshot(appointments).catch(() => undefined);
  }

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
    appointments: mergedAppointments,
    extraQuotes,
    tickets,
    openDayCount: Array.isArray(openDayData?.openDayClients) ? openDayData.openDayClients.length : 0,
    totalClientsCount: Array.isArray(clients) ? clients.filter((c) => !isDemoEntity(c)).length : 0,
    referenceDateIso: getTodayIsoRome(),
  });

  const crystallizedCount = Math.max(
    crystallizedSnapshot.length,
    mergedAppointments.filter((a) => !isDemoEntity(a)).length
  );

  return (
    <div className="container" style={{ paddingTop: "2rem" }}>
      <StatisticheClient bundle={bundle} crystallizedCount={crystallizedCount} />
    </div>
  );
}
