import { GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { BUCKET_NAME, executeR2Command } from "./r2";
import { encryptVaultJson, decryptVaultJson } from "./gcalCloudStore";
import { getStore, saveStore, type LocalStore } from "./localDb";

const STORE_VAULT_KEY = "store/data_store.enc.json";
const HYDRATE_TTL_MS = 30_000;

let lastHydratedAt = 0;
let hydrateInFlight: Promise<void> | null = null;

function isCloudSyncDisabled(): boolean {
  return process.env.TDA_LOCAL_ONLY === "1" || process.env.NODE_ENV === "test";
}

/**
 * Idrata lo store applicativo (appuntamenti, preventivi, pagamenti, ticket, blog,
 * extra_quotes, planner_notes) dal vault cifrato AES-256-GCM su Cloudflare R2.
 * Su Vercel serverless previene la perdita dati ai cold start di `/tmp/data_store.json`
 * con egress 0€ (zero consumo sulla quota 5 GB di Supabase).
 */
export async function hydrateStoreFromCloud(options?: { force?: boolean }): Promise<void> {
  if (isCloudSyncDisabled()) return;
  const now = Date.now();
  if (!options?.force && now - lastHydratedAt < HYDRATE_TTL_MS) return;
  if (hydrateInFlight) return hydrateInFlight;

  hydrateInFlight = (async () => {
    try {
      const res = await executeR2Command<any>(
        new GetObjectCommand({
          Bucket: BUCKET_NAME,
          Key: STORE_VAULT_KEY,
        })
      );
      const body = await res?.Body?.transformToString?.("utf-8");
      if (!body) {
        lastHydratedAt = Date.now();
        return;
      }
      const cloudStore = decryptVaultJson<Partial<LocalStore>>(JSON.parse(body));
      if (!cloudStore || typeof cloudStore !== "object") {
        lastHydratedAt = Date.now();
        return;
      }

      const local = getStore();
      const merged: LocalStore = {
        ...local,
        ...(Array.isArray(cloudStore.clients) ? { clients: cloudStore.clients } : {}),
        ...(Array.isArray(cloudStore.quotes) ? { quotes: cloudStore.quotes } : {}),
        ...(Array.isArray(cloudStore.signed_contracts) ? { signed_contracts: cloudStore.signed_contracts } : {}),
        ...(Array.isArray(cloudStore.wedding_diaries) ? { wedding_diaries: cloudStore.wedding_diaries } : {}),
        ...(Array.isArray(cloudStore.quote_changes) ? { quote_changes: cloudStore.quote_changes } : {}),
        ...(Array.isArray(cloudStore.blog_posts) ? { blog_posts: cloudStore.blog_posts } : {}),
        ...(Array.isArray(cloudStore.payments) ? { payments: cloudStore.payments } : {}),
        ...(Array.isArray(cloudStore.appointments) ? { appointments: cloudStore.appointments } : {}),
        ...(Array.isArray(cloudStore.service_tickets) ? { service_tickets: cloudStore.service_tickets } : {}),
        ...(Array.isArray(cloudStore.extra_quotes) ? { extra_quotes: cloudStore.extra_quotes } : {}),
        ...(Array.isArray(cloudStore.final_contracts) ? { final_contracts: cloudStore.final_contracts } : {}),
      };
      saveStore(merged);
      lastHydratedAt = Date.now();
    } catch (err: any) {
      if (err?.name === "NoSuchKey" || err?.Code === "NoSuchKey" || err?.$metadata?.httpStatusCode === 404) {
        lastHydratedAt = Date.now();
        return;
      }
      console.warn("[cloudStoreSync] Avviso idratazione R2:", err?.message || err);
    } finally {
      hydrateInFlight = null;
    }
  })();

  return hydrateInFlight;
}

/**
 * Persiste uno snapshot completo e cifrato AES-256-GCM dello store su Cloudflare R2
 * (`store/data_store.enc.json`), garantendo persistenza GDPR su Vercel senza consumo egress Supabase.
 */
export async function persistStoreToCloud(storeOverride?: LocalStore): Promise<{ ok: boolean; error?: string }> {
  if (isCloudSyncDisabled()) return { ok: true };
  try {
    const store = storeOverride || getStore();
    // Esclude il catalogo statico pesante e gli eventi GCal (già cifrati in gcal/sync_state.enc.json)
    // per mantenere il payload ultra-snello e rapido.
    const {
      services_catalog: _ignoredCatalog,
      google_calendar_events: _ignoredGcalEvents,
      ...lightweightStore
    } = store as any;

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
    lastHydratedAt = Date.now();
    return { ok: true };
  } catch (err: any) {
    console.warn("[cloudStoreSync] Avviso salvataggio cifrato R2:", err?.message || err);
    return { ok: false, error: err?.message || "r2_write_failed" };
  }
}

export function invalidateCloudStoreHydration(): void {
  lastHydratedAt = 0;
}
