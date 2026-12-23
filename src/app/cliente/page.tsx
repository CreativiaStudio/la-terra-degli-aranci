import React from "react";
import { getQuotesFast } from "@/lib/dataHelper";
import { getQuoteLocal, getStore, getWeddingDiaryLocal, getServiceTicketsForQuoteLocal } from "@/lib/localDb";
import { hydrateStoreFromCloud } from "@/lib/cloudStoreSync";
import { findProjectedGCalQuoteById, getMergedRealQuotes } from "@/lib/gcalProjection";
import {
  collectPaymentsForEvent,
  mergePaymentsDeduplicated,
} from "@/lib/gcalSmartParser";
import {
  fetchPaymentsForQuoteIdsFromSupabase,
  getQuoteByIdFromSupabase,
  isSupabasePrimaryEnabled,
  readMetaPayloadFromSupabase,
} from "@/lib/supabaseDb";
import type { SeatingPlanState } from "@/lib/seatingPlan";
import { listPdfsInR2 } from "@/lib/r2";
import { generateSignature } from "@/lib/crypto";
import { getQuoteChangesHistory } from "@/app/preventivi/modifica/actions";
import { getServerSession } from "@/lib/auth";
import { getClientSessionFromCookie } from "@/lib/magicLinkAuth";
import {
  getSafeQuoteUrlRef,
  isClientPortalAuthorized,
  isDemoEntity,
  resolveDeterministicDemoPortalQuote,
} from "@/lib/demoRolePlay";
import ClientPortalWrapper from "./ClientPortalWrapper";

export const revalidate = 0;

interface PageProps {
  searchParams: Promise<{ id?: string; lang?: string; mode?: string; phase?: string }>;
}

export default async function ClientPortalPage({ searchParams }: PageProps) {
  await hydrateStoreFromCloud({ force: true, scopes: ["r2", "tickets"] });
  const params = await searchParams;
  const session = await getServerSession();
  const clientSession = await getClientSessionFromCookie();

  // Mappatura parametri e determinazione Modalità Dinamica (Wedding, Privato, Storico)
  let searchId = params.id;
  if (!searchId && clientSession?.clientId) {
    searchId = clientSession.clientId;
  }
  if (searchId === "demo1" || searchId === "demo-pre-firma") searchId = "client-demo-pre-firma";
  if (searchId === "demo-firmato" || searchId === "demo-signed") searchId = "client-demo-firmato";
  if (searchId === "demo-ai" || searchId === "demo1b") searchId = "client-demo-ai";
  if (searchId === "demo2") searchId = "client-demo-privato";
  if (searchId === "demo3") searchId = "client-demo3";
  if (searchId === "demo4") searchId = "client-demo4";

  const isDemoRouteId = Boolean(searchId && isDemoEntity({ id: searchId }));
  let directTargetedQuote: any = null;
  if (searchId) {
    if (isDemoRouteId) {
      const storeSnap = getStore();
      const sLower = searchId.toLowerCase();
      const requestedPhaseNum = params.phase ? Number(params.phase) : NaN;
      const hasRequestedPhase =
        Number.isFinite(requestedPhaseNum) && requestedPhaseNum >= 1 && requestedPhaseNum <= 5;
      const isLiveScenarioId =
        sLower.includes("-rp-live-w") || sLower.includes("-rp-live-e");

      const matchedQuote =
        getQuoteLocal(searchId) ||
        (storeSnap.quotes || []).find(
          (q: any) =>
            q &&
            (String(q.id || "").toLowerCase() === sLower ||
              String(q.client_id || "").toLowerCase() === sLower)
        ) ||
        null;

      if (
        isLiveScenarioId &&
        hasRequestedPhase &&
        (!matchedQuote || Number(matchedQuote.demo_phase) !== Math.round(requestedPhaseNum))
      ) {
        directTargetedQuote = resolveDeterministicDemoPortalQuote(
          searchId,
          Math.round(requestedPhaseNum)
        );
      } else if (matchedQuote) {
        const clientRec =
          matchedQuote.clients ||
          (storeSnap.clients || []).find((c: any) => c?.id === matchedQuote.client_id) ||
          null;
        directTargetedQuote = { ...matchedQuote, clients: clientRec };
      } else {
        const altClientId = sLower.startsWith("quote-")
          ? sLower.replace(/^quote-/, "client-")
          : sLower;
        const matchedClient = (storeSnap.clients || []).find(
          (c: any) =>
            c &&
            (String(c.id || "").toLowerCase() === sLower ||
              String(c.id || "").toLowerCase() === altClientId)
        );
        if (matchedClient) {
          const matchedAppt = (storeSnap.appointments || []).find(
            (a: any) => a && String(a.client_id || "").toLowerCase() === String(matchedClient.id || "").toLowerCase()
          );
          directTargetedQuote = {
            id: matchedClient.id,
            client_id: matchedClient.id,
            tipo_evento: matchedClient.demo_track === "eventi" ? "eventi" : "wedding",
            sotto_tipo_evento:
              matchedClient.demo_track === "eventi"
                ? "Battesimo / Evento Privato (Demo)"
                : "Matrimonio (Demo)",
            data_evento: matchedAppt?.dataEventoPresunta || "",
            status: "lead_visita",
            is_demo: true,
            demo_track: matchedClient.demo_track,
            demo_phase: matchedClient.demo_phase,
            items: [],
            totale_calcolato: 0,
            clients: matchedClient,
          };
        } else {
          directTargetedQuote = resolveDeterministicDemoPortalQuote(
            searchId,
            hasRequestedPhase ? Math.round(requestedPhaseNum) : null
          );
        }
      }
    } else {
      directTargetedQuote =
        (isSupabasePrimaryEnabled()
          ? await getQuoteByIdFromSupabase(searchId).catch(() => null)
          : null) ||
        (await findProjectedGCalQuoteById(searchId).catch(() => null)) ||
        null;
    }
  }

  const [quotesBase, signedPdfs] = await Promise.all([
    directTargetedQuote ? Promise.resolve([directTargetedQuote]) : getQuotesFast(),
    Promise.all([
      listPdfsInR2("contratti/wedding/"),
      listPdfsInR2("contratti/eventi/"),
    ])
      .then(([w, e]) => [...(w || []), ...(e || [])])
      .catch(() => []),
  ]);
  const quotes = directTargetedQuote ? quotesBase : await getMergedRealQuotes(quotesBase);

  // Modalità operativa: query param 'mode', oppure ruolo di sessione, oppure id
  let mode: "wedding" | "privato" | "storico" = "wedding";
  if (
    params.mode === "storico" ||
    session?.clientMode === "storico" ||
    session?.role === "storico" ||
    searchId === "client-demo4"
  ) {
    mode = "storico";
  } else if (
    params.mode === "privato" ||
    session?.clientMode === "privato" ||
    session?.role === "privato" ||
    searchId === "client-demo-privato"
  ) {
    mode = "privato";
  }

  // Trova il preventivo selezionato o configura i mock dedicati per le modalità
  const clientQuotesRaw = searchId
    ? quotes.filter((q) => q.id === searchId || q.client_id === searchId)
    : clientSession?.email
    ? quotes.filter((q) => q.clients?.email?.toLowerCase() === clientSession.email.toLowerCase())
    : quotes;
  let selectedQuote = clientQuotesRaw[0];

  if (searchId === "client-demo-firmato") {
    // Sposi che hanno GIÀ firmato il contratto: Area Riservata completamente sbloccata
    selectedQuote = {
      id: "quote-demo-firmato",
      client_id: "client-demo-firmato",
      tipo_evento: "wedding",
      data_evento: "2027-06-18",
      totale_calcolato: 18200,
      status: "firmato",
      clients: {
        id: "client-demo-firmato",
        nome: "Marco & Sofia",
        cognome: "(Contratto Firmato)",
        email: "sposi@laterradegliaranci.it",
        telefono: "+39 347 1234567",
      },
      items: [
        { descrizione: "Ricevimento Nuziale in Agrumeto & Villa", prezzo_unitario: 14000, quantita: 1 },
        { descrizione: "Rito Simbolico nel Giardino delle Promesse", prezzo_unitario: 1200, quantita: 1 },
        { descrizione: "Open Bar & Angolo Graffette Calde", prezzo_unitario: 1800, quantita: 1 },
        { descrizione: "Illuminazione Architetturale Catene Vintage", prezzo_unitario: 1200, quantita: 1 },
      ],
    };
  } else if (searchId === "client-demo-pre-firma") {
    // Sposi in Opzione: contratto emesso ma NON ancora firmato (Area bloccata in attesa di firma)
    selectedQuote = {
      id: "quote-demo-pre-firma",
      client_id: "client-demo-pre-firma",
      tipo_evento: "wedding",
      data_evento: "2027-09-15",
      totale_calcolato: 16500,
      status: "convertito", // Non firmato! Attiva il banner di blocco
      clients: {
        id: "client-demo-pre-firma",
        nome: "Luca & Valentina",
        cognome: "(Opzione in Attesa di Firma)",
        email: "opzione.sposi@laterradegliaranci.it",
        telefono: "+39 338 9876543",
      },
      items: [
        { descrizione: "Ricevimento Nuziale Base in Esclusiva", prezzo_unitario: 14000, quantita: 1 },
        { descrizione: "Confettata Pregiata Mandorla d'Avola", prezzo_unitario: 450, quantita: 1 },
        { descrizione: "Brace Gourmet in Giardino", prezzo_unitario: 1000, quantita: 1 },
        { descrizione: "Show Cooking Pizza Espressa", prezzo_unitario: 1050, quantita: 1 },
      ],
    };
  } else if (searchId === "client-demo4" || (!selectedQuote && mode === "storico")) {
    selectedQuote = {
      id: "quote-demo-storico",
      client_id: "client-demo4",
      tipo_evento: "wedding",
      data_evento: "2024-06-15", // Evento passato!
      totale_calcolato: 17500,
      status: "firmato",
      clients: {
        id: "client-demo4",
        nome: "Elena & Ferdinando",
        cognome: "(Ospiti Storici Club TDA)",
        email: "storico.demo@laterradegliaranci.it",
      },
      items: [
        { descrizione: "Ricevimento Nuziale in Agrumeto & Villa", prezzo_unitario: 14000, quantita: 1 },
        { descrizione: "Rito Simbolico nel Giardino delle Promesse", prezzo_unitario: 1200, quantita: 1 },
        { descrizione: "Show Cooking Graffette & Open Bar in Sala Tufo", prezzo_unitario: 2300, quantita: 1 },
      ],
    };
  } else if (searchId === "client-demo-privato" || (!selectedQuote && mode === "privato")) {
    selectedQuote = {
      id: "quote-demo-privato",
      client_id: "client-demo-privato",
      tipo_evento: "eventi",
      data_evento: "2026-11-20",
      totale_calcolato: 5800,
      status: "firmato",
      clients: {
        id: "client-demo-privato",
        nome: "Famiglia Sola",
        cognome: "(Festa Privata / Laurea)",
        email: "festa@laterradegliaranci.it",
        telefono: "+39 335 1234567",
      },
      items: [
        { descrizione: "Esclusiva Sala Tufo & Giardino d'Inverno", prezzo_unitario: 2500, quantita: 1 },
        { descrizione: "Gran Buffet Gourmet Party & Finger Food (50 ospiti)", prezzo_unitario: 2500, quantita: 1 },
        { descrizione: "DJ Set & Cocktail Bar Dopocena", prezzo_unitario: 800, quantita: 1 },
      ],
    };
  } else if (searchId === "client-demo-ai" || (!selectedQuote && searchId === "demo-ai")) {
    selectedQuote = {
      id: "quote-demo-ai",
      client_id: "client-demo-ai",
      tipo_evento: "wedding",
      data_evento: "2027-09-15", // >180 giorni (Fase 1 AI Concierge)
      totale_calcolato: 16500,
      status: "firmato",
      clients: {
        id: "client-demo-ai",
        nome: "Marco & Sofia",
        cognome: "(Fase AI >6 Mesi)",
        email: "sposi.ai@laterradegliaranci.it",
      },
    };
  } else if (!selectedQuote) {
    if (searchId && isDemoRouteId) {
      return (
        <div style={{ maxWidth: "620px", margin: "5rem auto", textAlign: "center", fontFamily: "'Outfit', sans-serif", padding: "2rem" }}>
          <div style={{ fontSize: "2.4rem", marginBottom: "0.75rem" }}>🎭</div>
          <h1 style={{ fontFamily: "Georgia, serif", color: "#1e1b18", marginBottom: "0.5rem" }}>
            Scenario demo non trovato
          </h1>
          <p style={{ color: "#57534e", lineHeight: 1.6, marginBottom: "1.4rem" }}>
            Lo scenario richiesto (<code>{searchId}</code>) non è ancora stato inizializzato in questo ambiente.
            Apri la console Percorsi Demo e premi <strong>Inizializza / Ripristina Tutti gli Scenari</strong>.
          </p>
          <a
            href="/admin/demo-percorso"
            style={{
              display: "inline-block",
              padding: "0.75rem 1.4rem",
              borderRadius: "10px",
              background: "#1e1b18",
              color: "#ffffff",
              fontWeight: 700,
              textDecoration: "none",
            }}
          >
            ← Torna a Demo Percorsi A · B · C
          </a>
        </div>
      );
    }
    selectedQuote = {
      id: searchId || "roberto-sola-preview",
      client_id: searchId || "client-roberto-sola",
      tipo_evento: "wedding",
      data_evento: "2027-09-25",
      totale_calcolato: 18500,
      status: "firmato",
      clients: {
        id: searchId || "client-roberto-sola",
        nome: "Roberto Sola",
        cognome: "e Rosaria",
        email: "ing.roberto.sola@gmail.com",
        telefono: "+39 333 460 4065",
      },
    };
  }

  // Verifica autorizzazione rigorosa Anti-IDOR su sessione Magic Link o ruolo demo
  const authorized = isClientPortalAuthorized({
    session,
    clientSession,
    quoteOrClient: selectedQuote,
  });
  if (!authorized) {
    return (
      <div style={{ maxWidth: "600px", margin: "5rem auto", textAlign: "center", fontFamily: "sans-serif", padding: "2rem" }}>
        <h1 style={{ fontFamily: "serif", color: "#1e1b18" }}>Accesso Non Autorizzato</h1>
        <p style={{ color: "#57534e" }}>
          Non hai i permessi per consultare la scheda di questo evento o di questa pista.
        </p>
      </div>
    );
  }

  // Se la data dell'evento è già trascorsa nel passato, passa automaticamente a modalità "storico" (blocco prezzi)
  if (selectedQuote?.data_evento) {
    const eventTime = new Date(selectedQuote.data_evento).getTime();
    if (!isNaN(eventTime) && eventTime < new Date().setHours(0, 0, 0, 0)) {
      mode = "storico";
    }
  }

  const clientId = selectedQuote.client_id || selectedQuote.clients?.id || "demo-client";
  const clientEmail = selectedQuote.clients?.email || "";

  // Recupera tutti i preventivi/contratti di questo cliente
  const clientQuotes = quotes.filter(
    (q) =>
      q.client_id === clientId ||
      (clientEmail && q.clients?.email === clientEmail) ||
      q.id === selectedQuote.id
  );

  const initialDiary = getWeddingDiaryLocal(clientId);
  const initialTickets = selectedQuote?.id ? getServiceTicketsForQuoteLocal(selectedQuote.id) : [];
  const metaSeatingPlan =
    !initialDiary?.answers?.seating_plan &&
    selectedQuote?.id &&
    isSupabasePrimaryEnabled() &&
    !isDemoEntity(selectedQuote)
      ? await readMetaPayloadFromSupabase<SeatingPlanState>(`seating_plan:${selectedQuote.id}`).catch(() => null)
      : null;
  const initialSeatingPlan: SeatingPlanState | null =
    initialDiary?.answers?.seating_plan || metaSeatingPlan || null;
  const serviceChangesHistory = selectedQuote.id
    ? await getQuoteChangesHistory(selectedQuote.id)
    : [];

  const nomeRaw = (selectedQuote.clients?.nome || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const cognomeRaw = (selectedQuote.clients?.cognome || "").toLowerCase().replace(/[^a-z0-9]/g, "");

  const matchedPdf = signedPdfs.find((pdf) => {
    const keyLower = pdf.key.toLowerCase().replace(/[^a-z0-9]/g, "");
    return (nomeRaw && keyLower.includes(nomeRaw)) || (cognomeRaw && keyLower.includes(cognomeRaw));
  });

  const prezzo = Number(selectedQuote.totale_calcolato || 0).toString();
  const preventivoId = selectedQuote.id ? getSafeQuoteUrlRef(selectedQuote.id) : "demo";
  const sig = generateSignature(prezzo, preventivoId);
  const tipoContratto = selectedQuote.tipo_evento === "eventi" ? "eventi" : "wedding";
  const contractUrl = `/contratti/${tipoContratto}?prezzo=${prezzo}&preventivo=${preventivoId}&sig=${sig}`;

  const hasEconomicContract =
    Number(selectedQuote?.totale_calcolato || 0) > 0 ||
    (Array.isArray(selectedQuote?.items) && selectedQuote.items.length > 0);

  const store = getStore();
  const paymentCandidateIds = [
    selectedQuote?.id,
    (selectedQuote as any)?.gcal_id,
    (selectedQuote as any)?.gcal_id ? `gcal-ev-${(selectedQuote as any).gcal_id}` : null,
    (selectedQuote as any)?.tda_entity_id,
  ];
  const sbQuotePayments =
    selectedQuote?.id && isSupabasePrimaryEnabled() && !isDemoEntity(selectedQuote)
      ? await fetchPaymentsForQuoteIdsFromSupabase(paymentCandidateIds).catch(() => null)
      : null;
  const mergedPayments = mergePaymentsDeduplicated(store.payments || [], sbQuotePayments);
  const eventPayments = collectPaymentsForEvent(mergedPayments, paymentCandidateIds);
  const recordedPayments = eventPayments
    .filter(
      (p) =>
        p &&
        p.stato !== "annullato" &&
        p.natura !== "extra" &&
        Number(p.importo_cents || 0) > 0
    )
    .map((p) => ({
      id: String(p.id),
      importo: Math.round(Number(p.importo_cents || 0)) / 100,
      data_pagamento: p.data_incasso || p.created_at,
      metodo: p.metodo,
      causale: p.riferimento || p.note,
      societa: p.incassato_da,
    }));

  // Esperienze passate (solo per storico)
  const experiences =
    mode === "storico"
      ? [
          {
            id: "exp-1",
            titolo: "Cena Romantica di San Valentino nell'Agrumeto",
            categoria: "Serata Speciale & Menu Degustazione",
            data: "14 Febbraio 2026",
            stato: "Partecipato",
            dettagli: "Menu Degustazione Gourmet a lume di candela tra gli aranci e musica dal vivo.",
          },
          {
            id: "exp-2",
            titolo: "Concerto Jazz sotto le Stelle & Aperitivo in Giardino",
            categoria: "Spettacolo & Culture Experience",
            data: "20 Luglio 2025",
            stato: "Partecipato",
            dettagli: "Serata musicale tra gli agrumi con cocktail biologici e degustazione finger food.",
          },
          {
            id: "exp-3",
            titolo: "Gran Gala di Capodanno a La Terra degli Aranci",
            categoria: "Cena di Gala & Spettacolo Pirotecnico",
            data: "31 Dicembre 2024",
            stato: "Partecipato",
            dettagli: "Cenone di Gala in Sala Bianca con vista panoramica sul Golfo di Napoli.",
          },
        ]
      : [];

  return (
    <ClientPortalWrapper
      quote={selectedQuote}
      clientQuotes={clientQuotes}
      experiences={experiences}
      initialDiary={initialDiary}
      initialSeatingPlan={initialSeatingPlan}
      initialTickets={initialTickets}
      signedPdf={{ available: Boolean(matchedPdf || selectedQuote.status === "firmato") }}
      contractUrl={contractUrl}
      hasEconomicContract={hasEconomicContract}
      recordedPayments={recordedPayments}
      serviceChangesHistory={serviceChangesHistory}
      initialLang={params.lang === "en" ? "en" : "it"}
      mode={mode}
    />
  );
}
