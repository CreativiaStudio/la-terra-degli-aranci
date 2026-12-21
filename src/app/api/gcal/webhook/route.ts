import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { getGCalAuthCloud } from "@/lib/gcalCloudStore";
import { syncGoogleCalendarLive } from "@/lib/calendarSyncEngine";
import { invalidateDataCache } from "@/lib/dataHelper";
import { invalidateGCalProjectionCache } from "@/lib/gcalProjection";
import { logActivity, logError } from "@/lib/blackbox";

export const dynamic = "force-dynamic";

/**
 * Webhook Push Notification di Google Calendar:
 * riceve le notifiche in tempo reale da Google quando la segreteria
 * crea, modifica o elimina un evento direttamente su Google Calendar.
 */
export async function POST(req: NextRequest) {
  try {
    const channelToken = req.headers.get("x-goog-channel-token") || "";
    const resourceState = req.headers.get("x-goog-resource-state") || "";

    const auth = await getGCalAuthCloud();
    if (!auth.connected || !auth.webhook_token || channelToken !== auth.webhook_token) {
      logActivity({
        level: "WARN",
        category: "EVENTI",
        actor: "Google Calendar Webhook",
        action: "GCAL_WEBHOOK_TOKEN_INVALIDO",
        message: "Chiamata webhook Google Calendar rifiutata: token canale non valido",
        metadata: { resourceState },
      });
      return NextResponse.json({ error: "Token canale non valido" }, { status: 401 });
    }

    if (resourceState === "sync") {
      return NextResponse.json({ ok: true, state: "sync_acknowledged" });
    }

    const result = await syncGoogleCalendarLive({ force: true });
    if (result.success) {
      invalidateDataCache();
      invalidateGCalProjectionCache();
      revalidatePath("/admin/calendario");
      revalidatePath("/segreteria");
      revalidatePath("/admin");
      revalidatePath("/admin/eventi");
      logActivity({
        category: "EVENTI",
        actor: "Google Calendar Webhook",
        action: "GCAL_WEBHOOK_RICEVUTO",
        message: `Webhook push Google Calendar elaborato (${resourceState || "exists"}): ${result.count ?? 0} eventi`,
        metadata: { resourceState, count: result.count ?? 0, anomaliesCount: result.anomaliesCount ?? 0 },
      });
    } else {
      logError(
        "EVENTI",
        "Google Calendar Webhook",
        "GCAL_WEBHOOK_SYNC_ERRORE",
        new Error(result.error || "Sync webhook Google Calendar fallita"),
        { resourceState }
      );
    }
    return NextResponse.json({
      ok: Boolean(result.success),
      count: result.count ?? 0,
      anomaliesCount: result.anomaliesCount ?? 0,
      error: result.error,
    });
  } catch (err: any) {
    console.error("[gcal/webhook] Errore ricezione notifica push:", err);
    logError("EVENTI", "Google Calendar Webhook", "GCAL_WEBHOOK_ERRORE", err);
    return NextResponse.json(
      { ok: false, error: err?.message || "Errore interno webhook" },
      { status: 500 }
    );
  }
}
