import { NextRequest, NextResponse } from "next/server";
import { processUnsubscribeToken } from "@/lib/emailCampaigns";
import { escapeHtml } from "@/lib/emailTemplatePreview";

export const dynamic = "force-dynamic";

function renderUnsubscribePageHtml(params: {
  ok: boolean;
  emailMasked?: string;
  isTest?: boolean;
  isPreview?: boolean;
}): string {
  const title = params.isPreview
    ? "Anteprima Disiscrizione"
    : params.ok
      ? "Disiscrizione Confermata"
      : "Link non valido o già scaduto";

  const message = params.isPreview
    ? "Questa è la pagina di conferma che visualizzano gli ospiti quando cliccano sul link di disiscrizione presente nel footer delle email."
    : params.ok
      ? params.isTest
        ? `Questa era un'email di prova (${escapeHtml(params.emailMasked || "")}): il tracciamento della disiscrizione è stato registrato correttamente nel pannello test senza bloccare la tua casella.`
        : `L'indirizzo <strong>${escapeHtml(params.emailMasked || "")}</strong> è stato rimosso dalla lista inviti ed eventi de La Terra degli Aranci. Non riceverai più comunicazioni promozionali.`
      : "Non siamo riusciti a verificare questo link di disiscrizione. Se desideri rimuovere il tuo indirizzo, scrivici a info@laterradegliaranci.it e provvederemo immediatamente.";

  return `<!DOCTYPE html>
<html lang="it">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)} — La Terra degli Aranci</title>
</head>
<body style="margin:0;padding:32px 16px;background:#faf8f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1e1b18;">
  <div style="max-width:520px;margin:40px auto;background:#ffffff;border:1px solid #e6ddd0;border-radius:18px;overflow:hidden;box-shadow:0 12px 32px rgba(30,27,24,0.08);">
    <div style="background:#1e1b18;padding:28px 24px;text-align:center;border-bottom:3px solid #e58c2c;">
      <img src="https://ecosistema.laterradegliaranci.it/logo-simbolo.png" alt="La Terra degli Aranci" width="50" style="display:block;margin:0 auto 10px auto;" />
      <div style="font-family:Georgia,serif;font-size:13px;letter-spacing:2.4px;text-transform:uppercase;color:#f5c278;font-weight:700;">La Terra degli Aranci</div>
    </div>
    <div style="padding:32px 28px;text-align:center;">
      <div style="font-size:36px;margin-bottom:10px;">${params.ok || params.isPreview ? "✓" : "!"}</div>
      <h1 style="margin:0 0 12px 0;font-family:Georgia,serif;font-size:22px;color:#1e1b18;font-weight:400;">${escapeHtml(title)}</h1>
      <p style="margin:0 0 24px 0;font-size:15px;line-height:1.65;color:#514d48;">${message}</p>
      <a href="https://www.laterradegliaranci.it" style="display:inline-block;padding:12px 26px;border-radius:999px;background:#1e1b18;color:#f5c278;text-decoration:none;font-size:12px;font-weight:700;letter-spacing:1px;text-transform:uppercase;">Torna al sito ufficiale</a>
    </div>
  </div>
</body>
</html>`;
}

/** GET: pagina elegante di conferma disiscrizione (link nel footer email). */
export async function GET(
  req: NextRequest,
  context: { params: Promise<{ token: string }> }
) {
  const { token } = await context.params;
  if (token === "preview") {
    return new NextResponse(renderUnsubscribePageHtml({ ok: true, isPreview: true }), {
      status: 200,
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
    });
  }

  const res = await processUnsubscribeToken({
    token,
    oneClickHeader: false,
    userAgent: req.headers.get("user-agent") || "",
  });

  return new NextResponse(
    renderUnsubscribePageHtml({
      ok: res.ok,
      emailMasked: res.emailMasked,
      isTest: res.isTest,
    }),
    {
      status: res.ok ? 200 : res.dbError ? 503 : 400,
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
    }
  );
}

/** POST: supporto RFC 8058 One-Click Unsubscribe nativo per Gmail, Yahoo e Apple Mail. */
export async function POST(
  req: NextRequest,
  context: { params: Promise<{ token: string }> }
) {
  const { token } = await context.params;
  const res = await processUnsubscribeToken({
    token,
    oneClickHeader: true,
    userAgent: req.headers.get("user-agent") || "",
  });

  return NextResponse.json(
    { ok: res.ok },
    { status: res.ok ? 200 : res.dbError ? 503 : 400, headers: { "Cache-Control": "no-store" } }
  );
}
