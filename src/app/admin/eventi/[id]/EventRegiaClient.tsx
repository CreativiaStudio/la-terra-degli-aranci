"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { formatEuro } from "@/lib/contractPayments";
import { formatClientCode, formatEventCode } from "@/lib/gcalSmartParser";
import { splitGross, euroToCents } from "@/lib/eventLedger";
import type {
  Payment,
  PaymentMethod,
  Company,
  PaymentNature,
  EventLedger,
  QuoteChange,
} from "@/lib/eventLedger";
import type { EmailOutboxRecord, Quote, ServiceTicket } from "@/lib/localDb";
import EmailComposerPreviewPanel from "@/components/admin/EmailComposerPreviewPanel";
import { getTurnoTime, checkVenueConflict } from "@/lib/eventStage";
import type { EventStageInfo } from "@/lib/eventStage";
import { getEventFreezeStatus, type EventFreezeStatus } from "@/lib/eventWindow";
import {
  WEDDING_DIARY_SECTIONS,
  computeDiaryProgress,
  isDiaryFieldFilled,
} from "@/app/cliente/components/weddingDiaryFields";
import { recordPaymentAction, cancelPaymentAction } from "@/app/admin/cassa/paymentActions";
import { savePlannerNoteAction, type PlannerNoteEntry } from "@/app/planner/actions";
import { EVENT_CATEGORY_OPTIONS } from "@/lib/statisticheEngine";
import { openGoogleCalendarPopup } from "@/lib/gcalUrl";
import {
  rescheduleEventAction,
  updateServiceTicketStatusAction,
  logCoccolaSentAction,
  saveCoccolaCustomTextAction,
  sendCoccolaEmailSesAction,
  updateEventCategoryAction,
  type CoccolaLogEntry,
  type CoccolaTemplateKey,
  type CoccolaCustomTexts,
} from "./actions";

/* ------------------------------------------------------------------ */
/* Props & costanti                                                    */
/* ------------------------------------------------------------------ */

interface EventRegiaClientProps {
  quote: Quote;
  payments: Payment[];
  changes: QuoteChange[];
  tickets: ServiceTicket[];
  diary: Record<string, any> | null;
  ledger: EventLedger;
  stage: EventStageInfo;
  today: string;
  conflictQuotes: Array<Partial<Quote>>;
  contractPdfUrl: string | null;
  isSigned: boolean;
  awaitingDeposit?: boolean;
  hasPendingOption: boolean;
  initialTab: TabKey;
  plannerNoteEntry?: PlannerNoteEntry | null;
  initialCoccolaLogs?: CoccolaLogEntry[];
  initialCoccolaCustomTexts?: CoccolaCustomTexts;
  initialEmailRecords?: EmailOutboxRecord[];
  gcalWriteEnabled?: boolean;
  gcalEventUrl?: string | null;
}

type TabKey = "panoramica" | "servizi" | "ticket" | "cassa" | "comunicazioni" | "diario" | "ospiti";

const TABS: Array<{ key: TabKey; label: string; icon: string }> = [
  { key: "panoramica", label: "Panoramica", icon: "📋" },
  { key: "servizi", label: "Servizi", icon: "🍽️" },
  { key: "ticket", label: "Richieste Sposi", icon: "🎫" },
  { key: "cassa", label: "Cassa", icon: "💶" },
  { key: "comunicazioni", label: "Comunicazioni", icon: "✉️" },
  { key: "diario", label: "Diario", icon: "📖" },
  { key: "ospiti", label: "Ospiti", icon: "👥" },
];

const TICKET_STATUS_META: Record<
  ServiceTicket["status"],
  { label: string; bg: string; color: string }
> = {
  nuovo: { label: "Nuovo", bg: "#e0e7ff", color: "#3730a3" },
  in_valutazione: { label: "In valutazione", bg: "#fef9c3", color: "#854d0e" },
  approvato: { label: "Approvato", bg: "#dcfce7", color: "#166534" },
  rifiutato: { label: "Rifiutato", bg: "#fee2e2", color: "#b91c1c" },
};

const METODO_LABELS: Record<string, string> = {
  bonifico: "Bonifico",
  contanti: "Contanti",
  assegno: "Assegno",
  pos: "Carta / POS",
  altro: "Altro",
};

const COMPANY_LABELS: Record<string, string> = {
  santo_stefano: "Santo Stefano S.r.l.",
  iovino: "Iovino Banqueting S.r.l.",
};

/* ------------------------------------------------------------------ */
/* Helper puri                                                         */
/* ------------------------------------------------------------------ */

function formatDate(iso?: string | null): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso ?? ""));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "—";
}

function itemGrossCents(item: any): number {
  const direct = Number(item?.totale);
  if (Number.isFinite(direct) && direct !== 0) return euroToCents(direct);
  const unit = Number(item?.prezzo_unitario ?? item?.prezzoUnitario ?? 0);
  const qty = Number(item?.quantita ?? 1);
  return euroToCents((Number.isFinite(unit) ? unit : 0) * (Number.isFinite(qty) ? qty : 1));
}

function formulaLabel(quote: Quote): string {
  const raw = String(
    (quote as any).formula_opzione ?? (quote as any).tipo_esclusiva ?? ""
  ).toLowerCase();
  if (raw === "esclusiva") return "Esclusiva";
  if (raw === "sala_tufo" || raw.includes("tufo")) return "Sala Tufo";
  if (raw === "sala_bianca" || raw.includes("bianca")) return "Sala Bianca";
  if (raw === "semi_esclusiva") return "Semi-Esclusiva";
  return raw ? raw : "—";
}

function digitsOnly(value: unknown): string {
  return String(value ?? "").replace(/[^\d+]/g, "");
}

/* ------------------------------------------------------------------ */
/* Component                                                           */
/* ------------------------------------------------------------------ */

export default function EventRegiaClient({
  quote,
  payments,
  changes,
  tickets,
  diary,
  ledger,
  stage,
  today,
  conflictQuotes,
  contractPdfUrl,
  isSigned,
  awaitingDeposit = false,
  hasPendingOption,
  initialTab,
  plannerNoteEntry = null,
  initialCoccolaLogs = [],
  initialCoccolaCustomTexts = {},
  initialEmailRecords = [],
  gcalWriteEnabled = false,
  gcalEventUrl = null,
}: EventRegiaClientProps) {
  const router = useRouter();
  const [tab, setTab] = useState<TabKey>(initialTab);
  const [saving, setSaving] = useState(false);
  const isWeddingEvent = Boolean(
    String(quote.tipo_evento || "").toLowerCase() === "wedding" ||
      /matrimon|wedding/i.test(String((quote as any).sotto_tipo_evento || ""))
  );
  const visibleTabs = useMemo(
    () =>
      TABS.filter((t) => {
        if (t.key === "diario") return isWeddingEvent || Boolean(diary);
        return true;
      }),
    [isWeddingEvent, diary]
  );
  const isReadOnlyGCalSchedule = Boolean(
    !gcalWriteEnabled &&
      (String(quote.id ?? "").startsWith("gcal-ev-") ||
        (quote as any).gcal_id ||
        (quote as any).source === "google_calendar")
  );

  const selectTab = (key: TabKey) => {
    setTab(key);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("tab", key);
      window.history.replaceState(null, "", url.toString());
    }
  };

  const pendingTickets = tickets.filter(
    (t) => t.status === "nuovo" || t.status === "in_valutazione"
  );
  const pendingTicketsCount = pendingTickets.length;

  const client = (quote as any).clients ?? {};
  const items: any[] = Array.isArray(quote.items) ? (quote.items as any[]) : [];
  const turno = getTurnoTime(String((quote as any).turno ?? ""));

  const canoneCents = useMemo(() => {
    if (quote.canone_cents != null) return Number(quote.canone_cents);
    if (quote.canone != null) return euroToCents(quote.canone);
    if (items.length === 0) {
      return euroToCents(quote.prezzo ?? quote.totale ?? quote.totale_calcolato ?? 0);
    }
    return 0;
  }, [quote, items.length]);

  const bozzaCents = euroToCents(quote.totale_calcolato ?? 0);

  const validPayments = payments.filter((p) => p && p.stato !== "annullato");
  const displayPayments = [...payments].sort((a, b) =>
    String(b.data_incasso).localeCompare(String(a.data_incasso))
  );
  const freezeStatus = useMemo(
    () => getEventFreezeStatus((quote as any).data_evento, today),
    [quote, today]
  );
  const statementPdfUrl = quote?.id
    ? `/api/estratto-conto?quoteId=${encodeURIComponent(String(quote.id))}`
    : null;

  const guests = {
    adulti: Number((quote as any).ospiti_adulti ?? (quote as any).numero_ospiti ?? 0) || 0,
    bambini: Number((quote as any).ospiti_bambini ?? 0) || 0,
    celiaci: Number((quote as any).ospiti_celiaci ?? 0) || 0,
    veg: Number((quote as any).ospiti_vegani ?? (quote as any).ospiti_vegetariani ?? 0) || 0,
    intolleranze: Number((quote as any).ospiti_intolleranze ?? 0) || 0,
    staff: Number((quote as any).ospiti_staff ?? 0) || 0,
  };

  /* ----------------------------- Incasso ---------------------------- */
  const [payOpen, setPayOpen] = useState(false);
  const [payError, setPayError] = useState("");
  const [payForm, setPayForm] = useState<{
    importo: string;
    data: string;
    metodo: PaymentMethod;
    incassato_da: Company;
    natura: PaymentNature;
    riferimento: string;
    note: string;
  }>({
    importo: "",
    data: today,
    metodo: "bonifico",
    incassato_da: "santo_stefano",
    natura: "ufficiale",
    riferimento: "",
    note: "",
  });

  const cashOverLimit =
    payForm.metodo === "contanti" && Number(payForm.importo.replace(",", ".")) > 4999;

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    const amount = Number(payForm.importo.replace(",", "."));
    if (!Number.isFinite(amount) || amount <= 0) {
      setPayError("Inserisci un importo valido.");
      return;
    }
    if (payForm.metodo === "contanti" && amount > 4999) {
      setPayError("Limite di legge: gli incassi in contanti non possono superare € 4.999.");
      return;
    }
    setSaving(true);
    setPayError("");
    const res = await recordPaymentAction({
      quote_id: String(quote.id),
      data_incasso: payForm.data,
      importo_cents: Math.round(amount * 100),
      metodo: payForm.metodo,
      incassato_da: payForm.incassato_da,
      natura: payForm.natura,
      riferimento: payForm.riferimento || undefined,
      note: payForm.note || undefined,
    });
    setSaving(false);
    if (!res.success) {
      setPayError(res.error || "Errore durante la registrazione.");
      return;
    }
    setPayOpen(false);
    setPayForm({ importo: "", data: today, metodo: "bonifico", incassato_da: "santo_stefano", natura: "ufficiale", riferimento: "", note: "" });
    router.refresh();
  };

  /* --------------------------- Annulla pagamento -------------------- */
  const [cancelTarget, setCancelTarget] = useState<Payment | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [cancelError, setCancelError] = useState("");

  const handleCancelPayment = async () => {
    if (!cancelTarget) return;
    if (cancelReason.trim().length < 3) {
      setCancelError("Motivo obbligatorio (minimo 3 caratteri).");
      return;
    }
    setSaving(true);
    setCancelError("");
    const res = await cancelPaymentAction(cancelTarget.id, cancelReason.trim());
    setSaving(false);
    if (!res.success) {
      setCancelError(res.error || "Errore durante l'annullamento.");
      return;
    }
    setCancelTarget(null);
    setCancelReason("");
    router.refresh();
  };

  /* ----------------------------- Sposta data ------------------------ */
  const [moveOpen, setMoveOpen] = useState(false);
  const [moveError, setMoveError] = useState("");
  const [moveForm, setMoveForm] = useState<{
    data: string;
    turno: "pranzo" | "cena";
    formula: "esclusiva" | "sala_bianca" | "sala_tufo";
  }>({
    data: String((quote as any).data_evento ?? "").slice(0, 10) || today,
    turno: String((quote as any).turno ?? "") === "cena" ? "cena" : "pranzo",
    formula: "esclusiva",
  });

  const moveConflict = useMemo(
    () =>
      checkVenueConflict(moveForm.data, moveForm.turno, moveForm.formula, conflictQuotes, String(quote.id)),
    [moveForm, conflictQuotes, quote.id]
  );

  const handleReschedule = async () => {
    setSaving(true);
    setMoveError("");
    const res = await rescheduleEventAction({
      quoteId: String(quote.id),
      data_evento: moveForm.data,
      turno: moveForm.turno,
      formula: moveForm.formula,
    });
    setSaving(false);
    if (!res.success) {
      setMoveError(res.error || "Errore durante lo spostamento.");
      return;
    }
    setMoveOpen(false);
    router.refresh();
  };

  /* --------------------------- Stampa cucina ------------------------ */
  const printKitchenSheet = () => {
    const rows = [
      ["Adulti", guests.adulti],
      ["Bambini", guests.bambini],
      ["Menu speciali / senza lattosio", guests.celiaci],
      ["Vegani / Vegetariani", guests.veg],
      ["Intolleranze specifiche", guests.intolleranze],
      ["Staff / Fornitori", guests.staff],
    ]
      .map(
        ([label, value]) =>
          `<tr><td style="padding:6px 12px;border-bottom:1px solid #ddd">${label}</td><td style="padding:6px 12px;border-bottom:1px solid #ddd;text-align:right;font-weight:700">${value}</td></tr>`
      )
      .join("");

    const note = String((quote as any).note_ospiti ?? (quote as any).note_visita_segreteria ?? "");
    const html = `<!doctype html><html lang="it"><head><meta charset="utf-8"><title>Scheda Cucina Iovino — ${client.nome ?? ""} ${
      client.cognome ?? ""
    }</title></head>
      <body style="font-family:Arial,sans-serif;padding:32px;color:#222">
        <h1 style="margin:0 0 4px 0">Scheda Cucina — Iovino Banqueting</h1>
        <p style="margin:0 0 20px 0;color:#666">La Terra degli Aranci — ${client.nome ?? ""} ${
          client.cognome ?? ""
        } • ${formatDate((quote as any).data_evento)} • Turno ${turno.label} ${turno.time}</p>
        <table style="border-collapse:collapse;width:100%;max-width:420px">${rows}</table>
        ${note ? `<h3 style="margin-top:24px">Note alimentari / dettagli</h3><p style="white-space:pre-wrap">${note}</p>` : ""}
        <p style="margin-top:32px;color:#999;font-size:12px">Documento generato senza prezzi — solo informazioni operative di cucina.</p>
      </body></html>`;

    const win = window.open("", "_blank", "width=800,height=900");
    if (!win) return;
    win.document.write(html);
    win.document.close();
    win.focus();
    win.print();
  };

  /* ------------------------------------------------------------------ */
  /* Render                                                              */
  /* ------------------------------------------------------------------ */

  const prossima = ledger.prossima_scadenza;

  return (
    <div style={{ maxWidth: "1250px", margin: "0 auto", fontFamily: "'Outfit', sans-serif", color: "#2c2a27" }}>
      <div style={{ marginBottom: "1rem" }}>
        <Link href="/admin/eventi" style={{ color: "#6a6764", textDecoration: "none", fontWeight: 600 }}>
          ← Tutti gli Eventi
        </Link>
      </div>

      {/* -------------------------- Testata fissa ---------------------- */}
      <header
        style={{
          background: "linear-gradient(135deg, #ffffff 0%, #fffbf5 100%)",
          borderRadius: "16px",
          border: "1px solid #efe7db",
          boxShadow: "0 10px 40px rgba(0,0,0,0.04)",
          padding: "1.8rem 2rem",
          marginBottom: "1.5rem",
        }}
      >
        <div style={{ display: "flex", flexWrap: "wrap", gap: "1rem", justifyContent: "space-between", alignItems: "flex-start" }}>
          <div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", alignItems: "center" }}>
              <span style={{ textTransform: "uppercase", letterSpacing: "2px", fontSize: "0.75rem", color: "#e58c2c", fontWeight: 800 }}>
                Dettaglio Evento • {formatEventCode(String(quote.id ?? ""), (quote as any).contract_code)}
              </span>
              {(quote.client_id || client.id) && (
                <Link
                  href={`/admin/clienti/${quote.client_id || client.id}`}
                  style={{
                    fontSize: "0.74rem",
                    fontWeight: 700,
                    color: "#7c3f08",
                    background: "#fff7ed",
                    border: "1px solid #fed7aa",
                    padding: "0.18rem 0.55rem",
                    borderRadius: "999px",
                    textDecoration: "none",
                  }}
                  title="Apri la scheda anagrafica CRM del cliente collegato a questo evento"
                >
                  👤 Scheda Cliente ({formatClientCode(String(quote.client_id || client.id))})
                </Link>
              )}
            </div>
            <h1 style={{ margin: "0.3rem 0 0.4rem", fontFamily: "serif", fontSize: "2rem", color: "#1e1b18" }}>
              {client.nome ?? "Cliente"} {client.cognome ?? ""}
              {(client as any).sposera_nome || (client as any).partner ? (
                <span style={{ color: "#c2410c", fontSize: "1.4rem" }}>
                  {" "}&amp; {(client as any).sposera_nome || (client as any).partner}
                </span>
              ) : null}
            </h1>
            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.6rem", alignItems: "center", color: "#6a6764", fontSize: "0.95rem" }}>
              <span>📅 {formatDate((quote as any).data_evento)}</span>
              <span>•</span>
              <span>{turno.isPranzo ? "☀️" : "🌙"} {turno.label} {turno.time}</span>
              <span>•</span>
              <span>🏛️ {formulaLabel(quote)}</span>
              <span>•</span>
              <span>👥 {guests.adulti} ospiti stimati</span>
            </div>
          </div>
          <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: "0.5rem" }}>
            <span
              style={{
                background: stage.badgeColor,
                color: "#fff",
                padding: "0.5rem 1.1rem",
                borderRadius: "999px",
                fontWeight: 700,
                fontSize: "0.85rem",
                boxShadow: "0 4px 14px rgba(0,0,0,0.12)",
              }}
              title={stage.descrizione}
            >
              {stage.label}
            </span>
            {isSigned && !awaitingDeposit && (
              <span style={{ fontSize: "0.78rem", fontWeight: 700, color: "#16a34a" }}>✍️ Contratto firmato</span>
            )}
            {awaitingDeposit && (
              <button
                type="button"
                onClick={() => {
                  selectTab("cassa");
                  setPayOpen(true);
                }}
                title="Data fissata su Google Calendar (?) senza acconto registrato: clicca per registrare l'acconto e rimuovere il ?"
                style={{
                  background: "#fff7ed",
                  color: "#9a3412",
                  border: "1.5px solid #e58c2c",
                  padding: "0.3rem 0.8rem",
                  borderRadius: "999px",
                  fontSize: "0.76rem",
                  fontWeight: 800,
                  cursor: "pointer",
                  fontFamily: "inherit",
                }}
              >
                ❓ Conferma senza acconto (?) · Registra Acconto
              </button>
            )}
            {hasPendingOption && (
              <span style={{ fontSize: "0.78rem", fontWeight: 700, color: "#d97706" }}>⏳ Opzione / Allegato in attesa</span>
            )}
          </div>
        </div>

        {/* KPI */}
        <div className="tda-kpi-grid-compact" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(145px, 1fr))", gap: "1rem", marginTop: "1.6rem" }}>
          <Kpi label="Concordato" value={formatEuro(ledger.concordato_cents / 100)} accent="#1e1b18" />
          <Kpi label="Incassato Reale" value={formatEuro(ledger.incassato_cents / 100)} accent="#16a34a" />
          <Kpi label="Residuo" value={formatEuro(ledger.residuo_cents / 100)} accent="#e58c2c" />
          <Kpi
            label="Prossima Scadenza"
            value={prossima ? `${prossima.label} al ${formatDate(prossima.scadenza)}` : "Nessuna scadenza"}
            accent="#2563eb"
            small
          />
        </div>

        {/* STATO AVANZAMENTO PAGAMENTI & SCADENZARIO RATE (Fascicolo Unico Cockpit) */}
        {(() => {
          const incassato = ledger.incassato_cents || 0;
          const concordato = ledger.concordato_cents || 0;
          const residuo = ledger.residuo_cents || 0;
          const pct = concordato > 0 ? Math.min(100, Math.round((incassato / concordato) * 100)) : (incassato > 0 ? 100 : 0);

          const caparra = ledger.rate.find((r) => r.key === "caparra");
          const secondo = ledger.rate.find((r) => r.key === "secondo_acconto");
          const saldo = ledger.rate.find((r) => r.key === "saldo");

          const getDaysLeft = (scadenzaIso?: string | null) => {
            if (!scadenzaIso) return null;
            const diff = Math.ceil((new Date(scadenzaIso).getTime() - new Date(today).getTime()) / (1000 * 3600 * 24));
            return Number.isFinite(diff) ? diff : null;
          };

          return (
            <div
              style={{
                marginTop: "1.4rem",
                padding: "1.2rem 1.4rem",
                borderRadius: "14px",
                background: "#ffffff",
                border: "1px solid #e8e2d9",
                boxShadow: "0 4px 18px rgba(0,0,0,0.03)",
              }}
            >
              {/* Barra di avanzamento globale */}
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", flexWrap: "wrap", gap: "0.6rem", marginBottom: "0.6rem" }}>
                <div>
                  <span style={{ fontSize: "0.7rem", textTransform: "uppercase", letterSpacing: "1.5px", fontWeight: 800, color: "#8a847c" }}>
                    FASCICOLO ECONOMICO · COCKPIT INCASSI
                  </span>
                  <div style={{ display: "flex", alignItems: "center", gap: "0.6rem", marginTop: "0.2rem" }}>
                    <h3 style={{ margin: 0, fontSize: "1.15rem", color: "#1e1b18" }}>
                      💳 Stato Avanzamento Pagamenti
                    </h3>
                    <span
                      style={{
                        fontSize: "0.75rem",
                        fontWeight: 800,
                        padding: "0.2rem 0.6rem",
                        borderRadius: "999px",
                        background: pct === 100 ? "#dcfce7" : pct >= 50 ? "#fef3c7" : "#e0e7ff",
                        color: pct === 100 ? "#166534" : pct >= 50 ? "#92400e" : "#3730a3",
                      }}
                    >
                      {pct}% INCASSATO
                    </span>
                  </div>
                </div>
                <div style={{ textAlign: "right" }}>
                  <span style={{ fontSize: "0.82rem", color: "#6a6764" }}>
                    Incassato <strong>{formatEuro(incassato / 100)}</strong> su {formatEuro(concordato / 100)}
                  </span>
                  <span style={{ fontSize: "0.82rem", color: residuo > 0 ? "#e58c2c" : "#16a34a", fontWeight: 700, marginLeft: "0.6rem" }}>
                    (Residuo: {formatEuro(residuo / 100)})
                  </span>
                </div>
              </div>

              {/* Visual Track */}
              <div
                style={{
                  width: "100%",
                  height: "14px",
                  borderRadius: "999px",
                  background: "#f1f5f9",
                  overflow: "hidden",
                  border: "1px solid #e2e8f0",
                  marginBottom: "1.1rem",
                }}
              >
                <div
                  style={{
                    width: `${pct}%`,
                    height: "100%",
                    borderRadius: "999px",
                    background: pct === 100
                      ? "#16a34a"
                      : "linear-gradient(90deg, #16a34a 0%, #e58c2c 100%)",
                    transition: "width 0.4s ease",
                  }}
                />
              </div>

              {/* Griglia 3 Milestones / Rate */}
              {concordato === 0 && incassato === 0 && (!caparra || caparra.importo_cents <= 0) ? (
                <div
                  style={{
                    padding: "0.95rem 1.1rem",
                    borderRadius: "10px",
                    background: "#faf8f5",
                    border: "1px dashed #d6cfc4",
                    fontSize: "0.84rem",
                    color: "#57534e",
                    lineHeight: 1.5,
                  }}
                >
                  📋 <strong>Nessun piano rate o contratto economico attivo in cassa</strong> (evento storico o importato da Google Calendar). I movimenti di cassa si tracciano da oggi in poi: usa <strong>+ Registra Incasso</strong> se registri acconti o pagamenti.
                </div>
              ) : (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(230px, 1fr))", gap: "0.8rem" }}>
                {/* 1° Acconto */}
                {(() => {
                  const r = caparra;
                  if (!r || r.importo_cents <= 0) return null;
                  const isSaldata = r.stato === "saldata";
                  return (
                    <div
                      style={{
                        padding: "0.85rem",
                        borderRadius: "10px",
                        background: isSaldata ? "#f0fdf4" : "#fdfbf7",
                        border: `1.5px solid ${isSaldata ? "#bbf7d0" : "#eedec8"}`,
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: "0.3rem" }}>
                        <div>
                          <div style={{ fontSize: "0.7rem", fontWeight: 800, textTransform: "uppercase", color: "#2563eb", letterSpacing: "0.5px" }}>
                            1. Caparra Confirmatoria
                          </div>
                          <div style={{ fontSize: "0.74rem", color: "#64748b" }}>Santo Stefano S.r.l.</div>
                        </div>
                        <span
                          style={{
                            fontSize: "0.68rem",
                            fontWeight: 800,
                            padding: "0.2rem 0.5rem",
                            borderRadius: "999px",
                            background: isSaldata ? "#dcfce7" : "#fee2e2",
                            color: isSaldata ? "#166534" : "#b91c1c",
                          }}
                        >
                          {isSaldata ? "✅ Saldata" : "⚠️ Da Saldare"}
                        </span>
                      </div>
                      <div style={{ fontSize: "1.15rem", fontWeight: 800, color: "#1e1b18" }}>
                        {formatEuro(r.importo_cents / 100)}
                      </div>
                      <div style={{ fontSize: "0.74rem", color: "#6a6764", marginTop: "0.2rem" }}>
                        Coperto: <strong>{formatEuro(r.coperto_cents / 100)}</strong> · Alla firma
                      </div>
                    </div>
                  );
                })()}

                {/* 2° Acconto */}
                {(() => {
                  const r = secondo;
                  if (!r || r.importo_cents <= 0) return null;
                  const isSaldata = r.stato === "saldata";
                  const daysLeft = getDaysLeft(r.scadenza);
                  const isOverdue = daysLeft !== null && daysLeft < 0 && !isSaldata;
                  const isUrgent = daysLeft !== null && daysLeft >= 0 && daysLeft <= 30 && !isSaldata;

                  return (
                    <div
                      style={{
                        padding: "0.85rem",
                        borderRadius: "10px",
                        background: isSaldata ? "#f0fdf4" : isOverdue ? "#fef2f2" : isUrgent ? "#fffbeb" : "#faf8f5",
                        border: `1.5px solid ${isSaldata ? "#bbf7d0" : isOverdue ? "#fca5a5" : isUrgent ? "#fde68a" : "#e2e8f0"}`,
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: "0.3rem" }}>
                        <div>
                          <div style={{ fontSize: "0.7rem", fontWeight: 800, textTransform: "uppercase", color: "#7c3aed", letterSpacing: "0.5px" }}>
                            2. Secondo Acconto
                          </div>
                          <div style={{ fontSize: "0.74rem", color: "#64748b" }}>Iovino Banqueting S.r.l.</div>
                        </div>
                        <span
                          style={{
                            fontSize: "0.68rem",
                            fontWeight: 800,
                            padding: "0.2rem 0.5rem",
                            borderRadius: "999px",
                            background: isSaldata ? "#dcfce7" : isOverdue ? "#fee2e2" : isUrgent ? "#ffedd5" : "#f1f5f9",
                            color: isSaldata ? "#166534" : isOverdue ? "#b91c1c" : isUrgent ? "#c2410c" : "#475569",
                          }}
                        >
                          {isSaldata
                            ? "✅ Saldata"
                            : isOverdue
                            ? `🚨 Scaduta (${Math.abs(daysLeft!)}gg fa)`
                            : isUrgent
                            ? `⏳ Scade in ${daysLeft}gg`
                            : "📆 In programma"}
                        </span>
                      </div>
                      <div style={{ fontSize: "1.15rem", fontWeight: 800, color: "#1e1b18" }}>
                        {formatEuro(r.importo_cents / 100)}
                      </div>
                      <div style={{ fontSize: "0.74rem", color: "#6a6764", marginTop: "0.2rem" }}>
                        Coperto: <strong>{formatEuro(r.coperto_cents / 100)}</strong> · A -6 mesi ({formatDate(r.scadenza)})
                      </div>
                    </div>
                  );
                })()}

                {/* Saldo Finale */}
                {(() => {
                  const r = saldo;
                  if (!r || r.importo_cents <= 0) return null;
                  const isSaldata = r.stato === "saldata";
                  const daysLeft = getDaysLeft(r.scadenza);
                  const isOverdue = daysLeft !== null && daysLeft < 0 && !isSaldata;
                  const isUrgent = daysLeft !== null && daysLeft >= 0 && daysLeft <= 15 && !isSaldata;

                  return (
                    <div
                      style={{
                        padding: "0.85rem",
                        borderRadius: "10px",
                        background: isSaldata ? "#f0fdf4" : isOverdue ? "#fef2f2" : isUrgent ? "#fffbeb" : "#faf8f5",
                        border: `1.5px solid ${isSaldata ? "#bbf7d0" : isOverdue ? "#fca5a5" : isUrgent ? "#fde68a" : "#e2e8f0"}`,
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: "0.3rem" }}>
                        <div>
                          <div style={{ fontSize: "0.7rem", fontWeight: 800, textTransform: "uppercase", color: "#059669", letterSpacing: "0.5px" }}>
                            3. Saldo Finale
                          </div>
                          <div style={{ fontSize: "0.74rem", color: "#64748b" }}>Ripartito SS/Iovino</div>
                        </div>
                        <span
                          style={{
                            fontSize: "0.68rem",
                            fontWeight: 800,
                            padding: "0.2rem 0.5rem",
                            borderRadius: "999px",
                            background: isSaldata ? "#dcfce7" : isOverdue ? "#fee2e2" : isUrgent ? "#ffedd5" : "#f1f5f9",
                            color: isSaldata ? "#166534" : isOverdue ? "#b91c1c" : isUrgent ? "#c2410c" : "#475569",
                          }}
                        >
                          {isSaldata
                            ? "✅ Saldato"
                            : isOverdue
                            ? `🚨 Scaduto (${Math.abs(daysLeft!)}gg fa)`
                            : isUrgent
                            ? `⏳ Scade in ${daysLeft}gg`
                            : "📆 A chiusura evento"}
                        </span>
                      </div>
                      <div style={{ fontSize: "1.15rem", fontWeight: 800, color: "#1e1b18" }}>
                        {formatEuro(r.importo_cents / 100)}
                      </div>
                      <div style={{ fontSize: "0.74rem", color: "#6a6764", marginTop: "0.2rem" }}>
                        Coperto: <strong>{formatEuro(r.coperto_cents / 100)}</strong> · A -10/15gg ({formatDate(r.scadenza)})
                      </div>
                    </div>
                  );
                })()}
              </div>
              )}
            </div>
          );
        })()}

        {/* Azioni rapide */}
        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.6rem", marginTop: "1.4rem" }}>
          <ActionButton primary onClick={() => { setPayError(""); setPayOpen(true); }}>
            + Registra Incasso
          </ActionButton>
          {digitsOnly(client.telefono) ? (
            <a
              href={`https://wa.me/${digitsOnly(client.telefono).replace(/^\+/, "")}?text=${encodeURIComponent(
                `Ciao ${client.nome ?? ""}, ti scriviamo da La Terra degli Aranci riguardo al vostro evento.`
              )}`}
              target="_blank"
              rel="noopener noreferrer"
              style={actionLinkStyle}
            >
              {isWeddingEvent ? "💬 WhatsApp Sposi" : "💬 WhatsApp Cliente"}
            </a>
          ) : (
            <span style={{ ...actionLinkStyle, opacity: 0.5, cursor: "not-allowed" }}>
              {isWeddingEvent ? "💬 WhatsApp Sposi" : "💬 WhatsApp Cliente"}
            </span>
          )}
          {contractPdfUrl ? (
            <a href={contractPdfUrl} target="_blank" rel="noopener noreferrer" style={actionLinkStyle}>
              📄 Contratto PDF
            </a>
          ) : (
            <span style={{ ...actionLinkStyle, opacity: 0.5, cursor: "not-allowed" }} title="Nessun PDF firmato disponibile">
              📄 Contratto PDF
            </span>
          )}
          {statementPdfUrl && (
            <a
              href={statementPdfUrl}
              target="_blank"
              rel="noopener noreferrer"
              style={{
                ...actionLinkStyle,
                background: freezeStatus.isFrozen ? "#fef3c7" : "#f0fdf4",
                borderColor: freezeStatus.isFrozen ? "#fcd34d" : "#bbf7d0",
                color: freezeStatus.isFrozen ? "#92400e" : "#166534",
                fontWeight: 700,
              }}
              title={
                freezeStatus.isFrozen
                  ? "Estratto Conto Definitivo (servizi congelati a -10 giorni per ordini fornitori)"
                  : "Estratto Conto Provvisorio (aggiornato dinamicamente con Allegati B e acconti)"
              }
            >
              📊 Estratto Conto PDF ({freezeStatus.isFrozen ? "Definitivo -10gg" : "Provvisorio"})
            </a>
          )}
          {isReadOnlyGCalSchedule && gcalEventUrl ? (
            <a
              href={gcalEventUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => {
                e.preventDefault();
                openGoogleCalendarPopup(gcalEventUrl);
              }}
              style={{
                ...actionLinkStyle,
                background: "#eff6ff",
                borderColor: "#bfdbfe",
                color: "#1d4ed8",
              }}
              title="In Sola Lettura Google Calendar, sposta data, orario o annulla direttamente su Google Calendar"
            >
              📅 Sposta / Modifica su GCal
            </a>
          ) : (
            <ActionButton onClick={() => { setMoveError(""); setMoveOpen(true); }}>📅 Sposta Data</ActionButton>
          )}
        </div>

        {ledger.avvisi.length > 0 && (
          <div style={{ marginTop: "1rem", display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
            {ledger.avvisi.map((a) => (
              <span key={a} style={{ background: "#fff7ed", border: "1px solid #f5c98a", color: "#9a5b12", padding: "0.25rem 0.7rem", borderRadius: "999px", fontSize: "0.78rem", fontWeight: 700 }}>
                ⚠️ {a}
              </span>
            ))}
          </div>
        )}
      </header>

      {/* ------------------------------- Tabs --------------------------- */}
      <nav className="tda-sym-tabs" style={{ display: "flex", gap: "0.4rem", flexWrap: "wrap", marginBottom: "1.4rem" }}>
        {visibleTabs.map((t) => {
          const active = tab === t.key;
          const baseLabel =
            t.key === "ticket" ? (isWeddingEvent ? "Richieste Sposi" : "Richieste Cliente") : t.label;
          const label =
            t.key === "ticket" && pendingTicketsCount > 0
              ? `${baseLabel} (${pendingTicketsCount})`
              : t.key === "comunicazioni" && initialEmailRecords.length > 0
                ? `${baseLabel} (${initialEmailRecords.length})`
                : baseLabel;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => selectTab(t.key)}
              style={{
                border: active ? "1px solid #e58c2c" : "1px solid #e6e1d8",
                background: active ? "#e58c2c" : "#fff",
                color: active ? "#fff" : "#514d48",
                padding: "0.6rem 1.1rem",
                borderRadius: "999px",
                cursor: "pointer",
                fontWeight: active ? 700 : 500,
                fontSize: "0.92rem",
                fontFamily: "inherit",
              }}
            >
              {t.icon} {label}
            </button>
          );
        })}
      </nav>

      <section aria-label="Contenuto scheda evento" style={{ paddingBottom: "3rem" }}>
        {tab === "panoramica" && (
          <PanoramicaTab
            quote={quote}
            client={client}
            changes={changes}
            payments={validPayments}
            stage={stage}
            plannerNoteEntry={plannerNoteEntry}
            emailCount={initialEmailRecords.length}
            coccolaCount={initialCoccolaLogs.length}
            onCategoryUpdated={() => router.refresh()}
            onGoToComunicazioni={() => selectTab("comunicazioni")}
          />
        )}
        {tab === "comunicazioni" && (
          <ComunicazioniTab
            quote={quote}
            client={client}
            stage={stage}
            freezeStatus={freezeStatus}
            initialCoccolaLogs={initialCoccolaLogs}
            initialCoccolaCustomTexts={initialCoccolaCustomTexts}
            initialEmailRecords={initialEmailRecords}
            isWedding={isWeddingEvent}
          />
        )}
        {tab === "servizi" && (
          <ServiziTab
            quote={quote}
            items={items}
            canoneCents={canoneCents}
            ledger={ledger}
            bozzaCents={bozzaCents}
            pendingTicketsCount={pendingTicketsCount}
            freezeStatus={freezeStatus}
            onGoToTickets={() => selectTab("ticket")}
          />
        )}
        {tab === "ticket" && (
          <TicketTab
            tickets={tickets}
            quoteId={String(quote.id ?? "")}
            isWedding={isWeddingEvent}
            freezeStatus={freezeStatus}
            onChanged={() => router.refresh()}
          />
        )}
        {tab === "cassa" && (
          <CassaTab
            ledger={ledger}
            payments={displayPayments}
            onRegister={() => { setPayError(""); setPayOpen(true); }}
            onCancel={(p) => { setCancelError(""); setCancelReason(""); setCancelTarget(p); }}
          />
        )}
        {tab === "diario" && <DiarioTab diary={diary} />}
        {tab === "ospiti" && <OspitiTab guests={guests} quote={quote} onPrint={printKitchenSheet} />}
      </section>

      {/* ------------------------------ Modali -------------------------- */}
      {payOpen && (
        <Modal title="+ Registra Incasso" onClose={() => setPayOpen(false)}>
          <form onSubmit={handleRecordPayment} style={{ display: "grid", gap: "0.9rem" }}>
            <Field label="Importo (€)">
              <input
                type="text"
                inputMode="decimal"
                value={payForm.importo}
                onChange={(e) => setPayForm({ ...payForm, importo: e.target.value })}
                placeholder="es. 1500,00"
                required
                style={inputStyle}
              />
            </Field>
            <Field label="Data incasso">
              <input type="date" value={payForm.data} max={today} onChange={(e) => setPayForm({ ...payForm, data: e.target.value })} required style={inputStyle} />
            </Field>
            <Field label="Metodo">
              <select value={payForm.metodo} onChange={(e) => setPayForm({ ...payForm, metodo: e.target.value as PaymentMethod })} style={inputStyle}>
                <option value="bonifico">Bonifico</option>
                <option value="contanti">Contanti</option>
                <option value="assegno">Assegno</option>
                <option value="pos">Carta / POS</option>
                <option value="altro">Altro</option>
              </select>
            </Field>
            <Field label="Incassato da">
              <select value={payForm.incassato_da} onChange={(e) => setPayForm({ ...payForm, incassato_da: e.target.value as Company })} style={inputStyle}>
                <option value="santo_stefano">Santo Stefano S.r.l.</option>
                <option value="iovino">Iovino Banqueting S.r.l.</option>
              </select>
            </Field>
            <Field label="Natura Incasso * (Fiscale vs Extra)">
              <select
                value={payForm.natura}
                onChange={(e) => setPayForm({ ...payForm, natura: e.target.value as PaymentNature })}
                style={{ ...inputStyle, fontWeight: 700, color: payForm.natura === "extra" ? "#92400e" : "#1e40af" }}
              >
                <option value="ufficiale">🏛️ Contratto Ufficiale (A scomputo preventivo / Ricevuta Fiscale)</option>
                <option value="extra">🌿 Servizi Extra / Cassa Fornitori (Fuori contratto)</option>
              </select>
              <span style={{ fontSize: "0.75rem", color: "#64748b", marginTop: "0.2rem", display: "block" }}>
                {payForm.natura === "ufficiale"
                  ? "✓ Scala direttamente dal saldo preventivo e dalle rate ufficiali (anche per incassi contanti)."
                  : "✓ Incasso accreditato nella cassa contanti extra per fornitori o servizi non a contratto."}
              </span>
            </Field>
            <Field label="Riferimento / CRO (opzionale)">
              <input type="text" value={payForm.riferimento} onChange={(e) => setPayForm({ ...payForm, riferimento: e.target.value })} style={inputStyle} />
            </Field>
            <Field label="Note (opzionale)">
              <textarea value={payForm.note} onChange={(e) => setPayForm({ ...payForm, note: e.target.value })} rows={2} style={{ ...inputStyle, resize: "vertical" }} />
            </Field>

            {cashOverLimit && (
              <div style={{ background: "#fff7ed", border: "1px solid #f5c98a", color: "#9a5b12", padding: "0.7rem 0.9rem", borderRadius: "8px", fontSize: "0.85rem" }}>
                ⚠️ Attenzione, limite di legge: gli incassi in contanti non possono superare <strong>€ 4.999</strong>.
              </div>
            )}
            {payError && <div style={{ color: "#d93838", fontSize: "0.85rem" }}>{payError}</div>}

            <div style={{ display: "flex", justifyContent: "flex-end", gap: "0.6rem", marginTop: "0.4rem" }}>
              <ActionButton type="button" onClick={() => setPayOpen(false)}>Annulla</ActionButton>
              <ActionButton primary type="submit" disabled={saving}>{saving ? "Salvataggio…" : "Registra Incasso"}</ActionButton>
            </div>
          </form>
        </Modal>
      )}

      {cancelTarget && (
        <Modal title="Annulla Incasso" onClose={() => setCancelTarget(null)}>
          <p style={{ color: "#6a6764", fontSize: "0.92rem" }}>
            Stai annullando un incasso di <strong>{formatEuro(cancelTarget.importo_cents / 100)}</strong> del{" "}
            {formatDate(cancelTarget.data_incasso)}. L&apos;operazione è tracciata (soft delete).
          </p>
          <Field label="Motivo dell'annullamento (obbligatorio)">
            <textarea value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} rows={3} style={{ ...inputStyle, resize: "vertical" }} />
          </Field>
          {cancelError && <div style={{ color: "#d93838", fontSize: "0.85rem", marginTop: "0.4rem" }}>{cancelError}</div>}
          <div style={{ display: "flex", justifyContent: "flex-end", gap: "0.6rem", marginTop: "1rem" }}>
            <ActionButton type="button" onClick={() => setCancelTarget(null)}>Indietro</ActionButton>
            <ActionButton primary type="button" disabled={saving} onClick={handleCancelPayment}>{saving ? "Annullamento…" : "Conferma Annullamento"}</ActionButton>
          </div>
        </Modal>
      )}

      {moveOpen && (
        <Modal title="📅 Sposta Data Evento" onClose={() => setMoveOpen(false)}>
          <div style={{ display: "grid", gap: "0.9rem" }}>
            <Field label="Nuova data">
              <input type="date" value={moveForm.data} onChange={(e) => setMoveForm({ ...moveForm, data: e.target.value })} style={inputStyle} />
            </Field>
            <Field label="Turno">
              <select value={moveForm.turno} onChange={(e) => setMoveForm({ ...moveForm, turno: e.target.value as "pranzo" | "cena" })} style={inputStyle}>
                <option value="pranzo">☀️ Pranzo (12:30)</option>
                <option value="cena">🌙 Cena (19:30)</option>
              </select>
            </Field>
            <Field label="Formula">
              <select
                value={moveForm.formula}
                onChange={(e) => setMoveForm({ ...moveForm, formula: e.target.value as "esclusiva" | "sala_bianca" | "sala_tufo" })}
                style={inputStyle}
              >
                <option value="esclusiva">Esclusiva (intero turno)</option>
                <option value="sala_bianca">Semi — Sala Bianca</option>
                <option value="sala_tufo">Semi — Sala Tufo</option>
              </select>
            </Field>

            {moveConflict.hasConflict ? (
              <div style={{ background: "#fef2f2", border: "1px solid #fca5a5", color: "#b91c1c", padding: "0.8rem 1rem", borderRadius: "8px", fontSize: "0.88rem" }}>
                🚫 {moveConflict.reason}
              </div>
            ) : (
              <div style={{ background: "#f0fdf4", border: "1px solid #86efac", color: "#166534", padding: "0.8rem 1rem", borderRadius: "8px", fontSize: "0.88rem" }}>
                ✅ Turno disponibile: nessun conflitto rilevato.
              </div>
            )}
            {moveError && <div style={{ color: "#d93838", fontSize: "0.85rem" }}>{moveError}</div>}

            <div style={{ display: "flex", justifyContent: "flex-end", gap: "0.6rem" }}>
              <ActionButton type="button" onClick={() => setMoveOpen(false)}>Annulla</ActionButton>
              <ActionButton primary type="button" disabled={saving || moveConflict.hasConflict} onClick={handleReschedule}>
                {saving ? "Spostamento…" : "Conferma Spostamento"}
              </ActionButton>
            </div>
          </div>
        </Modal>
      )}

    </div>
  );
}

/* ------------------------------------------------------------------ */
/* UI atoms                                                            */
/* ------------------------------------------------------------------ */

const inputStyle: React.CSSProperties = {
  width: "100%",
  padding: "0.6rem 0.8rem",
  border: "1px solid #e0ddd9",
  borderRadius: "8px",
  fontFamily: "inherit",
  fontSize: "0.95rem",
  background: "#faf9f7",
  color: "#2c2a27",
};

const actionLinkStyle: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: "0.4rem",
  padding: "0.6rem 1rem",
  borderRadius: "8px",
  border: "1px solid #e6e1d8",
  background: "#fff",
  color: "#514d48",
  fontWeight: 600,
  fontSize: "0.9rem",
  textDecoration: "none",
  cursor: "pointer",
};

function ActionButton({
  children,
  onClick,
  primary,
  type = "button",
  disabled,
}: {
  children: React.ReactNode;
  onClick?: () => void;
  primary?: boolean;
  type?: "button" | "submit";
  disabled?: boolean;
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: "0.4rem",
        padding: "0.6rem 1.1rem",
        borderRadius: "8px",
        border: primary ? "1px solid #e58c2c" : "1px solid #e6e1d8",
        background: primary ? "linear-gradient(90deg, #e58c2c 0%, #d47b1e 100%)" : "#fff",
        color: primary ? "#fff" : "#514d48",
        fontWeight: 700,
        fontSize: "0.9rem",
        fontFamily: "inherit",
        cursor: disabled ? "not-allowed" : "pointer",
        opacity: disabled ? 0.55 : 1,
      }}
    >
      {children}
    </button>
  );
}

function Kpi({ label, value, accent, small }: { label: string; value: string; accent: string; small?: boolean }) {
  return (
    <div style={{ background: "#fff", border: "1px solid #efe7db", borderRadius: "12px", padding: "1rem 1.1rem" }}>
      <span style={{ display: "block", fontSize: "0.72rem", textTransform: "uppercase", letterSpacing: "1px", color: "#9a948c", fontWeight: 800 }}>{label}</span>
      <span style={{ display: "block", marginTop: "0.35rem", color: accent, fontWeight: 800, fontSize: small ? "1.05rem" : "1.4rem", lineHeight: 1.2 }}>{value}</span>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label style={{ display: "flex", flexDirection: "column", gap: "0.35rem", fontSize: "0.85rem", fontWeight: 600, color: "#514d48" }}>
      {label}
      {children}
    </label>
  );
}

function Modal({ title, children, onClose }: { title: string; children: React.ReactNode; onClose: () => void }) {
  return (
    <div
      style={{ position: "fixed", inset: 0, background: "rgba(20,18,16,0.55)", zIndex: 9998, display: "flex", alignItems: "center", justifyContent: "center", padding: "1.5rem" }}
      onClick={onClose}
    >
      <div
        style={{ background: "#fff", borderRadius: "16px", padding: "1.8rem", width: "100%", maxWidth: "480px", maxHeight: "90vh", overflowY: "auto", boxShadow: "0 24px 60px rgba(0,0,0,0.3)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "1.2rem" }}>
          <h3 style={{ margin: 0, fontSize: "1.2rem", color: "#1e1b18" }}>{title}</h3>
          <button type="button" onClick={onClose} style={{ background: "transparent", border: "none", fontSize: "1.1rem", cursor: "pointer", color: "#9a948c" }} aria-label="Chiudi">
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function Panel({ title, icon, children }: { title: string; icon?: string; children: React.ReactNode }) {
  return (
    <section style={{ background: "#fff", border: "1px solid #efe7db", borderRadius: "14px", padding: "1.5rem", marginBottom: "1.2rem" }}>
      <h3 style={{ margin: "0 0 1rem", fontSize: "1.05rem", color: "#1e1b18" }}>
        {icon ? `${icon} ` : ""}
        {title}
      </h3>
      {children}
    </section>
  );
}

function InfoRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", gap: "1rem", padding: "0.45rem 0", borderBottom: "1px solid #f4f0ea" }}>
      <span style={{ color: "#8a847c", fontSize: "0.88rem" }}>{label}</span>
      <span style={{ color: "#2c2a27", fontWeight: 600, fontSize: "0.9rem", textAlign: "right", overflowWrap: "anywhere", wordBreak: "break-word" }}>{value}</span>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Tab: Panoramica                                                     */
/* ------------------------------------------------------------------ */

function PanoramicaTab({
  quote,
  client,
  changes,
  payments,
  stage,
  plannerNoteEntry,
  emailCount,
  coccolaCount,
  onCategoryUpdated,
  onGoToComunicazioni,
}: {
  quote: Quote;
  client: any;
  changes: QuoteChange[];
  payments: Payment[];
  stage: EventStageInfo;
  plannerNoteEntry: PlannerNoteEntry | null;
  emailCount: number;
  coccolaCount: number;
  onCategoryUpdated: () => void;
  onGoToComunicazioni: () => void;
}) {
  const quoteId = String(quote.id ?? "");
  const spazi = Array.isArray((quote as any).spazi_riservati) ? (quote as any).spazi_riservati : [];
  const noteVisita = String((quote as any).note_visita_segreteria ?? "");

  const currentCatLabel = String(
    (quote as any).sotto_tipo_evento || (quote.tipo_evento === "wedding" ? "Matrimonio" : "Evento Privato")
  );
  const [editingCat, setEditingCat] = useState(false);
  const [selectedCat, setSelectedCat] = useState<string>(currentCatLabel);
  const [savingCat, setSavingCat] = useState(false);
  const [catFeedback, setCatFeedback] = useState<string>("");

  const handleSaveCategory = async () => {
    if (!quoteId || savingCat) return;
    setSavingCat(true);
    setCatFeedback("");
    const res = await updateEventCategoryAction({
      quoteId,
      sottoTipoEvento: selectedCat,
    });
    setSavingCat(false);
    if (!res.success) {
      setCatFeedback(res.error || "Errore aggiornamento tipologia.");
      return;
    }
    setEditingCat(false);
    setCatFeedback(`Tipologia aggiornata a "${selectedCat}" (bloccata su CRM).`);
    onCategoryUpdated();
  };

  // Note condivise Event / Wedding Planner <-> Direzione su Supabase EU (collassabili se vuote o pre-regia)
  const [plannerNote, setPlannerNote] = useState(plannerNoteEntry?.note || "");
  const [plannerAuthor, setPlannerAuthor] = useState(plannerNoteEntry?.author || "");
  const [plannerUpdatedAt, setPlannerUpdatedAt] = useState(plannerNoteEntry?.updatedAt || "");
  const [plannerNoteOpen, setPlannerNoteOpen] = useState<boolean>(
    Boolean(plannerNoteEntry?.note?.trim()) || stage.stage === "in_regia"
  );
  const [savingPlannerNote, setSavingPlannerNote] = useState(false);
  const [plannerNoteSaved, setPlannerNoteSaved] = useState(false);

  const handleSavePlannerNote = async () => {
    if (!quoteId || savingPlannerNote) return;
    setSavingPlannerNote(true);
    try {
      const res = await savePlannerNoteAction({
        quoteId,
        note: plannerNote,
        author: "Direzione TDA (condiviso con Planner)",
      });
      if (res.success && res.entry) {
        setPlannerAuthor(res.entry.author);
        setPlannerUpdatedAt(res.entry.updatedAt);
        setPlannerNoteSaved(true);
        setTimeout(() => setPlannerNoteSaved(false), 3000);
      }
    } finally {
      setSavingPlannerNote(false);
    }
  };

  const timeline = [
    ...changes.map((c: any) => ({
      at: c.confirmed_at || c.created_at,
      text: c.status === "confermato" ? "Allegato B confermato" : "Allegato B in attesa di firma",
      tone: c.status === "confermato" ? "#16a34a" : "#d97706",
    })),
    ...payments.map((p) => ({
      at: p.data_incasso,
      text: `Incasso ${formatEuro(p.importo_cents / 100)} — ${METODO_LABELS[p.metodo] ?? p.metodo}`,
      tone: "#2563eb",
    })),
  ].sort((a, b) => String(b.at || "").localeCompare(String(a.at || "")));

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1.2rem" }}>
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 280px), 1fr))", gap: "1.2rem" }}>
      <Panel title="Anagrafica Clienti" icon="👤">
        <InfoRow label="Nome e cognome" value={`${client.nome ?? "—"} ${client.cognome ?? ""}`} />
        <InfoRow label="Email" value={client.email || "—"} />
        <InfoRow label="Telefono" value={client.telefono || "—"} />
        <InfoRow label="Codice fiscale / P.IVA" value={(quote as any).codice_fiscale || client.codice_fiscale || (quote as any).partita_iva || "—"} />
        <InfoRow label="Partner / Sposa" value={[client.sposera_nome, client.sposera_cognome].filter(Boolean).join(" ") || "—"} />
        <div style={{ marginTop: "0.85rem", display: "flex", gap: "0.5rem", flexWrap: "wrap", alignItems: "center" }}>
          {(quote.client_id || client.id) && (
            <Link
              href={`/admin/clienti/${quote.client_id || client.id}`}
              style={{ fontSize: "0.8rem", color: "#7c3f08", fontWeight: 700, textDecoration: "none" }}
            >
              Apri scheda CRM →
            </Link>
          )}
        </div>
      </Panel>

      <Panel title="Spazi & Dettagli Evento" icon="🏛️">
        <InfoRow
          label="Tipologia evento"
          value={
            <span style={{ display: "inline-flex", alignItems: "center", gap: "0.45rem", flexWrap: "wrap", justifyContent: "flex-end" }}>
              <span>{currentCatLabel}</span>
              {!editingCat && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedCat(
                      (EVENT_CATEGORY_OPTIONS as readonly string[]).includes(currentCatLabel)
                        ? currentCatLabel
                        : "Matrimonio"
                    );
                    setEditingCat(true);
                  }}
                  style={{
                    fontSize: "0.72rem",
                    fontWeight: 700,
                    padding: "0.14rem 0.45rem",
                    borderRadius: "6px",
                    border: "1px solid #e2e8f0",
                    background: "#f8fafc",
                    color: "#334155",
                    cursor: "pointer",
                    fontFamily: "inherit",
                  }}
                >
                  ✏️ Modifica
                </button>
              )}
            </span>
          }
        />
        {editingCat && (
          <div style={{ display: "flex", gap: "0.45rem", alignItems: "center", flexWrap: "wrap", padding: "0.55rem", background: "#faf8f5", borderRadius: "8px", marginTop: "0.4rem", marginBottom: "0.4rem" }}>
            <select
              value={selectedCat}
              onChange={(e) => setSelectedCat(e.target.value)}
              style={{ ...inputStyle, flex: "1 1 180px", padding: "0.42rem 0.6rem", fontSize: "0.86rem" }}
            >
              {EVENT_CATEGORY_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>{opt}</option>
              ))}
            </select>
            <button
              type="button"
              onClick={handleSaveCategory}
              disabled={savingCat}
              style={{ padding: "0.42rem 0.75rem", borderRadius: "7px", border: "none", background: "#16a34a", color: "#fff", fontWeight: 700, fontSize: "0.8rem", cursor: "pointer" }}
            >
              {savingCat ? "..." : "Salva"}
            </button>
            <button
              type="button"
              onClick={() => setEditingCat(false)}
              style={{ padding: "0.42rem 0.65rem", borderRadius: "7px", border: "1px solid #cbd5e1", background: "#fff", color: "#475569", fontWeight: 600, fontSize: "0.8rem", cursor: "pointer" }}
            >
              Annulla
            </button>
          </div>
        )}
        {catFeedback && (
          <div style={{ fontSize: "0.78rem", color: "#15803d", fontWeight: 700, marginTop: "0.25rem" }}>
            ✅ {catFeedback}
          </div>
        )}
        {(quote as any).rito_nota && <InfoRow label="Cerimonia / Rito" value={String((quote as any).rito_nota)} />}
        {(quote as any).acconto_nota && <InfoRow label="Acconto segnalato" value={String((quote as any).acconto_nota)} />}
        {(quote as any).calendar_name && <InfoRow label="Agenda origine" value={`Google Calendar (${String((quote as any).calendar_name)})`} />}
        <div style={{ marginTop: "0.75rem" }}>
          {spazi.length > 0 ? (
            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
              {spazi.map((s: string) => (
                <span key={s} style={{ background: "#f6f2ec", border: "1px solid #e6ded1", borderRadius: "999px", padding: "0.35rem 0.8rem", fontSize: "0.85rem", fontWeight: 600 }}>
                  🌿 {s}
                </span>
              ))}
            </div>
          ) : (
            <p style={{ color: "#9a948c", margin: 0 }}>Nessuno spazio specifico riservato (formula esclusiva o da definire).</p>
          )}
        </div>
        {noteVisita && (
          <div style={{ marginTop: "1rem" }}>
            <span style={{ fontSize: "0.78rem", textTransform: "uppercase", letterSpacing: "1px", color: "#9a948c", fontWeight: 800 }}>Note segreteria & calendario</span>
            <p style={{ margin: "0.3rem 0 0", whiteSpace: "pre-wrap", color: "#514d48", fontSize: "0.9rem" }}>{noteVisita}</p>
          </div>
        )}
      </Panel>

      <Panel title="Registro Attività" icon="🕓">
        {timeline.length > 0 ? (
          <ol style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: "0.7rem" }}>
            {timeline.slice(0, 12).map((entry, i) => (
              <li key={i} style={{ display: "flex", gap: "0.7rem", alignItems: "flex-start" }}>
                <span style={{ width: 10, height: 10, borderRadius: "50%", background: entry.tone, marginTop: "0.45rem", flexShrink: 0 }} />
                <div>
                  <div style={{ fontSize: "0.9rem", fontWeight: 600 }}>{entry.text}</div>
                  <div style={{ fontSize: "0.78rem", color: "#9a948c" }}>{formatDate(entry.at)}</div>
                </div>
              </li>
            ))}
          </ol>
        ) : (
          <p style={{ color: "#9a948c", margin: 0 }}>Nessuna attività registrata.</p>
        )}
      </Panel>
    </div>

    {/* Note Condivise Event / Wedding Planner <-> Direzione su Supabase (collassabili) */}
    <section
      style={{
        background: "#fff",
        border: "1px solid #efe7db",
        borderRadius: "14px",
        overflow: "hidden",
      }}
    >
      <button
        type="button"
        onClick={() => setPlannerNoteOpen((v) => !v)}
        aria-expanded={plannerNoteOpen}
        style={{
          width: "100%",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: "0.75rem",
          flexWrap: "wrap",
          padding: "1rem 1.35rem",
          background: plannerNoteOpen ? "#fffbf5" : "#fff",
          border: "none",
          cursor: "pointer",
          fontFamily: "inherit",
          textAlign: "left",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "0.6rem", flexWrap: "wrap" }}>
          <span style={{ fontSize: "1.02rem", fontWeight: 700, color: "#1e1b18" }}>
            📝 Note Condivise Event / Wedding Planner (Planner ↔ Direzione)
          </span>
          <span
            style={{
              fontSize: "0.72rem",
              fontWeight: 700,
              padding: "0.18rem 0.55rem",
              borderRadius: "999px",
              background: plannerNote.trim() ? "#f3e8ff" : "#f5f5f4",
              color: plannerNote.trim() ? "#6b21a8" : "#64748b",
              border: plannerNote.trim() ? "1px solid #d8b4fe" : "1px solid #e7e5e4",
            }}
          >
            {plannerNote.trim() ? "Nota attiva" : "Nessuna nota"}
          </span>
        </div>
        <span style={{ fontSize: "0.82rem", fontWeight: 700, color: "#78716c" }}>
          {plannerNoteOpen ? "Nascondi ▲" : "Apri ▼"}
        </span>
      </button>
      {plannerNoteOpen && (
        <div style={{ padding: "0 1.35rem 1.35rem", borderTop: "1px solid #f4f0ea" }}>
          <div style={{ fontSize: "0.82rem", color: "#6a6764", margin: "0.85rem 0 0.65rem" }}>
            Sincronizzate in tempo reale su <strong>Supabase EU</strong> tra la vista <code>/planner</code> (Event / Wedding Planner) e la Direzione / Coordinatrice <strong>Rosaria</strong>.
            {plannerUpdatedAt && (
              <span style={{ marginLeft: "0.5rem", color: "#7c3aed", fontWeight: 600 }}>
                · Ultimo aggiornamento: {formatDate(plannerUpdatedAt)} ({plannerAuthor || "Planner"})
              </span>
            )}
          </div>
          <textarea
            rows={3}
            value={plannerNote}
            onChange={(e) => setPlannerNote(e.target.value)}
            placeholder="Nessuna nota inserita. Scrivi qui una direttiva operativa condivisa tra Direzione e Event / Wedding Planner..."
            style={{ ...inputStyle, resize: "vertical", marginBottom: "0.7rem" }}
          />
          <div style={{ display: "flex", alignItems: "center", gap: "0.75rem", flexWrap: "wrap" }}>
            <ActionButton primary onClick={handleSavePlannerNote} disabled={savingPlannerNote}>
              {savingPlannerNote ? "Salvataggio..." : "💾 Salva Nota Condivisa"}
            </ActionButton>
            {plannerNoteSaved && (
              <span style={{ fontSize: "0.84rem", fontWeight: 700, color: "#15803d" }}>
                ✅ Nota sincronizzata su Supabase con la vista Event / Wedding Planner!
              </span>
            )}
          </div>
        </div>
      )}
    </section>

    {/* Rimando compatto alla tab dedicata Comunicazioni & Coccola Cliente */}
    <section
      style={{
        background: "#fff",
        border: "1px solid #efe7db",
        borderRadius: "14px",
        padding: "1rem 1.35rem",
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        gap: "1rem",
        flexWrap: "wrap",
      }}
    >
      <div>
        <div style={{ fontSize: "1rem", fontWeight: 700, color: "#1e1b18" }}>
          ✉️ Comunicazioni &amp; «Coccola Cliente»
        </div>
        <div style={{ fontSize: "0.82rem", color: "#6a6764", marginTop: "0.2rem" }}>
          {emailCount > 0 || coccolaCount > 0
            ? `${emailCount} email tracciate · ${coccolaCount} coccole registrate. Gestisci anteprima desktop/mobile, Email Ufficiale e WhatsApp nella tab dedicata.`
            : "Nessuna email o coccola inviata al momento. Apri la tab dedicata per inviare comunicazioni tracciate via Email o WhatsApp."}
        </div>
      </div>
      <ActionButton primary onClick={onGoToComunicazioni}>
        Apri Comunicazioni →
      </ActionButton>
    </section>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Tab: Comunicazioni & Automazioni «Coccola Cliente»                  */
/* ------------------------------------------------------------------ */

function ComunicazioniTab({
  quote,
  client,
  stage,
  freezeStatus,
  initialCoccolaLogs,
  initialCoccolaCustomTexts,
  initialEmailRecords,
  isWedding,
}: {
  quote: Quote;
  client: any;
  stage: EventStageInfo;
  freezeStatus: EventFreezeStatus;
  initialCoccolaLogs: CoccolaLogEntry[];
  initialCoccolaCustomTexts: CoccolaCustomTexts;
  initialEmailRecords: EmailOutboxRecord[];
  isWedding: boolean;
}) {
  const quoteId = String(quote.id ?? "");
  const clientFirstName = String(client.nome || "").trim() || "Gentili Ospiti";
  const partnerName = String(client.sposera_nome || client.partner || "").trim();
  const saluto = partnerName ? `${clientFirstName} e ${partnerName}` : clientFirstName;
  const dataLabel = formatDate(quote.data_evento);
  const cleanPhone = digitsOnly(client.telefono).replace(/^\+/, "");
  const waPhone = cleanPhone.startsWith("39") ? cleanPhone : cleanPhone ? `39${cleanPhone}` : "";
  const clientEmail = String(client.email || "").trim();
  const clientPortalUrl = `https://ecosistema.laterradegliaranci.it/cliente?id=${encodeURIComponent(quoteId)}`;
  const storicoPortalUrl = `https://ecosistema.laterradegliaranci.it/cliente?id=${encodeURIComponent(quoteId)}&mode=storico`;

  const coccolaTemplates: Array<{
    key: CoccolaTemplateKey;
    label: string;
    phase: string;
    subject: string;
    body: string;
  }> = [
    {
      key: "conferma_visita",
      label: "1. Conferma Appuntamento / Benvenuto",
      phase: "Pre-Visita",
      subject: "Vi aspettiamo a La Terra degli Aranci — Conferma incontro",
      body: `Gentili ${saluto}, siamo felici di accogliervi a La Terra degli Aranci (Piazzetta S. Stefano 7, Napoli) per accompagnarvi tra i nostri giardini e ascoltare i desideri per il vostro evento${dataLabel !== "—" ? ` (${dataLabel})` : ""}. Per qualsiasi esigenza potete risponderci direttamente qui. A presto, la Direzione de La Terra degli Aranci.`,
    },
    {
      key: "promemoria_30gg",
      label: isWedding ? "2. Promemoria -30gg (Diary & Intolleranze)" : "2. Promemoria -30gg (Preferenze & Intolleranze)",
      phase: "-30 Giorni",
      subject: `Manca un mese al vostro evento (${dataLabel}) — La Terra degli Aranci`,
      body: isWedding
        ? `Cari ${saluto}, manca ormai un mese al vostro grande giorno (${dataLabel})! Vi invitiamo a completare le ultime preferenze e a segnalarci eventuali intolleranze alimentari lievi nella vostra Area Riservata (${clientPortalUrl}). La nostra Coordinatrice Rosaria e tutto il team de La Terra degli Aranci sono a vostra disposizione per ogni dettaglio.`
        : `Gentili ${saluto}, manca ormai un mese al vostro evento (${dataLabel})! Vi invitiamo a comunicarci le ultime preferenze e a segnalarci eventuali intolleranze alimentari lievi nella vostra Area Riservata (${clientPortalUrl}). La nostra Coordinatrice Rosaria e lo staff de La Terra degli Aranci sono a vostra disposizione per ogni dettaglio.`,
    },
    {
      key: "promemoria_10gg",
      label: "3. Promemoria -10gg (Allegato B & Saldo)",
      phase: "-10 Giorni",
      subject: `Ultime definizioni a -10 giorni (${dataLabel}) — La Terra degli Aranci`,
      body: `Cari ${saluto}, ci avviciniamo al ${dataLabel}! Per finalizzare la regia di cucina e allestimenti vi chiediamo di confermare il numero definitivo degli ospiti e l'Allegato B dei servizi extra nella vostra Area Riservata (${clientPortalUrl}). Grazie di cuore, Direzione La Terra degli Aranci.`,
    },
    {
      key: "ringraziamento_post",
      label: "4. Ringraziamento Post-Evento & Recensione",
      phase: "Post-Evento · Club Storico",
      subject: "Grazie per aver festeggiato con noi — La Terra degli Aranci",
      body: `Cari ${saluto}, grazie di cuore per aver scelto La Terra degli Aranci per un momento così speciale! Speriamo che ogni istante nei nostri giardini resti nel vostro cuore. Se vi fa piacere lasciarci una recensione su Google ne saremmo felicissimi: https://g.page/r/laterradegliaranci/review\n\nInoltre il vostro accesso al Club Storico TDA (${storicoPortalUrl}) è attivo con prelazione di 48h per i nostri eventi esclusivi in villa. Un caro abbraccio, Ing. Roberto Sola & tutto lo Staff.`,
    },
  ];

  const defaultCoccolaKey: CoccolaTemplateKey =
    stage.stage === "svolto" || stage.stage === "archiviato"
      ? "ringraziamento_post"
      : freezeStatus.daysLeft !== null && freezeStatus.daysLeft <= 15
        ? "promemoria_10gg"
        : freezeStatus.daysLeft !== null && freezeStatus.daysLeft <= 45
          ? "promemoria_30gg"
          : "conferma_visita";

  const [selectedCoccola, setSelectedCoccola] = useState<CoccolaTemplateKey>(defaultCoccolaKey);
  const activeTemplate = coccolaTemplates.find((t) => t.key === selectedCoccola) || coccolaTemplates[0];
  const [savedCustomTexts, setSavedCustomTexts] = useState<CoccolaCustomTexts>(initialCoccolaCustomTexts || {});
  const [draftCoccolaByTab, setDraftCoccolaByTab] = useState<CoccolaCustomTexts>({});
  const [coccolaLogs, setCoccolaLogs] = useState<CoccolaLogEntry[]>(initialCoccolaLogs);
  const [coccolaCopied, setCoccolaCopied] = useState(false);
  const [savingCoccolaText, setSavingCoccolaText] = useState(false);
  const [coccolaSaveFeedback, setCoccolaSaveFeedback] = useState("");
  const [coccolaSubjectByTab, setCoccolaSubjectByTab] = useState<Partial<Record<CoccolaTemplateKey, string>>>({});

  const coccolaText =
    draftCoccolaByTab[selectedCoccola] ??
    savedCustomTexts[selectedCoccola] ??
    activeTemplate.body;
  const coccolaSubject = coccolaSubjectByTab[selectedCoccola] ?? activeTemplate.subject;
  const isCoccolaCustomizedForClient = Boolean(
    (savedCustomTexts[selectedCoccola] && savedCustomTexts[selectedCoccola]!.trim() !== activeTemplate.body.trim()) ||
      coccolaText.trim() !== activeTemplate.body.trim()
  );

  const handleSelectCoccola = (key: CoccolaTemplateKey) => {
    setSelectedCoccola(key);
    setCoccolaSaveFeedback("");
  };

  const handleChangeCoccolaText = (nextVal: string) => {
    setCoccolaSaveFeedback("");
    setDraftCoccolaByTab((prev) => ({ ...prev, [selectedCoccola]: nextVal }));
  };

  const handleSaveCoccolaForClient = async (customOverride?: string | null) => {
    if (!quoteId || savingCoccolaText) return;
    setSavingCoccolaText(true);
    setCoccolaSaveFeedback("");
    try {
      const nextText =
        customOverride === null
          ? null
          : coccolaText.trim() === activeTemplate.body.trim()
            ? null
            : coccolaText;
      const res = await saveCoccolaCustomTextAction({
        quoteId,
        templateKey: selectedCoccola,
        text: nextText,
      });
      if (res.success) {
        setSavedCustomTexts(res.customTexts || {});
        setDraftCoccolaByTab((prev) => {
          const copy = { ...prev };
          delete copy[selectedCoccola];
          return copy;
        });
        setCoccolaSaveFeedback(
          nextText === null
            ? "↺ Ripristinato testo standard"
            : "✅ Testo personalizzato salvato per questo cliente"
        );
        setTimeout(() => setCoccolaSaveFeedback(""), 3500);
      } else {
        setCoccolaSaveFeedback(`⚠️ ${res.error || "Errore salvataggio"}`);
      }
    } finally {
      setSavingCoccolaText(false);
    }
  };

  const trackCoccola = async (channel: "whatsapp" | "email" | "copiato") => {
    const savedOrStandard = savedCustomTexts[selectedCoccola] ?? activeTemplate.body;
    if (coccolaText.trim() !== savedOrStandard.trim()) {
      void saveCoccolaCustomTextAction({
        quoteId,
        templateKey: selectedCoccola,
        text: coccolaText.trim() === activeTemplate.body.trim() ? null : coccolaText,
      }).then((r) => {
        if (r?.success && r.customTexts) {
          setSavedCustomTexts(r.customTexts);
        }
      });
    }
    const res = await logCoccolaSentAction({ quoteId, templateKey: selectedCoccola, channel }).catch(() => null);
    if (res?.success && res.entry) {
      setCoccolaLogs((prev) => [res.entry!, ...prev]);
    }
  };

  return (
    <EmailComposerPreviewPanel
      title="Automazioni «Coccola Cliente» (Pre-Visita, Promemoria & Post-Evento)"
      recipientEmail={clientEmail}
      recipientName={saluto}
      clientId={quote.client_id ? String(quote.client_id) : undefined}
      quoteId={quoteId}
      templates={coccolaTemplates.map((t) => ({
        ...t,
        ctaLabel: t.key === "ringraziamento_post" ? "Apri Club Storico TDA" : "Apri la tua Area Riservata",
        ctaUrl: t.key === "ringraziamento_post" ? storicoPortalUrl : clientPortalUrl,
      }))}
      initialRecords={initialEmailRecords}
      selectedTemplateKey={selectedCoccola}
      onSelectTemplate={(key) => handleSelectCoccola(key as CoccolaTemplateKey)}
      subjectValue={coccolaSubject}
      onSubjectChange={(nextSub) =>
        setCoccolaSubjectByTab((prev) => ({ ...prev, [selectedCoccola]: nextSub }))
      }
      bodyValue={coccolaText}
      onBodyChange={handleChangeCoccolaText}
      topBadgesSlot={
        <div style={{ display: "flex", gap: "0.45rem", alignItems: "center", flexWrap: "wrap" }}>
          <span
            style={{
              fontSize: "0.72rem",
              fontWeight: 700,
              padding: "0.2rem 0.6rem",
              borderRadius: "999px",
              background: isCoccolaCustomizedForClient ? "#eff6ff" : "#f5f5f4",
              color: isCoccolaCustomizedForClient ? "#1d4ed8" : "#57534e",
              border: isCoccolaCustomizedForClient ? "1px solid #bfdbfe" : "1px solid #e7e5e4",
            }}
          >
            {isCoccolaCustomizedForClient ? "✏️ Personalizzato per questo cliente" : "📄 Testo standard preimpostato"}
          </span>
        </div>
      }
      onSendSes={async ({ templateKey, subject, bodyText, toEmail, ctaLabel, ctaUrl }) => {
        const savedOrStandard = savedCustomTexts[selectedCoccola] ?? activeTemplate.body;
        if (bodyText.trim() !== savedOrStandard.trim()) {
          void saveCoccolaCustomTextAction({
            quoteId,
            templateKey: selectedCoccola,
            text: bodyText.trim() === activeTemplate.body.trim() ? null : bodyText,
          }).then((r) => {
            if (r?.success && r.customTexts) {
              setSavedCustomTexts(r.customTexts);
            }
          });
        }
        const res = await sendCoccolaEmailSesAction({
          quoteId,
          clientId: quote.client_id ? String(quote.client_id) : undefined,
          templateKey: (templateKey as CoccolaTemplateKey) || selectedCoccola,
          toEmail,
          subject,
          bodyText,
          recipientName: saluto,
          ctaLabel,
          ctaUrl,
        });
        if (res.success && res.entry) {
          setCoccolaLogs((prev) => [res.entry!, ...prev]);
        }
        return {
          success: res.success,
          messageId: res.messageId,
          simulatedDemo: res.simulatedDemo,
          outboxEntry: res.outboxEntry,
          error: res.error,
        };
      }}
      customActionsSlot={
        <>
          <ActionButton
            onClick={() => handleSaveCoccolaForClient()}
            disabled={savingCoccolaText}
          >
            {savingCoccolaText ? "Salvataggio..." : "💾 Salva per Cliente"}
          </ActionButton>

          {isCoccolaCustomizedForClient && (
            <ActionButton
              onClick={() => handleSaveCoccolaForClient(null)}
              disabled={savingCoccolaText}
            >
              ↺ Standard
            </ActionButton>
          )}

          <a
            href={waPhone ? `https://wa.me/${waPhone}?text=${encodeURIComponent(coccolaText)}` : `https://wa.me/?text=${encodeURIComponent(coccolaText)}`}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => trackCoccola("whatsapp")}
            style={{ ...actionLinkStyle, background: "#15803d", color: "#fff", border: "none" }}
          >
            💬 WhatsApp
          </a>

          <a
            href={`mailto:${encodeURIComponent(clientEmail)}?subject=${encodeURIComponent(coccolaSubject)}&body=${encodeURIComponent(coccolaText)}`}
            onClick={() => trackCoccola("email")}
            style={{ ...actionLinkStyle, background: "#1e1b18", color: "#f6c177", border: "none" }}
          >
            ✉️ Apri Email
          </a>

          <ActionButton
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(coccolaText);
                setCoccolaCopied(true);
                setTimeout(() => setCoccolaCopied(false), 2500);
                await trackCoccola("copiato");
              } catch {
                // ignore
              }
            }}
          >
            {coccolaCopied ? "✅ Copiato" : "📋 Copia"}
          </ActionButton>

          <Link
            href={`/cliente?id=${encodeURIComponent(quoteId)}&mode=storico`}
            target="_blank"
            style={{ ...actionLinkStyle, background: "#fffbeb", borderColor: "#fcd34d", color: "#92400e" }}
          >
            {isWedding ? "🏆 Club Storico →" : "🏆 Club TDA →"}
          </Link>
        </>
      }
      extraFeedbackSlot={
        <>
          {coccolaSaveFeedback && (
            <div style={{ fontSize: "0.8rem", fontWeight: 700, color: coccolaSaveFeedback.startsWith("⚠️") ? "#b91c1c" : "#15803d" }}>
              {coccolaSaveFeedback}
            </div>
          )}
          {coccolaLogs.length > 0 && (
            <div style={{ paddingTop: "0.45rem", borderTop: "1px dashed #e6e1d8", fontSize: "0.76rem", color: "#6a6764" }}>
              <strong>Cronologia Coccole registrate:</strong>{" "}
              {coccolaLogs.slice(0, 4).map((l) => {
                const label = coccolaTemplates.find((t) => t.key === l.templateKey)?.phase || l.templateKey;
                return `${label} (${l.channel} · ${formatDate(l.sentAt)})`;
              }).join(" · ")}
            </div>
          )}
        </>
      }
    />
  );
}

/* ------------------------------------------------------------------ */
/* Tab: Servizi                                                        */
/* ------------------------------------------------------------------ */

function ServiziTab({
  quote,
  items,
  canoneCents,
  ledger,
  bozzaCents,
  pendingTicketsCount,
  freezeStatus,
  onGoToTickets,
}: {
  quote: Quote;
  items: any[];
  canoneCents: number;
  ledger: EventLedger;
  bozzaCents: number;
  pendingTicketsCount: number;
  freezeStatus: EventFreezeStatus;
  onGoToTickets: () => void;
}) {
  const scontoCents =
    (quote as any).sconto_cents != null
      ? Number((quote as any).sconto_cents)
      : euroToCents((quote as any).sconto_fisso);
  const quoteId = String(quote.id ?? "");
  const freezeDateIt = freezeStatus.freezeDateIso
    ? freezeStatus.freezeDateIso.split("-").reverse().join("/")
    : null;
  const statementPdfUrl = quoteId
    ? `/api/estratto-conto?quoteId=${encodeURIComponent(quoteId)}`
    : null;

  return (
    <div>
      {pendingTicketsCount > 0 && (
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: "0.8rem",
            alignItems: "center",
            justifyContent: "space-between",
            background: "#eef2ff",
            border: "1px solid #c7d2fe",
            borderRadius: "12px",
            padding: "0.9rem 1.1rem",
            marginBottom: "1.2rem",
          }}
        >
          <span style={{ color: "#3730a3", fontWeight: 700, fontSize: "0.9rem" }}>
            🎫 {pendingTicketsCount} richiesta{pendingTicketsCount > 1 ? "e" : ""} di servizi in attesa
            da parte degli sposi
          </span>
          <ActionButton primary onClick={onGoToTickets}>
            Vai alle Richieste
          </ActionButton>
        </div>
      )}

      <Panel title="Panoramica Servizi Contrattualizzati" icon="🍽️">
        <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.88rem" }}>
          <thead>
            <tr style={{ textAlign: "left", color: "#9a948c", textTransform: "uppercase", fontSize: "0.72rem", letterSpacing: "0.5px" }}>
              <th style={{ padding: "0.5rem" }}>Servizio</th>
              <th style={{ padding: "0.5rem", textAlign: "right" }}>Qtà</th>
              <th style={{ padding: "0.5rem", textAlign: "right" }}>Prezzo</th>
              <th style={{ padding: "0.5rem", textAlign: "right" }}>Totale</th>
              <th style={{ padding: "0.5rem" }}>Split</th>
            </tr>
          </thead>
          <tbody>
            <tr style={{ background: "#fdf8f1", fontWeight: 700 }}>
              <td style={{ padding: "0.6rem" }}>🏛️ Canone Fitto Villa — 100% Santo Stefano S.r.l.</td>
              <td style={{ padding: "0.6rem", textAlign: "right" }}>1</td>
              <td style={{ padding: "0.6rem", textAlign: "right" }}>{formatEuro(canoneCents / 100)}</td>
              <td style={{ padding: "0.6rem", textAlign: "right" }}>{formatEuro(canoneCents / 100)}</td>
              <td style={{ padding: "0.6rem" }}><span style={{ ...splitPill, background: "#eef2ff", color: "#3730a3" }}>SS 100%</span></td>
            </tr>
            {items.map((item, i) => {
              const gross = itemGrossCents(item);
              const split = splitGross(gross, item.splitKey ?? item.split_key, item.splitLabel ?? item.split_label);
              const qty = Number(item.quantita ?? 1) || 0;
              const unit = Number(item.prezzo_unitario ?? item.prezzoUnitario ?? 0) || 0;
              return (
                <tr key={item.id ?? i} style={{ borderTop: "1px solid #f4f0ea" }}>
                  <td style={{ padding: "0.6rem" }}>{item.nome ?? item.descrizione ?? item.titoloBase ?? "Servizio"}</td>
                  <td style={{ padding: "0.6rem", textAlign: "right" }}>{qty}</td>
                  <td style={{ padding: "0.6rem", textAlign: "right" }}>{formatEuro(unit)}</td>
                  <td style={{ padding: "0.6rem", textAlign: "right", fontWeight: 600 }}>{formatEuro(gross / 100)}</td>
                  <td style={{ padding: "0.6rem" }}>
                    <span style={{ ...splitPill, background: "#f6f2ec", color: "#6a6764" }} title={`SS ${formatEuro(split.santo_stefano / 100)} • Iovino ${formatEuro(split.iovino / 100)}`}>
                      {item.splitLabel || item.splitKey || "40/60"}
                    </span>
                  </td>
                </tr>
              );
            })}
            {items.length === 0 && (
              <tr>
                <td colSpan={5} style={{ padding: "0.9rem", color: "#9a948c", textAlign: "center" }}>Nessun servizio aggiuntivo in elenco.</td>
              </tr>
            )}
          </tbody>
        </table>
        </div>
      </Panel>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: "1.2rem" }}>
        <Panel title="Totali" icon="🧾">
          <InfoRow label="Totale firmato (Concordato)" value={formatEuro(ledger.concordato_cents / 100)} />
          <InfoRow label="In attesa di firma (Allegati B)" value={formatEuro(ledger.in_attesa_firma_delta_cents / 100)} />
          <InfoRow label="Bozza" value={formatEuro(bozzaCents / 100)} />
          <InfoRow label="Sconto applicato" value={formatEuro(scontoCents / 100)} />
        </Panel>

        <Panel title="Gestione Listino & Allegati" icon="🛠️">
          <p style={{ color: "#6a6764", fontSize: "0.88rem", marginTop: 0 }}>
            {freezeStatus.isFrozen
              ? `🔒 Blocco -10 giorni attivo${freezeDateIt ? ` dal ${freezeDateIt}` : ""}: i servizi sono congelati definitivamente per ordini cucina e fornitori.`
              : `Modifica i servizi contrattualizzati o genera l'Allegato B con firma digitale${freezeDateIt ? ` (finestra aperta fino al ${freezeDateIt})` : ""}.`}
          </p>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.6rem" }}>
            {!freezeStatus.isFrozen ? (
              <Link
                href={`/admin/preventivi/${quoteId}/modifica-servizi`}
                style={{
                  ...actionLinkStyle,
                  background: "linear-gradient(90deg, #e58c2c 0%, #d47b1e 100%)",
                  borderColor: "#e58c2c",
                  color: "#fff",
                  fontWeight: 700,
                }}
              >
                ➕ Modifica Servizi / Genera Allegato B
              </Link>
            ) : (
              <span
                style={{ ...actionLinkStyle, opacity: 0.55, cursor: "not-allowed", background: "#fef3c7", borderColor: "#fcd34d", color: "#92400e" }}
                title="Modifiche servizi bloccate a meno di 10 giorni dall'evento"
              >
                🔒 Modifiche Congelate (-10gg)
              </span>
            )}
            {statementPdfUrl && (
              <a
                href={statementPdfUrl}
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  ...actionLinkStyle,
                  background: "#1e1b18",
                  borderColor: "#1e1b18",
                  color: "#ffffff",
                  fontWeight: 700,
                }}
              >
                📊 Estratto Conto PDF
              </a>
            )}
          </div>
        </Panel>
      </div>
    </div>
  );
}

const splitPill: React.CSSProperties = {
  display: "inline-block",
  padding: "0.2rem 0.6rem",
  borderRadius: "999px",
  fontSize: "0.75rem",
  fontWeight: 700,
};

/* ------------------------------------------------------------------ */
/* Tab: Ticket / Richieste Sposi                                       */
/* ------------------------------------------------------------------ */

function TicketTab({
  tickets,
  quoteId,
  isWedding,
  freezeStatus,
  onChanged,
}: {
  tickets: ServiceTicket[];
  quoteId: string;
  isWedding: boolean;
  freezeStatus: EventFreezeStatus;
  onChanged: () => void;
}) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [rejectTarget, setRejectTarget] = useState<ServiceTicket | null>(null);
  const [rejectNote, setRejectNote] = useState("");

  const applyStatus = async (
    ticket: ServiceTicket,
    status: ServiceTicket["status"],
    noteDirezione?: string
  ) => {
    setBusyId(ticket.id);
    setError("");
    const res = await updateServiceTicketStatusAction({
      ticketId: ticket.id,
      status,
      noteDirezione,
      quoteId,
    });
    setBusyId(null);
    if (!res.success) {
      setError(res.error || "Errore durante l'aggiornamento della richiesta.");
      return;
    }
    setRejectTarget(null);
    setRejectNote("");
    onChanged();
  };

  const handleReject = async () => {
    if (!rejectTarget) return;
    if (rejectNote.trim().length < 3) {
      setError("Inserisci una motivazione (minimo 3 caratteri).");
      return;
    }
    await applyStatus(rejectTarget, "rifiutato", rejectNote.trim());
  };

  const busy = busyId !== null;

  return (
    <div>
      {error && (
        <div
          style={{
            background: "#fef2f2",
            border: "1px solid #fca5a5",
            color: "#b91c1c",
            padding: "0.7rem 1rem",
            borderRadius: "8px",
            marginBottom: "1rem",
            fontSize: "0.88rem",
          }}
        >
          {error}
        </div>
      )}

      {tickets.length > 0 && (
        <div
          style={{
            background: "#f8fafc",
            border: "1px solid #cbd5e1",
            borderLeft: "4px solid #e58c2c",
            color: "#334155",
            padding: "0.75rem 1rem",
            borderRadius: "10px",
            marginBottom: "1rem",
            fontSize: "0.85rem",
            lineHeight: 1.45,
          }}
        >
          ℹ️ Le richieste inviate dalla coppia restano fuori dalla Cassa e dall&apos;Estratto Conto finché la Direzione non le approva emettendo l&apos;Allegato B.
        </div>
      )}

      {tickets.length === 0 && (
        <Panel title={isWedding ? "Richieste Sposi" : "Richieste Cliente"} icon="🎫">
          <p style={{ color: "#9a948c", margin: 0 }}>
            {isWedding
              ? "Nessuna richiesta di servizi inviata dalla coppia."
              : "Nessuna richiesta di servizi inviata dal cliente."}
          </p>
        </Panel>
      )}

      {tickets.map((ticket) => {
        const meta =
          TICKET_STATUS_META[ticket.status] ??
          { label: ticket.status, bg: "#f3f4f6", color: "#4b5563" };
        const isPending = ticket.status === "nuovo" || ticket.status === "in_valutazione";
        const rowBusy = busyId === ticket.id;
        const servizi = Array.isArray(ticket.servizi) ? ticket.servizi : [];

        return (
          <Panel
            key={ticket.id}
            title={`Richiesta del ${formatDate(ticket.created_at)}`}
            icon="🎫"
          >
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                justifyContent: "space-between",
                alignItems: "center",
                gap: "0.8rem",
                marginBottom: "1rem",
              }}
            >
              <span
                style={{
                  background: meta.bg,
                  color: meta.color,
                  padding: "0.3rem 0.8rem",
                  borderRadius: "999px",
                  fontSize: "0.78rem",
                  fontWeight: 800,
                }}
              >
                {meta.label}
              </span>
              <span style={{ color: "#9a948c", fontSize: "0.78rem" }}>ID {ticket.id}</span>
            </div>

            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.88rem" }}>
                <thead>
                  <tr
                    style={{
                      textAlign: "left",
                      color: "#9a948c",
                      textTransform: "uppercase",
                      fontSize: "0.72rem",
                      letterSpacing: "0.5px",
                    }}
                  >
                    <th style={{ padding: "0.5rem" }}>Servizio</th>
                    <th style={{ padding: "0.5rem", textAlign: "right" }}>Qtà</th>
                    <th style={{ padding: "0.5rem", textAlign: "right" }}>Prezzo</th>
                    <th style={{ padding: "0.5rem" }}>Azione</th>
                  </tr>
                </thead>
                <tbody>
                  {servizi.map((item, i) => {
                    const qty = Number(item.quantita ?? 1) || 0;
                    const unit = Number(item.prezzo_unitario ?? 0) || 0;
                    const azione =
                      item.azione === "rimozione"
                        ? { label: "Rimozione", bg: "#fee2e2", color: "#b91c1c" }
                        : item.azione === "variazione"
                          ? { label: "Variazione", bg: "#fef9c3", color: "#854d0e" }
                          : { label: "Aggiunta", bg: "#dcfce7", color: "#166534" };
                    return (
                      <tr key={item.id ?? i} style={{ borderTop: "1px solid #f4f0ea" }}>
                        <td style={{ padding: "0.6rem" }}>
                          <div style={{ display: "flex", alignItems: "center", gap: "0.7rem" }}>
                            {item.immagine ? (
                              <img
                                src={item.immagine}
                                alt={item.nome || "Servizio richiesto"}
                                style={{
                                  width: "44px",
                                  height: "44px",
                                  objectFit: "cover",
                                  borderRadius: "8px",
                                  border: "1px solid #efe7db",
                                  flexShrink: 0,
                                }}
                              />
                            ) : (
                              <span
                                style={{
                                  width: "44px",
                                  height: "44px",
                                  borderRadius: "8px",
                                  background: "#f6f2ec",
                                  border: "1px solid #efe7db",
                                  display: "inline-flex",
                                  alignItems: "center",
                                  justifyContent: "center",
                                  fontSize: "1.2rem",
                                  flexShrink: 0,
                                }}
                              >
                                🍽️
                              </span>
                            )}
                            <span style={{ fontWeight: 600 }}>
                              {item.nome || "Servizio"}
                              {item.categoria ? (
                                <span style={{ display: "block", color: "#9a948c", fontSize: "0.75rem", fontWeight: 500 }}>
                                  {item.categoria}
                                </span>
                              ) : null}
                            </span>
                          </div>
                        </td>
                        <td style={{ padding: "0.6rem", textAlign: "right" }}>{qty}</td>
                        <td style={{ padding: "0.6rem", textAlign: "right", fontWeight: 600 }}>
                          {unit > 0 ? formatEuro(unit) : "—"}
                        </td>
                        <td style={{ padding: "0.6rem" }}>
                          <span
                            style={{
                              background: azione.bg,
                              color: azione.color,
                              padding: "0.2rem 0.6rem",
                              borderRadius: "999px",
                              fontSize: "0.72rem",
                              fontWeight: 700,
                            }}
                          >
                            {azione.label}
                          </span>
                          {item.note ? (
                            <span style={{ display: "block", color: "#8a847c", fontSize: "0.75rem", marginTop: "0.25rem" }}>
                              {item.note}
                            </span>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                  {servizi.length === 0 && (
                    <tr>
                      <td colSpan={4} style={{ padding: "0.9rem", color: "#9a948c", textAlign: "center" }}>
                        Nessun servizio specificato nella richiesta.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {ticket.note_sposi && (
              <div style={{ marginTop: "1rem" }}>
                <span style={{ fontSize: "0.75rem", textTransform: "uppercase", letterSpacing: "1px", color: "#9a948c", fontWeight: 800 }}>
                  Note degli Sposi
                </span>
                <p style={{ margin: "0.3rem 0 0", whiteSpace: "pre-wrap", color: "#514d48", fontSize: "0.9rem" }}>
                  {ticket.note_sposi}
                </p>
              </div>
            )}

            {ticket.note_direzione && (
              <div
                style={{
                  marginTop: "0.9rem",
                  background: "#fdf8f1",
                  border: "1px solid #efe7db",
                  borderRadius: "8px",
                  padding: "0.7rem 0.9rem",
                }}
              >
                <span style={{ fontSize: "0.75rem", textTransform: "uppercase", letterSpacing: "1px", color: "#9a948c", fontWeight: 800 }}>
                  Nota della Direzione
                </span>
                <p style={{ margin: "0.3rem 0 0", whiteSpace: "pre-wrap", color: "#514d48", fontSize: "0.9rem" }}>
                  {ticket.note_direzione}
                </p>
              </div>
            )}

            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.6rem", marginTop: "1.2rem" }}>
              {isPending && !freezeStatus.isFrozen ? (
                <Link
                  href={`/admin/preventivi/${quoteId}/modifica-servizi?ticketId=${ticket.id}`}
                  style={{
                    ...actionLinkStyle,
                    border: "1px solid #e58c2c",
                    background: "linear-gradient(90deg, #e58c2c 0%, #d47b1e 100%)",
                    color: "#fff",
                    fontWeight: 700,
                  }}
                >
                  ⚡ Approva &amp; Genera Allegato B
                </Link>
              ) : isPending && freezeStatus.isFrozen ? (
                <span
                  style={{
                    ...actionLinkStyle,
                    background: "#fef3c7",
                    borderColor: "#fcd34d",
                    color: "#92400e",
                    cursor: "not-allowed",
                  }}
                  title="A meno di 10 giorni dall'evento i servizi sono congelati: non è più possibile emettere Allegato B"
                >
                  🔒 Servizi Congelati (-10gg)
                </span>
              ) : null}
              {ticket.status === "nuovo" && (
                <ActionButton disabled={busy} onClick={() => applyStatus(ticket, "in_valutazione")}>
                  🕓 {rowBusy ? "Salvataggio…" : "Segna In Valutazione"}
                </ActionButton>
              )}
              {isPending && (
                <ActionButton
                  disabled={busy}
                  onClick={() => {
                    setError("");
                    setRejectNote("");
                    setRejectTarget(ticket);
                  }}
                >
                  🚫 Rifiuta / Non Accoglibile
                </ActionButton>
              )}
            </div>
          </Panel>
        );
      })}

      {rejectTarget && (
        <Modal title="Rifiuta Richiesta Servizi" onClose={() => setRejectTarget(null)}>
          <p style={{ color: "#6a6764", fontSize: "0.92rem" }}>
            La richiesta verrà marcata come <strong>rifiutata</strong> e la motivazione sarà visibile
            alla coppia.
          </p>
          <Field label="Motivazione del rifiuto (obbligatoria)">
            <textarea
              value={rejectNote}
              onChange={(e) => setRejectNote(e.target.value)}
              rows={3}
              style={{ ...inputStyle, resize: "vertical" }}
            />
          </Field>
          {error && <div style={{ color: "#d93838", fontSize: "0.85rem", marginTop: "0.4rem" }}>{error}</div>}
          <div style={{ display: "flex", justifyContent: "flex-end", gap: "0.6rem", marginTop: "1rem" }}>
            <ActionButton type="button" onClick={() => setRejectTarget(null)}>
              Annulla
            </ActionButton>
            <ActionButton primary type="button" disabled={busy} onClick={handleReject}>
              {busy ? "Salvataggio…" : "Conferma Rifiuto"}
            </ActionButton>
          </div>
        </Modal>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Tab: Cassa                                                          */
/* ------------------------------------------------------------------ */

function CassaTab({
  ledger,
  payments,
  onRegister,
  onCancel,
}: {
  ledger: EventLedger;
  payments: Payment[];
  onRegister: () => void;
  onCancel: (p: Payment) => void;
}) {
  const conguaglio = ledger.conguaglio;
  const validPayments = payments.filter((p) => p.stato !== "annullato");
  const [showTotalizzatori, setShowTotalizzatori] = useState<boolean>(validPayments.length > 0);
  const ssSpettanza = ledger.spettanza.santo_stefano || 0;
  const iovinoSpettanza = ledger.spettanza.iovino || 0;
  const totalSpettanza = ssSpettanza + iovinoSpettanza;
  const ssPct = totalSpettanza > 0 ? Math.round((ssSpettanza / totalSpettanza) * 100) : 50;
  const iovinoPct = totalSpettanza > 0 ? 100 - ssPct : 50;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1.2rem" }}>
      {/* Pannello 1: Registro incassi reali a piena larghezza */}
      <Panel title="Registro Incassi Reali" icon="💳">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.75rem", flexWrap: "wrap", marginBottom: "0.75rem" }}>
          <span style={{ fontSize: "0.82rem", color: "#78716c" }}>
            Le rate teoriche sono sempre visibili nel cockpit in alto. Qui registri e consulti i movimenti reali incassati.
          </span>
          <ActionButton primary onClick={onRegister}>+ Registra Incasso</ActionButton>
        </div>
        <div className="tda-desktop-only-sm" style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.84rem" }}>
            <thead>
              <tr style={{ textAlign: "left", color: "#9a948c", textTransform: "uppercase", fontSize: "0.7rem" }}>
                <th style={{ padding: "0.45rem" }}>Data</th>
                <th style={{ padding: "0.45rem", textAlign: "right" }}>Importo</th>
                <th style={{ padding: "0.45rem" }}>Metodo</th>
                <th style={{ padding: "0.45rem" }}>Ricevuto da</th>
                <th style={{ padding: "0.45rem" }}>Note</th>
                <th style={{ padding: "0.45rem" }} />
              </tr>
            </thead>
            <tbody>
              {payments.map((p) => {
                const cancelled = p.stato === "annullato";
                return (
                  <tr key={p.id} style={{ borderTop: "1px solid #f4f0ea", opacity: cancelled ? 0.55 : 1 }}>
                    <td style={{ padding: "0.5rem" }}>{formatDate(p.data_incasso)}</td>
                    <td style={{ padding: "0.5rem", textAlign: "right", fontWeight: 700, textDecoration: cancelled ? "line-through" : "none" }}>
                      {formatEuro(p.importo_cents / 100)}
                    </td>
                    <td style={{ padding: "0.5rem" }}>
                      <div>{METODO_LABELS[p.metodo] ?? p.metodo}</div>
                      <span style={{
                        fontSize: "0.68rem",
                        fontWeight: 700,
                        padding: "0.15rem 0.45rem",
                        borderRadius: "6px",
                        background: p.natura === "extra" ? "#fef3c7" : "#dbeafe",
                        color: p.natura === "extra" ? "#92400e" : "#1d4ed8",
                        display: "inline-block",
                        marginTop: "0.2rem"
                      }}>
                        {p.natura === "extra" ? "🌿 Extra" : "🏛️ Ufficiale"}
                      </span>
                    </td>
                    <td style={{ padding: "0.5rem" }}>{COMPANY_LABELS[p.incassato_da] ?? p.incassato_da}</td>
                    <td style={{ padding: "0.5rem", color: "#8a847c" }}>{cancelled ? `Annullato: ${p.annullato_motivo ?? ""}` : p.note || p.riferimento || "—"}</td>
                    <td style={{ padding: "0.5rem", textAlign: "right" }}>
                      {!cancelled && (
                        <button
                          type="button"
                          onClick={() => onCancel(p)}
                          style={{ background: "transparent", border: "1px solid #fca5a5", color: "#b91c1c", borderRadius: "6px", padding: "0.25rem 0.6rem", cursor: "pointer", fontSize: "0.78rem" }}
                        >
                          Annulla
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
              {payments.length === 0 && (
                <tr>
                  <td colSpan={6} style={{ padding: "1rem", textAlign: "center", color: "#9a948c" }}>Nessun incasso registrato.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="tda-mobile-only-sm">
          {payments.length === 0 ? (
            <div style={{ padding: "1rem", textAlign: "center", color: "#9a948c", fontSize: "0.85rem" }}>
              Nessun incasso registrato.
            </div>
          ) : (
            <div style={{ display: "grid", gap: "0.65rem" }}>
              {payments.map((p) => {
                const cancelled = p.stato === "annullato";
                return (
                  <div
                    key={`mob-${p.id}`}
                    style={{
                      padding: "0.75rem 0.85rem",
                      borderRadius: "10px",
                      border: "1px solid #f0ece5",
                      background: "#faf8f5",
                      opacity: cancelled ? 0.55 : 1,
                      display: "grid",
                      gap: "0.35rem",
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem" }}>
                      <strong style={{ fontSize: "0.86rem" }}>{formatDate(p.data_incasso)}</strong>
                      <strong style={{ fontSize: "0.95rem", color: "#166534", textDecoration: cancelled ? "line-through" : "none" }}>
                        {formatEuro(p.importo_cents / 100)}
                      </strong>
                    </div>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.4rem", flexWrap: "wrap", fontSize: "0.78rem", color: "#514d48" }}>
                      <span>{METODO_LABELS[p.metodo] ?? p.metodo} · {COMPANY_LABELS[p.incassato_da] ?? p.incassato_da}</span>
                      <span style={{ fontSize: "0.68rem", fontWeight: 700, padding: "0.12rem 0.45rem", borderRadius: "6px", background: p.natura === "extra" ? "#fef3c7" : "#dbeafe", color: p.natura === "extra" ? "#92400e" : "#1d4ed8" }}>
                        {p.natura === "extra" ? "🌿 Extra" : "🏛️ Ufficiale"}
                      </span>
                    </div>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem", fontSize: "0.76rem", color: "#78716c" }}>
                      <span>{cancelled ? `Annullato: ${p.annullato_motivo ?? ""}` : p.note || p.riferimento || "—"}</span>
                      {!cancelled && (
                        <button
                          type="button"
                          onClick={() => onCancel(p)}
                          style={{ background: "transparent", border: "1px solid #fca5a5", color: "#b91c1c", borderRadius: "6px", padding: "0.22rem 0.55rem", cursor: "pointer", fontSize: "0.75rem", flexShrink: 0 }}
                        >
                          Annulla
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

      </Panel>

      {/* Pannello 2: Ripartizione fiscale & societaria a piena larghezza */}
      <Panel title="Ripartizione Fiscale & Societaria" icon="🏛️">
        <div style={{ marginBottom: "1rem" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem", flexWrap: "wrap", fontSize: "0.78rem", fontWeight: 700, marginBottom: "0.35rem" }}>
            <span style={{ color: "#9a3412" }}>Santo Stefano S.r.l. · {ssPct}%</span>
            <span style={{ color: "#0f766e" }}>Iovino Banqueting S.r.l. · {iovinoPct}%</span>
          </div>
          <div style={{ display: "flex", height: "12px", borderRadius: "999px", overflow: "hidden", background: "#f1f5f9", border: "1px solid #e2e8f0" }}>
            <div style={{ width: `${ssPct}%`, background: "#c86b24", transition: "width 0.35s ease" }} />
            <div style={{ width: `${iovinoPct}%`, background: "#0f766e", transition: "width 0.35s ease" }} />
          </div>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 280px), 1fr))", gap: "1rem" }}>
          <CompanyCard
            name="Santo Stefano S.r.l."
            spettanza={ledger.spettanza.santo_stefano}
            incassato={ledger.incassato_per.santo_stefano}
            residuo={ledger.residuo_per.santo_stefano}
            color="#c86b24"
          />
          <CompanyCard
            name="Iovino Banqueting S.r.l."
            spettanza={ledger.spettanza.iovino}
            incassato={ledger.incassato_per.iovino}
            residuo={ledger.residuo_per.iovino}
            color="#0f766e"
          />
        </div>
        <div
          style={{
            marginTop: "1rem",
            padding: "0.8rem 1rem",
            borderRadius: "10px",
            background: conguaglio ? "#fff7ed" : "#f0fdf4",
            border: `1px solid ${conguaglio ? "#f5c98a" : "#86efac"}`,
            color: conguaglio ? "#9a5b12" : "#166534",
            fontWeight: 700,
            fontSize: "0.88rem",
          }}
        >
          {conguaglio
            ? `🔁 Conguaglio Inter-Societario: ${COMPANY_LABELS[conguaglio.da]} deve trasferire ${formatEuro(
                conguaglio.importo_cents / 100
              )} a ${COMPANY_LABELS[conguaglio.a]}.`
            : "✅ Nessun conguaglio inter-societario necessario."}
        </div>
      </Panel>

      {/* Pannello 3: Quadro a 4 Totalizzatori (collassabile se incassi ancora a zero) */}
      {(() => {
        const isOfficial = (p: Payment) => p.natura === "ufficiale" || (!p.natura && p.metodo !== "contanti");
        const isExtra = (p: Payment) => p.natura === "extra" || (!p.natura && p.metodo === "contanti");

        const ssOfficialPayments = validPayments.filter((p) => p.incassato_da === "santo_stefano" && isOfficial(p));
        const iovinoOfficialPayments = validPayments.filter((p) => p.incassato_da === "iovino" && isOfficial(p));
        const ssCashPayments = validPayments.filter((p) => p.incassato_da === "santo_stefano" && isExtra(p));
        const iovinoCashPayments = validPayments.filter((p) => p.incassato_da === "iovino" && isExtra(p));

        const ssOfficial = ssOfficialPayments.reduce((sum, p) => sum + p.importo_cents, 0);
        const iovinoOfficial = iovinoOfficialPayments.reduce((sum, p) => sum + p.importo_cents, 0);
        const ssCash = ssCashPayments.reduce((sum, p) => sum + p.importo_cents, 0);
        const iovinoCash = iovinoCashPayments.reduce((sum, p) => sum + p.importo_cents, 0);
        const total4 = ssOfficial + iovinoOfficial + ssCash + iovinoCash;
        const totalResiduo = (ledger.residuo_per.santo_stefano || 0) + (ledger.residuo_per.iovino || 0);

        const renderPaymentsBreakdown = (list: Payment[]) => {
          if (list.length === 0) {
            return (
              <div style={{ marginTop: "0.45rem", fontSize: "0.7rem", color: "#94a3b8", fontStyle: "italic" }}>
                Nessun incasso registrato
              </div>
            );
          }
          return (
            <div style={{ marginTop: "0.6rem", borderTop: "1px dashed #e2e8f0", paddingTop: "0.45rem" }}>
              <div style={{ fontSize: "0.65rem", fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.5px", color: "#64748b", marginBottom: "0.25rem" }}>
                Voci che compongono il totale ({list.length}):
              </div>
              <ul style={{ margin: 0, paddingLeft: "1rem", fontSize: "0.73rem", color: "#334155", display: "flex", flexDirection: "column", gap: "0.3rem" }}>
                {list.map((p) => (
                  <li key={p.id} style={{ lineHeight: 1.35 }}>
                    <strong style={{ color: "#0f172a" }}>{formatEuro(p.importo_cents / 100)}</strong>
                    {" — "}
                    <span>{p.note || p.riferimento || `${METODO_LABELS[p.metodo] || p.metodo} (${formatDate(p.data_incasso)})`}</span>
                  </li>
                ))}
              </ul>
            </div>
          );
        };

        return (
          <section
            style={{
              background: "#faf8f5",
              border: "1px solid #e8e2d9",
              borderRadius: "14px",
              overflow: "hidden",
            }}
          >
            <button
              type="button"
              onClick={() => setShowTotalizzatori((v) => !v)}
              aria-expanded={showTotalizzatori}
              style={{
                width: "100%",
                padding: "1rem 1.35rem",
                background: "transparent",
                border: "none",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: "0.8rem",
                flexWrap: "wrap",
                cursor: "pointer",
                fontFamily: "inherit",
                textAlign: "left",
              }}
            >
              <div>
                <div style={{ fontSize: "0.68rem", textTransform: "uppercase", letterSpacing: "1px", fontWeight: 800, color: "#8a847c" }}>
                  RENDICONTAZIONE DI CASSA
                </div>
                <div style={{ fontSize: "0.98rem", fontWeight: 700, color: "#1e1b18", marginTop: "0.15rem" }}>
                  🎯 Quadro a 4 Totalizzatori (Somme Riscosse ad Oggi)
                </div>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: "1rem", flexWrap: "wrap" }}>
                <span style={{ fontSize: "0.84rem", fontWeight: 800, color: "#16a34a" }}>
                  Incassato: {formatEuro(total4 / 100)}
                </span>
                <span style={{ fontSize: "0.84rem", fontWeight: 800, color: totalResiduo > 0 ? "#dc2626" : "#16a34a" }}>
                  Residuo: {formatEuro(totalResiduo / 100)}
                </span>
                <span style={{ fontSize: "0.8rem", fontWeight: 700, color: "#78716c" }}>
                  {showTotalizzatori ? "Nascondi ▲" : "Espandi ▼"}
                </span>
              </div>
            </button>
            {showTotalizzatori && (
              <div style={{ padding: "0 1.35rem 1.35rem", borderTop: "1px solid #e8e2d9" }}>
                <div style={{ fontSize: "0.75rem", color: "#78716c", margin: "0.75rem 0 0.85rem" }}>
                  Fotografia contabile delle somme già incassate e suddivise per cassa societaria e natura fiscale.
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 260px), 1fr))", gap: "0.8rem" }}>
                  <div style={{ padding: "0.75rem", borderRadius: "8px", background: "#fff", border: "1px solid #fed7aa" }}>
                    <div style={{ fontSize: "0.68rem", textTransform: "uppercase", fontWeight: 800, color: "#9a3412" }}>
                      1. Quota Ufficiale Santo Stefano S.r.l.
                    </div>
                    <div style={{ fontSize: "0.72rem", color: "#64748b", margin: "0.15rem 0 0.35rem" }}>
                      Fattura Fitto Location (Tracciato)
                    </div>
                    <div style={{ fontSize: "1.15rem", fontWeight: 800, color: "#9a3412" }}>
                      {formatEuro(ssOfficial / 100)}
                    </div>
                    {renderPaymentsBreakdown(ssOfficialPayments)}
                  </div>

                  <div style={{ padding: "0.75rem", borderRadius: "8px", background: "#fff", border: "1px solid #99f6e4" }}>
                    <div style={{ fontSize: "0.68rem", textTransform: "uppercase", fontWeight: 800, color: "#0f766e" }}>
                      2. Quota Ufficiale Iovino Banqueting S.r.l.
                    </div>
                    <div style={{ fontSize: "0.72rem", color: "#64748b", margin: "0.15rem 0 0.35rem" }}>
                      Fattura Somministrazione Catering (Tracciato)
                    </div>
                    <div style={{ fontSize: "1.15rem", fontWeight: 800, color: "#115e59" }}>
                      {formatEuro(iovinoOfficial / 100)}
                    </div>
                    {renderPaymentsBreakdown(iovinoOfficialPayments)}
                  </div>

                  <div style={{ padding: "0.75rem", borderRadius: "8px", background: "#fff", border: "1px solid #fdba74" }}>
                    <div style={{ fontSize: "0.68rem", textTransform: "uppercase", fontWeight: 800, color: "#c2410c" }}>
                      3. Quota Contanti Santo Stefano S.r.l.
                    </div>
                    <div style={{ fontSize: "0.72rem", color: "#64748b", margin: "0.15rem 0 0.35rem" }}>
                      Extra Location / Fornitori contanti
                    </div>
                    <div style={{ fontSize: "1.15rem", fontWeight: 800, color: "#9a3412" }}>
                      {formatEuro(ssCash / 100)}
                    </div>
                    {renderPaymentsBreakdown(ssCashPayments)}
                  </div>

                  <div style={{ padding: "0.75rem", borderRadius: "8px", background: "#fff", border: "1px solid #a7f3d0" }}>
                    <div style={{ fontSize: "0.68rem", textTransform: "uppercase", fontWeight: 800, color: "#059669" }}>
                      4. Quota Contanti Iovino Banqueting S.r.l.
                    </div>
                    <div style={{ fontSize: "0.72rem", color: "#64748b", margin: "0.15rem 0 0.35rem" }}>
                      Extra Banqueting / Fornitori contanti
                    </div>
                    <div style={{ fontSize: "1.15rem", fontWeight: 800, color: "#065f46" }}>
                      {formatEuro(iovinoCash / 100)}
                    </div>
                    {renderPaymentsBreakdown(iovinoCashPayments)}
                  </div>
                </div>
              </div>
            )}
          </section>
        );
      })()}
    </div>
  );
}

function StagePill({ stato }: { stato: string }) {
  const map: Record<string, { label: string; bg: string; color: string }> = {
    saldata: { label: "Saldata", bg: "#dcfce7", color: "#166534" },
    parziale: { label: "Parziale", bg: "#fef9c3", color: "#854d0e" },
    da_pagare: { label: "Da pagare", bg: "#e0e7ff", color: "#3730a3" },
    scaduta: { label: "Scaduta", bg: "#fee2e2", color: "#b91c1c" },
  };
  const s = map[stato] ?? { label: stato, bg: "#f3f4f6", color: "#4b5563" };
  return <span style={{ background: s.bg, color: s.color, padding: "0.2rem 0.65rem", borderRadius: "999px", fontSize: "0.72rem", fontWeight: 800 }}>{s.label}</span>;
}

function CompanyCard({
  name,
  spettanza,
  incassato,
  residuo,
  color,
}: {
  name: string;
  spettanza: number;
  incassato: number;
  residuo: number;
  color: string;
}) {
  return (
    <div style={{ border: `1px solid ${color}22`, borderLeft: `4px solid ${color}`, borderRadius: "10px", padding: "0.9rem 1rem", background: "#fff" }}>
      <strong style={{ fontSize: "0.85rem", color }}>{name}</strong>
      <div style={{ marginTop: "0.5rem" }}>
        <InfoRow label="Spettanza" value={formatEuro(spettanza / 100)} />
        <InfoRow label="Incassato fisicamente" value={formatEuro(incassato / 100)} />
        <InfoRow label="Residuo" value={formatEuro(residuo / 100)} />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Tab: Diario                                                         */
/* ------------------------------------------------------------------ */

function DiarioTab({ diary }: { diary: Record<string, any> | null }) {
  const answers: Record<string, any> = (diary?.answers && typeof diary.answers === "object" ? diary.answers : {}) as Record<string, any>;
  const progress = computeDiaryProgress(answers);

  return (
    <div>
      <Panel title="Wedding Diary — Preferenze Sposi (sola lettura)" icon="📖">
        <div style={{ display: "flex", alignItems: "center", gap: "1rem" }}>
          <div style={{ flex: 1, height: 10, background: "#f0ece5", borderRadius: "999px", overflow: "hidden" }}>
            <div style={{ width: `${progress}%`, height: "100%", background: "linear-gradient(90deg,#e58c2c,#d47b1e)" }} />
          </div>
          <strong style={{ color: "#e58c2c" }}>{progress}% compilato</strong>
        </div>
        {!diary && <p style={{ color: "#9a948c", marginBottom: 0, marginTop: "1rem" }}>Nessun Wedding Diary compilato dagli sposi.</p>}
      </Panel>

      {WEDDING_DIARY_SECTIONS.map((section) => {
        const filled = section.fields.filter((f) => isDiaryFieldFilled(answers[f.name])).length;
        const pct = section.fields.length ? Math.round((filled / section.fields.length) * 100) : 0;
        return (
          <Panel key={section.id} title={section.titleIt} icon={section.icon}>
            <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: "0.6rem" }}>
              <span style={{ background: pct === 100 ? "#dcfce7" : pct > 0 ? "#fef9c3" : "#f3f4f6", color: pct === 100 ? "#166534" : pct > 0 ? "#854d0e" : "#6b7280", padding: "0.2rem 0.7rem", borderRadius: "999px", fontSize: "0.75rem", fontWeight: 800 }}>
                {pct}%
              </span>
            </div>
            {section.fields.map((field) => {
              const value = answers[field.name];
              const rendered = Array.isArray(value) ? value.join(", ") : value;
              return <InfoRow key={field.name} label={field.labelIt} value={rendered ? String(rendered) : "—"} />;
            })}
          </Panel>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Tab: Ospiti                                                         */
/* ------------------------------------------------------------------ */

function OspitiTab({
  guests,
  quote,
  onPrint,
}: {
  guests: { adulti: number; bambini: number; celiaci: number; veg: number; intolleranze: number; staff: number };
  quote: Quote;
  onPrint: () => void;
}) {
  const counters = [
    { label: "Adulti", value: guests.adulti, icon: "🧑" },
    { label: "Bambini", value: guests.bambini, icon: "🧒" },
    { label: "Menu speciali / senza lattosio", value: guests.celiaci, icon: "🍽️" },
    { label: "Vegani / Vegetariani", value: guests.veg, icon: "🥗" },
    { label: "Intolleranze lievi segnalate", value: guests.intolleranze, icon: "⚠️" },
    { label: "Staff / Fornitori", value: guests.staff, icon: "🧑‍🍳" },
  ];
  const note = String((quote as any).note_ospiti ?? (quote as any).note_visita_segreteria ?? "");

  return (
    <div>
      <Panel title="Contatori Cucina Iovino" icon="👥">
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: "0.9rem" }}>
          {counters.map((c) => (
            <div key={c.label} style={{ background: "#fdfbf7", border: "1px solid #efe7db", borderRadius: "12px", padding: "1rem", textAlign: "center" }}>
              <span style={{ fontSize: "1.5rem" }}>{c.icon}</span>
              <div style={{ fontSize: "1.7rem", fontWeight: 800, color: "#1e1b18" }}>{c.value}</div>
              <div style={{ fontSize: "0.78rem", color: "#8a847c", fontWeight: 600 }}>{c.label}</div>
            </div>
          ))}
        </div>
      </Panel>

      <Panel title="Elenco Dettagliato & Note Alimentari" icon="📝">
        {note ? (
          <p style={{ whiteSpace: "pre-wrap", margin: 0, color: "#514d48", fontSize: "0.9rem" }}>{note}</p>
        ) : (
          <p style={{ color: "#9a948c", margin: 0 }}>Nessuna nota alimentare registrata. La lista definitiva va consegnata entro 10 giorni dall&apos;evento.</p>
        )}
        <div style={{ marginTop: "1.2rem" }}>
          <ActionButton primary onClick={onPrint}>🖨️ Stampa Scheda Cucina per Iovino</ActionButton>
        </div>
      </Panel>
    </div>
  );
}
