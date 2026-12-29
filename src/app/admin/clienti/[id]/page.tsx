import Link from "next/link";
import { getStore } from "@/lib/localDb";
import { getClientsFast, getQuotesFast } from "@/lib/dataHelper";
import { getOpenDayAdminData } from "@/lib/openDayCloudSync";
import { hydrateStoreFromCloud } from "@/lib/cloudStoreSync";
import { getGCalClientsMap, getMergedRealAppointments, getMergedRealQuotes } from "@/lib/gcalProjection";
import {
  collectPaymentsForEvent,
  formatEventCode,
  isQuestionMarkUnpaidEvent,
  mergePaymentsDeduplicated,
} from "@/lib/gcalSmartParser";
import { fetchAllPaymentsFromSupabase, getClientByIdFromSupabase } from "@/lib/supabaseDb";
import { computeEventLedger } from "@/lib/eventLedger";
import { deriveEventStage } from "@/lib/eventStage";
import {
  classifyClientOptionQuote,
  isConfirmedRealEvent,
  isOptionDeadlineRecord,
} from "@/lib/clientJourneyHelper";
import { matchesContractRecordForQuote } from "@/lib/demoRolePlay";
import { getEmailTrackingForClient } from "@/lib/emailSes";
import { getGCalSyncStateCloud, type PrivacyConsentProof } from "@/lib/gcalCloudStore";
import ClienteDettaglioClient from "./ClienteDettaglioClient";
import type {
  ClienteDetail,
  ClienteEsperienzaRow,
  ClienteMetrics,
  ClienteRicevimentoRow,
  ClienteTimelineItem,
} from "./ClienteDettaglioClient";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

/** Estrae la parte data 'YYYY-MM-DD' da un valore ISO/italiano. */
function onlyDate(value: unknown): string {
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(String(value ?? ""));
  return match ? match[1] : "";
}

/** Solo le cifre di un telefono, per un matching robusto tra formati diversi. */
function digitsOnly(value: unknown): string {
  return String(value ?? "").replace(/\D/g, "");
}

/** Etichetta leggibile della formula di concessione. */
function formulaLabel(quote: any): string {
  const raw = String(quote?.formula_opzione || quote?.tipo_esclusiva || "").toLowerCase();
  if (raw.includes("tufo")) return "Sala Tufo";
  if (raw.includes("esclusiva") && !raw.includes("semi")) return "Esclusiva";
  if (raw) return "Sala Bianca";
  return "—";
}

/** Un contratto è "firmato" se la quote lo dichiara o esiste un record firmato. */
function matchesSignedContract(record: any, quote: any): boolean {
  return matchesContractRecordForQuote(record, quote);
}

/** Costruisce il link al contratto precompilato per una quote esistente. */
function buildContractUrl(client: any, quote: any): string {
  const params = new URLSearchParams();
  const nome = [client?.nome, client?.cognome].filter(Boolean).join(" ").trim();
  if (nome) params.set("nome", nome);
  const partner = client?.sposera_nome || client?.partnerNome || client?.partner;
  if (partner) params.set("partner_nome", String(partner));
  if (client?.telefono) params.set("telefono", String(client.telefono));
  if (client?.email) params.set("email", String(client.email));

  const data = onlyDate(quote?.data_evento);
  if (data) params.set("data", data);
  if (quote?.turno) params.set("turno", quote.turno === "cena" ? "cena" : "pranzo");

  const tipoEsclusiva = String(quote?.tipo_esclusiva || "").toLowerCase();
  if (tipoEsclusiva === "esclusiva") params.set("tipo_esclusiva", "esclusiva");
  else if (tipoEsclusiva) params.set("tipo_esclusiva", "semi_esclusiva");

  const spazi = Array.isArray(quote?.spazi_riservati) ? quote.spazi_riservati : [];
  const tufo = spazi.some((s: unknown) => /tufo|promesse/i.test(String(s)));
  const formula = String(quote?.formula_opzione || "").toLowerCase();
  if (formula === "sala_bianca" || formula === "sala_tufo") params.set("formula", formula);
  else if (tipoEsclusiva !== "esclusiva" && tufo) params.set("formula", "sala_tufo");

  const query = params.toString();
  return query ? `/admin/contratti?${query}` : "/admin/contratti";
}

export default async function ClienteDettaglioPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await hydrateStoreFromCloud({ scopes: ["r2", "payments"] });
  const { id } = await params;
  const store = getStore();

  // Unione dati: Supabase EU (Source of Truth primaria) + store locale + Open Day + clienti/eventi/appuntamenti GCal.
  const [sbFullClient, supabaseClients, quotesFromFast, openDayData, gcalClientsData, allAppointments, sbPayments, gcalState] = await Promise.all([
    getClientByIdFromSupabase(id).catch(() => null),
    getClientsFast().catch(() => []),
    getQuotesFast().catch(() => []),
    getOpenDayAdminData().catch(() => ({ openDayClients: [] })),
    getGCalClientsMap().catch(() => ({ clients: [], eventsByClient: new Map() })),
    getMergedRealAppointments(store.appointments || [], { clientId: id }).catch(() => store.appointments || []),
    fetchAllPaymentsFromSupabase().catch(() => null),
    getGCalSyncStateCloud().catch(() => null),
  ]);
  const quoteMap = new Map<string, any>();
  for (const q of quotesFromFast || []) {
    if (q && q.id) quoteMap.set(String(q.id), q);
  }
  for (const q of store.quotes || []) {
    if (q && q.id && !quoteMap.has(String(q.id))) quoteMap.set(String(q.id), q);
  }
  const quotes: any[] = await getMergedRealQuotes([...quoteMap.values()]);

  // Anagrafica di riferimento: Supabase EU (primaria, con diary_answers completo per ID) + store locale + Google Calendar + snapshot quote + Open Day.
  const clientMap = new Map<string, any>();
  if (sbFullClient && sbFullClient.id) {
    clientMap.set(String(sbFullClient.id), sbFullClient);
  }
  for (const sc of supabaseClients || []) {
    if (sc && sc.id && !clientMap.has(String(sc.id))) clientMap.set(String(sc.id), sc);
  }
  for (const c of store.clients || []) {
    if (c && c.id && !clientMap.has(String(c.id))) clientMap.set(String(c.id), c);
  }
  for (const gc of gcalClientsData?.clients || []) {
    if (gc && gc.id && !clientMap.has(String(gc.id))) {
      clientMap.set(String(gc.id), gc);
    }
  }
  for (const q of quotes) {
    const cid = String(q?.client_id || q?.clients?.id || "").trim();
    if (cid && !clientMap.has(cid) && q?.clients) clientMap.set(cid, q.clients);
  }
  for (const od of openDayData?.openDayClients || []) {
    if (od && od.id && !clientMap.has(od.id)) {
      clientMap.set(od.id, {
        id: od.id,
        nome: od.nome,
        cognome: od.cognome || "",
        email: od.email,
        telefono: od.telefono,
        provenienza: od.provenienza || "QR Code Open Day",
        created_at: od.created_at,
        tipo_cliente: "wedding",
        tags: od.tags || ["Open Day"],
        dataSognata: od.dataSognata,
        diaryAnswers: od.diaryAnswers || {},
        diaryProgress: od.diaryProgress || 0,
      });
    }
  }
  const clients: any[] = [...clientMap.values()];
  const search = String(id || "").trim().toLowerCase();

  // 1. Cliente in anagrafica, altrimenti dallo snapshot presente nelle quote.
  let client =
    clients.find((c: any) => c && String(c.id || "").toLowerCase() === search) || null;

  if (!client) {
    const snapshotQuote =
      quotes.find((q: any) => q && String(q.client_id || "").toLowerCase() === search) ||
      quotes.find((q: any) => q && q.clients && String(q.clients.id || "").toLowerCase() === search) ||
      quotes.find((q: any) => q && String(q.id || "").toLowerCase() === search);
    client = snapshotQuote?.clients || null;
  }

  if (!client) {
    return (
      <div
        style={{
          maxWidth: "720px",
          margin: "5rem auto",
          textAlign: "center",
          fontFamily: "'Outfit', sans-serif",
        }}
      >
        <span
          style={{
            textTransform: "uppercase",
            letterSpacing: "2px",
            fontSize: "0.8rem",
            color: "#e58c2c",
            fontWeight: "bold",
          }}
        >
          Club TDA
        </span>
        <h1 style={{ margin: "0.4rem 0 0.6rem 0", color: "#1e1b18", fontFamily: "serif" }}>
          Cliente non trovato
        </h1>
        <p style={{ color: "#777", marginBottom: "2rem" }}>
          Il contatto richiesto non è presente nella rubrica Club TDA.
        </p>
        <Link
          href="/admin/clienti"
          style={{
            display: "inline-block",
            padding: "0.85rem 1.6rem",
            background: "#1e1b18",
            color: "#f6c177",
            borderRadius: "10px",
            fontWeight: 700,
            textDecoration: "none",
          }}
        >
          ← Torna a Club TDA
        </Link>
      </div>
    );
  }

  const clientId = String(client.id || id);
  const email = String(client.email || "").trim().toLowerCase();
  const secondaryEmails = new Set(
    [email, ...(Array.isArray(client.email_secondarie) ? client.email_secondarie : [])]
      .map((e: unknown) => String(e || "").trim().toLowerCase())
      .filter(Boolean)
  );
  const phone = digitsOnly(client.telefono);
  const secondaryPhones = new Set(
    [phone, ...(Array.isArray(client.telefoni_secondari) ? client.telefoni_secondari : [])]
      .map((p: unknown) => digitsOnly(p))
      .filter(Boolean)
  );
  const today = new Date().toISOString().slice(0, 10);

  // 2. Pagamenti deduplicati (Supabase + locale) e indice variazioni.
  const mergedPayments = mergePaymentsDeduplicated(store.payments, sbPayments);

  const changesByQuote = new Map<string, any[]>();
  for (const c of store.quote_changes || []) {
    const key = String(c?.quote_id || c?.quoteId || "").toLowerCase();
    if (!key) continue;
    const list = changesByQuote.get(key);
    if (list) list.push(c);
    else changesByQuote.set(key, [c]);
  }

  const signedContracts = (store.signed_contracts || []).filter(Boolean);

  // 3. Quote collegate: priorità assoluta a client_id esplicito;
  // se l'evento è già assegnato a un altro cliente esistente, NON ricatturarlo via telefono/email!
  const isLinkedQuote = (q: any): boolean => {
    const cid = String(q?.client_id || "").trim();
    if (clientId && cid === clientId) return true;
    if (cid && clientMap.has(cid)) return false;

    const c = q?.clients || clients.find((cc: any) => cc && String(cc.id || "") === cid);
    if (!c) return false;
    const cEmail = String(c.email || "").trim().toLowerCase();
    if (cEmail && secondaryEmails.has(cEmail)) return true;
    const cPhone = digitsOnly(c.telefono);
    if (cPhone && secondaryPhones.has(cPhone)) return true;
    return false;
  };

  const linkedQuotes = quotes.filter(isLinkedQuote);

  const ricevimenti: ClienteRicevimentoRow[] = [];
  const optionHistoryTimeline: ClienteTimelineItem[] = [];
  let ltvRicevimenti = 0;
  let incassatoReale = 0;
  let hasWedding = false;
  let hasPrivato = false;
  let hasPast = false;
  let earliestEvent = "";

  const quoteSignedFlags = linkedQuotes.map((q) =>
    Boolean(
      q.status === "firmato" ||
        q.data_firma ||
        q.signed_at ||
        isQuestionMarkUnpaidEvent(q) ||
        signedContracts.some((record: any) => matchesSignedContract(record, q))
    )
  );
  const confirmedQuotesForClient = linkedQuotes.filter((q, idx) =>
    isConfirmedRealEvent(q, quoteSignedFlags[idx])
  );

  for (let qi = 0; qi < linkedQuotes.length; qi++) {
    const q = linkedQuotes[qi];
    const isSigned = quoteSignedFlags[qi];
    const qid = String(q.id || "").toLowerCase();
    const payments = collectPaymentsForEvent(mergedPayments, [
      q.id,
      q.gcal_id,
      q.gcal_id ? `gcal-ev-${q.gcal_id}` : null,
      q.tda_entity_id,
    ]);
    const changes = changesByQuote.get(qid) || [];
    const confirmed = changes.filter((c: any) => c?.status === "confermato");
    const pending = changes.filter((c: any) => c?.status === "pending");

    const data = onlyDate(q.data_evento);
    if (isOptionDeadlineRecord(q) || (!isSigned && (String(q.status || "").toLowerCase() === "opzione" || Boolean(q.is_verbal_confirmation)))) {
      const optCls = classifyClientOptionQuote(q, confirmedQuotesForClient, today);
      if (optCls.role === "timeline_only") {
        const subTitle = String(q.gcal_raw_summary || q.titolo || q.sotto_tipo_evento || "Opzione").trim();
        const linkedDateLabel = optCls.linkedEventDate
          ? `${optCls.linkedEventDate.slice(8, 10)}/${optCls.linkedEventDate.slice(5, 7)}/${optCls.linkedEventDate.slice(0, 4)}`
          : "";
        optionHistoryTimeline.push({
          id: String(q.id || `opt-${qi}`),
          kind: "opzione",
          data: data || "",
          titolo: isOptionDeadlineRecord(q)
            ? `Scadenza opzione · ${String(q.gcal_raw_summary || "").replace(/^scad(?:enza|\.)?\s+op[zt]ion[ei]?\s*/i, "").trim() || formatEventCode(String(q.id || ""), q.contract_code)}`
            : `Opzione · ${String(q.sotto_tipo_evento || (q.tipo_evento === "wedding" ? "Matrimonio" : "Evento"))}`,
          dettaglio:
            optCls.outcome === "confirmed" && linkedDateLabel
              ? `Confluita nell'evento confermato del ${linkedDateLabel} · ${subTitle}`
              : subTitle,
          badgeColor: optCls.badgeColor,
          badgeLabel: optCls.badgeLabel,
        });
        const created = onlyDate(q.created_at) || data;
        if (created && (!earliestEvent || created < earliestEvent)) earliestEvent = created;
        continue;
      }
    }

    const ledger = computeEventLedger(q, payments, confirmed, pending, today);
    ltvRicevimenti += ledger.concordato_cents / 100;
    incassatoReale += ledger.incassato_cents / 100;

    if (data && data < today) hasPast = true;
    if (q.tipo_evento === "wedding") hasWedding = true;
    else hasPrivato = true;

    const created = onlyDate(q.created_at) || data;
    if (created && (!earliestEvent || created < earliestEvent)) earliestEvent = created;

    const stage = deriveEventStage(q, { today, isSigned });
    const hasValidPayment = payments.some(
      (p: any) => p && p.stato !== "annullato" && Number(p.importo_cents) > 0
    );
    const awaitingDepositLabel = isQuestionMarkUnpaidEvent(q) && !hasValidPayment ? " (? Senza acconto)" : "";

    ricevimenti.push({
      id: String(q.id || ""),
      tipoEvento: q.tipo_evento === "wedding" ? "wedding" : "eventi",
      titolo: String(q.sotto_tipo_evento || (q.tipo_evento === "wedding" ? "Matrimonio" : "Ricevimento Privato")),
      data: data || null,
      turno: q.turno === "cena" ? "cena" : q.turno === "pranzo" ? "pranzo" : "",
      formula: formulaLabel(q),
      spazi: Array.isArray(q.spazi_riservati) ? q.spazi_riservati.map((s: unknown) => String(s)) : [],
      codiceTda: formatEventCode(String(q.id || ""), q.contract_code),
      stage: stage.stage,
      stageLabel: `${stage.label}${awaitingDepositLabel}`,
        badgeColor: stage.badgeColor,
        concordato: ledger.concordato_cents / 100,
        incassato: ledger.incassato_cents / 100,
        ssOfficial: payments.filter((p: any) => p?.incassato_da === 'santo_stefano' && p?.natura !== 'extra').reduce((sum: number, p: any) => sum + (Number(p?.importo_cents) || 0), 0) / 100,
        iovinoOfficial: payments.filter((p: any) => p?.incassato_da === 'iovino' && p?.natura !== 'extra').reduce((sum: number, p: any) => sum + (Number(p?.importo_cents) || 0), 0) / 100,
        ssCash: payments.filter((p: any) => p?.incassato_da === 'santo_stefano' && p?.natura === 'extra').reduce((sum: number, p: any) => sum + (Number(p?.importo_cents) || 0), 0) / 100,
        iovinoCash: payments.filter((p: any) => p?.incassato_da === 'iovino' && p?.natura === 'extra').reduce((sum: number, p: any) => sum + (Number(p?.importo_cents) || 0), 0) / 100,
        payments: payments.map((p: any) => ({
          id: String(p?.id || ''),
          data_incasso: String(p?.data_incasso || ''),
          importo_cents: Number(p?.importo_cents) || 0,
          metodo: String(p?.metodo || ''),
          incassato_da: String(p?.incassato_da || ''),
          natura: String(p?.natura || 'ufficiale'),
          riferimento: p?.riferimento ? String(p.riferimento) : undefined,
          note: p?.note ? String(p.note) : undefined,
        })),
      isSigned,
      contractUrl: buildContractUrl(client, q),
    });
  }

  ricevimenti.sort((a, b) => String(b.data || "").localeCompare(String(a.data || "")));

  // 4. Esperienze location (storico personale, concorre al LTV).
  const experiencesRaw: any[] = Array.isArray(client.esperienze_location)
    ? client.esperienze_location
    : [];

  const esperienze: ClienteEsperienzaRow[] = experiencesRaw
    .map((e: any) => ({
      id: String(e?.id || ""),
      titolo: String(e?.titolo || ""),
      data: onlyDate(e?.data),
      coperti: Number(e?.coperti) || 0,
      totale_speso: Number(e?.totale_speso) || 0,
      note: e?.note ? String(e.note) : "",
      created_at: onlyDate(e?.created_at),
    }))
    .sort((a, b) => String(b.data).localeCompare(String(a.data)));

  const ltvEsperienze = esperienze.reduce((sum, e) => sum + e.totale_speso, 0);

  // 4b. Storia completa del cliente (visite/appuntamenti -> opzioni -> eventi confermati -> esperienze)
  const linkedAppointments = (allAppointments || []).filter((a: any) => {
    if (!a) return false;
    const aid = String(a.client_id || "").trim();
    if (aid && aid === clientId) return true;
    if (aid && clientMap.has(aid)) return false;
    const aPhone = digitsOnly(a.telefono);
    const aEmail = String(a.email || "").trim().toLowerCase();
    if (aEmail && secondaryEmails.has(aEmail)) return true;
    if (aPhone) {
      for (const sp of secondaryPhones) {
        if (aPhone === sp || aPhone.endsWith(sp) || sp.endsWith(aPhone)) return true;
      }
    }
    return false;
  });

  const timeline: ClienteTimelineItem[] = [];
  for (const a of linkedAppointments) {
    const d = onlyDate(a.dataAppuntamento || a.dataOra);
    const sub = String(a.sotto_tipo_evento || (a.tipo === "wedding" ? "Matrimonio" : "Evento")).trim();
    const isDef = /definizione|conferma|contratto/i.test(String(a.note || ""));
    const isAssaggio = /assaggi/i.test(String(a.note || ""));
    const faseLabel = isDef
      ? "Definizione / Conferma"
      : isAssaggio
        ? "Prova Menu / Assaggio"
        : d && d < today
          ? "Appuntamento effettuato"
          : "Appuntamento in programma";
    const details = [
      a.orarioAppuntamento ? `Ore ${a.orarioAppuntamento}` : "",
      a.dataEventoPresunta ? `Data evento desiderata: ${a.dataEventoPresunta}` : "",
      a.ospitiPrevisti ? `${a.ospitiPrevisti} ospiti` : "",
    ]
      .filter(Boolean)
      .join(" · ");
    timeline.push({
      id: String(a.id),
      kind: isDef ? "definizione" : "appuntamento",
      data: d,
      ora: a.orarioAppuntamento || undefined,
      titolo: `${faseLabel} · ${sub}`,
      dettaglio: details || String(a.note || "").split("\n")[0] || "Visita / contatto in agenda",
      badgeColor: isDef ? "#7c3aed" : "#2563eb",
      badgeLabel: isDef ? "Definizione" : "Appuntamento",
    });
  }
  for (const optStep of optionHistoryTimeline) {
    timeline.push(optStep);
  }
  for (const r of ricevimenti) {
    timeline.push({
      id: r.id,
      kind: r.isSigned ? "evento" : "opzione",
      data: r.data || "",
      titolo: `${r.titolo} (${r.codiceTda})`,
      dettaglio: [r.formula, r.turno === "cena" ? "Cena" : r.turno === "pranzo" ? "Pranzo" : "", r.stageLabel]
        .filter(Boolean)
        .join(" · "),
      badgeColor: r.badgeColor,
      badgeLabel: r.stageLabel,
      href: `/admin/eventi/${r.id}`,
    });
  }
  for (const e of esperienze) {
    timeline.push({
      id: e.id,
      kind: "esperienza",
      data: e.data,
      titolo: e.titolo,
      dettaglio: [e.coperti ? `${e.coperti} coperti` : "", e.note || ""].filter(Boolean).join(" · "),
      badgeColor: "#0284c7",
      badgeLabel: "Evento Location",
    });
  }
  timeline.sort((a, b) => String(a.data || "9999").localeCompare(String(b.data || "9999")));

  // 5. Cliente dal = primo tra data evento, appuntamento, registrazione e prima esperienza.
  const firstApptDate = [...linkedAppointments]
    .map((a: any) => onlyDate(a.dataAppuntamento || a.dataOra))
    .filter(Boolean)
    .sort()[0];
  const createdFromClient = onlyDate(client.created_at);
  const firstExperience = [...esperienze]
    .map((e) => e.data)
    .filter(Boolean)
    .sort()[0];
  const clienteDal =
    [earliestEvent, firstApptDate, createdFromClient, firstExperience].filter(Boolean).sort()[0] || "";

  // 6. Badge fidelizzazione (coerenti con la rubrica Club TDA).
  const eventiCount = ricevimenti.length;
  let isClub = hasPast || eventiCount > 1 || esperienze.length > 0;

  // Etichette manuali del cliente (se presenti) hanno priorità sul fallback automatico.
  const manualTags = Array.isArray(client?.tags)
    ? client.tags.map((t: unknown) => String(t ?? "").trim()).filter(Boolean)
    : [];

  let tags: string[];
  if (manualTags.length > 0) {
    tags = manualTags;
    isClub = manualTags.includes("VIP Club TDA");
  } else {
    tags = [];
    if (isClub) tags.push("VIP Club TDA");
    if (hasWedding) tags.push("Sposi");
    if (hasPrivato) tags.push("Privato");
  }

  const diaryObj =
    client.diary_answers && typeof client.diary_answers === "object" && !Array.isArray(client.diary_answers)
      ? (client.diary_answers as Record<string, any>)
      : {};
  const matchingOverride = Object.values(gcalState?.manualOverrides || {}).find((ov: any) => {
    if (!ov) return false;
    if (String(ov.clientId || "") === clientId) return true;
    const ovEmail = String(ov.schedaUnica?.email || "").trim().toLowerCase();
    if (ovEmail && secondaryEmails.has(ovEmail)) return true;
    const ovPhone = digitsOnly(ov.schedaUnica?.telefono);
    if (ovPhone.length >= 8) {
      for (const sp of secondaryPhones) {
        if (sp && (ovPhone === sp || ovPhone.endsWith(sp) || sp.endsWith(ovPhone))) return true;
      }
    }
    return false;
  }) as any;
  const privacyConsent: PrivacyConsentProof | null =
    diaryObj.privacy_consent || matchingOverride?.schedaUnica?.privacyConsent || null;
  const schedaUnicaSnapshot =
    diaryObj.scheda_unica_snapshot ||
    (matchingOverride?.schedaUnica
      ? {
          sottoTipoEvento: matchingOverride.schedaUnica.sottoTipoEvento || "",
          dataEvento: matchingOverride.schedaUnica.dataEvento || "",
          periodoIndicativo: matchingOverride.schedaUnica.periodoIndicativo || "",
          adulti: matchingOverride.schedaUnica.adulti,
          bambini: matchingOverride.schedaUnica.bambini,
          preferenzaSalaTurno: matchingOverride.schedaUnica.preferenzaSalaTurno || "",
          esitoVisita: matchingOverride.schedaUnica.esitoVisita || "",
          referenteInterno: matchingOverride.schedaUnica.referenteInterno || "",
          noteLibere: matchingOverride.schedaUnica.noteLibere || "",
          questionarioNote: matchingOverride.schedaUnica.questionarioNote || "",
          updatedAt: matchingOverride.schedaUnica.updatedAt,
        }
      : null);

  const cliente: ClienteDetail = {
    id: clientId,
    nome: String(client.nome || ""),
    cognome: String(client.cognome || ""),
    coniuge: [
      client.sposera_nome || client.partnerNome || client.partner || client.nome_partner,
      client.sposera_cognome || client.partnerCognome,
    ]
      .filter(Boolean)
      .join(" ")
      .trim(),
    email: String(client.email || ""),
    telefono: String(client.telefono || ""),
    telefoniSecondari: Array.isArray(client.telefoni_secondari)
      ? client.telefoni_secondari.map(String).filter(Boolean)
      : [],
    emailSecondarie: Array.isArray(client.email_secondarie)
      ? client.email_secondarie.map(String).filter(Boolean)
      : [],
    citta: String(client.citta_di_residenza || client.citta || ""),
    provenienza: String(client.provenienza || ""),
    professione: String(client.professione || ""),
    codiceFiscale: String(client.codice_fiscale || ""),
    tipoCliente: client.tipo_cliente === "azienda" ? "azienda" : "privato",
    ragioneSociale: String(client.ragione_sociale || ""),
    partitaIva: String(client.partita_iva || ""),
    sdi: String(client.sdi || ""),
    pec: String(client.pec || ""),
    tags,
    isClub,
    createdAt: String(client.created_at || ""),
    memoria: {
      note_roberto: String(client.note_roberto || client.note || schedaUnicaSnapshot?.noteLibere || ""),
      intolleranze: String(client.intolleranze || ""),
      cibi_preferiti: String(client.cibi_preferiti || ""),
      vini_preferiti: String(client.vini_preferiti || ""),
      spazi_del_cuore: String(client.spazi_del_cuore || ""),
      anniversario: String(client.anniversario || ""),
    },
    privacyConsent,
    schedaUnicaSnapshot,
  };

  const metrics: ClienteMetrics = {
    ltvTotale: ltvRicevimenti + ltvEsperienze,
    ltvRicevimenti,
    ltvEsperienze,
    incassatoReale,
    ricevimentiCount: ricevimenti.length,
    eventiLocationCount: esperienze.length,
    clienteDal,
  };

  const initialEmailRecords = await getEmailTrackingForClient({
    clientId: id,
    quoteIds: ricevimenti.map((r) => r.id),
    emails: [cliente.email, ...(cliente.emailSecondarie || [])],
  }).catch(() => []);

  return (
    <ClienteDettaglioClient
      cliente={cliente}
      ricevimenti={ricevimenti}
      esperienze={esperienze}
      timeline={timeline}
      metrics={metrics}
      initialEmailRecords={initialEmailRecords}
      today={today}
    />
  );
}
