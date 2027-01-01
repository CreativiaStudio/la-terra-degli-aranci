import { NextRequest, NextResponse } from "next/server";
import { getGCalAuthCloud } from "@/lib/gcalCloudStore";
import {
  renewExpiringGCalWatchChannels,
  syncGoogleCalendarLive,
} from "@/lib/calendarSyncEngine";
import { logActivity, logError } from "@/lib/blackbox";
import { drainPendingR2Outbox } from "@/lib/documentVault";
import { runSystemConnectionsHealthCheck } from "@/lib/systemHealthMonitor";
import { runOptionLifecycleSweep } from "@/lib/optionLifecycleEngine";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Cron di sicurezza per rinnovo automatico dei canali webhook push (scadenza ~7gg)
 * e riconciliazione giornaliera Google Calendar <-> Gestionale.
 */
export async function GET(req: NextRequest) {
  try {
    const auth = await getGCalAuthCloud();
    if (!auth.connected) {
      const [outboxDrain, health, optionSweep] = await Promise.all([
        drainPendingR2Outbox().catch(() => null),
        runSystemConnectionsHealthCheck({ logToBlackbox: true }).catch(() => null),
        runOptionLifecycleSweep({ now: new Date() }).catch(() => null),
      ]);
      logError(
        "SISTEMA",
        "Google Calendar Cron",
        "CONNESSIONE_GCAL_KO",
        new Error("Google Calendar risulta disconnesso durante il cron giornaliero.")
      );
      return NextResponse.json({
        success: true,
        skipped: true,
        outboxDrain,
        health,
        optionSweep,
        reason: "Google Calendar non connesso",
      });
    }

    const origin = (process.env.NEXT_PUBLIC_APP_URL || req.nextUrl.origin).replace(/\/+$/, "");
    // Esegue health check (sola lettura) in parallelo al fullSync 1:1;
    // tutti i writer di gcal/auth.enc.json (sync -> watch renew -> outbox Drive) restano serializzati senza race.
    const [health, syncRes] = await Promise.all([
      runSystemConnectionsHealthCheck({ logToBlackbox: true }).catch(() => null),
      syncGoogleCalendarLive({ force: true, fullSync: true }),
    ]);
    const [, optionSweep] = await Promise.all([
      renewExpiringGCalWatchChannels(origin).catch(() => undefined),
      runOptionLifecycleSweep({ now: new Date() }).catch(() => null),
    ]);
    const outboxDrain = await drainPendingR2Outbox().catch(() => null);

    if (!syncRes.success) {
      logError(
        "EVENTI",
        "Google Calendar Cron",
        "GCAL_CRON_ERRORE",
        new Error(syncRes.error || "Sync cron Google Calendar non riuscita"),
        { error: syncRes.error }
      );
    } else {
      logActivity({
        category: "EVENTI",
        actor: "Google Calendar Cron",
        action: "GCAL_CRON_COMPLETATO",
        message: `Cron sync Google Calendar completato: ${syncRes.count ?? 0} eventi elaborati`,
        metadata: { count: syncRes.count ?? 0, anomaliesCount: syncRes.anomaliesCount ?? 0 },
      });
    }

    return NextResponse.json({
      success: syncRes.success,
      count: syncRes.count ?? 0,
      anomaliesCount: syncRes.anomaliesCount ?? 0,
      outboxDrain,
      health,
      optionSweep,
      error: syncRes.error,
      timestamp: new Date().toISOString(),
    });
  } catch (err: any) {
    console.error("[cron/gcal-sync] Errore cron sync:", err);
    logError("EVENTI", "Google Calendar Cron", "GCAL_CRON_ERRORE", err);
    return NextResponse.json(
      { success: false, error: err?.message || "Errore cron sync" },
      { status: 500 }
    );
  }
}
