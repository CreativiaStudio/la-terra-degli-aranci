import test from "node:test";
import assert from "node:assert/strict";
import {
  loadModule,
  backupLocalDatabases,
  restoreLocalDatabases,
  mockR2,
  revalidatedPaths,
} from "./test-helper.mjs";

const {
  parseSmartGCalEvent,
  isQuestionMarkUnpaidEvent,
  hasRecordedPaymentForEvent,
  mergePaymentsDeduplicated,
  buildPaidQuoteIdsSet,
  collectPaymentsForEvent,
} = loadModule("src/lib/gcalSmartParser.ts");
const { projectGCalEventToQuote, getMergedRealQuotes } = loadModule("src/lib/gcalProjection.ts");
const sbDb = loadModule("src/lib/supabaseDb.ts");
const localDb = loadModule("src/lib/localDb.ts");
const { deriveEventStage } = loadModule("src/lib/eventStage.ts");
const { classifyClientOptionQuote, isConfirmedRealEvent } = loadModule("src/lib/clientJourneyHelper.ts");
const { buildOptionExpiryNotifications } = loadModule("src/lib/optionExpiryAlerts.ts");
const { computeRealStatistics } = loadModule("src/lib/statisticheEngine.ts");
const { recordPaymentAction, cancelPaymentAction } = loadModule("src/app/admin/cassa/paymentActions.ts");
const { loadCalendarioPageData } = loadModule("src/lib/calendarioLoader.ts");

function createEmptySupabaseMock() {
  const emptyList = async () => ({ data: [], error: null });
  const chain = () => {
    const obj = {
      select: () => obj,
      order: () => obj,
      range: emptyList,
      limit: emptyList,
      gte: () => obj,
      eq: () => obj,
      in: emptyList,
      maybeSingle: async () => ({ data: null, error: null }),
      upsert: emptyList,
      then: (resolve) => resolve({ data: [], error: null }),
    };
    return obj;
  };
  return { from: () => chain() };
}

test("1. parseSmartGCalEvent: '?' è evento confermato senza acconto, mai opzione", () => {
  const weddingQ = parseSmartGCalEvent({
    summary: "? Matrimonio Marco & Sara - 3331122334",
    description: "Sala Tufo",
    start: "2027-06-15T12:30:00+02:00",
    calendarId: "primary",
    gcal_id: "gcal-q-wed",
  });
  assert.equal(weddingQ.event_kind, "evento");
  assert.equal(weddingQ.is_verbal_confirmation, true);
  assert.equal(weddingQ.is_unpaid_confirmation, true);
  assert.equal(weddingQ.is_option_deadline, false);

  const baptQ = parseSmartGCalEvent({
    summary: "?Battesimo piccolo Luca",
    start: "2027-05-10T12:30:00+02:00",
    calendarId: "primary",
    gcal_id: "gcal-q-bap",
  });
  assert.equal(baptQ.event_kind, "evento");
  assert.equal(baptQ.is_verbal_confirmation, true);
  assert.equal(baptQ.is_unpaid_confirmation, true);
  assert.equal(baptQ.is_option_deadline, false);

  const realOption = parseSmartGCalEvent({
    summary: "Scadenza opzione 20.06.27 Battesimo Giulia 3398877665",
    start: "2026-12-20",
    calendarId: "primary",
    gcal_id: "gcal-opt-real",
  });
  assert.equal(realOption.event_kind, "opzione");
  assert.equal(realOption.is_option_deadline, true);
  assert.equal(realOption.is_verbal_confirmation, false);
  assert.equal(realOption.is_unpaid_confirmation, false);
});

test("2. Proiezione & normalizzazione legacy: '?' promosso a status='firmato' ed event_kind='evento'", async () => {
  const gcalEv = {
    id: "gcal-ev-q1",
    gcal_id: "q1",
    gcal_event_id: "q1",
    calendar_id: "primary",
    summary: "? Comunione Elena - 3401112233",
    start: "2027-05-23T12:30:00+02:00",
    end: "2027-05-23T19:00:00+02:00",
    start_at: "2027-05-23T12:30:00+02:00",
    event_kind: "opzione", // simulazione record storico in DB/store
    is_verbal_confirmation: true,
    is_option_deadline: false,
    tipo_evento: "privato",
    sotto_tipo_evento: "Comunione",
    location: "laterradegliaranci",
    turno: "pranzo",
    client_id: "cli-elena",
    client_nome: "Elena",
  };

  assert.equal(isQuestionMarkUnpaidEvent(gcalEv), true);

  const projected = projectGCalEventToQuote(gcalEv);
  assert.equal(projected.status, "firmato");
  assert.equal(projected.event_kind, "evento");
  assert.equal(projected.is_verbal_confirmation, true);

  const mappedRow = sbDb.mapGCalEventToQuoteRow(gcalEv, null, true);
  assert.equal(mappedRow.status, "firmato");
  assert.equal(mappedRow.event_kind, "evento");

  // getMergedRealQuotes normalizza anche una quote legacy già salvata con status='opzione'
  const merged = await getMergedRealQuotes([
    {
      id: "legacy-q-quote",
      client_id: "cli-elena",
      data_evento: "2027-05-23",
      status: "opzione",
      event_kind: "opzione",
      is_verbal_confirmation: true,
      is_option_deadline: false,
      gcal_raw_summary: "? Comunione Elena",
    },
  ]);
  const legacyNormalized = merged.find((q) => q.id === "legacy-q-quote");
  assert.ok(legacyNormalized);
  assert.equal(legacyNormalized.status, "firmato");
  assert.equal(legacyNormalized.event_kind, "evento");
});

test("3. Deduplica pagamenti per ID, alias cross-ID (UUID/gcal-ev-/gcal_id/tda_entity_id) & precedenza annullato", () => {
  // Simula cache locale stantia ('valido') mentre Supabase ha 'annullato' (e viceversa)
  const localPayments = [
    { id: "pay-1", quote_id: "gcal-ev-abc123", importo_cents: 100000, stato: "valido" },
    { id: "pay-2", quote_id: "quote-uuid-99", importo_cents: 150000, stato: "annullato" },
    { id: "pay-3", quote_id: "gcal-ev-xyz789", importo_cents: 50000, stato: "valido" },
  ];
  const supabasePayments = [
    { id: "pay-1", quote_id: "gcal-ev-abc123", importo_cents: 100000, stato: "annullato" },
    { id: "pay-2", quote_id: "quote-uuid-99", importo_cents: 150000, stato: "valido" },
    { id: "pay-3", quote_id: "gcal-ev-xyz789", importo_cents: 50000, stato: "valido" },
  ];

  const merged = mergePaymentsDeduplicated(localPayments, supabasePayments);
  assert.equal(merged.length, 3, "Zero duplicati per lo stesso p.id");

  const paidSet = buildPaidQuoteIdsSet(merged);
  assert.equal(hasRecordedPaymentForEvent(paidSet, ["abc123", "gcal-ev-abc123"]), false, "pay-1 annullato su Supabase fa riapparire '?'");
  assert.equal(hasRecordedPaymentForEvent(paidSet, ["quote-uuid-99"]), false, "pay-2 annullato localmente prevale su copia stantia");
  assert.equal(hasRecordedPaymentForEvent(paidSet, ["xyz789"]), true, "pay-3 valido con prefisso gcal-ev- matcha anche raw id");

  // Cross-matching per collectPaymentsForEvent tra quote UUID, gcal_id e tda_entity_id
  const matchedForGCal = collectPaymentsForEvent(merged, ["xyz789", "uuid-tda-1"]);
  assert.equal(matchedForGCal.length, 1);
  assert.equal(matchedForGCal[0].id, "pay-3");

  const matchedViaTdaEntity = collectPaymentsForEvent(
    [{ id: "pay-4", quote_id: "uuid-tda-1", importo_cents: 80000, stato: "valido" }],
    ["gcal-ev-abc999", "abc999", "uuid-tda-1"]
  );
  assert.equal(matchedViaTdaEntity.length, 1);
  assert.equal(matchedViaTdaEntity[0].id, "pay-4");
});

test("4. EventStage, ClientJourney, Campanella Notifiche & Statistiche trattano '?' come evento confermato (non opzione)", () => {
  const qRecord = {
    id: "gcal-ev-past-q",
    client_id: "cli-past-q",
    data_evento: "2024-06-15",
    turno: "cena",
    tipo_evento: "wedding",
    sotto_tipo_evento: "Matrimonio",
    status: "opzione", // anche con record legacy non ancora ri-sincronizzato
    event_kind: "opzione",
    is_verbal_confirmation: true,
    is_option_deadline: false,
    gcal_raw_summary: "? Matrimonio Storico",
    location: "laterradegliaranci",
  };

  assert.equal(isConfirmedRealEvent(qRecord, false), true);
  const journey = classifyClientOptionQuote(qRecord, [], "2026-12-17");
  assert.equal(journey.role, "active_event");
  assert.equal(journey.outcome, "confirmed");
  assert.equal(journey.badgeLabel, "Conferma senza acconto (?)");

  const pastStage = deriveEventStage(qRecord, { payments: [], hasSignedContract: false });
  assert.equal(pastStage.stage, "svolto");

  const futureActiveStage = deriveEventStage(
    { ...qRecord, id: "gcal-ev-future-active-q", data_evento: "2027-05-15" },
    { payments: [], hasSignedContract: false }
  );
  assert.equal(futureActiveStage.stage, "in_regia");

  const futureStage = deriveEventStage(
    { ...qRecord, id: "gcal-ev-future-q", data_evento: "2028-06-15" },
    { payments: [], hasSignedContract: false }
  );
  assert.equal(futureStage.stage, "confermato");

  const alerts = buildOptionExpiryNotifications({
    todayIso: "2026-12-17",
    gcalOptions: [
      {
        id: "opt-q-ignored",
        client_id: "cli-past-q",
        summary: "? Matrimonio Storico",
        start_at: "2026-12-10",
        is_verbal_confirmation: true,
        is_option_deadline: false,
        gcal_updated_at: "2026-12-01T10:00:00Z",
      },
    ],
    quickOptions: [],
    confirmedQuotes: [],
  });
  assert.equal(alerts.length, 0, "Gli eventi '?' non devono generare notifiche di scadenza opzione");

  const stats = computeRealStatistics({
    quotes: [
      qRecord,
      {
        id: "q-2015",
        client_id: "cli-2015",
        data_evento: "2015-05-10",
        turno: "pranzo",
        tipo_evento: "eventi",
        sotto_tipo_evento: "Comunione",
        status: "firmato",
        location: "laterradegliaranci",
      },
      {
        id: "q-true-opt",
        client_id: "cli-opt",
        data_evento: "2027-07-10",
        turno: "cena",
        tipo_evento: "wedding",
        sotto_tipo_evento: "Matrimonio",
        status: "opzione",
        is_option_deadline: true,
        location: "laterradegliaranci",
      },
    ],
    appointments: [],
    referenceDateIso: "2026-12-17",
  });
  assert.equal(stats.totaliGlobali.confermatiTotali, 2, "Sia '?' sia storico 2015 contano nei confermati");
  assert.equal(stats.totaliGlobali.opzioniTotali, 1, "Solo la vera scadenza opzione conta nelle opzioni");
  assert.ok(stats.multiYear.some((y) => y.year === 2015 && y.confermati === 1), "Lo storico >= 2013 è incluso");
});

test("5. Edge cases ('? Amico', summary normalizzato + gcal_raw_summary '?', stati terminali) & round-trip reale Cassa -> Calendario", async () => {
  // 5A. '? Amico Luca' resta evento Amici (non convertito in evento commerciale standard)
  const amicoQ = parseSmartGCalEvent({
    summary: "? Amico Luca",
    start: "2027-08-20T20:00:00+02:00",
    calendarId: "primary",
    gcal_id: "gcal-amico-q",
  });
  assert.equal(amicoQ.is_amici, true);
  assert.equal(amicoQ.event_kind, "amici");
  assert.equal(amicoQ.is_unpaid_confirmation, false);
  assert.equal(isQuestionMarkUnpaidEvent({ ...amicoQ, summary: "? Amico Luca" }), false);

  const amicoProjected = projectGCalEventToQuote({
    id: "gcal-ev-amico-q",
    gcal_id: "amico-q",
    summary: "? Amico Luca",
    start: "2027-08-20T20:00:00+02:00",
    event_kind: "amici",
    is_amici: true,
    is_verbal_confirmation: false,
    location: "laterradegliaranci",
  });
  assert.equal(amicoProjected.event_kind, "amici");

  // 5B. summary pulito ma gcal_raw_summary inizia con '?' (controllo per singolo campo, non concatenato)
  assert.equal(
    isQuestionMarkUnpaidEvent({
      summary: "Battesimo Luca",
      gcal_raw_summary: "? Battesimo Luca",
      is_verbal_confirmation: false,
    }),
    true
  );

  // 5C. Stati terminali ('annullato', 'archiviato') & 'interno' esclusi anche in presenza di '?'
  assert.equal(
    isQuestionMarkUnpaidEvent({
      status: "annullato",
      gcal_raw_summary: "? Matrimonio Annullato",
      is_verbal_confirmation: true,
    }),
    false
  );
  assert.equal(
    isQuestionMarkUnpaidEvent({
      event_kind: "interno",
      gcal_raw_summary: "? Promemoria pulizia sala",
      is_verbal_confirmation: true,
    }),
    false
  );

  // 5D. Round-trip reale: recordPaymentAction -> loadCalendarioPageData -> cancelPaymentAction -> loadCalendarioPageData
  const backup = backupLocalDatabases();
  mockR2.reset();
  sbDb.setSupabaseClientFactoryForTest(() => createEmptySupabaseMock());
  try {
    const store = localDb.getStore();
    store.quotes.push({
      id: "quote-qmark-roundtrip",
      client_id: "cli-roundtrip",
      tipo_evento: "eventi",
      sotto_tipo_evento: "Battesimo",
      data_evento: "2027-07-18",
      turno: "pranzo",
      prezzo: 3500,
      totale_calcolato: 3500,
      status: "firmato",
      is_verbal_confirmation: true,
      gcal_raw_summary: "? Battesimo Roundtrip",
      items: [],
      created_at: new Date().toISOString(),
    });
    localDb.saveStore(store);

    revalidatedPaths.length = 0;
    const recRes = await recordPaymentAction({
      quote_id: "quote-qmark-roundtrip",
      data_incasso: "2026-12-17",
      importo_cents: 100000,
      metodo: "bonifico",
      incassato_da: "santo_stefano",
      natura: "ufficiale",
      riferimento: "CRO-TEST-01",
    });
    assert.equal(recRes.success, true);
    assert.ok(recRes.payment?.id);
    assert.ok(revalidatedPaths.includes("/admin/calendario"));
    assert.ok(revalidatedPaths.includes("/segreteria"));
    assert.ok(revalidatedPaths.includes("/admin/eventi/quote-qmark-roundtrip"));
    assert.ok(revalidatedPaths.includes("/admin/clienti/[id]"));

    const payloadPaid = await loadCalendarioPageData({ includeFinancials: false });
    const paidSetAfterPay = new Set((payloadPaid.paidQuoteIds || []).map((id) => id.toLowerCase()));
    assert.equal(hasRecordedPaymentForEvent(paidSetAfterPay, ["quote-qmark-roundtrip"]), true);

    revalidatedPaths.length = 0;
    const cancelRes = await cancelPaymentAction(recRes.payment.id, "Bonifico stornato in verifica");
    assert.equal(cancelRes.success, true);
    assert.ok(revalidatedPaths.includes("/admin/eventi/quote-qmark-roundtrip"), "cancelPaymentAction deve revalidare la scheda evento");
    assert.ok(revalidatedPaths.includes("/admin/calendario"));

    const payloadAfterCancel = await loadCalendarioPageData({ includeFinancials: false });
    const paidSetAfterCancel = new Set((payloadAfterCancel.paidQuoteIds || []).map((id) => id.toLowerCase()));
    assert.equal(
      hasRecordedPaymentForEvent(paidSetAfterCancel, ["quote-qmark-roundtrip"]),
      false,
      "Dopo l'annullamento dell'unico acconto, il '?' deve riapparire sul calendario"
    );
  } finally {
    sbDb.setSupabaseClientFactoryForTest(null);
    mockR2.reset();
    restoreLocalDatabases(backup);
  }
});

test("6. Refusi reali Roberto su opzioni ('Scadednza', 'Scadenxa', 'Optione', '? Opzione') e netta separazione da '?' conferma", () => {
  // Conferma senza acconto pura
  const cioffi = parseSmartGCalEvent({ summary: "? Evento sala Tufo Cioffi", start: "2026-12-22T19:30:00+01:00" });
  assert.equal(cioffi.event_kind, "evento");
  assert.equal(cioffi.is_unpaid_confirmation, true);
  assert.equal(cioffi.is_option_deadline, false);
  assert.equal(isQuestionMarkUnpaidEvent(cioffi), true);

  // Scadenze con refusi di Roberto
  for (const s of [
    "Scadednza optione 4 sett. 2026 - Della Rocca 3335290774",
    "Scadenxa optione 27-06-2026 Marano 3387854549",
    "Scadenza opzione Turrini (BMT) 3387824647 6.2.27",
  ]) {
    const parsed = parseSmartGCalEvent({ summary: s, start: "2026-12-23" });
    assert.equal(parsed.event_kind, "opzione", `Atteso opzione per: ${s}`);
    assert.equal(parsed.is_option_deadline, true, `Atteso is_option_deadline=true per: ${s}`);
    assert.equal(parsed.is_unpaid_confirmation, false, `Non deve essere conferma '?' per: ${s}`);
    assert.equal(isQuestionMarkUnpaidEvent({ summary: s }), false);
  }

  // Prefissi espliciti Opzione/Optione (incluso '? Opzione ...'): sono opzioni, NON conferme '?' e NON scadenze
  for (const s of [
    "Optione 3 maggio sala bianca prima comunione musella 3335051989",
    "? Opzione 31 Maggio Chello 3348620058",
    "OPZIONE Mario Rossi (scade il 22/12/2026) · Esclusiva",
  ]) {
    const parsed = parseSmartGCalEvent({ summary: s, start: "2027-05-03T12:00:00+02:00" });
    assert.equal(parsed.event_kind, "opzione", `Atteso opzione per: ${s}`);
    assert.equal(parsed.is_option_deadline, false, `Non deve essere scadenza per: ${s}`);
    assert.equal(parsed.is_unpaid_confirmation, false, `Non deve essere conferma '?' per: ${s}`);
    assert.equal(isQuestionMarkUnpaidEvent({ summary: s }), false);
  }
});
