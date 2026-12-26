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
  CONCERTO_FINE_ANNO_2026_PRESET,
  renderEventCampaignEmailHtml,
  type CampaignTemplateStyle,
} from "@/lib/emailCampaignTemplate";

interface CampaignSummaryItem {
  campaign: EmailCampaignRow;
  liveMetrics: CampaignFunnelMetrics;
  testMetrics: CampaignFunnelMetrics;
}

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
  initialCampaigns: CampaignSummaryItem[];
  initialDetail: CampaignFullDetailData | null;
  initialAudience: EcosystemAudienceSummary;
}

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
    return {
      label: "🔕 Disiscritto",
      bg: "#f5f5f4",
      color: "#57534e",
      border: "#d6d3d1",
    };
  }
  if (rec.status === "complained" || rec.complained_at) {
    return {
      label: "🚫 Reclamo Spam",
      bg: "#fee2e2",
      color: "#991b1b",
      border: "#fca5a5",
    };
  }
  if (rec.status === "bounced" || rec.bounced_at) {
    return {
      label: "⚠️ Rimbalzata",
      bg: "#fee2e2",
      color: "#991b1b",
      border: "#fca5a5",
    };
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
    return {
      label: "✅ Consegnata",
      bg: "#dcfce7",
      color: "#166534",
      border: "#86efac",
    };
  }
  if (rec.status === "sent") {
    return {
      label: "📤 Inviata",
      bg: "#fef9c3",
      color: "#854d0e",
      border: "#fde047",
    };
  }
  return {
    label: "❌ Errore invio",
    bg: "#fee2e2",
    color: "#991b1b",
    border: "#fca5a5",
  };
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

function getHumanEventSentence(ev: EmailCampaignEventRow, ctaLabel?: string): {
  icon: string;
  actionText: string;
  color: string;
  bg: string;
  border: string;
} {
  switch (ev.event_type) {
    case "click":
      return {
        icon: "🎯",
        actionText: ev.is_cta
          ? `ha cliccato "${ctaLabel || "Prenota il tuo posto"}" (Eventbrite)`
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

export default function CampagneClient({
  sesConfig,
  sesHealth,
  initialCampaigns,
  initialDetail,
  initialAudience,
}: CampagneClientProps) {
  const [campaigns, setCampaigns] = useState<CampaignSummaryItem[]>(initialCampaigns);
  const [detail, setDetail] = useState<CampaignFullDetailData | null>(initialDetail);
  const [audience, setAudience] = useState<EcosystemAudienceSummary>(initialAudience);

  const hasAnySent =
    (initialDetail?.liveMetrics.totalRecipients || 0) > 0 ||
    (initialDetail?.testMetrics.totalRecipients || 0) > 0;

  const [activeTab, setActiveTab] = useState<"tracking" | "dispatch" | "compose">(() =>
    hasAnySent ? "tracking" : "compose"
  );
  const [metricsScope, setMetricsScope] = useState<"live" | "test">(() =>
    (initialDetail?.liveMetrics.totalRecipients || 0) > 0 ? "live" : "test"
  );
  const [viewport, setViewport] = useState<"desktop" | "mobile">("desktop");
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [lastRefreshedAt, setLastRefreshedAt] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number | null>(null);
  const [showLegend, setShowLegend] = useState(false);
  const [latestOnlyPerEmail, setLatestOnlyPerEmail] = useState(true);
  const requestSeqRef = useRef(0);

  // Stato editor campagna attiva
  const activeCampaign = detail?.campaign || null;
  const [name, setName] = useState(activeCampaign?.name || CONCERTO_FINE_ANNO_2026_PRESET.name);
  const [subject, setSubject] = useState(
    activeCampaign?.subject || CONCERTO_FINE_ANNO_2026_PRESET.subject
  );
  const [previewText, setPreviewText] = useState(
    activeCampaign?.preview_text || CONCERTO_FINE_ANNO_2026_PRESET.previewText || ""
  );
  const [heroImageUrl, setHeroImageUrl] = useState(
    activeCampaign?.hero_image_url || CONCERTO_FINE_ANNO_2026_PRESET.heroImageUrl || ""
  );
  const [eventDateLabel, setEventDateLabel] = useState(
    activeCampaign?.event_date_label || CONCERTO_FINE_ANNO_2026_PRESET.eventDateLabel || ""
  );
  const [eventLocationLabel, setEventLocationLabel] = useState(
    activeCampaign?.event_location_label || CONCERTO_FINE_ANNO_2026_PRESET.eventLocationLabel || ""
  );
  const [eventHighlightLabel, setEventHighlightLabel] = useState(
    activeCampaign?.event_highlight_label || CONCERTO_FINE_ANNO_2026_PRESET.eventHighlightLabel || ""
  );
  const [bodyText, setBodyText] = useState(
    activeCampaign?.body_text || CONCERTO_FINE_ANNO_2026_PRESET.bodyText
  );
  const [ctaLabel, setCtaLabel] = useState(
    activeCampaign?.cta_label || CONCERTO_FINE_ANNO_2026_PRESET.ctaLabel
  );
  const [ctaUrl, setCtaUrl] = useState(
    activeCampaign?.cta_url || CONCERTO_FINE_ANNO_2026_PRESET.ctaUrl
  );
  const [templateStyle, setTemplateStyle] = useState<CampaignTemplateStyle>(
    activeCampaign?.template_style || "gala_dark_gold"
  );

  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState("");

  // Stato invio TEST
  const [testEmails, setTestEmails] = useState("sviluppo@creativiastudio.com");
  const [testRecipientName, setTestRecipientName] = useState("");
  const [sendingTest, setSendingTest] = useState(false);
  const [testFeedback, setTestFeedback] = useState("");

  // Stato invio LIVE clienti ecosistema
  const [selectedTag, setSelectedTag] = useState("ALL");
  const [audienceSearch, setAudienceSearch] = useState("");
  const [showAudienceList, setShowAudienceList] = useState(false);
  const [confirmPhrase, setConfirmPhrase] = useState("");
  const [sendingLive, setSendingLive] = useState(false);
  const [liveProgressText, setLiveProgressText] = useState("");
  const [liveFeedback, setLiveFeedback] = useState("");

  // Stato filtri registro tracking
  const [trackingFilter, setTrackingFilter] = useState<
    "all" | "clicked" | "opened_only" | "opened" | "unopened" | "issues" | "unsubscribed"
  >("all");
  const [trackingQuery, setTrackingQuery] = useState("");

  // Creazione nuova campagna
  const [creatingNew, setCreatingNew] = useState(false);

  const syncEditorFromCampaign = useCallback((c: EmailCampaignRow) => {
    setName(c.name || "");
    setSubject(c.subject || "");
    setPreviewText(c.preview_text || "");
    setHeroImageUrl(c.hero_image_url || "");
    setEventDateLabel(c.event_date_label || "");
    setEventLocationLabel(c.event_location_label || "");
    setEventHighlightLabel(c.event_highlight_label || "");
    setBodyText(c.body_text || "");
    setCtaLabel(c.cta_label || "Prenota il tuo posto");
    setCtaUrl(c.cta_url || "");
    setTemplateStyle(c.template_style || "gala_dark_gold");
  }, []);

  const refreshCampaignDetail = useCallback(
    async (campaignId?: string, syncForm = false) => {
      const targetId = campaignId || activeCampaign?.id;
      if (!targetId) return;
      const seq = ++requestSeqRef.current;
      setRefreshing(true);
      try {
        const [detailRes, listRes] = await Promise.all([
          fetch(`/api/admin/campagne/${encodeURIComponent(targetId)}`, { cache: "no-store" }),
          fetch("/api/admin/campagne", { cache: "no-store" }),
        ]);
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
          if (syncForm && data.campaign) syncEditorFromCampaign(data.campaign);
        }
        if (listRes.ok) {
          const listData = await listRes.json();
          if (seq !== requestSeqRef.current) return;
          if (Array.isArray(listData.campaigns)) setCampaigns(listData.campaigns);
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
    },
    [activeCampaign?.id, syncEditorFromCampaign]
  );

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
    if (!autoRefresh || !activeCampaign?.id) return;
    const timer = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      void refreshCampaignDetail(activeCampaign.id, false);
    }, 10_000);
    return () => clearInterval(timer);
  }, [autoRefresh, activeCampaign?.id, refreshCampaignDetail]);

  const previewHtml = useMemo(
    () =>
      renderEventCampaignEmailHtml({
        name,
        slug: activeCampaign?.slug || "anteprima",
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
      activeCampaign?.slug,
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

  const activeMetrics =
    metricsScope === "live"
      ? detail?.liveMetrics || {
          totalRecipients: 0,
          sent: 0,
          delivered: 0,
          deliveryRatePct: 0,
          uniqueOpened: 0,
          openRatePct: 0,
          totalOpens: 0,
          proxyOnlyOpens: 0,
          uniqueClicked: 0,
          uniqueCtaClicked: 0,
          ctaClickRatePct: 0,
          ctaClickToOpenRatePct: 0,
          totalClicks: 0,
          totalCtaClicks: 0,
          bounced: 0,
          complained: 0,
          failed: 0,
          unsubscribed: 0,
        }
      : detail?.testMetrics || {
          totalRecipients: 0,
          sent: 0,
          delivered: 0,
          deliveryRatePct: 0,
          uniqueOpened: 0,
          openRatePct: 0,
          totalOpens: 0,
          proxyOnlyOpens: 0,
          uniqueClicked: 0,
          uniqueCtaClicked: 0,
          ctaClickRatePct: 0,
          ctaClickToOpenRatePct: 0,
          totalClicks: 0,
          totalCtaClicks: 0,
          bounced: 0,
          complained: 0,
          failed: 0,
          unsubscribed: 0,
        };

  const scopedRecipients = useMemo(
    () => (metricsScope === "live" ? detail?.liveRecipients || [] : detail?.testRecipients || []),
    [metricsScope, detail]
  );

  // In modalità Test può capitare di mandare più prove alla stessa email: raggruppa per ultimo invio di default per massima chiarezza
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
  }, [activeMetrics, displayBaseRecipients, metricsScope, latestOnlyPerEmail, hasDuplicateEmailsInScope]);

  // Eventi in diretta filtrati per lo scope attivo (Live vs Test) e deduplicati solo su aperture/consegne entro 90s
  const scopedCleanEvents = useMemo(() => {
    const allowedIds = new Set(displayBaseRecipients.map((r) => r.id));
    const events = (detail?.recentEvents || []).filter((ev) =>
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
          // Preferisce sempre l'apertura diretta rispetto a una pre-fetch Apple Privacy Proxy
          if (ev.event_type === "open" && out[existingIdx].is_proxy_prefetch && !ev.is_proxy_prefetch) {
            out[existingIdx] = ev;
          }
          continue;
        }
      }
      out.push(ev);
    }
    return out;
  }, [detail?.recentEvents, displayBaseRecipients, metricsScope]);

  const jumpToTrackingFilter = useCallback(
    (filter: "all" | "clicked" | "opened_only" | "opened" | "unopened" | "issues" | "unsubscribed") => {
      setTrackingFilter(filter);
      setActiveTab("tracking");
    },
    []
  );

  // Contatti del segmento selezionato (usato per il conteggio esatto e per l'invio LIVE)
  const segmentAudienceContacts = useMemo(() => {
    return audience.contacts.filter((c) => {
      if (selectedTag !== "ALL" && !c.tags.includes(selectedTag) && c.segment !== selectedTag) {
        return false;
      }
      return true;
    });
  }, [audience.contacts, selectedTag]);

  // Ricerca locale SOLO per consultare l'elenco anteprima (non altera mai i destinatari reali dell'invio)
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

  const handleSaveCampaign = async () => {
    if (!activeCampaign) return;
    setSaving(true);
    setSaveMessage("");
    try {
      const res = await fetch(`/api/admin/campagne/${encodeURIComponent(activeCampaign.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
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
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setSaveMessage(`⚠️ ${data.error || "Errore durante il salvataggio"}`);
      } else {
        setSaveMessage("✅ Modifiche salvate e pronte per il test o l'invio.");
        await refreshCampaignDetail(activeCampaign.id, false);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleCreateNewCampaign = async () => {
    setCreatingNew(true);
    try {
      const res = await fetch("/api/admin/campagne", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: `Nuova Campagna Evento (${new Date().toLocaleDateString("it-IT")})`,
          subject: "Invito Speciale — La Terra degli Aranci",
          previewText: "Scopri il prossimo appuntamento a La Terra degli Aranci, Napoli.",
          bodyText: CONCERTO_FINE_ANNO_2026_PRESET.bodyText,
          heroImageUrl: CONCERTO_FINE_ANNO_2026_PRESET.heroImageUrl,
          eventDateLabel: "Data e orario evento",
          eventLocationLabel: "La Terra degli Aranci · Piazzetta S. Stefano 7, Napoli (Vomero)",
          eventHighlightLabel: "Musica dal vivo, aperitivo e accoglienza",
          ctaLabel: "Prenota il tuo posto",
          ctaUrl: CONCERTO_FINE_ANNO_2026_PRESET.ctaUrl,
          templateStyle: "gala_dark_gold",
        }),
      });
      const data = await res.json();
      if (res.ok && data.campaign?.id) {
        await refreshCampaignDetail(data.campaign.id, true);
        setActiveTab("compose");
      }
    } finally {
      setCreatingNew(false);
    }
  };

  const handleSendTest = async () => {
    if (!activeCampaign || sendingTest) return;
    setSendingTest(true);
    setTestFeedback("");
    try {
      // Salva prima eventuali modifiche e verifica che siano valide prima di spedire
      const patchRes = await fetch(`/api/admin/campagne/${encodeURIComponent(activeCampaign.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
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
        }),
      });
      if (!patchRes.ok) {
        const patchErr = await patchRes.json().catch(() => ({}));
        setTestFeedback(`⚠️ Salvataggio bloccato prima dell'invio: ${patchErr.error || "verifica i campi"}`);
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
          `✅ Email di prova inviata a ${data.sentCount} destinatario/i! Apri la casella, carica le immagini e clicca il bottone Eventbrite per vedere il tracciamento salire qui in tempo reale.`
        );
        setMetricsScope("test");
        setAutoRefresh(true);
        await refreshCampaignDetail(activeCampaign.id, false);
      } else {
        setTestFeedback(`⚠️ ${data.error || "Invio test non riuscito"}`);
      }
    } finally {
      setSendingTest(false);
    }
  };

  const handleSendLiveEcosystem = async () => {
    if (!activeCampaign || sendingLive) return;
    if (confirmPhrase.trim().toUpperCase() !== "INVIA") {
      setLiveFeedback('⚠️ Scrivi esattamente "INVIA" nel campo di conferma prima di procedere.');
      return;
    }
    if (eligibleSelectedAudience.length === 0) {
      setLiveFeedback("⚠️ Nessun cliente idoneo da inviare con il filtro selezionato.");
      return;
    }

    setSendingLive(true);
    setLiveFeedback("");
    let totalSent = 0;
    let totalFailed = 0;
    let remaining = eligibleSelectedAudience.length;
    let safetyRounds = 0;

    try {
      // Salva la versione finale prima di spedire e blocca in caso di errore validazione
      const patchRes = await fetch(`/api/admin/campagne/${encodeURIComponent(activeCampaign.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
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
        }),
      });
      if (!patchRes.ok) {
        const patchErr = await patchRes.json().catch(() => ({}));
        setLiveFeedback(`⚠️ Salvataggio bloccato prima dell'invio LIVE: ${patchErr.error || "verifica i campi"}`);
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
        const data = await res.json();
        totalSent += Number(data.sentCount || 0);
        totalFailed += Number(data.failedCount || 0);
        remaining = Number(data.remainingAfterBatch || 0);

        if (!res.ok || !data.sentCount) {
          if (totalSent === 0) {
            setLiveFeedback(`⚠️ ${data.error || "Invio campagna interrotto"}`);
          }
          break;
        }
      }

      if (totalSent > 0) {
        setLiveFeedback(
          `✅ Campagna inviata a ${totalSent} clienti dell'ecosistema${totalFailed > 0 ? ` (${totalFailed} errori registrati)` : ""}! Il tracciamento consegne, aperture e click si aggiorna in tempo reale.`
        );
        setConfirmPhrase("");
        setMetricsScope("live");
        setActiveTab("tracking");
        setAutoRefresh(true);
      }
      await refreshCampaignDetail(activeCampaign.id, false);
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
      .map((cols) => cols.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(","))
      .join("\n");
    const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `report_${activeCampaign?.slug || "campagna"}_${metricsScope}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div style={{ maxWidth: 1280, margin: "0 auto", paddingBottom: "3rem" }}>
      {/* Header Principale */}
      <div
        style={{
          display: "flex",
          alignItems: "flex-start",
          justifyContent: "space-between",
          gap: "1rem",
          flexWrap: "wrap",
          marginBottom: "1.25rem",
        }}
      >
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
            <span
              style={{
                fontSize: "0.72rem",
                fontWeight: 800,
                letterSpacing: "1.6px",
                textTransform: "uppercase",
                color: "#c46f18",
              }}
            >
              COMUNICAZIONE &amp; EVENTI TDA
            </span>
            <span
              style={{
                fontSize: "0.72rem",
                fontWeight: 700,
                padding: "0.18rem 0.6rem",
                borderRadius: 999,
                background: sesHealth.ok ? "#dcfce7" : "#fef3c7",
                color: sesHealth.ok ? "#166534" : "#92400e",
                border: sesHealth.ok ? "1px solid #86efac" : "1px solid #fcd34d",
              }}
            >
              {sesHealth.ok
                ? "🟢 Invio Ufficiale Verificato (info@laterradegliaranci.it)"
                : `⚠️ ${sesHealth.detail}`}
            </span>
          </div>
          <h1
            style={{
              margin: "0.3rem 0 0.25rem 0",
              fontFamily: "Georgia, serif",
              fontSize: "1.85rem",
              color: "#1e1b18",
            }}
          >
            📨 Campagne Email &amp; Tracciamento Live
          </h1>
          <p style={{ margin: 0, fontSize: "0.88rem", color: "#6a645d" }}>
            Prepara email grafiche per gli eventi de La Terra degli Aranci, inviale ai clienti dell&apos;ecosistema
            e monitora in tempo reale consegne, aperture e click sui biglietti.
          </p>
        </div>

        <div style={{ display: "flex", gap: "0.55rem", flexWrap: "wrap", alignItems: "center" }}>
          <Link
            href="/admin/clienti"
            style={{
              padding: "0.55rem 0.9rem",
              borderRadius: 10,
              border: "1px solid #dcd5c9",
              background: "#ffffff",
              color: "#514d48",
              fontWeight: 700,
              fontSize: "0.82rem",
              textDecoration: "none",
            }}
          >
            👥 Vai ai Clienti CRM
          </Link>
          <button
            type="button"
            onClick={() => setAutoRefresh((v) => !v)}
            style={{
              padding: "0.55rem 0.9rem",
              borderRadius: 10,
              border: autoRefresh ? "1.5px solid #16a34a" : "1px solid #dcd5c9",
              background: autoRefresh ? "#f0fdf4" : "#ffffff",
              color: autoRefresh ? "#166534" : "#514d48",
              fontWeight: 700,
              fontSize: "0.82rem",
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
            onClick={() => refreshCampaignDetail(activeCampaign?.id, false)}
            disabled={refreshing}
            style={{
              padding: "0.55rem 0.95rem",
              borderRadius: 10,
              border: "1px solid #1e1b18",
              background: "#1e1b18",
              color: "#f5c278",
              fontWeight: 700,
              fontSize: "0.82rem",
              cursor: refreshing ? "wait" : "pointer",
              fontFamily: "inherit",
            }}
          >
            {refreshing ? "⏳ Aggiorno..." : "🔄 Aggiorna Dati Live"}
          </button>
          <button
            type="button"
            onClick={handleCreateNewCampaign}
            disabled={creatingNew}
            style={{
              padding: "0.55rem 0.95rem",
              borderRadius: 10,
              border: "none",
              background: "#e58c2c",
              color: "#ffffff",
              fontWeight: 800,
              fontSize: "0.82rem",
              cursor: creatingNew ? "wait" : "pointer",
              fontFamily: "inherit",
            }}
          >
            {creatingNew ? "Creazione..." : "+ Nuova Campagna"}
          </button>
        </div>
      </div>

      {/* Selettore Campagna */}
      <div
        style={{
          display: "flex",
          gap: "0.55rem",
          flexWrap: "wrap",
          marginBottom: "1.15rem",
          padding: "0.75rem",
          background: "#faf8f5",
          border: "1px solid #e6dfd4",
          borderRadius: 14,
          alignItems: "center",
        }}
      >
        <span style={{ fontSize: "0.76rem", fontWeight: 800, color: "#6a645d", textTransform: "uppercase", letterSpacing: "0.06em" }}>
          Campagna attiva:
        </span>
        {campaigns.map((item) => {
          const isSelected = item.campaign.id === activeCampaign?.id;
          return (
            <button
              key={item.campaign.id}
              type="button"
              onClick={() => refreshCampaignDetail(item.campaign.id, true)}
              style={{
                padding: "0.45rem 0.85rem",
                borderRadius: 10,
                border: isSelected ? "1.5px solid #e58c2c" : "1px solid #dcd5c9",
                background: isSelected ? "#fff7ed" : "#ffffff",
                color: isSelected ? "#9a3412" : "#3d3833",
                fontWeight: isSelected ? 800 : 600,
                fontSize: "0.82rem",
                cursor: "pointer",
                fontFamily: "inherit",
                display: "inline-flex",
                alignItems: "center",
                gap: "0.45rem",
              }}
            >
              <span>{item.campaign.name}</span>
              <span
                style={{
                  fontSize: "0.7rem",
                  padding: "0.08rem 0.42rem",
                  borderRadius: 999,
                  background: item.liveMetrics.sent > 0 ? "#dcfce7" : "#f5f5f4",
                  color: item.liveMetrics.sent > 0 ? "#166534" : "#57534e",
                }}
              >
                {item.liveMetrics.sent > 0
                  ? `${item.liveMetrics.sent} inviati · ${item.liveMetrics.uniqueCtaClicked} click`
                  : item.testMetrics.sent > 0
                    ? `Bozza (${item.testMetrics.sent} test)`
                    : "Bozza"}
              </span>
            </button>
          );
        })}
      </div>

      {/* Funnel Visivo Interattivo Passo-Dopo-Passo */}
      <div
        style={{
          background: "#ffffff",
          border: "1px solid #e6dfd4",
          borderRadius: 18,
          padding: "1.25rem",
          marginBottom: "1.25rem",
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
              📊 Come sta andando l&apos;email — {activeCampaign?.name}
            </div>
            <div style={{ fontSize: "0.78rem", color: "#6a645d", marginTop: "0.18rem" }}>
              Clicca su qualsiasi riquadro qui sotto per vedere subito <strong>nomi, email e orari esatti</strong> di chi ha aperto o cliccato.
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
                color: metricsScope === "live" ? "#f5c278" : "#514d48",
                fontWeight: 700,
                fontSize: "0.78rem",
                cursor: "pointer",
                fontFamily: "inherit",
              }}
            >
              🚀 Clienti Ecosistema ({detail?.liveMetrics.totalRecipients || 0})
            </button>
            <button
              type="button"
              onClick={() => setMetricsScope("test")}
              style={{
                padding: "0.38rem 0.8rem",
                borderRadius: 7,
                border: "none",
                background: metricsScope === "test" ? "#1e1b18" : "transparent",
                color: metricsScope === "test" ? "#f5c278" : "#514d48",
                fontWeight: 700,
                fontSize: "0.78rem",
                cursor: "pointer",
                fontFamily: "inherit",
              }}
            >
              🧪 Invii di Prova ({detail?.testMetrics.totalRecipients || 0})
            </button>
          </div>
        </div>

        {/* 4 Step Visuali Cliccabili: Inviate → Arrivate → Lette → Click Eventbrite */}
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
              pct: displayMetrics.totalRecipients > 0 ? Math.round((displayMetrics.sent / displayMetrics.totalRecipients) * 100) : 0,
              barPct: displayMetrics.totalRecipients > 0 ? Math.min(100, Math.round((displayMetrics.sent / displayMetrics.totalRecipients) * 100)) : 0,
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
              title: "Click biglietto Eventbrite",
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
            const isSelected = activeTab === "tracking" && trackingFilter === card.filter;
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
                  border: isSelected ? `2px solid ${card.activeBorder}` : `1.5px solid ${card.border}`,
                  cursor: "pointer",
                  fontFamily: "inherit",
                  display: "flex",
                  flexDirection: "column",
                  gap: "0.42rem",
                  transition: "transform 120ms ease, box-shadow 120ms ease",
                  boxShadow: isSelected ? "0 6px 18px rgba(30,27,24,0.08)" : "none",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.4rem" }}>
                  <span style={{ fontSize: "0.68rem", fontWeight: 800, letterSpacing: "0.08em", color: card.titleColor }}>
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

                <div style={{ fontSize: "2rem", fontWeight: 900, color: card.valueColor, lineHeight: 1.05 }}>
                  {card.value}
                </div>

                {/* Barra progresso visiva */}
                <div style={{ width: "100%", height: 7, borderRadius: 999, background: card.barBg, overflow: "hidden" }}>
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

                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.4rem", marginTop: "0.1rem" }}>
                  <span style={{ fontSize: "0.73rem", color: "#514d48" }}>{card.sub}</span>
                </div>
                <div style={{ fontSize: "0.72rem", fontWeight: 800, color: card.titleColor }}>
                  {card.ctaHint}
                </div>
              </button>
            );
          })}
        </div>

        {/* Fascia compatta Salute Lista + Legenda chiara */}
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
                background: displayMetrics.bounced + displayMetrics.failed + displayMetrics.complained > 0 ? "#fef2f2" : "#faf8f5",
                color: displayMetrics.bounced + displayMetrics.failed + displayMetrics.complained > 0 ? "#991b1b" : "#57534e",
                fontWeight: 700,
                fontSize: "0.75rem",
                cursor: "pointer",
                fontFamily: "inherit",
              }}
            >
              ⚠️ Non consegnate / Errori: {displayMetrics.bounced + displayMetrics.failed + displayMetrics.complained}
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
              🔕 Disiscritti (esclusi in automatico): {displayMetrics.unsubscribed}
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
              color: "#4a433c",
              lineHeight: 1.6,
              display: "grid",
              gap: "0.35rem",
            }}
          >
            <div>
              <strong>✅ Arrivate in casella:</strong> il server di posta del destinatario (Gmail, Libero, iCloud, ecc.) ha confermato la ricezione senza rimbalzi.
            </div>
            <div>
              <strong>👁️ Aperte e lette:</strong> il destinatario ha aperto l&apos;email e caricato le immagini. Se compare la nota <em>Apple Mail Privacy</em>, significa che Apple ha pre-caricato le immagini in background.
            </div>
            <div>
              <strong>🎯 Click biglietto Eventbrite:</strong> dato certo al 100% — indica chi ha cliccato davvero sul pulsante <em>&ldquo;{ctaLabel || "Prenota il tuo posto"}&rdquo;</em> o sulla foto dell&apos;evento per andare su Eventbrite.
            </div>
          </div>
        )}
      </div>

      {/* Tab Navigazione Interna (Monitoraggio in primo piano) */}
      <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", marginBottom: "1.1rem" }}>
        {[
          { key: "tracking", label: `📊 1. Monitoraggio Aperture & Click (${displayBaseRecipients.length})` },
          { key: "dispatch", label: `🚀 2. Test & Invio Clienti (${audience.eligibleCount} pronti)` },
          { key: "compose", label: "🎨 3. Grafica, Testo & Anteprima" },
        ].map((t) => {
          const active = activeTab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => setActiveTab(t.key as any)}
              style={{
                padding: "0.65rem 1.05rem",
                borderRadius: 12,
                border: active ? "1.5px solid #e58c2c" : "1px solid #e2d9cb",
                background: active ? "linear-gradient(90deg, #1e1b18 0%, #312a24 100%)" : "#ffffff",
                color: active ? "#f5c278" : "#514d48",
                fontWeight: 800,
                fontSize: "0.84rem",
                cursor: "pointer",
                fontFamily: "inherit",
              }}
            >
              {t.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: COMPOSIZIONE & ANTEPRIMA GRAFICA */}
      {activeTab === "compose" && (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 420px), 1fr))",
            gap: "1.25rem",
            alignItems: "start",
          }}
        >
          {/* Colonna Sinistra: Editor */}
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
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
              <h2 style={{ margin: 0, fontSize: "1rem", color: "#1e1b18" }}>
                ✏️ Contenuto &amp; Stile Email
              </h2>
              <div style={{ display: "inline-flex", background: "#f4efe7", borderRadius: 8, padding: 2, gap: 2 }}>
                <button
                  type="button"
                  onClick={() => setTemplateStyle("gala_dark_gold")}
                  style={{
                    padding: "0.3rem 0.65rem",
                    borderRadius: 6,
                    border: "none",
                    background: templateStyle === "gala_dark_gold" ? "#1e1b18" : "transparent",
                    color: templateStyle === "gala_dark_gold" ? "#f5c278" : "#514d48",
                    fontSize: "0.74rem",
                    fontWeight: 700,
                    cursor: "pointer",
                  }}
                >
                  🌙 Sera di Gala
                </button>
                <button
                  type="button"
                  onClick={() => setTemplateStyle("editorial_light")}
                  style={{
                    padding: "0.3rem 0.65rem",
                    borderRadius: 6,
                    border: "none",
                    background: templateStyle === "editorial_light" ? "#1e1b18" : "transparent",
                    color: templateStyle === "editorial_light" ? "#f5c278" : "#514d48",
                    fontSize: "0.74rem",
                    fontWeight: 700,
                    cursor: "pointer",
                  }}
                >
                  ☀️ Crema Caldo Chiaro
                </button>
              </div>
            </div>

            <label style={labelStyle}>
              Titolo Evento (in testata email)
              <input value={name} onChange={(e) => setName(e.target.value)} style={inputStyle} />
            </label>

            <label style={labelStyle}>
              Oggetto Email (Inbox cliente)
              <input value={subject} onChange={(e) => setSubject(e.target.value)} style={inputStyle} />
            </label>

            <label style={labelStyle}>
              Testo di Anteprima (Preheader Inbox)
              <input value={previewText} onChange={(e) => setPreviewText(e.target.value)} style={inputStyle} />
            </label>

            <label style={labelStyle}>
              URL Foto Evento (già caricata in HD)
              <input value={heroImageUrl} onChange={(e) => setHeroImageUrl(e.target.value)} style={inputStyle} />
            </label>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.7rem" }}>
              <label style={labelStyle}>
                Quando (Data e Ora)
                <input value={eventDateLabel} onChange={(e) => setEventDateLabel(e.target.value)} style={inputStyle} />
              </label>
              <label style={labelStyle}>
                Dove (Location)
                <input value={eventLocationLabel} onChange={(e) => setEventLocationLabel(e.target.value)} style={inputStyle} />
              </label>
            </div>

            <label style={labelStyle}>
              Evidenza Programma / Serata
              <input value={eventHighlightLabel} onChange={(e) => setEventHighlightLabel(e.target.value)} style={inputStyle} />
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

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1.5fr", gap: "0.7rem" }}>
              <label style={labelStyle}>
                Testo Bottone CTA
                <input value={ctaLabel} onChange={(e) => setCtaLabel(e.target.value)} style={inputStyle} />
              </label>
              <label style={labelStyle}>
                Link Eventbrite CTA (tracciato automaticamente)
                <input value={ctaUrl} onChange={(e) => setCtaUrl(e.target.value)} style={inputStyle} />
              </label>
            </div>

            <div style={{ display: "flex", gap: "0.6rem", flexWrap: "wrap", alignItems: "center", paddingTop: "0.35rem" }}>
              <button
                type="button"
                onClick={handleSaveCampaign}
                disabled={saving}
                style={{
                  padding: "0.68rem 1.2rem",
                  borderRadius: 10,
                  border: "none",
                  background: "#1e1b18",
                  color: "#f5c278",
                  fontWeight: 800,
                  fontSize: "0.85rem",
                  cursor: saving ? "wait" : "pointer",
                  fontFamily: "inherit",
                }}
              >
                {saving ? "⏳ Salvataggio..." : "💾 Salva Modifiche Campagna"}
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("dispatch")}
                style={{
                  padding: "0.68rem 1.2rem",
                  borderRadius: 10,
                  border: "none",
                  background: "#e58c2c",
                  color: "#ffffff",
                  fontWeight: 800,
                  fontSize: "0.85rem",
                  cursor: "pointer",
                  fontFamily: "inherit",
                }}
              >
                Vai a Test &amp; Invio &rarr;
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
                  border: saveMessage.startsWith("⚠️") ? "1px solid #fecaca" : "1px solid #bbf7d0",
                }}
              >
                {saveMessage}
              </div>
            )}
          </div>

          {/* Colonna Destra: Anteprima Reale Desktop / Mobile */}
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
              <span style={{ fontSize: "0.76rem", fontWeight: 800, color: "#1e1b18", textTransform: "uppercase" }}>
                👁️ Anteprima Email Ricevuta dal Cliente
              </span>
              <div style={{ display: "inline-flex", background: "#ffffff", border: "1px solid #dcd5c9", borderRadius: 8, padding: 2, gap: 2 }}>
                <button
                  type="button"
                  onClick={() => setViewport("desktop")}
                  style={{
                    padding: "0.3rem 0.65rem",
                    borderRadius: 6,
                    border: "none",
                    background: viewport === "desktop" ? "#1e1b18" : "transparent",
                    color: viewport === "desktop" ? "#f5c278" : "#514d48",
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
                    color: viewport === "mobile" ? "#f5c278" : "#514d48",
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
                color: "#514d48",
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
                  background: "#141210",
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

      {/* TAB 2: INVIO TEST & INVIO CLIENTI ECOSISTEMA */}
      {activeTab === "dispatch" && (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 420px), 1fr))",
            gap: "1.25rem",
            alignItems: "start",
          }}
        >
          {/* Card A: Invio Email di Prova */}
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
                STEP 1 · COLLAUDO SICURO
              </span>
              <h2 style={{ margin: "0.2rem 0 0.25rem 0", fontSize: "1.1rem", color: "#1e1b18" }}>
                🧪 Invia Email di Prova (Tracciata Live)
              </h2>
              <p style={{ margin: 0, fontSize: "0.82rem", color: "#6a645d" }}>
                Invia prima una prova reale con tracciamento attivo (consegna, apertura e click Eventbrite).
                Gli invii di prova restano separati dalle statistiche dei clienti.
              </p>
            </div>

            <label style={labelStyle}>
              Email di prova (puoi separare fino a 5 indirizzi con virgola)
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
                Mario (sviluppo@creativiastudio.com)
              </button>
              <button
                type="button"
                onClick={() => setTestEmails("ing.roberto.sola@gmail.com")}
                style={chipBtnStyle}
              >
                Roberto Sola (ing.roberto.sola@gmail.com)
              </button>
              <button
                type="button"
                onClick={() => setTestEmails("sviluppo@creativiastudio.com, ing.roberto.sola@gmail.com")}
                style={chipBtnStyle}
              >
                Entrambi (Mario + Roberto)
              </button>
            </div>

            <label style={labelStyle}>
              Nome saluto di prova (opzionale, lascia vuoto per nessun saluto personalizzato)
              <input
                type="text"
                value={testRecipientName}
                onChange={(e) => setTestRecipientName(e.target.value)}
                placeholder="es. Mario"
                style={inputStyle}
              />
            </label>

            <button
              type="button"
              onClick={handleSendTest}
              disabled={sendingTest}
              style={{
                padding: "0.75rem 1.2rem",
                borderRadius: 11,
                border: "none",
                background: sendingTest ? "#94a3b8" : "#1e40af",
                color: "#ffffff",
                fontWeight: 800,
                fontSize: "0.88rem",
                cursor: sendingTest ? "wait" : "pointer",
                fontFamily: "inherit",
              }}
            >
              {sendingTest ? "⏳ Invio prova in corso..." : "🧪 Invia Email di Prova Adesso"}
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
                  border: testFeedback.startsWith("⚠️") ? "1px solid #fecaca" : "1px solid #bfdbfe",
                }}
              >
                {testFeedback}
              </div>
            )}
          </div>

          {/* Card B: Invio Reale ai Clienti dell'Ecosistema TDA */}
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
              <span style={{ fontSize: "0.72rem", fontWeight: 800, color: "#c46f18", textTransform: "uppercase" }}>
                STEP 2 · INVIO UFFICIALE AI CLIENTI
              </span>
              <h2 style={{ margin: "0.2rem 0 0.25rem 0", fontSize: "1.1rem", color: "#1e1b18" }}>
                🚀 Invia ai Clienti dell&apos;Ecosistema TDA
              </h2>
              <p style={{ margin: 0, fontSize: "0.82rem", color: "#6a645d" }}>
                Attinge direttamente dalla rubrica Clienti dell&apos;Ecosistema (esclusi automaticamente contatti
                demo, duplicati, disiscritti, bounce e chi ha già ricevuto questa campagna).
              </p>
            </div>

            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(3, 1fr)",
                gap: "0.55rem",
              }}
            >
              <div style={{ padding: "0.65rem", borderRadius: 10, background: "#faf8f5", border: "1px solid #e6dfd4" }}>
                <div style={{ fontSize: "0.7rem", color: "#6a645d", fontWeight: 700 }}>Email Uniche CRM</div>
                <div style={{ fontSize: "1.35rem", fontWeight: 900, color: "#1e1b18" }}>
                  {audience.totalRawWithEmail}
                </div>
              </div>
              <div style={{ padding: "0.65rem", borderRadius: 10, background: "#f0fdf4", border: "1px solid #bbf7d0" }}>
                <div style={{ fontSize: "0.7rem", color: "#166534", fontWeight: 700 }}>Pronti all&apos;invio</div>
                <div style={{ fontSize: "1.35rem", fontWeight: 900, color: "#14532d" }}>
                  {eligibleSelectedAudience.length}
                </div>
              </div>
              <div style={{ padding: "0.65rem", borderRadius: 10, background: "#fef2f2", border: "1px solid #fecaca" }}>
                <div style={{ fontSize: "0.7rem", color: "#991b1b", fontWeight: 700 }}>Esclusi / Già inviati</div>
                <div style={{ fontSize: "1.35rem", fontWeight: 900, color: "#7f1d1d" }}>
                  {audience.unsubscribedCount + audience.suppressedCount + audience.alreadySentCount}
                </div>
              </div>
            </div>

            <label style={labelStyle}>
              Segmento destinatari dall&apos;Ecosistema
              <select
                value={selectedTag}
                onChange={(e) => setSelectedTag(e.target.value)}
                style={inputStyle}
              >
                <option value="ALL">
                  Tutti i clienti dell&apos;Ecosistema con email ({audience.eligibleCount} idonei)
                </option>
                {audience.availableTags.slice(0, 15).map((t) => (
                  <option key={t.tag} value={t.tag}>
                    Tag: {t.tag} ({t.count} contatti)
                  </option>
                ))}
              </select>
            </label>

            <div>
              <button
                type="button"
                onClick={() => setShowAudienceList((v) => !v)}
                style={{
                  background: "transparent",
                  border: "none",
                  color: "#c46f18",
                  fontWeight: 700,
                  fontSize: "0.8rem",
                  cursor: "pointer",
                  padding: 0,
                  textDecoration: "underline",
                }}
              >
                {showAudienceList
                  ? "Nascondi elenco destinatari"
                  : `Visualizza elenco dei ${filteredAudienceContacts.length} contatti filtrati`}
              </button>

              {showAudienceList && (
                <div style={{ marginTop: "0.6rem" }}>
                  <input
                    type="text"
                    value={audienceSearch}
                    onChange={(e) => setAudienceSearch(e.target.value)}
                    placeholder="Cerca per nome o email..."
                    style={{ ...inputStyle, marginBottom: "0.5rem" }}
                  />
                  <div
                    style={{
                      maxHeight: 230,
                      overflowY: "auto",
                      border: "1px solid #e6dfd4",
                      borderRadius: 10,
                      background: "#faf8f5",
                    }}
                  >
                    {filteredAudienceContacts.slice(0, 150).map((c) => (
                      <div
                        key={c.email}
                        style={{
                          padding: "0.45rem 0.7rem",
                          borderBottom: "1px solid #eee8de",
                          fontSize: "0.78rem",
                          display: "flex",
                          justifyContent: "space-between",
                          gap: "0.5rem",
                        }}
                      >
                        <div>
                          <strong>{c.name || "Ospite TDA"}</strong>{" "}
                          <span style={{ color: "#6a645d" }}>&lt;{c.email}&gt;</span>
                        </div>
                        <span
                          style={{
                            fontSize: "0.7rem",
                            fontWeight: 700,
                            color: c.isUnsubscribed || c.isSuppressed
                              ? "#991b1b"
                              : c.alreadySentInCampaign
                                ? "#1e40af"
                                : "#166534",
                          }}
                        >
                          {c.isUnsubscribed
                            ? "Disiscritto"
                            : c.isSuppressed
                              ? "Bounce/Bloccato"
                              : c.alreadySentInCampaign
                                ? "Già inviata"
                                : "Pronto"}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div
              style={{
                padding: "0.85rem",
                borderRadius: 12,
                background: "#fff7ed",
                border: "1px solid #fed7aa",
                display: "flex",
                flexDirection: "column",
                gap: "0.6rem",
              }}
            >
              <div style={{ fontSize: "0.8rem", fontWeight: 700, color: "#9a3412" }}>
                🔒 Doppia conferma anti-errore: prima di inviare a{" "}
                <strong>{eligibleSelectedAudience.length} clienti reali</strong>, scrivi{" "}
                <code>INVIA</code> qui sotto.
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
                onClick={handleSendLiveEcosystem}
                disabled={
                  sendingLive ||
                  confirmPhrase.trim().toUpperCase() !== "INVIA" ||
                  eligibleSelectedAudience.length === 0
                }
                style={{
                  padding: "0.78rem 1.2rem",
                  borderRadius: 11,
                  border: "none",
                  background:
                    sendingLive ||
                    confirmPhrase.trim().toUpperCase() !== "INVIA" ||
                    eligibleSelectedAudience.length === 0
                      ? "#d6cfc4"
                      : "#e58c2c",
                  color: "#ffffff",
                  fontWeight: 800,
                  fontSize: "0.9rem",
                  cursor:
                    sendingLive ||
                    confirmPhrase.trim().toUpperCase() !== "INVIA" ||
                    eligibleSelectedAudience.length === 0
                      ? "not-allowed"
                      : "pointer",
                  fontFamily: "inherit",
                }}
              >
                {sendingLive
                  ? `⏳ ${liveProgressText || "Invio in corso..."}`
                  : `🚀 Invia Campagna a ${eligibleSelectedAudience.length} Clienti Ecosistema`}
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
                  border: liveFeedback.startsWith("⚠️") ? "1px solid #fecaca" : "1px solid #bbf7d0",
                }}
              >
                {liveFeedback}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 1: MONITORAGGIO NOMINATIVO SUPER-INTUITIVO & TIMELINE LIVE */}
      {activeTab === "tracking" && (
        <div style={{ display: "grid", gap: "1.25rem" }}>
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
                  👥 Chi ha ricevuto, aperto e cliccato ({metricsScope === "live" ? "Clienti Ecosistema" : "Invii di Prova"})
                </h2>
                {metricsScope === "test" && hasDuplicateEmailsInScope && (
                  <div style={{ fontSize: "0.75rem", color: "#6a645d", marginTop: "0.2rem" }}>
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
                      {latestOnlyPerEmail ? `Mostra tutti i ${scopedRecipients.length} invii` : "Raggruppa all'ultimo invio"}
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

            {/* Filtri rapidi in italiano semplice */}
            <div style={{ display: "flex", gap: "0.45rem", flexWrap: "wrap", marginBottom: "1rem" }}>
              {[
                { id: "all", label: `Tutti (${trackingCounts.all})` },
                { id: "clicked", label: `🎯 Hanno cliccato Eventbrite (${trackingCounts.clicked})` },
                { id: "opened_only", label: `👁️ Letta ma non cliccata (${trackingCounts.openedOnly})` },
                { id: "unopened", label: `📬 Ricevuta, non ancora aperta (${trackingCounts.unopened})` },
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
                      color: active ? "#9a3412" : "#4a433c",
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
                  color: "#6a645d",
                  background: "#faf8f5",
                  borderRadius: 12,
                  fontSize: "0.86rem",
                }}
              >
                Nessun destinatario corrisponde a questo filtro ({metricsScope === "live" ? "Clienti Ecosistema" : "Invii di Prova"}).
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
                        border: isClicked ? "1.5px solid #d8b4fe" : isOpened ? "1px solid #bfdbfe" : "1px solid #eae4da",
                        background: isClicked ? "#fdfaff" : "#ffffff",
                        display: "grid",
                        gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 270px), 1fr))",
                        gap: "0.85rem",
                        alignItems: "center",
                      }}
                    >
                      {/* Colonna Persona */}
                      <div style={{ minWidth: 0 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: "0.45rem", flexWrap: "wrap" }}>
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
                        <div style={{ fontSize: "0.78rem", color: "#5f554b", marginTop: "0.15rem", overflowWrap: "anywhere", wordBreak: "break-word" }}>
                          {r.email}
                        </div>
                        {r.bounce_reason && (
                          <div style={{ fontSize: "0.72rem", color: "#991b1b", marginTop: "0.2rem", fontWeight: 600 }}>
                            ⚠️ {r.bounce_reason}
                          </div>
                        )}
                        {r.proxy_open_only && isOpened && (
                          <div style={{ fontSize: "0.7rem", color: "#57534e", marginTop: "0.2rem" }}>
                            ℹ️ Apertura rilevata tramite Apple Mail Privacy
                          </div>
                        )}
                      </div>

                      {/* Colonna Percorso Visivo 4 Step: Inviata → Ricevuta → Letta → Click Biglietto */}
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
                          <div style={{ fontSize: "0.71rem", fontWeight: 800, color: isSent ? "#854d0e" : "#57534e" }}>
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
                            background: isFailed ? "#fef2f2" : isDelivered ? "#f0fdf4" : "#f5f5f4",
                            border: isFailed ? "1px solid #fca5a5" : isDelivered ? "1px solid #86efac" : "1px solid #e7e5e4",
                          }}
                        >
                          <div
                            style={{
                              fontSize: "0.71rem",
                              fontWeight: 800,
                              color: isFailed ? "#991b1b" : isDelivered ? "#166534" : "#57534e",
                            }}
                          >
                            {isFailed ? "✕ 2. Errore" : isDelivered ? "✓ 2. Ricevuta" : "○ 2. Ricevuta"}
                          </div>
                          <div style={{ fontSize: "0.7rem", color: isFailed ? "#991b1b" : isDelivered ? "#166534" : "#57534e", marginTop: 2 }}>
                            {isFailed ? r.status : isDelivered ? formatTimeShortIt(r.delivered_at) : "In attesa"}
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
                          <div style={{ fontSize: "0.71rem", fontWeight: 800, color: isOpened ? "#1e40af" : "#57534e" }}>
                            {isOpened ? `👁️ 3. Letta (${Math.max(1, r.open_count)}×)` : "○ 3. Non aperta"}
                          </div>
                          <div style={{ fontSize: "0.7rem", color: isOpened ? "#1e40af" : "#57534e", marginTop: 2 }}>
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
                          <div style={{ fontSize: "0.71rem", fontWeight: 800, color: isClicked ? "#6b21a8" : "#57534e" }}>
                            {isClicked
                              ? `🎯 4. Cliccato (${Math.max(1, r.cta_click_count)}×)`
                              : "○ 4. Biglietto"}
                          </div>
                          <div style={{ fontSize: "0.7rem", color: isClicked ? "#6b21a8" : "#57534e", marginTop: 2 }}>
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

          {/* Feed Eventi Cronologici Umani in Tempo Reale (filtrato per scope Live/Test) */}
          <div
            style={{
              background: "#ffffff",
              border: "1px solid #e6dfd4",
              borderRadius: 16,
              padding: "1.2rem",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem", marginBottom: "0.8rem" }}>
              <h3 style={{ margin: 0, fontSize: "0.96rem", color: "#1e1b18" }}>
                ⚡ Attività in diretta ({metricsScope === "live" ? "Clienti Ecosistema" : "Invii di Prova"})
              </h3>
              <span style={{ fontSize: "0.74rem", color: "#6a645d" }}>
                {scopedCleanEvents.length} azioni recenti registrate
              </span>
            </div>
            {scopedCleanEvents.length === 0 ? (
              <div style={{ fontSize: "0.84rem", color: "#6a645d", padding: "0.9rem", background: "#faf8f5", borderRadius: 10 }}>
                Nessuna azione registrata in questa vista. Appena qualcuno riceve, apre o clicca il biglietto Eventbrite, compare qui in diretta.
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
                      <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap", color: "#1e1b18", minWidth: 0 }}>
                        <span style={{ fontSize: "0.95rem" }}>{human.icon}</span>
                        <strong style={{ overflowWrap: "anywhere", wordBreak: "break-word" }}>{ev.email}</strong>
                        <span style={{ color: human.color, fontWeight: 700 }}>{human.actionText}</span>
                      </div>
                      <span style={{ color: "#5f554b", fontSize: "0.74rem", whiteSpace: "nowrap", fontWeight: 600 }}>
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
  color: "#514d48",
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
  color: "#514d48",
  fontSize: "0.74rem",
  fontWeight: 700,
  cursor: "pointer",
  fontFamily: "inherit",
};
