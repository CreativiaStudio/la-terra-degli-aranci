import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { getServerSession } from "@/lib/auth";

export const dynamic = "force-dynamic";

function safeComparePin(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Verifica lato server il PIN amministrativo a 4 cifre per accedere alla tab
 * riservata "Area Extra & Fornitori" in /admin/cassa.
 * Accessibile esclusivamente a sessioni autenticate con ruolo `admin`.
 */
export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession();
    if (!session || session.role !== "admin") {
      return NextResponse.json(
        { ok: false, error: "Accesso riservato esclusivamente all'Amministrazione." },
        { status: 403 }
      );
    }

    const body = await request.json().catch(() => ({}));
    const pin = String(body?.pin || "").trim();

    if (!/^\d{4}$/.test(pin)) {
      return NextResponse.json(
        { ok: false, error: "Inserisci un PIN numerico valido di 4 cifre." },
        { status: 400 }
      );
    }

    const expectedPin = String(process.env.CASSA_EXTRA_PIN || "2026").trim();
    if (!safeComparePin(pin, expectedPin)) {
      return NextResponse.json(
        { ok: false, error: "PIN non corretto. Riprova." },
        { status: 401 }
      );
    }

    return NextResponse.json({ ok: true });
  } catch (err: any) {
    return NextResponse.json(
      { ok: false, error: err?.message || "Errore verifica PIN." },
      { status: 500 }
    );
  }
}
