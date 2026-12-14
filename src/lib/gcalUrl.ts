/**
 * Helper puri (isomorfi client + server) per costruire link diretti e popup
 * verso Google Calendar (singolo evento via `eid` o vista giornaliera `YYYY/M/D`),
 * garantendo che in Sola Lettura Google Calendar resti l'unica fonte di editing.
 */

export interface BuildGoogleCalendarEventUrlInput {
  gcalId?: string | null;
  calendarId?: string | null;
  accountEmail?: string | null;
  date?: string | null;
  htmlLink?: string | null;
}

const DEFAULT_ACCOUNT_EMAIL = "segreteriatda@gmail.com";

function encodeBase64UrlUtf8(raw: string): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(raw, "utf8")
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/g, "");
  }

  // Fallback browser-safe per caratteri UTF-8 senza Buffer
  const bytes = new TextEncoder().encode(raw);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

/**
 * Calcola il token `eid` usato da Google Calendar per aprire uno specifico evento
 * (`base64url("${cleanGcalId} ${resolvedCalendarId}")` senza padding `=`).
 */
export function buildGoogleCalendarEid(
  gcalId?: string | null,
  calendarId?: string | null,
  accountEmail?: string | null
): string | null {
  const cleanGcalId = String(gcalId || "").trim().replace(/^gcal-(?:ev-)?/i, "");
  if (!cleanGcalId || /^seed-/i.test(cleanGcalId)) return null;

  const fallbackEmail = String(accountEmail || "").trim() || DEFAULT_ACCOUNT_EMAIL;
  const rawCal = String(calendarId || "").trim();
  const resolvedCalendarId = !rawCal || rawCal === "primary" ? fallbackEmail : rawCal;

  return encodeBase64UrlUtf8(`${cleanGcalId} ${resolvedCalendarId}`);
}

/** Costruisce l'URL diretto alla vista giornaliera di Google Calendar (`YYYY/M/D`). */
export function buildGoogleCalendarDayUrl(input?: {
  date?: string | null;
  accountEmail?: string | null;
}): string {
  const authEmail = String(input?.accountEmail || "").trim() || DEFAULT_ACCOUNT_EMAIL;
  const isoMatch = String(input?.date || "").trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  const basePath = isoMatch
    ? `https://calendar.google.com/calendar/r/day/${Number(isoMatch[1])}/${Number(isoMatch[2])}/${Number(isoMatch[3])}`
    : "https://calendar.google.com/calendar/r";

  return `${basePath}?authuser=${encodeURIComponent(authEmail)}`;
}

/**
 * Restituisce il deep-link esatto del singolo evento su Google Calendar (`event?eid=...`),
 * ripiegando sulla vista del giorno specifico o sul calendario generale se manca il `gcalId`.
 */
export function buildGoogleCalendarEventUrl(
  input: BuildGoogleCalendarEventUrlInput
): string {
  const authEmail = String(input.accountEmail || "").trim() || DEFAULT_ACCOUNT_EMAIL;
  const rawHtml = String(input.htmlLink || "").trim();
  if (rawHtml && /^https:\/\/(?:www\.|calendar\.)google\.com\/calendar\/event\?/i.test(rawHtml)) {
    return rawHtml.includes("authuser=")
      ? rawHtml
      : `${rawHtml}&authuser=${encodeURIComponent(authEmail)}`;
  }

  const eid = buildGoogleCalendarEid(input.gcalId, input.calendarId, authEmail);
  if (eid) {
    return `https://calendar.google.com/calendar/event?eid=${encodeURIComponent(eid)}&authuser=${encodeURIComponent(authEmail)}`;
  }

  return buildGoogleCalendarDayUrl({ date: input.date, accountEmail: authEmail });
}

/**
 * Apre Google Calendar in una finestra popup centrata sopra il gestionale,
 * mantenendo aperta la scheda corrente dell'ecosistema. Ritorna `true` se aperta.
 */
export function openGoogleCalendarPopup(url: string): boolean {
  if (typeof window === "undefined" || !url) return false;
  const width = Math.min(1120, Math.max(760, Math.floor(window.screen.availWidth * 0.78)));
  const height = Math.min(820, Math.max(600, Math.floor(window.screen.availHeight * 0.85)));
  const left = Math.max(0, Math.floor((window.screen.availWidth - width) / 2));
  const top = Math.max(0, Math.floor((window.screen.availHeight - height) / 2));
  const features = `popup=yes,width=${width},height=${height},left=${left},top=${top},resizable=yes,scrollbars=yes`;
  const win = window.open(url, "tda_gcal_popup", features);
  if (win) {
    try {
      win.opener = null;
      win.focus();
    } catch {
      // ignore cross-window focus blocks
    }
    return true;
  }
  window.open(url, "_blank", "noopener,noreferrer");
  return false;
}
