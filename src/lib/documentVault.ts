import crypto from "crypto";
import { GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { BUCKET_NAME, executeR2Command } from "@/lib/r2";
import { deriveVaultKey, decryptVaultJson } from "@/lib/gcalCloudStore";
import {
  deleteMetaPayloadFromSupabase,
  isSupabasePrimaryEnabled,
  listMetaPayloadsByPrefixFromSupabase,
  readMetaPayloadFromSupabase,
  writeMetaPayloadToSupabase,
} from "@/lib/supabaseDb";
import {
  getGoogleDriveBackupStatus,
  uploadFileToGoogleDrive,
  type GDriveBackupResult,
  type GDriveBackupSubfolder,
} from "@/lib/gdriveBackup";
import { logActivity, logError } from "@/lib/blackbox";
import { isDemoEntity } from "@/lib/demoRolePlay";

export type DocumentKind =
  | "contract_pdf"
  | "contract_raw"
  | "addendum_pdf"
  | "quote_json";

export interface EncryptedBinaryEnvelope {
  v: 1;
  alg: "aes-256-gcm";
  iv: string;
  tag: string;
  ct: string;
  sha256: string;
  contentType: string;
  fileName?: string;
}

export interface R2OutboxRecord {
  r2Key: string;
  kind: DocumentKind;
  id: string;
  fileName: string;
  contentType: string;
  gdriveSubfolder?: GDriveBackupSubfolder;
  skipGDrive?: boolean;
  sha256: string;
  envelope: EncryptedBinaryEnvelope;
  queuedAt: string;
}

export interface GDriveOutboxPointer {
  r2Key: string;
  kind: DocumentKind;
  id: string;
  fileName: string;
  contentType: string;
  subfolder: GDriveBackupSubfolder;
  queuedAt: string;
}

export interface SaveVaultDocumentResult {
  ok: boolean;
  storage?: "r2" | "supabase_outbox_temp";
  r2Key?: string;
  outboxKey?: string;
  sha256?: string;
  gdrive?: GDriveBackupResult;
  error?: string;
}

export interface ReadVaultDocumentResult<T = unknown> {
  found: boolean;
  source?: "r2" | "supabase_outbox_temp";
  r2Key?: string;
  buffer?: Buffer;
  json?: T;
  contentType?: string;
  fileName?: string;
  sha256?: string;
}

export interface DrainOutboxResult {
  ok: boolean;
  checked: number;
  drained: number;
  failed: number;
  remaining: number;
  gdriveSynced: number;
}

export interface DocumentVaultHealthSummary {
  pendingR2OutboxCount: number;
  pendingGDriveOutboxCount: number;
  gdriveConnected: boolean;
  gdriveHasScope: boolean;
  gdriveFolderConfigured: boolean;
  gdriveEmail?: string;
}

export const R2_OUTBOX_PREFIX = "r2_outbox:";
export const GDRIVE_OUTBOX_PREFIX = "gdrive_outbox:";

const DEFAULT_RETRY_DELAYS_MS = [200, 500, 1000];

function sanitizeDocId(id: string): string {
  const clean = String(id || "")
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, "_");
  return clean || `doc_${Date.now()}`;
}

export function buildDocumentVaultR2Key(kind: DocumentKind, id: string): string {
  const cleanId = sanitizeDocId(id);
  switch (kind) {
    case "contract_pdf":
      return `archivio/contratti/pdf/${cleanId}.pdf.enc`;
    case "contract_raw":
      return `archivio/contratti/raw/${cleanId}.enc.json`;
    case "addendum_pdf":
      return `archivio/contratti/addenda/${cleanId}.pdf.enc`;
    case "quote_json":
      return `archivio/preventivi/${cleanId}.enc.json`;
  }
}

function buildR2OutboxKey(kind: DocumentKind, id: string): string {
  return `${R2_OUTBOX_PREFIX}${kind}:${sanitizeDocId(id)}`;
}

function buildGDriveOutboxKey(kind: DocumentKind, id: string): string {
  return `${GDRIVE_OUTBOX_PREFIX}${kind}:${sanitizeDocId(id)}`;
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sha256Hex(buffer: Buffer): string {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

/** Cifra un Buffer arbitrario (PDF o JSON) con AES-256-GCM e impronta SHA-256 di integrità. */
export function encryptVaultBuffer(
  buffer: Buffer,
  meta: { contentType: string; fileName?: string }
): EncryptedBinaryEnvelope {
  const key = deriveVaultKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(buffer), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    v: 1,
    alg: "aes-256-gcm",
    iv: iv.toString("base64"),
    tag: tag.toString("base64"),
    ct: ct.toString("base64"),
    sha256: sha256Hex(buffer),
    contentType: meta.contentType,
  };
}

/** Decifra un envelope AES-256-GCM binario verificando tag GCM e SHA-256 originale. */
export function decryptVaultBuffer(envelope: unknown): {
  buffer: Buffer;
  contentType: string;
  fileName?: string;
  sha256: string;
} {
  if (!envelope || typeof envelope !== "object") {
    throw new Error("Envelope binario cifrato non valido.");
  }
  const env = envelope as Partial<EncryptedBinaryEnvelope>;
  if (
    env.v !== 1 ||
    env.alg !== "aes-256-gcm" ||
    !env.iv ||
    !env.tag ||
    !env.ct ||
    !env.sha256
  ) {
    throw new Error("Intestazione envelope binario AES-256-GCM non valida.");
  }

  const key = deriveVaultKey();
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    key,
    Buffer.from(env.iv, "base64")
  );
  decipher.setAuthTag(Buffer.from(env.tag, "base64"));
  const buffer = Buffer.concat([
    decipher.update(Buffer.from(env.ct, "base64")),
    decipher.final(),
  ]);

  const actualSha = sha256Hex(buffer);
  if (actualSha !== env.sha256) {
    throw new Error("Verifica SHA-256 fallita: integrità del documento compromessa.");
  }

  return {
    buffer,
    contentType: env.contentType || "application/octet-stream",
    fileName: env.fileName,
    sha256: actualSha,
  };
}

function decryptEnvelopeAnyToPlaintext(parsed: unknown): {
  buffer: Buffer;
  contentType: string;
  fileName?: string;
  sha256: string;
} {
  if (parsed && typeof parsed === "object" && "sha256" in (parsed as Record<string, unknown>)) {
    return decryptVaultBuffer(parsed);
  }
  const json = decryptVaultJson(parsed);
  const buffer = Buffer.from(JSON.stringify(json, null, 2), "utf8");
  return {
    buffer,
    contentType: "application/json",
    sha256: sha256Hex(buffer),
  };
}

async function putEnvelopeToR2WithRetry(
  r2Key: string,
  envelope: EncryptedBinaryEnvelope,
  retryDelaysMs: number[]
): Promise<{ ok: boolean; error?: string }> {
  const attempts = Math.max(1, retryDelaysMs.length);
  let lastError = "R2_UNKNOWN_ERROR";
  const bodyStr = JSON.stringify(envelope);

  for (let i = 0; i < attempts; i++) {
    try {
      await executeR2Command(
        new PutObjectCommand({
          Bucket: BUCKET_NAME,
          Key: r2Key,
          Body: bodyStr,
          ContentType: "application/json",
        })
      );
      return { ok: true };
    } catch (err: any) {
      lastError = err?.message || String(err || "R2_PUT_ERROR");
      if (i < attempts - 1) {
        await sleep(retryDelaysMs[i] ?? 200);
      }
    }
  }

  return { ok: false, error: lastError };
}

async function syncGDriveOrQueuePointer(params: {
  r2Key: string;
  kind: DocumentKind;
  cleanId: string;
  fileName: string;
  contentType: string;
  buffer: Buffer;
  subfolder: GDriveBackupSubfolder;
}): Promise<GDriveBackupResult> {
  const res = await uploadFileToGoogleDrive({
    fileName: params.fileName,
    contentType: params.contentType,
    buffer: params.buffer,
    subfolder: params.subfolder,
  });

  if (!res.ok && !res.skipped) {
    logError(
      "SISTEMA",
      "Document Vault",
      "GDRIVE_BACKUP_ERRORE",
      new Error(res.error || "Backup Google Drive non riuscito"),
      {
        kind: params.kind,
        id: params.cleanId,
        r2Key: params.r2Key,
        subfolder: params.subfolder,
        retryable: Boolean(res.retryable),
      }
    );
  }

  // Se Drive è autorizzato ma ha avuto un errore transitorio, salva SOLO un micro-puntatore JSON
  // in Supabase (nessun PDF binario nel DB) così il cron successivo riprova leggendo da R2.
  if (!res.ok && res.retryable && isSupabasePrimaryEnabled()) {
    const pointer: GDriveOutboxPointer = {
      r2Key: params.r2Key,
      kind: params.kind,
      id: params.cleanId,
      fileName: params.fileName,
      contentType: params.contentType,
      subfolder: params.subfolder,
      queuedAt: new Date().toISOString(),
    };
    await writeMetaPayloadToSupabase(
      buildGDriveOutboxKey(params.kind, params.cleanId),
      pointer
    ).catch(() => undefined);
  }

  return res;
}

/**
 * Salva in modo cifrato AES-256-GCM qualsiasi documento critico (PDF contratto, JSON firmato,
 * preventivo o Addendum) su Cloudflare R2 come archivio primario + doppio backup Google Drive.
 *
 * Se R2 è momentaneamente offline dopo 3 tentativi, parcheggia il pacchetto cifrato su Supabase
 * come outbox TEMPORANEA auto-svuotante e segnala in Scatola Nera; mai falso positivo se falliscono entrambi.
 */
export async function saveEncryptedDocumentToVault(params: {
  kind: DocumentKind;
  id: string;
  fileName: string;
  contentType: string;
  buffer?: Buffer;
  jsonPayload?: unknown;
  gdriveSubfolder?: GDriveBackupSubfolder;
  retryDelaysMs?: number[];
  skipGDrive?: boolean;
}): Promise<SaveVaultDocumentResult> {
  const cleanId = sanitizeDocId(params.id);
  const r2Key = buildDocumentVaultR2Key(params.kind, cleanId);
  const plaintextBuffer =
    params.buffer !== undefined
      ? params.buffer
      : Buffer.from(JSON.stringify(params.jsonPayload ?? {}, null, 2), "utf8");

  const envelope = encryptVaultBuffer(plaintextBuffer, {
    contentType: params.contentType,
    fileName: params.fileName,
  });

  if (process.env.TDA_LOCAL_ONLY === "1") {
    return {
      ok: true,
      storage: "r2",
      r2Key,
      sha256: envelope.sha256,
    };
  }

  const delays =
    Array.isArray(params.retryDelaysMs) && params.retryDelaysMs.length > 0
      ? params.retryDelaysMs
      : DEFAULT_RETRY_DELAYS_MS;

  const r2Put = await putEnvelopeToR2WithRetry(r2Key, envelope, delays);
  if (r2Put.ok) {
    let gdrive: GDriveBackupResult | undefined;
    if (params.gdriveSubfolder && !params.skipGDrive) {
      gdrive = await syncGDriveOrQueuePointer({
        r2Key,
        kind: params.kind,
        cleanId,
        fileName: params.fileName,
        contentType: params.contentType,
        buffer: plaintextBuffer,
        subfolder: params.gdriveSubfolder,
      });
    }
    return {
      ok: true,
      storage: "r2",
      r2Key,
      sha256: envelope.sha256,
      gdrive,
    };
  }

  // Fallback temporaneo in outbox Supabase SOLO se R2 ha fallito tutti i retry (mai per entità demo)
  const isDemoDoc = isDemoEntity({ id: cleanId }) || isDemoEntity({ id: params.id });
  const outboxKey = buildR2OutboxKey(params.kind, cleanId);
  const outboxRecord: R2OutboxRecord = {
    r2Key,
    kind: params.kind,
    id: cleanId,
    fileName: params.fileName,
    contentType: params.contentType,
    gdriveSubfolder: params.gdriveSubfolder,
    ...(params.skipGDrive ? { skipGDrive: true } : {}),
    sha256: envelope.sha256,
    envelope,
    queuedAt: new Date().toISOString(),
  };

  if (isSupabasePrimaryEnabled() && !isDemoDoc) {
    const parkRes = await writeMetaPayloadToSupabase(outboxKey, outboxRecord);
    if (parkRes.ok) {
      logActivity({
        level: "WARN",
        category: "SISTEMA",
        actor: "Document Vault",
        action: "R2_OUTBOX_PARKED",
        message: `R2 temporaneamente offline: ${params.kind} (${cleanId}) parcheggiato in outbox cifrata temporanea Supabase per auto-trasferimento.`,
        metadata: { kind: params.kind, id: cleanId, r2Key, r2Error: r2Put.error },
      });
      return {
        ok: true,
        storage: "supabase_outbox_temp",
        r2Key,
        outboxKey,
        sha256: envelope.sha256,
      };
    }
  }

  logError(
    "SISTEMA",
    "Document Vault",
    "DOCUMENT_VAULT_TOTAL_FAILURE",
    new Error(r2Put.error || "R2 e outbox Supabase non disponibili"),
    { kind: params.kind, id: cleanId, r2Key }
  );

  return {
    ok: false,
    error: "Archivio cloud temporaneamente non raggiungibile. Riprova tra qualche istante.",
  };
}

/**
 * Svuota automaticamente la coda temporanea Supabase (`r2_outbox:` e `gdrive_outbox:`):
 * trasferisce su R2 i documenti parcheggiati durante eventuali disservizi e li CANCELLA
 * subito da Supabase lasciando il database snello.
 */
export async function drainPendingR2Outbox(): Promise<DrainOutboxResult> {
  if (process.env.TDA_LOCAL_ONLY === "1" || !isSupabasePrimaryEnabled()) {
    return { ok: true, checked: 0, drained: 0, failed: 0, remaining: 0, gdriveSynced: 0 };
  }

  let checked = 0;
  let drained = 0;
  let failed = 0;
  let gdriveSynced = 0;

  // 1. Svuota r2_outbox:* -> R2 -> DELETE immediata su Supabase
  const pendingRows = await listMetaPayloadsByPrefixFromSupabase<R2OutboxRecord>(R2_OUTBOX_PREFIX);
  checked = pendingRows.length;

  for (const row of pendingRows) {
    const rec = row.payload;
    if (!rec?.r2Key || !rec?.envelope) {
      await deleteMetaPayloadFromSupabase(row.key).catch(() => undefined);
      continue;
    }

    const r2Res = await putEnvelopeToR2WithRetry(rec.r2Key, rec.envelope, [0]);
    if (!r2Res.ok) {
      failed += 1;
      continue;
    }

    const delRes = await deleteMetaPayloadFromSupabase(row.key);
    if (delRes.ok) {
      drained += 1;
    }

    if (rec.gdriveSubfolder && !rec.skipGDrive && !isDemoEntity({ id: rec.id })) {
      try {
        const decrypted = decryptEnvelopeAnyToPlaintext(rec.envelope);
        const driveRes = await syncGDriveOrQueuePointer({
          r2Key: rec.r2Key,
          kind: rec.kind,
          cleanId: rec.id,
          fileName: rec.fileName || rec.envelope.fileName || `${rec.id}.bin`,
          contentType: rec.contentType || decrypted.contentType,
          buffer: decrypted.buffer,
          subfolder: rec.gdriveSubfolder,
        });
        if (driveRes.ok && !driveRes.skipped) gdriveSynced += 1;
      } catch {
        // Non blocca il drenaggio R2
      }
    }
  }

  // 2. Svuota eventuali micro-puntatori gdrive_outbox:* leggendo il file cifrato da R2
  const drivePointers = await listMetaPayloadsByPrefixFromSupabase<GDriveOutboxPointer>(
    GDRIVE_OUTBOX_PREFIX
  );
  if (drivePointers.length > 0) {
    const driveStatus = await getGoogleDriveBackupStatus();
    if (driveStatus.connected && driveStatus.hasDriveScope) {
      for (const ptrRow of drivePointers) {
        const ptr = ptrRow.payload;
        if (!ptr?.r2Key) {
          await deleteMetaPayloadFromSupabase(ptrRow.key).catch(() => undefined);
          continue;
        }
        try {
          const obj = await executeR2Command<any>(
            new GetObjectCommand({ Bucket: BUCKET_NAME, Key: ptr.r2Key })
          );
          const bodyStr = await obj?.Body?.transformToString?.("utf-8");
          if (!bodyStr) continue;
          const decrypted = decryptEnvelopeAnyToPlaintext(JSON.parse(bodyStr));
          const driveRes = await uploadFileToGoogleDrive({
            fileName: ptr.fileName,
            contentType: ptr.contentType || decrypted.contentType,
            buffer: decrypted.buffer,
            subfolder: ptr.subfolder,
          });
          if (driveRes.ok && !driveRes.skipped) {
            await deleteMetaPayloadFromSupabase(ptrRow.key);
            gdriveSynced += 1;
          } else if (!driveRes.ok && !driveRes.skipped) {
            logError(
              "SISTEMA",
              "Document Vault",
              "GDRIVE_BACKUP_ERRORE",
              new Error(driveRes.error || "Retry backup Google Drive non riuscito"),
              { r2Key: ptr.r2Key, fileName: ptr.fileName, subfolder: ptr.subfolder }
            );
          }
        } catch (err: any) {
          logError("SISTEMA", "Document Vault", "GDRIVE_BACKUP_ERRORE", err, {
            r2Key: ptr.r2Key,
            fileName: ptr.fileName,
            subfolder: ptr.subfolder,
          });
        }
      }
    }
  }

  if (failed > 0) {
    logError(
      "SISTEMA",
      "Document Vault",
      "R2_OUTBOX_DRAIN_ERRORE",
      new Error(
        `Impossibile trasferire ${failed} documenti su Cloudflare R2: ancora in coda temporanea Supabase.`
      ),
      { checked, drained, failed, remaining: failed }
    );
  }

  if (drained > 0 || gdriveSynced > 0) {
    logActivity({
      level: "INFO",
      category: "SISTEMA",
      actor: "Document Vault",
      action: "R2_OUTBOX_DRAINED",
      message: `Auto-svuotamento outbox completato: ${drained} documenti trasferiti su R2 (rimossi da Supabase), ${gdriveSynced} sincronizzati su Google Drive.`,
      metadata: { checked, drained, failed, remaining: failed, gdriveSynced },
    });
  }

  return {
    ok: failed === 0,
    checked,
    drained,
    failed,
    remaining: Math.max(0, checked - drained),
    gdriveSynced,
  };
}

/**
 * Legge e decifra un documento dall'archivio R2 (con recupero self-healing dalla outbox
 * temporanea Supabase: se lo trova ancora lì, lo serve a Roberto e lo sposta subito su R2).
 */
export async function readEncryptedDocumentFromVault<T = unknown>(params: {
  kind: DocumentKind;
  id: string;
}): Promise<ReadVaultDocumentResult<T>> {
  const cleanId = sanitizeDocId(params.id);
  const r2Key = buildDocumentVaultR2Key(params.kind, cleanId);

  if (process.env.TDA_LOCAL_ONLY !== "1") {
    try {
      const res = await executeR2Command<any>(
        new GetObjectCommand({ Bucket: BUCKET_NAME, Key: r2Key })
      );
      const bodyStr = await res?.Body?.transformToString?.("utf-8");
      if (bodyStr) {
        const parsed = JSON.parse(bodyStr);
        const decrypted = decryptEnvelopeAnyToPlaintext(parsed);
        let parsedJson: T | undefined;
        if (decrypted.contentType.includes("json")) {
          parsedJson = JSON.parse(decrypted.buffer.toString("utf8")) as T;
        }
        return {
          found: true,
          source: "r2",
          r2Key,
          buffer: decrypted.buffer,
          json: parsedJson,
          contentType: decrypted.contentType,
          fileName: decrypted.fileName,
          sha256: decrypted.sha256,
        };
      }
    } catch (err: any) {
      const isNotFound =
        err?.name === "NoSuchKey" ||
        err?.Code === "NoSuchKey" ||
        err?.$metadata?.httpStatusCode === 404;
      if (!isNotFound) {
        logError("SISTEMA", "Document Vault", "R2_LETTURA_O_DECIFRA_ERRORE", err, {
          kind: params.kind,
          id: cleanId,
          r2Key,
        });
      }
      // Passa al recupero trasparente dalla outbox temporanea Supabase
    }
  }

  if (isSupabasePrimaryEnabled()) {
    const outboxKey = buildR2OutboxKey(params.kind, cleanId);
    const outboxRec = await readMetaPayloadFromSupabase<R2OutboxRecord>(outboxKey).catch(() => null);
    if (outboxRec?.envelope) {
      const decrypted = decryptEnvelopeAnyToPlaintext(outboxRec.envelope);
      let parsedJson: T | undefined;
      if (decrypted.contentType.includes("json")) {
        parsedJson = JSON.parse(decrypted.buffer.toString("utf8")) as T;
      }

      // Self-healing: se R2 ora risponde, trasferisci subito il documento e libera Supabase
      let resolvedSource: "r2" | "supabase_outbox_temp" = "supabase_outbox_temp";
      if (process.env.TDA_LOCAL_ONLY !== "1") {
        const healPut = await putEnvelopeToR2WithRetry(r2Key, outboxRec.envelope, [0]);
        if (healPut.ok) {
          await deleteMetaPayloadFromSupabase(outboxKey).catch(() => undefined);
          resolvedSource = "r2";
        }
      }

      return {
        found: true,
        source: resolvedSource,
        r2Key,
        buffer: decrypted.buffer,
        json: parsedJson,
        contentType: decrypted.contentType,
        fileName: decrypted.fileName || outboxRec.fileName,
        sha256: decrypted.sha256,
      };
    }
  }

  return { found: false };
}

/**
 * Legge byte grezzi di un vecchio PDF legacy su R2 (`contratti/...`) lato server,
 * evitando redirect diretti verso URL pubblici R2.
 */
export async function readRawR2ObjectBuffer(r2Key: string): Promise<Buffer | null> {
  if (!r2Key || process.env.TDA_LOCAL_ONLY === "1") return null;
  try {
    const res = await executeR2Command<any>(
      new GetObjectCommand({ Bucket: BUCKET_NAME, Key: r2Key })
    );
    const bytes = await res?.Body?.transformToByteArray?.();
    if (!bytes) return null;
    return Buffer.from(bytes);
  } catch {
    return null;
  }
}

export async function getDocumentVaultHealthSummary(): Promise<DocumentVaultHealthSummary> {
  const [r2Pending, gdrivePending, gdriveStatus] = await Promise.all([
    isSupabasePrimaryEnabled()
      ? listMetaPayloadsByPrefixFromSupabase(R2_OUTBOX_PREFIX).catch(() => [])
      : Promise.resolve([]),
    isSupabasePrimaryEnabled()
      ? listMetaPayloadsByPrefixFromSupabase(GDRIVE_OUTBOX_PREFIX).catch(() => [])
      : Promise.resolve([]),
    getGoogleDriveBackupStatus(),
  ]);

  return {
    pendingR2OutboxCount: r2Pending.length,
    pendingGDriveOutboxCount: gdrivePending.length,
    gdriveConnected: gdriveStatus.connected,
    gdriveHasScope: gdriveStatus.hasDriveScope,
    gdriveFolderConfigured: gdriveStatus.folderIdConfigured,
    gdriveEmail: gdriveStatus.email,
  };
}
