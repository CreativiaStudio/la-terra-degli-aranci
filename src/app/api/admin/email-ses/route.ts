import { NextRequest, NextResponse } from "next/server";
import { resolveStaffRoleFromRequest } from "@/lib/session";
import {
  checkSesHealth,
  getEmailOutboxRecords,
  getEmailSuppressionMap,
  getSesConfigSummary,
  sendSesEmail,
} from "@/lib/emailSes";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const role = await resolveStaffRoleFromRequest(req);
  if (role !== "admin") {
    return NextResponse.json({ error: "Accesso negato: solo Direzione" }, { status: 401 });
  }

  const [health, records, suppressions] = await Promise.all([
    checkSesHealth().catch((err: any) => ({
      ok: false,
      configured: getSesConfigSummary().configured,
      detail: err?.message || "Errore verifica SES",
    })),
    getEmailOutboxRecords({ includeDemo: true }),
    getEmailSuppressionMap(),
  ]);

  const stats = records.reduce(
    (acc, r) => {
      acc.total += 1;
      acc.byStatus[r.status] = (acc.byStatus[r.status] || 0) + 1;
      return acc;
    },
    { total: 0, byStatus: {} as Record<string, number> }
  );

  return NextResponse.json({
    config: getSesConfigSummary(),
    health,
    stats,
    outbox: records.slice(0, 50),
    suppressionsCount: Object.keys(suppressions).length,
  });
}

export async function POST(req: NextRequest) {
  const role = await resolveStaffRoleFromRequest(req);
  if (role !== "admin") {
    return NextResponse.json({ error: "Accesso negato: solo Direzione" }, { status: 401 });
  }

  const body = await req.json().catch(() => null);
  const to = String(body?.to || "").trim();
  const subject =
    String(body?.subject || "").trim() ||
    "Test invio Amazon SES Milano — Ecosistema La Terra degli Aranci";
  const text =
    String(body?.bodyText || "").trim() ||
    "Messaggio di verifica dal gestionale Ecosistema La Terra degli Aranci tramite Amazon SES Milano (eu-south-1). Brevo e sito WordPress restano separati e intatti.";

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
    return NextResponse.json(
      { success: false, error: "Inserisci un indirizzo email destinatario valido." },
      { status: 400 }
    );
  }

  const res = await sendSesEmail({
    to,
    subject,
    text,
    templateKey: "admin_test",
    actor: "Direzione Admin",
  });

  return NextResponse.json(res, { status: res.success ? 200 : 400 });
}
