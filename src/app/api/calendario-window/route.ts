import { NextRequest, NextResponse } from "next/server";
import { loadCalendarioPageData } from "@/lib/calendarioLoader";
import { syncGCalIncrementalFastIfStale } from "@/lib/calendarSyncEngine";
import { readCalendarRevisionFromSupabase } from "@/lib/supabaseDb";
import { resolveStaffRoleFromRequest } from "@/lib/session";

export const dynamic = "force-dynamic";

/**
 * Caricamento on-demand di una finestra calendario (-3 / +12 mesi intorno a `month`).
 * Con `live=1` esegue prima un check incrementale single-flight su Google Calendar (throttle 3s)
 * e risponde `{ unchanged: true, rev }` se nulla è cambiato (zero egress sulle tabelle pesanti).
 * Autorizza esclusivamente `admin` e `segreteria` verificati lato server.
 */
export async function GET(req: NextRequest) {
  try {
    const role = await resolveStaffRoleFromRequest(req);
    if (!role) {
      return NextResponse.json({ error: "Autenticazione richiesta" }, { status: 401 });
    }
    if (role !== "admin" && role !== "segreteria") {
      return NextResponse.json({ error: "Accesso negato al calendario" }, { status: 403 });
    }

    const rawMonth = String(req.nextUrl.searchParams.get("month") || "").trim();
    if (rawMonth && !/^\d{4}-\d{2}$/.test(rawMonth)) {
      return NextResponse.json({ error: "Parametro month non valido (atteso YYYY-MM)" }, { status: 400 });
    }

    const isLive = req.nextUrl.searchParams.get("live") === "1";
    const sinceRev = String(req.nextUrl.searchParams.get("sinceRev") || "").trim();
    const includeFinancials = role === "admin";

    if (isLive) {
      const fast = await syncGCalIncrementalFastIfStale(3_000).catch(() => null);
      const currentRev =
        (await readCalendarRevisionFromSupabase().catch(() => null)) || fast?.lastSyncedAt || null;
      if (sinceRev && currentRev && sinceRev === currentRev && !(fast && fast.changedCount > 0)) {
        return NextResponse.json({ unchanged: true, rev: currentRev });
      }
      const payload = await loadCalendarioPageData({
        includeFinancials,
        centerMonth: rawMonth || undefined,
        forceFresh: true,
      });
      return NextResponse.json({
        unchanged: false,
        rev: payload.calendarRev || currentRev,
        quotes: payload.quotes,
        gcalEvents: payload.gcalEvents,
        localAppointments: payload.localAppointments,
        paidQuoteIds: payload.paidQuoteIds,
        loadedWindow: payload.loadedWindow,
        schedaOverrides: payload.schedaOverrides,
      });
    }

    const payload = await loadCalendarioPageData({
      includeFinancials,
      centerMonth: rawMonth || undefined,
    });

    return NextResponse.json({
      rev: payload.calendarRev || null,
      quotes: payload.quotes,
      gcalEvents: payload.gcalEvents,
      localAppointments: payload.localAppointments,
      paidQuoteIds: payload.paidQuoteIds,
      loadedWindow: payload.loadedWindow,
      schedaOverrides: payload.schedaOverrides,
    });
  } catch (err: any) {
    console.error("[api/calendario-window] Errore:", err);
    return NextResponse.json(
      { error: err?.message || "Errore caricamento finestra calendario" },
      { status: 500 }
    );
  }
}
