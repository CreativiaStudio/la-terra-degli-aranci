/**
 * emailCampaigns.ts — Motore Campagne Email Massivo & Tracking Atomico (Amazon SES + Supabase).
 *
 * - Legge i destinatari reali direttamente dai Clienti dell'Ecosistema TDA (Supabase + Open Day + GCal).
 * - Filtra automaticamente record demo, email malformate, suppression list e disiscritti GDPR.
 * - Invia tramite Amazon SES v2 (`eu-south-1`, Configuration Set `tda-crm-tracking`) con
 *   header `List-Unsubscribe` + `List-Unsubscribe-Post: List-Unsubscribe=One-Click` (RFC 8058)
 *   e throttling controllato in batch da 12 email (entro il limite 14/sec SES).
 * - Traccia in tempo reale in modo atomico (via RPC PostgreSQL `record_email_tracking_event`):
 *   Invio (Send), Consegna/Ricezione (Delivery), Apertura/Lettura (Open SES + First-Party Pixel
 *   con deduplica 45s e rilevamento Apple Privacy Proxy), Click sulla CTA Eventbrite
 *   (redirect brandizzato `/api/email/c/[rid]`), Bounce, Complaint e Disiscrizioni.
 */

import crypto from "crypto";
import { getServiceSupabase } from "./supabase";
import { getClientsFast, getQuotesFast } from "./dataHelper";
import { getStore } from "./localDb";
import { hydrateStoreFromCloud } from "./cloudStoreSync";
import { getOpenDayAdminData } from "./openDayCloudSync";
import { getGCalClientsMap } from "./gcalProjection";
import { isDemoEntity } from "./demoRolePlay";
import { logActivity, logError } from "./blackbox";
import {
  getEmailSuppressionMap,
  getSesCredentialsConfig,
  signAwsSesRequest,
} from "./emailSes";
import {
  buildTrackedDestinationUrl,
  CONCERTO_FINE_ANNO_2026_PRESET,
  renderEventCampaignEmailHtml,
  renderEventCampaignPlainText,
  type CampaignTemplateStyle,
} from "./emailCampaignTemplate";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DEMO_SYNTHETIC_EMAIL_RE =
  /(?:\.demo@|\.live@|@example\.com$|@tda\.it$|@test\.|matteo\.esposito\.test@|^demo[-_.])/i;
const DEFAULT_PUBLIC_ORIGIN = "https://ecosistema.laterradegliaranci.it";
const BATCH_CONCURRENCY = 8;
const BATCH_PAUSE_MS = 750; // ~10.6 email/s max -> ben sotto il tetto AWS SES 14/sec

function isDemoOrSyntheticEmail(email: string | null | undefined): boolean {
  const clean = String(email || "").trim().toLowerCase();
  if (!clean) return false;
  return DEMO_SYNTHETIC_EMAIL_RE.test(clean);
}

async function fetchAllUnsubscribedEmails(supabase: any): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  for (let offset = 0; offset < 50_000; offset += 1000) {
    const { data, error } = await supabase
      .from("email_unsubscribes")
      .select("email,reason")
      .range(offset, offset + 999);
    if (error || !data || data.length === 0) break;
    for (const row of data) {
      if (row?.email) {
        map.set(String(row.email).trim().toLowerCase(), String(row.reason || "user_unsubscribe"));
      }
    }
    if (data.length < 1000) break;
  }
  return map;
}

async function fetchAllLiveSentCampaignEmails(
  supabase: any,
  campaignId: string
): Promise<Set<string>> {
  const set = new Set<string>();
  for (let offset = 0; offset < 50_000; offset += 1000) {
    const { data, error } = await supabase
      .from("email_campaign_recipients")
      .select("email,status")
      .eq("campaign_id", campaignId)
      .eq("is_test", false)
      .range(offset, offset + 999);
    if (error || !data || data.length === 0) break;
    for (const row of data) {
      if (row?.email && row.status !== "failed") {
        set.add(String(row.email).trim().toLowerCase());
      }
    }
    if (data.length < 1000) break;
  }
  return set;
}

export interface EmailCampaignRow {
  id: string;
  slug: string | null;
  name: string;
  subject: string;
  preview_text: string;
  body_text: string;
  hero_image_url: string | null;
  event_date_label: string | null;
  event_location_label: string | null;
  event_highlight_label: string | null;
  cta_label: string;
  cta_url: string;
  template_style: CampaignTemplateStyle;
  from_email: string;
  reply_to: string;
  audience_filter: Record<string, any>;
  status: "draft" | "sending" | "sent" | "partial" | "failed";
  total_recipients: number;
  created_by: string;
  sent_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface EmailCampaignRecipientRow {
  id: string;
  campaign_id: string;
  client_id: string | null;
  recipient_name: string;
  email: string;
  is_test: boolean;
  ses_message_id: string | null;
  unsubscribe_token: string;
  status:
    | "queued"
    | "sent"
    | "delivered"
    | "opened"
    | "clicked"
    | "bounced"
    | "complained"
    | "rejected"
    | "suppressed"
    | "unsubscribed"
    | "failed";
  sent_at: string | null;
  delivered_at: string | null;
  first_opened_at: string | null;
  last_opened_at: string | null;
  open_count: number;
  open_sources: string[];
  proxy_open_only: boolean;
  first_clicked_at: string | null;
  last_clicked_at: string | null;
  click_count: number;
  cta_click_count: number;
  last_clicked_url: string | null;
  bounced_at: string | null;
  bounce_type: string | null;
  bounce_reason: string | null;
  complained_at: string | null;
  unsubscribed_at: string | null;
  error_message: string | null;
  last_user_agent: string | null;
  last_event_at: string;
  created_at: string;
  updated_at: string;
}

export interface EmailCampaignEventRow {
  id: number;
  campaign_id: string;
  recipient_id: string | null;
  ses_message_id: string | null;
  email: string;
  event_type:
    | "send"
    | "delivery"
    | "open"
    | "click"
    | "bounce"
    | "complaint"
    | "reject"
    | "unsubscribe";
  source: string;
  is_cta: boolean;
  is_proxy_prefetch: boolean;
  target_url: string | null;
  user_agent: string | null;
  metadata: Record<string, any>;
  occurred_at: string;
}

export interface CampaignFunnelMetrics {
  totalRecipients: number;
  sent: number;
  delivered: number;
  deliveryRatePct: number;
  uniqueOpened: number;
  openRatePct: number;
  totalOpens: number;
  proxyOnlyOpens: number;
  uniqueClicked: number;
  uniqueCtaClicked: number;
  ctaClickRatePct: number;
  ctaClickToOpenRatePct: number;
  totalClicks: number;
  totalCtaClicks: number;
  bounced: number;
  complained: number;
  failed: number;
  unsubscribed: number;
}

export interface EcosystemAudienceContact {
  email: string;
  clientId: string | null;
  name: string;
  tags: string[];
  segment: string;
  isUnsubscribed: boolean;
  isSuppressed: boolean;
  suppressionReason?: string;
  alreadySentInCampaign?: boolean;
}

export interface EcosystemAudienceSummary {
  totalRawWithEmail: number;
  eligibleCount: number;
  unsubscribedCount: number;
  suppressedCount: number;
  alreadySentCount: number;
  availableTags: Array<{ tag: string; count: number }>;
  contacts: EcosystemAudienceContact[];
}

export function getPublicOrigin(): string {
  const configured = String(
    process.env.NEXT_PUBLIC_SITE_URL ||
      process.env.NEXT_PUBLIC_APP_URL ||
      DEFAULT_PUBLIC_ORIGIN
  )
    .trim()
    .replace(/\/+$/, "");
  if (/^https?:\/\//i.test(configured) && !configured.includes("localhost")) {
    return configured;
  }
  return DEFAULT_PUBLIC_ORIGIN;
}

/** Rileva User-Agent tipici di Apple Mail Privacy Protection / image proxy automatico. */
export function isPrivacyProxyUserAgent(userAgent: string | null | undefined): boolean {
  const ua = String(userAgent || "").trim();
  if (!ua) return false;
  // Apple MPP usa "Mozilla/5.0" nudo senza versioni browser oppure proxy iCloud/AppleMail
  if (ua === "Mozilla/5.0") return true;
  if (/AppleImageProxy|MailPrivacyProtection/i.test(ua)) return true;
  return false;
}

export function computeCampaignMetrics(
  recipients: EmailCampaignRecipientRow[]
): CampaignFunnelMetrics {
  const list = Array.isArray(recipients) ? recipients : [];
  let sent = 0;
  let delivered = 0;
  let uniqueOpened = 0;
  let totalOpens = 0;
  let proxyOnlyOpens = 0;
  let uniqueClicked = 0;
  let uniqueCtaClicked = 0;
  let totalClicks = 0;
  let totalCtaClicks = 0;
  let bounced = 0;
  let complained = 0;
  let failed = 0;
  let unsubscribed = 0;

  for (const r of list) {
    const isFailed = r.status === "failed" || r.status === "rejected" || r.status === "suppressed";
    if (!isFailed && (r.sent_at || r.status !== "queued")) {
      sent += 1;
    }
    if (
      r.delivered_at ||
      r.status === "delivered" ||
      r.status === "opened" ||
      r.status === "clicked"
    ) {
      delivered += 1;
    }
    const opened = Boolean(r.first_opened_at) || (r.open_count || 0) > 0 || r.status === "opened" || r.status === "clicked";
    if (opened) {
      uniqueOpened += 1;
      totalOpens += Math.max(1, Number(r.open_count || 0));
      if (r.proxy_open_only && (r.click_count || 0) === 0) {
        proxyOnlyOpens += 1;
      }
    }
    const clicked = Boolean(r.first_clicked_at) || (r.click_count || 0) > 0 || r.status === "clicked";
    if (clicked) {
      uniqueClicked += 1;
      totalClicks += Math.max(1, Number(r.click_count || 0));
    }
    if ((r.cta_click_count || 0) > 0) {
      uniqueCtaClicked += 1;
      totalCtaClicks += Number(r.cta_click_count || 0);
    }
    if (r.status === "bounced" || r.bounced_at) bounced += 1;
    if (r.status === "complained" || r.complained_at) complained += 1;
    if (isFailed) failed += 1;
    if (r.unsubscribed_at || r.status === "unsubscribed") unsubscribed += 1;
  }

  const pct = (num: number, den: number) =>
    den > 0 ? Math.round((num / den) * 1000) / 10 : 0;

  const baseForEngagement = delivered > 0 ? delivered : sent;

  return {
    totalRecipients: list.length,
    sent,
    delivered,
    deliveryRatePct: pct(delivered, sent),
    uniqueOpened,
    openRatePct: pct(uniqueOpened, baseForEngagement),
    totalOpens,
    proxyOnlyOpens,
    uniqueClicked,
    uniqueCtaClicked,
    ctaClickRatePct: pct(uniqueCtaClicked, baseForEngagement),
    ctaClickToOpenRatePct: pct(uniqueCtaClicked, uniqueOpened),
    totalClicks,
    totalCtaClicks,
    bounced,
    complained,
    failed,
    unsubscribed,
  };
}

/**
 * Estrae tutti i clienti reali con email dall'Ecosistema TDA (stessa fonte di verità di /admin/clienti),
 * deduplicati per email, con controllo automatico su `email_unsubscribes` e `email_suppressions`.
 */
export async function getEcosystemEmailAudience(options?: {
  campaignId?: string;
}): Promise<EcosystemAudienceSummary> {
  await hydrateStoreFromCloud().catch(() => undefined);
  const supabase = getServiceSupabase();

  const [store, supabaseClients, openDayData, gcalClientsData, quotes, suppressions, unsubMap, alreadySentSet] =
    await Promise.all([
      Promise.resolve(getStore()),
      getClientsFast().catch(() => []),
      getOpenDayAdminData().catch(() => ({ openDayClients: [] })),
      getGCalClientsMap().catch(() => ({ clients: [], eventsByClient: new Map() })),
      getQuotesFast().catch(() => []),
      getEmailSuppressionMap().catch(() => ({} as Record<string, any>)),
      fetchAllUnsubscribedEmails(supabase),
      options?.campaignId
        ? fetchAllLiveSentCampaignEmails(supabase, options.campaignId)
        : Promise.resolve(new Set<string>()),
    ]);

  // Solo client_id realmente presenti su public.clients possono essere legati via FK
  const supabaseClientIds = new Set(
    (supabaseClients || []).map((c: any) => String(c?.id || "").trim()).filter(Boolean)
  );

  // Indice tipo evento per client_id (per segmentazione Sposi / Privati)
  const clientEventTags = new Map<string, Set<string>>();
  for (const q of quotes || []) {
    const cid = String(q?.client_id || "").trim();
    if (!cid || isDemoEntity(q)) continue;
    if (!clientEventTags.has(cid)) clientEventTags.set(cid, new Set());
    if (q?.tipo_evento === "wedding") clientEventTags.get(cid)!.add("Matrimoni / Sposi");
    else clientEventTags.get(cid)!.add("Eventi Privati");
  }

  // Mappa unificata per email lowercase
  const byEmail = new Map<string, EcosystemAudienceContact>();

  const registerContact = (raw: {
    email?: string | null;
    clientId?: string | null;
    name?: string | null;
    tags?: string[];
    fallbackSegment?: string;
    rawEntity?: Record<string, any> | null;
  }) => {
    const email = String(raw.email || "").trim().toLowerCase();
    if (!email || !EMAIL_RE.test(email)) return;
    if (isDemoOrSyntheticEmail(email)) return;
    if (raw.rawEntity && isDemoEntity(raw.rawEntity)) return;
    if (raw.clientId && isDemoEntity({ id: raw.clientId, client_id: raw.clientId })) return;
    const safeClientId =
      raw.clientId && supabaseClientIds.has(String(raw.clientId).trim())
        ? String(raw.clientId).trim()
        : null;

    const cleanName = String(raw.name || "")
      .replace(/\s+/g, " ")
      .trim();
    const isUnknownName =
      !cleanName ||
      /^cliente\s+sconosciuto$/i.test(cleanName) ||
      /^senza nome$/i.test(cleanName);

    const incomingTags = Array.isArray(raw.tags)
      ? raw.tags.map((t) => String(t || "").trim()).filter(Boolean)
      : [];
    if (raw.clientId && clientEventTags.has(raw.clientId)) {
      for (const et of clientEventTags.get(raw.clientId)!) incomingTags.push(et);
    }

    const existing = byEmail.get(email);
    const unsubReason = unsubMap.get(email);
    const supRec = suppressions[email];

    if (!existing) {
      const mergedTags = Array.from(new Set(incomingTags));
      const segment = mergedTags.includes("Matrimoni / Sposi") || mergedTags.includes("Sposi")
        ? "Sposi"
        : mergedTags.includes("Open Day")
          ? "Open Day"
          : mergedTags.includes("Amici")
            ? "Amici TDA"
            : mergedTags.includes("VIP Club TDA")
              ? "VIP Club TDA"
              : raw.fallbackSegment || "Clienti Ecosistema";

      byEmail.set(email, {
        email,
        clientId: safeClientId,
        name: isUnknownName ? "" : cleanName,
        tags: mergedTags,
        segment,
        isUnsubscribed: Boolean(unsubReason),
        isSuppressed: Boolean(supRec),
        suppressionReason: unsubReason || supRec?.reason || undefined,
        alreadySentInCampaign: alreadySentSet.has(email),
      });
    } else {
      if (!existing.clientId && safeClientId) existing.clientId = safeClientId;
      if (!existing.name && !isUnknownName) existing.name = cleanName;
      existing.tags = Array.from(new Set([...existing.tags, ...incomingTags]));
    }
  };

  // 1. Clienti Supabase (Source of Truth) + Store locale + GCal
  const allClientObjs = [
    ...(supabaseClients || []),
    ...(store.clients || []),
    ...(gcalClientsData?.clients || []),
  ];
  for (const c of allClientObjs) {
    if (!c || isDemoEntity(c) || isDemoOrSyntheticEmail(c.email)) continue;
    const baseName = [c.nome, c.cognome].filter(Boolean).join(" ").trim();
    const displayName = c.partner ? `${baseName} & ${c.partner}`.trim() : baseName;
    const tags = Array.isArray(c.tags) ? c.tags : [];
    registerContact({
      email: c.email,
      clientId: c.id || null,
      name: displayName,
      tags,
      rawEntity: c,
    });
    if (Array.isArray(c.email_secondarie)) {
      for (const sec of c.email_secondarie) {
        registerContact({
          email: sec,
          clientId: c.id || null,
          name: displayName,
          tags,
          rawEntity: c,
        });
      }
    }
  }

  // 2. Partecipanti Open Day registrati
  for (const od of (openDayData as any)?.openDayClients || []) {
    if (!od || isDemoEntity(od) || isDemoOrSyntheticEmail(od.email)) continue;
    registerContact({
      email: od.email,
      clientId: null,
      name: [od.nome, od.cognome].filter(Boolean).join(" "),
      tags: ["Open Day"],
      fallbackSegment: "Open Day",
      rawEntity: od,
    });
  }

  const contacts = Array.from(byEmail.values()).sort((a, b) =>
    (a.name || a.email).localeCompare(b.name || b.email, "it")
  );

  const tagCounts = new Map<string, { tag: string; count: number }>();
  let eligibleCount = 0;
  let unsubscribedCount = 0;
  let suppressedCount = 0;
  let alreadySentCount = 0;

  for (const c of contacts) {
    if (c.isUnsubscribed) unsubscribedCount += 1;
    else if (c.isSuppressed) suppressedCount += 1;
    else if (c.alreadySentInCampaign) alreadySentCount += 1;
    else eligibleCount += 1;

    const seenInContact = new Set<string>();
    for (const rawT of c.tags) {
      const cleanT = String(rawT || "").trim();
      if (!cleanT) continue;
      const key = cleanT.toLowerCase();
      if (seenInContact.has(key)) continue;
      seenInContact.add(key);
      const prev = tagCounts.get(key);
      if (prev) prev.count += 1;
      else tagCounts.set(key, { tag: cleanT, count: 1 });
    }
  }

  const availableTags = Array.from(tagCounts.values()).sort((a, b) => b.count - a.count);

  return {
    totalRawWithEmail: contacts.length,
    eligibleCount,
    unsubscribedCount,
    suppressedCount,
    alreadySentCount,
    availableTags,
    contacts,
  };
}

/** Garantisce che la campagna ufficiale "Gran Concerto di Fine Anno 2026" sia già pronta nel DB. */
export async function ensureDefaultConcertoCampaign(): Promise<EmailCampaignRow> {
  const supabase = getServiceSupabase();
  const { data: existing } = await supabase
    .from("email_campaigns")
    .select("*")
    .eq("slug", CONCERTO_FINE_ANNO_2026_PRESET.slug!)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (existing) {
    return existing as EmailCampaignRow;
  }

  const cfg = getSesCredentialsConfig();
  const id = `camp-concerto-2026-12-30`;
  const row = {
    id,
    slug: CONCERTO_FINE_ANNO_2026_PRESET.slug!,
    name: CONCERTO_FINE_ANNO_2026_PRESET.name,
    subject: CONCERTO_FINE_ANNO_2026_PRESET.subject,
    preview_text: CONCERTO_FINE_ANNO_2026_PRESET.previewText || "",
    body_text: CONCERTO_FINE_ANNO_2026_PRESET.bodyText,
    hero_image_url: CONCERTO_FINE_ANNO_2026_PRESET.heroImageUrl || null,
    event_date_label: CONCERTO_FINE_ANNO_2026_PRESET.eventDateLabel || null,
    event_location_label: CONCERTO_FINE_ANNO_2026_PRESET.eventLocationLabel || null,
    event_highlight_label: CONCERTO_FINE_ANNO_2026_PRESET.eventHighlightLabel || null,
    cta_label: CONCERTO_FINE_ANNO_2026_PRESET.ctaLabel,
    cta_url: CONCERTO_FINE_ANNO_2026_PRESET.ctaUrl,
    template_style: CONCERTO_FINE_ANNO_2026_PRESET.templateStyle || "gala_dark_gold",
    from_email: cfg.from,
    reply_to: cfg.replyTo,
    audience_filter: { source: "ecosystem_clients" },
    status: "draft",
    total_recipients: 0,
    created_by: "Direzione Admin",
  };

  const { data: inserted, error } = await supabase
    .from("email_campaigns")
    .upsert(row, { onConflict: "id" })
    .select("*")
    .single();

  if (error) {
    throw new Error(`Errore creazione campagna predefinita: ${error.message}`);
  }
  return inserted as EmailCampaignRow;
}

export async function listCampaignsWithStats(): Promise<
  Array<{
    campaign: EmailCampaignRow;
    liveMetrics: CampaignFunnelMetrics;
    testMetrics: CampaignFunnelMetrics;
  }>
> {
  await ensureDefaultConcertoCampaign();
  const supabase = getServiceSupabase();

  const { data: campaigns, error } = await supabase
    .from("email_campaigns")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(50);

  if (error) throw new Error(error.message);

  const ids = (campaigns || []).map((c: any) => c.id);
  let allRecipients: EmailCampaignRecipientRow[] = [];
  if (ids.length > 0) {
    for (let offset = 0; offset < 20000; offset += 1000) {
      const { data: chunk } = await supabase
        .from("email_campaign_recipients")
        .select("*")
        .in("campaign_id", ids)
        .range(offset, offset + 999);
      if (!chunk || chunk.length === 0) break;
      allRecipients.push(...(chunk as EmailCampaignRecipientRow[]));
      if (chunk.length < 1000) break;
    }
  }

  const byCampaign = new Map<string, EmailCampaignRecipientRow[]>();
  for (const r of allRecipients) {
    const arr = byCampaign.get(r.campaign_id) || [];
    arr.push(r);
    byCampaign.set(r.campaign_id, arr);
  }

  return (campaigns || []).map((c: any) => {
    const recs = byCampaign.get(c.id) || [];
    return {
      campaign: c as EmailCampaignRow,
      liveMetrics: computeCampaignMetrics(recs.filter((r) => !r.is_test)),
      testMetrics: computeCampaignMetrics(recs.filter((r) => r.is_test)),
    };
  });
}

export async function getCampaignFullDetail(campaignId: string): Promise<{
  campaign: EmailCampaignRow;
  liveRecipients: EmailCampaignRecipientRow[];
  testRecipients: EmailCampaignRecipientRow[];
  liveMetrics: CampaignFunnelMetrics;
  testMetrics: CampaignFunnelMetrics;
  recentEvents: EmailCampaignEventRow[];
} | null> {
  const supabase = getServiceSupabase();
  const { data: campaign, error } = await supabase
    .from("email_campaigns")
    .select("*")
    .eq("id", campaignId)
    .maybeSingle();

  if (error || !campaign) return null;

  const recipients: EmailCampaignRecipientRow[] = [];
  for (let offset = 0; offset < 20000; offset += 1000) {
    const { data: chunk } = await supabase
      .from("email_campaign_recipients")
      .select("*")
      .eq("campaign_id", campaignId)
      .order("last_event_at", { ascending: false })
      .range(offset, offset + 999);
    if (!chunk || chunk.length === 0) break;
    recipients.push(...(chunk as EmailCampaignRecipientRow[]));
    if (chunk.length < 1000) break;
  }

  const { data: events } = await supabase
    .from("email_campaign_events")
    .select("*")
    .eq("campaign_id", campaignId)
    .order("occurred_at", { ascending: false })
    .limit(120);

  const liveRecipients = recipients.filter((r) => !r.is_test);
  const testRecipients = recipients.filter((r) => r.is_test);

  return {
    campaign: campaign as EmailCampaignRow,
    liveRecipients,
    testRecipients,
    liveMetrics: computeCampaignMetrics(liveRecipients),
    testMetrics: computeCampaignMetrics(testRecipients),
    recentEvents: (events || []) as EmailCampaignEventRow[],
  };
}

export async function createEmailCampaign(input: {
  name: string;
  subject: string;
  previewText?: string;
  bodyText: string;
  heroImageUrl?: string | null;
  eventDateLabel?: string | null;
  eventLocationLabel?: string | null;
  eventHighlightLabel?: string | null;
  ctaLabel: string;
  ctaUrl: string;
  templateStyle?: CampaignTemplateStyle;
  audienceFilter?: Record<string, any>;
  createdBy?: string;
}): Promise<EmailCampaignRow> {
  const supabase = getServiceSupabase();
  const cfg = getSesCredentialsConfig();
  const slug = String(input.name || "campagna")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  const id = `camp-${slug}-${crypto.randomBytes(4).toString("hex")}`;
  const selectedTag = String(input.audienceFilter?.selectedTag || "ALL").trim() || "ALL";

  const { data, error } = await supabase
    .from("email_campaigns")
    .insert({
      id,
      slug,
      name: String(input.name || "").trim(),
      subject: String(input.subject || "").trim(),
      preview_text: String(input.previewText || "").trim(),
      body_text: String(input.bodyText || "").trim(),
      hero_image_url: input.heroImageUrl ? String(input.heroImageUrl).trim() : null,
      event_date_label: input.eventDateLabel ? String(input.eventDateLabel).trim() : null,
      event_location_label: input.eventLocationLabel
        ? String(input.eventLocationLabel).trim()
        : null,
      event_highlight_label: input.eventHighlightLabel
        ? String(input.eventHighlightLabel).trim()
        : null,
      cta_label: String(input.ctaLabel || "Prenota il tuo posto").trim(),
      cta_url: String(input.ctaUrl || "").trim(),
      template_style:
        input.templateStyle === "gala_dark_gold" ? "gala_dark_gold" : "editorial_light",
      audience_filter: { selectedTag },
      from_email: cfg.from,
      reply_to: cfg.replyTo,
      status: "draft",
      created_by: input.createdBy || "Direzione Admin",
    })
    .select("*")
    .single();

  if (error) throw new Error(error.message);
  return data as EmailCampaignRow;
}

export async function updateEmailCampaign(
  campaignId: string,
  patch: Partial<{
    name: string;
    subject: string;
    preview_text: string;
    body_text: string;
    hero_image_url: string | null;
    event_date_label: string | null;
    event_location_label: string | null;
    event_highlight_label: string | null;
    cta_label: string;
    cta_url: string;
    template_style: CampaignTemplateStyle;
    audience_filter: Record<string, any>;
  }>
): Promise<EmailCampaignRow> {
  const supabase = getServiceSupabase();
  const cleanPatch: Record<string, any> = {};
  if (patch.name !== undefined) cleanPatch.name = String(patch.name).trim();
  if (patch.subject !== undefined) cleanPatch.subject = String(patch.subject).trim();
  if (patch.preview_text !== undefined) cleanPatch.preview_text = String(patch.preview_text).trim();
  if (patch.body_text !== undefined) cleanPatch.body_text = String(patch.body_text).trim();
  if (patch.hero_image_url !== undefined)
    cleanPatch.hero_image_url = patch.hero_image_url ? String(patch.hero_image_url).trim() : null;
  if (patch.event_date_label !== undefined)
    cleanPatch.event_date_label = patch.event_date_label
      ? String(patch.event_date_label).trim()
      : null;
  if (patch.event_location_label !== undefined)
    cleanPatch.event_location_label = patch.event_location_label
      ? String(patch.event_location_label).trim()
      : null;
  if (patch.event_highlight_label !== undefined)
    cleanPatch.event_highlight_label = patch.event_highlight_label
      ? String(patch.event_highlight_label).trim()
      : null;
  if (patch.cta_label !== undefined) cleanPatch.cta_label = String(patch.cta_label).trim();
  if (patch.cta_url !== undefined) cleanPatch.cta_url = String(patch.cta_url).trim();
  if (patch.template_style !== undefined) {
    if (patch.template_style !== "editorial_light" && patch.template_style !== "gala_dark_gold") {
      throw new Error("Stile template non valido: usa 'editorial_light' o 'gala_dark_gold'.");
    }
    cleanPatch.template_style = patch.template_style;
  }
  if (patch.audience_filter !== undefined) {
    if (
      patch.audience_filter === null ||
      typeof patch.audience_filter !== "object" ||
      Array.isArray(patch.audience_filter)
    ) {
      throw new Error("Filtro pubblico non valido.");
    }
    const { data: currCamp } = await supabase
      .from("email_campaigns")
      .select("audience_filter")
      .eq("id", campaignId)
      .maybeSingle();
    const prevFilter =
      currCamp?.audience_filter &&
      typeof currCamp.audience_filter === "object" &&
      !Array.isArray(currCamp.audience_filter)
        ? currCamp.audience_filter
        : {};
    const selectedTag = String(patch.audience_filter.selectedTag || "ALL").trim() || "ALL";
    cleanPatch.audience_filter = { ...prevFilter, selectedTag };
  }

  const { data, error } = await supabase
    .from("email_campaigns")
    .update(cleanPatch)
    .eq("id", campaignId)
    .select("*")
    .single();

  if (error) throw new Error(error.message);
  return data as EmailCampaignRow;
}

export async function deleteDraftEmailCampaign(campaignId: string): Promise<void> {
  const supabase = getServiceSupabase();
  const { data: camp, error: campErr } = await supabase
    .from("email_campaigns")
    .select("id,status")
    .eq("id", campaignId)
    .maybeSingle();

  if (campErr) throw new Error(campErr.message);
  if (!camp) throw new Error("Campagna non trovata.");
  if (camp.status !== "draft") {
    throw new Error("Solo le campagne in bozza possono essere eliminate.");
  }

  const { count, error: countErr } = await supabase
    .from("email_campaign_recipients")
    .select("id", { count: "exact", head: true })
    .eq("campaign_id", campaignId)
    .eq("is_test", false);

  if (countErr) throw new Error(countErr.message);
  if ((count || 0) > 0) {
    throw new Error("Impossibile eliminare: esistono già invii reali registrati per questa campagna.");
  }

  // Guardia atomica: elimina solo se è ancora in stato 'draft' al momento della DELETE
  const { data: deletedRow, error: delErr } = await supabase
    .from("email_campaigns")
    .delete()
    .eq("id", campaignId)
    .eq("status", "draft")
    .select("id")
    .maybeSingle();

  if (delErr) throw new Error(delErr.message);
  if (!deletedRow) {
    throw new Error("Impossibile eliminare: lo stato della campagna è cambiato durante l'operazione.");
  }
}

function sanitizeSesTagVal(val: string, fallback = "tda"): string {
  const clean = String(val || "")
    .replace(/[^A-Za-z0-9_-]/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 250);
  return clean || fallback;
}

async function sendSingleCampaignRecipientViaSes(params: {
  campaign: EmailCampaignRow;
  recipient: {
    id: string;
    email: string;
    name: string;
    unsubscribeToken: string;
    isTest: boolean;
  };
  origin: string;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: boolean; messageId?: string; error?: string }> {
  const cfg = getSesCredentialsConfig();
  if (!cfg.configured) {
    return { ok: false, error: "Credenziali AWS SES non configurate." };
  }

  const trackedCtaUrl = `${params.origin}/api/email/c/${encodeURIComponent(params.recipient.id)}`;
  const openPixelUrl = `${params.origin}/api/email/o/${encodeURIComponent(params.recipient.id)}.gif`;
  const unsubscribeUrl = `${params.origin}/api/email/unsubscribe/${encodeURIComponent(
    params.recipient.unsubscribeToken
  )}`;

  const subjectFinal = params.recipient.isTest
    ? `[TEST] ${params.campaign.subject}`
    : params.campaign.subject;

  const html = renderEventCampaignEmailHtml({
    name: params.campaign.name,
    slug: params.campaign.slug || params.campaign.id,
    subject: subjectFinal,
    previewText: params.campaign.preview_text,
    bodyText: params.campaign.body_text,
    heroImageUrl: params.campaign.hero_image_url || undefined,
    eventDateLabel: params.campaign.event_date_label || undefined,
    eventLocationLabel: params.campaign.event_location_label || undefined,
    eventHighlightLabel: params.campaign.event_highlight_label || undefined,
    ctaLabel: params.campaign.cta_label,
    ctaUrl: params.campaign.cta_url,
    templateStyle: params.campaign.template_style,
    recipientName: params.recipient.name,
    trackedCtaUrl,
    openPixelUrl,
    unsubscribeUrl,
    isPreview: false,
  });

  const text = renderEventCampaignPlainText({
    name: params.campaign.name,
    slug: params.campaign.slug || params.campaign.id,
    subject: subjectFinal,
    bodyText: params.campaign.body_text,
    eventDateLabel: params.campaign.event_date_label || undefined,
    eventLocationLabel: params.campaign.event_location_label || undefined,
    eventHighlightLabel: params.campaign.event_highlight_label || undefined,
    ctaLabel: params.campaign.cta_label,
    ctaUrl: params.campaign.cta_url,
    recipientName: params.recipient.name,
    trackedCtaUrl,
    unsubscribeUrl,
  });

  const payloadObj: Record<string, any> = {
    FromEmailAddress: params.campaign.from_email || cfg.from,
    Destination: {
      ToAddresses: [params.recipient.email],
    },
    ReplyToAddresses: [params.campaign.reply_to || cfg.replyTo],
    Content: {
      Simple: {
        Subject: { Data: subjectFinal, Charset: "UTF-8" },
        Body: {
          Text: { Data: text, Charset: "UTF-8" },
          Html: { Data: html, Charset: "UTF-8" },
        },
        Headers: [
          { Name: "List-Unsubscribe", Value: `<${unsubscribeUrl}>` },
          { Name: "List-Unsubscribe-Post", Value: "List-Unsubscribe=One-Click" },
          { Name: "X-TDA-Campaign-Id", Value: params.campaign.id },
          { Name: "X-TDA-Recipient-Id", Value: params.recipient.id },
        ],
      },
    },
    ConfigurationSetName: cfg.configurationSet,
    EmailTags: [
      { Name: "tenant", Value: "la_terra_degli_aranci" },
      { Name: "campaign_id", Value: sanitizeSesTagVal(params.campaign.id, "campagna") },
      { Name: "recipient_id", Value: sanitizeSesTagVal(params.recipient.id, "rcpt") },
      { Name: "mode", Value: params.recipient.isTest ? "test" : "live" },
    ],
  };

  const bodyStr = JSON.stringify(payloadObj);
  const signed = signAwsSesRequest({
    accessKeyId: cfg.accessKeyId,
    secretAccessKey: cfg.secretAccessKey,
    region: cfg.region,
    service: "ses",
    method: "POST",
    path: "/v2/email/outbound-emails",
    contentType: "application/json",
    body: bodyStr,
  });

  const fetchFn = params.fetchImpl || fetch;
  try {
    const res = await fetchFn(signed.url, {
      method: "POST",
      headers: signed.headers,
      body: bodyStr,
    });
    const rawResp = await res.text();
    let parsed: any = {};
    try {
      parsed = rawResp ? JSON.parse(rawResp) : {};
    } catch {
      parsed = {};
    }
    if (!res.ok) {
      return {
        ok: false,
        error: parsed?.message || parsed?.Message || `AWS SES HTTP ${res.status}`,
      };
    }
    return {
      ok: true,
      messageId: String(parsed?.MessageId || `ses-${Date.now()}`),
    };
  } catch (err: any) {
    return { ok: false, error: err?.message || "Errore rete AWS SES" };
  }
}

export interface DispatchCampaignResult {
  success: boolean;
  isTest: boolean;
  sentCount: number;
  failedCount: number;
  skippedCount: number;
  recipients: Array<{
    id: string;
    email: string;
    status: string;
    messageId?: string;
    error?: string;
  }>;
  error?: string;
}

/**
 * Esegue l'invio controllato di una campagna (modalità TEST o LIVE sui clienti dell'ecosistema)
 * con persistenza preventiva dei record destinatari (per il tracking click/open immediato)
 * e batch throttling AWS SES.
 */
export async function dispatchCampaignEmails(input: {
  campaignId: string;
  isTest: boolean;
  recipients: Array<{
    email: string;
    name?: string;
    clientId?: string | null;
  }>;
  actor?: string;
  originOverride?: string;
}): Promise<DispatchCampaignResult> {
  const supabase = getServiceSupabase();
  const { data: campaignData, error: cErr } = await supabase
    .from("email_campaigns")
    .select("*")
    .eq("id", input.campaignId)
    .maybeSingle();

  if (cErr || !campaignData) {
    return {
      success: false,
      isTest: input.isTest,
      sentCount: 0,
      failedCount: 0,
      skippedCount: 0,
      recipients: [],
      error: "Campagna non trovata.",
    };
  }
  const campaign = campaignData as EmailCampaignRow;
  const origin = input.originOverride || getPublicOrigin();

  // Deduplica input + filtro email valide + esclusione demo/sintetiche su LIVE
  const deduped = new Map<string, { email: string; name: string; clientId: string | null }>();
  for (const r of input.recipients || []) {
    const email = String(r?.email || "").trim().toLowerCase();
    if (!EMAIL_RE.test(email)) continue;
    if (
      !input.isTest &&
      (isDemoOrSyntheticEmail(email) ||
        isDemoEntity({ id: r?.clientId || undefined, client_id: r?.clientId || undefined }))
    ) {
      continue;
    }
    if (!deduped.has(email)) {
      deduped.set(email, {
        email,
        name: String(r?.name || "").trim(),
        clientId: r?.clientId || null,
      });
    }
  }

  let targets = Array.from(deduped.values());
  let skippedCount = 0;

  // Per invii LIVE: escludi sempre disiscritti, suppression list e chi ha già ricevuto questa campagna (paginato >1000)
  if (!input.isTest) {
    const [unsubMap, suppressions, alreadySentSet] = await Promise.all([
      fetchAllUnsubscribedEmails(supabase),
      getEmailSuppressionMap().catch(() => ({} as Record<string, any>)),
      fetchAllLiveSentCampaignEmails(supabase, campaign.id),
    ]);

    const blocked = new Set<string>();
    for (const email of unsubMap.keys()) blocked.add(email);
    for (const k of Object.keys(suppressions || {})) blocked.add(k.trim().toLowerCase());
    for (const email of alreadySentSet.values()) blocked.add(email);

    const filtered: typeof targets = [];
    for (const t of targets) {
      if (blocked.has(t.email)) {
        skippedCount += 1;
      } else {
        filtered.push(t);
      }
    }
    targets = filtered;
  }

  if (targets.length === 0) {
    return {
      success: false,
      isTest: input.isTest,
      sentCount: 0,
      failedCount: 0,
      skippedCount,
      recipients: [],
      error:
        skippedCount > 0
          ? "Tutti i destinatari selezionati risultano già inviati, disiscritti o in suppression list."
          : "Nessun indirizzo email valido selezionato.",
    };
  }

  if (!input.isTest) {
    await supabase
      .from("email_campaigns")
      .update({ status: "sending" })
      .eq("id", campaign.id);
  }

  const results: DispatchCampaignResult["recipients"] = [];
  let sentCount = 0;
  let failedCount = 0;

  for (let i = 0; i < targets.length; i += BATCH_CONCURRENCY) {
    const chunk = targets.slice(i, i + BATCH_CONCURRENCY);

    const chunkResults = await Promise.all(
      chunk.map(async (target) => {
        const rid = `rcpt_${crypto.randomBytes(10).toString("hex")}`;
        const unsubToken = crypto.randomBytes(18).toString("hex");
        const nowIso = new Date().toISOString();

        // 1. Inserisci preventivamente la riga recipient così eventuale click/open istantaneo trova già il record
        const { error: insErr } = await supabase.from("email_campaign_recipients").insert({
          id: rid,
          campaign_id: campaign.id,
          client_id: target.clientId,
          recipient_name: target.name,
          email: target.email,
          is_test: input.isTest,
          unsubscribe_token: unsubToken,
          status: "queued",
          last_event_at: nowIso,
        });

        if (insErr) {
          failedCount += 1;
          return {
            id: rid,
            email: target.email,
            status: "failed",
            error: insErr.message,
          };
        }

        // 2. Invio reale via AWS SES v2
        const sendRes = await sendSingleCampaignRecipientViaSes({
          campaign,
          recipient: {
            id: rid,
            email: target.email,
            name: target.name,
            unsubscribeToken: unsubToken,
            isTest: input.isTest,
          },
          origin,
        });

        const doneIso = new Date().toISOString();
        if (sendRes.ok && sendRes.messageId) {
          sentCount += 1;
          // Aggiornamento atomico via RPC sotto FOR UPDATE: mai sovrascrivere un Delivery/Bounce/Open arrivato prima
          await recordCampaignTrackingEvent({
            recipientId: rid,
            sesMessageId: sendRes.messageId,
            eventType: "send",
            source: "ses_sns",
            occurredAt: doneIso,
            metadata: { mode: input.isTest ? "test" : "live" },
          });

          return {
            id: rid,
            email: target.email,
            status: "sent",
            messageId: sendRes.messageId,
          };
        }

        failedCount += 1;
        await supabase
          .from("email_campaign_recipients")
          .update({
            status: "failed",
            error_message: sendRes.error || "Errore invio AWS SES",
            last_event_at: doneIso,
          })
          .eq("id", rid)
          .eq("status", "queued");

        return {
          id: rid,
          email: target.email,
          status: "failed",
          error: sendRes.error,
        };
      })
    );

    results.push(...chunkResults);

    if (i + BATCH_CONCURRENCY < targets.length) {
      await new Promise((resolve) => setTimeout(resolve, BATCH_PAUSE_MS));
    }
  }

  if (!input.isTest) {
    const [{ count: liveSentTotal }, { count: liveFailedTotal }] = await Promise.all([
      supabase
        .from("email_campaign_recipients")
        .select("id", { head: true, count: "exact" })
        .eq("campaign_id", campaign.id)
        .eq("is_test", false)
        .neq("status", "failed"),
      supabase
        .from("email_campaign_recipients")
        .select("id", { head: true, count: "exact" })
        .eq("campaign_id", campaign.id)
        .eq("is_test", false)
        .eq("status", "failed"),
    ]);

    const totalLiveSent = Number(liveSentTotal || 0);
    const totalLiveFailed = Number(liveFailedTotal || 0);
    const finalStatus =
      totalLiveSent > 0 && totalLiveFailed === 0
        ? "sent"
        : totalLiveSent > 0 && totalLiveFailed > 0
          ? "partial"
          : "failed";

    await supabase
      .from("email_campaigns")
      .update({
        status: finalStatus,
        total_recipients: totalLiveSent,
        sent_at: totalLiveSent > 0 ? campaign.sent_at || new Date().toISOString() : campaign.sent_at,
      })
      .eq("id", campaign.id);
  }

  logActivity({
    category: "EVENTI",
    actor: input.actor || "Direzione Admin",
    action: input.isTest ? "CAMPAGNA_SES_TEST_INVIATO" : "CAMPAGNA_SES_LIVE_INVIATA",
    message: `Campagna "${campaign.name}" (${input.isTest ? "TEST" : "LIVE"}): ${sentCount} inviate, ${failedCount} errori, ${skippedCount} saltate`,
    metadata: { campaignId: campaign.id, isTest: input.isTest, sentCount, failedCount, skippedCount },
  });

  return {
    success: sentCount > 0,
    isTest: input.isTest,
    sentCount,
    failedCount,
    skippedCount,
    recipients: results,
    error: sentCount === 0 ? results[0]?.error || "Nessuna email inviata." : undefined,
  };
}

/**
 * Registra atomicamente un evento di tracciamento su Supabase (RPC `record_email_tracking_event`).
 */
export async function recordCampaignTrackingEvent(params: {
  recipientId?: string | null;
  sesMessageId?: string | null;
  eventType:
    | "send"
    | "delivery"
    | "open"
    | "click"
    | "bounce"
    | "complaint"
    | "reject"
    | "unsubscribe";
  source:
    | "ses_sns"
    | "first_party_pixel"
    | "first_party_redirect"
    | "unsubscribe_link"
    | "unsubscribe_one_click";
  isCta?: boolean;
  isProxyPrefetch?: boolean;
  targetUrl?: string | null;
  userAgent?: string | null;
  bounceType?: string | null;
  bounceReason?: string | null;
  occurredAt?: string | null;
  metadata?: Record<string, any>;
}): Promise<{ matched: boolean; recipientId?: string; campaignId?: string }> {
  try {
    const supabase = getServiceSupabase();
    const { data, error } = await supabase.rpc("record_email_tracking_event", {
      p_recipient_id: params.recipientId || null,
      p_ses_message_id: params.sesMessageId || null,
      p_event_type: params.eventType,
      p_source: params.source,
      p_is_cta: Boolean(params.isCta),
      p_is_proxy_prefetch: Boolean(params.isProxyPrefetch),
      p_target_url: params.targetUrl || null,
      p_user_agent: params.userAgent || null,
      p_bounce_type: params.bounceType || null,
      p_bounce_reason: params.bounceReason || null,
      p_occurred_at: params.occurredAt || new Date().toISOString(),
      p_metadata: params.metadata || {},
    });

    if (error) {
      logError("SISTEMA", "Email Tracking RPC", "EMAIL_TRACK_RPC_ERR", error, {
        eventType: params.eventType,
        recipientId: params.recipientId,
        sesMessageId: params.sesMessageId,
      });
      return { matched: false };
    }
    return {
      matched: Boolean(data?.matched),
      recipientId: data?.recipient_id || undefined,
      campaignId: data?.campaign_id || undefined,
    };
  } catch (err) {
    logError("SISTEMA", "Email Tracking RPC", "EMAIL_TRACK_RPC_EXC", err, {
      eventType: params.eventType,
    });
    return { matched: false };
  }
}

/**
 * Instrada un evento SNS di Amazon SES verso le tabelle campagna relazionali (zero race condition).
 */
export async function applyCampaignSesWebhookEvent(
  sesEvent: Record<string, any>
): Promise<{ matched: boolean; eventType: string }> {
  const rawType = String(sesEvent?.eventType || sesEvent?.notificationType || "").trim();
  const typeMap: Record<
    string,
    "send" | "delivery" | "open" | "click" | "bounce" | "complaint" | "reject"
  > = {
    Send: "send",
    Delivery: "delivery",
    Open: "open",
    Click: "click",
    Bounce: "bounce",
    Complaint: "complaint",
    Reject: "reject",
  };
  const mappedType = typeMap[rawType];
  const messageId = String(sesEvent?.mail?.messageId || "").trim();
  const tagRecipientId = Array.isArray(sesEvent?.mail?.tags?.recipient_id)
    ? String(sesEvent.mail.tags.recipient_id[0] || "").trim()
    : "";

  if (!mappedType || (!messageId && !tagRecipientId)) {
    return { matched: false, eventType: rawType };
  }

  const eventTs = String(
    sesEvent?.delivery?.timestamp ||
      sesEvent?.open?.timestamp ||
      sesEvent?.click?.timestamp ||
      sesEvent?.bounce?.timestamp ||
      sesEvent?.complaint?.timestamp ||
      sesEvent?.mail?.timestamp ||
      new Date().toISOString()
  );

  const ua = String(sesEvent?.open?.userAgent || sesEvent?.click?.userAgent || "").trim();
  const clickedLink = String(sesEvent?.click?.link || "").trim();
  const isCta =
    mappedType === "click" &&
    (/eventbrite\./i.test(clickedLink) || /\/api\/email\/c\//i.test(clickedLink));

  const res = await recordCampaignTrackingEvent({
    recipientId: tagRecipientId || null,
    sesMessageId: messageId || null,
    eventType: mappedType,
    source: "ses_sns",
    isCta,
    isProxyPrefetch: mappedType === "open" ? isPrivacyProxyUserAgent(ua) : false,
    targetUrl: clickedLink || null,
    userAgent: ua || null,
    bounceType: sesEvent?.bounce?.bounceType ? String(sesEvent.bounce.bounceType) : null,
    bounceReason:
      sesEvent?.bounce?.bounceSubType ||
      sesEvent?.bounce?.bounceType ||
      sesEvent?.complaint?.complaintFeedbackType ||
      sesEvent?.reject?.reason ||
      null,
    occurredAt: eventTs,
    metadata: {
      sesEventType: rawType,
      ipAddress: sesEvent?.open?.ipAddress || sesEvent?.click?.ipAddress || undefined,
    },
  });

  return { matched: res.matched, eventType: rawType };
}

/**
 * Risolve il redirect CTA `/api/email/c/[rid]` verso l'URL Eventbrite salvato nella campagna
 * (mai open redirect!) e registra atomicamente il click sulla CTA.
 */
export async function resolveAndTrackCtaClick(params: {
  recipientId: string;
  userAgent?: string | null;
}): Promise<{ redirectUrl: string; tracked: boolean }> {
  const cleanRid = String(params.recipientId || "").trim();
  const fallbackUrl = buildTrackedDestinationUrl(
    CONCERTO_FINE_ANNO_2026_PRESET.ctaUrl,
    CONCERTO_FINE_ANNO_2026_PRESET.slug
  );
  if (!/^rcpt_[a-f0-9]{12,40}$/i.test(cleanRid)) {
    return { redirectUrl: fallbackUrl, tracked: false };
  }

  try {
    const supabase = getServiceSupabase();
    const { data: rec } = await supabase
      .from("email_campaign_recipients")
      .select("id,campaign_id,email")
      .eq("id", cleanRid)
      .maybeSingle();

    if (!rec) {
      return { redirectUrl: fallbackUrl, tracked: false };
    }

    const { data: camp } = await supabase
      .from("email_campaigns")
      .select("slug,cta_url")
      .eq("id", rec.campaign_id)
      .maybeSingle();

    const destination = buildTrackedDestinationUrl(
      camp?.cta_url || CONCERTO_FINE_ANNO_2026_PRESET.ctaUrl,
      camp?.slug || rec.campaign_id
    );

    await recordCampaignTrackingEvent({
      recipientId: rec.id,
      eventType: "click",
      source: "first_party_redirect",
      isCta: true,
      targetUrl: destination,
      userAgent: params.userAgent || null,
      occurredAt: new Date().toISOString(),
    });

    return { redirectUrl: destination, tracked: true };
  } catch {
    return { redirectUrl: fallbackUrl, tracked: false };
  }
}

/**
 * Processa la disiscrizione GDPR tramite token univoco del destinatario.
 */
export async function processUnsubscribeToken(params: {
  token: string;
  oneClickHeader?: boolean;
  userAgent?: string | null;
}): Promise<{ ok: boolean; dbError?: boolean; emailMasked?: string; isTest?: boolean; already?: boolean }> {
  const cleanTok = String(params.token || "").trim();
  if (!/^[a-f0-9]{20,80}$/i.test(cleanTok)) {
    return { ok: false };
  }

  const supabase = getServiceSupabase();
  const { data: rec, error: lookupErr } = await supabase
    .from("email_campaign_recipients")
    .select("id,email,is_test,unsubscribed_at")
    .eq("unsubscribe_token", cleanTok)
    .maybeSingle();

  if (lookupErr) {
    return { ok: false, dbError: true };
  }
  if (!rec) {
    return { ok: false };
  }

  const tracked = await recordCampaignTrackingEvent({
    recipientId: rec.id,
    eventType: "unsubscribe",
    source: params.oneClickHeader ? "unsubscribe_one_click" : "unsubscribe_link",
    userAgent: params.userAgent || null,
    occurredAt: new Date().toISOString(),
  });

  if (!tracked.matched) {
    return { ok: false, dbError: true };
  }

  const [localPart, domain] = String(rec.email || "").split("@");
  const masked =
    localPart && domain
      ? `${localPart.slice(0, 2)}***@${domain}`
      : "***";

  return {
    ok: true,
    emailMasked: masked,
    isTest: Boolean(rec.is_test),
    already: Boolean(rec.unsubscribed_at),
  };
}
