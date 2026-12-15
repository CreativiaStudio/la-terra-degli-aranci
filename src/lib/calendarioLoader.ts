import { getQuotesFast, getClientsFast } from "@/lib/dataHelper";
import { listPdfsInR2 } from "@/lib/r2";
import { getOpenDayAdminData } from "@/lib/openDayCloudSync";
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
} from "@/lib/calendarSyncEngine";
import { hydrateStoreFromCloud } from "@/lib/cloudStoreSync";
import type { RegisteredClientOption } from "@/app/admin/calendario/CalendarioClient";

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
}): Promise<CalendarioPagePayload> {
  const { includeFinancials } = options;
  await hydrateStoreFromCloud();

  // 1) Opzioni / contratti in attesa di firma (opzione 7 giorni).
  const rawPendingContracts = getPendingContractsLocal();

  // 2) Storico contratti firmati dal ciclo di vita reale.
  const store = getStore();
  const signedContracts = (store.signed_contracts || []).filter(Boolean);

  const [quotesRaw, signedPdfs, supabaseClients, openDayData, freshGCal] = await Promise.all([
    getQuotesFast(),
    includeFinancials
      ? Promise.all([
          listPdfsInR2("contratti/wedding/"),
          listPdfsInR2("contratti/eventi/"),
        ])
          .then(([w, e]) => [...(w || []), ...(e || [])])
          .catch(() => [])
      : Promise.resolve([]),
    includeFinancials ? getClientsFast().catch(() => []) : Promise.resolve([]),
    includeFinancials ? getOpenDayAdminData().catch(() => ({ openDayClients: [] })) : Promise.resolve({ openDayClients: [] }),
    ensureGCalFreshSync(10 * 60_000).catch(() => null),
  ]);

  const quotes: any[] = Array.isArray(quotesRaw) ? [...quotesRaw] : [];
  const seenIds = new Set<string>(quotes.map((q) => String(q?.id || "").toLowerCase()));

  const signedKeys = new Set<string>();
  signedContracts.forEach((sc) => {
    const key = String(sc?.quote_id || sc?.preventivo || "").toLowerCase();
    if (!key) return;
    signedKeys.add(key);
    signedKeys.add(key.slice(0, 8));
  });

  // 3) Contratti firmati presenti in `store.quotes` con status 'firmato'.
  (store.quotes || [])
    .filter((q) => q && q.status === "firmato")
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
    const id = String(q?.id || "").toLowerCase();
    const isSigned = signedKeys.has(id) || signedKeys.has(id.slice(0, 8));
    if (isSigned && q.status !== "firmato") {
      quotes[i] = { ...q, status: "firmato" };
    }
  }

  // 5) Contratti firmati "orfani": presenti in `signed_contracts` ma senza una quote corrispondente.
  signedContracts.forEach((sc) => {
    const quoteId = String(sc?.quote_id || "");
    const key = quoteId.toLowerCase();
    if (!quoteId || seenIds.has(key) || seenIds.has(key.slice(0, 8))) return;
    const exists = quotes.some(
      (q) => String(q?.id || "").toLowerCase().slice(0, 8) === key.slice(0, 8)
    );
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

  const gcalAuthRaw = freshGCal?.auth || { connected: false };
  const gcalCloudState = freshGCal?.state;
  const gcalEvents = gcalAuthRaw.connected
    ? (gcalCloudState?.events || [])
    : (gcalCloudState?.events && gcalCloudState.events.length > 0
        ? gcalCloudState.events
        : getOrSeedGCalEvents());
  const gcalAnomalies = includeFinancials
    ? (gcalCloudState?.anomalies || []).filter((a) => !a.dismissed)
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

    for (const sc of (supabaseClients as any[]) || []) {
      if (sc && sc.id) {
        clientMap.set(String(sc.id), {
          id: String(sc.id),
          nome: String(sc.nome || "").trim(),
          cognome: String(sc.cognome || "").trim(),
          partner: String(sc.sposera_nome || sc.partner || sc.partnerNome || "").trim() || undefined,
          email: String(sc.email || "").trim(),
          telefono: String(sc.telefono || "").trim(),
          provenienza: "Rubrica CRM",
          tags: Array.isArray(sc.tags) ? sc.tags : [],
          isDemo: Boolean(sc.is_demo),
        });
      }
    }

    for (const c of [...((store.clients as any[]) || []), ...((gcalCloudState?.clients as any[]) || [])]) {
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

  const localAppointments = (Array.isArray(store.appointments) ? store.appointments : []).filter(
    (a) => a && a.stato !== "annullato" && Boolean(a.dataAppuntamento)
  );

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
  };
}
