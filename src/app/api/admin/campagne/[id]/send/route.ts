import { NextRequest, NextResponse } from "next/server";
import { resolveStaffRoleFromRequest } from "@/lib/session";
import { getServiceSupabase } from "@/lib/supabase";
import {
  dispatchCampaignEmails,
  getEcosystemEmailAudience,
} from "@/lib/emailCampaigns";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const role = await resolveStaffRoleFromRequest(req);
  if (role !== "admin") {
    return NextResponse.json(
      { error: "Accesso negato: solo Direzione" },
      { status: 401 }
    );
  }

  const { id } = await context.params;
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "Richiesta non valida." }, { status: 400 });
  }

  const mode = body.mode === "live" ? "live" : "test";

  if (mode === "test") {
    const rawList: string[] = Array.isArray(body.testEmails)
      ? body.testEmails
      : String(body.testEmail || "")
          .split(/[,;\s]+/)
          .filter(Boolean);

    const cleanEmails = Array.from(
      new Set(rawList.map((e) => String(e || "").trim().toLowerCase()).filter((e) => EMAIL_RE.test(e)))
    ).slice(0, 5);

    if (cleanEmails.length === 0) {
      return NextResponse.json(
        { success: false, error: "Inserisci almeno un indirizzo email valido per il test." },
        { status: 400 }
      );
    }

    const recipientName = String(body.testRecipientName || "").trim();
    const res = await dispatchCampaignEmails({
      campaignId: id,
      isTest: true,
      recipients: cleanEmails.map((email) => ({ email, name: recipientName })),
      actor: "Direzione Admin (Test)",
    });

    return NextResponse.json(res, { status: res.success ? 200 : 400 });
  }

  // Modalità LIVE: richiede doppia conferma esplicita "INVIA"
  if (String(body.confirmPhrase || "").trim().toUpperCase() !== "INVIA") {
    return NextResponse.json(
      {
        success: false,
        error: 'Conferma mancante: scrivi "INVIA" per autorizzare l\'invio ai clienti dell\'ecosistema.',
      },
      { status: 400 }
    );
  }

  const supabase = getServiceSupabase();
  const { data: campRow, error: campErr } = await supabase
    .from("email_campaigns")
    .select("id,audience_filter")
    .eq("id", id)
    .maybeSingle();

  if (campErr || !campRow) {
    return NextResponse.json(
      { success: false, error: "Campagna non trovata." },
      { status: 404 }
    );
  }

  const persistedTag =
    campRow.audience_filter &&
    typeof campRow.audience_filter === "object" &&
    !Array.isArray(campRow.audience_filter)
      ? String((campRow.audience_filter as Record<string, any>).selectedTag || "ALL")
      : "ALL";

  const selectedTag =
    (body.selectedTag !== undefined ? String(body.selectedTag || "ALL") : persistedTag).trim() ||
    "ALL";

  const audience = await getEcosystemEmailAudience({ campaignId: id });
  const explicitEmailsSet =
    Array.isArray(body.selectedEmails) && body.selectedEmails.length > 0
      ? new Set(
          body.selectedEmails
            .map((e: unknown) => String(e || "").trim().toLowerCase())
            .filter((e: string) => EMAIL_RE.test(e))
        )
      : null;

  let eligible = audience.contacts.filter(
    (c) => !c.isUnsubscribed && !c.isSuppressed && !c.alreadySentInCampaign
  );

  if (selectedTag && selectedTag !== "ALL") {
    const targetLower = selectedTag.toLowerCase();
    eligible = eligible.filter(
      (c) =>
        c.tags.some((t) => String(t || "").trim().toLowerCase() === targetLower) ||
        String(c.segment || "").trim().toLowerCase() === targetLower
    );
  }

  if (explicitEmailsSet) {
    eligible = eligible.filter((c) => explicitEmailsSet.has(c.email));
  }

  // Cap sicuro per singolo turno HTTP (Vercel 60s -> max 200 email/batch ~20s, idempotente su eventuali chunk successivi)
  const chunkLimit = Math.min(Math.max(Number(body.batchLimit || 200), 1), 250);
  const batchToSend = eligible.slice(0, chunkLimit);
  const remainingAfterBatch = Math.max(0, eligible.length - batchToSend.length);

  if (batchToSend.length === 0) {
    return NextResponse.json(
      {
        success: false,
        error: "Nessun cliente idoneo rimanente per questo filtro/campagna.",
        remainingAfterBatch: 0,
      },
      { status: 400 }
    );
  }

  const res = await dispatchCampaignEmails({
    campaignId: id,
    isTest: false,
    recipients: batchToSend.map((c) => ({
      email: c.email,
      name: c.name,
      clientId: c.clientId,
    })),
    actor: "Direzione Admin (Campagna Live)",
  });

  return NextResponse.json(
    {
      ...res,
      remainingAfterBatch,
    },
    { status: res.success ? 200 : 400 }
  );
}
