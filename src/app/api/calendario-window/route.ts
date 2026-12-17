import { NextRequest, NextResponse } from "next/server";
import { loadCalendarioPageData } from "@/lib/calendarioLoader";
import { resolveStaffRoleFromRequest } from "@/lib/session";

export const dynamic = "force-dynamic";

/**
 * Caricamento on-demand di una finestra calendario (-3 / +12 mesi intorno a `month`).
 * Autorizza esclusivamente `admin` e `segreteria` verificati lato server
 * (ignora qualsiasi parametro query client per decidere i dati economici).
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

    const includeFinancials = role === "admin";
    const payload = await loadCalendarioPageData({
      includeFinancials,
      centerMonth: rawMonth || undefined,
    });

    return NextResponse.json({
      quotes: payload.quotes,
      gcalEvents: payload.gcalEvents,
      localAppointments: payload.localAppointments,
      paidQuoteIds: payload.paidQuoteIds,
      loadedWindow: payload.loadedWindow,
    });
  } catch (err: any) {
    console.error("[api/calendario-window] Errore:", err);
    return NextResponse.json(
      { error: err?.message || "Errore caricamento finestra calendario" },
      { status: 500 }
    );
  }
}
