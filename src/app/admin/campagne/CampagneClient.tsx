"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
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
  if ((rec.cta_click_count || 0) > 0 || rec.status === "clicked") {
    return {
      label: `🖱️ Clic CTA (${rec.cta_click_count || rec.click_count || 1}×)`,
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
  if (rec.status === "bounced") {
    return {
      label: "⚠️ Rimbalzata",
      bg: "#fee2e2",
      color: "#991b1b",
      border: "#fca5a5",
    };
  }
  if (rec.status === "complained") {
    return {
      label: "🚫 Reclamo Spam",
      bg: "#fee2e2",
      color: "#991b1b",
      border: "#fca5a5",
    };
  }
  return {
    label: "❌ Errore invio",
    bg: "#fee2e2",
    color: "#991b1b",
    border: "#fca5a5",
  };
}

function getEventBadge(ev: EmailCampaignEventRow): { label: string; color: string; bg: string } {
  switch (ev.event_type) {
    case "click":
      return {
        label: ev.is_cta ? "🖱️ Click CTA Eventbrite" : "🔗 Click link",
        color: "#6b21a8",
        bg: "#f3e8ff",
      };
    case "open":
      return {
        label: ev.is_proxy_prefetch ? "👁️ Apertura (Privacy Proxy)" : "👁️ Email Aperta / Letta",
        color: "#1e40af",
        bg: "#dbeafe",
      };
    case "delivery":
      return { label: "✅ Consegnata in casella", color: "#166534", bg: "#dcfce7" };
    case "send":
      return { label: "📤 Spedita", color: "#854d0e", bg: "#fef9c3" };
    case "unsubscribe":
      return { label: "🔕 Disiscrizione GDPR", color: "#57534e", bg: "#f5f5f4" };
    case "bounce":
      return { label: "⚠️ Bounce", color: "#991b1b", bg: "#fee2e2" };
    case "complaint":
      return { label: "🚫 Reclamo Spam", color: "#991b1b", bg: "#fee2e2" };
    default:
      return { label: ev.event_type, color: "#57534e", bg: "#f5f5f4" };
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

  const [activeTab, setActiveTab] = useState<"compose" | "dispatch" | "tracking">("compose");
  const [metricsScope, setMetricsScope] = useState<"live" | "test">(() =>
    (initialDetail?.liveMetrics.totalRecipients || 0) > 0 ? "live" : "test"
  );
  const [viewport, setViewport] = useState<"desktop" | "mobile">("desktop");
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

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
    "all" | "clicked" | "opened" | "delivered" | "sent" | "issues" | "unsubscribed"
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
      setRefreshing(true);
      try {
        const [detailRes, listRes] = await Promise.all([
          fetch(`/api/admin/campagne/${encodeURIComponent(targetId)}`, { cache: "no-store" }),
          fetch("/api/admin/campagne", { cache: "no-store" }),
        ]);
        if (detailRes.ok) {
          const data = await detailRes.json();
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
          if (Array.isArray(listData.campaigns)) setCampaigns(listData.campaigns);
        }
      } finally {
        setRefreshing(false);
      }
    },
    [activeCampaign?.id, syncEditorFromCampaign]
  );

  useEffect(() => {
    if (!autoRefresh || !activeCampaign?.id) return;
    const timer = setInterval(() => {
      refreshCampaignDetail(activeCampaign.id, false);
    }, 15_000);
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

  const filteredRecipients = useMemo(() => {
    const q = trackingQuery.trim().toLowerCase();
    return scopedRecipients.filter((r) => {
      if (q) {
        const hay = `${r.recipient_name || ""} ${r.email || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (trackingFilter === "clicked") {
        return (r.cta_click_count || 0) > 0 || (r.click_count || 0) > 0 || r.status === "clicked";
      }
      if (trackingFilter === "opened") {
        return Boolean(r.first_opened_at) || (r.open_count || 0) > 0 || r.status === "opened" || r.status === "clicked";
      }
      if (trackingFilter === "delivered") {
        return Boolean(r.delivered_at) || r.status === "delivered" || r.status === "opened" || r.status === "clicked";
      }
      if (trackingFilter === "sent") {
        return r.status === "sent";
      }
      if (trackingFilter === "issues") {
        return r.status === "bounced" || r.status === "complained" || r.status === "failed" || r.status === "rejected";
      }
      if (trackingFilter === "unsubscribed") {
        return Boolean(r.unsubscribed_at) || r.status === "unsubscribed";
      }
      return true;
    });
  }, [scopedRecipients, trackingFilter, trackingQuery]);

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
            {autoRefresh ? "📡 Auto-aggiornamento 15s ON" : "📡 Auto-aggiornamento OFF"}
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

      {/* KPI Funnel Tracciamento Live */}
      <div
        style={{
          background: "#ffffff",
          border: "1px solid #e6dfd4",
          borderRadius: 16,
          padding: "1.15rem",
          marginBottom: "1.25rem",
          boxShadow: "0 4px 18px rgba(30,27,24,0.04)",
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: "0.75rem",
            flexWrap: "wrap",
            marginBottom: "0.9rem",
          }}
        >
          <div>
            <div style={{ fontSize: "0.95rem", fontWeight: 800, color: "#1e1b18" }}>
              📊 Funnel Tracciamento in Tempo Reale — {activeCampaign?.name}
            </div>
            <div style={{ fontSize: "0.76rem", color: "#6a645d", marginTop: "0.15rem" }}>
              Mittente: <strong>{sesConfig.from}</strong> · Disiscrizione 1-click attiva · Tracking consegne, aperture e click Eventbrite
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
                padding: "0.35rem 0.75rem",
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
                padding: "0.35rem 0.75rem",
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

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(175px, 1fr))",
            gap: "0.75rem",
          }}
        >
          <div style={{ padding: "0.9rem 1rem", borderRadius: 12, background: "#fefce8", border: "1px solid #fde047" }}>
            <div style={{ fontSize: "0.72rem", fontWeight: 800, color: "#854d0e", textTransform: "uppercase" }}>
              📤 Inviate
            </div>
            <div style={{ fontSize: "1.75rem", fontWeight: 900, color: "#1e1b18", marginTop: "0.2rem" }}>
              {activeMetrics.sent}
            </div>
            <div style={{ fontSize: "0.74rem", color: "#713f12" }}>
              su {activeMetrics.totalRecipients} destinatari
            </div>
          </div>

          <div style={{ padding: "0.9rem 1rem", borderRadius: 12, background: "#f0fdf4", border: "1px solid #86efac" }}>
            <div style={{ fontSize: "0.72rem", fontWeight: 800, color: "#166534", textTransform: "uppercase" }}>
              ✅ Ricevute / Consegnate
            </div>
            <div style={{ fontSize: "1.75rem", fontWeight: 900, color: "#14532d", marginTop: "0.2rem" }}>
              {activeMetrics.delivered}{" "}
              <span style={{ fontSize: "0.9rem", fontWeight: 700 }}>
                ({activeMetrics.deliveryRatePct}%)
              </span>
            </div>
            <div style={{ fontSize: "0.74rem", color: "#166534" }}>
              Conferma server destinatario
            </div>
          </div>

          <div style={{ padding: "0.9rem 1rem", borderRadius: 12, background: "#eff6ff", border: "1px solid #93c5fd" }}>
            <div style={{ fontSize: "0.72rem", fontWeight: 800, color: "#1e40af", textTransform: "uppercase" }}>
              👁️ Aperte / Lette
            </div>
            <div style={{ fontSize: "1.75rem", fontWeight: 900, color: "#1e3a8a", marginTop: "0.2rem" }}>
              {activeMetrics.uniqueOpened}{" "}
              <span style={{ fontSize: "0.9rem", fontWeight: 700 }}>
                ({activeMetrics.openRatePct}%)
              </span>
            </div>
            <div style={{ fontSize: "0.74rem", color: "#1d4ed8" }}>
              {activeMetrics.totalOpens} aperture totali
              {activeMetrics.proxyOnlyOpens > 0
                ? ` · ${activeMetrics.proxyOnlyOpens} proxy Apple`
                : ""}
            </div>
          </div>

          <div style={{ padding: "0.9rem 1rem", borderRadius: 12, background: "#faf5ff", border: "1.5px solid #c084fc" }}>
            <div style={{ fontSize: "0.72rem", fontWeight: 800, color: "#6b21a8", textTransform: "uppercase" }}>
              🖱️ Click CTA Eventbrite
            </div>
            <div style={{ fontSize: "1.75rem", fontWeight: 900, color: "#581c87", marginTop: "0.2rem" }}>
              {activeMetrics.uniqueCtaClicked}{" "}
              <span style={{ fontSize: "0.9rem", fontWeight: 700 }}>
                ({activeMetrics.ctaClickRatePct}%)
              </span>
            </div>
            <div style={{ fontSize: "0.74rem", color: "#7e22ce" }}>
              {activeMetrics.totalCtaClicks} click totali · CTOR {activeMetrics.ctaClickToOpenRatePct}%
            </div>
          </div>

          <div style={{ padding: "0.9rem 1rem", borderRadius: 12, background: "#fef2f2", border: "1px solid #fca5a5" }}>
            <div style={{ fontSize: "0.72rem", fontWeight: 800, color: "#991b1b", textTransform: "uppercase" }}>
              ⚠️ Bounce / Errori
            </div>
            <div style={{ fontSize: "1.75rem", fontWeight: 900, color: "#7f1d1d", marginTop: "0.2rem" }}>
              {activeMetrics.bounced + activeMetrics.failed + activeMetrics.complained}
            </div>
            <div style={{ fontSize: "0.74rem", color: "#991b1b" }}>
              {activeMetrics.bounced} bounce · {activeMetrics.complained} spam
            </div>
          </div>

          <div style={{ padding: "0.9rem 1rem", borderRadius: 12, background: "#f5f5f4", border: "1px solid #d6d3d1" }}>
            <div style={{ fontSize: "0.72rem", fontWeight: 800, color: "#57534e", textTransform: "uppercase" }}>
              🔕 Disiscritti
            </div>
            <div style={{ fontSize: "1.75rem", fontWeight: 900, color: "#292524", marginTop: "0.2rem" }}>
              {activeMetrics.unsubscribed}
            </div>
            <div style={{ fontSize: "0.74rem", color: "#57534e" }}>
              Esclusi automaticamente
            </div>
          </div>
        </div>
      </div>

      {/* Tab Navigazione Interna */}
      <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", marginBottom: "1.1rem" }}>
        {[
          { key: "compose", label: "🎨 1. Grafica, Testo & Anteprima" },
          { key: "dispatch", label: `🚀 2. Test & Invio Clienti Ecosistema (${audience.eligibleCount} pronti)` },
          { key: "tracking", label: `📡 3. Registro Nominativo & Eventi Live (${scopedRecipients.length})` },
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

      {/* TAB 3: REGISTRO NOMINATIVO & TIMELINE LIVE */}
      {activeTab === "tracking" && (
        <div style={{ display: "grid", gap: "1.25rem" }}>
          <div
            style={{
              background: "#ffffff",
              border: "1px solid #e6dfd4",
              borderRadius: 16,
              padding: "1.15rem",
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: "0.75rem",
                flexWrap: "wrap",
                marginBottom: "0.9rem",
              }}
            >
              <div style={{ display: "flex", gap: "0.4rem", flexWrap: "wrap" }}>
                {[
                  { id: "all", label: `Tutti (${scopedRecipients.length})` },
                  { id: "clicked", label: `🖱️ Cliccati CTA (${activeMetrics.uniqueCtaClicked})` },
                  { id: "opened", label: `👁️ Aperti (${activeMetrics.uniqueOpened})` },
                  { id: "delivered", label: `✅ Consegnati (${activeMetrics.delivered})` },
                  { id: "issues", label: `⚠️ Bounce/Errori (${activeMetrics.bounced + activeMetrics.failed})` },
                  { id: "unsubscribed", label: `🔕 Disiscritti (${activeMetrics.unsubscribed})` },
                ].map((f) => {
                  const active = trackingFilter === f.id;
                  return (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setTrackingFilter(f.id as any)}
                      style={{
                        padding: "0.38rem 0.72rem",
                        borderRadius: 999,
                        border: active ? "1.5px solid #e58c2c" : "1px solid #e2d9cb",
                        background: active ? "#fff7ed" : "#faf8f5",
                        color: active ? "#9a3412" : "#514d48",
                        fontWeight: 700,
                        fontSize: "0.76rem",
                        cursor: "pointer",
                      }}
                    >
                      {f.label}
                    </button>
                  );
                })}
              </div>

              <div style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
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
                  }}
                >
                  ⬇️ Esporta CSV
                </button>
              </div>
            </div>

            {filteredRecipients.length === 0 ? (
              <div
                style={{
                  padding: "1.6rem",
                  textAlign: "center",
                  color: "#6a645d",
                  background: "#faf8f5",
                  borderRadius: 12,
                  fontSize: "0.86rem",
                }}
              >
                Nessun invio registrato in questa vista ({metricsScope === "live" ? "Clienti Ecosistema" : "Test"}).
              </div>
            ) : (
              <div style={{ overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.82rem" }}>
                  <thead>
                    <tr style={{ borderBottom: "2px solid #ece5da", textAlign: "left", color: "#6a645d", fontSize: "0.74rem", textTransform: "uppercase" }}>
                      <th style={{ padding: "0.6rem 0.5rem" }}>Destinatario</th>
                      <th style={{ padding: "0.6rem 0.5rem" }}>Stato</th>
                      <th style={{ padding: "0.6rem 0.5rem" }}>Invio</th>
                      <th style={{ padding: "0.6rem 0.5rem" }}>Consegna</th>
                      <th style={{ padding: "0.6rem 0.5rem" }}>Aperture / Letture</th>
                      <th style={{ padding: "0.6rem 0.5rem" }}>Click CTA Eventbrite</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredRecipients.map((r) => {
                      const badge = getRecipientBadge(r);
                      return (
                        <tr key={r.id} style={{ borderBottom: "1px solid #f1ece4" }}>
                          <td style={{ padding: "0.68rem 0.5rem" }}>
                            <div style={{ fontWeight: 700, color: "#1e1b18" }}>
                              {r.client_id ? (
                                <Link
                                  href={`/admin/clienti/${r.client_id}`}
                                  style={{ color: "#1e1b18", textDecoration: "underline" }}
                                >
                                  {r.recipient_name || "Cliente CRM"}
                                </Link>
                              ) : (
                                r.recipient_name || (r.is_test ? "Destinatario Test" : "Ospite TDA")
                              )}
                            </div>
                            <div style={{ fontSize: "0.76rem", color: "#6a645d" }}>{r.email}</div>
                          </td>
                          <td style={{ padding: "0.68rem 0.5rem" }}>
                            <span
                              style={{
                                display: "inline-block",
                                padding: "0.2rem 0.58rem",
                                borderRadius: 999,
                                background: badge.bg,
                                color: badge.color,
                                border: `1px solid ${badge.border}`,
                                fontWeight: 800,
                                fontSize: "0.72rem",
                                whiteSpace: "nowrap",
                              }}
                            >
                              {badge.label}
                            </span>
                            {r.bounce_reason && (
                              <div style={{ fontSize: "0.7rem", color: "#991b1b", marginTop: 2 }}>
                                {r.bounce_reason}
                              </div>
                            )}
                          </td>
                          <td style={{ padding: "0.68rem 0.5rem", whiteSpace: "nowrap", color: "#514d48" }}>
                            {formatDateTimeIt(r.sent_at)}
                          </td>
                          <td style={{ padding: "0.68rem 0.5rem", whiteSpace: "nowrap", color: "#166534", fontWeight: 600 }}>
                            {formatDateTimeIt(r.delivered_at)}
                          </td>
                          <td style={{ padding: "0.68rem 0.5rem" }}>
                            {r.open_count > 0 || r.first_opened_at ? (
                              <div>
                                <strong style={{ color: "#1e40af" }}>
                                  {Math.max(1, r.open_count)}× letture
                                </strong>
                                <div style={{ fontSize: "0.72rem", color: "#6a645d" }}>
                                  {formatDateTimeIt(r.first_opened_at)}
                                </div>
                                {r.proxy_open_only && (
                                  <span style={{ fontSize: "0.68rem", color: "#64748b" }}>
                                    (Apple Mail Privacy)
                                  </span>
                                )}
                              </div>
                            ) : (
                              <span style={{ color: "#9ca3af" }}>—</span>
                            )}
                          </td>
                          <td style={{ padding: "0.68rem 0.5rem" }}>
                            {r.cta_click_count > 0 || r.first_clicked_at ? (
                              <div>
                                <strong style={{ color: "#6b21a8" }}>
                                  {Math.max(1, r.cta_click_count || r.click_count)}× click CTA
                                </strong>
                                <div style={{ fontSize: "0.72rem", color: "#6a645d" }}>
                                  {formatDateTimeIt(r.first_clicked_at)}
                                </div>
                              </div>
                            ) : (
                              <span style={{ color: "#9ca3af" }}>—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Feed Eventi Cronologici Live */}
          <div
            style={{
              background: "#ffffff",
              border: "1px solid #e6dfd4",
              borderRadius: 16,
              padding: "1.15rem",
            }}
          >
            <h3 style={{ margin: "0 0 0.75rem 0", fontSize: "0.95rem", color: "#1e1b18" }}>
              ⚡ Feed Eventi Tracciati in Tempo Reale (ultimi {detail?.recentEvents.length || 0})
            </h3>
            {!detail?.recentEvents.length ? (
              <div style={{ fontSize: "0.82rem", color: "#6a645d" }}>
                Nessun evento ancora registrato. Appena parte un invio di prova o la campagna reale, vedrai qui ogni
                consegna, apertura e click in diretta.
              </div>
            ) : (
              <div style={{ display: "grid", gap: "0.45rem", maxHeight: 340, overflowY: "auto" }}>
                {detail.recentEvents.map((ev) => {
                  const meta = getEventBadge(ev);
                  return (
                    <div
                      key={ev.id}
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: "0.75rem",
                        flexWrap: "wrap",
                        padding: "0.52rem 0.75rem",
                        borderRadius: 10,
                        background: "#faf8f5",
                        border: "1px solid #eee8de",
                        fontSize: "0.78rem",
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: "0.55rem", flexWrap: "wrap" }}>
                        <span
                          style={{
                            padding: "0.14rem 0.5rem",
                            borderRadius: 999,
                            background: meta.bg,
                            color: meta.color,
                            fontWeight: 800,
                            fontSize: "0.72rem",
                          }}
                        >
                          {meta.label}
                        </span>
                        <strong>{ev.email}</strong>
                      </div>
                      <span style={{ color: "#6a645d", fontSize: "0.74rem", whiteSpace: "nowrap" }}>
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
