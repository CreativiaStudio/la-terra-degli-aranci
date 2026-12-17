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

/**
 * Genera HTML editoriale responsivo brandizzato La Terra degli Aranci
 * con layout fisso (header #1e1b18 + bordo #e58c2c, corpo leggibile su #ffffff,
 * auto-linkificazione sicura degli URL per tracking click SES e footer istituzionale).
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
<body style="margin:0;padding:0;background-color:#faf9f7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1e1b18;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#faf9f7;padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background-color:#ffffff;border:1px solid #e6e1d8;border-radius:16px;overflow:hidden;">
          <tr>
            <td style="background-color:#1e1b18;padding:22px 26px;border-bottom:4px solid #e58c2c;">
              <div style="font-size:11px;letter-spacing:2px;text-transform:uppercase;color:#e58c2c;font-weight:700;">La Terra degli Aranci</div>
              <div style="font-size:18px;font-weight:700;color:#ffffff;margin-top:5px;line-height:1.35;">${safeSubject || "Comunicazione dalla Direzione"}</div>
            </td>
          </tr>
          <tr>
            <td style="padding:26px;">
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
                  ? `<div style="margin:22px 0 8px 0;">
                      <a href="${safeCtaUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block;background-color:#e58c2c;color:#ffffff;text-decoration:none;font-weight:700;font-size:14px;padding:12px 22px;border-radius:10px;">${safeCtaLabel}</a>
                    </div>`
                  : ""
              }
            </td>
          </tr>
          <tr>
            <td style="background-color:#faf9f7;padding:18px 26px;border-top:1px solid #e6e1d8;font-size:12px;line-height:1.55;color:#6a6764;">
              <strong style="color:#1e1b18;">La Terra degli Aranci</strong> · Piazzetta S. Stefano 7, 80127 Napoli<br/>
              Per qualsiasi necessità puoi rispondere direttamente a questa email (<code>info@laterradegliaranci.it</code>).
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
