import { NextRequest, NextResponse } from "next/server";
import { resolveStaffRoleFromRequest } from "@/lib/session";
import {
  deleteDraftEmailCampaign,
  getCampaignFullDetail,
  getEcosystemEmailAudience,
  updateEmailCampaign,
} from "@/lib/emailCampaigns";

export const dynamic = "force-dynamic";

export async function GET(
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
  try {
    const [detail, audience] = await Promise.all([
      getCampaignFullDetail(id),
      getEcosystemEmailAudience({ campaignId: id }),
    ]);

    if (!detail) {
      return NextResponse.json({ error: "Campagna non trovata." }, { status: 404 });
    }

    return NextResponse.json({
      ...detail,
      audience,
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "Errore caricamento dettaglio campagna" },
      { status: 500 }
    );
  }
}

export async function PATCH(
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
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Payload non valido." }, { status: 400 });
  }

  if (body.cta_url !== undefined) {
    let ctaValid = false;
    try {
      const parsed = new URL(String(body.cta_url || "").trim());
      ctaValid = parsed.protocol === "https:" || parsed.protocol === "http:";
    } catch {
      ctaValid = false;
    }
    if (!ctaValid) {
      return NextResponse.json(
        { error: "URL CTA non valido: inserisci un indirizzo https:// completo e valido." },
        { status: 400 }
      );
    }
  }

  if (body.template_style !== undefined) {
    if (body.template_style !== "editorial_light" && body.template_style !== "gala_dark_gold") {
      return NextResponse.json(
        { error: "Stile layout non valido: usa 'editorial_light' o 'gala_dark_gold'." },
        { status: 400 }
      );
    }
  }

  if (body.audience_filter !== undefined) {
    if (
      body.audience_filter === null ||
      typeof body.audience_filter !== "object" ||
      Array.isArray(body.audience_filter)
    ) {
      return NextResponse.json(
        { error: "Filtro pubblico non valido." },
        { status: 400 }
      );
    }
  }

  try {
    const updated = await updateEmailCampaign(id, {
      name: body.name,
      subject: body.subject,
      preview_text: body.preview_text,
      body_text: body.body_text,
      hero_image_url: body.hero_image_url,
      event_date_label: body.event_date_label,
      event_location_label: body.event_location_label,
      event_highlight_label: body.event_highlight_label,
      cta_label: body.cta_label,
      cta_url: body.cta_url,
      template_style: body.template_style,
      audience_filter: body.audience_filter,
    });

    return NextResponse.json({ ok: true, campaign: updated });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "Errore salvataggio modifiche campagna" },
      { status: 500 }
    );
  }
}

export async function DELETE(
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
  try {
    await deleteDraftEmailCampaign(id);
    return NextResponse.json({ ok: true });
  } catch (err: any) {
    const msg = err?.message || "Errore eliminazione bozza campagna";
    const status = /non trovata/i.test(msg) ? 404 : 400;
    return NextResponse.json({ error: msg }, { status });
  }
}
