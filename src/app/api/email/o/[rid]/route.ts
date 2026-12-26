import { NextRequest, NextResponse } from "next/server";
import {
  isPrivacyProxyUserAgent,
  recordCampaignTrackingEvent,
} from "@/lib/emailCampaigns";

export const dynamic = "force-dynamic";

/** GIF trasparente 1x1 (43 byte) */
const TRANSPARENT_1X1_GIF = Buffer.from(
  "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
  "base64"
);

/**
 * Endpoint pubblico pixel di apertura/lettura email (/api/email/o/[rid].gif).
 * Deduplicato automaticamente entro 45s rispetto all'evento Open di Amazon SES SNS
 * e con rilevamento trasparente dei pre-fetch Apple Mail Privacy Protection.
 */
export async function GET(
  req: NextRequest,
  context: { params: Promise<{ rid: string }> }
) {
  const { rid } = await context.params;
  const cleanRid = String(rid || "").replace(/\.gif$/i, "").trim();
  const userAgent = req.headers.get("user-agent") || "";

  if (/^rcpt_[a-f0-9]{12,40}$/i.test(cleanRid)) {
    await recordCampaignTrackingEvent({
      recipientId: cleanRid,
      eventType: "open",
      source: "first_party_pixel",
      isProxyPrefetch: isPrivacyProxyUserAgent(userAgent),
      userAgent,
      occurredAt: new Date().toISOString(),
    }).catch(() => undefined);
  }

  return new NextResponse(TRANSPARENT_1X1_GIF, {
    status: 200,
    headers: {
      "Content-Type": "image/gif",
      "Content-Length": String(TRANSPARENT_1X1_GIF.length),
      "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0",
      Pragma: "no-cache",
      Expires: "0",
    },
  });
}
