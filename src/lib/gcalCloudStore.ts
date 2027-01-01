import crypto from "crypto";
import { GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { BUCKET_NAME, executeR2Command } from "./r2";
import {
  getGoogleCalendarAuthLocal,
  saveGoogleCalendarAuthLocal,
  getGoogleCalendarEventsLocal,
  saveGoogleCalendarEventsLocal,
  getStore,
  saveStore,
  type GoogleCalendarAuth,
  type GoogleCalendarEvent,
} from "./localDb";
import {
  fetchAllClientsFromSupabase,
  isSupabasePrimaryEnabled,
  readGCalStateFromSupabase,
  syncGCalStateToSupabase,
} from "./supabaseDb";

const GCAL_AUTH_KEY = "gcal/auth.enc.json";
const GCAL_STATE_KEY = "gcal/sync_state.enc.json";

export interface GCalSyncLink {
  entityType: "option" | "option_deadline" | "option_slot" | "contract" | "appointment";
  entityId: string;
  calendarId: string;
  gcalEventId: string;
  lastHash: string;
  lastSyncedAt: string;
  lastGcalUpdated?: string;
  summary?: string;
  start?: string;
  /** true se Roberto ha rinominato uno slot opzione su GCal in un evento confermato reale: evita respawn "OPZIONE ..." e segna l'opzione come convertita. */
  promotedToRealEvent?: boolean;
}

export interface GCalSyncAnomaly {
  id: string;
  entityType: "option" | "option_deadline" | "option_slot" | "contract" | "appointment";
  entityId: string;
  gcalEventId: string;
  calendarId: string;
  summary: string;
  eventDate?: string;
  detectedAt: string;
  reason: "deleted_on_gcal" | "sync_error";
  dismissed?: boolean;
}

export type PostVisitOutcome =
  | "da_valutare"
  | "opzionato"
  | "confermato"
  | "rimandato_hot"
  | "rimandato_cold";

export interface PrivacyConsentProof {
  tokenId: string;
  policyVersion: string;
  policyTextHash: string;
  coreAccepted: boolean;
  ecosystemRetention: boolean;
  acceptedAt: string;
  channel: "qr" | "whatsapp" | "email" | "link";
  ipHash?: string;
  userAgent?: string;
  clientSnapshot?: {
    tipoCliente: "privato" | "azienda";
    displayName: string;
    email?: string;
    telefono?: string;
  };
}

/**
 * Scheda Unica Editabile del Calendario (Call decisiva 23/12/2026):
 * 14 campi compilabili direttamente dal modal evento/appuntamento senza uscire
 * dal calendario verso il CRM.
 */
export interface CalendarSchedaUnica {
  nome?: string;
  cognome?: string;
  ragioneSociale?: string;
  referenteAziendale?: string;
  partner?: string;
  email?: string;
  telefono?: string;
  tipoEvento?: string;
  sottoTipoEvento?: string;
  dataEvento?: string;
  periodoIndicativo?: string;
  adulti?: number;
  bambini?: number;
  preferenzaSalaTurno?: string;
  stile?: string;
  ritoInVilla?: "si" | "no" | "da_definire";
  tipoCliente?: "privato" | "azienda";
  noteLibere?: string;
  esitoVisita?: PostVisitOutcome;
  referenteInterno?: string;
  questionarioNote?: string;
  consensoEcosistema?: boolean;
  privacyConsent?: PrivacyConsentProof;
  updatedAt?: string;
  updatedBy?: string;
}

export interface ManualEventOverride {
  entityId: string;
  entityType?: "quote" | "appointment";
  gcalId?: string;
  clientId?: string;
  sottoTipoEvento?: string;
  tipoEvento?: "wedding" | "eventi" | "privato";
  schedaUnica?: CalendarSchedaUnica;
  updatedAt: string;
  updatedBy?: string;
}

export interface GCalCloudSyncState {
  version: 1;
  updatedAt: string;
  events: GoogleCalendarEvent[];
  clients: any[];
  syncLinks: Record<string, GCalSyncLink>;
  anomalies: GCalSyncAnomaly[];
  syncWindowMinIso?: string;
  syncTokens?: Record<string, string>;
  syncCursors?: Record<string, string>;
  crystallizedBeforeDate?: string;
  manualOverrides?: Record<string, ManualEventOverride>;
}

export interface EncryptedVaultEnvelope {
  v: 1;
  alg: "aes-256-gcm";
  iv: string;
  tag: string;
  ct: string;
}

class AsyncMutex {
  private queue: Promise<void> = Promise.resolve();

  async runExclusive<T>(fn: () => Promise<T>): Promise<T> {
    let release!: () => void;
    const waitPromise = new Promise<void>((resolve) => {
      release = resolve;
    });
    const currentQueue = this.queue;
    this.queue = currentQueue.then(() => waitPromise, () => waitPromise);
    await currentQueue;
    try {
      return await fn();
    } finally {
      release();
    }
  }
}

const authMutex = new AsyncMutex();
const stateMutex = new AsyncMutex();

function isLocalOnlyMode(): boolean {
  return process.env.TDA_GCAL_LOCAL_ONLY === "1" || process.env.NODE_ENV === "test";
}

export function deriveVaultKey(): Buffer {
  const secret =
    process.env.GOOGLE_TOKEN_ENCRYPTION_KEY ||
    process.env.GOOGLE_CLIENT_SECRET ||
    process.env.MAGIC_SECRET ||
    "tda_local_dev_vault_key_2026";
  return crypto.scryptSync(secret, "tda-gcal-vault-v1", 32);
}

/** Cifra un payload JSON con AES-256-GCM prima di salvarlo su storage cloud. */
export function encryptVaultJson(payload: unknown): EncryptedVaultEnvelope {
  const key = deriveVaultKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const plaintext = Buffer.from(JSON.stringify(payload), "utf8");
  const ct = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    v: 1,
    alg: "aes-256-gcm",
    iv: iv.toString("base64"),
    tag: tag.toString("base64"),
    ct: ct.toString("base64"),
  };
}

/** Decifra un payload AES-256-GCM verificando il tag di autenticazione. */
export function decryptVaultJson<T = unknown>(envelope: unknown): T {
  if (!envelope || typeof envelope !== "object") {
    throw new Error("Envelope cifrato non valido.");
  }
  const env = envelope as Partial<EncryptedVaultEnvelope>;
  if (env.v !== 1 || env.alg !== "aes-256-gcm" || !env.iv || !env.tag || !env.ct) {
    throw new Error("Intestazione envelope AES-256-GCM non valida.");
  }
  const key = deriveVaultKey();
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    key,
    Buffer.from(env.iv, "base64")
  );
  decipher.setAuthTag(Buffer.from(env.tag, "base64"));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(env.ct, "base64")),
    decipher.final(),
  ]);
  return JSON.parse(decrypted.toString("utf8")) as T;
}

async function executeR2WithRetry<T = any>(command: any, retries: number = 3): Promise<T> {
  let lastErr: any;
  for (let i = 0; i < retries; i++) {
    try {
      return await executeR2Command<T>(command);
    } catch (err: any) {
      lastErr = err;
      if (err?.name === "NoSuchKey" || err?.Code === "NoSuchKey" || err?.$metadata?.httpStatusCode === 404) {
        throw err;
      }
      if (i < retries - 1) {
        await new Promise((r) => setTimeout(r, (i + 1) * 80));
      }
    }
  }
  throw lastErr;
}

async function readEncryptedFromR2<T>(key: string): Promise<T | null> {
  try {
    const res = await executeR2WithRetry<any>(
      new GetObjectCommand({
        Bucket: BUCKET_NAME,
        Key: key,
      })
    );
    const body = await res?.Body?.transformToString?.("utf-8");
    if (!body) return null;
    const envelope = JSON.parse(body);
    return decryptVaultJson<T>(envelope);
  } catch (err: any) {
    if (err?.name === "NoSuchKey" || err?.Code === "NoSuchKey" || err?.$metadata?.httpStatusCode === 404) {
      return null;
    }
    console.warn(`[gcalCloudStore] Avviso lettura ${key}:`, err?.message || err);
    return null;
  }
}

async function writeEncryptedToR2(key: string, data: unknown): Promise<void> {
  const envelope = encryptVaultJson(data);
  await executeR2WithRetry(
    new PutObjectCommand({
      Bucket: BUCKET_NAME,
      Key: key,
      Body: JSON.stringify(envelope),
      ContentType: "application/json",
      CacheControl: "no-store",
    })
  );
}

function buildStateFromLocal(): GCalCloudSyncState {
  const store = getStore();
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    events: Array.isArray(store.google_calendar_events) ? store.google_calendar_events : [],
    clients: Array.isArray(store.clients) ? store.clients : [],
    syncLinks:
      store.google_calendar_sync_links && typeof store.google_calendar_sync_links === "object"
        ? (store.google_calendar_sync_links as Record<string, GCalSyncLink>)
        : {},
    anomalies: Array.isArray(store.google_calendar_anomalies)
      ? (store.google_calendar_anomalies as GCalSyncAnomaly[])
      : [],
    manualOverrides:
      (store as any).google_calendar_manual_overrides &&
      typeof (store as any).google_calendar_manual_overrides === "object"
        ? ((store as any).google_calendar_manual_overrides as Record<string, ManualEventOverride>)
        : {},
  };
}

function mirrorStateToLocal(state: GCalCloudSyncState): void {
  saveGoogleCalendarEventsLocal(state.events || []);
  const store = getStore();
  store.google_calendar_sync_links = state.syncLinks || {};
  store.google_calendar_anomalies = state.anomalies || [];
  if (state.manualOverrides && typeof state.manualOverrides === "object") {
    (store as any).google_calendar_manual_overrides = state.manualOverrides;
  }

  // Fonde i clienti sincronizzati in cloud nello store locale senza duplicare per id.
  if (Array.isArray(state.clients) && state.clients.length > 0) {
    if (!Array.isArray(store.clients)) store.clients = [];
    const byId = new Map<string, number>();
    store.clients.forEach((c, idx) => {
      if (c?.id) byId.set(String(c.id), idx);
    });
    for (const c of state.clients) {
      if (!c?.id) continue;
      const idx = byId.get(String(c.id));
      if (idx === undefined) {
        store.clients.push(c);
        byId.set(String(c.id), store.clients.length - 1);
      } else {
        store.clients[idx] = { ...store.clients[idx], ...c };
      }
    }
  }
  saveStore(store);
}

const GCAL_CLOUD_CACHE_TTL_MS = 60_000;
let cachedGCalAuthCloud: { data: GoogleCalendarAuth; ts: number } | null = null;
let authReadInFlight: Promise<GoogleCalendarAuth> | null = null;
let cachedGCalStateCloud: { data: GCalCloudSyncState; ts: number } | null = null;
let stateReadInFlight: Promise<GCalCloudSyncState> | null = null;

/** Legge stato OAuth Google Calendar dal cloud cifrato con cache breve + deduplica chiamate concorrenti. */
export async function getGCalAuthCloud(): Promise<GoogleCalendarAuth> {
  if (isLocalOnlyMode()) {
    return getGoogleCalendarAuthLocal();
  }
  const now = Date.now();
  if (cachedGCalAuthCloud && now - cachedGCalAuthCloud.ts < GCAL_CLOUD_CACHE_TTL_MS) {
    return cachedGCalAuthCloud.data;
  }
  if (authReadInFlight) return authReadInFlight;

  authReadInFlight = (async () => {
    try {
      const cloudAuth = await readEncryptedFromR2<GoogleCalendarAuth>(GCAL_AUTH_KEY);
      if (cloudAuth && typeof cloudAuth === "object") {
        const normalized: GoogleCalendarAuth = {
          ...cloudAuth,
          connected: Boolean(cloudAuth.connected),
        };
        saveGoogleCalendarAuthLocal(normalized);
        cachedGCalAuthCloud = { data: normalized, ts: Date.now() };
        return normalized;
      }
      const fallback = getGoogleCalendarAuthLocal();
      cachedGCalAuthCloud = { data: fallback, ts: Date.now() };
      return fallback;
    } finally {
      authReadInFlight = null;
    }
  })();

  return authReadInFlight;
}

/** Salva stato e token OAuth Google Calendar in modo cifrato su R2 + cache locale. */
export async function saveGCalAuthCloud(auth: GoogleCalendarAuth): Promise<void> {
  await authMutex.runExclusive(async () => {
    const normalized: GoogleCalendarAuth = {
      ...auth,
      connected: Boolean(auth.connected),
    };
    saveGoogleCalendarAuthLocal(normalized);
    if (!isLocalOnlyMode()) {
      cachedGCalAuthCloud = { data: normalized, ts: Date.now() };
      await writeEncryptedToR2(GCAL_AUTH_KEY, normalized);
    }
  });
}

/** Disconnette e revoca in sicurezza le credenziali OAuth dal cloud e dalla cache locale. */
export async function clearGCalAuthCloud(): Promise<void> {
  await saveGCalAuthCloud({ connected: false });
}

function mergeClientsWithSupabasePrimary(r2Clients: any[], sbClients: any[]): any[] {
  if (!Array.isArray(sbClients) || sbClients.length === 0) return r2Clients || [];
  const merged = new Map<string, any>();
  for (const c of r2Clients || []) {
    if (c?.id) merged.set(String(c.id), c);
  }
  // Supabase è la Source of Truth primaria: i dati anagrafici salvati in PostgreSQL prevalgono sul backup R2
  for (const sc of sbClients) {
    if (!sc?.id) continue;
    const cid = String(sc.id);
    const prev = merged.get(cid);
    if (!prev) {
      merged.set(cid, sc);
    } else {
      const mergedTags = Array.from(
        new Set([
          ...(Array.isArray(prev.tags) ? prev.tags : []),
          ...(Array.isArray(sc.tags) ? sc.tags : []),
        ])
      );
      merged.set(cid, {
        ...prev,
        ...sc,
        tags: mergedTags,
      });
    }
  }
  return Array.from(merged.values());
}

async function readGCalSyncStateUnlocked(): Promise<GCalCloudSyncState> {
  if (isLocalOnlyMode()) {
    return buildStateFromLocal();
  }

  // 1. Source of Truth Primaria: Supabase PostgreSQL (attiva appena `gcal_events` è popolata)
  if (isSupabasePrimaryEnabled()) {
    try {
      const sbState = await readGCalStateFromSupabase();
      if (sbState && sbState.events.length > 0) {
        saveGoogleCalendarEventsLocal(sbState.events);
        return sbState;
      }
    } catch (err: any) {
      console.warn("[gcalCloudStore] Avviso lettura primaria Supabase, uso fallback backup R2:", err?.message || err);
    }
  }

  // 2. Fallback / Modalità Bridge: legge lo snapshot cifrato GDPR su R2 fondendolo con i `clients` live di Supabase
  const [cloudState, sbClients] = await Promise.all([
    readEncryptedFromR2<GCalCloudSyncState>(GCAL_STATE_KEY),
    isSupabasePrimaryEnabled() ? fetchAllClientsFromSupabase().catch(() => []) : Promise.resolve([]),
  ]);

  if (cloudState && typeof cloudState === "object") {
    const mergedClients = mergeClientsWithSupabasePrimary(
      Array.isArray(cloudState.clients) ? cloudState.clients : [],
      sbClients
    );
    const normalized: GCalCloudSyncState = {
      version: 1,
      updatedAt: cloudState.updatedAt || new Date().toISOString(),
      events: Array.isArray(cloudState.events) ? cloudState.events : [],
      clients: mergedClients,
      syncLinks:
        cloudState.syncLinks && typeof cloudState.syncLinks === "object"
          ? cloudState.syncLinks
          : {},
      anomalies: Array.isArray(cloudState.anomalies) ? cloudState.anomalies : [],
      ...(cloudState.syncWindowMinIso ? { syncWindowMinIso: cloudState.syncWindowMinIso } : {}),
      ...(cloudState.syncTokens && typeof cloudState.syncTokens === "object"
        ? { syncTokens: cloudState.syncTokens }
        : {}),
      ...(cloudState.syncCursors && typeof cloudState.syncCursors === "object"
        ? { syncCursors: cloudState.syncCursors }
        : {}),
      ...(cloudState.crystallizedBeforeDate
        ? { crystallizedBeforeDate: cloudState.crystallizedBeforeDate }
        : {}),
      ...(cloudState.manualOverrides && typeof cloudState.manualOverrides === "object"
        ? { manualOverrides: cloudState.manualOverrides }
        : {}),
    };
    saveGoogleCalendarEventsLocal(normalized.events);
    return normalized;
  }
  return buildStateFromLocal();
}

async function writeGCalSyncStateUnlocked(
  state: GCalCloudSyncState
): Promise<{ supabaseOk: boolean; supabaseErrors: string[] }> {
  const normalized: GCalCloudSyncState = {
    version: 1,
    updatedAt: new Date().toISOString(),
    events: Array.isArray(state.events) ? state.events : [],
    clients: Array.isArray(state.clients) ? state.clients : [],
    syncLinks: state.syncLinks || {},
    anomalies: Array.isArray(state.anomalies) ? state.anomalies : [],
    ...(state.syncWindowMinIso ? { syncWindowMinIso: state.syncWindowMinIso } : {}),
    ...(state.syncTokens && typeof state.syncTokens === "object" ? { syncTokens: state.syncTokens } : {}),
    ...(state.syncCursors && typeof state.syncCursors === "object"
      ? { syncCursors: state.syncCursors }
      : {}),
    ...(state.crystallizedBeforeDate ? { crystallizedBeforeDate: state.crystallizedBeforeDate } : {}),
    ...(state.manualOverrides && typeof state.manualOverrides === "object"
      ? { manualOverrides: state.manualOverrides }
      : {}),
  };
  let supabaseOk = true;
  let supabaseErrors: string[] = [];
  mirrorStateToLocal(normalized);
  if (!isLocalOnlyMode()) {
    // 1+2. Scrittura Primaria ACID su Supabase PostgreSQL EU + Backup cifrato AES-256-GCM R2 in parallelo
    const supabaseTask = isSupabasePrimaryEnabled()
      ? (async () => {
          try {
            const sbReport = await syncGCalStateToSupabase(normalized);
            supabaseOk = Boolean(sbReport.ok);
            supabaseErrors = Array.isArray(sbReport.errors) ? [...sbReport.errors] : [];
            if (!sbReport.ok && sbReport.errors.length > 0) {
              const snippet = sbReport.errors.slice(0, 3).join(" | ");
              console.warn("[gcalCloudStore] Avvisi parziali sync Supabase:", snippet);
              void import("./blackbox")
                .then(({ logError }) =>
                  logError(
                    "EVENTI",
                    "Google Calendar Sync",
                    "GCAL_SUPABASE_SYNC_PARZIALE",
                    new Error(snippet),
                    { errorsCount: sbReport.errors.length }
                  )
                )
                .catch(() => undefined);
            }
          } catch (err: any) {
            supabaseOk = false;
            supabaseErrors = [err?.message || "errore_sync_supabase"];
            console.warn("[gcalCloudStore] Avviso scrittura primaria Supabase:", err?.message || err);
            void import("./blackbox")
              .then(({ logError }) =>
                logError("EVENTI", "Google Calendar Sync", "GCAL_SUPABASE_SYNC_ERRORE", err)
              )
              .catch(() => undefined);
          }
        })()
      : Promise.resolve();

    const [, r2Outcome] = await Promise.allSettled([
      supabaseTask,
      writeEncryptedToR2(GCAL_STATE_KEY, normalized),
    ]);
    if (r2Outcome.status === "rejected") {
      throw r2Outcome.reason;
    }
    cachedGCalStateCloud = { data: normalized, ts: Date.now() };
  }
  return { supabaseOk, supabaseErrors };
}

/** Legge stato di sincronizzazione Google Calendar (eventi, clienti, link, anomalie) con cache 60s + deduplica concorrente. */
export async function getGCalSyncStateCloud(): Promise<GCalCloudSyncState> {
  if (isLocalOnlyMode()) {
    return readGCalSyncStateUnlocked();
  }
  const now = Date.now();
  if (cachedGCalStateCloud && now - cachedGCalStateCloud.ts < GCAL_CLOUD_CACHE_TTL_MS) {
    return cachedGCalStateCloud.data;
  }
  if (stateReadInFlight) return stateReadInFlight;

  stateReadInFlight = (async () => {
    try {
      const state = await readGCalSyncStateUnlocked();
      cachedGCalStateCloud = { data: state, ts: Date.now() };
      return state;
    } finally {
      stateReadInFlight = null;
    }
  })();

  return stateReadInFlight;
}

/** Persiste lo stato completo della sincronizzazione su R2 cifrato + cache locale. */
export async function saveGCalSyncStateCloud(state: GCalCloudSyncState): Promise<void> {
  await stateMutex.runExclusive(async () => {
    cachedGCalStateCloud = null;
    await writeGCalSyncStateUnlocked(state);
  });
}

/** Esegue una mutazione atomica protetta da mutex sullo stato cloud, esponendo anche l'esito Supabase ACID. */
export async function mutateGCalSyncStateCloudWithReport<T>(
  fn: (state: GCalCloudSyncState) => Promise<T> | T
): Promise<{ result: T; supabaseOk: boolean; supabaseErrors: string[] }> {
  return stateMutex.runExclusive(async () => {
    cachedGCalStateCloud = null;
    const state = await readGCalSyncStateUnlocked();
    const result = await fn(state);
    const report = await writeGCalSyncStateUnlocked(state);
    return { result, supabaseOk: report.supabaseOk, supabaseErrors: report.supabaseErrors };
  });
}

/** Esegue una mutazione atomica protetta da mutex sullo stato cloud di sincronizzazione. */
export async function mutateGCalSyncStateCloud<T>(
  fn: (state: GCalCloudSyncState) => Promise<T> | T
): Promise<T> {
  const out = await mutateGCalSyncStateCloudWithReport(fn);
  return out.result;
}

/**
 * Aggiorna in modo incrementale lo specchio locale e il backup cifrato R2 (`gcal/sync_state.enc.json`, $0 egress)
 * applicando solo il delta di eventi/clienti/cancellazioni già persistiti su Supabase, senza riscaricare tabelle.
 */
export async function patchGCalStateMirrorLocalAndR2(delta: {
  upsertedEvents: GoogleCalendarEvent[];
  upsertedClients: any[];
  deletedGcalIds: string[];
  syncLinks?: Record<string, GCalSyncLink>;
  anomalies?: GCalSyncAnomaly[];
  syncTokens?: Record<string, string>;
  syncCursors?: Record<string, string>;
  crystallizedBeforeDate?: string;
}): Promise<GCalCloudSyncState> {
  return stateMutex.runExclusive(async () => {
    const baseState = cachedGCalStateCloud?.data
      ? { ...cachedGCalStateCloud.data }
      : isLocalOnlyMode()
        ? buildStateFromLocal()
        : (await readEncryptedFromR2<GCalCloudSyncState>(GCAL_STATE_KEY)) || buildStateFromLocal();

    const deletedSet = new Set(
      (delta.deletedGcalIds || []).map((id) => String(id || "").trim()).filter(Boolean)
    );

    const eventsMap = new Map<string, GoogleCalendarEvent>();
    for (const ev of baseState.events || []) {
      if (!ev) continue;
      const gid = String(ev.gcal_id || ev.id || "").trim();
      if (gid) eventsMap.set(gid, ev);
    }
    for (const ev of delta.upsertedEvents || []) {
      if (!ev) continue;
      const gid = String(ev.gcal_id || ev.id || "").trim();
      if (gid) eventsMap.set(gid, ev);
    }
    for (const delId of deletedSet) {
      eventsMap.delete(delId);
    }

    const clientsMap = new Map<string, any>();
    for (const c of baseState.clients || []) {
      if (c?.id) clientsMap.set(String(c.id), c);
    }
    for (const c of delta.upsertedClients || []) {
      if (!c?.id) continue;
      const prev = clientsMap.get(String(c.id));
      clientsMap.set(String(c.id), prev ? { ...prev, ...c } : c);
    }

    const nextState: GCalCloudSyncState = {
      version: 1,
      updatedAt: new Date().toISOString(),
      events: Array.from(eventsMap.values()).sort((a, b) =>
        String(a.start || "").localeCompare(String(b.start || ""))
      ),
      clients: Array.from(clientsMap.values()),
      syncLinks: delta.syncLinks || baseState.syncLinks || {},
      anomalies: delta.anomalies || baseState.anomalies || [],
      ...(baseState.syncWindowMinIso ? { syncWindowMinIso: baseState.syncWindowMinIso } : {}),
      ...(delta.syncTokens || baseState.syncTokens
        ? { syncTokens: { ...(baseState.syncTokens || {}), ...(delta.syncTokens || {}) } }
        : {}),
      ...(delta.syncCursors || baseState.syncCursors
        ? { syncCursors: { ...(baseState.syncCursors || {}), ...(delta.syncCursors || {}) } }
        : {}),
      ...(delta.crystallizedBeforeDate || baseState.crystallizedBeforeDate
        ? { crystallizedBeforeDate: delta.crystallizedBeforeDate || baseState.crystallizedBeforeDate }
        : {}),
      ...(baseState.manualOverrides ? { manualOverrides: baseState.manualOverrides } : {}),
    };

    mirrorStateToLocal(nextState);
    if (!isLocalOnlyMode()) {
      await writeEncryptedToR2(GCAL_STATE_KEY, nextState).catch(() => undefined);
    }
    cachedGCalStateCloud = { data: nextState, ts: Date.now() };
    return nextState;
  });
}

/** Verifica leggera della raggiungibilità del bucket cloud R2 per i diagnostici admin. */
export async function checkGCalCloudStorageHealth(): Promise<{ ok: boolean; error?: string }> {
  if (isLocalOnlyMode()) {
    return { ok: true };
  }
  try {
    await executeR2WithRetry(
      new GetObjectCommand({ Bucket: BUCKET_NAME, Key: GCAL_AUTH_KEY }),
      2
    );
    return { ok: true };
  } catch (err: any) {
    if (err?.name === "NoSuchKey" || err?.Code === "NoSuchKey" || err?.$metadata?.httpStatusCode === 404) {
      return { ok: true };
    }
    return { ok: false, error: err?.message || "Errore connessione R2" };
  }
}
