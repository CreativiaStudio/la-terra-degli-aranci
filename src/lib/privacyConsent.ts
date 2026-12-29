import crypto from "crypto";

export type PrivacyConsentChannel = "qr" | "whatsapp" | "email" | "link";

export const PRIVACY_POLICY_VERSION = "2026.1";

export const PRIVACY_NOTICE_CORE_TEXT =
  "Ho preso visione dell'informativa privacy di La Terra degli Aranci e autorizzo il trattamento dei dati indicati per la gestione dell'appuntamento, l'invio del preventivo e il relativo ricontatto operativo (conservazione standard fino a 3 mesi in assenza di contratto).";

export const PRIVACY_NOTICE_ECOSYSTEM_TEXT =
  "Acconsento in modo facoltativo (Art. 6.1.a GDPR) alla conservazione dei miei dati nel nostro ecosistema oltre i 3 mesi per ricevere aggiornamenti, disponibilità e proposte dedicate. Il consenso è revocabile in qualsiasi momento.";

export interface PrivacyConsentTokenPayload {
  v: 1;
  tid: string;
  ok: string;
  eid: string;
  cid: string;
  ch: PrivacyConsentChannel;
  iat: number;
  exp: number;
}

function getPrivacySigningSecret(): string {
  return (
    process.env.MAGIC_SECRET ||
    process.env.GOOGLE_TOKEN_ENCRYPTION_KEY ||
    "tda_privacy_consent_secret_2026"
  );
}

export function getPrivacyPolicyTextHash(): string {
  const payload = `${PRIVACY_POLICY_VERSION}|${PRIVACY_NOTICE_CORE_TEXT}|${PRIVACY_NOTICE_ECOSYSTEM_TEXT}`;
  return crypto.createHash("sha256").update(payload, "utf8").digest("hex");
}

function sanitizeChannel(raw?: string | null): PrivacyConsentChannel {
  if (raw === "qr" || raw === "whatsapp" || raw === "email" || raw === "link") return raw;
  return "link";
}

export function createPrivacyConsentToken(input: {
  overrideKey: string;
  eventId: string;
  clientId?: string;
  channel?: PrivacyConsentChannel;
  ttlDays?: number;
}): { token: string; tokenId: string; expiresAt: string } {
  const now = Date.now();
  const ttlDays =
    typeof input.ttlDays === "number" && Number.isFinite(input.ttlDays) && input.ttlDays > 0
      ? Math.min(90, Math.round(input.ttlDays))
      : 30;
  const exp = now + ttlDays * 24 * 60 * 60 * 1000;
  const tid = crypto.randomBytes(8).toString("hex");
  const payload: PrivacyConsentTokenPayload = {
    v: 1,
    tid,
    ok: String(input.overrideKey || "").trim(),
    eid: String(input.eventId || "").trim(),
    cid: String(input.clientId || "").trim(),
    ch: sanitizeChannel(input.channel),
    iat: now,
    exp,
  };
  const b64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto
    .createHmac("sha256", getPrivacySigningSecret())
    .update(b64)
    .digest("base64url");
  return {
    token: `${b64}.${sig}`,
    tokenId: tid,
    expiresAt: new Date(exp).toISOString(),
  };
}

export function verifyPrivacyConsentToken(
  token?: string | null
): { valid: true; payload: PrivacyConsentTokenPayload } | { valid: false; error: string } {
  try {
    const raw = String(token || "").trim();
    const parts = raw.split(".");
    if (parts.length !== 2 || !parts[0] || !parts[1]) {
      return { valid: false, error: "Link di consenso non valido." };
    }
    const [b64, sig] = parts;
    const expected = crypto
      .createHmac("sha256", getPrivacySigningSecret())
      .update(b64)
      .digest("base64url");
    const sigBuf = Buffer.from(sig, "utf8");
    const expBuf = Buffer.from(expected, "utf8");
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return { valid: false, error: "Firma del link di consenso non valida." };
    }
    const parsed = JSON.parse(Buffer.from(b64, "base64url").toString("utf8")) as Partial<PrivacyConsentTokenPayload>;
    if (
      parsed.v !== 1 ||
      !parsed.tid ||
      !parsed.ok ||
      !parsed.eid ||
      typeof parsed.exp !== "number"
    ) {
      return { valid: false, error: "Contenuto del link di consenso non valido." };
    }
    if (Date.now() > parsed.exp) {
      return { valid: false, error: "Questo link di consenso è scaduto. Richiedine uno aggiornato in segreteria." };
    }
    return {
      valid: true,
      payload: {
        v: 1,
        tid: String(parsed.tid),
        ok: String(parsed.ok),
        eid: String(parsed.eid),
        cid: String(parsed.cid || ""),
        ch: sanitizeChannel(parsed.ch),
        iat: Number(parsed.iat || 0),
        exp: parsed.exp,
      },
    };
  } catch {
    return { valid: false, error: "Impossibile verificare il link di consenso." };
  }
}

export function hashClientIp(ip?: string | null): string | undefined {
  const clean = String(ip || "").trim();
  if (!clean) return undefined;
  return crypto
    .createHash("sha256")
    .update(`tda-gdpr-ip-v1:${clean}`, "utf8")
    .digest("hex")
    .slice(0, 16);
}

export function resolveConsentBaseUrl(originOverride?: string): string {
  const cand = String(originOverride || "").trim().replace(/\/+$/, "");
  if (/^https?:\/\/[^/\s]+$/i.test(cand)) return cand;
  const siteUrl = String(process.env.NEXT_PUBLIC_SITE_URL || "").trim().replace(/\/+$/, "");
  if (/^https?:\/\/[^/\s]+$/i.test(siteUrl)) return siteUrl;
  const appUrl = String(process.env.NEXT_PUBLIC_APP_URL || "").trim().replace(/\/+$/, "");
  if (/^https?:\/\/[^/\s]+$/i.test(appUrl)) return appUrl;
  const vercelUrl = String(process.env.VERCEL_URL || "").trim().replace(/\/+$/, "");
  if (vercelUrl) return `https://${vercelUrl.replace(/^https?:\/\//i, "")}`;
  return "https://ecosistema.laterradegliaranci.it";
}

export function buildPrivacyConsentShareCopy(params: {
  clientDisplayName?: string;
  consentUrl: string;
}): { whatsappText: string; emailSubject: string; emailBody: string } {
  const greetingName = String(params.clientDisplayName || "").trim();
  const hello = greetingName && greetingName.toLowerCase() !== "cliente da definire"
    ? `Gentile ${greetingName},`
    : "Buongiorno,";
  const whatsappText =
    `${hello} grazie per aver contattato La Terra degli Aranci.\n` +
    `Per confermare i tuoi dati e l'informativa privacy direttamente dal telefono (basta un tocco, salvataggio automatico), apri questo link personale:\n${params.consentUrl}`;
  const emailSubject = "La Terra degli Aranci — Conferma dati e informativa privacy";
  const emailBody =
    `${hello}\n\n` +
    `grazie per il tuo interesse per La Terra degli Aranci.\n` +
    `Ti invitiamo a verificare i tuoi dati già precompilati e confermare l'informativa privacy (salvataggio automatico, senza necessità di registrarti) al seguente link personale:\n\n` +
    `${params.consentUrl}\n\n` +
    `Un cordiale saluto,\nLa Terra degli Aranci`;
  return { whatsappText, emailSubject, emailBody };
}

export function buildWhatsappShareUrl(telefono?: string | null, message?: string): string {
  let digits = String(telefono || "").replace(/\D/g, "");
  if (digits.startsWith("0039")) digits = digits.slice(4);
  else if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.length >= 9 && digits.length <= 10 && /^[03]/.test(digits)) {
    digits = `39${digits}`;
  }
  const encodedMsg = encodeURIComponent(String(message || ""));
  if (digits.length >= 8) {
    return `https://wa.me/${digits}?text=${encodedMsg}`;
  }
  return `https://wa.me/?text=${encodedMsg}`;
}

export function buildMailtoShareUrl(email?: string | null, subject?: string, body?: string): string {
  const to = String(email || "").trim();
  const params = new URLSearchParams();
  if (subject) params.set("subject", subject);
  if (body) params.set("body", body);
  return `mailto:${encodeURIComponent(to)}?${params.toString()}`;
}
