import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  loadModule,
  mockR2,
  backupLocalDatabases,
  restoreLocalDatabases,
} from "./test-helper.mjs";

const {
  isPromotedRealEventFromOptionSlot,
  isSafeToDeleteAsOptionOnGCal,
} = loadModule("src/lib/optionGuard.ts");

const {
  reconcileInboundGCalItems,
  reconcileIncrementalGCalDelta,
} = loadModule("src/lib/calendarSyncEngine.ts");

const {
  parseSmartGCalEvent,
  isPrivateOrPersonalGCalEvent,
} = loadModule("src/lib/gcalSmartParser.ts");

const {
  mergeColdStoreWithCloud,
  hydrateStoreFromCloud,
  persistStoreToCloud,
  invalidateCloudStoreHydration,
} = loadModule("src/lib/cloudStoreSync.ts");

const { checkVenueConflict } = loadModule("src/lib/eventStage.ts");
const { encryptVaultJson, decryptVaultJson } = loadModule("src/lib/gcalCloudStore.ts");
const { BUCKET_NAME } = loadModule("src/lib/r2.ts");
const localDb = loadModule("src/lib/localDb.ts");

test("1. Anti-Overwrite R2 Shield: mergeColdStoreWithCloud preserva tutte le 20 collezioni e mappe R2", () => {
  const cloudStore = {
    clients: [
      { id: "client-demo-rp-e5", nome: "Famiglia Verdi", cognome: "[DEMO]", is_demo: true },
      { id: "client-real-test-1", nome: "Elena", cognome: "Bianchi" },
    ],
    quotes: [
      {
        id: "quote-demo-rp-e5",
        client_id: "client-demo-rp-e5",
        data_evento: "2026-12-27",
        status: "firmato",
        is_demo: true,
        sotto_tipo_evento: "Battesimo",
      },
      {
        id: "gcal-opt-hist-old",
        data_evento: "2026-10-01",
        status: "scaduto",
      },
    ],
    signed_contracts: [
      {
        id: "sc-demo-1",
        quote_id: "quote-demo-test-signed-01",
        prezzo: 16500,
        is_demo: true,
      },
    ],
    final_contracts: [{ id: "fc-1", quote_id: "q-real-1" }],
    wedding_diaries: [{ id: "diary-demo-1", quote_id: "quote-demo-rp-w3", is_demo: true }],
    quote_changes: [{ id: "change-demo-1", quote_id: "quote-demo-rp-w3", is_demo: true }],
    appointments: [{ id: "appt-demo-1", nome: "Marco Test", dataAppuntamento: "2026-12-27", is_demo: true }],
    payments: [{ id: "pay-demo-1", quote_id: "quote-demo-rp-e5", importo_cents: 100000, is_demo: true }],
    service_tickets: [{ id: "ticket-demo-1", quote_id: "quote-demo-rp-w3", is_demo: true }],
    extra_quotes: [{ id: "extra-demo-1", quote_id: "quote-demo-rp-w3", totale: 500, is_demo: true }],
    project_builder_sessions: [{ id: "pb-1", nome: "Sessione Test" }],
    ticket_orders: [{ id: "ord-1", totale: 200 }],
    email_outbox: [{ id: "em-1", to: "old.test@example.invalid", createdAt: "2026-12-29T10:00:00Z" }],
    email_suppressions: { "bounce.test@example.invalid": { email: "bounce.test@example.invalid", reason: "bounce" } },
    coccola_custom_texts: { "quote-demo-rp-w3": { benvenuto: "Testo personalizzato" } },
    coccola_logs: { "quote-demo-rp-w3": [{ id: "coc-1", templateKey: "benvenuto", channel: "whatsapp" }] },
    openday_stats: { total_scans: 5, unique_devices: 4, scans_history: [{ timestamp: "2026-12-12T08:00:00Z" }] },
    google_calendar_auth: { connected: true, email: "calendar.test@example.invalid" },
    google_calendar_sync_links: { "option_slot:raw_test_1": { gcalEventId: "gcal_test_1", summary: "OPZIONE Test" } },
    google_calendar_anomalies: [{ id: "anom-1", reason: "deleted_on_gcal" }],
  };

  const coldLocalStore = {
    clients: [{ id: "client-real-test-1", nome: "Elena", cognome: "Bianchi" }],
    quotes: [{ id: "gcal-opt-hist-new", data_evento: "2027-09-16", status: "scaduto" }],
    signed_contracts: [],
    final_contracts: [],
    wedding_diaries: [],
    quote_changes: [],
    blog_posts: [],
    appointments: [],
    payments: [],
    service_tickets: [],
    extra_quotes: [],
    email_outbox: [{ id: "em-2", to: "sposa.test@example.invalid", createdAt: "2026-12-30T05:00:39Z" }],
    email_suppressions: {},
  };

  const merged = mergeColdStoreWithCloud(cloudStore, coldLocalStore);

  assert.equal(merged.quotes.some((q) => q.id === "quote-demo-rp-e5"), true);
  assert.equal(merged.quotes.some((q) => q.id === "gcal-opt-hist-new"), true);
  assert.equal(merged.signed_contracts.length, 1);
  assert.equal(merged.final_contracts.length, 1);
  assert.equal(merged.wedding_diaries.length, 1);
  assert.equal(merged.quote_changes.length, 1);
  assert.equal(merged.appointments.length, 1);
  assert.equal(merged.payments.length, 1);
  assert.equal(merged.service_tickets.length, 1);
  assert.equal(merged.extra_quotes.length, 1);
  assert.equal(merged.project_builder_sessions.length, 1);
  assert.equal(merged.ticket_orders.length, 1);
  assert.equal(merged.email_outbox.length, 2);
  assert.ok(merged.email_suppressions["bounce.test@example.invalid"]);
  assert.equal(merged.coccola_custom_texts["quote-demo-rp-w3"].benvenuto, "Testo personalizzato");
  assert.equal(merged.coccola_logs["quote-demo-rp-w3"].length, 1);
  assert.equal(merged.openday_stats.total_scans, 5);
  assert.equal(merged.google_calendar_auth.connected, true);
  assert.ok(merged.google_calendar_sync_links["option_slot:raw_test_1"]);
  assert.equal(merged.google_calendar_anomalies.length, 1);

  const afterReset = mergeColdStoreWithCloud(cloudStore, { ...coldLocalStore, clients: [] }, { authoritativeDemoState: true });
  assert.equal(afterReset.quotes.some((q) => q.id === "quote-demo-rp-e5"), false);
  assert.equal(afterReset.final_contracts.length, 1);
});

test("2. Cold hydrateStoreFromCloud({scopes:['r2']}) + persistStoreToCloud(storeOverride) preservano TUTTI i campi e sono Fail-Closed su errore rete", async () => {
  backupLocalDatabases();
  mockR2.reset();
  const prevNodeEnv = process.env.NODE_ENV;
  const prevLocalOnly = process.env.TDA_LOCAL_ONLY;
  const prevSbUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const prevSbKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  const seededR2Payload = {
    clients: [{ id: "client-demo-verdi", nome: "Famiglia Verdi", is_demo: true }],
    quotes: [{ id: "quote-demo-verdi", client_id: "client-demo-verdi", data_evento: "2026-12-27", status: "firmato", is_demo: true }],
    signed_contracts: [{ id: "sc-demo-1", quote_id: "quote-demo-verdi", is_demo: true }],
    appointments: [{ id: "appt-demo-1", nome: "Verdi", dataAppuntamento: "2026-12-27", is_demo: true }],
    payments: [{ id: "pay-demo-1", quote_id: "quote-demo-verdi", importo_cents: 50000, is_demo: true }],
    project_builder_sessions: [{ id: "pb-test-1" }],
    ticket_orders: [{ id: "ord-test-1" }],
    email_outbox: [{ id: "em-prev-1", to: "prev.test@example.invalid", createdAt: "2026-12-29T08:00:00Z" }],
    email_suppressions: { "bounced@example.invalid": { email: "bounced@example.invalid", reason: "bounce" } },
    coccola_custom_texts: { "quote-demo-verdi": { benvenuto: "Ciao test" } },
    coccola_logs: { "quote-demo-verdi": [{ id: "coc-prev", templateKey: "benvenuto", channel: "email" }] },
    openday_stats: { total_scans: 7, unique_devices: 6, scans_history: [{ timestamp: "2026-12-12T08:00:00Z" }] },
    google_calendar_auth: { connected: true, email: "calendar.test@example.invalid" },
    google_calendar_sync_links: { "option_slot:raw_test": { gcalEventId: "gcal_test_slot" } },
    google_calendar_anomalies: [{ id: "anom-test-1", reason: "deleted_on_gcal" }],
  };
  await mockR2.putObject(
    BUCKET_NAME,
    "store/data_store.enc.json",
    JSON.stringify(encryptVaultJson(seededR2Payload)),
    "application/json"
  );
  mockR2.callHistory = [];

  try {
    process.env.NODE_ENV = "production";
    delete process.env.TDA_LOCAL_ONLY;
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;

    // A) Fail-Closed: errore rete su lettura preventiva R2 -> ABORT scrittura, 0 PutObject!
    invalidateCloudStoreHydration();
    mockR2.setFailover(true);
    const coldOverride = {
      ...localDb.getStore(),
      clients: [],
      quotes: [],
      signed_contracts: [],
      appointments: [],
      payments: [],
    };
    const failRes = await persistStoreToCloud(coldOverride, { skipSupabase: true });
    assert.equal(failRes.ok, false);
    assert.equal(failRes.error, "r2_cold_merge_read_failed");
    assert.equal(mockR2.callHistory.filter((c) => c.action === "PUT").length, 0);

    // B) Cold persist CON storeOverride (senza hydrate precedente) -> merge completo
    mockR2.setFailover(false);
    invalidateCloudStoreHydration();
    const coldEmailStore = {
      ...coldOverride,
      email_outbox: [{ id: "em-cron-1", to: "sposa.test@example.invalid", createdAt: "2026-12-30T05:00:39Z" }],
    };
    const okRes = await persistStoreToCloud(coldEmailStore, { skipSupabase: true });
    assert.equal(okRes.ok, true);

    const rawStored1 = await mockR2.getObject(BUCKET_NAME, "store/data_store.enc.json");
    const written1 = decryptVaultJson(JSON.parse(await rawStored1.Body.transformToString("utf-8")));
    assert.equal(written1.quotes.some((q) => q.id === "quote-demo-verdi"), true);
    assert.equal(written1.signed_contracts.length, 1);
    assert.equal(written1.email_outbox.length, 2);

    // C) Sequenza reale Critic #1: cold hydrateStoreFromCloud({scopes:['r2']}) -> muta 1 campo -> persistStoreToCloud()!
    // Verifica che TUTTI i 10 campi extra R2 (email_outbox, suppressions, coccola, openday, gcal_auth, sync_links, ecc.) restino intatti!
    invalidateCloudStoreHydration();
    localDb.saveStore({ clients: [], quotes: [] });
    await hydrateStoreFromCloud({ force: true, scopes: ["r2"] });
    const hydrated = localDb.getStore();
    assert.equal(hydrated.email_outbox?.length, 2, "hydrateStoreFromCloud deve caricare email_outbox");
    assert.ok(hydrated.email_suppressions?.["bounced@example.invalid"], "deve caricare email_suppressions");
    assert.equal(hydrated.coccola_custom_texts?.["quote-demo-verdi"]?.benvenuto, "Ciao test", "deve caricare coccola_custom_texts");
    assert.equal(hydrated.coccola_logs?.["quote-demo-verdi"]?.length, 1, "deve caricare coccola_logs");
    assert.equal(hydrated.openday_stats?.total_scans, 7, "deve caricare openday_stats");
    assert.equal(hydrated.google_calendar_auth?.connected, true, "deve caricare google_calendar_auth");
    assert.ok(hydrated.google_calendar_sync_links?.["option_slot:raw_test"], "deve caricare sync_links");
    assert.equal(hydrated.project_builder_sessions?.length, 1, "deve caricare project_builder_sessions");
    assert.equal(hydrated.ticket_orders?.length, 1, "deve caricare ticket_orders");

    const okRes2 = await persistStoreToCloud(undefined, { skipSupabase: true });
    assert.equal(okRes2.ok, true);
    const rawStored2 = await mockR2.getObject(BUCKET_NAME, "store/data_store.enc.json");
    const written2 = decryptVaultJson(JSON.parse(await rawStored2.Body.transformToString("utf-8")));
    assert.equal(written2.email_outbox.length, 2);
    assert.ok(written2.email_suppressions["bounced@example.invalid"]);
    assert.equal(written2.coccola_custom_texts["quote-demo-verdi"].benvenuto, "Ciao test");
    assert.equal(written2.openday_stats.total_scans, 7);
    assert.equal(written2.google_calendar_auth.connected, true);
    assert.ok(written2.google_calendar_sync_links["option_slot:raw_test"]);
  } finally {
    mockR2.reset();
    invalidateCloudStoreHydration();
    restoreLocalDatabases();
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = prevNodeEnv;
    if (prevLocalOnly === undefined) delete process.env.TDA_LOCAL_ONLY; else process.env.TDA_LOCAL_ONLY = prevLocalOnly;
    if (prevSbUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL; else process.env.NEXT_PUBLIC_SUPABASE_URL = prevSbUrl;
    if (prevSbKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY; else process.env.SUPABASE_SERVICE_ROLE_KEY = prevSbKey;
  }
});

test("3. Promozione option_slot rinominato (Full & Delta Sync) marca promotedToRealEvent e non fa respawn di OPZIONE", () => {
  assert.equal(
    isPromotedRealEventFromOptionSlot("option_slot", "Ricevimento prenotato semiesclusiva Elena Bianchi"),
    true
  );
  assert.equal(
    isPromotedRealEventFromOptionSlot("option_slot", "? Battesimo Rossi sala bianca"),
    true
  );
  assert.equal(
    isPromotedRealEventFromOptionSlot("option_slot", "OPZIONE Mario Neri (scade il 11/01/2027) · Esclusiva"),
    false
  );
  assert.equal(
    isPromotedRealEventFromOptionSlot("contract", "Matrimonio Esposito"),
    false
  );

  const promotedSlotItem = {
    id: "gcal_test_promoted_01",
    status: "confirmed",
    summary: "Ricevimento prenotato semiesclusiva Elena Bianchi",
    start: { dateTime: "2027-09-16T13:00:00+02:00" },
    end: { dateTime: "2027-09-16T18:30:00+02:00" },
    calendarId: "segreteria.test@example.invalid",
    calendarName: "Segreteria",
    calendarRole: "tda",
    updated: "2026-12-29T11:49:08.843Z",
    extendedProperties: {
      private: {
        tdaOptionKey: "raw_test_deadline_01",
        tdaEntityId: "raw_test_deadline_01",
        tdaSource: "ecosistema-tda",
        tdaTargetDate: "2027-09-16",
        tdaEntityType: "option_slot",
        tdaManagedByTda: "true",
        tdaExpiryDate: "2026-12-31",
      },
    },
  };
  const activeOptionSlotItem = {
    id: "gcal_test_active_opt_02",
    status: "confirmed",
    summary: "OPZIONE Mario Neri (scade il 11/01/2027) · Esclusiva",
    start: { dateTime: "2027-05-09T13:00:00+02:00" },
    end: { dateTime: "2027-05-09T18:00:00+02:00" },
    calendarId: "segreteria.test@example.invalid",
    calendarName: "Segreteria",
    calendarRole: "tda",
    extendedProperties: {
      private: {
        tdaEntityId: "raw_test_deadline_02",
        tdaSource: "ecosistema-tda",
        tdaEntityType: "option_slot",
      },
    },
  };

  const gateVerdict = isSafeToDeleteAsOptionOnGCal(promotedSlotItem, { todayIso: "2027-01-01", reason: "expired" });
  assert.equal(gateVerdict.allowed, false);

  // Full Sync
  const fullRes = reconcileInboundGCalItems({
    items: [promotedSlotItem, activeOptionSlotItem],
    currentState: {
      version: 1,
      updatedAt: "2027-01-01T00:00:00Z",
      events: [],
      clients: [{ id: "cli-test-elena", nome: "Elena", cognome: "Bianchi", email: "elena.test@example.invalid" }],
      syncLinks: {
        "option_slot:raw_test_deadline_01": {
          entityType: "option_slot",
          entityId: "raw_test_deadline_01",
          calendarId: "segreteria.test@example.invalid",
          gcalEventId: "gcal_test_promoted_01",
          lastHash: "abc",
          lastSyncedAt: "2026-12-29T00:00:00Z",
        },
      },
      anomalies: [],
    },
    localClients: [],
    syncedCalendarIds: ["segreteria.test@example.invalid"],
    now: new Date("2027-01-01T20:00:00Z"),
  });

  const imported = fullRes.nextState.events.find((e) => e.gcal_id === "gcal_test_promoted_01");
  assert.ok(imported, "Evento rinominato DEVE essere importato in Full Sync!");
  assert.equal(imported.event_kind, "evento");
  assert.equal(imported.start.slice(0, 10), "2027-09-16");
  assert.equal(imported.tda_entity_type, undefined);
  assert.equal(imported.tda_entity_id, undefined);
  assert.equal(
    fullRes.nextState.syncLinks["option_slot:raw_test_deadline_01"]?.promotedToRealEvent,
    true,
    "Link option_slot deve mantenere promotedToRealEvent: true per bloccare respawn OPZIONE"
  );
  assert.equal(fullRes.nextState.events.some((e) => e.gcal_id === "gcal_test_active_opt_02"), false);

  // Delta Sync
  const deltaRes = reconcileIncrementalGCalDelta({
    changedItems: [promotedSlotItem, activeOptionSlotItem],
    existingEventsByGcalId: new Map(),
    existingQuotesByKey: new Map(),
    candidateClients: [{ id: "cli-test-elena", nome: "Elena", cognome: "Bianchi", email: "elena.test@example.invalid" }],
    paidQuoteIdsForDeleted: new Set(),
    syncLinks: {
      "option_slot:raw_test_deadline_01": {
        entityType: "option_slot",
        entityId: "raw_test_deadline_01",
        calendarId: "segreteria.test@example.invalid",
        gcalEventId: "gcal_test_promoted_01",
        lastHash: "abc",
        lastSyncedAt: "2026-12-29T00:00:00Z",
      },
    },
    anomalies: [],
    now: new Date("2027-01-01T20:00:00Z"),
  });

  const deltaImported = deltaRes.upsertedEvents.find((e) => e.gcal_id === "gcal_test_promoted_01");
  assert.ok(deltaImported);
  assert.equal(deltaImported.event_kind, "evento");
  assert.equal(deltaImported.tda_entity_id, undefined);
  assert.equal(deltaRes.syncLinksChanged, true);
  assert.equal(deltaRes.syncLinks["option_slot:raw_test_deadline_01"]?.promotedToRealEvent, true);
  assert.equal(deltaRes.upsertedEvents.some((e) => e.gcal_id === "gcal_test_active_opt_02"), false);
});

test("4. Spostamento evento tra Segreteria <-> Pagodina (nativo e TDA syncLinks) NON cancella e NON genera false anomalie", () => {
  const movedId = "gcal_test_moved_01";
  const pagodinaCal = "pagodina.test@example.invalid";
  const segreteriaCal = "segreteria.test@example.invalid";

  const confirmedOnPagodina = {
    id: movedId,
    status: "confirmed",
    summary: "Compleanno Pagodina Rossi Test 3330001122",
    start: { dateTime: "2027-03-14T20:00:00+01:00" },
    end: { dateTime: "2027-03-14T23:59:00+01:00" },
    calendarId: pagodinaCal,
    calendarName: "Pagodina",
    calendarRole: "villa_pagodina",
  };
  const cancelledOnSegreteria = {
    id: movedId,
    status: "cancelled",
    calendarId: segreteriaCal,
    calendarName: "Segreteria",
    calendarRole: "tda",
  };

  // A) Pagodina (confirmed) prima, Segreteria (cancelled) dopo
  const res1 = reconcileIncrementalGCalDelta({
    changedItems: [confirmedOnPagodina, cancelledOnSegreteria],
    existingEventsByGcalId: new Map(),
    existingQuotesByKey: new Map(),
    candidateClients: [],
    paidQuoteIdsForDeleted: new Set(),
    syncLinks: {},
    anomalies: [],
    now: new Date("2027-01-01T20:00:00Z"),
  });
  assert.equal(res1.deletedGcalIds.length, 0);
  assert.equal(res1.upsertedEvents.length, 1);
  assert.equal(res1.upsertedEvents[0].calendar_id, pagodinaCal);

  // B) Ordine inverso
  const res2 = reconcileIncrementalGCalDelta({
    changedItems: [cancelledOnSegreteria, confirmedOnPagodina],
    existingEventsByGcalId: new Map(),
    existingQuotesByKey: new Map(),
    candidateClients: [],
    paidQuoteIdsForDeleted: new Set(),
    syncLinks: {},
    anomalies: [],
    now: new Date("2027-01-01T20:00:00Z"),
  });
  assert.equal(res2.deletedGcalIds.length, 0);
  assert.equal(res2.upsertedEvents.length, 1);

  // C) Webhook cancelled ritardato dal vecchio calendario su evento nativo già spostato su Pagodina
  const resDelayed = reconcileIncrementalGCalDelta({
    changedItems: [cancelledOnSegreteria],
    existingEventsByGcalId: new Map([
      [
        movedId,
        {
          id: `gcal-${movedId}`,
          gcal_id: movedId,
          summary: "Compleanno Pagodina Rossi Test",
          calendar_id: pagodinaCal,
          event_kind: "evento",
          start: "2027-03-14T20:00:00+01:00",
          end: "2027-03-14T23:59:00+01:00",
        },
      ],
    ]),
    existingQuotesByKey: new Map(),
    candidateClients: [],
    paidQuoteIdsForDeleted: new Set(),
    syncLinks: {},
    anomalies: [],
    now: new Date("2027-01-01T20:00:00Z"),
  });
  assert.equal(resDelayed.deletedGcalIds.length, 0);

  // D) Critic #8: Webhook cancelled ritardato dal vecchio calendario per entità gestita TDA in syncLinks (assente da gcal_events!)
  const resDelayedTdaLink = reconcileIncrementalGCalDelta({
    changedItems: [cancelledOnSegreteria],
    existingEventsByGcalId: new Map(),
    existingQuotesByKey: new Map(),
    candidateClients: [],
    paidQuoteIdsForDeleted: new Set(),
    syncLinks: {
      "contract:q-test-moved": {
        entityType: "contract",
        entityId: "q-test-moved",
        calendarId: pagodinaCal,
        gcalEventId: movedId,
        lastHash: "h1",
        lastSyncedAt: "2027-01-01T10:00:00Z",
        start: "2027-03-14T20:00:00+01:00",
        summary: "Matrimonio Test Spostato",
      },
    },
    anomalies: [],
    now: new Date("2027-01-01T20:00:00Z"),
  });
  assert.equal(resDelayedTdaLink.deletedGcalIds.length, 0);
  assert.equal(resDelayedTdaLink.newAnomalies.length, 0, "Nessuna falsa anomalia deleted_on_gcal su spostamento TDA");

  // E) Cancellazione reale sullo STESSO calendario -> deve procedere
  const resRealDelete = reconcileIncrementalGCalDelta({
    changedItems: [{ id: movedId, status: "cancelled", calendarId: pagodinaCal }],
    existingEventsByGcalId: new Map([
      [
        movedId,
        {
          id: `gcal-${movedId}`,
          gcal_id: movedId,
          summary: "Compleanno Pagodina Rossi Test",
          calendar_id: pagodinaCal,
          event_kind: "evento",
          start: "2027-03-14T20:00:00+01:00",
          end: "2027-03-14T23:59:00+01:00",
        },
      ],
    ]),
    existingQuotesByKey: new Map(),
    candidateClients: [],
    paidQuoteIdsForDeleted: new Set(),
    syncLinks: {},
    anomalies: [],
    now: new Date("2027-01-01T20:00:00Z"),
  });
  assert.deepEqual(resRealDelete.deletedGcalIds, [movedId]);
});

test("5. 'No appuntamenti' / 'No appuntamento' / 'No app Pagodina' classificati interno e ignorati da checkVenueConflict", () => {
  for (const title of ["No appuntamenti", "no appuntamenti", "No appuntamento", "No app Pagodina", "No app."]) {
    const parsed = parseSmartGCalEvent({ summary: title, start: "2027-01-02" });
    assert.equal(parsed.event_kind, "interno", `${title} deve essere interno`);
    assert.equal(isPrivateOrPersonalGCalEvent({ summary: title, event_kind: parsed.event_kind }), true);
  }

  // Critic #6: anche una vecchia quote preesistente in DB con gcal_raw_summary "No appuntamenti" non deve causare conflitto venue!
  const conflictRes = checkVenueConflict("2027-01-02", "pranzo", "esclusiva", [
    {
      id: "gcal-ev-legacy-no-app",
      data_evento: "2027-01-02",
      turno: "pranzo",
      tipo_esclusiva: "esclusiva",
      status: "firmato",
      event_kind: "evento",
      gcal_raw_summary: "No appuntamenti",
    },
  ]);
  assert.equal(conflictRes.hasConflict, false, "No appuntamenti non deve mai bloccare checkVenueConflict");

  // Veri eventi cliente restano sempre protetti e visibili
  for (const realTitle of [
    "Sala Bianca Compleanno Dott.ssa Test Rossi 3330001122",
    "Ricevimento prenotato semiesclusiva Elena Bianchi",
    "? Battesimo Neri sala bianca",
    "Sala Bianca 18mo Luca Verdi 3330002233 1.27",
  ]) {
    const parsed = parseSmartGCalEvent({ summary: realTitle, start: "2027-01-04T20:00:00+01:00" });
    assert.equal(parsed.event_kind, "evento", `${realTitle} deve restare evento reale`);
    assert.equal(isPrivateOrPersonalGCalEvent({ summary: realTitle, event_kind: parsed.event_kind }), false);
  }
});

test("6. Guardie strutturali: cron fullSync + maxDuration=60, sweep R2-only + upsert mirato, doppio filtro ghost gcal-appt", () => {
  const cronSrc = fs.readFileSync(path.join(process.cwd(), "src/app/api/cron/gcal-sync/route.ts"), "utf8");
  assert.ok(cronSrc.includes("export const maxDuration = 60;"));
  assert.ok(cronSrc.includes("syncGoogleCalendarLive({ force: true, fullSync: true })"));

  const sweepSrc = fs.readFileSync(path.join(process.cwd(), "src/lib/optionLifecycleEngine.ts"), "utf8");
  assert.ok(sweepSrc.includes('hydrateStoreFromCloud({ scopes: ["r2"] })'));
  assert.ok(sweepSrc.includes("persistStoreToCloud(undefined, { skipSupabase: true })"));
  assert.ok(sweepSrc.includes("upsertQuotesToSupabase(changedRealQuotes)"));

  const loaderSrc = fs.readFileSync(path.join(process.cwd(), "src/lib/calendarioLoader.ts"), "utf8");
  const ghostGuards = loaderSrc.match(/idStr\.startsWith\("gcal-appt-"\)/g) || [];
  assert.equal(ghostGuards.length, 2, "Il filtro ghost gcal-appt-* deve coprire sia sbWindowAppointments sia store.appointments");
});
