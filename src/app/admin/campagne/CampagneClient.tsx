"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import type {
  CampaignFunnelMetrics,
  EcosystemAudienceSummary,
  EmailCampaignEventRow,
  EmailCampaignRecipientRow,
  EmailCampaignRow,
} from "@/lib/emailCampaigns";
import type { SesConfigSummary, SesHealthResult } from "@/lib/emailSes";
import {
  renderEventCampaignEmailHtml,
  type CampaignTemplateStyle,
} from "@/lib/emailCampaignTemplate";

interface CampaignFullDetailData {
  campaign: EmailCampaignRow;
  liveRecipients: EmailCampaignRecipientRow[];
  testRecipients: EmailCampaignRecipientRow[];
  liveMetrics: CampaignFunnelMetrics;
  testMetrics: CampaignFunnelMetrics;
  recentEvents: EmailCampaignEventRow[];
}

interface CampagneClientProps {
  sesConfig: SesConfigSummary;
  sesHealth: SesHealthResult;
  initialDetail: CampaignFullDetailData;
  initialAudience: EcosystemAudienceSummary;
}

type CampaignTabKey = "compose" | "audience" | "dispatch" | "tracking";

function formatDateTimeIt(iso?: string | null): string {
  if (!iso) return "—";
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return String(iso).slice(0, 16);
  try {
    return new Intl.DateTimeFormat("it-IT", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      timeZone: "Europe/Rome",
    }).format(dt);
  } catch {
    return dt.toISOString().slice(0, 19).replace("T", " ");
  }
}

function getRecipientBadge(rec: EmailCampaignRecipientRow): {
  label: string;
  bg: string;
  color: string;
  border: string;
} {
  if (rec.unsubscribed_at || rec.status === "unsubscribed") {
    return { label: "🔕 Disiscritto", bg: "#f5f5f4", color: "#57534e", border: "#d6d3d1" };
  }
  if (rec.status === "complained" || rec.complained_at) {
    return { label: "🚫 Reclamo Spam", bg: "#fee2e2", color: "#991b1b", border: "#fca5a5" };
  }
  if (rec.status === "bounced" || rec.bounced_at) {
    return { label: "⚠️ Rimbalzata", bg: "#fee2e2", color: "#991b1b", border: "#fca5a5" };
  }
  if ((rec.cta_click_count || 0) > 0) {
    return {
      label: `🎯 Click biglietto (${rec.cta_click_count}×)`,
      bg: "#f3e8ff",
      color: "#6b21a8",
      border: "#d8b4fe",
    };
  }
  if (rec.status === "clicked" || (rec.click_count || 0) > 0) {
    return {
      label: `🔗 Click link (${rec.click_count || 1}×)`,
      bg: "#f3e8ff",
      color: "#6b21a8",
      border: "#d8b4fe",
    };
  }
  if (rec.first_opened_at || (rec.open_count || 0) > 0 || rec.status === "opened") {
    return {
      label: `👁️ Aperta (${rec.open_count || 1}×)`,
      bg: "#dbeafe",
      color: "#1e40af",
      border: "#93c5fd",
    };
  }
  if (rec.delivered_at || rec.status === "delivered") {
    return { label: "✅ Consegnata", bg: "#dcfce7", color: "#166534", border: "#86efac" };
  }
  if (rec.status === "sent") {
    return { label: "📤 Inviata", bg: "#fef9c3", color: "#854d0e", border: "#fde047" };
  }
  return { label: "❌ Errore invio", bg: "#fee2e2", color: "#991b1b", border: "#fca5a5" };
}

function isRecipientIssue(r: EmailCampaignRecipientRow): boolean {
  return (
    r.status === "bounced" ||
    r.status === "complained" ||
    r.status === "failed" ||
    r.status === "rejected" ||
    r.status === "suppressed" ||
    Boolean(r.bounced_at) ||
    Boolean(r.complained_at)
  );
}

function isRecipientFailedSend(r: EmailCampaignRecipientRow): boolean {
  return r.status === "failed" || r.status === "rejected" || r.status === "suppressed";
}

function isRecipientCtaClicked(r: EmailCampaignRecipientRow): boolean {
  return Number(r.cta_click_count || 0) > 0;
}

function isRecipientOpened(r: EmailCampaignRecipientRow): boolean {
  return (
    Boolean(r.first_opened_at) ||
    Number(r.open_count || 0) > 0 ||
    r.status === "opened" ||
    r.status === "clicked"
  );
}

function isRecipientDelivered(r: EmailCampaignRecipientRow): boolean {
  return (
    Boolean(r.delivered_at) ||
    r.status === "delivered" ||
    r.status === "opened" ||
    r.status === "clicked"
  );
}

function isRecipientUnsubscribed(r: EmailCampaignRecipientRow): boolean {
  return Boolean(r.unsubscribed_at) || r.status === "unsubscribed";
}

function formatTimeShortIt(iso?: string | null): string {
  if (!iso) return "—";
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return String(iso).slice(11, 16);
  try {
    return new Intl.DateTimeFormat("it-IT", {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "Europe/Rome",
    }).format(dt);
  } catch {
    return dt.toISOString().slice(11, 16);
  }
}

function formatRelativeIt(iso?: string | null, nowMs?: number | null): string {
  if (!iso || !nowMs) return "";
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return "";
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 45) return "adesso";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} min fa`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours} h fa`;
  const diffDays = Math.floor(diffHours / 24);
  return `${diffDays} g fa`;
}

function getHumanEventSentence(
  ev: EmailCampaignEventRow,
  ctaLabel?: string
): { icon: string; actionText: string; color: string; bg: string; border: string } {
  switch (ev.event_type) {
    case "click":
      return {
        icon: "🎯",
        actionText: ev.is_cta
          ? `ha cliccato "${ctaLabel || "la call to action"}"`
          : "ha cliccato un link nell'email",
        color: "#6b21a8",
        bg: "#f5f3ff",
        border: "#d8b4fe",
      };
    case "open":
      return {
        icon: "👁️",
        actionText: ev.is_proxy_prefetch
          ? "ha aperto l'email (via Apple Mail Privacy)"
          : "ha aperto e letto l'email",
        color: "#1e40af",
        bg: "#eff6ff",
        border: "#93c5fd",
      };
    case "delivery":
      return {
        icon: "✅",
        actionText: "ha ricevuto l'email in casella",
        color: "#166534",
        bg: "#f0fdf4",
        border: "#86efac",
      };
    case "send":
      return {
        icon: "📤",
        actionText: "email spedita dai server Amazon SES",
        color: "#854d0e",
        bg: "#fefce8",
        border: "#fde047",
      };
    case "unsubscribe":
      return {
        icon: "🔕",
        actionText: "ha richiesto la disiscrizione 1-click",
        color: "#57534e",
        bg: "#f5f5f4",
        border: "#d6d3d1",
      };
    case "bounce":
      return {
        icon: "⚠️",
        actionText: "email non consegnata (indirizzo inesistente o casella piena)",
        color: "#991b1b",
        bg: "#fef2f2",
        border: "#fca5a5",
      };
    case "complaint":
      return {
        icon: "🚫",
        actionText: "ha segnalato l'email come spam",
        color: "#991b1b",
        bg: "#fef2f2",
        border: "#fca5a5",
      };
    default:
      return {
        icon: "•",
        actionText: ev.event_type,
        color: "#57534e",
        bg: "#f5f5f4",
        border: "#d6d3d1",
      };
  }
}

function getCampaignStatusBadge(campaign: EmailCampaignRow, liveSent: number): {
  label: string;
  bg: string;
  color: string;
  border: string;
} {
  if (campaign.status === "sending") {
    return { label: "⏳ Invio in corso", bg: "#eff6ff", color: "#1e40af", border: "#93c5fd" };
  }
  if (campaign.status === "partial") {
    return { label: "⚠️ Invio parziale", bg: "#fff7ed", color: "#9a3412", border: "#fdba74" };
  }
  if (campaign.status === "failed") {
    return { label: "❌ Errore invio", bg: "#fef2f2", color: "#991b1b", border: "#fca5a5" };
  }
  if (campaign.status === "sent" || liveSent > 0) {
    return { label: "✅ Inviata", bg: "#f0fdf4", color: "#166534", border: "#86efac" };
  }
  return { label: "📝 Bozza", bg: "#fefce8", color: "#854d0e", border: "#fde047" };
}

export default function CampagneClient({
  sesConfig,
  sesHealth,
  initialDetail,
  initialAudience,
}: CampagneClientProps) {
  const [detail, setDetail] = useState<CampaignFullDetailData>(initialDetail);
  const [audience, setAudience] = useState<EcosystemAudienceSummary>(initialAudience);

  const hasAnySent =
    (initialDetail.liveMetrics.totalRecipients || 0) > 0 ||
    (initialDetail.testMetrics.totalRecipients || 0) > 0;

  const [activeTab, setActiveTab] = useState<CampaignTabKey>(() =>
    hasAnySent ? "tracking" : "compose"
  );
  const [metricsScope, setMetricsScope] = useState<"live" | "test">(() =>
    (initialDetail.liveMetrics.totalRecipients || 0) > 0 ? "live" : "test"
  );
  const [viewport, setViewport] = useState<"desktop" | "mobile">("desktop");
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [lastRefreshedAt, setLastRefreshedAt] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number | null>(null);
  const [showLegend, setShowLegend] = useState(false);
  const [latestOnlyPerEmail, setLatestOnlyPerEmail] = useState(true);
  const requestSeqRef = useRef(0);

  const activeCampaign = detail.campaign;
  const [name, setName] = useState(activeCampaign.name || "");
  const [subject, setSubject] = useState(activeCampaign.subject || "");
  const [previewText, setPreviewText] = useState(activeCampaign.preview_text || "");
  const [heroImageUrl, setHeroImageUrl] = useState(activeCampaign.hero_image_url || "");
  const [eventDateLabel, setEventDateLabel] = useState(activeCampaign.event_date_label || "");
  const [eventLocationLabel, setEventLocationLabel] = useState(
    activeCampaign.event_location_label || ""
  );
  const [eventHighlightLabel, setEventHighlightLabel] = useState(
    activeCampaign.event_highlight_label || ""
  );
  const [bodyText, setBodyText] = useState(activeCampaign.body_text || "");
  const [ctaLabel, setCtaLabel] = useState(activeCampaign.cta_label || "Prenota il tuo posto");
  const [ctaUrl, setCtaUrl] = useState(activeCampaign.cta_url || "");
  const [templateStyle, setTemplateStyle] = useState<CampaignTemplateStyle>(
    activeCampaign.template_style === "gala_dark_gold" ? "gala_dark_gold" : "editorial_light"
  );
  const [selectedTag, setSelectedTag] = useState<string>(
    String(activeCampaign.audience_filter?.selectedTag || "ALL").trim() || "ALL"
  );

  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState("");
  const [audienceSaveMessage, setAudienceSaveMessage] = useState("");

  // Stato invio TEST
  const [testEmails, setTestEmails] = useState("sviluppo@creativiastudio.com");
  const [testRecipientName, setTestRecipientName] = useState("");
  const [sendingTest, setSendingTest] = useState(false);
  const [testFeedback, setTestFeedback] = useState("");

  // Stato invio LIVE clienti ecosistema
  const [audienceSearch, setAudienceSearch] = useState("");
  const [confirmPhrase, setConfirmPhrase] = useState("");
  const [sendingLive, setSendingLive] = useState(false);
  const [liveProgressText, setLiveProgressText] = useState("");
  const [liveFeedback, setLiveFeedback] = useState("");

  // Stato filtri registro tracking
  const [trackingFilter, setTrackingFilter] = useState<
    "all" | "clicked" | "opened_only" | "opened" | "unopened" | "issues" | "unsubscribed"
  >("all");
  const [trackingQuery, setTrackingQuery] = useState("");

  const buildPatchPayload = useCallback(
    () => ({
      name,
      subject,
      preview_text: previewText,
      body_text: bodyText,
      hero_image_url: heroImageUrl || null,
      event_date_label: eventDateLabel || null,
      event_location_label: eventLocationLabel || null,
      event_highlight_label: eventHighlightLabel || null,
      cta_label: ctaLabel,
      cta_url: ctaUrl,
      template_style: templateStyle,
      audience_filter: { selectedTag: selectedTag || "ALL" },
    }),
    [
      name,
      subject,
      previewText,
      bodyText,
      heroImageUrl,
      eventDateLabel,
      eventLocationLabel,
      eventHighlightLabel,
      ctaLabel,
      ctaUrl,
      templateStyle,
      selectedTag,
    ]
  );

  const refreshCampaignDetail = useCallback(async () => {
    const targetId = activeCampaign.id;
    const seq = ++requestSeqRef.current;
    setRefreshing(true);
    try {
      const detailRes = await fetch(`/api/admin/campagne/${encodeURIComponent(targetId)}`, {
        cache: "no-store",
      });
      if (seq !== requestSeqRef.current) return;
      if (detailRes.ok) {
        const data = await detailRes.json();
        if (seq !== requestSeqRef.current) return;
        setDetail({
          campaign: data.campaign,
          liveRecipients: data.liveRecipients || [],
          testRecipients: data.testRecipients || [],
          liveMetrics: data.liveMetrics,
          testMetrics: data.testMetrics,
          recentEvents: data.recentEvents || [],
        });
        if (data.audience) setAudience(data.audience);
      }
      const now = new Date();
      setNowMs(now.getTime());
      setLastRefreshedAt(
        new Intl.DateTimeFormat("it-IT", {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          timeZone: "Europe/Rome",
        }).format(now)
      );
    } catch {
      // Rete momentaneamente non disponibile: il prossimo tick live ritenterà senza errori non gestiti
    } finally {
      if (seq === requestSeqRef.current) {
        setRefreshing(false);
      }
    }
  }, [activeCampaign.id]);

  useEffect(() => {
    const now = new Date();
    setNowMs(now.getTime());
    setLastRefreshedAt(
      new Intl.DateTimeFormat("it-IT", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        timeZone: "Europe/Rome",
      }).format(now)
    );
    const clock = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(clock);
  }, []);

  useEffect(() => {
    if (!autoRefresh) return;
    const timer = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      void refreshCampaignDetail();
    }, 10_000);
    return () => clearInterval(timer);
  }, [autoRefresh, refreshCampaignDetail]);

  const previewHtml = useMemo(
    () =>
      renderEventCampaignEmailHtml({
        name,
        slug: activeCampaign.slug || "anteprima",
        subject,
        previewText,
        bodyText,
        heroImageUrl: heroImageUrl || undefined,
        eventDateLabel: eventDateLabel || undefined,
        eventLocationLabel: eventLocationLabel || undefined,
        eventHighlightLabel: eventHighlightLabel || undefined,
        ctaLabel,
        ctaUrl,
        templateStyle,
        recipientName: testRecipientName || undefined,
        isPreview: true,
      }),
    [
      name,
      activeCampaign.slug,
      subject,
      previewText,
      bodyText,
      heroImageUrl,
      eventDateLabel,
      eventLocationLabel,
      eventHighlightLabel,
      ctaLabel,
      ctaUrl,
      templateStyle,
      testRecipientName,
    ]
  );

  const activeMetrics = metricsScope === "live" ? detail.liveMetrics : detail.testMetrics;

  const scopedRecipients = useMemo(
    () => (metricsScope === "live" ? detail.liveRecipients : detail.testRecipients),
    [metricsScope, detail]
  );

  const hasDuplicateEmailsInScope = useMemo(() => {
    const seen = new Set<string>();
    for (const r of scopedRecipients) {
      const k = (r.email || "").trim().toLowerCase();
      if (seen.has(k)) return true;
      seen.add(k);
    }
    return false;
  }, [scopedRecipients]);

  const displayBaseRecipients = useMemo(() => {
    const sorted = [...scopedRecipients].sort((a, b) => {
      const ta = new Date(a.sent_at || a.created_at || 0).getTime();
      const tb = new Date(b.sent_at || b.created_at || 0).getTime();
      return tb - ta;
    });
    if (metricsScope !== "test" || !latestOnlyPerEmail || !hasDuplicateEmailsInScope) {
      return sorted;
    }
    const seen = new Set<string>();
    const deduped: EmailCampaignRecipientRow[] = [];
    for (const r of sorted) {
      const key = (r.email || "").trim().toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        deduped.push(r);
      }
    }
    return deduped;
  }, [scopedRecipients, metricsScope, latestOnlyPerEmail, hasDuplicateEmailsInScope]);

  const trackingCounts = useMemo(() => {
    let clicked = 0;
    let openedOnly = 0;
    let opened = 0;
    let unopened = 0;
    let issues = 0;
    let unsubscribed = 0;
    for (const r of displayBaseRecipients) {
      const isIssue = isRecipientIssue(r);
      const isUnsub = isRecipientUnsubscribed(r);
      const isClicked = isRecipientCtaClicked(r);
      const isOpened = isRecipientOpened(r);
      const isDelivered = isRecipientDelivered(r);

      if (isClicked) clicked += 1;
      if (isOpened) opened += 1;
      if (isOpened && !isClicked) openedOnly += 1;
      if (isDelivered && !isOpened && !isIssue) unopened += 1;
      if (isIssue) issues += 1;
      if (isUnsub) unsubscribed += 1;
    }
    return {
      all: displayBaseRecipients.length,
      clicked,
      openedOnly,
      opened,
      unopened,
      issues,
      unsubscribed,
    };
  }, [displayBaseRecipients]);

  const filteredRecipients = useMemo(() => {
    const q = trackingQuery.trim().toLowerCase();
    return displayBaseRecipients.filter((r) => {
      if (q) {
        const hay = `${r.recipient_name || ""} ${r.email || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      const isIssue = isRecipientIssue(r);
      const isUnsub = isRecipientUnsubscribed(r);
      const isClicked = isRecipientCtaClicked(r);
      const isOpened = isRecipientOpened(r);
      const isDelivered = isRecipientDelivered(r);

      if (trackingFilter === "clicked") return isClicked;
      if (trackingFilter === "opened_only") return isOpened && !isClicked;
      if (trackingFilter === "opened") return isOpened;
      if (trackingFilter === "unopened") return isDelivered && !isOpened && !isIssue;
      if (trackingFilter === "issues") return isIssue;
      if (trackingFilter === "unsubscribed") return isUnsub;
      return true;
    });
  }, [displayBaseRecipients, trackingFilter, trackingQuery]);

  const displayMetrics: CampaignFunnelMetrics = useMemo(() => {
    if (metricsScope !== "test" || !latestOnlyPerEmail || !hasDuplicateEmailsInScope) {
      return activeMetrics;
    }
    const list = displayBaseRecipients;
    const totalRecipients = list.length;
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
      const isFailed = isRecipientFailedSend(r);
      if (!isFailed && (Boolean(r.sent_at) || r.status !== "queued")) sent += 1;
      if (isRecipientDelivered(r)) delivered += 1;
      if (isRecipientOpened(r)) {
        uniqueOpened += 1;
        totalOpens += Math.max(1, Number(r.open_count || 0));
        if (r.proxy_open_only && Number(r.click_count || 0) === 0) proxyOnlyOpens += 1;
      }
      const anyClicked =
        Boolean(r.first_clicked_at) || Number(r.click_count || 0) > 0 || r.status === "clicked";
      if (anyClicked) {
        uniqueClicked += 1;
        totalClicks += Math.max(1, Number(r.click_count || 0));
      }
      if (isRecipientCtaClicked(r)) {
        uniqueCtaClicked += 1;
        totalCtaClicks += Number(r.cta_click_count || 0);
      }
      if (r.status === "bounced" || Boolean(r.bounced_at)) bounced += 1;
      if (r.status === "complained" || Boolean(r.complained_at)) complained += 1;
      if (isFailed) failed += 1;
      if (isRecipientUnsubscribed(r)) unsubscribed += 1;
    }
    const pct = (num: number, den: number) =>
      den > 0 ? Math.round((num / den) * 1000) / 10 : 0;
    const baseForEngagement = delivered > 0 ? delivered : sent;
    return {
      totalRecipients,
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
  }, [
    activeMetrics,
    displayBaseRecipients,
    metricsScope,
    latestOnlyPerEmail,
    hasDuplicateEmailsInScope,
  ]);

  const scopedCleanEvents = useMemo(() => {
    const allowedIds = new Set(displayBaseRecipients.map((r) => r.id));
    const events = (detail.recentEvents || []).filter((ev) =>
      ev.recipient_id ? allowedIds.has(ev.recipient_id) : metricsScope === "live"
    );
    const out: EmailCampaignEventRow[] = [];
    for (const ev of events) {
      if (ev.event_type === "send") continue;
      if (ev.event_type === "open" || ev.event_type === "delivery") {
        const evMs = new Date(ev.occurred_at).getTime();
        const evEmail = (ev.email || "").trim().toLowerCase();
        const existingIdx = out.findIndex((prev) => {
          if (prev.event_type !== ev.event_type) return false;
          const sameTarget = ev.recipient_id
            ? prev.recipient_id === ev.recipient_id
            : !prev.recipient_id && (prev.email || "").trim().toLowerCase() === evEmail;
          if (!sameTarget) return false;
          return Math.abs(new Date(prev.occurred_at).getTime() - evMs) < 90_000;
        });
        if (existingIdx !== -1) {
          if (
            ev.event_type === "open" &&
            out[existingIdx].is_proxy_prefetch &&
            !ev.is_proxy_prefetch
          ) {
            out[existingIdx] = ev;
          }
          continue;
        }
      }
      out.push(ev);
    }
    return out;
  }, [detail.recentEvents, displayBaseRecipients, metricsScope]);

  const jumpToTrackingFilter = useCallback(
    (
      filter:
        | "all"
        | "clicked"
        | "opened_only"
        | "opened"
        | "unopened"
        | "issues"
        | "unsubscribed"
    ) => {
      setTrackingFilter(filter);
      setActiveTab("tracking");
    },
    []
  );

  // Segmento pubblico di QUESTA campagna (confronto case-insensitive uniforme con CRM/API)
  const segmentAudienceContacts = useMemo(() => {
    const targetLower = selectedTag.trim().toLowerCase();
    return audience.contacts.filter((c) => {
      if (targetLower === "all" || !targetLower) return true;
      return (
        c.tags.some((t) => String(t || "").trim().toLowerCase() === targetLower) ||
        String(c.segment || "").trim().toLowerCase() === targetLower
      );
    });
  }, [audience.contacts, selectedTag]);

  const filteredAudienceContacts = useMemo(() => {
    const q = audienceSearch.trim().toLowerCase();
    if (!q) return segmentAudienceContacts;
    return segmentAudienceContacts.filter((c) => {
      const hay = `${c.name} ${c.email} ${c.tags.join(" ")}`.toLowerCase();
      return hay.includes(q);
    });
  }, [segmentAudienceContacts, audienceSearch]);

  const eligibleSelectedAudience = useMemo(
    () =>
      segmentAudienceContacts.filter(
        (c) => !c.isUnsubscribed && !c.isSuppressed && !c.alreadySentInCampaign
      ),
    [segmentAudienceContacts]
  );

  const segmentExcludedCount = segmentAudienceContacts.length - eligibleSelectedAudience.length;

  const quickAudiencePresets = useMemo(() => {
    const countEligible = (tag: string) => {
      const targetLower = tag.trim().toLowerCase();
      return audience.contacts.filter(
        (c) =>
          !c.isUnsubscribed &&
          !c.isSuppressed &&
          !c.alreadySentInCampaign &&
          (targetLower === "all" ||
            c.tags.some((t) => String(t || "").trim().toLowerCase() === targetLower) ||
            String(c.segment || "").trim().toLowerCase() === targetLower)
      ).length;
    };

    const presets = [
      { tag: "ALL", label: "Tutti i clienti", count: countEligible("ALL") },
      { tag: "Eventi Imported", label: "🎟️ Eventi Imported", count: countEligible("Eventi Imported") },
      {
        tag: "Concerto sotto le stelle",
        label: "🎶 Concerto sotto le stelle",
        count: countEligible("Concerto sotto le stelle"),
      },
      {
        tag: "Matrimoni / Sposi",
        label: "💍 Matrimoni / Sposi",
        count: countEligible("Matrimoni / Sposi"),
      },
    ];
    return presets.filter((p) => p.tag === "ALL" || p.count > 0);
  }, [audience.contacts]);

  const handleSaveCampaign = async (nextTab?: CampaignTabKey, targetMsg?: "layout" | "audience") => {
    if (saving || sendingLive || sendingTest) return;
    setSaving(true);
    if (targetMsg === "audience") setAudienceSaveMessage("");
    else setSaveMessage("");
    try {
      const res = await fetch(`/api/admin/campagne/${encodeURIComponent(activeCampaign.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildPatchPayload()),
      });
      const data = await res.json();
      if (!res.ok) {
        const msg = `⚠️ ${data.error || "Errore durante il salvataggio"}`;
        if (targetMsg === "audience") setAudienceSaveMessage(msg);
        else setSaveMessage(msg);
        return;
      }
      if (targetMsg === "audience") {
        setAudienceSaveMessage(
          `✅ Pubblico salvato per questa campagna: ${selectedTag === "ALL" ? "Tutti i clienti" : `Tag "${selectedTag}"`} (${eligibleSelectedAudience.length} pronti).`
        );
      } else {
        setSaveMessage("✅ Layout e contenuto salvati per questa campagna.");
      }
      await refreshCampaignDetail();
      if (nextTab) setActiveTab(nextTab);
    } catch {
      const msg = "⚠️ Errore di rete durante il salvataggio.";
      if (targetMsg === "audience") setAudienceSaveMessage(msg);
      else setSaveMessage(msg);
    } finally {
      setSaving(false);
    }
  };

  const handleSendTest = async () => {
    if (sendingTest || sendingLive || saving) return;
    setSendingTest(true);
    setTestFeedback("");
    try {
      const patchRes = await fetch(
        `/api/admin/campagne/${encodeURIComponent(activeCampaign.id)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(buildPatchPayload()),
        }
      );
      if (!patchRes.ok) {
        const patchErr = await patchRes.json().catch(() => ({}));
        setTestFeedback(
          `⚠️ Salvataggio bloccato prima dell'invio: ${patchErr.error || "verifica i campi"}`
        );
        return;
      }

      const res = await fetch(
        `/api/admin/campagne/${encodeURIComponent(activeCampaign.id)}/send`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            mode: "test",
            testEmail: testEmails,
            testRecipientName,
          }),
        }
      );
      const data = await res.json();
      if (res.ok && data.success) {
        setTestFeedback(
          `✅ Email di prova inviata a ${data.sentCount} destinatario/i! Apri la casella e clicca Eventbrite per vedere il tracciamento salire nel tab 4.`
        );
        setMetricsScope("test");
        setAutoRefresh(true);
        await refreshCampaignDetail();
      } else {
        setTestFeedback(`⚠️ ${data.error || "Invio test non riuscito"}`);
      }
    } catch {
      setTestFeedback("⚠️ Errore di rete durante l'invio del test.");
    } finally {
      setSendingTest(false);
    }
  };

  const handleSendLiveEcosystem = async () => {
    if (sendingLive || sendingTest || saving) return;
    if (confirmPhrase.trim().toUpperCase() !== "INVIA") {
      setLiveFeedback('⚠️ Scrivi esattamente "INVIA" nel campo di conferma prima di procedere.');
      return;
    }
    if (eligibleSelectedAudience.length === 0) {
      setLiveFeedback("⚠️ Nessun cliente idoneo da inviare con il segmento selezionato.");
      return;
    }

    setSendingLive(true);
    setLiveFeedback("");
    let totalSent = 0;
    let totalFailed = 0;
    let remaining = eligibleSelectedAudience.length;
    let safetyRounds = 0;
    let stopError = "";

    try {
      const patchRes = await fetch(
        `/api/admin/campagne/${encodeURIComponent(activeCampaign.id)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(buildPatchPayload()),
        }
      );
      if (!patchRes.ok) {
        const patchErr = await patchRes.json().catch(() => ({}));
        setLiveFeedback(
          `⚠️ Salvataggio bloccato prima dell'invio LIVE: ${patchErr.error || "verifica i campi"}`
        );
        return;
      }

      while (remaining > 0 && safetyRounds < 20) {
        safetyRounds += 1;
        setLiveProgressText(
          `Invio batch ${safetyRounds} in corso (${totalSent} spedite finora, ~${remaining} rimanenti)...`
        );
        const res = await fetch(
          `/api/admin/campagne/${encodeURIComponent(activeCampaign.id)}/send`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              mode: "live",
              confirmPhrase: "INVIA",
              selectedTag,
              batchLimit: 180,
            }),
          }
        );
        const data = await res.json().catch(() => ({}));
        totalSent += Number(data.sentCount || 0);
        totalFailed += Number(data.failedCount || 0);
        remaining = Number(data.remainingAfterBatch ?? remaining);

        if (!res.ok || !data.sentCount) {
          stopError = data.error || "Invio campagna interrotto dal server.";
          break;
        }
      }

      if (stopError || remaining > 0) {
        const remMsg = remaining > 0 ? `, ~${remaining} ancora rimanenti` : "";
        const errMsg = stopError || "Limite batch raggiunto: riprendi l'invio per completare.";
        setLiveFeedback(
          `⚠️ Invio parziale: ${totalSent} spedite${totalFailed > 0 ? `, ${totalFailed} errori` : ""}${remMsg}. Motivo: ${errMsg}`
        );
      } else if (totalSent > 0) {
        setLiveFeedback(
          `✅ Campagna inviata a ${totalSent} destinatari${totalFailed > 0 ? ` (${totalFailed} errori registrati)` : ""}! Il tracciamento live è aperto qui sotto.`
        );
        setConfirmPhrase("");
        setMetricsScope("live");
        setActiveTab("tracking");
        setAutoRefresh(true);
      }
      await refreshCampaignDetail();
    } catch {
      setLiveFeedback(
        totalSent > 0
          ? `⚠️ Connessione interrotta dopo ${totalSent} invii completati. Aggiorna i dati prima di riprovare.`
          : "⚠️ Errore di rete durante l'invio."
      );
    } finally {
      setSendingLive(false);
      setLiveProgressText("");
    }
  };

  const handleExportCsv = () => {
    const header = [
      "Nome",
      "Email",
      "Tipo",
      "Stato",
      "Inviata",
      "Consegnata",
      "Prima Apertura",
      "Totale Aperture",
      "Primo Click CTA",
      "Totale Click CTA",
      "Disiscritto",
      "Motivo Bounce/Errore",
    ];
    const rows = filteredRecipients.map((r) => [
      r.recipient_name || "",
      r.email,
      r.is_test ? "TEST" : "CLIENTE",
      r.status,
      r.sent_at || "",
      r.delivered_at || "",
      r.first_opened_at || "",
      String(r.open_count || 0),
      r.first_clicked_at || "",
      String(r.cta_click_count || 0),
      r.unsubscribed_at || "",
      r.bounce_reason || r.error_message || "",
    ]);
    const csv = [header, ...rows]
      .map((cols) =>
        cols
          .map((v) => {
            const s = String(v);
            const safe = /^[=+\-@\t\r]/.test(s) ? "'" + s : s;
            return `"${safe.replace(/"/g, '""')}"`;
          })
          .join(",")
      )
      .join("\n");
    const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `report_${activeCampaign.slug || "campagna"}_${metricsScope}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const savedTag = String(activeCampaign.audience_filter?.selectedTag || "ALL").trim() || "ALL";
  const isAudienceUnsaved = savedTag.toLowerCase() !== selectedTag.trim().toLowerCase();
  const statusMeta = getCampaignStatusBadge(activeCampaign, detail.liveMetrics.sent);
  const audienceBadgeLabel =
    selectedTag === "ALL" ? "Tutti i clienti" : `Tag: ${selectedTag}`;

  return (
    <div style={{ maxWidth: 1280, margin: "0 auto", paddingBottom: "3rem" }}>
      {/* Breadcrumb & Intestazione Singola Campagna */}
      <div style={{ marginBottom: "0.75rem" }}>
        <Link
          href="/admin/campagne"
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "0.35rem",
            fontSize: "0.82rem",
            fontWeight: 700,
            color: "#9b5a17",
            textDecoration: "none",
          }}
        >
          &larr; Tutte le Campagne
        </Link>
      </div>

      <div
        style={{
          display: "flex",
          alignItems: "flex-start",
          justifyContent: "space-between",
          gap: "1rem",
          flexWrap: "wrap",
          marginBottom: "1.1rem",
        }}
      >
        <div style={{ minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: "0.45rem", flexWrap: "wrap" }}>
            <span
              style={{
                padding: "0.18rem 0.6rem",
                borderRadius: 999,
                background: statusMeta.bg,
                color: statusMeta.color,
                border: `1px solid ${statusMeta.border}`,
                fontWeight: 800,
                fontSize: "0.72rem",
              }}
            >
              {statusMeta.label}
            </span>
            <span
              style={{
                padding: "0.18rem 0.58rem",
                borderRadius: 999,
                background: "#f5f5f4",
                color: "#44403c",
                border: "1px solid #e7e5e4",
                fontWeight: 700,
                fontSize: "0.72rem",
              }}
            >
              {templateStyle === "gala_dark_gold" ? "🌙 Sera di Gala" : "☀️ Crema Chiaro"}
            </span>
            <span
              style={{
                padding: "0.18rem 0.58rem",
                borderRadius: 999,
                background: "#fefce8",
                color: "#854d0e",
                border: "1px solid #fde047",
                fontWeight: 700,
                fontSize: "0.72rem",
              }}
            >
              👥 {audienceBadgeLabel} ({eligibleSelectedAudience.length} pronti)
            </span>
            <span
              style={{
                padding: "0.18rem 0.58rem",
                borderRadius: 999,
                background: sesHealth.ok ? "#dcfce7" : "#fef3c7",
                color: sesHealth.ok ? "#166534" : "#92400e",
                border: sesHealth.ok ? "1px solid #86efac" : "1px solid #fcd34d",
                fontWeight: 700,
                fontSize: "0.71rem",
              }}
            >
              {sesHealth.ok ? "🟢 SES OK" : `⚠️ ${sesHealth.detail}`}
            </span>
          </div>

          <h1
            style={{
              margin: "0.35rem 0 0.2rem 0",
              fontFamily: "Georgia, serif",
              fontSize: "1.8rem",
              color: "#1e1b18",
              overflowWrap: "anywhere",
            }}
          >
            {name || activeCampaign.name}
          </h1>
          <p style={{ margin: 0, fontSize: "0.84rem", color: "#57534e" }}>
            Mittente: <strong>{sesConfig.from}</strong> · Oggetto: <strong>{subject}</strong>
          </p>
        </div>

        <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", alignItems: "center" }}>
          <button
            type="button"
            onClick={() => setAutoRefresh((v) => !v)}
            style={{
              padding: "0.52rem 0.85rem",
              borderRadius: 10,
              border: autoRefresh ? "1.5px solid #16a34a" : "1px solid #dcd5c9",
              background: autoRefresh ? "#f0fdf4" : "#ffffff",
              color: autoRefresh ? "#166534" : "#44403c",
              fontWeight: 700,
              fontSize: "0.8rem",
              cursor: "pointer",
              fontFamily: "inherit",
            }}
          >
            {autoRefresh
              ? `🟢 Live ogni 10s${lastRefreshedAt ? ` · ${lastRefreshedAt}` : ""}`
              : "⏸️ Live in pausa"}
          </button>
          <button
            type="button"
            onClick={() => void refreshCampaignDetail()}
            disabled={refreshing}
            style={{
              padding: "0.52rem 0.9rem",
              borderRadius: 10,
              border: "1px solid #1e1b18",
              background: "#1e1b18",
              color: "#f5c278",
              fontWeight: 700,
              fontSize: "0.8rem",
              cursor: refreshing ? "wait" : "pointer",
              fontFamily: "inherit",
            }}
          >
            {refreshing ? "⏳ Aggiorno..." : "🔄 Aggiorna Dati Live"}
          </button>
        </div>
      </div>

      {/* 4 Compartimenti Stagni della Singola Campagna */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(195px, 1fr))",
          gap: "0.55rem",
          marginBottom: "1.15rem",
        }}
      >
        {[
          {
            key: "compose" as const,
            label: "1. 🎨 Layout & Contenuto",
            sub: templateStyle === "gala_dark_gold" ? "Sera di Gala" : "Crema Chiaro",
          },
          {
            key: "audience" as const,
            label: "2. 👥 Pubblico & Destinatari",
            sub: `${eligibleSelectedAudience.length} pronti · ${audienceBadgeLabel}`,
          },
          {
            key: "dispatch" as const,
            label: "3. 🚀 Test & Invio",
            sub: `${detail.testMetrics.sent} test · ${detail.liveMetrics.sent} reali`,
          },
          {
            key: "tracking" as const,
            label: "4. 📊 Statistiche & Live",
            sub:
              detail.liveMetrics.sent > 0
                ? `${detail.liveMetrics.openRatePct}% aperte · ${detail.liveMetrics.ctaClickRatePct}% click`
                : `Monitoraggio isolato (${detail.testMetrics.sent} test)`,
          },
        ].map((t) => {
          const active = activeTab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => setActiveTab(t.key)}
              style={{
                textAlign: "left",
                padding: "0.72rem 0.95rem",
                borderRadius: 12,
                border: active ? "1.5px solid #e58c2c" : "1px solid #e2d9cb",
                background: active
                  ? "linear-gradient(90deg, #1e1b18 0%, #312a24 100%)"
                  : "#ffffff",
                color: active ? "#f5c278" : "#1e1b18",
                cursor: "pointer",
                fontFamily: "inherit",
                minWidth: 0,
                overflow: "hidden",
              }}
            >
              <div style={{ fontWeight: 800, fontSize: "0.84rem" }}>{t.label}</div>
              <div
                style={{
                  fontSize: "0.73rem",
                  marginTop: "0.18rem",
                  color: active ? "#e7dfd3" : "#57534e",
                  whiteSpace: "nowrap",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                }}
              >
                {t.sub}
              </div>
            </button>
          );
        })}
      </div>

      {/* TAB 1: LAYOUT & CONTENUTO */}
      {activeTab === "compose" && (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 420px), 1fr))",
            gap: "1.25rem",
            alignItems: "start",
          }}
        >
          <div
            style={{
              background: "#ffffff",
              border: "1px solid #e6dfd4",
              borderRadius: 16,
              padding: "1.2rem",
              display: "flex",
              flexDirection: "column",
              gap: "0.85rem",
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: "0.5rem",
                flexWrap: "wrap",
              }}
            >
              <h2 style={{ margin: 0, fontSize: "1rem", color: "#1e1b18" }}>
                ✏️ Layout &amp; Testo di questa Campagna
              </h2>
              <div
                style={{
                  display: "inline-flex",
                  background: "#f4efe7",
                  borderRadius: 8,
                  padding: 2,
                  gap: 2,
                }}
              >
                <button
                  type="button"
                  onClick={() => setTemplateStyle("editorial_light")}
                  style={{
                    padding: "0.3rem 0.65rem",
                    borderRadius: 6,
                    border: "none",
                    background:
                      templateStyle === "editorial_light" ? "#1e1b18" : "transparent",
                    color: templateStyle === "editorial_light" ? "#f5c278" : "#44403c",
                    fontSize: "0.74rem",
                    fontWeight: 700,
                    cursor: "pointer",
                    fontFamily: "inherit",
                  }}
                >
                  ☀️ Crema Chiaro
                </button>
                <button
                  type="button"
                  onClick={() => setTemplateStyle("gala_dark_gold")}
                  style={{
                    padding: "0.3rem 0.65rem",
                    borderRadius: 6,
                    border: "none",
                    background:
                      templateStyle === "gala_dark_gold" ? "#1e1b18" : "transparent",
                    color: templateStyle === "gala_dark_gold" ? "#f5c278" : "#44403c",
                    fontSize: "0.74rem",
                    fontWeight: 700,
                    cursor: "pointer",
                    fontFamily: "inherit",
                  }}
                >
                  🌙 Sera di Gala
                </button>
              </div>
            </div>

            <label style={labelStyle}>
              Nome Interno Campagna / Titolo Evento
              <input value={name} onChange={(e) => setName(e.target.value)} style={inputStyle} />
            </label>

            <label style={labelStyle}>
              Oggetto Email (Inbox destinatario)
              <input
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                style={inputStyle}
              />
            </label>

            <label style={labelStyle}>
              Testo di Anteprima (Preheader Inbox)
              <input
                value={previewText}
                onChange={(e) => setPreviewText(e.target.value)}
                style={inputStyle}
              />
            </label>

            <label style={labelStyle}>
              URL Foto Evento HD
              <input
                value={heroImageUrl}
                onChange={(e) => setHeroImageUrl(e.target.value)}
                style={inputStyle}
              />
            </label>

            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 200px), 1fr))", gap: "0.7rem" }}>
              <label style={labelStyle}>
                Quando (Data e Ora)
                <input
                  value={eventDateLabel}
                  onChange={(e) => setEventDateLabel(e.target.value)}
                  style={inputStyle}
                />
              </label>
              <label style={labelStyle}>
                Dove (Location)
                <input
                  value={eventLocationLabel}
                  onChange={(e) => setEventLocationLabel(e.target.value)}
                  style={inputStyle}
                />
              </label>
            </div>

            <label style={labelStyle}>
              Evidenza Programma (opzionale)
              <input
                value={eventHighlightLabel}
                onChange={(e) => setEventHighlightLabel(e.target.value)}
                style={inputStyle}
              />
            </label>

            <label style={labelStyle}>
              Testo Completo Email
              <textarea
                rows={9}
                value={bodyText}
                onChange={(e) => setBodyText(e.target.value)}
                style={{ ...inputStyle, resize: "vertical", lineHeight: 1.55 }}
              />
            </label>

            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 200px), 1fr))", gap: "0.7rem" }}>
              <label style={labelStyle}>
                Testo Bottone CTA
                <input
                  value={ctaLabel}
                  onChange={(e) => setCtaLabel(e.target.value)}
                  style={inputStyle}
                />
              </label>
              <label style={labelStyle}>
                Link Destinazione CTA (tracciato automaticamente)
                <input
                  value={ctaUrl}
                  onChange={(e) => setCtaUrl(e.target.value)}
                  style={inputStyle}
                />
              </label>
            </div>

            <div
              style={{
                display: "flex",
                gap: "0.6rem",
                flexWrap: "wrap",
                alignItems: "center",
                paddingTop: "0.35rem",
              }}
            >
              <button
                type="button"
                onClick={() => void handleSaveCampaign(undefined, "layout")}
                disabled={saving || sendingLive || sendingTest}
                style={{
                  padding: "0.68rem 1.15rem",
                  borderRadius: 10,
                  border: "none",
                  background: "#1e1b18",
                  color: "#f5c278",
                  fontWeight: 800,
                  fontSize: "0.85rem",
                  cursor: saving || sendingLive || sendingTest ? "wait" : "pointer",
                  fontFamily: "inherit",
                }}
              >
                {saving ? "⏳ Salvataggio..." : "💾 Salva Layout & Copy"}
              </button>
              <button
                type="button"
                onClick={() => void handleSaveCampaign("audience", "layout")}
                disabled={saving || sendingLive || sendingTest}
                style={{
                  padding: "0.68rem 1.15rem",
                  borderRadius: 10,
                  border: "none",
                  background: "#e58c2c",
                  color: "#1e1b18",
                  fontWeight: 800,
                  fontSize: "0.85rem",
                  cursor: saving || sendingLive || sendingTest ? "wait" : "pointer",
                  fontFamily: "inherit",
                }}
              >
                Salva e vai al Pubblico &rarr;
              </button>
            </div>

            {saveMessage && (
              <div
                style={{
                  padding: "0.6rem 0.85rem",
                  borderRadius: 10,
                  fontSize: "0.82rem",
                  fontWeight: 700,
                  background: saveMessage.startsWith("⚠️") ? "#fef2f2" : "#f0fdf4",
                  color: saveMessage.startsWith("⚠️") ? "#991b1b" : "#166534",
                  border: saveMessage.startsWith("⚠️")
                    ? "1px solid #fecaca"
                    : "1px solid #bbf7d0",
                }}
              >
                {saveMessage}
              </div>
            )}
          </div>

          {/* Anteprima Desktop/Mobile */}
          <div
            style={{
              background: "#f3efe7",
              border: "1px solid #e2d9cb",
              borderRadius: 16,
              padding: "1rem",
              position: "sticky",
              top: "1rem",
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: "0.5rem",
                flexWrap: "wrap",
                marginBottom: "0.7rem",
              }}
            >
              <span
                style={{
                  fontSize: "0.76rem",
                  fontWeight: 800,
                  color: "#1e1b18",
                  textTransform: "uppercase",
                }}
              >
                👁️ Anteprima Email
              </span>
              <div
                style={{
                  display: "inline-flex",
                  background: "#ffffff",
                  border: "1px solid #dcd5c9",
                  borderRadius: 8,
                  padding: 2,
                  gap: 2,
                }}
              >
                <button
                  type="button"
                  onClick={() => setViewport("desktop")}
                  style={{
                    padding: "0.3rem 0.65rem",
                    borderRadius: 6,
                    border: "none",
                    background: viewport === "desktop" ? "#1e1b18" : "transparent",
                    color: viewport === "desktop" ? "#f5c278" : "#44403c",
                    fontSize: "0.75rem",
                    fontWeight: 700,
                    cursor: "pointer",
                  }}
                >
                  🖥️ Desktop (600px)
                </button>
                <button
                  type="button"
                  onClick={() => setViewport("mobile")}
                  style={{
                    padding: "0.3rem 0.65rem",
                    borderRadius: 6,
                    border: "none",
                    background: viewport === "mobile" ? "#1e1b18" : "transparent",
                    color: viewport === "mobile" ? "#f5c278" : "#44403c",
                    fontSize: "0.75rem",
                    fontWeight: 700,
                    cursor: "pointer",
                  }}
                >
                  📱 Mobile (360px)
                </button>
              </div>
            </div>

            <div
              style={{
                background: "#ffffff",
                border: "1px solid #e2d9cb",
                borderRadius: 10,
                padding: "0.55rem 0.75rem",
                marginBottom: "0.7rem",
                fontSize: "0.76rem",
                color: "#44403c",
                display: "grid",
                gap: "0.18rem",
              }}
            >
              <div>
                <strong>Da:</strong> {sesConfig.from}
              </div>
              <div>
                <strong>Oggetto:</strong> {subject}
              </div>
            </div>

            <div style={{ overflowX: "auto", display: "flex", justifyContent: "center" }}>
              <div
                style={{
                  width: viewport === "mobile" ? "360px" : "100%",
                  maxWidth: viewport === "mobile" ? "360px" : "620px",
                  minWidth: viewport === "mobile" ? "360px" : undefined,
                  borderRadius: viewport === "mobile" ? 24 : 12,
                  border: viewport === "mobile" ? "6px solid #1e1b18" : "1px solid #d6cec2",
                  overflow: "hidden",
                  background: templateStyle === "gala_dark_gold" ? "#141210" : "#f8f7f4",
                  boxShadow: "0 12px 28px rgba(30,27,24,0.14)",
                }}
              >
                <iframe
                  title="Anteprima Campagna Email"
                  sandbox=""
                  srcDoc={previewHtml}
                  style={{
                    width: "100%",
                    height: viewport === "mobile" ? "660px" : "760px",
                    border: "none",
                    display: "block",
                  }}
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: PUBBLICO & DESTINATARI DI QUESTA CAMPAGNA */}
      {activeTab === "audience" && (
        <div
          style={{
            background: "#ffffff",
            border: "1px solid #e6dfd4",
            borderRadius: 16,
            padding: "1.3rem",
            display: "grid",
            gap: "1.1rem",
          }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "flex-start",
              gap: "1rem",
              flexWrap: "wrap",
            }}
          >
            <div>
              <h2 style={{ margin: 0, fontSize: "1.08rem", color: "#1e1b18" }}>
                👥 Pubblico Dedicato — {name}
              </h2>
              <p style={{ margin: "0.22rem 0 0 0", fontSize: "0.83rem", color: "#57534e" }}>
                Scegli chi riceverà <strong>solo questa campagna</strong>. Disiscritti GDPR, email
                bloccate e chi ha già ricevuto questa campagna vengono esclusi automaticamente.
              </p>
            </div>
            <div style={{ display: "flex", gap: "0.55rem", flexWrap: "wrap" }}>
              <button
                type="button"
                onClick={() => void handleSaveCampaign(undefined, "audience")}
                disabled={saving || sendingLive || sendingTest}
                style={{
                  padding: "0.62rem 1.05rem",
                  borderRadius: 10,
                  border: "none",
                  background: "#1e1b18",
                  color: "#f5c278",
                  fontWeight: 800,
                  fontSize: "0.83rem",
                  cursor: saving || sendingLive || sendingTest ? "wait" : "pointer",
                  fontFamily: "inherit",
                }}
              >
                {saving ? "⏳ Salvo..." : "💾 Salva Pubblico Campagna"}
              </button>
              <button
                type="button"
                onClick={() => void handleSaveCampaign("dispatch", "audience")}
                disabled={saving || sendingLive || sendingTest}
                style={{
                  padding: "0.62rem 1.1rem",
                  borderRadius: 10,
                  border: "none",
                  background: "#e58c2c",
                  color: "#1e1b18",
                  fontWeight: 800,
                  fontSize: "0.83rem",
                  cursor: saving || sendingLive || sendingTest ? "wait" : "pointer",
                  fontFamily: "inherit",
                }}
              >
                Salva e vai a Test &amp; Invio &rarr;
              </button>
            </div>
          </div>

          {audienceSaveMessage && (
            <div
              style={{
                padding: "0.6rem 0.85rem",
                borderRadius: 10,
                fontSize: "0.82rem",
                fontWeight: 700,
                background: audienceSaveMessage.startsWith("⚠️") ? "#fef2f2" : "#f0fdf4",
                color: audienceSaveMessage.startsWith("⚠️") ? "#991b1b" : "#166534",
                border: audienceSaveMessage.startsWith("⚠️")
                  ? "1px solid #fecaca"
                  : "1px solid #bbf7d0",
              }}
            >
              {audienceSaveMessage}
            </div>
          )}

          {/* Scorciatoie rapide 1-clic */}
          <div>
            <div style={{ fontSize: "0.74rem", fontWeight: 800, color: "#57534e", textTransform: "uppercase", marginBottom: "0.45rem" }}>
              Selezione rapida segmento
            </div>
            <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
              {quickAudiencePresets.map((p) => {
                const active = selectedTag === p.tag;
                return (
                  <button
                    key={p.tag}
                    type="button"
                    onClick={() => setSelectedTag(p.tag)}
                    style={{
                      padding: "0.48rem 0.9rem",
                      borderRadius: 999,
                      border: active ? "1.5px solid #e58c2c" : "1px solid #d6cec2",
                      background: active ? "#fff7ed" : "#faf8f5",
                      color: active ? "#9a3412" : "#1e1b18",
                      fontWeight: active ? 800 : 700,
                      fontSize: "0.8rem",
                      cursor: "pointer",
                      fontFamily: "inherit",
                    }}
                  >
                    {p.label} ({p.count})
                  </button>
                );
              })}
            </div>
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 260px), 1fr))",
              gap: "0.85rem",
              alignItems: "end",
            }}
          >
            <label style={labelStyle}>
              Oppure scegli qualsiasi tag del CRM
              <select
                value={selectedTag}
                onChange={(e) => setSelectedTag(e.target.value)}
                style={inputStyle}
              >
                <option value="ALL">
                  Tutti i clienti dell&apos;Ecosistema con email ({audience.eligibleCount} idonei)
                </option>
                {selectedTag !== "ALL" &&
                  !audience.availableTags.some(
                    (t) => t.tag.toLowerCase() === selectedTag.trim().toLowerCase()
                  ) && (
                    <option value={selectedTag}>
                      Tag: {selectedTag} ({segmentAudienceContacts.length} contatti)
                    </option>
                  )}
                {audience.availableTags.map((t) => (
                  <option key={t.tag} value={t.tag}>
                    Tag: {t.tag} ({t.count} contatti totali)
                  </option>
                ))}
              </select>
            </label>

            <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: "0.5rem" }}>
              <div style={{ padding: "0.62rem 0.7rem", borderRadius: 10, background: "#faf8f5", border: "1px solid #e6dfd4" }}>
                <div style={{ fontSize: "0.69rem", color: "#57534e", fontWeight: 700 }}>Nel segmento</div>
                <div style={{ fontSize: "1.3rem", fontWeight: 900, color: "#1e1b18" }}>
                  {segmentAudienceContacts.length}
                </div>
              </div>
              <div style={{ padding: "0.62rem 0.7rem", borderRadius: 10, background: "#f0fdf4", border: "1px solid #bbf7d0" }}>
                <div style={{ fontSize: "0.69rem", color: "#166534", fontWeight: 700 }}>Pronti invio</div>
                <div style={{ fontSize: "1.3rem", fontWeight: 900, color: "#14532d" }}>
                  {eligibleSelectedAudience.length}
                </div>
              </div>
              <div style={{ padding: "0.62rem 0.7rem", borderRadius: 10, background: "#fef2f2", border: "1px solid #fecaca" }}>
                <div style={{ fontSize: "0.69rem", color: "#991b1b", fontWeight: 700 }}>Esclusi / Inviati</div>
                <div style={{ fontSize: "1.3rem", fontWeight: 900, color: "#7f1d1d" }}>
                  {segmentExcludedCount}
                </div>
              </div>
            </div>
          </div>

          {/* Anteprima Elenco Destinatari */}
          <div>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: "0.6rem",
                flexWrap: "wrap",
                marginBottom: "0.5rem",
              }}
            >
              <strong style={{ fontSize: "0.84rem", color: "#1e1b18" }}>
                Anteprima destinatari ({filteredAudienceContacts.length})
              </strong>
              <input
                type="text"
                value={audienceSearch}
                onChange={(e) => setAudienceSearch(e.target.value)}
                placeholder="Cerca per nome, email o tag..."
                style={{ ...inputStyle, maxWidth: 280, padding: "0.42rem 0.7rem" }}
              />
            </div>

            <div
              style={{
                maxHeight: 380,
                overflowY: "auto",
                border: "1px solid #e6dfd4",
                borderRadius: 12,
                background: "#faf8f5",
              }}
            >
              {filteredAudienceContacts.slice(0, 200).map((c) => (
                <div
                  key={c.email}
                  style={{
                    padding: "0.5rem 0.8rem",
                    borderBottom: "1px solid #eee8de",
                    fontSize: "0.8rem",
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: "0.6rem",
                    flexWrap: "wrap",
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <strong>{c.name || "Ospite TDA"}</strong>{" "}
                    <span style={{ color: "#57534e", overflowWrap: "anywhere" }}>
                      &lt;{c.email}&gt;
                    </span>
                    {c.tags.length > 0 && (
                      <div style={{ fontSize: "0.7rem", color: "#57534e", marginTop: 2 }}>
                        {c.tags.slice(0, 4).join(" · ")}
                      </div>
                    )}
                  </div>
                  <span
                    style={{
                      fontSize: "0.72rem",
                      fontWeight: 800,
                      whiteSpace: "nowrap",
                      color:
                        c.isUnsubscribed || c.isSuppressed
                          ? "#991b1b"
                          : c.alreadySentInCampaign
                            ? "#1e40af"
                            : "#166534",
                    }}
                  >
                    {c.isUnsubscribed
                      ? "Disiscritto"
                      : c.isSuppressed
                        ? "Bloccato (bounce)"
                        : c.alreadySentInCampaign
                          ? "Già inviata"
                          : "Pronto"}
                  </span>
                </div>
              ))}
              {filteredAudienceContacts.length > 200 && (
                <div
                  style={{
                    padding: "0.55rem 0.8rem",
                    fontSize: "0.76rem",
                    color: "#57534e",
                    textAlign: "center",
                  }}
                >
                  Mostrati i primi 200 di {filteredAudienceContacts.length} contatti. Tutti i{" "}
                  <strong>{eligibleSelectedAudience.length}</strong> idonei verranno inclusi
                  nell&apos;invio.
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: TEST & INVIO */}
      {activeTab === "dispatch" && (
        <div style={{ display: "grid", gap: "1.1rem" }}>
          {/* Riepilogo Pre-Invio Isolato */}
          <div
            style={{
              background: "#faf8f5",
              border: "1px solid #e2d9cb",
              borderRadius: 14,
              padding: "0.95rem 1.15rem",
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))",
              gap: "0.75rem",
              fontSize: "0.81rem",
            }}
          >
            <div>
              <div style={{ fontSize: "0.7rem", fontWeight: 800, color: "#57534e", textTransform: "uppercase" }}>
                Oggetto
              </div>
              <div style={{ fontWeight: 700, color: "#1e1b18", marginTop: 2 }}>{subject}</div>
            </div>
            <div>
              <div style={{ fontSize: "0.7rem", fontWeight: 800, color: "#57534e", textTransform: "uppercase" }}>
                Layout
              </div>
              <div style={{ fontWeight: 700, color: "#1e1b18", marginTop: 2 }}>
                {templateStyle === "gala_dark_gold" ? "🌙 Sera di Gala" : "☀️ Crema Chiaro"}
              </div>
            </div>
            <div>
              <div style={{ fontSize: "0.7rem", fontWeight: 800, color: "#57534e", textTransform: "uppercase" }}>
                {isAudienceUnsaved ? "Pubblico selezionato (da salvare)" : "Pubblico Salvato"}
              </div>
              <div style={{ fontWeight: 700, color: "#1e1b18", marginTop: 2 }}>
                {audienceBadgeLabel} ({eligibleSelectedAudience.length} pronti)
              </div>
            </div>
            <div>
              <div style={{ fontSize: "0.7rem", fontWeight: 800, color: "#57534e", textTransform: "uppercase" }}>
                Mittente Amazon SES
              </div>
              <div style={{ fontWeight: 700, color: "#1e1b18", marginTop: 2 }}>{sesConfig.from}</div>
            </div>
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 400px), 1fr))",
              gap: "1.2rem",
              alignItems: "start",
            }}
          >
            {/* Card A: Invio Test */}
            <div
              style={{
                background: "#ffffff",
                border: "1px solid #e6dfd4",
                borderRadius: 16,
                padding: "1.25rem",
                display: "flex",
                flexDirection: "column",
                gap: "0.85rem",
              }}
            >
              <div>
                <span style={{ fontSize: "0.72rem", fontWeight: 800, color: "#1e40af", textTransform: "uppercase" }}>
                  COLLAUDO SICURO
                </span>
                <h2 style={{ margin: "0.2rem 0 0.25rem 0", fontSize: "1.08rem", color: "#1e1b18" }}>
                  🧪 Invia Email di Prova (Tracciata Live)
                </h2>
                <p style={{ margin: 0, fontSize: "0.82rem", color: "#57534e" }}>
                  I test restano sempre separati dalle statistiche reali di questa campagna.
                </p>
              </div>

              <label style={labelStyle}>
                Email di prova (max 5 indirizzi separati da virgola)
                <input
                  type="text"
                  value={testEmails}
                  onChange={(e) => setTestEmails(e.target.value)}
                  placeholder="sviluppo@creativiastudio.com"
                  style={inputStyle}
                />
              </label>

              <div style={{ display: "flex", gap: "0.45rem", flexWrap: "wrap" }}>
                <button
                  type="button"
                  onClick={() => setTestEmails("sviluppo@creativiastudio.com")}
                  style={chipBtnStyle}
                >
                  Mario
                </button>
                <button
                  type="button"
                  onClick={() => setTestEmails("ing.roberto.sola@gmail.com")}
                  style={chipBtnStyle}
                >
                  Roberto Sola
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setTestEmails("sviluppo@creativiastudio.com, ing.roberto.sola@gmail.com")
                  }
                  style={chipBtnStyle}
                >
                  Entrambi (Mario + Roberto)
                </button>
              </div>

              <label style={labelStyle}>
                Nome saluto di prova (opzionale)
                <input
                  type="text"
                  value={testRecipientName}
                  onChange={(e) => setTestRecipientName(e.target.value)}
                  placeholder="Lascia vuoto per invio senza saluto"
                  style={inputStyle}
                />
              </label>

              <button
                type="button"
                onClick={() => void handleSendTest()}
                disabled={sendingTest || sendingLive || saving}
                style={{
                  padding: "0.75rem 1.2rem",
                  borderRadius: 11,
                  border: "none",
                  background: sendingTest || sendingLive || saving ? "#64748b" : "#1e40af",
                  color: "#ffffff",
                  fontWeight: 800,
                  fontSize: "0.88rem",
                  cursor: sendingTest || sendingLive || saving ? "wait" : "pointer",
                  fontFamily: "inherit",
                }}
              >
                {sendingTest ? "⏳ Invio prova in corso..." : "🧪 Invia Email di Prova"}
              </button>

              {testFeedback && (
                <div
                  style={{
                    padding: "0.7rem 0.9rem",
                    borderRadius: 10,
                    fontSize: "0.82rem",
                    fontWeight: 700,
                    background: testFeedback.startsWith("⚠️") ? "#fef2f2" : "#eff6ff",
                    color: testFeedback.startsWith("⚠️") ? "#991b1b" : "#1e3a8a",
                    border: testFeedback.startsWith("⚠️")
                      ? "1px solid #fecaca"
                      : "1px solid #bfdbfe",
                  }}
                >
                  {testFeedback}
                </div>
              )}
            </div>

            {/* Card B: Invio Reale al Pubblico Scelto */}
            <div
              style={{
                background: "#ffffff",
                border: "1.5px solid #e58c2c",
                borderRadius: 16,
                padding: "1.25rem",
                display: "flex",
                flexDirection: "column",
                gap: "0.9rem",
              }}
            >
              <div>
                <span style={{ fontSize: "0.72rem", fontWeight: 800, color: "#9a3412", textTransform: "uppercase" }}>
                  INVIO UFFICIALE
                </span>
                <h2 style={{ margin: "0.2rem 0 0.25rem 0", fontSize: "1.08rem", color: "#1e1b18" }}>
                  🚀 Lancia Campagna ({eligibleSelectedAudience.length} destinatari)
                </h2>
                <p style={{ margin: 0, fontSize: "0.82rem", color: "#57534e" }}>
                  Segmento attivo: <strong>{audienceBadgeLabel}</strong>. Vuoi cambiarlo?{" "}
                  <button
                    type="button"
                    onClick={() => setActiveTab("audience")}
                    style={{
                      background: "transparent",
                      border: "none",
                      color: "#9b5a17",
                      fontWeight: 700,
                      textDecoration: "underline",
                      cursor: "pointer",
                      padding: 0,
                      fontSize: "0.82rem",
                      fontFamily: "inherit",
                    }}
                  >
                    Modifica pubblico
                  </button>
                </p>
              </div>

              <div
                style={{
                  padding: "0.9rem",
                  borderRadius: 12,
                  background: "#fff7ed",
                  border: "1px solid #fed7aa",
                  display: "flex",
                  flexDirection: "column",
                  gap: "0.6rem",
                }}
              >
                <div style={{ fontSize: "0.81rem", fontWeight: 700, color: "#9a3412" }}>
                  🔒 Doppia conferma anti-errore: scrivi <code>INVIA</code> qui sotto per autorizzare
                  l&apos;invio reale a{" "}
                  <strong>{eligibleSelectedAudience.length} email pulite</strong>.
                </div>
                <input
                  type="text"
                  value={confirmPhrase}
                  onChange={(e) => setConfirmPhrase(e.target.value)}
                  placeholder='Scrivi "INVIA" per sbloccare il pulsante'
                  style={inputStyle}
                />
                <button
                  type="button"
                  onClick={() => void handleSendLiveEcosystem()}
                  disabled={
                    sendingLive ||
                    sendingTest ||
                    saving ||
                    confirmPhrase.trim().toUpperCase() !== "INVIA" ||
                    eligibleSelectedAudience.length === 0
                  }
                  style={{
                    padding: "0.78rem 1.2rem",
                    borderRadius: 11,
                    border: "none",
                    background:
                      sendingLive ||
                      sendingTest ||
                      saving ||
                      confirmPhrase.trim().toUpperCase() !== "INVIA" ||
                      eligibleSelectedAudience.length === 0
                        ? "#d6cfc4"
                        : "#e58c2c",
                    color:
                      sendingLive ||
                      sendingTest ||
                      saving ||
                      confirmPhrase.trim().toUpperCase() !== "INVIA" ||
                      eligibleSelectedAudience.length === 0
                        ? "#44403c"
                        : "#1e1b18",
                    fontWeight: 800,
                    fontSize: "0.9rem",
                    cursor:
                      sendingLive ||
                      sendingTest ||
                      saving ||
                      confirmPhrase.trim().toUpperCase() !== "INVIA" ||
                      eligibleSelectedAudience.length === 0
                        ? "not-allowed"
                        : "pointer",
                    fontFamily: "inherit",
                  }}
                >
                  {sendingLive
                    ? `⏳ ${liveProgressText || "Invio in corso..."}`
                    : `🚀 Invia a ${eligibleSelectedAudience.length} Destinatari`}
                </button>
              </div>

              {liveFeedback && (
                <div
                  style={{
                    padding: "0.7rem 0.9rem",
                    borderRadius: 10,
                    fontSize: "0.82rem",
                    fontWeight: 700,
                    background: liveFeedback.startsWith("⚠️") ? "#fef2f2" : "#f0fdf4",
                    color: liveFeedback.startsWith("⚠️") ? "#991b1b" : "#166534",
                    border: liveFeedback.startsWith("⚠️")
                      ? "1px solid #fecaca"
                      : "1px solid #bbf7d0",
                  }}
                >
                  {liveFeedback}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: STATISTICHE & MONITORAGGIO LIVE ISOLATO PER QUESTA CAMPAGNA */}
      {activeTab === "tracking" && (
        <div style={{ display: "grid", gap: "1.2rem" }}>
          {activeCampaign.status === "draft" && detail.liveMetrics.totalRecipients === 0 && (
            <div
              style={{
                background: "#fff7ed",
                border: "1px solid #fdba74",
                borderRadius: 14,
                padding: "0.85rem 1.1rem",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: "0.75rem",
                flexWrap: "wrap",
                fontSize: "0.84rem",
                color: "#9a3412",
              }}
            >
              <div>
                <strong>Questa campagna è ancora in bozza:</strong> nessun invio reale è ancora
                partito ({eligibleSelectedAudience.length} contatti pronti nel segmento{" "}
                <em>{audienceBadgeLabel}</em>).
              </div>
              <button
                type="button"
                onClick={() => setActiveTab("dispatch")}
                style={{
                  padding: "0.48rem 0.95rem",
                  borderRadius: 9,
                  border: "none",
                  background: "#e58c2c",
                  color: "#1e1b18",
                  fontWeight: 800,
                  fontSize: "0.8rem",
                  cursor: "pointer",
                  fontFamily: "inherit",
                  whiteSpace: "nowrap",
                }}
              >
                Vai a Test &amp; Invio &rarr;
              </button>
            </div>
          )}

          {/* Funnel Visivo Interattivo Passo-Dopo-Passo */}
          <div
            style={{
              background: "#ffffff",
              border: "1px solid #e6dfd4",
              borderRadius: 18,
              padding: "1.25rem",
              boxShadow: "0 6px 24px rgba(30,27,24,0.05)",
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: "0.75rem",
                flexWrap: "wrap",
                marginBottom: "1rem",
              }}
            >
              <div>
                <div style={{ fontSize: "1.02rem", fontWeight: 800, color: "#1e1b18" }}>
                  📊 Statistiche isolate — {activeCampaign.name}
                </div>
                <div style={{ fontSize: "0.78rem", color: "#57534e", marginTop: "0.18rem" }}>
                  Clicca su qualsiasi riquadro per filtrare subito{" "}
                  <strong>nomi, email e orari esatti</strong> di questa sola campagna.
                </div>
              </div>

              <div
                style={{
                  display: "inline-flex",
                  background: "#f4efe7",
                  border: "1px solid #e2d9cb",
                  borderRadius: 10,
                  padding: 3,
                  gap: 3,
                }}
              >
                <button
                  type="button"
                  onClick={() => setMetricsScope("live")}
                  style={{
                    padding: "0.38rem 0.8rem",
                    borderRadius: 7,
                    border: "none",
                    background: metricsScope === "live" ? "#1e1b18" : "transparent",
                    color: metricsScope === "live" ? "#f5c278" : "#44403c",
                    fontWeight: 700,
                    fontSize: "0.78rem",
                    cursor: "pointer",
                    fontFamily: "inherit",
                  }}
                >
                  🚀 Destinatari Reali ({detail.liveMetrics.totalRecipients})
                </button>
                <button
                  type="button"
                  onClick={() => setMetricsScope("test")}
                  style={{
                    padding: "0.38rem 0.8rem",
                    borderRadius: 7,
                    border: "none",
                    background: metricsScope === "test" ? "#1e1b18" : "transparent",
                    color: metricsScope === "test" ? "#f5c278" : "#44403c",
                    fontWeight: 700,
                    fontSize: "0.78rem",
                    cursor: "pointer",
                    fontFamily: "inherit",
                  }}
                >
                  🧪 Invii di Prova ({detail.testMetrics.totalRecipients})
                </button>
              </div>
            </div>

            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(215px, 1fr))",
                gap: "0.85rem",
              }}
            >
              {[
                {
                  step: "PASSO 1",
                  icon: "📤",
                  title: "Email inviate",
                  value: displayMetrics.sent,
                  pct:
                    displayMetrics.totalRecipients > 0
                      ? Math.round((displayMetrics.sent / displayMetrics.totalRecipients) * 100)
                      : 0,
                  barPct:
                    displayMetrics.totalRecipients > 0
                      ? Math.min(
                          100,
                          Math.round((displayMetrics.sent / displayMetrics.totalRecipients) * 100)
                        )
                      : 0,
                  sub: `su ${displayMetrics.totalRecipients} ${metricsScope === "test" && latestOnlyPerEmail ? "destinatari prova" : "destinatari"}`,
                  ctaHint: "Vedi tutti ↓",
                  filter: "all" as const,
                  bg: "#fffdf5",
                  border: "#f3d88b",
                  activeBorder: "#d97706",
                  barBg: "#fef3c7",
                  barFill: "#d97706",
                  titleColor: "#92400e",
                  valueColor: "#1e1b18",
                },
                {
                  step: "PASSO 2",
                  icon: "✅",
                  title: "Arrivate in casella",
                  value: displayMetrics.delivered,
                  pct: displayMetrics.deliveryRatePct,
                  barPct: Math.min(100, displayMetrics.deliveryRatePct),
                  sub: "Confermate dal server email",
                  ctaHint: "Chi non ha ancora aperto ↓",
                  filter: "unopened" as const,
                  bg: "#f4fdf7",
                  border: "#9be5b6",
                  activeBorder: "#15803d",
                  barBg: "#dcfce7",
                  barFill: "#16a34a",
                  titleColor: "#166534",
                  valueColor: "#14532d",
                },
                {
                  step: "PASSO 3",
                  icon: "👁️",
                  title: "Aperte e lette",
                  value: displayMetrics.uniqueOpened,
                  pct: displayMetrics.openRatePct,
                  barPct: Math.min(100, displayMetrics.openRatePct),
                  sub: `${displayMetrics.totalOpens} letture totali${displayMetrics.proxyOnlyOpens > 0 ? ` · ${displayMetrics.proxyOnlyOpens} Apple Privacy` : ""}`,
                  ctaHint: "Vedi chi l'ha letta ↓",
                  filter: "opened" as const,
                  bg: "#f2f7ff",
                  border: "#9cc3fb",
                  activeBorder: "#1d4ed8",
                  barBg: "#dbeafe",
                  barFill: "#2563eb",
                  titleColor: "#1e40af",
                  valueColor: "#1e3a8a",
                },
                {
                  step: "PASSO 4 · OBIETTIVO",
                  icon: "🎯",
                  title: "Click sulla call to action",
                  value: displayMetrics.uniqueCtaClicked,
                  pct: displayMetrics.ctaClickRatePct,
                  barPct: Math.min(100, displayMetrics.ctaClickRatePct),
                  sub: `${displayMetrics.totalCtaClicks} click totali · ${displayMetrics.ctaClickToOpenRatePct}% di chi l'ha letta`,
                  ctaHint: "Vedi chi ha cliccato ↓",
                  filter: "clicked" as const,
                  bg: "#fbf5ff",
                  border: "#c896fb",
                  activeBorder: "#7e22ce",
                  barBg: "#f3e8ff",
                  barFill: "#7e22ce",
                  titleColor: "#6b21a8",
                  valueColor: "#581c87",
                },
              ].map((card) => {
                const isSelected = trackingFilter === card.filter;
                return (
                  <button
                    key={card.step}
                    type="button"
                    onClick={() => jumpToTrackingFilter(card.filter)}
                    style={{
                      textAlign: "left",
                      padding: "1rem 1.05rem",
                      borderRadius: 14,
                      background: card.bg,
                      border: isSelected
                        ? `2px solid ${card.activeBorder}`
                        : `1.5px solid ${card.border}`,
                      cursor: "pointer",
                      fontFamily: "inherit",
                      display: "flex",
                      flexDirection: "column",
                      gap: "0.42rem",
                      boxShadow: isSelected ? "0 6px 18px rgba(30,27,24,0.08)" : "none",
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: "0.4rem",
                      }}
                    >
                      <span
                        style={{
                          fontSize: "0.68rem",
                          fontWeight: 800,
                          letterSpacing: "0.08em",
                          color: card.titleColor,
                        }}
                      >
                        {card.step}
                      </span>
                      <span
                        style={{
                          fontSize: "0.75rem",
                          fontWeight: 800,
                          padding: "0.12rem 0.5rem",
                          borderRadius: 999,
                          background: card.barBg,
                          color: card.titleColor,
                        }}
                      >
                        {card.pct}%
                      </span>
                    </div>

                    <div style={{ fontSize: "0.84rem", fontWeight: 800, color: card.titleColor }}>
                      {card.icon} {card.title}
                    </div>

                    <div
                      style={{
                        fontSize: "2rem",
                        fontWeight: 900,
                        color: card.valueColor,
                        lineHeight: 1.05,
                      }}
                    >
                      {card.value}
                    </div>

                    <div
                      style={{
                        width: "100%",
                        height: 7,
                        borderRadius: 999,
                        background: card.barBg,
                        overflow: "hidden",
                      }}
                    >
                      <div
                        style={{
                          width: `${card.barPct}%`,
                          height: "100%",
                          borderRadius: 999,
                          background: card.barFill,
                          transition: "width 300ms ease",
                        }}
                      />
                    </div>

                    <span style={{ fontSize: "0.73rem", color: "#44403c" }}>{card.sub}</span>
                    <div style={{ fontSize: "0.72rem", fontWeight: 800, color: card.titleColor }}>
                      {card.ctaHint}
                    </div>
                  </button>
                );
              })}
            </div>

            <div
              style={{
                marginTop: "0.9rem",
                paddingTop: "0.8rem",
                borderTop: "1px solid #efeae2",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: "0.6rem",
                fontSize: "0.78rem",
              }}
            >
              <div style={{ display: "flex", gap: "0.65rem", flexWrap: "wrap", alignItems: "center" }}>
                <button
                  type="button"
                  onClick={() => jumpToTrackingFilter("issues")}
                  style={{
                    padding: "0.28rem 0.68rem",
                    borderRadius: 999,
                    border: "1px solid #fecaca",
                    background: trackingCounts.issues > 0 ? "#fef2f2" : "#faf8f5",
                    color: trackingCounts.issues > 0 ? "#991b1b" : "#57534e",
                    fontWeight: 700,
                    fontSize: "0.75rem",
                    cursor: "pointer",
                    fontFamily: "inherit",
                  }}
                >
                  ⚠️ Non consegnate / Errori: {trackingCounts.issues}
                </button>
                <button
                  type="button"
                  onClick={() => jumpToTrackingFilter("unsubscribed")}
                  style={{
                    padding: "0.28rem 0.68rem",
                    borderRadius: 999,
                    border: "1px solid #d6d3d1",
                    background: "#faf8f5",
                    color: "#57534e",
                    fontWeight: 700,
                    fontSize: "0.75rem",
                    cursor: "pointer",
                    fontFamily: "inherit",
                  }}
                >
                  🔕 Disiscritti: {displayMetrics.unsubscribed}
                </button>
              </div>

              <button
                type="button"
                onClick={() => setShowLegend((v) => !v)}
                style={{
                  background: "transparent",
                  border: "none",
                  color: "#9b5a17",
                  fontWeight: 700,
                  fontSize: "0.76rem",
                  cursor: "pointer",
                  textDecoration: "underline",
                  fontFamily: "inherit",
                }}
              >
                {showLegend ? "Nascondi guida rapida" : "❓ Come leggere questi dati"}
              </button>
            </div>

            {showLegend && (
              <div
                style={{
                  marginTop: "0.75rem",
                  padding: "0.85rem 1rem",
                  borderRadius: 12,
                  background: "#faf8f5",
                  border: "1px solid #e8dfd2",
                  fontSize: "0.78rem",
                  color: "#44403c",
                  lineHeight: 1.6,
                  display: "grid",
                  gap: "0.35rem",
                }}
              >
                <div>
                  <strong>✅ Arrivate in casella:</strong> il server di posta del destinatario ha
                  confermato la ricezione senza rimbalzi.
                </div>
                <div>
                  <strong>👁️ Aperte e lette:</strong> il destinatario ha aperto l&apos;email e
                  caricato le immagini (se compare <em>Apple Mail Privacy</em>, Apple ha
                  pre-caricato le immagini in background).
                </div>
                <div>
                  <strong>🎯 Click sulla call to action:</strong> dato certo al 100% — indica chi ha
                  cliccato sul pulsante <em>&ldquo;{ctaLabel || "CTA"}&rdquo;</em> o sulla foto
                  dell&apos;evento.
                </div>
              </div>
            )}
          </div>

          {/* Registro Nominativo per Destinatario */}
          <div
            style={{
              background: "#ffffff",
              border: "1px solid #e6dfd4",
              borderRadius: 16,
              padding: "1.2rem",
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: "0.75rem",
                flexWrap: "wrap",
                marginBottom: "0.85rem",
              }}
            >
              <div>
                <h2 style={{ margin: 0, fontSize: "1.02rem", color: "#1e1b18" }}>
                  👥 Chi ha ricevuto, aperto e cliccato (
                  {metricsScope === "live" ? "Destinatari Reali" : "Invii di Prova"})
                </h2>
                {metricsScope === "test" && hasDuplicateEmailsInScope && (
                  <div style={{ fontSize: "0.75rem", color: "#57534e", marginTop: "0.2rem" }}>
                    {latestOnlyPerEmail
                      ? `Mostrando solo l'ultimo test per indirizzo (${displayBaseRecipients.length} persone). `
                      : `Mostrando tutto lo storico dei test (${scopedRecipients.length} invii). `}
                    <button
                      type="button"
                      onClick={() => setLatestOnlyPerEmail((v) => !v)}
                      style={{
                        background: "transparent",
                        border: "none",
                        color: "#9b5a17",
                        fontWeight: 700,
                        cursor: "pointer",
                        padding: 0,
                        textDecoration: "underline",
                        fontSize: "0.75rem",
                        fontFamily: "inherit",
                      }}
                    >
                      {latestOnlyPerEmail
                        ? `Mostra tutti i ${scopedRecipients.length} invii`
                        : "Raggruppa all'ultimo invio"}
                    </button>
                  </div>
                )}
              </div>

              <div style={{ display: "flex", gap: "0.5rem", alignItems: "center", flexWrap: "wrap" }}>
                <input
                  type="text"
                  value={trackingQuery}
                  onChange={(e) => setTrackingQuery(e.target.value)}
                  placeholder="Cerca nome o email..."
                  style={{ ...inputStyle, width: 220, padding: "0.42rem 0.65rem" }}
                />
                <button
                  type="button"
                  onClick={handleExportCsv}
                  disabled={filteredRecipients.length === 0}
                  style={{
                    padding: "0.45rem 0.85rem",
                    borderRadius: 8,
                    border: "1px solid #dcd5c9",
                    background: "#ffffff",
                    color: "#1e1b18",
                    fontWeight: 700,
                    fontSize: "0.78rem",
                    cursor: filteredRecipients.length === 0 ? "not-allowed" : "pointer",
                    fontFamily: "inherit",
                  }}
                >
                  ⬇️ Esporta Excel/CSV
                </button>
              </div>
            </div>

            <div style={{ display: "flex", gap: "0.45rem", flexWrap: "wrap", marginBottom: "1rem" }}>
              {[
                { id: "all", label: `Tutti (${trackingCounts.all})` },
                { id: "clicked", label: `🎯 Click call to action (${trackingCounts.clicked})` },
                {
                  id: "opened_only",
                  label: `👁️ Letta ma non cliccata (${trackingCounts.openedOnly})`,
                },
                {
                  id: "unopened",
                  label: `📬 Ricevuta, non ancora aperta (${trackingCounts.unopened})`,
                },
                { id: "opened", label: `✅ Tutte le aperte (${trackingCounts.opened})` },
                { id: "issues", label: `⚠️ Errori / Bounce (${trackingCounts.issues})` },
                { id: "unsubscribed", label: `🔕 Disiscritti (${trackingCounts.unsubscribed})` },
              ].map((f) => {
                const active = trackingFilter === f.id;
                return (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setTrackingFilter(f.id as any)}
                    style={{
                      padding: "0.42rem 0.78rem",
                      borderRadius: 999,
                      border: active ? "1.5px solid #e58c2c" : "1px solid #e2d9cb",
                      background: active ? "#fff7ed" : "#faf8f5",
                      color: active ? "#9a3412" : "#44403c",
                      fontWeight: active ? 800 : 700,
                      fontSize: "0.77rem",
                      cursor: "pointer",
                      fontFamily: "inherit",
                    }}
                  >
                    {f.label}
                  </button>
                );
              })}
            </div>

            {filteredRecipients.length === 0 ? (
              <div
                style={{
                  padding: "1.8rem",
                  textAlign: "center",
                  color: "#57534e",
                  background: "#faf8f5",
                  borderRadius: 12,
                  fontSize: "0.86rem",
                }}
              >
                Nessun destinatario corrisponde a questo filtro (
                {metricsScope === "live" ? "Destinatari Reali" : "Invii di Prova"}).
              </div>
            ) : (
              <div style={{ display: "grid", gap: "0.65rem" }}>
                {filteredRecipients.map((r) => {
                  const badge = getRecipientBadge(r);
                  const isFailedSend = isRecipientFailedSend(r);
                  const isFailed = isRecipientIssue(r);
                  const isSent = !isFailedSend && (Boolean(r.sent_at) || r.status !== "queued");
                  const isDelivered = isRecipientDelivered(r);
                  const isOpened = isRecipientOpened(r);
                  const isClicked = isRecipientCtaClicked(r);

                  return (
                    <div
                      key={r.id}
                      style={{
                        padding: "0.85rem 1rem",
                        borderRadius: 14,
                        border: isClicked
                          ? "1.5px solid #d8b4fe"
                          : isOpened
                            ? "1px solid #bfdbfe"
                            : "1px solid #eae4da",
                        background: isClicked ? "#fdfaff" : "#ffffff",
                        display: "grid",
                        gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 270px), 1fr))",
                        gap: "0.85rem",
                        alignItems: "center",
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: "0.45rem",
                            flexWrap: "wrap",
                          }}
                        >
                          <span style={{ fontWeight: 800, fontSize: "0.9rem", color: "#1e1b18" }}>
                            {r.client_id ? (
                              <Link
                                href={`/admin/clienti/${r.client_id}`}
                                style={{ color: "#1e1b18", textDecoration: "underline" }}
                              >
                                {r.recipient_name || "Cliente CRM"}
                              </Link>
                            ) : (
                              r.recipient_name || (r.is_test ? "Destinatario Prova" : "Ospite TDA")
                            )}
                          </span>
                          <span
                            style={{
                              padding: "0.14rem 0.5rem",
                              borderRadius: 999,
                              background: badge.bg,
                              color: badge.color,
                              border: `1px solid ${badge.border}`,
                              fontWeight: 800,
                              fontSize: "0.69rem",
                              whiteSpace: "nowrap",
                            }}
                          >
                            {badge.label}
                          </span>
                        </div>
                        <div
                          style={{
                            fontSize: "0.78rem",
                            color: "#57534e",
                            marginTop: "0.15rem",
                            overflowWrap: "anywhere",
                            wordBreak: "break-word",
                          }}
                        >
                          {r.email}
                        </div>
                        {r.bounce_reason && (
                          <div
                            style={{
                              fontSize: "0.72rem",
                              color: "#991b1b",
                              marginTop: "0.2rem",
                              fontWeight: 600,
                            }}
                          >
                            ⚠️ {r.bounce_reason}
                          </div>
                        )}
                        {r.proxy_open_only && isOpened && (
                          <div style={{ fontSize: "0.7rem", color: "#57534e", marginTop: "0.2rem" }}>
                            ℹ️ Apertura rilevata tramite Apple Mail Privacy
                          </div>
                        )}
                      </div>

                      <div
                        style={{
                          display: "grid",
                          gridTemplateColumns: "repeat(auto-fit, minmax(112px, 1fr))",
                          gap: "0.45rem",
                        }}
                      >
                        <div
                          style={{
                            padding: "0.45rem 0.6rem",
                            borderRadius: 10,
                            background: isSent ? "#fefce8" : "#f5f5f4",
                            border: isSent ? "1px solid #fde047" : "1px solid #e7e5e4",
                          }}
                        >
                          <div
                            style={{
                              fontSize: "0.71rem",
                              fontWeight: 800,
                              color: isSent ? "#854d0e" : "#57534e",
                            }}
                          >
                            {isSent ? "✓ 1. Inviata" : "○ 1. Inviata"}
                          </div>
                          <div style={{ fontSize: "0.7rem", color: "#57534e", marginTop: 2 }}>
                            {formatTimeShortIt(r.sent_at)}
                          </div>
                        </div>

                        <div
                          style={{
                            padding: "0.45rem 0.6rem",
                            borderRadius: 10,
                            background: isFailed
                              ? "#fef2f2"
                              : isDelivered
                                ? "#f0fdf4"
                                : "#f5f5f4",
                            border: isFailed
                              ? "1px solid #fca5a5"
                              : isDelivered
                                ? "1px solid #86efac"
                                : "1px solid #e7e5e4",
                          }}
                        >
                          <div
                            style={{
                              fontSize: "0.71rem",
                              fontWeight: 800,
                              color: isFailed
                                ? "#991b1b"
                                : isDelivered
                                  ? "#166534"
                                  : "#57534e",
                            }}
                          >
                            {isFailed
                              ? "✕ 2. Errore"
                              : isDelivered
                                ? "✓ 2. Ricevuta"
                                : "○ 2. Ricevuta"}
                          </div>
                          <div
                            style={{
                              fontSize: "0.7rem",
                              color: isFailed
                                ? "#991b1b"
                                : isDelivered
                                  ? "#166534"
                                  : "#57534e",
                              marginTop: 2,
                            }}
                          >
                            {isFailed
                              ? r.status
                              : isDelivered
                                ? formatTimeShortIt(r.delivered_at)
                                : "In attesa"}
                          </div>
                        </div>

                        <div
                          style={{
                            padding: "0.45rem 0.6rem",
                            borderRadius: 10,
                            background: isOpened ? "#eff6ff" : "#faf9f7",
                            border: isOpened ? "1px solid #93c5fd" : "1px dashed #d6d3d1",
                          }}
                        >
                          <div
                            style={{
                              fontSize: "0.71rem",
                              fontWeight: 800,
                              color: isOpened ? "#1e40af" : "#57534e",
                            }}
                          >
                            {isOpened
                              ? `👁️ 3. Letta (${Math.max(1, r.open_count)}×)`
                              : "○ 3. Non aperta"}
                          </div>
                          <div
                            style={{
                              fontSize: "0.7rem",
                              color: isOpened ? "#1e40af" : "#57534e",
                              marginTop: 2,
                            }}
                          >
                            {isOpened ? formatTimeShortIt(r.first_opened_at) : "Ancora da aprire"}
                          </div>
                        </div>

                        <div
                          style={{
                            padding: "0.45rem 0.6rem",
                            borderRadius: 10,
                            background: isClicked ? "#f5f3ff" : "#faf9f7",
                            border: isClicked ? "1.5px solid #c084fc" : "1px dashed #d6d3d1",
                          }}
                        >
                          <div
                            style={{
                              fontSize: "0.71rem",
                              fontWeight: 800,
                              color: isClicked ? "#6b21a8" : "#57534e",
                            }}
                          >
                            {isClicked
                              ? `🎯 4. Cliccato (${Math.max(1, r.cta_click_count)}×)`
                              : "○ 4. Biglietto"}
                          </div>
                          <div
                            style={{
                              fontSize: "0.7rem",
                              color: isClicked ? "#6b21a8" : "#57534e",
                              marginTop: 2,
                            }}
                          >
                            {isClicked ? formatTimeShortIt(r.first_clicked_at) : "Non cliccato"}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Feed Attività in Diretta */}
          <div
            style={{
              background: "#ffffff",
              border: "1px solid #e6dfd4",
              borderRadius: 16,
              padding: "1.2rem",
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: "0.5rem",
                marginBottom: "0.8rem",
              }}
            >
              <h3 style={{ margin: 0, fontSize: "0.96rem", color: "#1e1b18" }}>
                ⚡ Attività in diretta (
                {metricsScope === "live" ? "Destinatari Reali" : "Invii di Prova"})
              </h3>
              <span style={{ fontSize: "0.74rem", color: "#57534e" }}>
                {scopedCleanEvents.length} azioni recenti registrate
              </span>
            </div>
            {scopedCleanEvents.length === 0 ? (
              <div
                style={{
                  fontSize: "0.84rem",
                  color: "#57534e",
                  padding: "0.9rem",
                  background: "#faf8f5",
                  borderRadius: 10,
                }}
              >
                Nessuna azione registrata in questa vista per questa campagna. Appena qualcuno
                riceve, apre o clicca il biglietto, compare qui in diretta.
              </div>
            ) : (
              <div style={{ display: "grid", gap: "0.48rem", maxHeight: 360, overflowY: "auto" }}>
                {scopedCleanEvents.slice(0, 60).map((ev) => {
                  const human = getHumanEventSentence(ev, ctaLabel);
                  const rel = formatRelativeIt(ev.occurred_at, nowMs);
                  return (
                    <div
                      key={ev.id}
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: "0.75rem",
                        flexWrap: "wrap",
                        padding: "0.58rem 0.85rem",
                        borderRadius: 11,
                        background: human.bg,
                        border: `1px solid ${human.border}`,
                        fontSize: "0.8rem",
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: "0.5rem",
                          flexWrap: "wrap",
                          color: "#1e1b18",
                          minWidth: 0,
                        }}
                      >
                        <span style={{ fontSize: "0.95rem" }}>{human.icon}</span>
                        <strong style={{ overflowWrap: "anywhere", wordBreak: "break-word" }}>
                          {ev.email}
                        </strong>
                        <span style={{ color: human.color, fontWeight: 700 }}>
                          {human.actionText}
                        </span>
                      </div>
                      <span
                        style={{
                          color: "#57534e",
                          fontSize: "0.74rem",
                          whiteSpace: "nowrap",
                          fontWeight: 600,
                        }}
                      >
                        {rel ? `${rel} · ` : ""}
                        {formatDateTimeIt(ev.occurred_at)}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

const labelStyle: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: "0.28rem",
  fontSize: "0.78rem",
  fontWeight: 700,
  color: "#44403c",
  minWidth: 0,
};

const inputStyle: React.CSSProperties = {
  padding: "0.54rem 0.72rem",
  borderRadius: 9,
  border: "1px solid #d6cec2",
  background: "#ffffff",
  color: "#1e1b18",
  fontSize: "0.85rem",
  fontFamily: "inherit",
  boxSizing: "border-box",
  width: "100%",
};

const chipBtnStyle: React.CSSProperties = {
  padding: "0.3rem 0.65rem",
  borderRadius: 999,
  border: "1px solid #dcd5c9",
  background: "#faf8f5",
  color: "#44403c",
  fontSize: "0.74rem",
  fontWeight: 700,
  cursor: "pointer",
  fontFamily: "inherit",
};
