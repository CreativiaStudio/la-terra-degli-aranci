import {
  getAllAppointmentsLocal,
  getAllServiceTicketsLocal,
  getAllWeddingDiariesLocal,
  getLocalStore,
} from "@/lib/localDb";
import { getClientsFast, getQuotesFast } from "@/lib/dataHelper";
import { getOpenDayAdminData } from "@/lib/openDayCloudSync";
import { hydrateStoreFromCloud } from "@/lib/cloudStoreSync";
import {
  getMergedRealAppointments,
  getMergedRealQuotes,
  getGCalClientsMap,
} from "@/lib/gcalProjection";
import PlannerClient from "./PlannerClient";
import { getPlannerNotesMapServer } from "./actions";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

export default async function PlannerPage({
  searchParams,
}: {
  searchParams?: Promise<{ quoteId?: string; clientId?: string }>;
}) {
  const params = searchParams ? await searchParams : {};
  const initialFocusQuoteId = params?.quoteId ? String(params.quoteId).trim() : undefined;
  const initialFocusClientId = params?.clientId ? String(params.clientId).trim() : undefined;

  await hydrateStoreFromCloud({ scopes: ["r2", "tickets", "extra_quotes"] });
  const diaries = getAllWeddingDiariesLocal();
  const apptWindowStart = new Date(Date.now() - 365 * 86_400_000).toISOString().slice(0, 10);
  const [appointments, quotesBase, supabaseClients, openDayData, gcalClientsData, plannerNotesMap] = await Promise.all([
    getMergedRealAppointments(getAllAppointmentsLocal(), { windowStartIso: apptWindowStart }),
    getQuotesFast().catch(() => []),
    getClientsFast().catch(() => []),
    getOpenDayAdminData().catch(() => ({ openDayClients: [] })),
    getGCalClientsMap().catch(() => ({ clients: [], eventsByClient: new Map() })),
    getPlannerNotesMapServer().catch(() => ({})),
  ]);
  const quotes = await getMergedRealQuotes(quotesBase);
  const tickets = getAllServiceTicketsLocal();

  const clientMap = new Map<
    string,
    { id: string; nome: string; cognome: string; email: string; telefono: string; partner?: string; sposera_nome?: string }
  >();
  for (const c of [...(supabaseClients || []), ...(getLocalStore().clients || []), ...(gcalClientsData?.clients || [])]) {
    if (c && c.id && !clientMap.has(String(c.id))) {
      clientMap.set(String(c.id), {
        id: String(c.id),
        nome: String(c.nome || ""),
        cognome: String(c.cognome || ""),
        email: String(c.email || ""),
        telefono: String(c.telefono || ""),
        partner: c.partner ? String(c.partner) : undefined,
        sposera_nome: c.sposera_nome ? String(c.sposera_nome) : undefined,
      });
    }
  }

  // Sincronizzazione dinamica dei lead e Wedding Diary registrati all'Open Day (Cloudflare R2)
  const openDayClients = openDayData?.openDayClients || [];
  const allDiaries = [...diaries];

  for (const od of openDayClients) {
    if (od?.id && !clientMap.has(String(od.id))) {
      clientMap.set(String(od.id), {
        id: String(od.id),
        nome: String(od.nome || ""),
        cognome: String(od.cognome || ""),
        email: String(od.email || ""),
        telefono: String(od.telefono || ""),
      });
    }
    if (od.diaryAnswers && Object.keys(od.diaryAnswers).length > 0) {
      if (!allDiaries.some((d) => d.client_id === od.id)) {
        allDiaries.push({
          id: `diary-od-${od.id}`,
          client_id: od.id,
          answers: od.diaryAnswers,
          completion_rate: od.diaryProgress || 0,
          updated_at: od.updated_at,
        });
      }
    }
  }

  return (
    <PlannerClient
      appointments={appointments}
      diaries={allDiaries}
      quotes={quotes}
      clients={Array.from(clientMap.values())}
      tickets={tickets}
      initialPlannerNotes={plannerNotesMap}
      initialFocusQuoteId={initialFocusQuoteId}
      initialFocusClientId={initialFocusClientId}
    />
  );
}
