import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { getGCalAuthCloud, saveGCalAuthCloud } from "@/lib/gcalCloudStore";
import {
  discoverUserCalendars,
  registerGCalWatchChannels,
  syncGoogleCalendarLive,
} from "@/lib/calendarSyncEngine";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const searchParams = req.nextUrl.searchParams;
  const code = searchParams.get("code");
  const error = searchParams.get("error");
  const returnedState = searchParams.get("state") || "";
  const expectedState = req.cookies.get("tda_gcal_oauth_state")?.value || "";

  const rawReturnTo = req.cookies.get("tda_gcal_return_to")?.value || "";
  const safeReturnTo =
    rawReturnTo.startsWith("/admin/") && !rawReturnTo.includes("://") ? rawReturnTo : "";

  const clearCookieAndRedirect = (targetPath: string) => {
    const res = NextResponse.redirect(new URL(targetPath, req.url));
    res.cookies.delete("tda_gcal_oauth_state");
    res.cookies.delete("tda_gcal_return_to");
    return res;
  };

  if (error || !code) {
    return clearCookieAndRedirect(
      `/admin/calendario?gcal_error=${encodeURIComponent(error || "no_code")}`
    );
  }

  if (!expectedState || returnedState !== expectedState) {
    return clearCookieAndRedirect("/admin/calendario?gcal_error=invalid_oauth_state");
  }

  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const origin = (process.env.NEXT_PUBLIC_APP_URL || req.nextUrl.origin).replace(/\/+$/, "");
  const redirectUri = process.env.GOOGLE_REDIRECT_URI || `${origin}/api/auth/google/callback`;

  if (!clientId || !clientSecret) {
    return clearCookieAndRedirect("/admin/calendario?gcal_error=missing_credentials");
  }

  try {
    // Scambio code per access_token e refresh_token
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
      }),
      cache: "no-store",
    });

    if (!tokenRes.ok) {
      const errText = await tokenRes.text();
      console.error("Errore scambio token Google:", errText);
      return clearCookieAndRedirect("/admin/calendario?gcal_error=token_exchange_failed");
    }

    const tokenData = (await tokenRes.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      scope?: string;
    };

    const prevAuth = await getGCalAuthCloud().catch(() => ({ connected: false as const }));
    const refreshToken =
      tokenData.refresh_token || ("refresh_token" in prevAuth ? prevAuth.refresh_token : undefined);
    const grantedScope =
      tokenData.scope || ("scope" in prevAuth ? prevAuth.scope : undefined);
    const hasDriveScope =
      String(tokenData.scope || "").includes("/auth/drive") ||
      ("gdrive_enabled" in prevAuth && Boolean(prevAuth.gdrive_enabled));

    if (!refreshToken) {
      return clearCookieAndRedirect("/admin/calendario?gcal_error=missing_refresh_token");
    }

    let email = "segreteriatda@gmail.com";
    if (tokenData.access_token) {
      try {
        const userinfoRes = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
          headers: { Authorization: `Bearer ${tokenData.access_token}` },
          cache: "no-store",
        });
        if (userinfoRes.ok) {
          const userData = (await userinfoRes.json()) as { email?: string };
          if (userData.email) email = userData.email;
        }
      } catch (e) {
        console.warn("Impossibile recuperare email userinfo:", e);
      }
    }

    const calendars = tokenData.access_token
      ? await discoverUserCalendars(tokenData.access_token)
      : [{ id: "primary", summary: "La Terra degli Aranci", role: "tda" as const, primary: true }];

    const primaryCal = calendars.find((c) => c.primary) || calendars[0];
    const webhookToken =
      ("webhook_token" in prevAuth && prevAuth.webhook_token) ||
      crypto.randomBytes(24).toString("hex");

    // Salva le credenziali cifrate su Cloudflare R2 + cache locale
    await saveGCalAuthCloud({
      connected: true,
      email,
      refresh_token: refreshToken,
      access_token: tokenData.access_token,
      expires_at: Date.now() + Number(tokenData.expires_in || 3600) * 1000,
      last_synced_at: new Date().toISOString(),
      calendar_id: primaryCal?.id || "primary",
      selected_calendars: calendars,
      webhook_token: webhookToken,
      scope: grantedScope,
      gdrive_enabled: hasDriveScope,
      gdrive_root_folder_id:
        "gdrive_root_folder_id" in prevAuth ? prevAuth.gdrive_root_folder_id : undefined,
    });

    // Primo sync immediato per importare tutti gli eventi e clienti
    try {
      await syncGoogleCalendarLive({ force: true });
    } catch (syncErr) {
      console.warn("Primo sync live fallito:", syncErr);
    }

    // Attiva webhook push in tempo reale (non bloccante)
    try {
      await registerGCalWatchChannels(origin);
    } catch (watchErr) {
      console.warn("Registrazione webhook push Google Calendar non riuscita:", watchErr);
    }

    if (safeReturnTo) {
      const sep = safeReturnTo.includes("?") ? "&" : "?";
      return clearCookieAndRedirect(`${safeReturnTo}${sep}gdrive_connected=1`);
    }
    return clearCookieAndRedirect("/admin/calendario?gcal_connected=1");
  } catch (err: any) {
    console.error("Errore OAuth callback Google:", err);
    return clearCookieAndRedirect(
      `/admin/calendario?gcal_error=${encodeURIComponent(err?.message || "unknown")}`
    );
  }
}
