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

const STORE_VAULT_KEY = "store/data_store.enc.json";
const HYDRATE_TTL_MS = 120_000;
const ERROR_LOG_THROTTLE_MS = 10 * 60_000;

let lastHydratedAt = 0;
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
export async function hydrateStoreFromCloud(options?: { force?: boolean }): Promise<void> {
  if (isCloudSyncDisabled()) return;
  const now = Date.now();
  if (!options?.force && now - lastHydratedAt < HYDRATE_TTL_MS) return;
  if (hydrateInFlight) return hydrateInFlight;

  hydrateInFlight = (async () => {
    try {
      // 1. Legge backup cifrato R2 (contratti firmati, blog, diari, fallback pre-migrazione)
      let cloudStore: Partial<LocalStore> | null = null;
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
      } catch (err: any) {
        if (!(err?.name === "NoSuchKey" || err?.Code === "NoSuchKey" || err?.$metadata?.httpStatusCode === 404)) {
          console.warn("[cloudStoreSync] Avviso idratazione R2:", err?.message || err);
        }
      }

      // 2. Legge tabelle operative primarie da Supabase PostgreSQL EU (se attive)
      let sbAppointments = null;
      let sbPayments = null;
      let sbTickets = null;
      let sbExtraQuotes = null;

      if (isSupabasePrimaryEnabled()) {
        [sbAppointments, sbPayments, sbTickets, sbExtraQuotes] = await Promise.all([
          fetchAllAppointmentsFromSupabase().catch(() => null),
          fetchAllPaymentsFromSupabase().catch(() => null),
          fetchAllServiceTicketsFromSupabase().catch(() => null),
          fetchAllExtraQuotesFromSupabase().catch(() => null),
        ]);
      }

      const local = getStore();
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
        // Supabase EU prevale sempre sulle collezioni relazionali quando la tabella dedicata è attiva
        ...(Array.isArray(sbAppointments) && sbAppointments.length > 0 ? { appointments: sbAppointments } : {}),
        ...(Array.isArray(sbPayments) && sbPayments.length > 0 ? { payments: sbPayments } : {}),
        ...(Array.isArray(sbTickets) && sbTickets.length > 0 ? { service_tickets: sbTickets } : {}),
        ...(Array.isArray(sbExtraQuotes) && sbExtraQuotes.length > 0 ? { extra_quotes: sbExtraQuotes } : {}),
      };
      saveStore(merged);
      lastHydratedAt = Date.now();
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
export async function persistStoreToCloud(storeOverride?: LocalStore): Promise<{ ok: boolean; error?: string }> {
  if (isCloudSyncDisabled()) return { ok: true };
  try {
    const store = storeOverride || getStore();

    // 1. Scrittura Primaria su Supabase PostgreSQL EU in ordine FK-safe (clients -> quotes -> figlie)
    if (isSupabasePrimaryEnabled()) {
      try {
        if (Array.isArray(store.clients) && store.clients.length > 0) {
          await upsertClientsToSupabase(store.clients);
        }
        if (Array.isArray(store.quotes) && store.quotes.length > 0) {
          await upsertQuotesToSupabase(store.quotes);
        }
        await Promise.all([
          Array.isArray(store.appointments) && store.appointments.length > 0
            ? upsertAppointmentsToSupabase(store.appointments)
            : Promise.resolve(),
          Array.isArray(store.payments) && store.payments.length > 0
            ? upsertPaymentsToSupabase(store.payments)
            : Promise.resolve(),
          Array.isArray(store.service_tickets) && store.service_tickets.length > 0
            ? upsertServiceTicketsToSupabase(store.service_tickets)
            : Promise.resolve(),
          Array.isArray(store.extra_quotes) && store.extra_quotes.length > 0
            ? upsertExtraQuotesToSupabase(store.extra_quotes)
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
    lastHydratedAt = Date.now();
    return { ok: true };
  } catch (err: any) {
    console.warn("[cloudStoreSync] Avviso salvataggio cloud:", err?.message || err);
    logSyncErrorThrottled("CLOUD_SYNC_R2_ERRORE", err);
    return { ok: false, error: err?.message || "cloud_write_failed" };
  }
}

export function invalidateCloudStoreHydration(): void {
  lastHydratedAt = 0;
}
