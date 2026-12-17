import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { logActivity, logError } from "@/lib/blackbox";
import { applySesTrackingEvent, verifyAndParseSnsEnvelope } from "@/lib/emailSes";

export const dynamic = "force-dynamic";

const SNS_SUBSCRIBE_URL_RE = /^https:\/\/sns\.[a-z0-9-]+\.amazonaws\.com\//;

function verifyOptionalWebhookToken(req: NextRequest): boolean {
  const secret = String(process.env.AWS_SES_WEBHOOK_SECRET || "").trim();
  if (!secret) return true;
  const provided =
    req.nextUrl.searchParams.get("token") ||
    req.headers.get("x-webhook-token") ||
    "";
  if (!provided) return false;
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(secret, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Webhook pubblico Amazon SNS per eventi delivery/open/click/bounce/complaint di Amazon SES.
 * Protetto da firma crittografica SNS (SigningCertURL AWS + TopicArn + RSA) ed eventuale token condiviso.
 */
export async function POST(req: NextRequest) {
  if (!verifyOptionalWebhookToken(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const rawBody = await req.text().catch(() => "");
  if (!rawBody) {
    return NextResponse.json({ error: "Body vuoto" }, { status: 400 });
  }

  const verified = await verifyAndParseSnsEnvelope(rawBody);
  if (!verified.valid) {
    logError(
      "SISTEMA",
      "Webhook Amazon SES SNS",
      "SES_SNS_FIRMA_NON_VALIDA",
      new Error(verified.reason || "Verifica firma SNS fallita"),
      { reason: verified.reason }
    );
    return NextResponse.json(
      { error: "Firma SNS non valida", reason: verified.reason },
      { status: 403 }
    );
  }

  if (verified.type === "SubscriptionConfirmation") {
    const subUrl = String(verified.subscribeUrl || "").trim();
    if (!SNS_SUBSCRIBE_URL_RE.test(subUrl)) {
      return NextResponse.json({ error: "SubscribeURL non valido" }, { status: 403 });
    }
    const subRes = await fetch(subUrl, { method: "GET" }).catch(() => null);
    if (!subRes || !subRes.ok) {
      return NextResponse.json(
        { error: "Conferma sottoscrizione SNS fallita" },
        { status: 502 }
      );
    }
    logActivity({
      category: "SISTEMA",
      actor: "Webhook Amazon SES SNS",
      action: "SES_SNS_SUBSCRIBED",
      message: `Sottoscrizione SNS confermata automaticamente per ${verified.topicArn}`,
      metadata: { messageId: verified.messageId, topicArn: verified.topicArn },
    });
    return NextResponse.json({ ok: true, subscribed: true });
  }

  if (verified.type === "Notification" && verified.messageRaw) {
    let parsedMessage: Record<string, any>;
    try {
      parsedMessage = JSON.parse(verified.messageRaw);
    } catch {
      return NextResponse.json({ ok: true, ignored: "non_json_message" });
    }
    const result = await applySesTrackingEvent(parsedMessage);
    return NextResponse.json({ ok: true, ...result });
  }

  return NextResponse.json({ ok: true });
}
