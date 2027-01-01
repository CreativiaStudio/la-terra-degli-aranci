import crypto from "crypto";
import {
  getStore,
  saveStore,
  type EmailOutboxRecord,
  type EmailSuppressionRecord,
} from "./localDb";
import { hydrateStoreFromCloud, persistStoreToCloud } from "./cloudStoreSync";
import { isDemoEntity } from "./demoRolePlay";
import { logActivity, logError } from "./blackbox";
import {
  isSupabasePrimaryEnabled,
  readMetaPayloadFromSupabase,
  writeMetaPayloadToSupabase,
} from "./supabaseDb";
import { renderBrandedTdaEmailHtml } from "./emailTemplatePreview";

export { renderBrandedTdaEmailHtml };

const EMAIL_OUTBOX_META_KEY = "email_outbox";
const EMAIL_SUPPRESSIONS_META_KEY = "email_suppressions";
const MAX_OUTBOX_RECORDS = 500;

const DEFAULT_REGION = "eu-south-1";
const DEFAULT_CONFIGURATION_SET = "tda-crm-tracking";
const DEFAULT_SNS_TOPIC_ARN =
  "arn:aws:sns:eu-south-1:072148779821:tda-crm-ses-events";
const DEFAULT_IDENTITY = "laterradegliaranci.it";
const DEFAULT_FROM = "La Terra degli Aranci <info@laterradegliaranci.it>";
const DEFAULT_REPLY_TO = "info@laterradegliaranci.it";

const SNS_CERT_URL_REGEX =
  /^https:\/\/sns\.[a-z0-9-]+\.amazonaws\.com\/[A-Za-z0-9/_-]+\.pem$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const snsCertCache = new Map<string, string>();

export interface SesConfigSummary {
  configured: boolean;
  region: string;
  identity: string;
  from: string;
  replyTo: string;
  configurationSet: string;
  snsTopicArn: string;
}

export interface SesCredentialsConfig extends SesConfigSummary {
  accessKeyId: string;
  secretAccessKey: string;
}

export interface SesHealthResult {
  ok: boolean;
  configured: boolean;
  detail: string;
  verificationStatus?: string;
  dkimStatus?: string;
  mailFromStatus?: string;
}

export interface SendSesEmailInput {
  to: string;
  subject: string;
  text: string;
  html?: string;
  recipientName?: string;
  ctaLabel?: string;
  ctaUrl?: string;
  templateKey: string;
  quoteId?: string;
  clientId?: string;
  isDemo?: boolean;
  dedupKey?: string;
  replyTo?: string;
  from?: string;
  configurationSet?: string;
  actor?: string;
  fetchImpl?: typeof fetch;
}

export interface SendSesEmailResult {
  success: boolean;
  deduplicated?: boolean;
  suppressed?: boolean;
  unconfigured?: boolean;
  simulatedDemo?: boolean;
  messageId?: string;
  entry?: EmailOutboxRecord;
  error?: string;
}

export interface VerifiedSnsEnvelope {
  valid: boolean;
  reason?: string;
  type?: "SubscriptionConfirmation" | "Notification" | "UnsubscribeConfirmation";
  messageId?: string;
  topicArn?: string;
  subscribeUrl?: string;
  messageRaw?: string;
}

export function getSesCredentialsConfig(): SesCredentialsConfig {
  const accessKeyId = String(
    process.env.AWS_SES_ACCESS_KEY_ID || process.env.AWS_ACCESS_KEY_ID || ""
  ).trim();
  const secretAccessKey = String(
    process.env.AWS_SES_SECRET_ACCESS_KEY || process.env.AWS_SECRET_ACCESS_KEY || ""
  ).trim();
  const region = String(process.env.AWS_SES_REGION || DEFAULT_REGION).trim() || DEFAULT_REGION;
  const configurationSet =
    String(process.env.AWS_SES_CONFIGURATION_SET || DEFAULT_CONFIGURATION_SET).trim() ||
    DEFAULT_CONFIGURATION_SET;
  const snsTopicArn =
    String(process.env.AWS_SES_SNS_TOPIC_ARN || DEFAULT_SNS_TOPIC_ARN).trim() ||
    DEFAULT_SNS_TOPIC_ARN;
  const identity =
    String(process.env.TDA_EMAIL_IDENTITY || DEFAULT_IDENTITY).trim() || DEFAULT_IDENTITY;
  const from = String(process.env.TDA_EMAIL_FROM || DEFAULT_FROM).trim() || DEFAULT_FROM;
  const replyTo =
    String(process.env.TDA_EMAIL_REPLY_TO || DEFAULT_REPLY_TO).trim() || DEFAULT_REPLY_TO;

  return {
    configured: Boolean(accessKeyId && secretAccessKey),
    accessKeyId,
    secretAccessKey,
    region,
    identity,
    from,
    replyTo,
    configurationSet,
    snsTopicArn,
  };
}

export function getSesConfigSummary(): SesConfigSummary {
  const { accessKeyId: _ak, secretAccessKey: _sk, ...summary } = getSesCredentialsConfig();
  return summary;
}

function hmacSha256(key: crypto.BinaryLike, data: string): Buffer {
  return crypto.createHmac("sha256", key).update(data, "utf8").digest();
}

function sha256Hex(data: string): string {
  return crypto.createHash("sha256").update(data, "utf8").digest("hex");
}

function sanitizeSesTag(value: unknown, fallback = "tda"): string {
  const clean = String(value || "")
    .replace(/[^A-Za-z0-9_-]/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 256);
  return clean || fallback;
}

/** Firma una richiesta HTTP AWS Signature Version 4 (SES v2). */
export function signAwsSesRequest(params: {
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
  service?: string;
  method: "GET" | "POST" | "PUT" | "DELETE";
  host?: string;
  path: string;
  body?: string;
  contentType?: string;
  now?: Date;
}): { url: string; headers: Record<string, string> } {
  const service = params.service || "ses";
  const host = params.host || `email.${params.region}.amazonaws.com`;
  const now = params.now || new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const bodyStr = params.body ?? "";
  const payloadHash = sha256Hex(bodyStr);

  const headerMap: Record<string, string> = {
    host,
    "x-amz-date": amzDate,
  };
  if (params.contentType) {
    headerMap["content-type"] = params.contentType;
  }

  const sortedHeaderKeys = Object.keys(headerMap).sort();
  const canonicalHeaders = sortedHeaderKeys.map((k) => `${k}:${headerMap[k]}\n`).join("");
  const signedHeaders = sortedHeaderKeys.join(";");
  const canonicalRequest = [
    params.method,
    params.path,
    "",
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");

  const credentialScope = `${dateStamp}/${params.region}/${service}/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n");

  const kDate = hmacSha256(`AWS4${params.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, params.region);
  const kService = hmacSha256(kRegion, service);
  const kSigning = hmacSha256(kService, "aws4_request");
  const signature = crypto
    .createHmac("sha256", kSigning)
    .update(stringToSign, "utf8")
    .digest("hex");

  const headers: Record<string, string> = {
    "x-amz-date": amzDate,
    Authorization: `AWS4-HMAC-SHA256 Credential=${params.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
  if (params.contentType) {
    headers["content-type"] = params.contentType;
  }

  return {
    url: `https://${host}${params.path}`,
    headers,
  };
}

function mergeOutboxRecords(
  primary: EmailOutboxRecord[],
  secondary: EmailOutboxRecord[]
): EmailOutboxRecord[] {
  const byId = new Map<string, EmailOutboxRecord>();
  for (const r of [...secondary, ...primary]) {
    if (!r || !r.id) continue;
    const prev = byId.get(r.id);
    if (!prev) {
      byId.set(r.id, r);
    } else {
      const prevTime = String(prev.lastEventAt || prev.sentAt || prev.createdAt || "");
      const nextTime = String(r.lastEventAt || r.sentAt || r.createdAt || "");
      byId.set(r.id, nextTime >= prevTime ? r : prev);
    }
  }
  return Array.from(byId.values())
    .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")))
    .slice(0, MAX_OUTBOX_RECORDS);
}

/** Legge lo storico invii Amazon SES unendo Supabase EU (solo reali) e store locale/R2 (reali + demo). */
export async function getEmailOutboxRecords(options?: {
  includeDemo?: boolean;
}): Promise<EmailOutboxRecord[]> {
  const includeDemo = options?.includeDemo !== false;
  await hydrateStoreFromCloud({ scopes: ["r2"] }).catch(() => undefined);
  const store = getStore();
  const localRecords = Array.isArray(store.email_outbox) ? store.email_outbox : [];
  const sbRecords = isSupabasePrimaryEnabled()
    ? await readMetaPayloadFromSupabase<EmailOutboxRecord[]>(EMAIL_OUTBOX_META_KEY).catch(() => null)
    : null;

  const merged = mergeOutboxRecords(
    Array.isArray(sbRecords) ? sbRecords.filter((r) => !r?.is_demo && !isDemoEntity({ id: r?.quoteId, email: r?.to })) : [],
    localRecords
  );

  return includeDemo
    ? merged
    : merged.filter((r) => !r.is_demo && !isDemoEntity({ id: r.quoteId, email: r.to }));
}

/** Legge la mappa delle suppression (bounce permanenti e complaint). */
export async function getEmailSuppressionMap(): Promise<Record<string, EmailSuppressionRecord>> {
  await hydrateStoreFromCloud({ scopes: ["r2"] }).catch(() => undefined);
  const store = getStore();
  const localMap =
    store.email_suppressions && typeof store.email_suppressions === "object"
      ? store.email_suppressions
      : {};
  const sbMap = isSupabasePrimaryEnabled()
    ? await readMetaPayloadFromSupabase<Record<string, EmailSuppressionRecord>>(
        EMAIL_SUPPRESSIONS_META_KEY
      ).catch(() => null)
    : null;

  const combined: Record<string, EmailSuppressionRecord> = {};
  for (const [k, v] of Object.entries(localMap)) {
    if (v && v.email) combined[k.toLowerCase()] = v;
  }
  if (sbMap && typeof sbMap === "object") {
    for (const [k, v] of Object.entries(sbMap)) {
      if (v && v.email) combined[k.toLowerCase()] = v;
    }
  }
  return combined;
}

async function saveOutboxRecords(
  records: EmailOutboxRecord[],
  options: { isDemoTarget?: boolean } = {}
): Promise<void> {
  await hydrateStoreFromCloud({ scopes: ["r2"] }).catch(() => undefined);
  const store = getStore();
  const existingLocal = Array.isArray(store.email_outbox) ? store.email_outbox : [];
  const byId = new Map<string, EmailOutboxRecord>();
  for (const r of existingLocal) {
    if (r?.id) byId.set(r.id, r);
  }
  for (const r of records) {
    if (r?.id) byId.set(r.id, r);
  }
  const capped = Array.from(byId.values())
    .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")))
    .slice(0, MAX_OUTBOX_RECORDS);

  store.email_outbox = capped;
  saveStore(store);

  if (options.isDemoTarget) {
    await persistStoreToCloud(undefined, { skipSupabase: true }).catch(() => undefined);
    return;
  }

  await persistStoreToCloud(undefined, { skipSupabase: true }).catch(() => undefined);
  if (isSupabasePrimaryEnabled()) {
    const nonDemoOnly = capped.filter(
      (r) => !r.is_demo && !isDemoEntity({ id: r.quoteId, email: r.to })
    );
    await writeMetaPayloadToSupabase(EMAIL_OUTBOX_META_KEY, nonDemoOnly).catch(() => undefined);
  }
}

async function saveSuppressionMap(
  suppressions: Record<string, EmailSuppressionRecord>
): Promise<void> {
  await hydrateStoreFromCloud({ scopes: ["r2"] }).catch(() => undefined);
  const store = getStore();
  const cleanMap: Record<string, EmailSuppressionRecord> = {
    ...(store.email_suppressions && typeof store.email_suppressions === "object"
      ? store.email_suppressions
      : {}),
  };
  for (const [k, v] of Object.entries(suppressions || {})) {
    const lower = String(k || "").trim().toLowerCase();
    if (!lower || !v || isDemoEntity({ email: lower })) continue;
    cleanMap[lower] = { ...v, email: lower };
  }

  store.email_suppressions = cleanMap;
  saveStore(store);
  await persistStoreToCloud(undefined, { skipSupabase: true }).catch(() => undefined);

  if (isSupabasePrimaryEnabled()) {
    await writeMetaPayloadToSupabase(EMAIL_SUPPRESSIONS_META_KEY, cleanMap).catch(() => undefined);
  }
}

/** Verifica in sola lettura lo stato di verifica DKIM / MAIL FROM dell'identità SES su AWS eu-south-1. */
export async function checkSesHealth(options?: {
  fetchImpl?: typeof fetch;
}): Promise<SesHealthResult> {
  const cfg = getSesCredentialsConfig();
  if (!cfg.configured) {
    return {
      ok: false,
      configured: false,
      detail: "Credenziali AWS SES non configurate nelle variabili d'ambiente",
    };
  }

  const fetchFn = options?.fetchImpl || fetch;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const signed = signAwsSesRequest({
      accessKeyId: cfg.accessKeyId,
      secretAccessKey: cfg.secretAccessKey,
      region: cfg.region,
      service: "ses",
      method: "GET",
      path: `/v2/email/identities/${encodeURIComponent(cfg.identity)}`,
    });

    const res = await fetchFn(signed.url, {
      method: "GET",
      headers: signed.headers,
      signal: controller.signal,
    });
    if (!res.ok) {
      return {
        ok: false,
        configured: true,
        detail: `AWS SES HTTP ${res.status} durante verifica identità ${cfg.identity}`,
      };
    }

    const body = (await res.json()) as any;
    const verificationStatus = String(body?.VerificationStatus || "UNKNOWN");
    const dkimStatus = String(body?.DkimAttributes?.Status || "UNKNOWN");
    const mailFromStatus = String(body?.MailFromAttributes?.MailFromDomainStatus || "UNKNOWN");
    const verified = verificationStatus === "SUCCESS" && dkimStatus === "SUCCESS";

    return {
      ok: verified,
      configured: true,
      detail: verified
        ? `Amazon SES Milano attivo (${cfg.identity} verificato DKIM + MAIL FROM)`
        : `Amazon SES in verifica DNS (${cfg.identity}: Verification=${verificationStatus}, DKIM=${dkimStatus}, MAIL_FROM=${mailFromStatus})`,
      verificationStatus,
      dkimStatus,
      mailFromStatus,
    };
  } catch (err: any) {
    return {
      ok: false,
      configured: true,
      detail: err?.message || "Errore connessione AWS SES",
    };
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Invia un'email transazionale/automatica esclusivamente via Amazon SES (`eu-south-1`).
 * Rispetta rigorosamente l'isolamento `is_demo`, idempotenza su `dedupKey` e suppression list.
 */
export async function sendSesEmail(input: SendSesEmailInput): Promise<SendSesEmailResult> {
  const cfg = getSesCredentialsConfig();
  const to = String(input.to || "").trim().toLowerCase();
  const subject = String(input.subject || "").trim();
  const text = String(input.text || "").trim();
  const from = String(input.from || cfg.from).trim();
  const replyTo = String(input.replyTo || cfg.replyTo).trim();
  const configurationSet =
    String(input.configurationSet || cfg.configurationSet).trim() || cfg.configurationSet;
  const nowIso = new Date().toISOString();

  if (!EMAIL_RE.test(to)) {
    return { success: false, error: "Indirizzo email destinatario non valido." };
  }
  if (!subject || !text) {
    return { success: false, error: "Oggetto e testo dell'email sono obbligatori." };
  }

  const isDemo = Boolean(
    input.isDemo || isDemoEntity({ id: input.quoteId, email: to })
  );

  const existingRecords = await getEmailOutboxRecords({ includeDemo: true });

  // 1. Idempotenza su dedupKey (es. promemoria opzione -1gg per la stessa scadenza)
  if (input.dedupKey) {
    const dup = existingRecords.find(
      (r) =>
        r.dedupKey === input.dedupKey &&
        (r.status === "sent" ||
          r.status === "delivered" ||
          r.status === "opened" ||
          r.status === "clicked" ||
          r.status === "simulated_demo")
    );
    if (dup) {
      return {
        success: true,
        deduplicated: true,
        simulatedDemo: dup.status === "simulated_demo",
        messageId: dup.messageId,
        entry: dup,
      };
    }
  }

  // 2. Guardia Isolamento Demo: MAI inviare email reali verso AWS SES per entità demo
  if (isDemo) {
    const demoEntry: EmailOutboxRecord = {
      id: `em-demo-${crypto.randomUUID()}`,
      messageId: `demo-ses-${Date.now()}`,
      dedupKey: input.dedupKey,
      provider: "simulated_demo",
      status: "simulated_demo",
      to,
      from,
      replyTo,
      subject,
      templateKey: sanitizeSesTag(input.templateKey, "demo"),
      quoteId: input.quoteId,
      clientId: input.clientId,
      is_demo: true,
      configurationSet,
      createdAt: nowIso,
      sentAt: nowIso,
      lastEventAt: nowIso,
      actor: input.actor || "Role Play Demo",
    };

    await saveOutboxRecords([demoEntry, ...existingRecords], { isDemoTarget: true });
    logActivity({
      category: "SISTEMA",
      actor: input.actor || "Role Play Demo",
      action: "SES_EMAIL_DEMO_SIMULATA",
      message: `Invio email simulato (is_demo) a ${to}: "${subject}"`,
      metadata: { templateKey: demoEntry.templateKey, quoteId: input.quoteId },
    });
    return {
      success: true,
      simulatedDemo: true,
      messageId: demoEntry.messageId,
      entry: demoEntry,
    };
  }

  // 3. Suppression list locale (Bounce permanenti / Complaint)
  const suppressions = await getEmailSuppressionMap();
  const suppressed = suppressions[to];
  if (suppressed) {
    return {
      success: false,
      suppressed: true,
      error: `Destinatario in suppression list (${suppressed.reason}): ${to}`,
    };
  }

  // 4. Verifica credenziali SES configurate
  if (!cfg.configured) {
    const skipEntry: EmailOutboxRecord = {
      id: `em-skip-${crypto.randomUUID()}`,
      dedupKey: input.dedupKey,
      provider: "aws_ses",
      status: "skipped_unconfigured",
      to,
      from,
      replyTo,
      subject,
      templateKey: sanitizeSesTag(input.templateKey),
      quoteId: input.quoteId,
      clientId: input.clientId,
      is_demo: false,
      configurationSet,
      createdAt: nowIso,
      lastEventAt: nowIso,
      error: "Credenziali AWS SES non configurate",
      actor: input.actor || "Sistema TDA",
    };
    await saveOutboxRecords([skipEntry, ...existingRecords], { isDemoTarget: false });
    return {
      success: false,
      unconfigured: true,
      entry: skipEntry,
      error: "Credenziali AWS SES non configurate nell'ambiente.",
    };
  }

  // 5. Invio reale via AWS SES v2 API (`POST /v2/email/outbound-emails`)
  const html =
    input.html ||
    renderBrandedTdaEmailHtml({
      subject,
      bodyText: text,
      recipientName: input.recipientName,
      ctaLabel: input.ctaLabel,
      ctaUrl: input.ctaUrl,
    });

  const payloadObj: Record<string, any> = {
    FromEmailAddress: from,
    Destination: {
      ToAddresses: [to],
    },
    ReplyToAddresses: [replyTo],
    Content: {
      Simple: {
        Subject: { Data: subject, Charset: "UTF-8" },
        Body: {
          Text: { Data: text, Charset: "UTF-8" },
          Html: { Data: html, Charset: "UTF-8" },
        },
      },
    },
    ConfigurationSetName: configurationSet,
    EmailTags: [
      { Name: "tenant", Value: "la_terra_degli_aranci" },
      { Name: "template", Value: sanitizeSesTag(input.templateKey) },
      ...(input.quoteId ? [{ Name: "quote_id", Value: sanitizeSesTag(input.quoteId) }] : []),
    ],
  };

  const fetchFn = input.fetchImpl || fetch;
  try {
    const signed = signAwsSesRequest({
      accessKeyId: cfg.accessKeyId,
      secretAccessKey: cfg.secretAccessKey,
      region: cfg.region,
      service: "ses",
      method: "POST",
      path: "/v2/email/outbound-emails",
      contentType: "application/json",
      body: JSON.stringify(payloadObj),
    });

    const res = await fetchFn(signed.url, {
      method: "POST",
      headers: signed.headers,
      body: JSON.stringify(payloadObj),
    });
    const rawResp = await res.text();
    let parsedResp: any = {};
    try {
      parsedResp = rawResp ? JSON.parse(rawResp) : {};
    } catch {
      parsedResp = {};
    }

    if (!res.ok) {
      const errMsg = parsedResp?.message || `AWS SES HTTP ${res.status}`;
      const failedEntry: EmailOutboxRecord = {
        id: `em-fail-${crypto.randomUUID()}`,
        dedupKey: input.dedupKey,
        provider: "aws_ses",
        status: "failed",
        to,
        from,
        replyTo,
        subject,
        templateKey: sanitizeSesTag(input.templateKey),
        quoteId: input.quoteId,
        clientId: input.clientId,
        is_demo: false,
        configurationSet,
        createdAt: nowIso,
        lastEventAt: nowIso,
        error: errMsg,
        actor: input.actor || "Sistema TDA",
      };
      await saveOutboxRecords([failedEntry, ...existingRecords], { isDemoTarget: false });
      logError("SISTEMA", input.actor || "Amazon SES", "SES_INVIO_ERRORE", new Error(errMsg), {
        to,
        templateKey: input.templateKey,
        status: res.status,
      });
      return { success: false, entry: failedEntry, error: errMsg };
    }

    const messageId = String(parsedResp?.MessageId || `ses-${Date.now()}`);
    const sentEntry: EmailOutboxRecord = {
      id: `em-${crypto.randomUUID()}`,
      messageId,
      dedupKey: input.dedupKey,
      provider: "aws_ses",
      status: "sent",
      to,
      from,
      replyTo,
      subject,
      templateKey: sanitizeSesTag(input.templateKey),
      quoteId: input.quoteId,
      clientId: input.clientId,
      is_demo: false,
      configurationSet,
      createdAt: nowIso,
      sentAt: nowIso,
      lastEventAt: nowIso,
      actor: input.actor || "Sistema TDA",
    };

    await saveOutboxRecords([sentEntry, ...existingRecords], { isDemoTarget: false });
    logActivity({
      category: "EVENTI",
      actor: input.actor || "Amazon SES",
      action: "SES_EMAIL_INVIATA",
      message: `Email "${subject}" inviata a ${to} tramite Amazon SES (${messageId})`,
      metadata: { messageId, templateKey: sentEntry.templateKey, quoteId: input.quoteId },
    });

    return {
      success: true,
      messageId,
      entry: sentEntry,
    };
  } catch (err: any) {
    const errMsg = err?.message || "Errore di rete verso AWS SES";
    const failedEntry: EmailOutboxRecord = {
      id: `em-fail-${crypto.randomUUID()}`,
      dedupKey: input.dedupKey,
      provider: "aws_ses",
      status: "failed",
      to,
      from,
      replyTo,
      subject,
      templateKey: sanitizeSesTag(input.templateKey),
      quoteId: input.quoteId,
      clientId: input.clientId,
      is_demo: false,
      configurationSet,
      createdAt: nowIso,
      lastEventAt: nowIso,
      error: errMsg,
      actor: input.actor || "Sistema TDA",
    };
    await saveOutboxRecords([failedEntry, ...existingRecords], { isDemoTarget: false });
    logError("SISTEMA", input.actor || "Amazon SES", "SES_INVIO_ERRORE", err, {
      to,
      templateKey: input.templateKey,
    });
    return { success: false, entry: failedEntry, error: errMsg };
  }
}

function buildSnsCanonicalString(envelope: Record<string, any>): string | null {
  const type = String(envelope.Type || "");
  if (type === "Notification") {
    const fields = ["Message", "MessageId", "Subject", "Timestamp", "TopicArn", "Type"];
    let out = "";
    for (const key of fields) {
      if (key === "Subject" && envelope.Subject === undefined) continue;
      if (envelope[key] === undefined || envelope[key] === null) return null;
      out += `${key}\n${String(envelope[key])}\n`;
    }
    return out;
  }
  if (type === "SubscriptionConfirmation" || type === "UnsubscribeConfirmation") {
    const fields = ["Message", "MessageId", "SubscribeURL", "Timestamp", "Token", "TopicArn", "Type"];
    let out = "";
    for (const key of fields) {
      if (envelope[key] === undefined || envelope[key] === null) return null;
      out += `${key}\n${String(envelope[key])}\n`;
    }
    return out;
  }
  return null;
}

/**
 * Verifica crittograficamente un payload webhook Amazon SNS (SigningCertURL, TopicArn, RSA-SHA1/SHA256).
 */
export async function verifyAndParseSnsEnvelope(
  rawBody: string,
  options?: {
    expectedTopicArn?: string;
    certFetcher?: (url: string) => Promise<string>;
  }
): Promise<VerifiedSnsEnvelope> {
  let env: Record<string, any>;
  try {
    env = JSON.parse(rawBody);
  } catch {
    return { valid: false, reason: "invalid_json" };
  }

  if (!env || typeof env !== "object") {
    return { valid: false, reason: "empty_envelope" };
  }

  const type = String(env.Type || "");
  if (type !== "SubscriptionConfirmation" && type !== "Notification") {
    return { valid: false, reason: "unsupported_sns_type" };
  }

  const expectedTopicArn = String(
    options?.expectedTopicArn ||
      process.env.AWS_SES_SNS_TOPIC_ARN ||
      DEFAULT_SNS_TOPIC_ARN
  ).trim();
  const topicArn = String(env.TopicArn || "").trim();
  if (!topicArn || (expectedTopicArn && topicArn !== expectedTopicArn)) {
    return { valid: false, reason: "topic_arn_mismatch" };
  }

  const certUrl = String(env.SigningCertURL || "").trim();
  if (!certUrl || certUrl.includes("..") || !SNS_CERT_URL_REGEX.test(certUrl)) {
    return { valid: false, reason: "invalid_signing_cert_url" };
  }

  const canonical = buildSnsCanonicalString(env);
  const signatureB64 = String(env.Signature || "").trim();
  if (!canonical || !signatureB64) {
    return { valid: false, reason: "missing_signature_fields" };
  }

  let certPem = snsCertCache.get(certUrl) || "";
  if (!certPem) {
    try {
      if (options?.certFetcher) {
        certPem = await options.certFetcher(certUrl);
      } else {
        const res = await fetch(certUrl, { method: "GET" });
        if (!res.ok) return { valid: false, reason: `cert_fetch_http_${res.status}` };
        certPem = await res.text();
      }
      if (certPem) snsCertCache.set(certUrl, certPem);
    } catch {
      return { valid: false, reason: "cert_fetch_failed" };
    }
  }

  const sigVersion = String(env.SignatureVersion || "1").trim();
  const alg = sigVersion === "2" ? "RSA-SHA256" : "RSA-SHA1";
  try {
    const verifier = crypto.createVerify(alg);
    verifier.update(canonical, "utf8");
    verifier.end();
    const ok = verifier.verify(certPem, Buffer.from(signatureB64, "base64"));
    if (!ok) {
      return { valid: false, reason: "signature_verification_failed" };
    }
  } catch {
    return { valid: false, reason: "signature_crypto_error" };
  }

  return {
    valid: true,
    type,
    messageId: String(env.MessageId || ""),
    topicArn,
    subscribeUrl: env.SubscribeURL ? String(env.SubscribeURL) : undefined,
    messageRaw: env.Message !== undefined ? String(env.Message) : undefined,
  };
}

const POSITIVE_STATUS_RANK: Partial<Record<EmailOutboxRecord["status"], number>> = {
  sent: 1,
  delivered: 2,
  opened: 3,
  clicked: 4,
};

/** Applica un evento SNS di Amazon SES (Send, Delivery, Open, Click, Bounce, Complaint, Reject). */
export async function applySesTrackingEvent(
  sesEvent: Record<string, any>
): Promise<{ updated: boolean; suppressedAdded: boolean; eventType: string }> {
  const eventType = String(
    sesEvent?.eventType || sesEvent?.notificationType || ""
  ).trim();
  const messageId = String(sesEvent?.mail?.messageId || "").trim();
  const nowIso = new Date().toISOString();

  const records = await getEmailOutboxRecords({ includeDemo: true });
  let updated = false;
  let suppressedAdded = false;

  const eventTimestamp = String(
    sesEvent?.delivery?.timestamp ||
      sesEvent?.open?.timestamp ||
      sesEvent?.click?.timestamp ||
      sesEvent?.bounce?.timestamp ||
      sesEvent?.complaint?.timestamp ||
      sesEvent?.mail?.timestamp ||
      nowIso
  );

  const nextRecords = records.map((rec) => {
    if (!messageId || rec.messageId !== messageId) return rec;
    updated = true;
    const next: EmailOutboxRecord = { ...rec, lastEventAt: eventTimestamp };
    const currentRank = POSITIVE_STATUS_RANK[rec.status] || 0;

    switch (eventType) {
      case "Send":
        if (currentRank < 1) next.status = "sent";
        next.sentAt = rec.sentAt || eventTimestamp;
        break;
      case "Delivery":
        if (currentRank < 2) next.status = "delivered";
        next.deliveredAt = rec.deliveredAt || eventTimestamp;
        break;
      case "Open":
        next.openCount = (rec.openCount || 0) + 1;
        next.openedAt = rec.openedAt || eventTimestamp;
        if (currentRank < 3) next.status = "opened";
        break;
      case "Click":
        next.clickCount = (rec.clickCount || 0) + 1;
        next.clickedAt = rec.clickedAt || eventTimestamp;
        if (sesEvent?.click?.link) {
          next.lastClickedUrl = String(sesEvent.click.link).slice(0, 500);
        }
        next.status = "clicked";
        break;
      case "Bounce":
        next.status = "bounced";
        next.bouncedAt = eventTimestamp;
        next.bounceReason = String(
          sesEvent?.bounce?.bounceSubType || sesEvent?.bounce?.bounceType || "Bounce"
        );
        break;
      case "Complaint":
        next.status = "complained";
        next.bounceReason = String(
          sesEvent?.complaint?.complaintFeedbackType || "Complaint"
        );
        break;
      case "Reject":
        next.status = "rejected";
        next.bounceReason = String(sesEvent?.reject?.reason || "Rejected");
        break;
      default:
        break;
    }

    return next;
  });

  if (updated) {
    await saveOutboxRecords(nextRecords, { isDemoTarget: false });
  }

  // Aggiunta automatica in suppression list su Bounce permanente o Complaint
  if (eventType === "Bounce" || eventType === "Complaint") {
    const bounceType = String(sesEvent?.bounce?.bounceType || "").trim();
    const shouldSuppress =
      eventType === "Complaint" || !bounceType || bounceType === "Permanent";

    if (shouldSuppress) {
      const recipients: string[] = [];
      if (Array.isArray(sesEvent?.bounce?.bouncedRecipients)) {
        for (const r of sesEvent.bounce.bouncedRecipients) {
          if (r?.emailAddress) recipients.push(String(r.emailAddress).trim().toLowerCase());
        }
      }
      if (Array.isArray(sesEvent?.complaint?.complainedRecipients)) {
        for (const r of sesEvent.complaint.complainedRecipients) {
          if (r?.emailAddress) recipients.push(String(r.emailAddress).trim().toLowerCase());
        }
      }
      if (recipients.length === 0 && Array.isArray(sesEvent?.mail?.destination)) {
        for (const d of sesEvent.mail.destination) {
          if (d) recipients.push(String(d).trim().toLowerCase());
        }
      }

      if (recipients.length > 0) {
        const suppressions = await getEmailSuppressionMap();
        for (const email of recipients) {
          if (!EMAIL_RE.test(email) || isDemoEntity({ email })) continue;
          suppressions[email] = {
            email,
            reason: eventType === "Complaint" ? "complaint" : "bounce",
            detail: String(
              sesEvent?.bounce?.bounceSubType ||
                sesEvent?.complaint?.complaintFeedbackType ||
                eventType
            ),
            createdAt: nowIso,
            messageId: messageId || undefined,
          };
          suppressedAdded = true;
        }
        if (suppressedAdded) {
          await saveSuppressionMap(suppressions);
        }
      }
    }
  }

  if (eventType === "Bounce" || eventType === "Complaint" || eventType === "Reject") {
    logError(
      "SISTEMA",
      "Amazon SES SNS",
      `SES_EVENTO_${eventType.toUpperCase()}`,
      new Error(`Evento ${eventType} su messaggio ${messageId || "n/d"}`),
      { messageId, eventType }
    );
  } else if (updated) {
    logActivity({
      category: "EVENTI",
      actor: "Amazon SES SNS",
      action: `SES_TRACK_${eventType.toUpperCase()}`,
      message: `Stato email aggiornato via SNS (${eventType}) per ${messageId}`,
      metadata: { messageId, eventType },
    });
  }

  return { updated, suppressedAdded, eventType };
}

/**
 * Restituisce lo storico email tracciato (inviate, consegnate, aperte, cliccate, bounce)
 * filtrato per singolo cliente (per `clientId`, uno dei suoi `quoteIds` o uno dei suoi indirizzi email).
 */
export async function getEmailTrackingForClient(params: {
  clientId?: string;
  quoteIds?: string[];
  emails?: string[];
}): Promise<EmailOutboxRecord[]> {
  const clientIdClean = String(params?.clientId || "").trim().toLowerCase();
  const quoteIdSet = new Set(
    (params?.quoteIds || []).map((q) => String(q || "").trim().toLowerCase()).filter(Boolean)
  );
  const emailSet = new Set(
    (params?.emails || []).map((e) => String(e || "").trim().toLowerCase()).filter(Boolean)
  );

  if (!clientIdClean && quoteIdSet.size === 0 && emailSet.size === 0) {
    return [];
  }

  const all = await getEmailOutboxRecords({ includeDemo: true });
  return all
    .filter((r) => {
      const rCid = String(r.clientId || "").trim().toLowerCase();
      const rQid = String(r.quoteId || "").trim().toLowerCase();
      const rTo = String(r.to || "").trim().toLowerCase();
      if (clientIdClean && rCid === clientIdClean) return true;
      if (rQid && quoteIdSet.has(rQid)) return true;
      if (rTo && emailSet.has(rTo)) return true;
      return false;
    })
    .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
}
