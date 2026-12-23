import { getStore } from "@/lib/localDb";
import { getQuotesFast, getClientsFast, invalidateDataCache } from "@/lib/dataHelper";
import { getOpenDayAdminData } from "@/lib/openDayCloudSync";
import { hydrateStoreFromCloud } from "@/lib/cloudStoreSync";
import { getGCalClientsMap } from "@/lib/gcalProjection";
import {
  collectPaymentsForEvent,
  DEFAULT_UNKNOWN_CLIENT_NAME,
  formatClientCode,
  formatEventCode,
  isQuestionMarkUnpaidEvent,
  mergePaymentsDeduplicated,
} from "@/lib/gcalSmartParser";
import { fetchAllPaymentsFromSupabase } from "@/lib/supabaseDb";
import { computeEventLedger } from "@/lib/eventLedger";
import { deriveEventStage } from "@/lib/eventStage";
import {
  classifyClientOptionQuote,
  isConfirmedRealEvent,
  isOptionDeadlineRecord,
} from "@/lib/clientJourneyHelper";
import { matchesContractRecordForQuote } from "@/lib/demoRolePlay";
import { classifyClientLifecycle, normalizeClientLifecycleTags } from "@/lib/crmLifecycle";
import ClientiClient, { type ClienteRow, type ClienteEventoRow } from "./ClientiClient";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

/** Estrae la parte data 'YYYY-MM-DD' da un valore ISO/italiano. */
function onlyDate(value: unknown): string {
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(String(value ?? ""));
  return match ? match[1] : "";
}

/** Etichetta leggibile della formula di concessione. */
function formulaLabel(quote: any): string {
  const raw = String(quote?.formula_opzione || quote?.tipo_esclusiva || "").toLowerCase();
  if (raw.includes("tufo")) return "Sala Tufo";
  if (raw.includes("esclusiva") && !raw.includes("semi")) return "Esclusiva";
  if (raw) return "Sala Bianca";
  return "—";
}

/**
 * Deriva un titolo leggibile per l'evento partendo dal tipo e dalle descrizioni.
 * Il wedding è esplicito; per gli altri tipi analizziamo note/items/testo libero.
 */
function deriveEventTitle(quote: any): string {
  if (quote?.sotto_tipo_evento && String(quote.sotto_tipo_evento).trim()) {
    return String(quote.sotto_tipo_evento).trim();
  }
  if (quote?.tipo_evento === "wedding") return "Matrimonio";

  const itemsText = Array.isArray(quote?.items)
    ? quote.items
        .map((it: any) =>
          typeof it === "string" ? it : `${it?.nome || ""} ${it?.titolo || ""} ${it?.descrizione || ""}`
        )
        .join(" ")
    : quote?.items
      ? JSON.stringify(quote.items)
      : "";

  const haystack = [
    quote?.note,
    quote?.notes,
    quote?.descrizione,
    quote?.titolo,
    quote?.tipo_evento,
    itemsText,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  if (haystack.includes("battesimo")) return "Battesimo";
  if (haystack.includes("comunione")) return "Comunione";
  if (haystack.includes("compleanno") || haystack.includes("18")) return "Compleanno";
  if (haystack.includes("promessa")) return "Promessa";
  if (haystack.includes("laurea")) return "Laurea";
  if (haystack.includes("meeting") || haystack.includes("aziendal")) return "Aziendale";
  if (haystack.includes("anniversario")) return "Anniversario";
  return "Evento Privato";
}

/** Stage che implicano un contratto già firmato dal cliente. */
const SIGNED_CONTRACT_STAGES = new Set(["confermato", "in_regia", "svolto"]);

/** Un contratto è "firmato" se la quote lo dichiara o esiste un record firmato. */
function matchesSignedContract(record: any, quote: any): boolean {
  return matchesContractRecordForQuote(record, quote);
}

export default async function ClientiPage() {
  await hydrateStoreFromCloud();
  await hydrateStoreFromCloud({ force: true, scopes: ["r2"] }).catch(() => undefined);
  invalidateDataCache("quotes");
  invalidateDataCache("clients");
  const [store, quotes, openDayData, supabaseClients, gcalClientsData, sbPayments] = await Promise.all([
    Promise.resolve(getStore()),
    getQuotesFast(),
    getOpenDayAdminData().catch(() => ({ openDayClients: [] })),
    getClientsFast().catch(() => []),
    getGCalClientsMap().catch(() => ({ clients: [], eventsByClient: new Map() })),
    fetchAllPaymentsFromSupabase().catch(() => null),
  ]);
  const today = new Date().toISOString().slice(0, 10);

  /* Pagamenti deduplicati (Supabase + locale) per lookup multi-chiave. */
  const mergedPayments = mergePaymentsDeduplicated(store.payments, sbPayments);

  const changesByQuote = new Map<string, any[]>();
  for (const c of store.quote_changes || []) {
    const key = String(c?.quote_id || c?.quoteId || "").toLowerCase();
    if (!key) continue;
    const list = changesByQuote.get(key);
    if (list) list.push(c);
    else changesByQuote.set(key, [c]);
  }

  /* Unione clienti: Supabase (Source of Truth primaria) + anagrafica locale + GCal + snapshot quote + Open Day. */
  const clientMap = new Map<string, any>();
  for (const sc of supabaseClients || []) {
    if (sc && sc.id) clientMap.set(String(sc.id), sc);
  }
  for (const c of [...(store.clients || []), ...(gcalClientsData?.clients || [])]) {
    if (!c || !c.id) continue;
    const cid = String(c.id);
    const existing = clientMap.get(cid);
    if (!existing) {
      clientMap.set(cid, c);
    } else {
      // Supabase prevale sempre sull'anagrafica; unisce solo eventuali tag o campi mancanti
      const mergedTags = Array.from(
        new Set([
          ...(Array.isArray(existing.tags) ? existing.tags : []),
          ...(Array.isArray(c.tags) ? c.tags : []),
        ])
      );
      const mergedSecPhones = Array.from(
        new Set([
          ...(Array.isArray(existing.telefoni_secondari) ? existing.telefoni_secondari : []),
          ...(Array.isArray(c.telefoni_secondari) ? c.telefoni_secondari : []),
        ].filter(Boolean))
      );
      const mergedSecEmails = Array.from(
        new Set([
          ...(Array.isArray(existing.email_secondarie) ? existing.email_secondarie : []),
          ...(Array.isArray(c.email_secondarie) ? c.email_secondarie : []),
        ].filter(Boolean))
      );
      clientMap.set(cid, {
        ...c,
        ...existing,
        telefono: existing.telefono || c.telefono || "",
        email: existing.email || c.email || "",
        telefoni_secondari: mergedSecPhones,
        email_secondarie: mergedSecEmails,
        tags: mergedTags,
      });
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
        cognome: od.cognome || '',
        email: od.email,
        telefono: od.telefono,
        provenienza: od.provenienza || 'QR Code Open Day',
        created_at: od.created_at,
        tipo_cliente: 'wedding',
        tags: od.tags || ['Open Day'],
      });
    }
  }

  /* Raggruppa le quote per client_id. */
  const quotesByClient = new Map<string, any[]>();
  for (const q of quotes) {
    const cid = String(q?.client_id || q?.clients?.id || "").trim();
    if (!cid) continue;
    const list = quotesByClient.get(cid);
    if (list) list.push(q);
    else quotesByClient.set(cid, [q]);
  }

  /* Indicizza gli eventi Google Calendar già associati a un cliente del CRM. */
  const gcalEventsByClient = new Map<string, any[]>();
  const seenGcalKeys = new Set<string>();
  for (const [cid, list] of gcalClientsData.eventsByClient.entries()) {
    for (const g of list) {
      const dedupKey = `${cid}:${String(g?.gcal_id || g?.id || "")}`;
      if (seenGcalKeys.has(dedupKey)) continue;
      seenGcalKeys.add(dedupKey);
      const bucket = gcalEventsByClient.get(cid);
      if (bucket) bucket.push(g);
      else gcalEventsByClient.set(cid, [g]);
    }
  }
  for (const g of store.google_calendar_events || []) {
    const cid = String(g?.client_id || "").trim();
    if (!cid) continue;
    const dedupKey = `${cid}:${String(g?.gcal_id || g?.id || "")}`;
    if (seenGcalKeys.has(dedupKey)) continue;
    seenGcalKeys.add(dedupKey);
    const list = gcalEventsByClient.get(cid);
    if (list) list.push(g);
    else gcalEventsByClient.set(cid, [g]);
  }

  /* Indicizza eventuali appuntamenti locali (`store.appointments`) per cliente. */
  const localApptsByClient = new Map<string, any[]>();
  for (const appt of ((store as any).appointments || [])) {
    const cid = String(appt?.client_id || "").trim();
    if (!cid) continue;
    const list = localApptsByClient.get(cid);
    if (list) list.push(appt);
    else localApptsByClient.set(cid, [appt]);
  }

  const signedContracts = (store.signed_contracts || []).filter(Boolean);
  const sixtyDaysMs = 60 * 24 * 60 * 60 * 1000;
  const nowMs = new Date().getTime();

  const openDayIds = new Set(
    (openDayData?.openDayClients || []).map((od: any) => String(od.id).toLowerCase())
  );
  const openDayPhones = new Set(
    (openDayData?.openDayClients || [])
      .map((od: any) => String(od.telefono || "").replace(/[^0-9]/g, ""))
      .filter(Boolean)
  );

  const isSecurityTestPayload = (str: string) => {
    const s = str.toLowerCase();
    return s.includes("<script") || s.includes("drop table") || s.includes("alert(") || s.includes("--");
  };

  const rows: ClienteRow[] = [];
  for (const [cid, client] of clientMap) {
    const rawCheck = `${client?.nome || ""} ${client?.cognome || ""} ${client?.email || ""} ${client?.telefono || ""}`;
    if (isSecurityTestPayload(rawCheck)) continue;
    const cQuotes = quotesByClient.get(cid) || [];
    const nome = String(client?.nome || "").trim() || DEFAULT_UNKNOWN_CLIENT_NAME;
    const cognome = String(client?.cognome || "").trim();
    const partner = String(
      client?.sposera_nome ||
      client?.partnerNome ||
      client?.partner ||
      client?.nome_partner ||
      ""
    ).trim();
    const email = String(client?.email || "").trim();
    const telefono = String(client?.telefono || "").trim();

    let ltvCents = 0;
    let hasPast = false;
    let hasWedding = false;
    let hasPrivato = false;
    const eventi: ClienteEventoRow[] = [];

    // Indice veloce degli eventi GCal del cliente per arricchire i record Supabase senza mai duplicarli
    const gcalByQuoteId = new Map<string, any>();
    for (const g of gcalEventsByClient.get(cid) || []) {
      if (!g || g.event_kind === "interno" || g.event_kind === "appuntamento") continue;
      const gKey = `gcal-ev-${g?.gcal_id || g?.id}`.toLowerCase();
      gcalByQuoteId.set(gKey, g);
      if (g?.tda_entity_id) gcalByQuoteId.set(String(g.tda_entity_id).toLowerCase(), g);
    }
    const seenEventIds = new Set<string>();
    const cQuoteSignedFlags = cQuotes.map((q) =>
      Boolean(
        q.status === "firmato" ||
          q.data_firma ||
          q.signed_at ||
          isQuestionMarkUnpaidEvent(q) ||
          signedContracts.some((record: any) => matchesSignedContract(record, q))
      )
    );
    const confirmedQuotesForClient = cQuotes.filter((q, idx) =>
      isConfirmedRealEvent(q, cQuoteSignedFlags[idx])
    );

    for (let qi = 0; qi < cQuotes.length; qi++) {
      const q = cQuotes[qi];
      const qid = String(q.id || "").toLowerCase();
      seenEventIds.add(qid);
      if (q.gcal_id) seenEventIds.add(`gcal-ev-${String(q.gcal_id).toLowerCase()}`);

      const matchedGcal = gcalByQuoteId.get(qid);
      const enrichedQ = matchedGcal
        ? {
            ...q,
            sotto_tipo_evento: q.sotto_tipo_evento || matchedGcal.sotto_tipo_evento,
            contract_code: q.contract_code || matchedGcal.contract_code,
          }
        : q;

      const payments = collectPaymentsForEvent(mergedPayments, [
        enrichedQ.id,
        enrichedQ.gcal_id,
        enrichedQ.gcal_id ? `gcal-ev-${enrichedQ.gcal_id}` : null,
        enrichedQ.tda_entity_id,
      ]);
      const changes = changesByQuote.get(qid) || [];
      const confirmed = changes.filter((c) => c?.status === "confermato");
      const pending = changes.filter((c) => c?.status === "pending");

      const isSigned = cQuoteSignedFlags[qi];
      if (isOptionDeadlineRecord(enrichedQ) || (!isSigned && (String(enrichedQ.status || "").toLowerCase() === "opzione" || Boolean(enrichedQ.is_verbal_confirmation)))) {
        const optCls = classifyClientOptionQuote(enrichedQ, confirmedQuotesForClient, today);
        if (optCls.role === "timeline_only") {
          continue;
        }
      }

      const ledger = computeEventLedger(enrichedQ, payments, confirmed, pending, today);
      ltvCents += ledger.concordato_cents;

      const data = onlyDate(enrichedQ.data_evento);
      if (data && data < today) hasPast = true;
      if (enrichedQ.tipo_evento === "wedding") hasWedding = true;
      else hasPrivato = true;

      const stage = deriveEventStage(enrichedQ, { today, isSigned });
      const hasValidQPayment = payments.some(
        (p: any) => p && p.stato !== "annullato" && Number(p.importo_cents) > 0
      );
      const qAwaitingDepositLabel =
        isQuestionMarkUnpaidEvent(enrichedQ) && !hasValidQPayment ? " (? Senza acconto)" : "";
      eventi.push({
        id: String(enrichedQ.id || ""),
        codice: formatEventCode(String(enrichedQ.id || ""), enrichedQ.contract_code),
        titolo: deriveEventTitle(enrichedQ),
        data: data || null,
        formula: formulaLabel(enrichedQ),
        stage: stage.stage,
        stageLabel: `${stage.label}${qAwaitingDepositLabel}`,
        badgeColor: stage.badgeColor,
      });
    }

    /* Eventi importati da Google Calendar: completano lo storico del cliente
       (soprattutto gli appuntamenti/visite) evitando ogni duplicazione con `public.quotes` Supabase. */
    for (const g of gcalEventsByClient.get(cid) || []) {
      if (!g || g.event_kind === "interno") continue;
      if (isOptionDeadlineRecord(g)) continue;
      const data = onlyDate(g?.start);
      if (!data) continue;
      const isAppointment = g?.event_kind === "appuntamento";
      const eventId = isAppointment
        ? `gcal-appt-${g?.gcal_id || g?.id}`
        : `gcal-ev-${g?.gcal_id || g?.id}`;
      const eventIdLower = eventId.toLowerCase();
      if (!isAppointment) {
        if (seenEventIds.has(eventIdLower)) continue;
        if (g?.tda_entity_id && seenEventIds.has(String(g.tda_entity_id).toLowerCase())) continue;
      }
      seenEventIds.add(eventIdLower);
      if (data < today) hasPast = true;

      const summaryText = `${g?.summary || ""} ${g?.description || ""}`.toLowerCase();
      const isWedding = g?.tipo_evento === "wedding" || /\b(matrimonio|sposi|nozze|wedding)\b/.test(summaryText);
      const isUnpaidQ = !isAppointment && isQuestionMarkUnpaidEvent(g);
      const isTrueOption = !isAppointment && !isUnpaidQ && g?.event_kind === "opzione";
      if (!isAppointment && isTrueOption) {
        const gOptCls = classifyClientOptionQuote(
          { ...g, data_evento: data },
          confirmedQuotesForClient,
          today
        );
        if (gOptCls.role === "timeline_only") continue;
      }
      if (isWedding) hasWedding = true;
      else if (!isAppointment) hasPrivato = true;
      const gPayments = collectPaymentsForEvent(mergedPayments, [
        eventId,
        g?.gcal_id,
        g?.id,
        (g as any)?.tda_entity_id,
      ]);
      const hasValidPayment = gPayments.some(
        (p: any) => p && p.stato !== "annullato" && Number(p.importo_cents) > 0
      );
      const pseudoQuote = {
        id: eventId,
        status: isAppointment ? "bozza" : isTrueOption ? "opzione" : "firmato",
        data_evento: data,
        tipo_evento: isWedding ? "wedding" : "eventi",
        sotto_tipo_evento: g?.sotto_tipo_evento,
        titolo: g?.summary,
        note: g?.description,
      };
      const stage = deriveEventStage(pseudoQuote, { today, isSigned: !isTrueOption && !isAppointment });
      const location = String(g?.location || "");
      const formula =
        location === "sala_tufo"
          ? "Sala Tufo"
          : location === "sala_bianca"
            ? "Sala Bianca"
            : location === "villa_pagodina"
              ? "Villa Pagodina"
              : location === "giardino"
                ? "Evento in Giardino"
                : "Intera Location";

      const cleanSub = String(g?.sotto_tipo_evento || "").trim();
      const titolo = isAppointment
        ? cleanSub && cleanSub !== "Visita / Appuntamento"
          ? `Appuntamento (${cleanSub})`
          : "Visita / Appuntamento"
        : deriveEventTitle(pseudoQuote);

      const awaitingDepositLabel = isUnpaidQ && !hasValidPayment ? " (? Senza acconto)" : "";
      eventi.push({
        id: eventId,
        codice: formatEventCode(eventId, g?.contract_code),
        isAppointment,
        titolo,
        data,
        formula,
        stage: isAppointment ? (data < today ? "svolto" : "visita") : stage.stage,
        stageLabel: isAppointment
          ? data < today
            ? "Visita effettuata"
            : "Appuntamento"
          : `${stage.label}${awaitingDepositLabel}`,
        badgeColor: isAppointment ? "#2563eb" : stage.badgeColor,
      });
    }

    const localAppts = localApptsByClient.get(cid) || [];
    for (const appt of localAppts) {
      const data = onlyDate(appt?.data_appuntamento || appt?.data || appt?.start);
      if (!data) continue;
      const alreadySameDate = eventi.some((e) => e.isAppointment && e.data === data);
      if (alreadySameDate) continue;
      eventi.push({
        id: String(appt?.id || `appt-${cid}-${data}`),
        isAppointment: true,
        titolo: String(appt?.tipo || appt?.titolo || "Visita / Appuntamento"),
        data,
        formula: "Appuntamento",
        stage: data < today ? "svolto" : "visita",
        stageLabel: data < today ? "Visita effettuata" : "Appuntamento",
        badgeColor: "#2563eb",
      });
    }

    eventi.sort((a, b) => String(b.data || "").localeCompare(String(a.data || "")));

    const hasSignedContract =
      cQuotes.some((q) => String(q?.status || "").toLowerCase() === "firmato") ||
      eventi.some((e) => SIGNED_CONTRACT_STAGES.has(e.stage));

    const eventiCount = eventi.length;
    let isClub = hasPast || eventiCount > 1;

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

      const createdMs = Date.parse(String(client?.created_at || ""));
      if (Number.isFinite(createdMs) && nowMs - createdMs < sixtyDaysMs) tags.push("Nuovo");
    }

    const cleanPhone = telefono.replace(/[^0-9]/g, "");
    const isOpenDay =
      openDayIds.has(String(cid).toLowerCase()) ||
      (cleanPhone !== "" && openDayPhones.has(cleanPhone)) ||
      String(client?.provenienza || "").toLowerCase().includes("open") ||
      tags.some((t) => t.toLowerCase().includes("open"));

    if (isOpenDay && !tags.some((t) => t.toLowerCase().includes("open"))) {
      tags.push("Open Day");
    }

    const isDemo =
      Boolean(client?.is_demo) ||
      String(cid).toLowerCase().startsWith("client-demo-") ||
      String(cid).toLowerCase().startsWith("demo-") ||
      tags.some((t) => t.toUpperCase() === "DEMO");

    const lifecycle = classifyClientLifecycle({
      today,
      createdAt: client?.created_at,
      updatedAt: client?.updated_at,
      tags,
      hasSignedContract,
      eventi,
      quotes: cQuotes,
      appointmentsCount: localAppts.length,
    });
    tags = normalizeClientLifecycleTags(tags, lifecycle);

    const provenienza =
      String(client?.provenienza || "").trim() ||
      (isOpenDay
        ? "Open Day"
        : cQuotes.some((q) => q?.source === "preventivatore_2026")
          ? "Preventivatore 2026"
          : cQuotes.some((q) => q?.source === "tablet_segreteria")
            ? "Tablet Segreteria"
            : (gcalEventsByClient.get(cid) || []).length > 0
              ? "Google Calendar"
              : "");

    const telefoniSecondari = Array.isArray(client?.telefoni_secondari)
      ? client.telefoni_secondari.map(String).filter((p: string) => p && p !== telefono)
      : [];
    const emailSecondarie = Array.isArray(client?.email_secondarie)
      ? client.email_secondarie.map(String).filter((e: string) => e && e !== email)
      : [];
    const tipoCliente: "azienda" | "privato" =
      client?.tipo_cliente === "azienda" ? "azienda" : "privato";

    rows.push({
      id: cid,
      codiceCliente: formatClientCode(cid),
      nome,
      cognome,
      partner: partner || undefined,
      email,
      telefono,
      telefoniSecondari,
      emailSecondarie,
      tipoCliente,
      tags,
      provenienza: provenienza || undefined,
      isClub,
      isOpenDay,
      isDemo,
      eventiCount,
      ltvCents,
      eventi,
      hasSignedContract,
      primaryPhase: lifecycle.primaryPhase,
      phaseLabel: lifecycle.phaseLabel,
      phaseBg: lifecycle.phaseBg,
      phaseColor: lifecycle.phaseColor,
      phaseBorder: lifecycle.phaseBorder,
      hasContract: lifecycle.hasContract,
      hasEventoAttivo: lifecycle.hasEventoAttivo,
      hasOpzione: lifecycle.hasOpzione,
      isSoloPreventivo: lifecycle.isSoloPreventivo,
      isSoloAppuntamento: lifecycle.isSoloAppuntamento,
      isStaleCleanupCandidate: lifecycle.isStaleCleanupCandidate,
      daysInactive: lifecycle.daysInactive,
    });
  }

  rows.sort((a, b) => {
    if (b.eventiCount !== a.eventiCount) return b.eventiCount - a.eventiCount;
    if (b.ltvCents !== a.ltvCents) return b.ltvCents - a.ltvCents;
    return `${a.nome} ${a.cognome}`.localeCompare(`${b.nome} ${b.cognome}`);
  });

  return <ClientiClient clienti={rows} />;
}
