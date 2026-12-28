"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { CampaignFunnelMetrics, EmailCampaignRow } from "@/lib/emailCampaigns";
import type { SesConfigSummary, SesHealthResult } from "@/lib/emailSes";
import { CONCERTO_FINE_ANNO_2026_PRESET } from "@/lib/emailCampaignTemplate";

interface CampaignSummaryItem {
  campaign: EmailCampaignRow;
  liveMetrics: CampaignFunnelMetrics;
  testMetrics: CampaignFunnelMetrics;
}

interface CampagneListClientProps {
  sesConfig: SesConfigSummary;
  sesHealth: SesHealthResult;
  initialCampaigns: CampaignSummaryItem[];
  audienceSummary: {
    totalRawWithEmail: number;
    eligibleCount: number;
    unsubscribedCount: number;
    suppressedCount: number;
    eventiImportedCount: number;
  };
}

function formatDateIt(iso?: string | null): string {
  if (!iso) return "—";
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return String(iso).slice(0, 10);
  try {
    return new Intl.DateTimeFormat("it-IT", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "Europe/Rome",
    }).format(dt);
  } catch {
    return dt.toISOString().slice(0, 16).replace("T", " ");
  }
}

function getCampaignStatusMeta(item: CampaignSummaryItem): {
  label: string;
  bg: string;
  color: string;
  border: string;
} {
  const { campaign, liveMetrics } = item;
  if (campaign.status === "sending") {
    return { label: "⏳ Invio in corso", bg: "#eff6ff", color: "#1e40af", border: "#93c5fd" };
  }
  if (campaign.status === "partial") {
    return { label: "⚠️ Invio parziale", bg: "#fff7ed", color: "#9a3412", border: "#fdba74" };
  }
  if (campaign.status === "failed") {
    return { label: "❌ Errore invio", bg: "#fef2f2", color: "#991b1b", border: "#fca5a5" };
  }
  if (campaign.status === "sent" || liveMetrics.sent > 0) {
    return { label: "✅ Inviata", bg: "#f0fdf4", color: "#166534", border: "#86efac" };
  }
  return { label: "📝 Bozza", bg: "#fefce8", color: "#854d0e", border: "#fde047" };
}

function formatAudienceLabel(campaign: EmailCampaignRow): string {
  const tag = String(campaign.audience_filter?.selectedTag || "ALL").trim();
  if (!tag || tag === "ALL") return "Tutti i clienti";
  return `Tag: ${tag}`;
}

export default function CampagneListClient({
  sesConfig,
  sesHealth,
  initialCampaigns,
  audienceSummary,
}: CampagneListClientProps) {
  const router = useRouter();
  const [campaigns, setCampaigns] = useState<CampaignSummaryItem[]>(initialCampaigns);
  const [statusFilter, setStatusFilter] = useState<"all" | "draft" | "sent">("all");
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const [duplicatingId, setDuplicatingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState("");

  const sentCount = useMemo(
    () =>
      campaigns.filter(
        (item) =>
          item.campaign.status === "sent" ||
          item.campaign.status === "partial" ||
          item.liveMetrics.sent > 0
      ).length,
    [campaigns]
  );
  const draftCount = campaigns.filter(
    (item) => item.campaign.status === "draft" && item.liveMetrics.sent === 0
  ).length;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return campaigns.filter((item) => {
      const isSent =
        item.campaign.status === "sent" ||
        item.campaign.status === "partial" ||
        item.liveMetrics.sent > 0;
      const isDraft = item.campaign.status === "draft" && item.liveMetrics.sent === 0;
      if (statusFilter === "draft" && !isDraft) return false;
      if (statusFilter === "sent" && !isSent) return false;
      if (q) {
        const hay = `${item.campaign.name} ${item.campaign.subject} ${formatAudienceLabel(item.campaign)}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [campaigns, statusFilter, query]);

  const handleCreateNew = async () => {
    if (creating) return;
    setCreating(true);
    setFeedback("");
    try {
      const res = await fetch("/api/admin/campagne", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: `Nuova Campagna (${new Date().toLocaleDateString("it-IT")})`,
          subject: "Invito Speciale — La Terra degli Aranci",
          previewText: "Scopri il prossimo appuntamento a La Terra degli Aranci, Napoli.",
          bodyText: CONCERTO_FINE_ANNO_2026_PRESET.bodyText,
          heroImageUrl: CONCERTO_FINE_ANNO_2026_PRESET.heroImageUrl,
          eventDateLabel: "Data e orario evento",
          eventLocationLabel: "La Terra degli Aranci – Napoli, Vomero",
          eventHighlightLabel: "",
          ctaLabel: "Prenota il tuo posto",
          ctaUrl: CONCERTO_FINE_ANNO_2026_PRESET.ctaUrl,
          templateStyle: "editorial_light",
          audience_filter: { selectedTag: "ALL" },
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.campaign?.id) {
        setFeedback(`⚠️ ${data.error || "Errore durante la creazione della campagna."}`);
        return;
      }
      router.push(`/admin/campagne/${encodeURIComponent(data.campaign.id)}`);
    } catch {
      setFeedback("⚠️ Errore di rete durante la creazione della campagna.");
    } finally {
      setCreating(false);
    }
  };

  const handleDuplicate = async (item: CampaignSummaryItem) => {
    if (duplicatingId) return;
    setDuplicatingId(item.campaign.id);
    setFeedback("");
    try {
      const c = item.campaign;
      const res = await fetch("/api/admin/campagne", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: `Copia — ${c.name}`.slice(0, 120),
          subject: c.subject,
          previewText: c.preview_text || "",
          bodyText: c.body_text || "",
          heroImageUrl: c.hero_image_url || null,
          eventDateLabel: c.event_date_label || null,
          eventLocationLabel: c.event_location_label || null,
          eventHighlightLabel: c.event_highlight_label || null,
          ctaLabel: c.cta_label || "Prenota il tuo posto",
          ctaUrl: c.cta_url || CONCERTO_FINE_ANNO_2026_PRESET.ctaUrl,
          templateStyle: c.template_style || "editorial_light",
          audience_filter: { selectedTag: String(c.audience_filter?.selectedTag || "ALL") },
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.campaign?.id) {
        setFeedback(`⚠️ ${data.error || "Duplicazione non riuscita."}`);
        return;
      }
      router.push(`/admin/campagne/${encodeURIComponent(data.campaign.id)}`);
    } catch {
      setFeedback("⚠️ Errore di rete durante la duplicazione.");
    } finally {
      setDuplicatingId(null);
    }
  };

  const handleDeleteDraft = async (campaignId: string) => {
    if (deletingId) return;
    setDeletingId(campaignId);
    setFeedback("");
    try {
      const res = await fetch(`/api/admin/campagne/${encodeURIComponent(campaignId)}`, {
        method: "DELETE",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback(`⚠️ ${data.error || "Eliminazione bozza non riuscita."}`);
        return;
      }
      setCampaigns((prev) => prev.filter((x) => x.campaign.id !== campaignId));
      setConfirmDeleteId(null);
      setFeedback("✅ Bozza eliminata.");
    } catch {
      setFeedback("⚠️ Errore di rete durante l'eliminazione.");
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div style={{ maxWidth: 1280, margin: "0 auto", paddingBottom: "3rem" }}>
      {/* Header Principale Hub Campagne */}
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
          <div style={{ display: "flex", alignItems: "center", gap: "0.55rem", flexWrap: "wrap" }}>
            <span
              style={{
                fontSize: "0.72rem",
                fontWeight: 800,
                letterSpacing: "1.6px",
                textTransform: "uppercase",
                color: "#9b5a17",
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
                ? `🟢 Mittente verificato (${sesConfig.from})`
                : `⚠️ ${sesHealth.detail}`}
            </span>
          </div>
          <h1
            style={{
              margin: "0.3rem 0 0.25rem 0",
              fontFamily: "Georgia, serif",
              fontSize: "1.9rem",
              color: "#1e1b18",
            }}
          >
            📨 Campagne Email
          </h1>
          <p style={{ margin: 0, fontSize: "0.88rem", color: "#57534e" }}>
            Ogni campagna ha il proprio spazio isolato con <strong>layout, pubblico, contenuto e statistiche dedicate</strong>.
            Apri una campagna o creane una nuova.
          </p>
        </div>

        <div style={{ display: "flex", gap: "0.55rem", flexWrap: "wrap", alignItems: "center" }}>
          <Link
            href="/admin/clienti"
            style={{
              padding: "0.58rem 0.95rem",
              borderRadius: 10,
              border: "1px solid #dcd5c9",
              background: "#ffffff",
              color: "#44403c",
              fontWeight: 700,
              fontSize: "0.83rem",
              textDecoration: "none",
            }}
          >
            👥 Clienti CRM
          </Link>
          <button
            type="button"
            onClick={handleCreateNew}
            disabled={creating}
            style={{
              padding: "0.62rem 1.15rem",
              borderRadius: 10,
              border: "none",
              background: "#e58c2c",
              color: "#1e1b18",
              fontWeight: 800,
              fontSize: "0.85rem",
              cursor: creating ? "wait" : "pointer",
              fontFamily: "inherit",
            }}
          >
            {creating ? "⏳ Creazione..." : "+ Nuova Campagna"}
          </button>
        </div>
      </div>

      {/* Fascia Riepilogo Rubrica Ecosistema */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
          gap: "0.8rem",
          marginBottom: "1.25rem",
        }}
      >
        <div style={summaryCardStyle("#f0fdf4", "#bbf7d0")}>
          <div style={summaryLabelStyle("#166534")}>Contatti email pronti</div>
          <div style={summaryValueStyle("#14532d")}>{audienceSummary.eligibleCount}</div>
          <div style={summarySubStyle("#166534")}>
            {audienceSummary.unsubscribedCount + audienceSummary.suppressedCount} esclusi/bloccati automaticamente
          </div>
        </div>
        <div style={summaryCardStyle("#fefce8", "#fcd34d")}>
          <div style={summaryLabelStyle("#92400e")}>🎟️ Tag Eventi Imported</div>
          <div style={summaryValueStyle("#78350f")}>{audienceSummary.eventiImportedCount}</div>
          <div style={summarySubStyle("#92400e")}>Contatti puliti importati da SwipeOne</div>
        </div>
        <div style={summaryCardStyle("#ffffff", "#e6dfd4")}>
          <div style={summaryLabelStyle("#57534e")}>Campagne create</div>
          <div style={summaryValueStyle("#1e1b18")}>{campaigns.length}</div>
          <div style={summarySubStyle("#57534e")}>{draftCount} bozze · {sentCount} inviate</div>
        </div>
        <div style={summaryCardStyle("#fbf5ff", "#d8b4fe")}>
          <div style={summaryLabelStyle("#6b21a8")}>Campagne inviate</div>
          <div style={summaryValueStyle("#581c87")}>{sentCount}</div>
          <div style={summarySubStyle("#6b21a8")}>Report isolati per singola campagna</div>
        </div>
      </div>

      {feedback && (
        <div
          style={{
            marginBottom: "1rem",
            padding: "0.65rem 0.9rem",
            borderRadius: 10,
            fontSize: "0.83rem",
            fontWeight: 700,
            background: feedback.startsWith("⚠️") ? "#fef2f2" : "#f0fdf4",
            color: feedback.startsWith("⚠️") ? "#991b1b" : "#166534",
            border: feedback.startsWith("⚠️") ? "1px solid #fecaca" : "1px solid #bbf7d0",
          }}
        >
          {feedback}
        </div>
      )}

      {/* Barra Filtri & Ricerca */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: "0.75rem",
          flexWrap: "wrap",
          marginBottom: "1rem",
          padding: "0.75rem 0.95rem",
          background: "#faf8f5",
          border: "1px solid #e6dfd4",
          borderRadius: 14,
        }}
      >
        <div style={{ display: "flex", gap: "0.45rem", flexWrap: "wrap" }}>
          {[
            { id: "all" as const, label: `Tutte (${campaigns.length})` },
            { id: "draft" as const, label: `Bozze (${draftCount})` },
            { id: "sent" as const, label: `Inviate (${sentCount})` },
          ].map((f) => {
            const active = statusFilter === f.id;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => setStatusFilter(f.id)}
                style={{
                  padding: "0.4rem 0.8rem",
                  borderRadius: 999,
                  border: active ? "1.5px solid #e58c2c" : "1px solid #dcd5c9",
                  background: active ? "#fff7ed" : "#ffffff",
                  color: active ? "#9a3412" : "#44403c",
                  fontWeight: active ? 800 : 700,
                  fontSize: "0.79rem",
                  cursor: "pointer",
                  fontFamily: "inherit",
                }}
              >
                {f.label}
              </button>
            );
          })}
        </div>

        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Cerca campagna, oggetto o tag..."
          style={{
            padding: "0.48rem 0.78rem",
            borderRadius: 9,
            border: "1px solid #d6cec2",
            background: "#ffffff",
            color: "#1e1b18",
            fontSize: "0.84rem",
            fontFamily: "inherit",
            minWidth: 240,
            maxWidth: "100%",
          }}
        />
      </div>

      {/* Elenco Campagne Isolated */}
      {filtered.length === 0 ? (
        <div
          style={{
            background: "#ffffff",
            border: "1px dashed #d6cec2",
            borderRadius: 16,
            padding: "2.2rem 1.2rem",
            textAlign: "center",
            color: "#57534e",
            fontSize: "0.9rem",
          }}
        >
          Nessuna campagna trovata con questo filtro. Clicca <strong>+ Nuova Campagna</strong> per crearne una.
        </div>
      ) : (
        <div style={{ display: "grid", gap: "0.9rem" }}>
          {filtered.map((item) => {
            const c = item.campaign;
            const live = item.liveMetrics;
            const test = item.testMetrics;
            const st = getCampaignStatusMeta(item);
            const canDelete = c.status === "draft" && live.totalRecipients === 0;
            const isConfirmingDel = confirmDeleteId === c.id;

            return (
              <div
                key={c.id}
                style={{
                  background: "#ffffff",
                  border: "1px solid #e6dfd4",
                  borderRadius: 16,
                  padding: "1.15rem 1.25rem",
                  boxShadow: "0 4px 16px rgba(30,27,24,0.04)",
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 280px), 1fr))",
                  gap: "1rem",
                  alignItems: "center",
                }}
              >
                {/* Colonna Info Campagna */}
                <div style={{ minWidth: 0 }}>
                  <div style={{ display: "flex", gap: "0.45rem", flexWrap: "wrap", alignItems: "center", marginBottom: "0.35rem" }}>
                    <span
                      style={{
                        padding: "0.16rem 0.58rem",
                        borderRadius: 999,
                        background: st.bg,
                        color: st.color,
                        border: `1px solid ${st.border}`,
                        fontWeight: 800,
                        fontSize: "0.72rem",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {st.label}
                    </span>
                    <span
                      style={{
                        padding: "0.16rem 0.55rem",
                        borderRadius: 999,
                        background: "#f5f5f4",
                        color: "#44403c",
                        border: "1px solid #e7e5e4",
                        fontWeight: 700,
                        fontSize: "0.71rem",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {c.template_style === "gala_dark_gold" ? "🌙 Sera di Gala" : "☀️ Crema Chiaro"}
                    </span>
                    <span
                      style={{
                        padding: "0.16rem 0.55rem",
                        borderRadius: 999,
                        background: "#fefce8",
                        color: "#854d0e",
                        border: "1px solid #fde047",
                        fontWeight: 700,
                        fontSize: "0.71rem",
                        maxWidth: "100%",
                        overflowWrap: "anywhere",
                      }}
                    >
                      👥 {formatAudienceLabel(c)}
                    </span>
                  </div>

                  <Link
                    href={`/admin/campagne/${encodeURIComponent(c.id)}`}
                    style={{
                      fontFamily: "Georgia, serif",
                      fontSize: "1.18rem",
                      fontWeight: 700,
                      color: "#1e1b18",
                      textDecoration: "none",
                      display: "block",
                      overflowWrap: "anywhere",
                    }}
                  >
                    {c.name}
                  </Link>
                  <div
                    style={{
                      fontSize: "0.82rem",
                      color: "#57534e",
                      marginTop: "0.2rem",
                      overflowWrap: "anywhere",
                    }}
                  >
                    <strong>Oggetto:</strong> {c.subject}
                  </div>
                  <div style={{ fontSize: "0.74rem", color: "#57534e", marginTop: "0.25rem" }}>
                    {c.sent_at
                      ? `Inviata il ${formatDateIt(c.sent_at)}`
                      : `Aggiornata il ${formatDateIt(c.updated_at || c.created_at)}`}
                    {test.sent > 0 ? ` · 🧪 ${test.sent} test inviati` : ""}
                  </div>
                </div>

                {/* Colonna Mini-KPI Isolati di QUESTA Campagna */}
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 72px), 1fr))",
                    gap: "0.45rem",
                  }}
                >
                  <div style={miniKpiBox("#fffdf5", "#f3d88b")}>
                    <div style={miniKpiVal("#1e1b18")}>{live.sent}</div>
                    <div style={miniKpiLbl("#92400e")}>Inviate</div>
                  </div>
                  <div style={miniKpiBox("#f4fdf7", "#9be5b6")}>
                    <div style={miniKpiVal("#14532d")}>{live.deliveryRatePct}%</div>
                    <div style={miniKpiLbl("#166534")}>Ricevute</div>
                  </div>
                  <div style={miniKpiBox("#f2f7ff", "#9cc3fb")}>
                    <div style={miniKpiVal("#1e3a8a")}>{live.openRatePct}%</div>
                    <div style={miniKpiLbl("#1e40af")}>Aperte</div>
                  </div>
                  <div style={miniKpiBox("#fbf5ff", "#c896fb")}>
                    <div style={miniKpiVal("#581c87")}>{live.ctaClickRatePct}%</div>
                    <div style={miniKpiLbl("#6b21a8")}>Click CTA</div>
                  </div>
                </div>

                {/* Colonna Azioni */}
                <div
                  style={{
                    display: "flex",
                    gap: "0.5rem",
                    flexWrap: "wrap",
                    justifyContent: "flex-end",
                    alignItems: "center",
                  }}
                >
                  <Link
                    href={`/admin/campagne/${encodeURIComponent(c.id)}`}
                    style={{
                      padding: "0.58rem 1rem",
                      borderRadius: 10,
                      border: "none",
                      background: "#1e1b18",
                      color: "#f5c278",
                      fontWeight: 800,
                      fontSize: "0.82rem",
                      textDecoration: "none",
                      whiteSpace: "nowrap",
                    }}
                  >
                    Apri Campagna &rarr;
                  </Link>
                  <button
                    type="button"
                    onClick={() => handleDuplicate(item)}
                    disabled={duplicatingId === c.id}
                    style={{
                      padding: "0.54rem 0.85rem",
                      borderRadius: 10,
                      border: "1px solid #dcd5c9",
                      background: "#ffffff",
                      color: "#44403c",
                      fontWeight: 700,
                      fontSize: "0.79rem",
                      cursor: duplicatingId === c.id ? "wait" : "pointer",
                      fontFamily: "inherit",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {duplicatingId === c.id ? "⏳..." : "📋 Duplica"}
                  </button>
                  {canDelete && !isConfirmingDel && (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(c.id)}
                      style={{
                        padding: "0.54rem 0.75rem",
                        borderRadius: 10,
                        border: "1px solid #fecaca",
                        background: "#fef2f2",
                        color: "#991b1b",
                        fontWeight: 700,
                        fontSize: "0.79rem",
                        cursor: "pointer",
                        fontFamily: "inherit",
                      }}
                    >
                      🗑️ Elimina
                    </button>
                  )}
                  {canDelete && isConfirmingDel && (
                    <div style={{ display: "inline-flex", gap: "0.35rem", alignItems: "center" }}>
                      <button
                        type="button"
                        onClick={() => handleDeleteDraft(c.id)}
                        disabled={deletingId === c.id}
                        style={{
                          padding: "0.48rem 0.72rem",
                          borderRadius: 8,
                          border: "none",
                          background: "#b91c1c",
                          color: "#ffffff",
                          fontWeight: 800,
                          fontSize: "0.76rem",
                          cursor: deletingId === c.id ? "wait" : "pointer",
                          fontFamily: "inherit",
                        }}
                      >
                        {deletingId === c.id ? "Elimino..." : "Conferma"}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        style={{
                          padding: "0.48rem 0.65rem",
                          borderRadius: 8,
                          border: "1px solid #dcd5c9",
                          background: "#ffffff",
                          color: "#44403c",
                          fontWeight: 700,
                          fontSize: "0.76rem",
                          cursor: "pointer",
                          fontFamily: "inherit",
                        }}
                      >
                        Annulla
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

const summaryCardStyle = (bg: string, border: string): React.CSSProperties => ({
  padding: "0.95rem 1.05rem",
  borderRadius: 14,
  background: bg,
  border: `1px solid ${border}`,
});

const summaryLabelStyle = (color: string): React.CSSProperties => ({
  fontSize: "0.72rem",
  fontWeight: 800,
  textTransform: "uppercase",
  letterSpacing: "0.05em",
  color,
});

const summaryValueStyle = (color: string): React.CSSProperties => ({
  fontSize: "1.8rem",
  fontWeight: 900,
  color,
  lineHeight: 1.15,
  marginTop: "0.18rem",
});

const summarySubStyle = (color: string): React.CSSProperties => ({
  fontSize: "0.74rem",
  color,
  marginTop: "0.16rem",
});

const miniKpiBox = (bg: string, border: string): React.CSSProperties => ({
  padding: "0.52rem 0.4rem",
  borderRadius: 10,
  background: bg,
  border: `1px solid ${border}`,
  textAlign: "center",
});

const miniKpiVal = (color: string): React.CSSProperties => ({
  fontSize: "1.08rem",
  fontWeight: 900,
  color,
  lineHeight: 1.1,
});

const miniKpiLbl = (color: string): React.CSSProperties => ({
  fontSize: "0.68rem",
  fontWeight: 700,
  color,
  marginTop: 2,
});
