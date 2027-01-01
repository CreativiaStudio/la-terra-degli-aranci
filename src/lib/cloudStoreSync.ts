import { GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { BUCKET_NAME, executeR2Command } from "./r2";
import { encryptVaultJson, decryptVaultJson } from "./gcalCloudStore";
import { getStore, saveStore, type LocalStore } from "./localDb";
import { logError } from "./blackbox";
import {
  fetchAllAppointmentsFromSupabase,
  fetchAllExtraQuotesFromSupabase,
  fetchAllPaymentsFromSupabase,
  fetchAllServiceTicketsFromSupabase,
  isSupabasePrimaryEnabled,
  upsertAppointmentsToSupabase,
  upsertClientsToSupabase,
  upsertExtraQuotesToSupabase,
  upsertPaymentsToSupabase,
  upsertQuotesToSupabase,
  upsertServiceTicketsToSupabase,
} from "./supabaseDb";
import { isDemoEntity } from "./demoRolePlay";

const STORE_VAULT_KEY = "store/data_store.enc.json";
const HYDRATE_TTL_MS = 180_000;
const ERROR_LOG_THROTTLE_MS = 10 * 60_000;

export type CloudHydrateScope = "r2" | "appointments" | "payments" | "tickets" | "extra_quotes";

let lastHydratedAt = 0;
const scopeHydratedAt: Partial<Record<CloudHydrateScope, number>> = {};
let hydrateInFlight: Promise<void> | null = null;
const lastSyncErrorLogAt = new Map<string, number>();

function logSyncErrorThrottled(action: string, err: unknown): void {
  const now = Date.now();
  const prev = lastSyncErrorLogAt.get(action) || 0;
  if (now - prev < ERROR_LOG_THROTTLE_MS) return;
  lastSyncErrorLogAt.set(action, now);
  logError("SISTEMA", "Cloud Sync", action, err);
}

function isCloudSyncDisabled(): boolean {
  return process.env.TDA_LOCAL_ONLY === "1" || process.env.NODE_ENV === "test";
}

/**
 * Idrata lo store applicativo da Supabase PostgreSQL EU (Source of Truth relazionale
 * per appuntamenti, incassi, ticket e preventivi extra) con fallback/integrazione
 * sul backup cifrato AES-256-GCM su Cloudflare R2 per contratti/blog/variazioni.
 */
export async function hydrateStoreFromCloud(options?: {
  force?: boolean;
  scopes?: CloudHydrateScope[];
}): Promise<void> {
  if (isCloudSyncDisabled()) return;
  const requestedScopes: CloudHydrateScope[] =
    Array.isArray(options?.scopes) && options.scopes.length > 0
      ? options.scopes
      : ["r2", "appointments", "payments", "tickets", "extra_quotes"];
  const now = Date.now();
  const isFullScope = requestedScopes.length === 5;
  if (!options?.force) {
    if (isFullScope && now - lastHydratedAt < HYDRATE_TTL_MS) return;
    const allFresh = requestedScopes.every(
      (sc) => now - (scopeHydratedAt[sc] || 0) < HYDRATE_TTL_MS
    );
    if (allFresh) return;
  }
  if (hydrateInFlight) return hydrateInFlight;

  const want = new Set<CloudHydrateScope>(requestedScopes);
  const needR2 = want.has("r2") && (options?.force || now - (scopeHydratedAt.r2 || 0) >= HYDRATE_TTL_MS);
  const needAppts =
    want.has("appointments") &&
    (options?.force || now - (scopeHydratedAt.appointments || 0) >= HYDRATE_TTL_MS);
  const needPayments =
    want.has("payments") && (options?.force || now - (scopeHydratedAt.payments || 0) >= HYDRATE_TTL_MS);
  const needTickets =
    want.has("tickets") && (options?.force || now - (scopeHydratedAt.tickets || 0) >= HYDRATE_TTL_MS);
  const needExtra =
    want.has("extra_quotes") &&
    (options?.force || now - (scopeHydratedAt.extra_quotes || 0) >= HYDRATE_TTL_MS);

  hydrateInFlight = (async () => {
    try {
      // 1. Legge backup cifrato R2 ($0 egress Supabase) solo se richiesto nello scope
      let cloudStore: Partial<LocalStore> | null = null;
      if (needR2) {
        try {
          const res = await executeR2Command<any>(
            new GetObjectCommand({
              Bucket: BUCKET_NAME,
              Key: STORE_VAULT_KEY,
            })
          );
          const body = await res?.Body?.transformToString?.("utf-8");
          if (body) {
            cloudStore = decryptVaultJson<Partial<LocalStore>>(JSON.parse(body));
          }
          scopeHydratedAt.r2 = Date.now();
        } catch (err: any) {
          if (!(err?.name === "NoSuchKey" || err?.Code === "NoSuchKey" || err?.$metadata?.httpStatusCode === 404)) {
            console.warn("[cloudStoreSync] Avviso idratazione R2:", err?.message || err);
          }
        }
      }

      // 2. Legge SOLO le tabelle operative Supabase richieste dallo scope
      let sbAppointments = null;
      let sbPayments = null;
      let sbTickets = null;
      let sbExtraQuotes = null;

      if (isSupabasePrimaryEnabled() && (needAppts || needPayments || needTickets || needExtra)) {
        [sbAppointments, sbPayments, sbTickets, sbExtraQuotes] = await Promise.all([
          needAppts ? fetchAllAppointmentsFromSupabase().catch(() => null) : Promise.resolve(null),
          needPayments ? fetchAllPaymentsFromSupabase().catch(() => null) : Promise.resolve(null),
          needTickets ? fetchAllServiceTicketsFromSupabase().catch(() => null) : Promise.resolve(null),
          needExtra ? fetchAllExtraQuotesFromSupabase().catch(() => null) : Promise.resolve(null),
        ]);
        const doneAt = Date.now();
        if (needAppts) scopeHydratedAt.appointments = doneAt;
        if (needPayments) scopeHydratedAt.payments = doneAt;
        if (needTickets) scopeHydratedAt.tickets = doneAt;
        if (needExtra) scopeHydratedAt.extra_quotes = doneAt;
      }

      const local = getStore();
      const mergePreservingDemo = <T = any>(sbArr: T[] | null | undefined, baseArr: T[] | undefined): T[] => {
        const sbReal = Array.isArray(sbArr) ? sbArr.filter((x) => !isDemoEntity(x)) : [];
        const baseDemo = Array.isArray(baseArr) ? baseArr.filter((x) => isDemoEntity(x)) : [];
        const byId = new Map<string, T>();
        const anon: T[] = [];
        for (const item of [...sbReal, ...baseDemo]) {
          const id = String((item as any)?.id || "");
          if (id) byId.set(id, item);
          else anon.push(item);
        }
        return [...Array.from(byId.values()), ...anon];
      };
      const baseAppts = cloudStore && Array.isArray(cloudStore.appointments) ? cloudStore.appointments : local.appointments;
      const basePayments = cloudStore && Array.isArray(cloudStore.payments) ? cloudStore.payments : local.payments;
      const baseTickets = cloudStore && Array.isArray(cloudStore.service_tickets) ? cloudStore.service_tickets : local.service_tickets;
      const baseExtra = cloudStore && Array.isArray(cloudStore.extra_quotes) ? cloudStore.extra_quotes : local.extra_quotes;

      const cloudAny = cloudStore as any;
      const merged: LocalStore = {
        ...local,
        ...(cloudStore && Array.isArray(cloudStore.clients) ? { clients: cloudStore.clients } : {}),
        ...(cloudStore && Array.isArray(cloudStore.quotes) ? { quotes: cloudStore.quotes } : {}),
        ...(cloudStore && Array.isArray(cloudStore.signed_contracts) ? { signed_contracts: cloudStore.signed_contracts } : {}),
        ...(cloudStore && Array.isArray(cloudStore.wedding_diaries) ? { wedding_diaries: cloudStore.wedding_diaries } : {}),
        ...(cloudStore && Array.isArray(cloudStore.quote_changes) ? { quote_changes: cloudStore.quote_changes } : {}),
        ...(cloudStore && Array.isArray(cloudStore.blog_posts) ? { blog_posts: cloudStore.blog_posts } : {}),
        ...(cloudStore && Array.isArray(cloudStore.payments) ? { payments: cloudStore.payments } : {}),
        ...(cloudStore && Array.isArray(cloudStore.appointments) ? { appointments: cloudStore.appointments } : {}),
        ...(cloudStore && Array.isArray(cloudStore.service_tickets) ? { service_tickets: cloudStore.service_tickets } : {}),
        ...(cloudStore && Array.isArray(cloudStore.extra_quotes) ? { extra_quotes: cloudStore.extra_quotes } : {}),
        ...(cloudStore && Array.isArray(cloudStore.final_contracts) ? { final_contracts: cloudStore.final_contracts } : {}),
        ...(cloudAny && Array.isArray(cloudAny.project_builder_sessions)
          ? { project_builder_sessions: cloudAny.project_builder_sessions }
          : {}),
        ...(cloudAny && Array.isArray(cloudAny.ticket_orders) ? { ticket_orders: cloudAny.ticket_orders } : {}),
        ...(cloudAny && Array.isArray(cloudAny.email_outbox) ? { email_outbox: cloudAny.email_outbox } : {}),
        ...(cloudAny && cloudAny.email_suppressions && typeof cloudAny.email_suppressions === "object"
          ? { email_suppressions: cloudAny.email_suppressions }
          : {}),
        ...(cloudAny && cloudAny.coccola_custom_texts && typeof cloudAny.coccola_custom_texts === "object"
          ? { coccola_custom_texts: cloudAny.coccola_custom_texts }
          : {}),
        ...(cloudAny && cloudAny.coccola_logs && typeof cloudAny.coccola_logs === "object"
          ? { coccola_logs: cloudAny.coccola_logs }
          : {}),
        ...(cloudAny && cloudAny.openday_stats && typeof cloudAny.openday_stats === "object"
          ? { openday_stats: cloudAny.openday_stats }
          : {}),
        ...(cloudAny && cloudAny.google_calendar_auth && typeof cloudAny.google_calendar_auth === "object"
          ? { google_calendar_auth: cloudAny.google_calendar_auth }
          : {}),
        ...(cloudAny && cloudAny.google_calendar_sync_links && typeof cloudAny.google_calendar_sync_links === "object"
          ? { google_calendar_sync_links: cloudAny.google_calendar_sync_links }
          : {}),
        ...(cloudAny && Array.isArray(cloudAny.google_calendar_anomalies)
          ? { google_calendar_anomalies: cloudAny.google_calendar_anomalies }
          : {}),
        ...(Array.isArray(sbAppointments) && sbAppointments.length > 0
          ? { appointments: mergePreservingDemo(sbAppointments, baseAppts) }
          : {}),
        ...(Array.isArray(sbPayments) && sbPayments.length > 0
          ? { payments: mergePreservingDemo(sbPayments, basePayments) }
          : {}),
        ...(Array.isArray(sbTickets) && sbTickets.length > 0
          ? { service_tickets: mergePreservingDemo(sbTickets, baseTickets) }
          : {}),
        ...(Array.isArray(sbExtraQuotes) && sbExtraQuotes.length > 0
          ? { extra_quotes: mergePreservingDemo(sbExtraQuotes, baseExtra) }
          : {}),
      };
      saveStore(merged);
      if (isFullScope) lastHydratedAt = Date.now();
    } catch (err: any) {
      console.warn("[cloudStoreSync] Avviso idratazione cloud:", err?.message || err);
    } finally {
      hydrateInFlight = null;
    }
  })();

  return hydrateInFlight;
}

/**
 * Fonde in modo non-distruttivo lo snapshot cifrato R2 con lo store locale di un'istanza cold.
 * Preserva integralmente tutte le collezioni (clienti, preventivi, contratti firmati, diari,
 * appuntamenti, pagamenti, ticket, extra, outbox/suppression, sync links, auth GCal).
 */
export function mergeColdStoreWithCloud(
  cloudStore: Partial<LocalStore>,
  localStore: LocalStore,
  options?: { authoritativeDemoState?: boolean }
): LocalStore {
  const mergeById = <T = any>(cloudArr: T[] = [], localArr: T[] = []): T[] => {
    const byId = new Map<string, T>();
    const cloudAnon: T[] = [];
    for (const item of Array.isArray(cloudArr) ? cloudArr : []) {
      if (!item) continue;
      if (options?.authoritativeDemoState && isDemoEntity(item)) continue;
      const id = String((item as any)?.id || (item as any)?.quote_id || "").trim();
      if (id) byId.set(id, item);
      else cloudAnon.push(item);
    }
    const localAnon: T[] = [];
    for (const item of Array.isArray(localArr) ? localArr : []) {
      if (!item) continue;
      const id = String((item as any)?.id || (item as any)?.quote_id || "").trim();
      if (id) byId.set(id, item);
      else localAnon.push(item);
    }
    return [...Array.from(byId.values()), ...cloudAnon, ...localAnon];
  };

  const mergeRecordMap = <T extends Record<string, any>>(
    cloudMap: T | undefined,
    localMap: T | undefined
  ): T | undefined => {
    const c = cloudMap && typeof cloudMap === "object" ? cloudMap : undefined;
    const l = localMap && typeof localMap === "object" ? localMap : undefined;
    if (!c && !l) return undefined;
    return { ...(c || {}), ...(l || {}) } as T;
  };

  const cloudAny = cloudStore as any;
  const localAny = localStore as any;

  const cloudOd = cloudAny?.openday_stats && typeof cloudAny.openday_stats === "object"
    ? cloudAny.openday_stats
    : undefined;
  const localOd = localAny?.openday_stats && typeof localAny.openday_stats === "object"
    ? localAny.openday_stats
    : undefined;
  let mergedOpendayStats: any = undefined;
  if (cloudOd || localOd) {
    const cloudScans = Array.isArray(cloudOd?.scans_history) ? cloudOd.scans_history : [];
    const localScans = Array.isArray(localOd?.scans_history) ? localOd.scans_history : [];
    const seenScans = new Map<string, any>();
    for (const s of [...cloudScans, ...localScans]) {
      if (!s) continue;
      const key =
        String(s.id || "") ||
        `${s.timestamp || ""}|${s.device_id || s.ip_hash || s.userAgent || ""}` ||
        JSON.stringify(s);
      seenScans.set(key, s);
    }
    const mergedScans = Array.from(seenScans.values());
    mergedOpendayStats = {
      ...(cloudOd || {}),
      ...(localOd || {}),
      total_scans: Math.max(
        Number(cloudOd?.total_scans || 0),
        Number(localOd?.total_scans || 0),
        mergedScans.length
      ),
      unique_devices: Math.max(
        Number(cloudOd?.unique_devices || 0),
        Number(localOd?.unique_devices || 0)
      ),
      ...(mergedScans.length > 0 ? { scans_history: mergedScans } : {}),
    };
  }

  const mergeNestedObjectMap = (
    cloudMap: Record<string, Record<string, any>> | undefined,
    localMap: Record<string, Record<string, any>> | undefined
  ) => {
    const c = cloudMap && typeof cloudMap === "object" ? cloudMap : undefined;
    const l = localMap && typeof localMap === "object" ? localMap : undefined;
    if (!c && !l) return undefined;
    const out: Record<string, Record<string, any>> = {};
    for (const k of new Set([...Object.keys(c || {}), ...Object.keys(l || {})])) {
      out[k] = { ...(c?.[k] || {}), ...(l?.[k] || {}) };
    }
    return out;
  };

  const mergeNestedArrayMap = (
    cloudMap: Record<string, any[]> | undefined,
    localMap: Record<string, any[]> | undefined
  ) => {
    const c = cloudMap && typeof cloudMap === "object" ? cloudMap : undefined;
    const l = localMap && typeof localMap === "object" ? localMap : undefined;
    if (!c && !l) return undefined;
    const out: Record<string, any[]> = {};
    for (const k of new Set([...Object.keys(c || {}), ...Object.keys(l || {})])) {
      out[k] = mergeById(c?.[k], l?.[k]);
    }
    return out;
  };

  const mergedGcalAuth =
    localAny?.google_calendar_auth?.connected
      ? localAny.google_calendar_auth
      : cloudAny?.google_calendar_auth?.connected
        ? cloudAny.google_calendar_auth
        : localAny?.google_calendar_auth || cloudAny?.google_calendar_auth;

  const mergedSuppressions = mergeRecordMap(cloudAny?.email_suppressions, localAny?.email_suppressions);
  const mergedSyncLinks = mergeRecordMap(
    cloudAny?.google_calendar_sync_links,
    localAny?.google_calendar_sync_links
  );
  const mergedCoccolaTexts = mergeNestedObjectMap(
    cloudAny?.coccola_custom_texts,
    localAny?.coccola_custom_texts
  );
  const mergedCoccolaLogs = mergeNestedArrayMap(cloudAny?.coccola_logs, localAny?.coccola_logs);

  return {
    ...cloudStore,
    ...localStore,
    clients: mergeById(cloudStore.clients, localStore.clients),
    quotes: mergeById(cloudStore.quotes, localStore.quotes),
    signed_contracts: mergeById(cloudStore.signed_contracts, localStore.signed_contracts),
    final_contracts: mergeById(cloudStore.final_contracts, localStore.final_contracts),
    wedding_diaries: mergeById(cloudStore.wedding_diaries, localStore.wedding_diaries),
    quote_changes: mergeById(cloudStore.quote_changes, localStore.quote_changes),
    blog_posts: mergeById(cloudStore.blog_posts, localStore.blog_posts),
    appointments: mergeById(cloudStore.appointments, localStore.appointments),
    payments: mergeById(cloudStore.payments, localStore.payments),
    service_tickets: mergeById(cloudStore.service_tickets, localStore.service_tickets),
    extra_quotes: mergeById(cloudStore.extra_quotes, localStore.extra_quotes),
    project_builder_sessions: mergeById(
      cloudAny?.project_builder_sessions,
      localAny?.project_builder_sessions
    ),
    ticket_orders: mergeById(cloudAny?.ticket_orders, localAny?.ticket_orders),
    email_outbox: mergeById(cloudAny?.email_outbox, localAny?.email_outbox),
    google_calendar_anomalies: mergeById(
      cloudAny?.google_calendar_anomalies,
      localAny?.google_calendar_anomalies
    ),
    ...(mergedSuppressions ? { email_suppressions: mergedSuppressions } : {}),
    ...(mergedSyncLinks ? { google_calendar_sync_links: mergedSyncLinks } : {}),
    ...(mergedCoccolaTexts ? { coccola_custom_texts: mergedCoccolaTexts } : {}),
    ...(mergedCoccolaLogs ? { coccola_logs: mergedCoccolaLogs } : {}),
    ...(mergedOpendayStats ? { openday_stats: mergedOpendayStats } : {}),
    ...(mergedGcalAuth ? { google_calendar_auth: mergedGcalAuth } : {}),
  } as LocalStore;
}

/**
 * Persiste le entità relazionali su Supabase PostgreSQL EU (Source of Truth primaria)
 * e aggiorna lo snapshot di backup cifrato AES-256-GCM GDPR su Cloudflare R2.
 */
export async function persistStoreToCloud(
  storeOverride?: LocalStore,
  options?: { skipSupabase?: boolean; authoritativeDemoState?: boolean }
): Promise<{ ok: boolean; error?: string }> {
  if (isCloudSyncDisabled()) return { ok: true };
  try {
    // Su istanze cold serverless (ANCHE se viene passato storeOverride, es. emailSes o cron!)
    // legge SEMPRE prima lo snapshot R2 e fa merge completo di tutti gli array/mappe.
    // Fail-closed: se la lettura R2 fallisce (errore != NoSuchKey/404), blocca la scrittura R2
    // per impedire matematicamente qualsiasi sovrascrittura distruttiva con uno store parziale.
    let store = storeOverride || getStore();
    if (!scopeHydratedAt.r2) {
      try {
        const res = await executeR2Command<any>(
          new GetObjectCommand({ Bucket: BUCKET_NAME, Key: STORE_VAULT_KEY })
        );
        const body = await res?.Body?.transformToString?.("utf-8");
        const cloudStore = body ? decryptVaultJson<Partial<LocalStore>>(JSON.parse(body)) : null;
        if (cloudStore) {
          store = mergeColdStoreWithCloud(cloudStore, store, {
            authoritativeDemoState: options?.authoritativeDemoState,
          });
          saveStore(store);
        }
        scopeHydratedAt.r2 = Date.now();
      } catch (readErr: any) {
        const isNotFound =
          readErr?.name === "NoSuchKey" ||
          readErr?.Code === "NoSuchKey" ||
          readErr?.$metadata?.httpStatusCode === 404;
        if (!isNotFound) {
          console.error(
            "[cloudStoreSync] ABORT scrittura R2 su istanza cold: lettura preventiva fallita:",
            readErr?.message || readErr
          );
          logSyncErrorThrottled("CLOUD_SYNC_R2_COLD_READ_ABORT", readErr);
          return { ok: false, error: "r2_cold_merge_read_failed" };
        }
        scopeHydratedAt.r2 = Date.now();
      }
    }

    // 1. Scrittura Primaria su Supabase PostgreSQL EU in ordine FK-safe (clients -> quotes -> figlie)
    // Isolamento tassativo is_demo: nessuna entità demo deve mai essere scritta su Supabase PostgreSQL EU.
    if (isSupabasePrimaryEnabled() && !options?.skipSupabase) {
      try {
        const realClients = (store.clients || []).filter((c: any) => !isDemoEntity(c));
        const realQuotes = (store.quotes || []).filter((q: any) => !isDemoEntity(q));
        const realAppointments = (store.appointments || []).filter((a: any) => !isDemoEntity(a));
        const realPayments = (store.payments || []).filter((p: any) => !isDemoEntity(p));
        const realTickets = (store.service_tickets || []).filter((t: any) => !isDemoEntity(t));
        const realExtraQuotes = (store.extra_quotes || []).filter((eq: any) => !isDemoEntity(eq));

        if (realClients.length > 0) {
          await upsertClientsToSupabase(realClients);
        }
        if (realQuotes.length > 0) {
          await upsertQuotesToSupabase(realQuotes);
        }
        await Promise.all([
          realAppointments.length > 0
            ? upsertAppointmentsToSupabase(realAppointments)
            : Promise.resolve(),
          realPayments.length > 0
            ? upsertPaymentsToSupabase(realPayments)
            : Promise.resolve(),
          realTickets.length > 0
            ? upsertServiceTicketsToSupabase(realTickets)
            : Promise.resolve(),
          realExtraQuotes.length > 0
            ? upsertExtraQuotesToSupabase(realExtraQuotes)
            : Promise.resolve(),
        ]);
      } catch (sbErr: any) {
        console.warn("[cloudStoreSync] Avviso scrittura primaria Supabase:", sbErr?.message || sbErr);
        logSyncErrorThrottled("CLOUD_SYNC_SUPABASE_ERRORE", sbErr);
      }
    }

    // 2. Backup cifrato AES-256-GCM GDPR su Cloudflare R2
    // Esclude il catalogo statico pesante, gli eventi GCal (già cifrati in gcal/sync_state.enc.json)
    // e i base64 delle firme quando il documento firmato è già blindato in archivio/contratti/*.
    const {
      services_catalog: _ignoredCatalog,
      google_calendar_events: _ignoredGcalEvents,
      ...rawStore
    } = store as any;

    const stripSignatureIfVaulted = (list: any[]) =>
      Array.isArray(list)
        ? list.map((rec) => {
            if (!rec || (!rec.r2_raw_key && !rec.vault_storage)) return rec;
            const { firma_disegnata: _f1, firma_disegnata_clausole: _f2, ...compact } = rec;
            return compact;
          })
        : [];

    const lightweightStore = {
      ...rawStore,
      ...(Array.isArray(rawStore.signed_contracts)
        ? { signed_contracts: stripSignatureIfVaulted(rawStore.signed_contracts) }
        : {}),
      ...(Array.isArray(rawStore.final_contracts)
        ? { final_contracts: stripSignatureIfVaulted(rawStore.final_contracts) }
        : {}),
    };

    const envelope = encryptVaultJson({
      ...lightweightStore,
      _syncedAt: new Date().toISOString(),
    });

    await executeR2Command(
      new PutObjectCommand({
        Bucket: BUCKET_NAME,
        Key: STORE_VAULT_KEY,
        Body: JSON.stringify(envelope),
        ContentType: "application/json",
        CacheControl: "no-store",
      })
    );
    const now = Date.now();
    lastHydratedAt = now;
    scopeHydratedAt.r2 = now;
    return { ok: true };
  } catch (err: any) {
    console.warn("[cloudStoreSync] Avviso salvataggio cloud:", err?.message || err);
    logSyncErrorThrottled("CLOUD_SYNC_R2_ERRORE", err);
    return { ok: false, error: err?.message || "cloud_write_failed" };
  }
}

export function invalidateCloudStoreHydration(): void {
  lastHydratedAt = 0;
  for (const key of Object.keys(scopeHydratedAt) as CloudHydrateScope[]) {
    delete scopeHydratedAt[key];
  }
}
