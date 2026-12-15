import { getGCalAuthCloud, saveGCalAuthCloud } from "@/lib/gcalCloudStore";
import { getValidGCalAccessToken } from "@/lib/calendarSyncEngine";
import type { GoogleCalendarAuth } from "@/lib/localDb";

export type GDriveBackupSubfolder =
  | "Contratti Wedding"
  | "Contratti Eventi"
  | "Addenda"
  | "Preventivi";

export interface GDriveBackupResult {
  ok: boolean;
  skipped?: boolean;
  reason?: string;
  fileId?: string;
  webViewLink?: string;
  error?: string;
  retryable?: boolean;
}

export interface GDriveBackupStatus {
  connected: boolean;
  hasDriveScope: boolean;
  folderIdConfigured: boolean;
  mode?: "n8n_bridge" | "google_oauth" | "none";
  email?: string;
}

const DRIVE_FILES_API = "https://www.googleapis.com/drive/v3/files";
const DRIVE_UPLOAD_API = "https://www.googleapis.com/upload/drive/v3/files";
const DEFAULT_ROOT_FOLDER_NAME = "La Terra degli Aranci - Archivio Gestionale";
const DEFAULT_TDA_CONTRACTS_FOLDER_ID = "1gSTfWMZaVKenP6DlOAQo-yI4M-6k4IgH";

const subfolderCache = new Map<string, string>();

export function clearGDriveBackupCacheForTest(): void {
  subfolderCache.clear();
}

export function isN8nDriveBridgeConfigured(): boolean {
  const url = String(process.env.GDRIVE_BACKUP_WEBHOOK_URL || "").trim();
  const secret = String(process.env.GDRIVE_BACKUP_WEBHOOK_SECRET || "").trim();
  return Boolean(url && secret);
}

function resolveTargetFolderIdFromEnv(subfolder: GDriveBackupSubfolder): string {
  const mapRaw = String(process.env.GOOGLE_DRIVE_SUBFOLDER_IDS || "").trim();
  if (mapRaw) {
    try {
      const parsed = JSON.parse(mapRaw) as Record<string, string>;
      const mapped = parsed && typeof parsed[subfolder] === "string" ? parsed[subfolder].trim() : "";
      if (mapped) return mapped;
    } catch {
      // ignora JSON non valido e ricade su folder root
    }
  }
  return (
    String(process.env.GOOGLE_DRIVE_CONTRACTS_FOLDER_ID || "").trim() ||
    DEFAULT_TDA_CONTRACTS_FOLDER_ID
  );
}

export function hasGoogleDriveBackupScope(auth: GoogleCalendarAuth | null | undefined): boolean {
  if (!auth?.connected) return false;
  if (auth.gdrive_enabled) return true;
  const scope = String(auth.scope || "");
  return (
    scope.includes("https://www.googleapis.com/auth/drive") ||
    scope.includes("/auth/drive.file")
  );
}

export async function getGoogleDriveBackupStatus(): Promise<GDriveBackupStatus> {
  if (isN8nDriveBridgeConfigured()) {
    return {
      connected: true,
      hasDriveScope: true,
      folderIdConfigured: true,
      mode: "n8n_bridge",
      email: "Drive n8n (sviluppo@creativiastudio.com)",
    };
  }
  const auth = await getGCalAuthCloud().catch(() => ({ connected: false as const }));
  const folderId = String(process.env.GOOGLE_DRIVE_CONTRACTS_FOLDER_ID || "").trim();
  const hasScope = hasGoogleDriveBackupScope(auth);
  return {
    connected: Boolean(auth?.connected),
    hasDriveScope: hasScope,
    folderIdConfigured: Boolean(folderId),
    mode: hasScope ? "google_oauth" : "none",
    email: "email" in auth ? auth.email : undefined,
  };
}

function escapeDriveQueryLiteral(value: string): string {
  return String(value || "")
    .replace(/\\/g, "\\\\")
    .replace(/'/g, "\\'");
}

async function findOrCreateFolder(
  accessToken: string,
  name: string,
  parentId?: string
): Promise<string> {
  const cacheKey = `${parentId || "root"}::${name}`;
  const cached = subfolderCache.get(cacheKey);
  if (cached) return cached;

  const parentClause = parentId ? ` and '${escapeDriveQueryLiteral(parentId)}' in parents` : "";
  const q = `mimeType = 'application/vnd.google-apps.folder' and name = '${escapeDriveQueryLiteral(
    name
  )}' and trashed = false${parentClause}`;

  const searchUrl = `${DRIVE_FILES_API}?q=${encodeURIComponent(
    q
  )}&fields=files(id,name)&supportsAllDrives=true&includeItemsFromAllDrives=true&pageSize=5`;

  const searchRes = await fetch(searchUrl, {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: "no-store",
  });

  if (!searchRes.ok) {
    const txt = await searchRes.text().catch(() => "");
    throw new Error(`Drive search folder failed (${searchRes.status}): ${txt.slice(0, 180)}`);
  }

  const searchJson = (await searchRes.json()) as { files?: Array<{ id?: string }> };
  const existingId = searchJson.files?.[0]?.id;
  if (existingId) {
    subfolderCache.set(cacheKey, existingId);
    return existingId;
  }

  const createBody: Record<string, unknown> = {
    name,
    mimeType: "application/vnd.google-apps.folder",
  };
  if (parentId) {
    createBody.parents = [parentId];
  }

  const createRes = await fetch(
    `${DRIVE_FILES_API}?fields=id&supportsAllDrives=true`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(createBody),
      cache: "no-store",
    }
  );

  if (!createRes.ok) {
    const txt = await createRes.text().catch(() => "");
    throw new Error(`Drive create folder failed (${createRes.status}): ${txt.slice(0, 180)}`);
  }

  const created = (await createRes.json()) as { id?: string };
  if (!created.id) {
    throw new Error("Drive create folder did not return id");
  }
  subfolderCache.set(cacheKey, created.id);
  return created.id;
}

async function findExistingFileId(
  accessToken: string,
  fileName: string,
  parentId: string
): Promise<string | null> {
  const q = `name = '${escapeDriveQueryLiteral(
    fileName
  )}' and '${escapeDriveQueryLiteral(parentId)}' in parents and trashed = false`;
  const url = `${DRIVE_FILES_API}?q=${encodeURIComponent(
    q
  )}&fields=files(id)&supportsAllDrives=true&includeItemsFromAllDrives=true&pageSize=1`;

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: "no-store",
  });
  if (!res.ok) return null;
  const json = (await res.json()) as { files?: Array<{ id?: string }> };
  return json.files?.[0]?.id || null;
}

function buildMultipartDriveBody(
  metadata: Record<string, unknown>,
  contentType: string,
  buffer: Buffer
): { body: Buffer; boundary: string } {
  const boundary = `tda_drive_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  const part1 =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: ${contentType}\r\n\r\n`;
  const closing = `\r\n--${boundary}--\r\n`;

  return {
    boundary,
    body: Buffer.concat([
      Buffer.from(part1, "utf8"),
      buffer,
      Buffer.from(closing, "utf8"),
    ]),
  };
}

/**
 * Esegue il doppio backup del file su Google Drive (riutilizzando la cartella
 * esistente del cliente configurata in `GOOGLE_DRIVE_CONTRACTS_FOLDER_ID`).
 */
export async function uploadFileToGoogleDrive(params: {
  fileName: string;
  contentType: string;
  buffer: Buffer;
  subfolder: GDriveBackupSubfolder;
}): Promise<GDriveBackupResult> {
  try {
    if (process.env.TDA_LOCAL_ONLY === "1") {
      return { ok: true, skipped: true, reason: "local_only_mode" };
    }

    // Canale 1 (zero intervento utente): ponte webhook n8n autenticato con Drive OAuth attivo
    if (isN8nDriveBridgeConfigured()) {
      const webhookUrl = String(process.env.GDRIVE_BACKUP_WEBHOOK_URL || "").trim();
      const webhookSecret = String(process.env.GDRIVE_BACKUP_WEBHOOK_SECRET || "").trim();
      const targetFolderId = resolveTargetFolderIdFromEnv(params.subfolder);

      const bridgeRes = await fetch(webhookUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-tda-backup-secret": webhookSecret,
        },
        body: JSON.stringify({
          fileName: params.fileName,
          contentType: params.contentType,
          subfolder: params.subfolder,
          folderId: targetFolderId,
          contentBase64: params.buffer.toString("base64"),
        }),
        cache: "no-store",
      });

      if (!bridgeRes.ok) {
        const errTxt = await bridgeRes.text().catch(() => "");
        const retryable =
          bridgeRes.status >= 500 || bridgeRes.status === 429 || bridgeRes.status === 401;
        return {
          ok: false,
          error: `n8n Drive bridge HTTP ${bridgeRes.status}: ${errTxt.slice(0, 180)}`,
          retryable,
        };
      }

      const json = (await bridgeRes.json().catch(() => ({}))) as {
        ok?: boolean;
        fileId?: string;
        webViewLink?: string;
      };
      return {
        ok: true,
        fileId: json.fileId,
        webViewLink: json.webViewLink,
      };
    }

    const auth = await getGCalAuthCloud();
    if (!auth?.connected) {
      return { ok: true, skipped: true, reason: "google_not_connected" };
    }
    if (!hasGoogleDriveBackupScope(auth)) {
      return { ok: true, skipped: true, reason: "drive_scope_missing" };
    }

    const tokenInfo = await getValidGCalAccessToken(auth);
    if (!tokenInfo?.accessToken) {
      return {
        ok: false,
        error: "Impossibile ottenere un access token Google valido per il backup Drive.",
        retryable: true,
      };
    }

    if (tokenInfo.updated) {
      await saveGCalAuthCloud({
        ...auth,
        access_token: tokenInfo.accessToken,
        expires_at: tokenInfo.expiresAt,
      }).catch(() => undefined);
    }

    const configuredRootId = String(process.env.GOOGLE_DRIVE_CONTRACTS_FOLDER_ID || "").trim();
    let rootFolderId = configuredRootId || String(auth.gdrive_root_folder_id || "").trim();

    if (!rootFolderId) {
      rootFolderId = await findOrCreateFolder(tokenInfo.accessToken, DEFAULT_ROOT_FOLDER_NAME);
      await saveGCalAuthCloud({
        ...auth,
        access_token: tokenInfo.accessToken,
        expires_at: tokenInfo.expiresAt,
        gdrive_root_folder_id: rootFolderId,
      }).catch(() => undefined);
    }

    const targetFolderId = await findOrCreateFolder(
      tokenInfo.accessToken,
      params.subfolder,
      rootFolderId
    );

    const existingFileId = await findExistingFileId(
      tokenInfo.accessToken,
      params.fileName,
      targetFolderId
    );

    const metadata = existingFileId
      ? { name: params.fileName, mimeType: params.contentType }
      : { name: params.fileName, parents: [targetFolderId], mimeType: params.contentType };

    const { body, boundary } = buildMultipartDriveBody(
      metadata,
      params.contentType,
      params.buffer
    );

    const uploadUrl = existingFileId
      ? `${DRIVE_UPLOAD_API}/${encodeURIComponent(
          existingFileId
        )}?uploadType=multipart&supportsAllDrives=true&fields=id,webViewLink`
      : `${DRIVE_UPLOAD_API}?uploadType=multipart&supportsAllDrives=true&fields=id,webViewLink`;

    const uploadRes = await fetch(uploadUrl, {
      method: existingFileId ? "PATCH" : "POST",
      headers: {
        Authorization: `Bearer ${tokenInfo.accessToken}`,
        "Content-Type": `multipart/related; boundary=${boundary}`,
      },
      body: new Uint8Array(body),
      cache: "no-store",
    });

    if (!uploadRes.ok) {
      const errTxt = await uploadRes.text().catch(() => "");
      const retryable = uploadRes.status >= 500 || uploadRes.status === 429 || uploadRes.status === 401;
      return {
        ok: false,
        error: `Google Drive upload HTTP ${uploadRes.status}: ${errTxt.slice(0, 180)}`,
        retryable,
      };
    }

    const json = (await uploadRes.json()) as { id?: string; webViewLink?: string };
    return {
      ok: true,
      fileId: json.id,
      webViewLink: json.webViewLink,
    };
  } catch (err: any) {
    return {
      ok: false,
      error: err?.message || "Errore backup Google Drive",
      retryable: true,
    };
  }
}
