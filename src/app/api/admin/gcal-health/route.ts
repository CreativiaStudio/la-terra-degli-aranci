import { NextRequest, NextResponse } from "next/server";
import {
  checkGCalCloudStorageHealth,
  getGCalAuthCloud,
  getGCalSyncStateCloud,
} from "@/lib/gcalCloudStore";
import { getSupabasePrimaryHealth } from "@/lib/supabaseDb";

export const dynamic = "force-dynamic";

/**
 * Diagnostica Google Calendar Sync riservata agli amministratori (/api/admin/*).
 * Non espone alcun segreto (client secret, refresh token, access token).
 */
export async function GET(req: NextRequest) {
  const hasClientId = Boolean(process.env.GOOGLE_CLIENT_ID);
  const hasClientSecret = Boolean(process.env.GOOGLE_CLIENT_SECRET);
  const origin = (process.env.NEXT_PUBLIC_APP_URL || req.nextUrl.origin).replace(/\/+$/, "");
  const redirectUri = process.env.GOOGLE_REDIRECT_URI || `${origin}/api/auth/google/callback`;

  const [storageHealth, auth, state, supabasePrimary] = await Promise.all([
    checkGCalCloudStorageHealth(),
    getGCalAuthCloud().catch(() => ({ connected: false as const })),
    getGCalSyncStateCloud().catch(() => ({
      version: 1 as const,
      updatedAt: "",
      events: [],
      clients: [],
      syncLinks: {},
      anomalies: [],
    })),
    getSupabasePrimaryHealth().catch(() => null),
  ]);

  const activeAnomalies = (state.anomalies || []).filter((a) => !a.dismissed);

  return NextResponse.json({
    envConfigured: hasClientId && hasClientSecret,
    hasClientId,
    hasClientSecret,
    redirectUri,
    cloudStorageOk: storageHealth.ok,
    cloudStorageError: storageHealth.error || null,
    connected: Boolean(auth.connected),
    email: "email" in auth ? auth.email || null : null,
    calendars: "selected_calendars" in auth ? auth.selected_calendars || [] : [],
    eventsCount: (state.events || []).length,
    clientsCount: (state.clients || []).length,
    linksCount: Object.keys(state.syncLinks || {}).length,
    anomaliesCount: activeAnomalies.length,
    webhookChannelsCount:
      "webhook_channels" in auth && Array.isArray(auth.webhook_channels)
        ? auth.webhook_channels.length
        : 0,
    lastSyncedAt: "last_synced_at" in auth ? auth.last_synced_at || null : null,
    supabasePrimary,
  });
}
