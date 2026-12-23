import {
  getAllAppointmentsLocal,
  getAllServiceTicketsLocal,
  getAllWeddingDiariesLocal,
  getLocalStore,
} from "@/lib/localDb";
import { getClientsFast, getQuotesFast, invalidateDataCache } from "@/lib/dataHelper";
import { getOpenDayAdminData } from "@/lib/openDayCloudSync";
import { hydrateStoreFromCloud } from "@/lib/cloudStoreSync";
import {
  getMergedRealAppointments,
  getMergedRealQuotes,
  getGCalClientsMap,
} from "@/lib/gcalProjection";
import { readMetaPayloadFromSupabase } from "@/lib/supabaseDb";
import { isDemoEntity } from "@/lib/demoRolePlay";
import { getPlannerNotesMapServer } from "./actions";
import PlannerClient from "./PlannerClient";
import type {
  PlannerDiaryRecord,
  PlannerSafeClient,
  PlannerSafeQuote,
  PlannerSafeTicket,
} from "./components/plannerTypes";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

/**
 * Proiezione server-side rigorosamente ZERO-PREZZI:
 * nessuna cifra economica, rata, IBAN, split, sconto o nota interna
 * raggiunge il payload serializzato del Client Component `/planner`.
 */
function toPlannerSafeQuote(q: any): PlannerSafeQuote {
  const rawItems = Array.isArray(q?.items) ? q.items : [];
  const client = q?.clients && typeof q.clients === "object" ? q.clients : null;

  return {
    id: String(q?.id || ""),
    client_id: q?.client_id ? String(q.client_id) : undefined,
    is_demo: Boolean(q?.is_demo) || isDemoEntity(q),
    contract_code: q?.contract_code ? String(q.contract_code) : undefined,
    tipo_evento: q?.tipo_evento ? String(q.tipo_evento) : undefined,
    sotto_tipo_evento: q?.sotto_tipo_evento ? String(q.sotto_tipo_evento) : undefined,
    data_evento: q?.data_evento ? String(q.data_evento) : undefined,
    turno: q?.turno ? String(q.turno) : undefined,
    tipo_esclusiva: q?.tipo_esclusiva ? String(q.tipo_esclusiva) : undefined,
    formula_opzione: q?.formula_opzione ? String(q.formula_opzione) : undefined,
    spazi_riservati: Array.isArray(q?.spazi_riservati) ? q.spazi_riservati.map(String) : undefined,
    spazi_selezionati: Array.isArray(q?.spazi_selezionati) ? q.spazi_selezionati.map(String) : undefined,
    numero_ospiti: Number.isFinite(Number(q?.numero_ospiti)) ? Number(q.numero_ospiti) : undefined,
    ospiti_adulti: Number.isFinite(Number(q?.ospiti_adulti)) ? Number(q.ospiti_adulti) : undefined,
    ospiti_bambini: Number.isFinite(Number(q?.ospiti_bambini)) ? Number(q.ospiti_bambini) : undefined,
    ospiti_senza_glutine: Number.isFinite(Number(q?.ospiti_celiaci)) ? Number(q.ospiti_celiaci) : undefined,
    ospiti_vegani: Number.isFinite(Number(q?.ospiti_vegani)) ? Number(q.ospiti_vegani) : undefined,
    ospiti_vegetariani: Number.isFinite(Number(q?.ospiti_vegetariani)) ? Number(q.ospiti_vegetariani) : undefined,
    ospiti_intolleranze: Number.isFinite(Number(q?.ospiti_intolleranze)) ? Number(q.ospiti_intolleranze) : undefined,
    ospiti_staff: Number.isFinite(Number(q?.ospiti_staff)) ? Number(q.ospiti_staff) : undefined,
    note_ospiti: q?.note_ospiti ? String(q.note_ospiti) : undefined,
    note_visita_segreteria: q?.note_visita_segreteria ? String(q.note_visita_segreteria) : undefined,
    note_pulite: q?.note_pulite ? String(q.note_pulite) : undefined,
    rito_nota: q?.rito_nota ? String(q.rito_nota) : undefined,
    status: q?.status ? String(q.status) : undefined,
    fase_contratto: q?.fase_contratto ? String(q.fase_contratto) : undefined,
    opzione: q?.opzione
      ? {
          attiva: q.opzione.attiva !== false,
          scadenza: q.opzione.scadenza ? String(q.opzione.scadenza) : undefined,
        }
      : undefined,
    partner_nome: q?.partner_nome ? String(q.partner_nome) : undefined,
    clients: client
      ? {
          id: String(client.id || q?.client_id || ""),
          nome: String(client.nome || ""),
          cognome: String(client.cognome || ""),
          email: String(client.email || ""),
          telefono: String(client.telefono || ""),
          partner: client.partner ? String(client.partner) : undefined,
          sposera_nome: client.sposera_nome ? String(client.sposera_nome) : undefined,
        }
      : undefined,
    servizi: rawItems.map((raw: any) => ({
      nome: String(raw?.nome ?? raw?.descrizione ?? raw?.titoloBase ?? "Servizio"),
      categoria: raw?.categoria ? String(raw.categoria) : undefined,
      quantita: Number.isFinite(Number(raw?.quantita ?? raw?.qty)) ? Number(raw?.quantita ?? raw?.qty) : 1,
      note: raw?.note ? String(raw.note) : undefined,
    })),
  };
}

function toPlannerSafeTicket(t: any): PlannerSafeTicket {
  const rawServizi = Array.isArray(t?.servizi) ? t.servizi : [];
  return {
    id: String(t?.id || ""),
    quote_id: t?.quote_id ? String(t.quote_id) : undefined,
    status: t?.status ? String(t.status) : undefined,
    created_at: t?.created_at ? String(t.created_at) : undefined,
    updated_at: t?.updated_at ? String(t.updated_at) : undefined,
    titolo: t?.titolo ? String(t.titolo) : undefined,
    categoria: t?.categoria ? String(t.categoria) : undefined,
    descrizione: t?.descrizione ? String(t.descrizione) : undefined,
    note_sposi: t?.note_sposi ? String(t.note_sposi) : undefined,
    note_direzione: t?.note_direzione ? String(t.note_direzione) : undefined,
    servizi: rawServizi.map((s: any) => ({
      nome: String(s?.nome ?? s?.descrizione ?? "Richiesta"),
      quantita: Number.isFinite(Number(s?.quantita ?? s?.qty)) ? Number(s?.quantita ?? s?.qty) : 1,
      note: s?.note ? String(s.note) : undefined,
    })),
  };
}

export default async function PlannerPage({
  searchParams,
}: {
  searchParams?: Promise<{ quoteId?: string; clientId?: string }>;
}) {
  const params = searchParams ? await searchParams : {};
  const initialFocusQuoteId = params?.quoteId ? String(params.quoteId).trim() : undefined;
  const initialFocusClientId = params?.clientId ? String(params.clientId).trim() : undefined;

  await hydrateStoreFromCloud({ force: true, scopes: ["r2", "tickets", "extra_quotes"] }).catch(() => undefined);
  invalidateDataCache("quotes");

  const diaries = getAllWeddingDiariesLocal();
  const apptWindowStart = new Date(Date.now() - 365 * 86_400_000).toISOString().slice(0, 10);

  const [appointments, quotesBase, supabaseClients, openDayData, gcalClientsData, plannerNotesMap] =
    await Promise.all([
      getMergedRealAppointments(getAllAppointmentsLocal(), { windowStartIso: apptWindowStart }),
      getQuotesFast().catch(() => []),
      getClientsFast().catch(() => []),
      getOpenDayAdminData().catch(() => ({ openDayClients: [] })),
      getGCalClientsMap().catch(() => ({ clients: [], eventsByClient: new Map() })),
      getPlannerNotesMapServer().catch(() => ({})),
    ]);

  const rawQuotes = await getMergedRealQuotes(quotesBase);
  const rawTickets = getAllServiceTicketsLocal();

  const clientMap = new Map<string, PlannerSafeClient>();
  for (const c of [
    ...(supabaseClients || []),
    ...(getLocalStore().clients || []),
    ...(gcalClientsData?.clients || []),
  ]) {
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

  const openDayClients = openDayData?.openDayClients || [];
  const allDiaries: PlannerDiaryRecord[] = [...diaries];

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

  // Fallback seating_plan:<quoteId> da Supabase meta per eventi attivi reali privi di seating_plan nel diario
  const safeQuotes = (rawQuotes || []).map(toPlannerSafeQuote);
  const safeTickets = (rawTickets || []).map(toPlannerSafeTicket);

  const seatingCandidates = safeQuotes
    .filter((q) => {
      if (!q.id || q.is_demo) return false;
      const st = String(q.status || "").toLowerCase();
      if (st !== "firmato" && st !== "convertito" && st !== "opzione") return false;
      const diary = allDiaries.find(
        (d) =>
          (d.quote_id && d.quote_id === q.id) ||
          (q.client_id && d.client_id === q.client_id)
      );
      return !(diary?.answers && diary.answers.seating_plan);
    })
    .slice(0, 20);

  if (seatingCandidates.length > 0) {
    const seatingResults = await Promise.all(
      seatingCandidates.map((q) =>
        readMetaPayloadFromSupabase<any>(`seating_plan:${q.id}`)
          .then((plan) => ({ quoteId: q.id, clientId: q.client_id, plan }))
          .catch(() => ({ quoteId: q.id, clientId: q.client_id, plan: null }))
      )
    );
    for (const res of seatingResults) {
      if (!res.plan || typeof res.plan !== "object") continue;
      const existing = allDiaries.find(
        (d) =>
          (d.quote_id && d.quote_id === res.quoteId) ||
          (res.clientId && d.client_id === res.clientId)
      );
      if (existing) {
        existing.answers = { ...(existing.answers || {}), seating_plan: res.plan };
      } else {
        allDiaries.push({
          id: `diary-seating-${res.quoteId}`,
          quote_id: res.quoteId,
          client_id: res.clientId,
          answers: { seating_plan: res.plan },
          completion_rate: 0,
        });
      }
    }
  }

  // Sanitizza appuntamenti (zero campi economici)
  const safeAppointments = (appointments || []).map((a: any) => ({
    id: String(a?.id || ""),
    client_id: a?.client_id ? String(a.client_id) : undefined,
    is_demo: Boolean(a?.is_demo),
    nome: a?.nome ? String(a.nome) : undefined,
    email: a?.email ? String(a.email) : undefined,
    telefono: a?.telefono ? String(a.telefono) : undefined,
    tipo_evento: a?.tipo_evento ? String(a.tipo_evento) : undefined,
    data_evento: a?.data_evento ? String(a.data_evento) : undefined,
    note: a?.note ? String(a.note) : undefined,
    preferenze: a?.preferenze && typeof a.preferenze === "object" ? a.preferenze : undefined,
    created_at: a?.created_at ? String(a.created_at) : undefined,
    updated_at: a?.updated_at ? String(a.updated_at) : undefined,
  }));

  return (
    <PlannerClient
      appointments={safeAppointments}
      diaries={allDiaries}
      quotes={safeQuotes}
      clients={Array.from(clientMap.values())}
      tickets={safeTickets}
      initialPlannerNotes={plannerNotesMap}
      initialFocusQuoteId={initialFocusQuoteId}
      initialFocusClientId={initialFocusClientId}
    />
  );
}
