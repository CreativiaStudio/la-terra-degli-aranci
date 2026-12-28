import { NextRequest, NextResponse } from "next/server";
import { resolveStaffRoleFromRequest } from "@/lib/session";
import { checkSesHealth, getSesConfigSummary } from "@/lib/emailSes";
import {
  createEmailCampaign,
  getEcosystemEmailAudience,
  listCampaignsWithStats,
} from "@/lib/emailCampaigns";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const role = await resolveStaffRoleFromRequest(req);
  if (role !== "admin") {
    return NextResponse.json(
      { error: "Accesso negato: solo Direzione" },
      { status: 401 }
    );
  }

  try {
    const [campaigns, sesHealth, audience] = await Promise.all([
      listCampaignsWithStats(),
      checkSesHealth().catch((err: any) => ({
        ok: false,
        configured: getSesConfigSummary().configured,
        detail: err?.message || "Errore verifica SES",
      })),
      getEcosystemEmailAudience(),
    ]);

    return NextResponse.json({
      sesConfig: getSesConfigSummary(),
      sesHealth,
      campaigns,
      ecosystemAudienceSummary: {
        totalRawWithEmail: audience.totalRawWithEmail,
        eligibleCount: audience.eligibleCount,
        unsubscribedCount: audience.unsubscribedCount,
        suppressedCount: audience.suppressedCount,
        availableTags: audience.availableTags,
      },
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "Errore lettura campagne email" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const role = await resolveStaffRoleFromRequest(req);
  if (role !== "admin") {
    return NextResponse.json(
      { error: "Accesso negato: solo Direzione" },
      { status: 401 }
    );
  }

  const body = await req.json().catch(() => null);
  if (!body || !String(body.name || "").trim() || !String(body.subject || "").trim()) {
    return NextResponse.json(
      { error: "Nome campagna e oggetto sono obbligatori." },
      { status: 400 }
    );
  }

  const ctaUrl = String(body.ctaUrl || "").trim();
  let ctaValid = false;
  try {
    const parsed = new URL(ctaUrl);
    ctaValid = parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    ctaValid = false;
  }
  if (!ctaValid) {
    return NextResponse.json(
      { error: "Inserisci un link Call To Action valido (https://...)." },
      { status: 400 }
    );
  }

  try {
    const created = await createEmailCampaign({
      name: String(body.name),
      subject: String(body.subject),
      previewText: String(body.previewText || ""),
      bodyText: String(body.bodyText || ""),
      heroImageUrl: body.heroImageUrl ? String(body.heroImageUrl) : null,
      eventDateLabel: body.eventDateLabel ? String(body.eventDateLabel) : null,
      eventLocationLabel: body.eventLocationLabel ? String(body.eventLocationLabel) : null,
      eventHighlightLabel: body.eventHighlightLabel ? String(body.eventHighlightLabel) : null,
      ctaLabel: String(body.ctaLabel || "Prenota il tuo posto"),
      ctaUrl,
      templateStyle:
        body.templateStyle === "gala_dark_gold" ? "gala_dark_gold" : "editorial_light",
      audienceFilter:
        body.audience_filter &&
        typeof body.audience_filter === "object" &&
        !Array.isArray(body.audience_filter)
          ? body.audience_filter
          : body.audienceFilter &&
              typeof body.audienceFilter === "object" &&
              !Array.isArray(body.audienceFilter)
            ? body.audienceFilter
            : undefined,
      createdBy: "Direzione Admin",
    });

    return NextResponse.json({ ok: true, campaign: created }, { status: 201 });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "Errore creazione campagna" },
      { status: 500 }
    );
  }
}
