import { NextRequest, NextResponse } from "next/server";
import { resolveAndTrackCtaClick } from "@/lib/emailCampaigns";

export const dynamic = "force-dynamic";

/**
 * Endpoint pubblico di tracciamento click CTA (es. Eventbrite).
 * Registra atomicamente il click su Supabase (incremento click totali + persone uniche + apertura implicita)
 * e reindirizza istantaneamente (302) all'URL ufficiale salvato nella campagna (mai open redirect).
 */
export async function GET(
  req: NextRequest,
  context: { params: Promise<{ rid: string }> }
) {
  const { rid } = await context.params;
  const userAgent = req.headers.get("user-agent") || "";
  const { redirectUrl } = await resolveAndTrackCtaClick({
    recipientId: rid,
    userAgent,
  });

  return NextResponse.redirect(redirectUrl, {
    status: 302,
    headers: {
      "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0",
      Pragma: "no-cache",
      Expires: "0",
    },
  });
}
