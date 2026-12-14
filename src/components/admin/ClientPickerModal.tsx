"use client";

import React, { useEffect, useState } from "react";

export interface PickedCrmClient {
  id: string;
  codice_cliente: string;
  nome: string;
  cognome: string;
  partner?: string;
  telefono: string;
  telefoni_secondari: string[];
  email: string;
  tags: string[];
  eventsCount: number;
  crmVerified: boolean;
}

interface ClientPickerModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  excludeClientId?: string;
  confirmLabel: string;
  checkboxLabel?: string;
  defaultCheckboxChecked?: boolean;
  noticeText?: string;
  busy?: boolean;
  error?: string;
  onConfirm: (client: PickedCrmClient, optionChecked: boolean) => Promise<void> | void;
}

export default function ClientPickerModal({
  open,
  onClose,
  title,
  subtitle,
  excludeClientId,
  confirmLabel,
  checkboxLabel,
  defaultCheckboxChecked = true,
  noticeText,
  busy = false,
  error = "",
  onConfirm,
}: ClientPickerModalProps) {
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [fetchErr, setFetchErr] = useState("");
  const [clients, setClients] = useState<PickedCrmClient[]>([]);
  const [selected, setSelected] = useState<PickedCrmClient | null>(null);
  const [optChecked, setOptChecked] = useState(defaultCheckboxChecked);

  useEffect(() => {
    if (!open) return;
    setSelected(null);
    setFetchErr("");
    setOptChecked(defaultCheckboxChecked);
  }, [open, defaultCheckboxChecked]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    const timer = setTimeout(async () => {
      setLoading(true);
      setFetchErr("");
      try {
        const params = new URLSearchParams();
        if (query.trim()) params.set("q", query.trim());
        if (excludeClientId) params.set("excludeId", excludeClientId);
        params.set("limit", "25");
        const res = await fetch(`/api/admin/clients-search?${params.toString()}`, {
          cache: "no-store",
        });
        const data = await res.json().catch(() => ({}));
        if (!active) return;
        if (!res.ok) {
          setFetchErr(data?.error || "Impossibile cercare nella rubrica clienti.");
          setClients([]);
        } else {
          setClients(Array.isArray(data?.clients) ? data.clients : []);
        }
      } catch {
        if (active) setFetchErr("Errore di connessione durante la ricerca clienti.");
      } finally {
        if (active) setLoading(false);
      }
    }, 240);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [open, query, excludeClientId]);

  if (!open) return null;

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(20,18,16,0.58)",
        backdropFilter: "blur(3px)",
        zIndex: 9998,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "1.2rem",
      }}
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        style={{
          background: "#fff",
          borderRadius: "16px",
          padding: "1.6rem",
          width: "100%",
          maxWidth: "560px",
          maxHeight: "90vh",
          overflowY: "auto",
          boxShadow: "0 24px 60px rgba(0,0,0,0.28)",
          fontFamily: "'Outfit', sans-serif",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "0.75rem", marginBottom: "0.9rem" }}>
          <div>
            <h3 style={{ margin: 0, fontSize: "1.22rem", color: "#1e1b18", fontWeight: 800 }}>
              {title}
            </h3>
            {subtitle && (
              <p style={{ margin: "0.25rem 0 0 0", fontSize: "0.84rem", color: "#64748b" }}>
                {subtitle}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Chiudi finestra"
            style={{
              background: "#f1f5f9",
              border: "none",
              width: "32px",
              height: "32px",
              borderRadius: "999px",
              fontSize: "1rem",
              cursor: "pointer",
              color: "#475569",
              fontWeight: 700,
              flexShrink: 0,
            }}
          >
            ✕
          </button>
        </div>

        <div style={{ marginBottom: "0.85rem" }}>
          <label
            style={{
              display: "block",
              fontSize: "0.75rem",
              fontWeight: 700,
              textTransform: "uppercase",
              color: "#64748b",
              marginBottom: "0.3rem",
            }}
          >
            Cerca cliente nel CRM (nome, cognome, telefono, email o codice CLI)
          </label>
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Es. Marco Rossi, 333 1234567, CLI-..."
            autoFocus
            style={{
              width: "100%",
              padding: "0.65rem 0.85rem",
              borderRadius: "10px",
              border: "1.5px solid #cbd5e1",
              fontSize: "0.94rem",
              fontFamily: "inherit",
              background: "#faf8f5",
              color: "#1e1b18",
            }}
          />
        </div>

        <div
          style={{
            border: "1px solid #e2e8f0",
            borderRadius: "12px",
            maxHeight: "260px",
            overflowY: "auto",
            background: "#fcfcfd",
            marginBottom: "0.9rem",
          }}
        >
          {loading ? (
            <div style={{ padding: "1.4rem", textAlign: "center", fontSize: "0.86rem", color: "#64748b" }}>
              Ricerca profili in corso...
            </div>
          ) : fetchErr ? (
            <div style={{ padding: "1.2rem", textAlign: "center", fontSize: "0.85rem", color: "#dc2626" }}>
              {fetchErr}
            </div>
          ) : clients.length === 0 ? (
            <div style={{ padding: "1.4rem", textAlign: "center", fontSize: "0.86rem", color: "#64748b" }}>
              Nessun cliente trovato con questa ricerca. Prova con nome o ultime cifre del telefono.
            </div>
          ) : (
            clients.map((c) => {
              const isSel = selected?.id === c.id;
              const fullName = `${c.nome} ${c.cognome}`.trim() || "Cliente";
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setSelected(c)}
                  style={{
                    width: "100%",
                    textAlign: "left",
                    padding: "0.75rem 0.9rem",
                    border: "none",
                    borderBottom: "1px solid #f1f5f9",
                    background: isSel ? "#fff7ed" : "transparent",
                    cursor: "pointer",
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: "0.75rem",
                    fontFamily: "inherit",
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "0.45rem", flexWrap: "wrap" }}>
                      <strong style={{ color: "#1e1b18", fontSize: "0.92rem" }}>
                        {isSel ? "✅ " : ""}
                        {fullName}
                        {c.partner ? ` & ${c.partner}` : ""}
                      </strong>
                      <code style={{ fontSize: "0.72rem", background: "#f1f5f9", padding: "0.1rem 0.4rem", borderRadius: "5px", color: "#475569" }}>
                        {c.codice_cliente}
                      </code>
                      {c.crmVerified && (
                        <span style={{ fontSize: "0.68rem", fontWeight: 800, background: "#dcfce7", color: "#166534", padding: "0.1rem 0.45rem", borderRadius: "999px" }}>
                          Verificato
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: "0.78rem", color: "#64748b", marginTop: "0.18rem", wordBreak: "break-word" }}>
                      {c.telefono ? `📞 ${c.telefono}` : "📞 —"}
                      {c.telefoni_secondari.length > 0 ? ` (+${c.telefoni_secondari.length})` : ""}
                      {" · "}
                      {c.email ? `✉️ ${c.email}` : "✉️ —"}
                    </div>
                  </div>
                  <span
                    style={{
                      fontSize: "0.72rem",
                      fontWeight: 700,
                      background: c.eventsCount > 0 ? "#e0f2fe" : "#f1f5f9",
                      color: c.eventsCount > 0 ? "#0369a1" : "#64748b",
                      padding: "0.2rem 0.55rem",
                      borderRadius: "999px",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {c.eventsCount} {c.eventsCount === 1 ? "evento" : "eventi"}
                  </span>
                </button>
              );
            })
          )}
        </div>

        {checkboxLabel && (
          <label
            style={{
              display: "flex",
              alignItems: "flex-start",
              gap: "0.55rem",
              fontSize: "0.83rem",
              color: "#334155",
              marginBottom: "0.8rem",
              cursor: "pointer",
            }}
          >
            <input
              type="checkbox"
              checked={optChecked}
              onChange={(e) => setOptChecked(e.target.checked)}
              style={{ marginTop: "0.2rem" }}
            />
            <span>{checkboxLabel}</span>
          </label>
        )}

        {noticeText && (
          <div
            style={{
              padding: "0.68rem 0.85rem",
              borderRadius: "10px",
              background: "#f0fdf4",
              border: "1px solid #bbf7d0",
              color: "#166534",
              fontSize: "0.8rem",
              fontWeight: 600,
              marginBottom: "0.9rem",
            }}
          >
            🔒 {noticeText}
          </div>
        )}

        {error && (
          <div style={{ color: "#dc2626", fontSize: "0.84rem", fontWeight: 600, marginBottom: "0.75rem" }}>
            ⚠️ {error}
          </div>
        )}

        <div style={{ display: "flex", justifyContent: "flex-end", gap: "0.6rem" }}>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            style={{
              padding: "0.6rem 1.05rem",
              borderRadius: "9px",
              border: "1px solid #cbd5e1",
              background: "#fff",
              color: "#475569",
              fontWeight: 700,
              fontSize: "0.88rem",
              cursor: "pointer",
              fontFamily: "inherit",
            }}
          >
            Annulla
          </button>
          <button
            type="button"
            disabled={!selected || busy}
            onClick={() => selected && onConfirm(selected, optChecked)}
            style={{
              padding: "0.6rem 1.15rem",
              borderRadius: "9px",
              border: "none",
              background: !selected || busy ? "#cbd5e1" : "linear-gradient(90deg, #e58c2c 0%, #c2410c 100%)",
              color: "#fff",
              fontWeight: 800,
              fontSize: "0.88rem",
              cursor: !selected || busy ? "not-allowed" : "pointer",
              fontFamily: "inherit",
            }}
          >
            {busy ? "Salvataggio..." : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
