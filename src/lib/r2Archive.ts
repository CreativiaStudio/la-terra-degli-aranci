/**
 * r2Archive.ts — Cartella di Archiviazione Permanente su Cloudflare R2 (`archivio/`).
 *
 * Mantiene uno storico permanente su R2 organizzato in singoli file mensili (`YYYY_MM.json`)
 * dentro tre sotto-cartelle pulite, evitando proliferazione di piccoli file e consentendo
 * al database PostgreSQL / store attivo di ripulirsi ogni 60 giorni senza perdere nulla:
 *  - `archivio/scatola_nera/YYYY_MM.json`: tutte le attività ed errori della Scatola Nera.
 *  - `archivio/notifiche/YYYY_MM.json`: storico delle notifiche direzionali (rate, opzioni, contratti, ticket, diary, open day).
 *  - `archivio/dispatch_log/YYYY_MM.json`: storico invii WhatsApp Meta / Webhook n8n / simulati.
 */

import { GetObjectCommand, ListObjectsV2Command, PutObjectCommand } from "@aws-sdk/client-s3";
import { BUCKET_NAME, PUBLIC_R2_URL, executeR2Command } from "@/lib/r2";
import { decryptVaultJson, encryptVaultJson } from "@/lib/gcalCloudStore";

export const ARCHIVE_ROOT_PREFIX = "archivio/";
export const ARCHIVE_BLACKBOX_PREFIX = "archivio/scatola_nera/";
export const ARCHIVE_NOTIFICATIONS_PREFIX = "archivio/notifiche/";
export const ARCHIVE_DISPATCH_PREFIX = "archivio/dispatch_log/";

export interface ArchiveNotificationRecord {
  id: string;
  tipo: string;
  titolo: string;
  messaggio: string;
  data: string;
  link: string;
  badgeLabel: string;
  priorita: string;
  whatsappUrl?: string;
  firstArchivedAt?: string;
  lastUpdatedAt?: string;
}

export interface ArchiveFileInfo {
  key: string;
  stream: "scatola_nera" | "notifiche" | "dispatch_log" | "altro";
  monthLabel: string;
  sizeBytes: number;
  lastModified: string;
  url: string;
}

export interface ArchiveSummary {
  folder: string;
  totalFiles: number;
  totalBytes: number;
  streams: {
    scatola_nera: number;
    notifiche: number;
    dispatch_log: number;
  };
  files: ArchiveFileInfo[];
}

const NOTIF_THROTTLE_MS = 15 * 60 * 1000;
const LIST_CACHE_TTL_MS = 60 * 1000;

let lastNotifFingerprint = "";
let lastNotifFlushAt = 0;
let archiveListCache: { ts: number; data: ArchiveSummary } | null = null;
const monthWriteQueues = new Map<string, Promise<void>>();

function isR2ArchiveDisabled(): boolean {
  return process.env.TDA_LOCAL_ONLY === "1";
}

function monthSuffixFromIso(iso?: unknown, fallbackDate = new Date()): string {
  const m = /^(\d{4})-(\d{2})/.exec(String(iso ?? "").trim());
  if (m) return `${m[1]}_${m[2]}`;
  return `${fallbackDate.getUTCFullYear()}_${String(fallbackDate.getUTCMonth() + 1).padStart(2, "0")}`;
}

async function enqueueMonthWrite(key: string, worker: () => Promise<void>): Promise<void> {
  const previous = monthWriteQueues.get(key) || Promise.resolve();
  const next = previous
    .catch(() => undefined)
    .then(worker)
    .catch(() => undefined);
  monthWriteQueues.set(key, next);
  try {
    await next;
  } finally {
    if (monthWriteQueues.get(key) === next) {
      monthWriteQueues.delete(key);
    }
  }
}

async function readMonthJsonArray<T>(key: string): Promise<T[]> {
  try {
    const res = await executeR2Command<any>(
      new GetObjectCommand({
        Bucket: BUCKET_NAME,
        Key: key,
      })
    );
    const bodyStr = await res?.Body?.transformToString?.("utf-8");
    if (!bodyStr) return [];
    const parsed = JSON.parse(bodyStr);
    if (Array.isArray(parsed)) return parsed as T[];
    if (parsed && typeof parsed === "object" && (parsed as any).alg === "aes-256-gcm") {
      const decrypted = decryptVaultJson<unknown>(parsed);
      return Array.isArray(decrypted) ? (decrypted as T[]) : [];
    }
    return [];
  } catch (err: any) {
    if (err?.name === "NoSuchKey" || err?.Code === "NoSuchKey" || err?.$metadata?.httpStatusCode === 404) {
      return [];
    }
    // Mai restituire [] su errori transitori di lettura (rete/timeout/5xx):
    // altrimenti la write successiva sovrascriverebbe l'intero archivio mensile R2.
    console.warn(`[r2Archive] Lettura fallita per ${key}, salto scrittura per preservare lo storico:`, err?.message || err);
    throw err;
  }
}

async function writeMonthJsonArray<T>(key: string, items: T[]): Promise<void> {
  const envelope = encryptVaultJson(items);
  await executeR2Command(
    new PutObjectCommand({
      Bucket: BUCKET_NAME,
      Key: key,
      Body: JSON.stringify(envelope),
      ContentType: "application/json",
    })
  );
  archiveListCache = null;
}

/**
 * Archivia permanentemente un lotto di attività della Scatola Nera in
 * `archivio/scatola_nera/YYYY_MM.json` su Cloudflare R2, deduplicando per `id`.
 */
export async function archiveBlackboxEntriesToR2<T extends { id?: string; timestamp?: string }>(
  entries: T[]
): Promise<number> {
  if (isR2ArchiveDisabled() || !Array.isArray(entries) || entries.length === 0) return 0;

  const byMonth = new Map<string, T[]>();
  const now = new Date();
  for (const entry of entries) {
    if (!entry || !entry.id) continue;
    const key = `${ARCHIVE_BLACKBOX_PREFIX}${monthSuffixFromIso(entry.timestamp, now)}.enc.json`;
    const bucket = byMonth.get(key);
    if (bucket) bucket.push(entry);
    else byMonth.set(key, [entry]);
  }

  let archivedCount = 0;
  for (const [key, batch] of byMonth) {
    await enqueueMonthWrite(key, async () => {
      const existing = await readMonthJsonArray<T>(key);
      const byId = new Map<string, T>();
      for (const item of existing) {
        if (item?.id) byId.set(String(item.id), item);
      }
      for (const item of batch) {
        if (item?.id) {
          byId.set(String(item.id), item);
          archivedCount += 1;
        }
      }
      const merged = Array.from(byId.values()).sort(
        (a, b) => (Date.parse(String(b.timestamp || "")) || 0) - (Date.parse(String(a.timestamp || "")) || 0)
      );
      await writeMonthJsonArray(key, merged);
    });
  }

  return archivedCount;
}

/**
 * Archivia permanentemente lo snapshot delle notifiche direzionali attive in
 * `archivio/notifiche/YYYY_MM.json` su Cloudflare R2, preservando per sempre
 * anche quelle che usciranno dalla campanella dopo i 60 giorni.
 */
export async function archiveNotificationsToR2(
  notifications: Array<{
    id: string;
    tipo: string;
    titolo: string;
    messaggio: string;
    data: string;
    link: string;
    badgeLabel: string;
    priorita: string;
    whatsappUrl?: string;
  }>,
  options?: { force?: boolean }
): Promise<boolean> {
  if (isR2ArchiveDisabled() || !Array.isArray(notifications) || notifications.length === 0) {
    return false;
  }

  const fingerprint = notifications
    .map((n) => `${n.id}|${n.data}|${n.titolo}|${n.messaggio}`)
    .sort()
    .join("\n");

  const nowMs = Date.now();
  if (
    !options?.force &&
    fingerprint === lastNotifFingerprint &&
    nowMs - lastNotifFlushAt < NOTIF_THROTTLE_MS
  ) {
    return false;
  }

  const nowIso = new Date(nowMs).toISOString();
  const key = `${ARCHIVE_NOTIFICATIONS_PREFIX}${monthSuffixFromIso(nowIso, new Date(nowMs))}.enc.json`;

  let wrote = false;
  await enqueueMonthWrite(key, async () => {
    const existing = await readMonthJsonArray<ArchiveNotificationRecord>(key);
    const byId = new Map<string, ArchiveNotificationRecord>();
    for (const item of existing) {
      if (item?.id) byId.set(String(item.id), item);
    }

    let changed = false;
    for (const n of notifications) {
      if (!n?.id) continue;
      const prev = byId.get(n.id);
      if (
        prev &&
        prev.titolo === n.titolo &&
        prev.messaggio === n.messaggio &&
        prev.data === n.data &&
        prev.badgeLabel === n.badgeLabel &&
        prev.priorita === n.priorita
      ) {
        continue;
      }
      changed = true;
      byId.set(n.id, {
        id: n.id,
        tipo: n.tipo,
        titolo: n.titolo,
        messaggio: n.messaggio,
        data: n.data,
        link: n.link,
        badgeLabel: n.badgeLabel,
        priorita: n.priorita,
        ...(n.whatsappUrl ? { whatsappUrl: n.whatsappUrl } : {}),
        firstArchivedAt: prev?.firstArchivedAt || nowIso,
        lastUpdatedAt: nowIso,
      });
    }

    if (!changed && existing.length > 0 && !options?.force) {
      lastNotifFingerprint = fingerprint;
      lastNotifFlushAt = Date.now();
      return;
    }

    const merged = Array.from(byId.values()).sort(
      (a, b) =>
        (Date.parse(b.lastUpdatedAt || b.data || "") || 0) -
        (Date.parse(a.lastUpdatedAt || a.data || "") || 0)
    );
    await writeMonthJsonArray(key, merged);
    lastNotifFingerprint = fingerprint;
    lastNotifFlushAt = Date.now();
    wrote = true;
  });

  return wrote;
}

/**
 * Archivia permanentemente un log di invio notifiche (WhatsApp Meta / n8n / simulato)
 * in `archivio/dispatch_log/YYYY_MM.json` su Cloudflare R2.
 */
export async function archiveDispatchLogToR2(entry: Record<string, any>): Promise<boolean> {
  if (isR2ArchiveDisabled() || !entry) return false;
  const now = new Date();
  const ts = String(entry.timestamp || now.toISOString());
  const key = `${ARCHIVE_DISPATCH_PREFIX}${monthSuffixFromIso(ts, now)}.enc.json`;

  await enqueueMonthWrite(key, async () => {
    const existing = await readMonthJsonArray<Record<string, any>>(key);
    const nextEntry = {
      ...entry,
      timestamp: ts,
      archived_id: entry.archived_id || `${ts}:${entry.ticket_id || entry.quote_id || existing.length}`,
    };
    const merged = [nextEntry, ...existing].slice(0, 5000);
    await writeMonthJsonArray(key, merged);
  });

  return true;
}

/** Classifica deterministica delle chiavi nella cartella R2 `archivio/`. */
export function buildArchiveSummaryFromObjects(
  items: Array<{ key?: string; size?: number; lastModified?: Date | string }>
): ArchiveSummary {
  const files: ArchiveFileInfo[] = [];
  let totalBytes = 0;
  const streams = { scatola_nera: 0, notifiche: 0, dispatch_log: 0 };

  for (const raw of items || []) {
    const key = String(raw?.key || "");
    if (!key.startsWith(ARCHIVE_ROOT_PREFIX)) continue;

    let stream: ArchiveFileInfo["stream"] = "altro";
    if (key.startsWith(ARCHIVE_BLACKBOX_PREFIX)) {
      stream = "scatola_nera";
      streams.scatola_nera += 1;
    } else if (key.startsWith(ARCHIVE_NOTIFICATIONS_PREFIX)) {
      stream = "notifiche";
      streams.notifiche += 1;
    } else if (key.startsWith(ARCHIVE_DISPATCH_PREFIX)) {
      stream = "dispatch_log";
      streams.dispatch_log += 1;
    }

    const sizeBytes = Number(raw?.size || 0);
    totalBytes += Number.isFinite(sizeBytes) ? sizeBytes : 0;
    const monthMatch = /(\d{4})_(\d{2})(?:\.enc)?\.json$/.exec(key);
    const monthLabel = monthMatch ? `${monthMatch[2]}/${monthMatch[1]}` : key.split("/").pop() || key;
    const lastModified =
      raw?.lastModified instanceof Date
        ? raw.lastModified.toISOString()
        : String(raw?.lastModified || "");

    files.push({
      key,
      stream,
      monthLabel,
      sizeBytes: Number.isFinite(sizeBytes) ? sizeBytes : 0,
      lastModified,
      url: `${PUBLIC_R2_URL}/${key}`,
    });
  }

  files.sort((a, b) => b.key.localeCompare(a.key));
  return {
    folder: ARCHIVE_ROOT_PREFIX,
    totalFiles: files.length,
    totalBytes,
    streams,
    files,
  };
}

/** Elenca i file mensili presenti nella cartella R2 `archivio/` (con cache 60s e timeout 1.5s). */
export async function listPermanentR2Archives(): Promise<ArchiveSummary> {
  const now = Date.now();
  if (archiveListCache && now - archiveListCache.ts < LIST_CACHE_TTL_MS) {
    return archiveListCache.data;
  }

  const empty = buildArchiveSummaryFromObjects([]);
  if (isR2ArchiveDisabled()) return empty;

  const fetchPromise = (async () => {
    try {
      const response = await executeR2Command<any>(
        new ListObjectsV2Command({
          Bucket: BUCKET_NAME,
          Prefix: ARCHIVE_ROOT_PREFIX,
          MaxKeys: 200,
        })
      );
      const rawItems = Array.isArray(response?.Contents)
        ? response.Contents.map((c: any) => ({
            key: c?.Key,
            size: c?.Size,
            lastModified: c?.LastModified,
          }))
        : [];
      const summary = buildArchiveSummaryFromObjects(rawItems);
      archiveListCache = { ts: Date.now(), data: summary };
      return summary;
    } catch {
      return archiveListCache ? archiveListCache.data : empty;
    }
  })();

  const timeoutPromise = new Promise<ArchiveSummary>((resolve) => {
    setTimeout(() => resolve(archiveListCache ? archiveListCache.data : empty), 1500);
  });

  return Promise.race([fetchPromise, timeoutPromise]);
}

/** Resetta lo stato di throttle in memoria (usato nei test automatici). */
export function resetR2ArchiveThrottleForTests(): void {
  lastNotifFingerprint = "";
  lastNotifFlushAt = 0;
  archiveListCache = null;
}
