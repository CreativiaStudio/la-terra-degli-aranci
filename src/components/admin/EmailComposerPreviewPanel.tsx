"use client";

import React, { useMemo, useState } from "react";
import type { EmailOutboxRecord } from "@/lib/localDb";
import {
  renderBrandedTdaEmailHtml,
  type EmailPresetTemplate,
} from "@/lib/emailTemplatePreview";

export interface EmailSendActionResult {
  success: boolean;
  messageId?: string;
  simulatedDemo?: boolean;
  outboxEntry?: EmailOutboxRecord;
  error?: string;
}

export interface EmailComposerPreviewPanelProps {
  title?: string;
  recipientEmail: string;
  recipientName: string;
  clientId?: string;
  quoteId?: string;
  templates: EmailPresetTemplate[];
  initialRecords: EmailOutboxRecord[];
  onSendSes: (payload: {
    templateKey: string;
    subject: string;
    bodyText: string;
    toEmail: string;
    ctaLabel?: string;
    ctaUrl?: string;
  }) => Promise<EmailSendActionResult>;
  selectedTemplateKey?: string;
  onSelectTemplate?: (key: string) => void;
  bodyValue?: string;
  onBodyChange?: (next: string) => void;
  subjectValue?: string;
  onSubjectChange?: (next: string) => void;
  customActionsSlot?: React.ReactNode;
  topBadgesSlot?: React.ReactNode;
  extraFeedbackSlot?: React.ReactNode;
}

function formatTsIt(iso?: string): string {
  if (!iso) return "";
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return String(iso).slice(0, 16);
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

function truncateUrl(url: string, max = 56): string {
  const clean = String(url || "").trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 3)}...`;
}

function getStatusBadgeMeta(rec: EmailOutboxRecord): {
  label: string;
  bg: string;
  color: string;
  border: string;
} {
  switch (rec.status) {
    case "clicked":
      return {
        label: `🖱️ Cliccata (${rec.clickCount || 1}×)`,
        bg: "#f3e8ff",
        color: "#6b21a8",
        border: "#d8b4fe",
      };
    case "opened":
      return {
        label: `👁️ Aperta (${rec.openCount || 1}×)`,
        bg: "#dbeafe",
        color: "#1e40af",
        border: "#93c5fd",
      };
    case "delivered":
      return {
        label: "✅ Consegnata",
        bg: "#dcfce7",
        color: "#166534",
        border: "#86efac",
      };
    case "sent":
      return {
        label: "📤 Inviata",
        bg: "#fef9c3",
        color: "#854d0e",
        border: "#fde047",
      };
    case "bounced":
      return {
        label: "⚠️ Rimbalzata (Bounce)",
        bg: "#fee2e2",
        color: "#991b1b",
        border: "#fca5a5",
      };
    case "complained":
      return {
        label: "🚫 Reclamo Spam",
        bg: "#fee2e2",
        color: "#991b1b",
        border: "#fca5a5",
      };
    case "rejected":
    case "failed":
      return {
        label: "❌ Non inviata",
        bg: "#fee2e2",
        color: "#991b1b",
        border: "#fca5a5",
      };
    case "simulated_demo":
      return {
        label: "🧪 Demo Simulata",
        bg: "#fff7ed",
        color: "#9a3412",
        border: "#fdba74",
      };
    default:
      return {
        label: "⏸️ In attesa configurazione",
        bg: "#f5f5f4",
        color: "#57534e",
        border: "#d6d3d1",
      };
  }
}

export default function EmailComposerPreviewPanel({
  title = "Centro Notifiche & Email Tracciate (Amazon SES)",
  recipientEmail,
  recipientName,
  templates,
  initialRecords,
  onSendSes,
  selectedTemplateKey,
  onSelectTemplate,
  bodyValue,
  onBodyChange,
  subjectValue,
  onSubjectChange,
  customActionsSlot,
  topBadgesSlot,
  extraFeedbackSlot,
}: EmailComposerPreviewPanelProps) {
  const safeTemplates = templates.length
    ? templates
    : [
        {
          key: "custom",
          label: "Comunicazione Direzione",
          phase: "Direzione TDA",
          subject: "Comunicazione — La Terra degli Aranci",
          body: "",
        },
      ];

  const [internalKey, setInternalKey] = useState<string>(safeTemplates[0].key);
  const activeKey = selectedTemplateKey ?? internalKey;
  const activeTemplate =
    safeTemplates.find((t) => t.key === activeKey) || safeTemplates[0];

  const [draftSubjects, setDraftSubjects] = useState<Record<string, string>>({});
  const [draftBodies, setDraftBodies] = useState<Record<string, string>>({});
  const [viewport, setViewport] = useState<"desktop" | "mobile">("desktop");
  const [records, setRecords] = useState<EmailOutboxRecord[]>(initialRecords || []);
  const [sending, setSending] = useState(false);
  const [sendFeedback, setSendFeedback] = useState("");
  const [customTo, setCustomTo] = useState<string>(recipientEmail || "");

  const effectiveTo = String(recipientEmail || customTo || "").trim();
  const currentSubject =
    subjectValue ?? draftSubjects[activeTemplate.key] ?? activeTemplate.subject;
  const currentBody =
    bodyValue ?? draftBodies[activeTemplate.key] ?? activeTemplate.body;

  const handleSelectTpl = (key: string) => {
    setSendFeedback("");
    if (onSelectTemplate) onSelectTemplate(key);
    else setInternalKey(key);
  };

  const handleSubjectChange = (nextVal: string) => {
    setSendFeedback("");
    if (onSubjectChange) onSubjectChange(nextVal);
    else setDraftSubjects((prev) => ({ ...prev, [activeTemplate.key]: nextVal }));
  };

  const handleBodyChangeLocal = (nextVal: string) => {
    setSendFeedback("");
    if (onBodyChange) onBodyChange(nextVal);
    else setDraftBodies((prev) => ({ ...prev, [activeTemplate.key]: nextVal }));
  };

  const previewHtml = useMemo(
    () =>
      renderBrandedTdaEmailHtml({
        subject: currentSubject,
        bodyText: currentBody,
        recipientName,
        ctaLabel: activeTemplate.ctaLabel,
        ctaUrl: activeTemplate.ctaUrl,
      }),
    [currentSubject, currentBody, recipientName, activeTemplate.ctaLabel, activeTemplate.ctaUrl]
  );

  const detectedLinksCount = useMemo(() => {
    const matches = String(currentBody || "").match(/https?:\/\/[^\s<>"'`]+/gi) || [];
    const set = new Set(matches);
    if (activeTemplate.ctaUrl) set.add(activeTemplate.ctaUrl);
    return set.size;
  }, [currentBody, activeTemplate.ctaUrl]);

  const stats = useMemo(() => {
    let sentTotal = 0;
    let deliveredCount = 0;
    let openedEmails = 0;
    let totalOpens = 0;
    let clickedEmails = 0;
    let totalClicks = 0;

    for (const r of records) {
      if (!r) continue;
      if (r.status !== "failed" && r.status !== "rejected" && r.status !== "skipped_unconfigured") {
        sentTotal += 1;
      }
      if (
        r.status === "delivered" ||
        r.status === "opened" ||
        r.status === "clicked" ||
        Boolean(r.deliveredAt)
      ) {
        deliveredCount += 1;
      }
      if (r.status === "opened" || r.status === "clicked" || Boolean(r.openedAt) || (r.openCount || 0) > 0) {
        openedEmails += 1;
        totalOpens += Math.max(1, Number(r.openCount || 0));
      }
      if (r.status === "clicked" || Boolean(r.clickedAt) || (r.clickCount || 0) > 0) {
        clickedEmails += 1;
        totalClicks += Math.max(1, Number(r.clickCount || 0));
      }
    }
    return { sentTotal, deliveredCount, openedEmails, totalOpens, clickedEmails, totalClicks };
  }, [records]);

  const handleSend = async () => {
    if (sending) return;
    if (!effectiveTo || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(effectiveTo)) {
      setSendFeedback("⚠️ Inserisci un indirizzo email valido prima di inviare.");
      return;
    }
    if (!currentSubject.trim() || !currentBody.trim()) {
      setSendFeedback("⚠️ Oggetto e testo del messaggio non possono essere vuoti.");
      return;
    }
    setSending(true);
    setSendFeedback("");
    try {
      const res = await onSendSes({
        templateKey: activeTemplate.key,
        subject: currentSubject.trim(),
        bodyText: currentBody.trim(),
        toEmail: effectiveTo,
        ctaLabel: activeTemplate.ctaLabel,
        ctaUrl: activeTemplate.ctaUrl,
      });
      if (res.success) {
        if (res.outboxEntry) {
          setRecords((prev) => [
            res.outboxEntry!,
            ...prev.filter((item) => item.id !== res.outboxEntry!.id),
          ]);
        }
        setSendFeedback(
          res.simulatedDemo
            ? `🧪 Email registrata in modalità Demo isolata verso ${effectiveTo}`
            : `✅ Email inviata via info@laterradegliaranci.it (Amazon SES · ID: ${String(res.messageId || "").slice(0, 14)})`
        );
      } else {
        setSendFeedback(`⚠️ ${res.error || "Invio email non riuscito"}`);
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <div
      style={{
        background: "#ffffff",
        border: "1px solid #e6e1d8",
        borderRadius: 16,
        padding: "1.25rem",
        boxShadow: "0 2px 10px rgba(30,27,24,0.03)",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "0.75rem",
          flexWrap: "wrap",
          marginBottom: "1rem",
          paddingBottom: "0.75rem",
          borderBottom: "1px solid #efeae1",
        }}
      >
        <div>
          <h3 style={{ margin: 0, fontSize: "1.05rem", color: "#1e1b18", fontWeight: 800 }}>
            💌 {title}
          </h3>
          <div style={{ fontSize: "0.78rem", color: "#6a6764", marginTop: "0.2rem" }}>
            Mittente ufficiale isolato: <strong>info@laterradegliaranci.it</strong> (Amazon SES Milano · tracciamento aperture &amp; click in tempo reale)
          </div>
        </div>
        {topBadgesSlot}
      </div>

      {/* Selector frasi preimpostate */}
      <div style={{ display: "flex", gap: "0.45rem", flexWrap: "wrap", marginBottom: "1rem" }}>
        {safeTemplates.map((tpl) => {
          const active = tpl.key === activeTemplate.key;
          return (
            <button
              key={tpl.key}
              type="button"
              onClick={() => handleSelectTpl(tpl.key)}
              style={{
                padding: "0.48rem 0.85rem",
                borderRadius: "10px",
                border: active ? "1.5px solid #e58c2c" : "1px solid #e6e1d8",
                background: active ? "#fff7ed" : "#faf9f7",
                color: active ? "#9a3412" : "#514d48",
                fontWeight: active ? 700 : 600,
                fontSize: "0.8rem",
                cursor: "pointer",
                fontFamily: "inherit",
              }}
            >
              {tpl.label}
            </button>
          );
        })}
      </div>

      {/* Pannello a 2 colonne: Composizione a sinistra + Anteprima Layout Fisso & Viewport a destra */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 340px), 1fr))",
          gap: "1.15rem",
          alignItems: "start",
        }}
      >
        {/* Colonna Sinistra: Composizione */}
        <div
          style={{
            background: "#faf9f7",
            border: "1px solid #e6e1d8",
            borderRadius: 14,
            padding: "1rem",
            display: "flex",
            flexDirection: "column",
            gap: "0.75rem",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
            <span style={{ fontSize: "0.74rem", fontWeight: 800, color: "#7c3f08", textTransform: "uppercase", letterSpacing: "0.04em" }}>
              ✏️ Testo Notifica ({activeTemplate.phase})
            </span>
            <span
              style={{
                fontSize: "0.72rem",
                fontWeight: 700,
                color: detectedLinksCount > 0 ? "#1e40af" : "#6a6764",
                background: detectedLinksCount > 0 ? "#eff6ff" : "#f5f5f4",
                border: detectedLinksCount > 0 ? "1px solid #bfdbfe" : "1px solid #e7e5e4",
                padding: "0.15rem 0.55rem",
                borderRadius: 999,
              }}
            >
              {detectedLinksCount > 0
                ? `🔗 ${detectedLinksCount} link tracciabili nel testo`
                : "Nessun link tracciabile"}
            </span>
          </div>

          {!recipientEmail && (
            <label style={{ display: "flex", flexDirection: "column", gap: "0.25rem", fontSize: "0.78rem", fontWeight: 700, color: "#514d48" }}>
              Email destinatario
              <input
                type="email"
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
                placeholder="nome@esempio.it"
                style={{
                  padding: "0.52rem 0.7rem",
                  borderRadius: 8,
                  border: "1px solid #d6d0c4",
                  background: "#ffffff",
                  fontSize: "0.86rem",
                  fontFamily: "inherit",
                }}
              />
            </label>
          )}

          <label style={{ display: "flex", flexDirection: "column", gap: "0.25rem", fontSize: "0.78rem", fontWeight: 700, color: "#514d48" }}>
            Oggetto Email
            <input
              type="text"
              value={currentSubject}
              onChange={(e) => handleSubjectChange(e.target.value)}
              style={{
                padding: "0.52rem 0.7rem",
                borderRadius: 8,
                border: "1px solid #d6d0c4",
                background: "#ffffff",
                fontSize: "0.86rem",
                fontWeight: 600,
                fontFamily: "inherit",
              }}
            />
          </label>

          <label style={{ display: "flex", flexDirection: "column", gap: "0.25rem", fontSize: "0.78rem", fontWeight: 700, color: "#514d48" }}>
            Messaggio (gli URL https:// diventano link cliccabili tracciati)
            <textarea
              rows={9}
              value={currentBody}
              onChange={(e) => handleBodyChangeLocal(e.target.value)}
              style={{
                padding: "0.65rem 0.75rem",
                borderRadius: 10,
                border: "1px solid #d6d0c4",
                background: "#ffffff",
                fontSize: "0.86rem",
                lineHeight: 1.55,
                resize: "vertical",
                minHeight: "200px",
                fontFamily: "inherit",
              }}
            />
          </label>

          <div style={{ display: "flex", gap: "0.55rem", flexWrap: "wrap", alignItems: "center" }}>
            <button
              type="button"
              onClick={handleSend}
              disabled={sending || !effectiveTo}
              style={{
                padding: "0.62rem 1rem",
                borderRadius: 10,
                border: "none",
                background: sending || !effectiveTo ? "#d6d0c4" : "#e58c2c",
                color: "#ffffff",
                fontWeight: 800,
                fontSize: "0.84rem",
                cursor: sending || !effectiveTo ? "not-allowed" : "pointer",
                fontFamily: "inherit",
              }}
            >
              {sending
                ? "⏳ Invio via Amazon SES..."
                : effectiveTo
                  ? "📨 Invia Email (Amazon SES)"
                  : "📨 Email cliente mancante"}
            </button>
            {customActionsSlot}
          </div>

          {sendFeedback && (
            <div
              style={{
                padding: "0.55rem 0.8rem",
                borderRadius: 10,
                fontSize: "0.8rem",
                fontWeight: 700,
                background: sendFeedback.startsWith("⚠️") ? "#fef2f2" : "#f0fdf4",
                color: sendFeedback.startsWith("⚠️") ? "#b91c1c" : "#15803d",
                border: sendFeedback.startsWith("⚠️")
                  ? "1px solid #fecaca"
                  : "1px solid #bbf7d0",
              }}
            >
              {sendFeedback}
            </div>
          )}

          {extraFeedbackSlot}
        </div>

        {/* Colonna Destra: Anteprima Estetica Live (Layout Fisso + Toggle Desktop / Mobile) */}
        <div
          style={{
            background: "#f3efe7",
            border: "1px solid #e6e1d8",
            borderRadius: 14,
            padding: "0.9rem",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "0.5rem",
              flexWrap: "wrap",
              marginBottom: "0.65rem",
            }}
          >
            <span style={{ fontSize: "0.74rem", fontWeight: 800, color: "#1e1b18", textTransform: "uppercase", letterSpacing: "0.04em" }}>
              👁️ Anteprima Ricevuta dal Cliente (Layout Fisso)
            </span>
            <div style={{ display: "inline-flex", background: "#ffffff", border: "1px solid #dcd5c9", borderRadius: 8, padding: "2px", gap: "2px" }}>
              <button
                type="button"
                onClick={() => setViewport("desktop")}
                style={{
                  padding: "0.28rem 0.65rem",
                  borderRadius: 6,
                  border: "none",
                  background: viewport === "desktop" ? "#1e1b18" : "transparent",
                  color: viewport === "desktop" ? "#f6c177" : "#514d48",
                  fontSize: "0.74rem",
                  fontWeight: 700,
                  cursor: "pointer",
                  fontFamily: "inherit",
                }}
              >
                🖥️ Desktop (600px)
              </button>
              <button
                type="button"
                onClick={() => setViewport("mobile")}
                style={{
                  padding: "0.28rem 0.65rem",
                  borderRadius: 6,
                  border: "none",
                  background: viewport === "mobile" ? "#1e1b18" : "transparent",
                  color: viewport === "mobile" ? "#f6c177" : "#514d48",
                  fontSize: "0.74rem",
                  fontWeight: 700,
                  cursor: "pointer",
                  fontFamily: "inherit",
                }}
              >
                📱 Mobile (360px)
              </button>
            </div>
          </div>

          {/* Barra metadata simulata dell'inbox cliente */}
          <div
            style={{
              background: "#ffffff",
              border: "1px solid #e6e1d8",
              borderRadius: 10,
              padding: "0.55rem 0.75rem",
              marginBottom: "0.65rem",
              fontSize: "0.76rem",
              color: "#514d48",
              display: "grid",
              gap: "0.18rem",
            }}
          >
            <div>
              <strong>Da:</strong> La Terra degli Aranci &lt;info@laterradegliaranci.it&gt;
            </div>
            <div>
              <strong>A:</strong> {effectiveTo || "— email cliente non impostata —"}
            </div>
            <div>
              <strong>Oggetto:</strong> {currentSubject || "—"}
            </div>
          </div>

          {/* Contenitore centrato a larghezza fissa coerente con il viewport scelto */}
          <div style={{ overflowX: "auto", display: "flex", justifyContent: "center" }}>
            <div
              style={{
                width: viewport === "mobile" ? "360px" : "100%",
                maxWidth: viewport === "mobile" ? "360px" : "620px",
                minWidth: viewport === "mobile" ? "360px" : undefined,
                borderRadius: viewport === "mobile" ? 22 : 12,
                border: viewport === "mobile" ? "6px solid #1e1b18" : "1px solid #dcd5c9",
                overflow: "hidden",
                background: "#faf9f7",
                boxShadow: "0 8px 24px rgba(30,27,24,0.10)",
                transition: "width 0.2s ease, max-width 0.2s ease",
              }}
            >
              <iframe
                title="Anteprima Email"
                sandbox=""
                srcDoc={previewHtml}
                style={{
                  width: "100%",
                  height: viewport === "mobile" ? "520px" : "480px",
                  border: "none",
                  display: "block",
                  background: "#faf9f7",
                }}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Sezione Inferiore: Tracciamento Live Email (Amazon SES + SNS) */}
      <div
        style={{
          marginTop: "1.15rem",
          paddingTop: "1rem",
          borderTop: "1px dashed #e6e1d8",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "0.75rem",
            flexWrap: "wrap",
            marginBottom: "0.75rem",
          }}
        >
          <div style={{ fontSize: "0.84rem", fontWeight: 800, color: "#1e1b18" }}>
            📡 Tracciamento Live Aperture, Letture &amp; Click (Amazon SES + SNS)
          </div>
          <div style={{ display: "flex", gap: "0.45rem", flexWrap: "wrap" }}>
            <span style={{ padding: "0.24rem 0.6rem", borderRadius: 999, background: "#fef9c3", color: "#854d0e", fontSize: "0.74rem", fontWeight: 700 }}>
              📤 Inviate: {stats.sentTotal}
            </span>
            <span style={{ padding: "0.24rem 0.6rem", borderRadius: 999, background: "#dcfce7", color: "#166534", fontSize: "0.74rem", fontWeight: 700 }}>
              ✅ Consegnate: {stats.deliveredCount}
            </span>
            <span style={{ padding: "0.24rem 0.6rem", borderRadius: 999, background: "#dbeafe", color: "#1e40af", fontSize: "0.74rem", fontWeight: 700 }}>
              👁️ Aperte: {stats.openedEmails} ({stats.totalOpens} letture)
            </span>
            <span style={{ padding: "0.24rem 0.6rem", borderRadius: 999, background: "#f3e8ff", color: "#6b21a8", fontSize: "0.74rem", fontWeight: 700 }}>
              🖱️ Cliccate: {stats.clickedEmails} ({stats.totalClicks} click)
            </span>
          </div>
        </div>

        {records.length === 0 ? (
          <div
            style={{
              padding: "0.8rem 1rem",
              borderRadius: 10,
              background: "#faf9f7",
              border: "1px solid #efeae1",
              fontSize: "0.82rem",
              color: "#6a6764",
            }}
          >
            Nessuna email tracciata finora per questo cliente. Invia una notifica sopra per monitorare in tempo reale consegna, apertura e click.
          </div>
        ) : (
          <div style={{ display: "grid", gap: "0.55rem" }}>
            {records.slice(0, 12).map((rec) => {
              const badge = getStatusBadgeMeta(rec);
              return (
                <div
                  key={rec.id}
                  style={{
                    padding: "0.65rem 0.85rem",
                    borderRadius: 10,
                    background: "#faf9f7",
                    border: "1px solid #ebe5db",
                    display: "flex",
                    flexDirection: "column",
                    gap: "0.3rem",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem", flexWrap: "wrap" }}>
                    <div style={{ fontWeight: 700, fontSize: "0.84rem", color: "#1e1b18" }}>
                      {rec.subject}
                    </div>
                    <span
                      style={{
                        padding: "0.18rem 0.55rem",
                        borderRadius: 999,
                        background: badge.bg,
                        color: badge.color,
                        border: `1px solid ${badge.border}`,
                        fontSize: "0.72rem",
                        fontWeight: 800,
                      }}
                    >
                      {badge.label}
                    </span>
                  </div>
                  <div style={{ fontSize: "0.75rem", color: "#514d48", display: "flex", gap: "0.75rem", flexWrap: "wrap" }}>
                    <span>A: <strong>{rec.to}</strong></span>
                    {rec.sentAt && <span>📤 Invio: {formatTsIt(rec.sentAt)}</span>}
                    {rec.deliveredAt && <span>✅ Consegna: {formatTsIt(rec.deliveredAt)}</span>}
                    {rec.openedAt && (
                      <span style={{ color: "#1e40af", fontWeight: 700 }}>
                        👁️ Aperta: {formatTsIt(rec.openedAt)} ({rec.openCount || 1}×)
                      </span>
                    )}
                    {rec.clickedAt && (
                      <span style={{ color: "#6b21a8", fontWeight: 700 }}>
                        🖱️ Click: {formatTsIt(rec.clickedAt)} ({rec.clickCount || 1}×)
                        {rec.lastClickedUrl ? ` · ${truncateUrl(rec.lastClickedUrl)}` : ""}
                      </span>
                    )}
                    {rec.bounceReason && (
                      <span style={{ color: "#b91c1c", fontWeight: 700 }}>
                        ⚠️ {rec.bounceReason}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
