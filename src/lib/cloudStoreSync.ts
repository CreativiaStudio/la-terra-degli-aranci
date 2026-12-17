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
 * Persiste le entità relazionali su Supabase PostgreSQL EU (Source of Truth primaria)
 * e aggiorna lo snapshot di backup cifrato AES-256-GCM GDPR su Cloudflare R2.
 */
export async function persistStoreToCloud(
  storeOverride?: LocalStore,
  options?: { skipSupabase?: boolean; authoritativeDemoState?: boolean }
): Promise<{ ok: boolean; error?: string }> {
  if (isCloudSyncDisabled()) return { ok: true };
  try {
    // Su istanze cold serverless evita che persistStoreToCloud sovrascriva lo snapshot R2
    // prima che i contratti/diari/modifiche siano stati idratati dal vault.
    let store = storeOverride || getStore();
    if (!storeOverride && !scopeHydratedAt.r2) {
      try {
        const res = await executeR2Command<any>(
          new GetObjectCommand({ Bucket: BUCKET_NAME, Key: STORE_VAULT_KEY })
        );
        const body = await res?.Body?.transformToString?.("utf-8");
        const cloudStore = body ? decryptVaultJson<Partial<LocalStore>>(JSON.parse(body)) : null;
        if (cloudStore) {
          const mergeById = (cloudArr: any[] = [], localArr: any[] = []) => {
            const byId = new Map<string, any>();
            for (const item of cloudArr) {
              if (options?.authoritativeDemoState && isDemoEntity(item)) continue;
              if (item?.id) byId.set(String(item.id), item);
            }
            const anon: any[] = [];
            for (const item of localArr) {
              if (item?.id) byId.set(String(item.id), item);
              else if (item) anon.push(item);
            }
            return [...Array.from(byId.values()), ...anon];
          };
          store = {
            ...store,
            clients: mergeById(cloudStore.clients, store.clients),
            quotes: mergeById(cloudStore.quotes, store.quotes),
            signed_contracts: mergeById(cloudStore.signed_contracts, store.signed_contracts),
            wedding_diaries: mergeById(cloudStore.wedding_diaries, store.wedding_diaries),
            quote_changes: mergeById(cloudStore.quote_changes, store.quote_changes),
            blog_posts: mergeById(cloudStore.blog_posts, store.blog_posts),
            service_tickets: mergeById(cloudStore.service_tickets, store.service_tickets),
            final_contracts: mergeById(cloudStore.final_contracts, store.final_contracts),
          };
          saveStore(store);
        }
        scopeHydratedAt.r2 = Date.now();
      } catch {
        // se R2 assente o vuoto, prosegue con lo store corrente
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
