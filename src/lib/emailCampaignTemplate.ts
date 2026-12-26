/**
 * emailCampaignTemplate.ts — Generatore HTML editoriale couture per Campagne Eventi
 * La Terra degli Aranci (isomorfo: client preview Desktop/Mobile + server invio Amazon SES).
 *
 * Rispetta rigorosamente il Brand Vault TDA:
 * - Palette ufficiale: #1E1B18 (Carbone Antracite), #E58C2C (Arancio/Oro Caldo TDA),
 *   #FAF8F5 (Bianco Sposa Caldo), #514D48 (Pietra di Tufo), #2D5A27 (Verde Botanico).
 * - Mai usare "Tenuta" o aggettivi kitsch.
 * - Link disiscrizione GDPR sempre visibile (con `ses:no-track` per non falsare i click).
 * - Link CTA tracciati via first-party redirect (`/api/email/c/[rid]`) con `ses:no-track`
 *   per dominio 100% brandizzato, zero doppio conteggio e tracciamento affidabile.
 */

function escapeHtml(text: unknown): string {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export type CampaignTemplateStyle = "gala_dark_gold" | "editorial_light";

export interface EventCampaignContent {
  name: string;
  slug?: string;
  subject: string;
  previewText?: string;
  bodyText: string;
  heroImageUrl?: string;
  eventDateLabel?: string;
  eventLocationLabel?: string;
  eventHighlightLabel?: string;
  ctaLabel: string;
  ctaUrl: string;
  templateStyle?: CampaignTemplateStyle;
}

export interface RenderEventCampaignParams extends EventCampaignContent {
  recipientName?: string;
  /** URL tracciato first-party (/api/email/c/[rid]) usato solo negli invii reali/test */
  trackedCtaUrl?: string;
  /** URL pixel first-party (/api/email/o/[rid].gif) usato solo negli invii reali/test */
  openPixelUrl?: string;
  /** URL disiscrizione 1-click (/api/email/unsubscribe/[token]) */
  unsubscribeUrl?: string;
  /** In anteprima admin non aggiungiamo ses:no-track né pixel */
  isPreview?: boolean;
}

export const TDA_LOGO_URL =
  "https://ecosistema.laterradegliaranci.it/logo-simbolo.png";

export const TDA_FULL_LOGO_URL =
  "https://ecosistema.laterradegliaranci.it/logo-completo.png";

export const CONCERTO_FINE_ANNO_2026_HERO_URL =
  "https://pub-ace85c0d97114c1a980199bf8afb379b.r2.dev/campagne/concerto-fine-anno-2026-hero.jpg";

export const CONCERTO_FINE_ANNO_2026_EVENTBRITE_URL =
  "https://www.eventbrite.it/e/biglietti-gran-concerto-di-fine-anno-2026-2006916355845?aff=oddtdtcreator";

export const CONCERTO_FINE_ANNO_2026_PRESET: EventCampaignContent = {
  slug: "gran-concerto-fine-anno-2026",
  name: "Gran Concerto di Fine Anno 2026",
  subject: "Gran Concerto di Fine Anno 2026 — 30 dicembre a La Terra degli Aranci",
  previewText:
    "30 dicembre – Ore 19:00 · Quartetto d'archi Orchestra Quattroequaranta, aperitivo e brindisi.",
  heroImageUrl: CONCERTO_FINE_ANNO_2026_HERO_URL,
  eventDateLabel: "30 dicembre – Ore 19:00",
  eventLocationLabel: "La Terra degli Aranci – Napoli, Vomero",
  eventHighlightLabel: "",
  ctaLabel: "Prenota il tuo posto",
  ctaUrl: CONCERTO_FINE_ANNO_2026_EVENTBRITE_URL,
  templateStyle: "editorial_light",
  bodyText: [
    "Come da tradizione, La Terra degli Aranci saluta l’anno che si conclude con una serata dedicata alla musica, alla bellezza e alla convivialità.",
    "Nella magica atmosfera natalizia della nostra struttura, il quartetto d’archi dell’Orchestra Quattroequaranta ci accompagnerà dal vivo attraverso le più belle melodie del mondo.",
    "Il programma è concepito come un viaggio musicale attraverso i continenti ed i secoli, capace di unire musica classica, tradizione popolare, melodie etniche, jazz, colonne sonore e ritmi contemporanei.",
    "A seguire, un aperitivo e un brindisi per accogliere insieme il nuovo anno.",
    "Vi aspettiamo per vivere insieme l’ultima magia dell’anno.",
  ].join("\n\n"),
};

/** Appende parametri UTM sicuri all'URL Eventbrite/destinazione preservando quelli esistenti (es. aff=oddtdtcreator). */
export function buildTrackedDestinationUrl(
  rawUrl: string,
  campaignSlug?: string
): string {
  const clean = String(rawUrl || "").trim();
  if (!/^https?:\/\//i.test(clean)) {
    return CONCERTO_FINE_ANNO_2026_EVENTBRITE_URL;
  }
  try {
    const parsed = new URL(clean);
    if (!parsed.searchParams.has("utm_source")) {
      parsed.searchParams.set("utm_source", "email");
    }
    if (!parsed.searchParams.has("utm_medium")) {
      parsed.searchParams.set("utm_medium", "ses");
    }
    if (!parsed.searchParams.has("utm_campaign")) {
      const slugClean = String(campaignSlug || "concerto_fine_anno_2026")
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, "_")
        .replace(/^_+|_+$/g, "")
        .slice(0, 64);
      parsed.searchParams.set("utm_campaign", slugClean || "tda_campagna");
    }
    return parsed.toString();
  } catch {
    return CONCERTO_FINE_ANNO_2026_EVENTBRITE_URL;
  }
}

function formatEditorialParagraphs(
  bodyText: string,
  ctaHref: string,
  noTrackAttr: string
): string {
  const normalized = String(bodyText || "").replace(/\r\n/g, "\n").trim();
  if (!normalized) return "";
  const blocks = normalized.split(/\n{2,}/).map((b) => b.trim()).filter(Boolean);

  return blocks
    .map((block, idx) => {
      const isClosingLine =
        idx === blocks.length - 1 &&
        blocks.length > 1 &&
        block.length <= 120 &&
        /vi aspettiamo|a presto|un caro saluto|direzione/i.test(block);

      // Sostituisce eventuali URL raw nel testo con link pulito verso la stessa CTA tracciata
      const linesHtml = block
        .split("\n")
        .map((line) => {
          const trimmed = line.trim();
          if (/^https?:\/\/\S+$/i.test(trimmed)) {
            return `<a href="${escapeHtml(ctaHref)}"${noTrackAttr} target="_blank" rel="noopener noreferrer" style="color:#c46f18;font-weight:700;text-decoration:underline;word-break:break-word;">${escapeHtml(trimmed)}</a>`;
          }
          return escapeHtml(line);
        })
        .join("<br/>");

      if (isClosingLine) {
        return `<p style="margin:22px 0 0 0;font-family:Georgia,'Times New Roman',serif;font-style:italic;font-size:17px;line-height:1.6;color:#1e1b18;text-align:center;">${linesHtml}</p>`;
      }
      if (idx === 0) {
        return `<p style="margin:0 0 16px 0;font-size:16px;line-height:1.7;color:#1e1b18;font-weight:500;">${linesHtml}</p>`;
      }
      return `<p style="margin:0 0 15px 0;font-size:15px;line-height:1.72;color:#3d3833;">${linesHtml}</p>`;
    })
    .join("");
}

/** Spezza una label tipo "30 dicembre – Ore 19:00" o multiriga in 2 righe simmetriche (titolo + sottotitolo). */
function splitTwoLineDetail(
  raw: string | undefined,
  fallbackPrimary: string,
  fallbackSecondary: string
): { primary: string; secondary: string } {
  const clean = String(raw || "").trim();
  if (!clean) {
    return { primary: fallbackPrimary, secondary: fallbackSecondary };
  }
  const byNewline = clean
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (byNewline.length >= 2) {
    return { primary: byNewline[0], secondary: byNewline.slice(1).join(" · ") };
  }
  const bySep = clean
    .split(/\s*(?:–|—|·|\|)\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (bySep.length >= 2) {
    return { primary: bySep[0], secondary: bySep.slice(1).join(" · ") };
  }
  return { primary: clean, secondary: "" };
}

/**
 * Genera l'HTML completo responsive dell'email evento (tabella 600px, inline CSS,
 * Outlook VML button fallback, preheader invisibile, foto hero full-width,
 * box dettagli evento, CTA principale Eventbrite tracciata, footer + disiscrizione 1-click).
 */
export function renderEventCampaignEmailHtml(
  params: RenderEventCampaignParams
): string {
  const style: CampaignTemplateStyle =
    params.templateStyle === "editorial_light" ? "editorial_light" : "gala_dark_gold";
  const isDarkGala = style === "gala_dark_gold";

  const safeTitle = escapeHtml(params.name || params.subject || "La Terra degli Aranci");
  const safeSubject = escapeHtml(params.subject || params.name || "La Terra degli Aranci");
  const safePreheader = escapeHtml(
    params.previewText ||
      `${params.eventDateLabel || "30 dicembre – Ore 19:00"} · ${params.name || "La Terra degli Aranci"}`
  );
  const safeHeroUrl =
    params.heroImageUrl && /^https?:\/\//i.test(params.heroImageUrl.trim())
      ? escapeHtml(params.heroImageUrl.trim())
      : "";
  const safeDate = escapeHtml(params.eventDateLabel || "");
  const safeLocation = escapeHtml(params.eventLocationLabel || "");
  const safeHighlight = escapeHtml(params.eventHighlightLabel || "");
  const dateParts = splitTwoLineDetail(params.eventDateLabel, "30 dicembre", "Ore 19:00");
  const locationParts = splitTwoLineDetail(
    params.eventLocationLabel,
    "La Terra degli Aranci",
    "Napoli, Vomero"
  );
  const safeCtaLabel = escapeHtml(params.ctaLabel || "Prenota il tuo posto");

  const finalCtaHref =
    params.trackedCtaUrl && /^https?:\/\//i.test(params.trackedCtaUrl)
      ? params.trackedCtaUrl
      : buildTrackedDestinationUrl(params.ctaUrl, params.slug);
  const safeCtaHref = escapeHtml(finalCtaHref);

  // Quando usiamo il nostro redirect first-party (/api/email/c/[rid]), disattiviamo il rewrite SES
  // su quel link con `ses:no-track` per mantenere il dominio brandizzato TDA ed evitare doppio conteggio.
  const ctaNoTrackAttr =
    !params.isPreview && params.trackedCtaUrl ? ' ses:no-track' : "";
  const utilityNoTrackAttr = !params.isPreview ? ' ses:no-track' : "";

  const safeUnsubUrl =
    params.unsubscribeUrl && /^https?:\/\//i.test(params.unsubscribeUrl)
      ? escapeHtml(params.unsubscribeUrl)
      : "https://ecosistema.laterradegliaranci.it/api/email/unsubscribe/preview";

  const greetingName = String(params.recipientName || "").trim();
  const hasGreetingInBody = /^\s*(?:gentil[ie]|car[io]|ciao|buongiorno|buonasera|salve)\b/i.test(
    params.bodyText || ""
  );
  const greetingBlock =
    greetingName && !hasGreetingInBody
      ? `<p style="margin:0 0 14px 0;font-size:14px;letter-spacing:0.3px;color:#8c6239;font-weight:700;">Gentile ${escapeHtml(greetingName)},</p>`
      : "";

  const bodyHtml = formatEditorialParagraphs(
    params.bodyText,
    finalCtaHref,
    ctaNoTrackAttr
  );

  const outerBg = isDarkGala ? "#141210" : "#f8f7f4";
  const cardBg = "#ffffff";
  const cardBorder = isDarkGala ? "#352e27" : "#ece8e1";
  const headerBg = isDarkGala ? "#1e1b18" : "#ffffff";
  const headerWordmarkColor = isDarkGala ? "#f5c278" : "#9b5a17";
  const headerSubtitleColor = isDarkGala ? "#b8aea2" : "#7a6d60";
  const headerTitleColor = isDarkGala ? "#ffffff" : "#2a231d";
  const badgeBg = isDarkGala ? "#2e2720" : "#faf8f4";
  const badgeBorder = isDarkGala ? "#7c5528" : "#e8dcc8";
  const badgeColor = isDarkGala ? "#f6c983" : "#9b5a17";

  const detailsBg = isDarkGala ? "#faf5ec" : "#fbfaf7";
  const detailsBorder = isDarkGala ? "#eadcc7" : "#efeae2";
  const footerBg = isDarkGala ? "#f8f4ec" : "#faf9f6";
  const footerBorder = isDarkGala ? "#e8dfd2" : "#efeae2";

  const ctaBoxBg = isDarkGala ? "#1e1b18" : "#fbfaf7";
  const ctaBoxBorder = isDarkGala ? "#4a3c2d" : "#e9dfd0";
  const ctaBoxSubColor = isDarkGala ? "#c8bfb4" : "#5e5348";
  const ctaEyebrowColor = isDarkGala ? "#f5c278" : "#9a5614";
  const ctaLinkColor = isDarkGala ? "#f5c278" : "#9b5a17";
  const heroCellStyle = isDarkGala
    ? "padding:0;background-color:#1e1b18;border-top:1px solid #3a3128;border-bottom:3px solid #e58c2c;line-height:0;"
    : "padding:0 26px 22px 26px;background-color:#ffffff;line-height:0;";
  const heroImgStyle = isDarkGala
    ? "display:block;width:100%;max-width:600px;height:auto;border:0;"
    : "display:block;width:100%;max-width:548px;height:auto;border:1px solid #ebe6dd;border-radius:12px;";

  const headerBrandHtml = isDarkGala
    ? `<img src="${TDA_LOGO_URL}" alt="La Terra degli Aranci" width="56" style="display:block;width:56px;height:auto;margin:0 auto 12px auto;border:0;" />
              <div style="font-family:Georgia,'Times New Roman',serif;font-size:13px;letter-spacing:3px;text-transform:uppercase;color:${headerWordmarkColor};font-weight:700;line-height:1.3;">
                La Terra degli Aranci
              </div>
              <div style="font-size:10px;letter-spacing:2.2px;text-transform:uppercase;color:${headerSubtitleColor};margin-top:4px;line-height:1.3;">
                Napoli &middot; Vomero &middot; Un giardino di emozioni
              </div>`
    : `<img src="${TDA_FULL_LOGO_URL}" alt="La Terra degli Aranci — Un giardino di emozioni" width="228" style="display:block;width:228px;max-width:78%;height:auto;margin:0 auto 2px auto;border:0;" />`;

  const pixelHtml =
    !params.isPreview && params.openPixelUrl
      ? `<img src="${escapeHtml(params.openPixelUrl)}" width="1" height="1" alt="" style="display:block;width:1px;height:1px;border:0;margin:0;padding:0;opacity:0;" />`
      : "";

  return `<!DOCTYPE html>
<html lang="it" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="X-UA-Compatible" content="IE=edge" />
  <meta name="color-scheme" content="light" />
  <meta name="supported-color-schemes" content="light" />
  <title>${safeSubject}</title>
  <!--[if mso]>
  <noscript>
    <xml>
      <o:OfficeDocumentSettings>
        <o:AllowPNG/>
        <o:PixelsPerInch>96</o:PixelsPerInch>
      </o:OfficeDocumentSettings>
    </xml>
  </noscript>
  <![endif]-->
  <style type="text/css">
    body, table, td, a { -webkit-text-size-adjust: 100%; -ms-text-size-adjust: 100%; }
    table, td { mso-table-lspace: 0pt; mso-table-rspace: 0pt; }
    img { -ms-interpolation-mode: bicubic; border: 0; height: auto; line-height: 100%; outline: none; text-decoration: none; }
    @media only screen and (max-width: 620px) {
      .tda-container { width: 100% !important; border-radius: 0 !important; }
      .tda-pad-body { padding: 26px 20px 24px 20px !important; }
      .tda-pad-head { padding: 26px 20px 22px 20px !important; }
      .tda-title { font-size: 24px !important; line-height: 1.25 !important; }
      .tda-cta-btn { display: block !important; width: auto !important; text-align: center !important; padding: 15px 22px !important; }
      .tda-stack { display: block !important; width: 100% !important; padding-left: 0 !important; padding-right: 0 !important; padding-bottom: 12px !important; border-right: none !important; text-align: left !important; }
      .tda-stack-divider { border-bottom: 1px solid #e2d1b6 !important; margin-bottom: 12px !important; }
    }
  </style>
</head>
<body style="margin:0;padding:0;background-color:${outerBg};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1e1b18;">
  <!-- Preheader nascosto per anteprima Inbox -->
  <div style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:${outerBg};opacity:0;">
    ${safePreheader}&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;
  </div>

  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:${outerBg};padding:26px 12px 32px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" class="tda-container" width="600" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:600px;background-color:${cardBg};border:1px solid ${cardBorder};border-radius:18px;overflow:hidden;box-shadow:0 12px 32px rgba(42,35,29,0.07);">

          <!-- Filetto superiore oro -->
          <tr>
            <td style="height:4px;background:linear-gradient(90deg,#b86716 0%,#e58c2c 50%,#f5c278 100%);background-color:#e58c2c;font-size:0;line-height:0;">&nbsp;</td>
          </tr>

          <!-- Testata Brand TDA -->
          <tr>
            <td align="center" class="tda-pad-head" style="background-color:${headerBg};padding:30px 34px 24px 34px;">
              ${headerBrandHtml}

              <div style="margin:18px auto 14px auto;">
                <span style="display:inline-block;padding:5px 14px;border-radius:999px;background-color:${badgeBg};border:1px solid ${badgeBorder};font-size:11px;font-weight:700;letter-spacing:1.6px;text-transform:uppercase;color:${badgeColor};">
                  ${safeDate || "30 Dicembre 2026 &middot; Ore 19:00"}
                </span>
              </div>

              <h1 class="tda-title" style="margin:0;font-family:Georgia,'Times New Roman',serif;font-size:29px;font-weight:400;line-height:1.22;color:${headerTitleColor};letter-spacing:0.2px;">
                ${safeTitle}
              </h1>
              <div style="width:56px;height:2px;background-color:#e58c2c;margin:16px auto 0 auto;"></div>
            </td>
          </tr>

          ${
            safeHeroUrl
              ? `<!-- Foto Ufficiale Evento Full-Width (cliccabile verso CTA Eventbrite) -->
          <tr>
            <td align="center" style="${heroCellStyle}">
              <a href="${safeCtaHref}"${ctaNoTrackAttr} target="_blank" rel="noopener noreferrer" style="display:block;text-decoration:none;">
                <img src="${safeHeroUrl}" alt="${safeTitle} — Quartetto d'archi dell'Orchestra Quattroequaranta a La Terra degli Aranci" width="${isDarkGala ? 600 : 544}" style="${heroImgStyle}" />
              </a>
            </td>
          </tr>`
              : ""
          }

          <!-- Barra Dettagli Evento (Quando / Dove simmetrici su 2 righe) -->
          ${
            safeDate || safeLocation || safeHighlight
              ? `<tr>
            <td style="background-color:${detailsBg};padding:22px 28px;border-top:1px solid ${detailsBorder};border-bottom:1px solid ${detailsBorder};">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  <td class="tda-stack tda-stack-divider" width="50%" valign="top" align="center" style="padding:0 16px;border-right:1px solid ${detailsBorder};text-align:center;">
                    <div style="font-size:10px;font-weight:800;letter-spacing:1.6px;text-transform:uppercase;color:#9b5a17;margin-bottom:6px;">
                      Quando
                    </div>
                    <div style="font-family:Georgia,'Times New Roman',serif;font-size:16px;font-weight:700;color:#2a231d;line-height:1.35;">
                      ${escapeHtml(dateParts.primary)}
                    </div>
                    ${
                      dateParts.secondary
                        ? `<div style="font-family:Georgia,'Times New Roman',serif;font-size:14.5px;font-weight:400;color:#5e5348;line-height:1.4;margin-top:2px;">${escapeHtml(dateParts.secondary)}</div>`
                        : ""
                    }
                  </td>
                  <td class="tda-stack" width="50%" valign="top" align="center" style="padding:0 16px;text-align:center;">
                    <div style="font-size:10px;font-weight:800;letter-spacing:1.6px;text-transform:uppercase;color:#9b5a17;margin-bottom:6px;">
                      Dove
                    </div>
                    <div style="font-family:Georgia,'Times New Roman',serif;font-size:16px;font-weight:700;color:#2a231d;line-height:1.35;">
                      ${escapeHtml(locationParts.primary)}
                    </div>
                    ${
                      locationParts.secondary
                        ? `<div style="font-family:Georgia,'Times New Roman',serif;font-size:14.5px;font-weight:400;color:#5e5348;line-height:1.4;margin-top:2px;">${escapeHtml(locationParts.secondary)}</div>`
                        : ""
                    }
                  </td>
                </tr>
                ${
                  safeHighlight
                    ? `<tr>
                  <td colspan="2" align="center" style="padding-top:14px;border-top:1px solid ${detailsBorder};text-align:center;">
                    <div style="font-size:10px;font-weight:800;letter-spacing:1.5px;text-transform:uppercase;color:#2d5a27;margin-bottom:3px;">
                      La Serata
                    </div>
                    <div style="font-size:13.5px;color:#4a433c;line-height:1.5;font-weight:600;">
                      ${safeHighlight}
                    </div>
                  </td>
                </tr>`
                    : ""
                }
              </table>
            </td>
          </tr>`
              : ""
          }

          <!-- Corpo del Messaggio Editoriale -->
          <tr>
            <td class="tda-pad-body" style="padding:32px 34px 28px 34px;background-color:${cardBg};">
              ${greetingBlock}
              ${bodyHtml}

              <!-- Box Call To Action Principale Eventbrite -->
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-top:28px;background-color:${ctaBoxBg};border:1px solid ${ctaBoxBorder};border-radius:14px;overflow:hidden;">
                <tr>
                  <td align="center" style="padding:26px 24px;">
                    <div style="font-size:10px;font-weight:800;letter-spacing:2px;text-transform:uppercase;color:${ctaEyebrowColor};margin-bottom:14px;">
                      ${safeDate || "30 dicembre &ndash; Ore 19:00"}
                    </div>

                    <!--[if mso]>
                    <v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" href="${safeCtaHref}" style="height:48px;v-text-anchor:middle;width:270px;" arcsize="50%" strokecolor="#df801e" fillcolor="#df801e">
                      <w:anchorlock/>
                      <center style="color:#ffffff;font-family:Helvetica,Arial,sans-serif;font-size:13px;font-weight:bold;letter-spacing:1px;text-transform:uppercase;">${safeCtaLabel}</center>
                    </v:roundrect>
                    <![endif]-->
                    <!--[if !mso]><!-->
                    <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:0 auto;">
                      <tr>
                        <td align="center" style="border-radius:999px;background-color:#df801e;box-shadow:0 6px 18px rgba(223,128,30,0.32);">
                          <a class="tda-cta-btn" href="${safeCtaHref}"${ctaNoTrackAttr} target="_blank" rel="noopener noreferrer" style="display:inline-block;background-color:#df801e;color:#ffffff;text-decoration:none;font-weight:800;font-size:13px;letter-spacing:1px;text-transform:uppercase;padding:15px 36px;border-radius:999px;">
                            ${safeCtaLabel} &rarr;
                          </a>
                        </td>
                      </tr>
                    </table>
                    <!--<![endif]-->

                    <div style="margin-top:14px;font-size:11.5px;color:${ctaBoxSubColor};line-height:1.45;">
                      Biglietti su Eventbrite &middot; <a href="${safeCtaHref}"${ctaNoTrackAttr} target="_blank" rel="noopener noreferrer" style="color:${ctaLinkColor};font-weight:700;text-decoration:underline;">Apri il link diretto</a>
                    </div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Footer Istituzionale con Monogramma TA + Disiscrizione GDPR 1-Click -->
          <tr>
            <td align="center" style="background-color:${footerBg};padding:26px 28px 26px 28px;border-top:1px solid ${footerBorder};font-size:12px;line-height:1.7;color:#5f554b;">
              <a href="https://www.laterradegliaranci.it"${utilityNoTrackAttr} target="_blank" rel="noopener noreferrer" style="display:inline-block;text-decoration:none;margin-bottom:10px;">
                <img src="${TDA_LOGO_URL}" alt="La Terra degli Aranci" width="76" style="display:block;width:76px;height:auto;margin:0 auto;border:0;" />
              </a><br/>
              <strong style="color:#2a231d;font-family:Georgia,'Times New Roman',serif;font-size:14px;letter-spacing:0.4px;">La Terra degli Aranci</strong><br/>
              Piazzetta S. Stefano 7, 80127 Napoli (Vomero) &middot; <a href="https://www.laterradegliaranci.it"${utilityNoTrackAttr} target="_blank" rel="noopener noreferrer" style="color:#9b5a17;text-decoration:none;font-weight:700;">www.laterradegliaranci.it</a><br/>
              Per informazioni puoi rispondere direttamente a questa email (<span style="color:#2a231d;font-weight:600;">info@laterradegliaranci.it</span>).

              <div style="width:100%;height:1px;background-color:${footerBorder};margin:16px 0 14px 0;"></div>

              <div style="font-size:11px;line-height:1.6;color:#736659;">
                Ricevi questa comunicazione perché il tuo contatto è registrato tra gli ospiti e gli amici de La Terra degli Aranci.<br/>
                Se non desideri più ricevere inviti agli eventi e comunicazioni promozionali, puoi
                <a href="${safeUnsubUrl}"${utilityNoTrackAttr} target="_blank" rel="noopener noreferrer" style="color:#6a645d;font-weight:700;text-decoration:underline;">disiscriverti in un clic qui</a>.
              </div>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
  ${pixelHtml}
</body>
</html>`;
}

export function renderEventCampaignPlainText(
  params: RenderEventCampaignParams
): string {
  const finalCtaHref =
    params.trackedCtaUrl && /^https?:\/\//i.test(params.trackedCtaUrl)
      ? params.trackedCtaUrl
      : buildTrackedDestinationUrl(params.ctaUrl, params.slug);

  const lines: string[] = [
    `LA TERRA DEGLI ARANCI — ${params.name || params.subject}`,
    "================================================================",
    "",
  ];
  if (params.recipientName && !/^\s*(?:gentil|car|ciao)/i.test(params.bodyText || "")) {
    lines.push(`Gentile ${params.recipientName},`, "");
  }
  lines.push(String(params.bodyText || "").trim(), "");
  if (params.eventDateLabel) lines.push(`Quando: ${params.eventDateLabel}`);
  if (params.eventLocationLabel) lines.push(`Dove: ${params.eventLocationLabel}`);
  if (params.eventHighlightLabel) lines.push(`Programma: ${params.eventHighlightLabel}`);
  lines.push(
    "",
    `${params.ctaLabel || "Prenota il tuo posto"}:`,
    finalCtaHref,
    "",
    "----------------------------------------------------------------",
    "La Terra degli Aranci · Piazzetta S. Stefano 7, 80127 Napoli (Vomero)",
    "Sito: https://www.laterradegliaranci.it · Email: info@laterradegliaranci.it"
  );
  if (params.unsubscribeUrl) {
    lines.push(
      "",
      `Per non ricevere più inviti agli eventi, disiscriviti qui: ${params.unsubscribeUrl}`
    );
  }
  return lines.join("\n");
}
