import { GetObjectCommand } from "@aws-sdk/client-s3";
import { BUCKET_NAME, executeR2Command } from "@/lib/r2";
import { getGCalAuthCloud } from "@/lib/gcalCloudStore";
import { getValidGCalAccessToken } from "@/lib/calendarSyncEngine";
import { getDocumentVaultHealthSummary } from "@/lib/documentVault";
import { checkSesHealth, getSesConfigSummary } from "@/lib/emailSes";
import { getGoogleDriveBackupStatus } from "@/lib/gdriveBackup";
import { isSupabasePrimaryEnabled, probeSupabaseRelationalSchema } from "@/lib/supabaseDb";
import { logError } from "@/lib/blackbox";

export interface ServiceHealthStatus {
  ok: boolean;
  detail: string;
}

export interface SystemConnectionsHealthReport {
  ok: boolean;
  checkedAt: string;
  services: {
    r2: ServiceHealthStatus;
    supabase: ServiceHealthStatus;
    gdrive: ServiceHealthStatus;
    gcal: ServiceHealthStatus;
    ses: ServiceHealthStatus;
  };
  issues: Array<{
    service: "r2" | "supabase" | "gdrive" | "gcal" | "ses";
    action: string;
    message: string;
  }>;
}

async function checkR2Health(): Promise<ServiceHealthStatus> {
  if (process.env.TDA_LOCAL_ONLY === "1") {
    return { ok: true, detail: "Modalità locale (check saltato)" };
  }
  try {
    await executeR2Command(
      new GetObjectCommand({
        Bucket: BUCKET_NAME,
        Key: "archivio/.health_probe",
      })
    );
    return { ok: true, detail: "Cloudflare R2 connesso" };
  } catch (err: any) {
    const isNotFound =
      err?.name === "NoSuchKey" ||
      err?.Code === "NoSuchKey" ||
      err?.$metadata?.httpStatusCode === 404;
    if (isNotFound) {
      return { ok: true, detail: "Cloudflare R2 connesso" };
    }
    return {
      ok: false,
      detail: err?.message || "Cloudflare R2 non raggiungibile",
    };
  }
}

async function checkSupabaseHealth(): Promise<ServiceHealthStatus> {
  if (!isSupabasePrimaryEnabled()) {
    return {
      ok: false,
      detail: "Supabase EU non configurato o non attivo",
    };
  }
  try {
    const caps = await probeSupabaseRelationalSchema();
    if (!caps.online) {
      return {
        ok: false,
        detail: "Database Supabase EU non raggiungibile",
      };
    }
    return { ok: true, detail: "Supabase EU connesso" };
  } catch (err: any) {
    return {
      ok: false,
      detail: err?.message || "Errore verifica Supabase EU",
    };
  }
}

async function checkGDriveHealth(pendingGDriveOutboxCount: number): Promise<ServiceHealthStatus> {
  try {
    const status = await getGoogleDriveBackupStatus();
    if (!status.hasDriveScope) {
      return {
        ok: false,
        detail: "Doppio backup Google Drive non autorizzato o non configurato",
      };
    }
    if (pendingGDriveOutboxCount > 0) {
      return {
        ok: false,
        detail: `${pendingGDriveOutboxCount} file in coda verso Google Drive non ancora sincronizzati`,
      };
    }
    return {
      ok: true,
      detail: status.mode === "n8n_bridge" ? "Ponte Drive n8n attivo" : "Google Drive OAuth attivo",
    };
  } catch (err: any) {
    return {
      ok: false,
      detail: err?.message || "Errore controllo Google Drive",
    };
  }
}

async function checkGCalHealth(): Promise<ServiceHealthStatus> {
  try {
    const auth = await getGCalAuthCloud();
    if (!auth?.connected) {
      return {
        ok: false,
        detail: "Google Calendar disconnesso",
      };
    }
    const token = await getValidGCalAccessToken(auth);
    if (!token?.accessToken) {
      return {
        ok: false,
        detail: "Token OAuth Google Calendar scaduto o revocato",
      };
    }
    return { ok: true, detail: "Google Calendar connesso" };
  } catch (err: any) {
    return {
      ok: false,
      detail: err?.message || "Errore controllo Google Calendar",
    };
  }
}

async function checkSesHealthSafe(): Promise<ServiceHealthStatus> {
  if (
    process.env.TDA_LOCAL_ONLY === "1" ||
    process.env.NODE_ENV === "test" ||
    !getSesConfigSummary().configured
  ) {
    return {
      ok: true,
      detail: "Amazon SES non configurato o check locale saltato",
    };
  }
  const res = await checkSesHealth();
  return { ok: res.ok, detail: res.detail };
}

/**
 * Esegue una verifica in tempo reale dei collegamenti critici
 * (Cloudflare R2, Supabase EU, Google Drive/n8n, Google Calendar e Amazon SES).
 * Se `logToBlackbox` è attivo (default true), registra automaticamente eventuali
 * anomalie nella Scatola Nera così vengono intercettate nella Campanella Notifiche.
 */
export async function runSystemConnectionsHealthCheck(options?: {
  logToBlackbox?: boolean;
}): Promise<SystemConnectionsHealthReport> {
  const checkedAt = new Date().toISOString();
  const shouldLog = options?.logToBlackbox !== false;

  const [r2Base, supabase, vaultHealth, gcal, ses] = await Promise.all([
    checkR2Health(),
    checkSupabaseHealth(),
    getDocumentVaultHealthSummary().catch(() => ({
      pendingR2OutboxCount: 0,
      pendingGDriveOutboxCount: 0,
      gdriveConnected: false,
      gdriveHasScope: false,
      gdriveFolderConfigured: false,
    })),
    checkGCalHealth(),
    checkSesHealthSafe(),
  ]);

  const r2: ServiceHealthStatus = !r2Base.ok
    ? r2Base
    : vaultHealth.pendingR2OutboxCount > 0
      ? {
          ok: false,
          detail: `${vaultHealth.pendingR2OutboxCount} documenti ancora parcheggiati in coda Supabase verso R2`,
        }
      : r2Base;

  const gdrive = await checkGDriveHealth(vaultHealth.pendingGDriveOutboxCount);

  const services = { r2, supabase, gdrive, gcal, ses };
  const issues: SystemConnectionsHealthReport["issues"] = [];

  const mappings: Array<{
    service: "r2" | "supabase" | "gdrive" | "gcal" | "ses";
    action: string;
    status: ServiceHealthStatus;
  }> = [
    { service: "r2", action: "CONNESSIONE_R2_KO", status: r2 },
    { service: "supabase", action: "CONNESSIONE_SUPABASE_KO", status: supabase },
    { service: "gdrive", action: "CONNESSIONE_GDRIVE_KO", status: gdrive },
    { service: "gcal", action: "CONNESSIONE_GCAL_KO", status: gcal },
    { service: "ses", action: "CONNESSIONE_SES_KO", status: ses },
  ];

  for (const item of mappings) {
    if (!item.status.ok) {
      issues.push({
        service: item.service,
        action: item.action,
        message: item.status.detail,
      });
      if (shouldLog) {
        logError("SISTEMA", "Monitor Collegamenti", item.action, new Error(item.status.detail), {
          service: item.service,
          checkedAt,
        });
      }
    }
  }

  return {
    ok: issues.length === 0,
    checkedAt,
    services,
    issues,
  };
}
