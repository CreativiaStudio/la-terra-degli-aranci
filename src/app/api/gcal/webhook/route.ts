import { NextRequest, NextResponse } from "next/server";
import { getGCalAuthCloud } from "@/lib/gcalCloudStore";
import { syncGoogleCalendarLive } from "@/lib/calendarSyncEngine";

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
      return NextResponse.json({ error: "Token canale non valido" }, { status: 401 });
    }

    if (resourceState === "sync") {
      return NextResponse.json({ ok: true, state: "sync_acknowledged" });
    }

    const result = await syncGoogleCalendarLive({ force: true });
    return NextResponse.json({
      ok: Boolean(result.success),
      count: result.count ?? 0,
      anomaliesCount: result.anomaliesCount ?? 0,
      error: result.error,
    });
  } catch (err: any) {
    console.error("[gcal/webhook] Errore ricezione notifica push:", err);
    return NextResponse.json(
      { ok: false, error: err?.message || "Errore interno webhook" },
      { status: 500 }
    );
  }
}
