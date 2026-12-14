import { NextRequest, NextResponse } from "next/server";
import { getGCalAuthCloud } from "@/lib/gcalCloudStore";
import {
  renewExpiringGCalWatchChannels,
  syncGoogleCalendarLive,
} from "@/lib/calendarSyncEngine";
import { logActivity, logError } from "@/lib/blackbox";

export const dynamic = "force-dynamic";

/**
 * Cron di sicurezza per rinnovo automatico dei canali webhook push (scadenza ~7gg)
 * e riconciliazione giornaliera Google Calendar <-> Gestionale.
 */
export async function GET(req: NextRequest) {
  try {
    const auth = await getGCalAuthCloud();
    if (!auth.connected) {
      return NextResponse.json({
        success: true,
        skipped: true,
        reason: "Google Calendar non connesso",
      });
    }

    const origin = (process.env.NEXT_PUBLIC_APP_URL || req.nextUrl.origin).replace(/\/+$/, "");
    await renewExpiringGCalWatchChannels(origin).catch(() => undefined);
    const syncRes = await syncGoogleCalendarLive({ force: true });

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
