/**
 * emailTemplatePreview.ts — Generatore HTML editoriale fisso e preset frasi cliente.
 * Modulo isomorfo pure TypeScript (zero dipendenze Node), usato sia dal client
 * (pannello anteprima Desktop/Mobile) sia dal server (`emailSes.ts`).
 */

export interface EmailPresetTemplate {
  key: string;
  label: string;
  phase: string;
  subject: string;
  body: string;
  ctaLabel?: string;
  ctaUrl?: string;
}

const URL_TOKEN_RE = /https?:\/\/[^\s<>"'`]+/gi;
const TRAILING_PUNCT_RE = /[.,;:!?)]+$/;

export function escapeHtml(text: unknown): string {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function linkifyRawLine(rawLine: string): string {
  let out = "";
  let lastIndex = 0;
  URL_TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = URL_TOKEN_RE.exec(rawLine)) !== null) {
    const start = match.index;
    let rawUrl = match[0];
    let trailing = "";
    const punctMatch = TRAILING_PUNCT_RE.exec(rawUrl);
    if (punctMatch) {
      trailing = punctMatch[0];
      rawUrl = rawUrl.slice(0, rawUrl.length - trailing.length);
    }

    if (start > lastIndex) {
      out += escapeHtml(rawLine.slice(lastIndex, start));
    }

    if (rawUrl && /^https?:\/\//i.test(rawUrl)) {
      const safeUrl = escapeHtml(rawUrl);
      out += `<a href="${safeUrl}" target="_blank" rel="noopener noreferrer" style="color:#c46f18;font-weight:700;text-decoration:underline;word-break:break-all;">${safeUrl}</a>`;
    } else {
      out += escapeHtml(match[0]);
      trailing = "";
    }

    if (trailing) {
      out += escapeHtml(trailing);
    }
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < rawLine.length) {
    out += escapeHtml(rawLine.slice(lastIndex));
  }
  return out;
}

export function formatTextParagraphsHtml(text: string): string {
  const normalized = String(text || "").replace(/\r\n/g, "\n").trim();
  if (!normalized) return "";
  return normalized
    .split(/\n{2,}/)
    .map((block) => {
      const formatted = block
        .split("\n")
        .map((line) => linkifyRawLine(line))
        .join("<br/>");
      return `<p style="margin:0 0 14px 0;font-size:15px;line-height:1.65;color:#2b2723;">${formatted}</p>`;
    })
    .join("");
}

const TDA_LOGO_URL = "https://ecosistema.laterradegliaranci.it/logo-simbolo.png";
const TDA_BANNER_URL = "https://ecosistema.laterradegliaranci.it/email-banner-tda.jpg";

/**
 * Genera HTML editoriale responsivo brandizzato La Terra degli Aranci
 * con testata istituzionale (#1e1b18 + logo ufficiale + filettatura #e58c2c),
 * banner fotografico panoramico della Sala Bianca, corpo leggibile su #ffffff,
 * auto-linkificazione sicura degli URL e footer istituzionale.
 */
export function renderBrandedTdaEmailHtml(params: {
  subject: string;
  bodyText: string;
  recipientName?: string;
  ctaLabel?: string;
  ctaUrl?: string;
}): string {
  const safeSubject = escapeHtml(params.subject);
  const safeRecipient = params.recipientName ? escapeHtml(params.recipientName.trim()) : "";
  const paragraphs = formatTextParagraphsHtml(params.bodyText);
  const safeCtaUrl =
    params.ctaUrl && /^https?:\/\//i.test(params.ctaUrl.trim())
      ? escapeHtml(params.ctaUrl.trim())
      : "";
  const safeCtaLabel = params.ctaLabel ? escapeHtml(params.ctaLabel.trim()) : "";

  return `<!DOCTYPE html>
<html lang="it">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeSubject}</title>
</head>
<body style="margin:0;padding:0;background-color:#f4efe6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1e1b18;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#f4efe6;padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background-color:#ffffff;border:1px solid #e6ddd0;border-radius:18px;overflow:hidden;">
          <tr>
            <td align="center" style="background-color:#1e1b18;padding:26px 28px 22px 28px;border-bottom:3px solid #e58c2c;">
              <img src="${TDA_LOGO_URL}" alt="La Terra degli Aranci" width="54" style="display:block;width:54px;height:auto;margin:0 auto 10px auto;border:0;" />
              <div style="font-family:Georgia,'Times New Roman',serif;font-size:13px;letter-spacing:2.5px;text-transform:uppercase;color:#f6c177;font-weight:700;line-height:1.3;">La Terra degli Aranci</div>
              <div style="font-size:10px;letter-spacing:2px;text-transform:uppercase;color:#b9afa3;margin-top:4px;line-height:1.3;">Un giardino di emozioni &middot; Napoli</div>
              <div style="width:44px;height:2px;background-color:#e58c2c;margin:14px auto 12px auto;"></div>
              <div style="font-family:Georgia,'Times New Roman',serif;font-size:20px;font-weight:400;color:#ffffff;line-height:1.35;margin:0;">${safeSubject || "Comunicazione dalla Direzione"}</div>
            </td>
          </tr>
          <tr>
            <td style="padding:0;line-height:0;background-color:#efeae1;">
              <img src="${TDA_BANNER_URL}" alt="La Terra degli Aranci — Sala Bianca, Napoli" width="600" style="display:block;width:100%;max-width:600px;height:150px;object-fit:cover;border:0;" />
            </td>
          </tr>
          <tr>
            <td style="padding:32px 30px 26px 30px;">
              ${
                safeRecipient &&
                !/^\s*(?:gentil[ie]|car[io]|ciao|buongiorno|buonasera|salve)\b/i.test(
                  params.bodyText || ""
                )
                  ? `<p style="margin:0 0 14px 0;font-size:15px;font-weight:600;color:#1e1b18;">Gentili ${safeRecipient},</p>`
                  : ""
              }
              ${paragraphs || `<p style="margin:0;font-size:14px;color:#8a847c;font-style:italic;">Scrivi o seleziona una frase per visualizzare l'anteprima del messaggio...</p>`}
              ${
                safeCtaUrl && safeCtaLabel
                  ? `<table role="presentation" cellspacing="0" cellpadding="0" style="margin:26px auto 6px auto;">
                      <tr>
                        <td align="center" style="border-radius:999px;background-color:#e58c2c;">
                          <a href="${safeCtaUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block;background-color:#e58c2c;color:#ffffff;text-decoration:none;font-weight:700;font-size:12px;letter-spacing:0.8px;text-transform:uppercase;padding:13px 28px;border-radius:999px;">${safeCtaLabel}</a>
                        </td>
                      </tr>
                    </table>`
                  : ""
              }
              <div style="width:100%;height:1px;background-color:#efeae1;margin:24px 0 0 0;"></div>
            </td>
          </tr>
          <tr>
            <td align="center" style="background-color:#f8f5ef;padding:18px 26px 22px 26px;border-top:1px solid #e8dfd2;font-size:12px;line-height:1.65;color:#6a6764;">
              <strong style="color:#1e1b18;font-family:Georgia,'Times New Roman',serif;font-size:13px;letter-spacing:0.5px;">La Terra degli Aranci</strong><br/>
              Piazzetta S. Stefano 7, 80127 Napoli &middot; <a href="https://www.laterradegliaranci.it" target="_blank" rel="noopener noreferrer" style="color:#c46f18;text-decoration:none;font-weight:600;">www.laterradegliaranci.it</a><br/>
              Per qualsiasi esigenza puoi rispondere direttamente a questa email (<span style="color:#1e1b18;font-weight:600;">info@laterradegliaranci.it</span>).
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

/** Frasi pronte brandizzate per le comunicazioni dalla Scheda Cliente CRM. */
export function buildClientEmailPresets(params: {
  saluto: string;
  clientPortalUrl: string;
  storicoPortalUrl: string;
  nextEventDate?: string;
}): EmailPresetTemplate[] {
  const saluto = String(params.saluto || "").trim() || "Ospiti";
  const datePart = params.nextEventDate ? ` (${params.nextEventDate})` : "";

  return [
    {
      key: "benvenuto",
      label: "1. Benvenuto & Area Riservata",
      phase: "Accoglienza CRM",
      subject: "Benvenuti a La Terra degli Aranci — La vostra Area Riservata",
      body: `Gentili ${saluto}, siamo felici di accogliervi nel mondo de La Terra degli Aranci.\n\nPotete accedere in qualsiasi momento alla vostra Area Riservata personale per consultare documenti, dettagli dell'evento${datePart} e comunicazioni ufficiali:\n${params.clientPortalUrl}\n\nPer qualsiasi domanda vi basta rispondere a questa email. A presto, la Direzione de La Terra degli Aranci.`,
      ctaLabel: "Apri la tua Area Riservata",
      ctaUrl: params.clientPortalUrl,
    },
    {
      key: "conferma_appuntamento",
      label: "2. Conferma Appuntamento in Villa",
      phase: "Visita in Location",
      subject: "Vi aspettiamo a La Terra degli Aranci — Conferma incontro",
      body: `Gentili ${saluto}, confermiamo con piacere il nostro appuntamento in villa (Piazzetta S. Stefano 7, Napoli) per accompagnarvi tra i nostri giardini e definire insieme ogni desiderio per il vostro evento${datePart}.\n\nSe desiderate consultare i dettagli preliminari prima dell'incontro:\n${params.clientPortalUrl}\n\nUn caro saluto, Direzione La Terra degli Aranci.`,
      ctaLabel: "Dettagli & Area Clienti",
      ctaUrl: params.clientPortalUrl,
    },
    {
      key: "followup_visita",
      label: "3. Post-Visita & Proposta",
      phase: "Follow-up Visita",
      subject: "Grazie per la vostra visita — La Terra degli Aranci",
      body: `Gentili ${saluto}, è stato un vero piacere incontrarvi nei nostri giardini.\n\nRestiamo a vostra completa disposizione per rispondere a qualsiasi domanda sulla proposta dedicata${datePart} o per risentirci telefonicamente nei prossimi giorni.\n\nPotete consultare l'Area Clienti al link:\n${params.clientPortalUrl}\n\nA presto, Ing. Roberto Sola & lo Staff de La Terra degli Aranci.`,
      ctaLabel: "Vai alla Proposta",
      ctaUrl: params.clientPortalUrl,
    },
    {
      key: "promemoria_acconto",
      label: "4. Promemoria Conferma / Acconto",
      phase: "Amministrazione",
      subject: `Riepilogo conferma evento${datePart} — La Terra degli Aranci`,
      body: `Gentili ${saluto}, vi inviamo il promemoria con i riferimenti per completare la conferma del vostro evento${datePart} nella vostra Area Riservata:\n${params.clientPortalUrl}\n\nRestiamo a disposizione per qualsiasi chiarimento amministrativo o organizzativo. Grazie di cuore, Direzione La Terra degli Aranci.`,
      ctaLabel: "Consulta Documenti & Rate",
      ctaUrl: params.clientPortalUrl,
    },
    {
      key: "ringraziamento_recensione",
      label: "5. Ringraziamento & Club Storico",
      phase: "Post-Evento · Club TDA",
      subject: "Grazie per aver festeggiato con noi — La Terra degli Aranci",
      body: `Cari ${saluto}, grazie di cuore per aver scelto La Terra degli Aranci per il vostro momento speciale!\n\nSe vi fa piacere lasciarci un pensiero su Google, per noi è il regalo più bello:\nhttps://g.page/r/laterradegliaranci/review\n\nIl vostro accesso al Club Storico TDA è sempre attivo:\n${params.storicoPortalUrl}\n\nUn abbraccio da Ing. Roberto Sola & tutto lo Staff.`,
      ctaLabel: "Lascia una Recensione",
      ctaUrl: "https://g.page/r/laterradegliaranci/review",
    },
  ];
}
