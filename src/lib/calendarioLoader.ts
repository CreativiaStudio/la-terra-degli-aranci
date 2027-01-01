import { getQuotesFast } from "@/lib/dataHelper";
import { listPdfsInR2 } from "@/lib/r2";
import { getOpenDayAdminData } from "@/lib/openDayCloudSync";
import {
  fetchAppointmentsWindowFromSupabase,
  fetchCalendarGCalEventsWindowFromSupabase,
  fetchCalendarQuotesWindowFromSupabase,
  fetchPaidPaymentStatusFromSupabase,
  isSupabasePrimaryEnabled,
  readCalendarRevisionFromSupabase,
  readManualEventOverridesFromSupabase,
  readMetaPayloadFromSupabase,
} from "@/lib/supabaseDb";
import { buildPaidQuoteIdsSet, mergePaymentsDeduplicated } from "@/lib/gcalSmartParser";
import {
  getPendingContractsLocal,
  getQuickCalendarOptionsLocal,
  getStore,
  type Appointment,
  type GoogleCalendarEvent,
  type PendingContractLocal,
  type QuickCalendarOptionLocal,
} from "@/lib/localDb";
import {
  ensureGCalFreshSync,
  getOrSeedGCalEvents,
  isGCalWriteEnabled,
  triggerGCalIncrementalSyncIfStale,
} from "@/lib/calendarSyncEngine";
import { hydrateStoreFromCloud } from "@/lib/cloudStoreSync";
import { getGCalSyncStateCloud, type CalendarSchedaUnica } from "@/lib/gcalCloudStore";
import { addSafeContractKey, isDemoEntity, isQuoteIdMatch } from "@/lib/demoRolePlay";
import type { RegisteredClientOption } from "@/app/admin/calendario/CalendarioClient";

export function computeCalendarWindowBounds(centerMonth?: string): { start: string; end: string } {
  let year: number;
  let monthIdx: number; // 0-indexed
  if (centerMonth && /^\d{4}-\d{2}$/.test(centerMonth.trim())) {
    const [y, m] = centerMonth.trim().split("-").map(Number);
    year = y;
    monthIdx = m - 1;
  } else {
    const now = new Date();
    year = now.getFullYear();
    monthIdx = now.getMonth();
  }
  const startDt = new Date(Date.UTC(year, monthIdx - 3, 1));
  const endDt = new Date(Date.UTC(year, monthIdx + 13, 0)); // ultimo giorno di +12 mesi
  return {
    start: startDt.toISOString().slice(0, 10),
    end: endDt.toISOString().slice(0, 10),
  };
}

export interface CalendarioPagePayload {
  quotes: any[];
  signedPdfs: any[];
  pendingContracts: PendingContractLocal[];
  quickOptions: QuickCalendarOptionLocal[];
  localAppointments: Appointment[];
  gcalEvents: GoogleCalendarEvent[];
  gcalAuth: {
    connected: boolean;
    email?: string;
    last_synced_at?: string;
    selected_calendars?: Array<{ id: string; summary: string; role?: string; primary?: boolean }>;
    webhook_channels?: Array<{ calendarId: string; expiration: number }>;
  };
  gcalAnomalies: Array<{
    id: string;
    entityType: string;
    entityId: string;
    gcalEventId: string;
    calendarId: string;
    summary: string;
    eventDate?: string;
    detectedAt: string;
    reason: string;
    dismissed?: boolean;
  }>;
  gcalWriteEnabled: boolean;
  registeredClients: RegisteredClientOption[];
  paidQuoteIds: string[];
  loadedWindow: { start: string; end: string };
  calendarRev: string | null;
  schedaOverrides: Record<string, CalendarSchedaUnica>;
}

/** Allega il record cliente a una quote proveniente da `store.quotes` (che non lo contiene). */
function attachClient(store: ReturnType<typeof getStore>, quote: any): any {
  if (quote?.clients) return quote;
  const client =
    (store.clients || []).find((c) => c && c.id === quote?.client_id) || {
      nome: "Cliente",
      cognome: "",
      email: "",
    };
  return { ...quote, clients: client };
}

function stripQuoteFinancials(q: any): any {
  return {
    ...q,
    prezzo: 0,
    totale_calcolato: 0,
    totale: 0,
    sconto: 0,
    importo_caparra: null,
    importo_secondo_acconto: null,
    signed_contract: undefined,
    items: [],
  };
}

function stripPendingFinancials(p: PendingContractLocal): PendingContractLocal {
  return {
    ...p,
    prezzo: 0,
    caparra: 0,
    saldo: 0,
    sig: "",
    url: "",
    absoluteUrl: "",
    whatsappText: "",
    quote: p.quote ? stripQuoteFinancials(p.quote) : p.quote,
  };
}

/**
 * Carica il dataset completo del Calendario condiviso tra Admin (`/admin/calendario`)
 * e Segreteria (`/segreteria`). In modalità `includeFinancials: false` rimuove ogni
 * dato economico, contratto firmato e link di firma.
 */
export async function loadCalendarioPageData(options: {
  includeFinancials: boolean;
  centerMonth?: string;
  forceFresh?: boolean;
}): Promise<CalendarioPagePayload> {
  const { includeFinancials, centerMonth, forceFresh = false } = options;
  const loadedWindow = computeCalendarWindowBounds(centerMonth);
  await hydrateStoreFromCloud({ scopes: ["r2"] });

  // 1) Opzioni / contratti in attesa di firma (opzione 7 giorni).
  const rawPendingContracts = getPendingContractsLocal();

  // 2) Storico contratti firmati dal ciclo di vita reale.
  const store = getStore();
  const signedContracts = (store.signed_contracts || []).filter(Boolean);
  const sbPrimary = isSupabasePrimaryEnabled();

  const [quotesRaw, signedPdfs, openDayData, sbGCalWindow, triggerRes, fullFallbackGCal, sbPaymentStatus, sbAnomalies, sbWindowAppointments, sbCalendarRev, sbManualOverrides] =
    await Promise.all([
      sbPrimary
        ? fetchCalendarQuotesWindowFromSupabase(loadedWindow.start, loadedWindow.end, forceFresh).catch(() => [])
        : getQuotesFast(),
      includeFinancials
        ? Promise.all([
            listPdfsInR2("contratti/wedding/"),
            listPdfsInR2("contratti/eventi/"),
          ])
            .then(([w, e]) => [...(w || []), ...(e || [])])
            .catch(() => [])
        : Promise.resolve([]),
      includeFinancials ? getOpenDayAdminData().catch(() => ({ openDayClients: [] })) : Promise.resolve({ openDayClients: [] }),
      sbPrimary
        ? fetchCalendarGCalEventsWindowFromSupabase(loadedWindow.start, loadedWindow.end, forceFresh).catch(() => null)
        : Promise.resolve(null),
      sbPrimary ? triggerGCalIncrementalSyncIfStale(15_000).catch(() => null) : Promise.resolve(null),
      sbPrimary ? Promise.resolve(null) : ensureGCalFreshSync(15_000).catch(() => null),
      sbPrimary ? fetchPaidPaymentStatusFromSupabase(forceFresh).catch(() => null) : Promise.resolve(null),
      sbPrimary && includeFinancials
        ? readMetaPayloadFromSupabase<any[]>("anomalies").catch(() => null)
        : Promise.resolve(null),
      sbPrimary
        ? fetchAppointmentsWindowFromSupabase(loadedWindow.start, loadedWindow.end, forceFresh).catch(() => null)
        : Promise.resolve(null),
      sbPrimary ? readCalendarRevisionFromSupabase().catch(() => null) : Promise.resolve(null),
      sbPrimary ? readManualEventOverridesFromSupabase().catch(() => null) : Promise.resolve(null),
    ]);

  const isStandaloneDemoPreventivo = (q: any): boolean => {
    if (!q || !isDemoEntity(q)) return false;
    const idLower = String(q.id || "").toLowerCase();
    const isTrackC = q.demo_track === "preventivi" || idLower.includes("-rp-p");
    if (!isTrackC) return false;
    const st = String(q.status || "").toLowerCase();
    return st !== "convertito" && st !== "in_attesa_controfirma" && st !== "firmato";
  };

  const quotes: any[] = Array.isArray(quotesRaw)
    ? quotesRaw.filter((q) => !isStandaloneDemoPreventivo(q))
    : [];
  const seenIds = new Set<string>(quotes.map((q) => String(q?.id || "").toLowerCase()));

  const signedKeys = new Set<string>();
  signedContracts.forEach((sc) => {
    addSafeContractKey(signedKeys, sc?.quote_id);
    addSafeContractKey(signedKeys, sc?.preventivo);
    addSafeContractKey(signedKeys, sc?.quoteId);
  });

  // 3) Contratti firmati o scenari Role Play Demo (`isDemoEntity`) presenti in `store.quotes`.
  //    Esclude dal Calendario i preventivi autonomi di Percorso C finché non diventano contratto.
  (store.quotes || [])
    .filter((q) => {
      if (!q) return false;
      if (q.status === "firmato") return true;
      if (!isDemoEntity(q)) return false;
      return !isStandaloneDemoPreventivo(q);
    })
    .forEach((q) => {
      const id = String(q.id || "").toLowerCase();
      if (!id || seenIds.has(id)) return;
      seenIds.add(id);
      quotes.push(attachClient(store, q));
    });

  // 4) Arricchisce le quote collegate a un `signed_contract` (status 'firmato')
  //    e aggiorna lo status anche quando la quote non lo riporta esplicitamente.
  for (let i = 0; i < quotes.length; i++) {
    const q = quotes[i];
    const checkKeys = new Set<string>();
    addSafeContractKey(checkKeys, q?.id);
    addSafeContractKey(checkKeys, q?.preventivo);
    const isSigned = [...checkKeys].some((k) => signedKeys.has(k));
    if (isSigned && q.status !== "firmato") {
      quotes[i] = { ...q, status: "firmato" };
    }
  }

  // 5) Contratti firmati "orfani": presenti in `signed_contracts` ma senza una quote corrispondente.
  signedContracts.forEach((sc) => {
    const quoteId = String(sc?.quote_id || "");
    const key = quoteId.toLowerCase();
    if (!quoteId || seenIds.has(key)) return;
    const exists = quotes.some((q) => isQuoteIdMatch(q?.id, quoteId));
    if (exists) return;

    const client =
      (store.clients || []).find((c) => c && c.id === sc.client_id) ||
      sc.datiCliente ||
      { nome: "Cliente", cognome: "" };

    seenIds.add(key);
    quotes.push({
      id: quoteId,
      client_id: sc.client_id || null,
      tipo_evento: sc.tipoContratto === "eventi" ? "eventi" : "wedding",
      data_evento: sc.datiCliente?.data_evento || null,
      turno: sc.datiCliente?.turno || null,
      tipo_esclusiva: sc.datiCliente?.tipo_esclusiva || "esclusiva",
      numero_ospiti: 0,
      prezzo: includeFinancials ? Number(sc.prezzo) || 0 : 0,
      totale_calcolato: includeFinancials ? Number(sc.prezzo) || 0 : 0,
      status: "firmato",
      signed_contract: includeFinancials ? sc : undefined,
      clients: client,
      created_at: sc.signed_at || null,
    });
  });

  const gcalAuthRaw = (sbPrimary ? triggerRes?.auth : fullFallbackGCal?.auth) || { connected: false };
  let resolvedWindowGCal: GoogleCalendarEvent[] = [];
  let gcalClientsForList: any[] = [];
  if (sbPrimary) {
    if (Array.isArray(sbGCalWindow)) {
      resolvedWindowGCal = sbGCalWindow;
    } else {
      const r2State = await getGCalSyncStateCloud().catch(() => null);
      gcalClientsForList = Array.isArray(r2State?.clients) ? r2State.clients : [];
      resolvedWindowGCal = (r2State?.events || []).filter((ev) => {
        const d = String(ev?.start || "").slice(0, 10);
        return !d || (d >= loadedWindow.start && d <= loadedWindow.end);
      });
    }
  } else {
    const gcalCloudState = fullFallbackGCal?.state;
    gcalClientsForList = Array.isArray(gcalCloudState?.clients) ? gcalCloudState.clients : [];
    resolvedWindowGCal = gcalAuthRaw.connected
      ? (gcalCloudState?.events || [])
      : (gcalCloudState?.events && gcalCloudState.events.length > 0
          ? gcalCloudState.events
          : getOrSeedGCalEvents());
  }

  const gcalEvents = resolvedWindowGCal;
  const rawAnomalies = sbPrimary
    ? Array.isArray(sbAnomalies)
      ? sbAnomalies
      : []
    : fullFallbackGCal?.state?.anomalies || [];
  const gcalAnomalies = includeFinancials
    ? rawAnomalies.filter((a: any) => a && !a.dismissed)
    : [];

  const gcalAuth = {
    connected: Boolean(gcalAuthRaw.connected),
    email: gcalAuthRaw.email,
    last_synced_at: gcalAuthRaw.last_synced_at,
    selected_calendars: gcalAuthRaw.selected_calendars,
    webhook_channels: (gcalAuthRaw.webhook_channels || []).map((ch) => ({
      calendarId: ch.calendarId,
      expiration: ch.expiration,
    })),
  };

  let registeredClients: RegisteredClientOption[] = [];
  if (includeFinancials) {
    const clientMap = new Map<string, RegisteredClientOption>();

    for (const c of [...((store.clients as any[]) || []), ...gcalClientsForList]) {
      if (c && c.id) {
        const existing = clientMap.get(String(c.id));
        clientMap.set(String(c.id), {
          id: String(c.id),
          nome: String(c.nome || existing?.nome || "").trim(),
          cognome: String(c.cognome || existing?.cognome || "").trim(),
          partner: String(c.sposera_nome || c.partner || c.partnerNome || existing?.partner || "").trim() || undefined,
          email: String(c.email || existing?.email || "").trim(),
          telefono: String(c.telefono || existing?.telefono || "").trim(),
          provenienza: c.provenienza || existing?.provenienza || "Clienti",
          tags: Array.isArray(c.tags) ? c.tags : existing?.tags || [],
          isDemo: Boolean(c.is_demo || String(c.id).startsWith("client-demo-")),
        });
      }
    }

    for (const od of (openDayData as any)?.openDayClients || []) {
      if (od && od.id && !clientMap.has(od.id)) {
        clientMap.set(od.id, {
          id: od.id,
          nome: String(od.nome || "").trim(),
          cognome: String(od.cognome || "").trim(),
          email: String(od.email || "").trim(),
          telefono: String(od.telefono || "").trim(),
          provenienza: od.provenienza || "QR Code Open Day",
          tags: od.tags || ["Open Day"],
          isDemo: false,
        });
      }
    }

    for (const app of (store.appointments as any[]) || []) {
      if (app && app.id && !clientMap.has(app.id)) {
        clientMap.set(app.id, {
          id: app.id,
          nome: String(app.nome || "").trim(),
          cognome: String(app.cognome || "").trim(),
          partner: String(app.partnerNome || "").trim() || undefined,
          email: String(app.email || "").trim(),
          telefono: String(app.telefono || "").trim(),
          provenienza: "Appuntamento Visita",
          tags: ["Appuntamento"],
          isDemo: false,
        });
      }
    }

    for (const q of quotes) {
      const cid = String(q?.client_id || q?.clients?.id || "").trim();
      if (cid && !clientMap.has(cid) && q?.clients) {
        clientMap.set(cid, {
          id: cid,
          nome: String(q.clients.nome || "").trim(),
          cognome: String(q.clients.cognome || "").trim(),
          partner: String(q.clients.sposera_nome || q.clients.partner || "").trim() || undefined,
          email: String(q.clients.email || "").trim(),
          telefono: String(q.clients.telefono || "").trim(),
          provenienza: "Preventivo",
          tags: [],
          isDemo: Boolean(q.is_demo),
        });
      }
    }

    const isSecurityTestPayload = (str: string) => {
      const s = str.toLowerCase();
      return s.includes("<script") || s.includes("drop table") || s.includes("alert(") || s.includes("--");
    };

    registeredClients = Array.from(clientMap.values())
      .filter((c) => {
        if (!c.nome && !c.cognome && !c.telefono && !c.email) return false;
        const full = `${c.nome} ${c.cognome} ${c.email} ${c.telefono}`;
        if (isSecurityTestPayload(full)) return false;
        return true;
      })
      .sort((a, b) => `${a.nome} ${a.cognome}`.localeCompare(`${b.nome} ${b.cognome}`));
  }

  const activeGCalIdsInWindow = new Set<string>(
    resolvedWindowGCal.map((ev) => String(ev?.gcal_id || ev?.id || "").replace(/^gcal-/i, "").trim()).filter(Boolean)
  );
  const hasAuthoritativeGCalWindow = sbPrimary && Array.isArray(sbGCalWindow);

  const mergedApptsMap = new Map<string, Appointment>();
  for (const a of sbWindowAppointments || []) {
    if (a && a.id && a.stato !== "annullato" && a.dataAppuntamento) {
      const idStr = String(a.id);
      // Se l'appuntamento era specchiato da Google Calendar (`gcal-appt-...`) ma è stato cancellato
      // sul Google Calendar (non più in `gcal_events`), conserva lo storico in DB ma non mostrarlo come visita attiva.
      if (hasAuthoritativeGCalWindow && idStr.startsWith("gcal-appt-")) {
        const gcalKey = idStr.slice("gcal-appt-".length);
        if (gcalKey && !activeGCalIdsInWindow.has(gcalKey)) continue;
      }
      mergedApptsMap.set(idStr, a);
    }
  }
  for (const a of Array.isArray(store.appointments) ? store.appointments : []) {
    if (a && a.id && a.stato !== "annullato" && a.dataAppuntamento) {
      const idStr = String(a.id);
      if (mergedApptsMap.has(idStr)) continue;
      if (hasAuthoritativeGCalWindow && idStr.startsWith("gcal-appt-")) {
        const gcalKey = idStr.slice("gcal-appt-".length);
        if (gcalKey && !activeGCalIdsInWindow.has(gcalKey)) continue;
      }
      mergedApptsMap.set(idStr, a);
    }
  }
  const localAppointments = Array.from(mergedApptsMap.values());

  const mergedPayments = mergePaymentsDeduplicated(store.payments, sbPaymentStatus);
  const paidQuoteIdsSet = buildPaidQuoteIdsSet(mergedPayments);

  const rawOverridesSource = sbPrimary
    ? (sbManualOverrides && typeof sbManualOverrides === "object" ? sbManualOverrides : {})
    : (fullFallbackGCal?.state?.manualOverrides || {});
  const schedaOverrides: Record<string, CalendarSchedaUnica> = {};
  for (const [k, ov] of Object.entries(rawOverridesSource)) {
    if (ov && typeof ov === "object" && (ov as any).schedaUnica) {
      schedaOverrides[k] = (ov as any).schedaUnica as CalendarSchedaUnica;
    }
  }

  return {
    quotes: includeFinancials ? quotes : quotes.map(stripQuoteFinancials),
    signedPdfs: includeFinancials ? signedPdfs : [],
    pendingContracts: includeFinancials
      ? rawPendingContracts
      : rawPendingContracts.map(stripPendingFinancials),
    quickOptions: getQuickCalendarOptionsLocal(),
    localAppointments,
    gcalEvents,
    gcalAuth,
    gcalAnomalies,
    gcalWriteEnabled: includeFinancials ? isGCalWriteEnabled() : false,
    registeredClients,
    paidQuoteIds: Array.from(paidQuoteIdsSet),
    loadedWindow,
    calendarRev: sbCalendarRev || gcalAuthRaw.last_synced_at || null,
    schedaOverrides,
  };
}
