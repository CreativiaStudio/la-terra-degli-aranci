/**
 * tests/24_option_7day_double_write.test.mjs
 *
 * Collaudo completo del Sistema Opzioni 7 giorni a doppia presenza (Scadenza + Data Evento):
 *  1. Estrazione data evento target da titoli eterogenei di "Scadenza opzione ..." (+ blocco disponibilità slot)
 *  2. Default Dry-Run (GCAL_OPTIONS_WRITE_ENABLED=0 -> zero chiamate Google Calendar) vs doppia scrittura su calendario isolato
 *  3. Proroga bidirezionale (+7gg / data esatta nel CRM + sync spostamento option_deadline su GCal senza loop)
 *  4. Promemoria automatico cliente -1gg via AWS SES Milano (dedupKey riarmata su proroga, demo isolata, zero WhatsApp)
 *  5. Chiusura automatica post-scadenza con snapshot storico CRM prima di ogni pulizia GCal + 6 casi avversari Hard Gate
 *  6. Verifiche statiche integrazione CalendarioClient, calendarioActions, cron e Brand Vault
 */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  backupLocalDatabases,
  loadModule,
  mockR2,
  projectRoot,
  restoreLocalDatabases,
  testCookieJar,
} from "./test-helper.mjs";

const optionGuard = loadModule("src/lib/optionGuard.ts");
const optionLifecycle = loadModule("src/lib/optionLifecycleEngine.ts");
const clientJourney = loadModule("src/lib/clientJourneyHelper.ts");
const slotAvailability = loadModule("src/lib/slotAvailability.ts");
const calendarSync = loadModule("src/lib/calendarSyncEngine.ts");
const gcalCloud = loadModule("src/lib/gcalCloudStore.ts");
const localDb = loadModule("src/lib/localDb.ts");
const calActions = loadModule("src/app/admin/calendario/calendarioActions.ts");
const { SESSION_COOKIE_NAME, signSessionToken } = loadModule("src/lib/session.ts");

async function setAdminCookie() {
  testCookieJar.clear();
  const tok = await signSessionToken({
    username: "admin-test",
    role: "admin",
    displayName: "Direzione Admin",
    defaultRedirect: "/admin/calendario",
  });
  testCookieJar.set(SESSION_COOKIE_NAME, tok);
}

function createStatefulGCalFetchMock() {
  const eventsByCal = new Map();
  const requests = [];
  let seq = 1;

  const ensureCal = (calId) => {
    if (!eventsByCal.has(calId)) eventsByCal.set(calId, new Map());
    return eventsByCal.get(calId);
  };

  const fetchMock = async (urlRaw, init = {}) => {
    const url = String(urlRaw);
    const method = String(init.method || "GET").toUpperCase();
    const bodyText = init.body ? String(init.body) : "";
    const parsedBody = bodyText ? JSON.parse(bodyText) : null;

    if (url.startsWith("https://oauth2.googleapis.com/token")) {
      requests.push({ kind: "oauth", method, url });
      return new Response(
        JSON.stringify({ access_token: "mock-gcal-access-token", expires_in: 3600 }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    const mEvent =
      /^https:\/\/www\.googleapis\.com\/calendar\/v3\/calendars\/([^/]+)\/events(?:\/([^/?]+))?/.exec(
        url
      );
    if (mEvent) {
      const calId = decodeURIComponent(mEvent[1]);
      const evId = mEvent[2] ? decodeURIComponent(mEvent[2]) : null;
      const cal = ensureCal(calId);
      requests.push({ kind: "gcal", method, calId, evId, body: parsedBody });

      if (method === "POST" && !evId) {
        const newId = parsedBody?.id || `gcal-mock-${seq++}`;
        const saved = {
          id: newId,
          updated: new Date().toISOString(),
          ...parsedBody,
        };
        cal.set(newId, saved);
        return new Response(JSON.stringify(saved), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }

      if (method === "GET" && evId) {
        const found = cal.get(evId);
        if (!found) {
          return new Response(JSON.stringify({ error: { message: "Not Found" } }), { status: 404 });
        }
        return new Response(JSON.stringify(found), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }

      if (method === "PATCH" && evId) {
        const prev = cal.get(evId);
        if (!prev) {
          return new Response(JSON.stringify({ error: { message: "Not Found" } }), { status: 404 });
        }
        const updated = { ...prev, ...parsedBody, updated: new Date().toISOString() };
        cal.set(evId, updated);
        return new Response(JSON.stringify(updated), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }

      if (method === "DELETE" && evId) {
        if (!cal.has(evId)) {
          return new Response("", { status: 404 });
        }
        cal.delete(evId);
        return new Response("", { status: 204 });
      }
    }

    throw new Error(`Unexpected fetch URL in mock GCal server: ${method} ${url}`);
  };

  return { fetchMock, requests, eventsByCal, ensureCal };
}

test("Suite 24 — Sistema Opzioni 7gg a Doppia Presenza, SES -1gg e Hard Gate Anti-Cancellazione", async (t) => {
  const backup = backupLocalDatabases();
  mockR2.reset();

  const origFetch = globalThis.fetch;
  const prevEnv = {
    TDA_LOCAL_ONLY: process.env.TDA_LOCAL_ONLY,
    GCAL_OPTIONS_WRITE_ENABLED: process.env.GCAL_OPTIONS_WRITE_ENABLED,
    GCAL_OPTIONS_TARGET_CALENDAR_ID: process.env.GCAL_OPTIONS_TARGET_CALENDAR_ID,
    GCAL_OPTIONS_CLEANUP_MIN_DATE: process.env.GCAL_OPTIONS_CLEANUP_MIN_DATE,
    GCAL_WRITE_ENABLED: process.env.GCAL_WRITE_ENABLED,
    AWS_SES_ACCESS_KEY_ID: process.env.AWS_SES_ACCESS_KEY_ID,
    AWS_SES_SECRET_ACCESS_KEY: process.env.AWS_SES_SECRET_ACCESS_KEY,
    AWS_SES_REGION: process.env.AWS_SES_REGION,
    AWS_SES_CONFIGURATION_SET: process.env.AWS_SES_CONFIGURATION_SET,
    AWS_SES_SNS_TOPIC_ARN: process.env.AWS_SES_SNS_TOPIC_ARN,
    TDA_EMAIL_FROM: process.env.TDA_EMAIL_FROM,
    GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET,
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
  };

  process.env.TDA_LOCAL_ONLY = "1";
  delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.GOOGLE_CLIENT_ID = "mock-google-client-id";
  process.env.GOOGLE_CLIENT_SECRET = "mock-google-client-secret";
  process.env.AWS_SES_ACCESS_KEY_ID = "AKIA_TEST_OPZIONI_24";
  process.env.AWS_SES_SECRET_ACCESS_KEY = "test_secret_opzioni_24_00000000000000001";
  process.env.AWS_SES_REGION = "eu-south-1";
  process.env.AWS_SES_CONFIGURATION_SET = "tda-crm-tracking";
  process.env.AWS_SES_SNS_TOPIC_ARN = "arn:aws:sns:eu-south-1:072148779821:tda-crm-ses-events";
  process.env.TDA_EMAIL_FROM = "La Terra degli Aranci <info@laterradegliaranci.it>";

  const resetStores = () => {
    const cleanStore = localDb.getStore();
    cleanStore.clients = [];
    cleanStore.quotes = [];
    cleanStore.appointments = [];
    cleanStore.payments = [];
    cleanStore.email_outbox = [];
    cleanStore.email_suppressions = {};
    localDb.saveStore(cleanStore);
  };

  try {
    await t.test("1. Parser target date su Scadenze Opzione eterogenee + blocco slot GCal", () => {
      assert.equal(
        clientJourney.extractTargetDateFromDeadlineSummary(
          "Scadenza opzione Giulia Esposito 15 luglio 27 - 3331122334",
          "2026-12-17"
        ),
        "2027-07-15"
      );
      assert.equal(
        clientJourney.extractTargetDateFromDeadlineSummary(
          "Scad. opzione Luca & Sara 9.10.27",
          "2026-12-17"
        ),
        "2027-10-09"
      );
      assert.equal(
        clientJourney.extractTargetDateFromDeadlineSummary(
          "Scadenza opzione Marco Rossi per data 15/07/2027 +39 3409988776",
          "2026-12-17"
        ),
        "2027-07-15"
      );
      assert.equal(
        clientJourney.extractTargetDateFromDeadlineSummary(
          "Scad. opzione Elena Bianchi evento del 14-06-26",
          "2026-01-10"
        ),
        "2026-06-14"
      );
      assert.equal(
        clientJourney.extractTargetDateFromDeadlineSummary(
          "Scadenza opzione Anna per il 1° maggio 2027",
          "2026-12-17"
        ),
        "2027-05-01"
      );
      assert.equal(
        clientJourney.extractTargetDateFromDeadlineSummary(
          "Scadenza opzione Davide 15 lug 27",
          "2026-12-17"
        ),
        "2027-07-15"
      );
      assert.equal(
        clientJourney.extractTargetDateFromDeadlineSummary(
          "Scadenza opzione Sofia 6 luglio",
          "2026-12-17"
        ),
        "2027-07-06"
      );
      assert.equal(
        clientJourney.extractTargetDateFromDeadlineSummary(
          "Scadenza opzione Paolo 29 feb",
          "2026-12-17"
        ),
        "2028-02-29"
      );
      assert.equal(
        clientJourney.extractTargetDateFromDeadlineSummary(
          "Scadenza opzione +39 339 1234567",
          "2026-12-17"
        ),
        null,
        "I numeri telefonici non devono mai essere confusi per date"
      );

      const gcalDeadlines = [
        {
          id: "gcal-dl-1",
          summary: "Scadenza opzione Giulia Esposito 15 luglio 27",
          start: "2026-12-23",
          is_option_deadline: true,
        },
        {
          id: "gcal-dl-expired",
          summary: "Scadenza opzione Old 20 agosto 27",
          start: "2026-12-10",
          is_option_deadline: true,
        },
      ];
      const blockedFuture = slotAvailability.isOptionSlotBlockedByActiveGCalDeadline(
        "2027-07-15",
        gcalDeadlines,
        [],
        "2026-12-17"
      );
      assert.equal(blockedFuture.blocked, true);

      const unblockedExpired = slotAvailability.isOptionSlotBlockedByActiveGCalDeadline(
        "2027-08-20",
        gcalDeadlines,
        [],
        "2026-12-17"
      );
      assert.equal(unblockedExpired.blocked, false);
    });

    await t.test("2. Isolamento Default Dry-Run vs Doppia Scrittura su Calendario Secondario di Prova", async () => {
      resetStores();
      await gcalCloud.saveGCalAuthCloud({
        connected: true,
        email: "segreteriatda@gmail.com",
        refresh_token: "mock-refresh",
        access_token: "mock-access-token",
        expires_at: Date.now() + 3_600_000,
        selected_calendars: [{ id: "primary", summary: "Calendario Roberto", role: "tda", primary: true }],
      });
      await gcalCloud.saveGCalSyncStateCloud({
        version: 1,
        events: [],
        clients: [],
        syncLinks: {},
        anomalies: [],
      });

      const gcalMock = createStatefulGCalFetchMock();
      globalThis.fetch = gcalMock.fetchMock;

      delete process.env.GCAL_OPTIONS_WRITE_ENABLED;
      delete process.env.GCAL_OPTIONS_TARGET_CALENDAR_ID;
      assert.equal(optionGuard.isGCalOptionsWriteEnabled(), false, "Di default il flag opzioni DEVE essere spento");

      const dryRes = await calendarSync.pushQuickOptionToGCal({
        quoteId: "opt-dry-1",
        nome: "Chiara De Luca",
        telefono: "3331122334",
        email: "chiara@esempio.it",
        dataEvento: "2027-07-15",
        turno: "intera_giornata",
        formula: "esclusiva",
        createdAt: "2026-12-17T10:00:00.000Z",
      });
      assert.equal(dryRes.readOnlyLocked, true);
      assert.equal(dryRes.skipped, true);
      assert.equal(dryRes.synced, false);
      assert.equal(dryRes.dryRun, true);
      assert.equal(gcalMock.requests.length, 0, "Zero chiamate HTTP in Dry-Run default");
      assert.ok(dryRes.deadline.summary.startsWith("Scadenza opzione "));
      assert.ok(dryRes.slot.summary.startsWith("OPZIONE "));
      assert.equal(dryRes.slot.summary.includes("?"), false, "MAI prefisso '?' su slot opzione");
      assert.equal(dryRes.deadline.colorId, "3");
      assert.equal(dryRes.slot.colorId, "3");

      // Attiva flag dedicato su calendario di test secondario isolato
      process.env.GCAL_OPTIONS_WRITE_ENABLED = "1";
      process.env.GCAL_OPTIONS_TARGET_CALENDAR_ID = "cal-test-isolato";
      await setAdminCookie();

      const createRes = await calActions.saveQuickCalendarOptionAction({
        nome: "Giulia Esposito",
        telefono: "3397788990",
        email: "giulia@esempio.it",
        dataEvento: "2027-07-15",
        turno: "intera_giornata",
        formula: "esclusiva",
        scadenzaGiorni: 7,
      });
      assert.equal(createRes.success, true, createRes.error);
      assert.equal(createRes.gcalSynced, true);

      const testCalEvents = Array.from(gcalMock.ensureCal("cal-test-isolato").values());
      const primaryCalEvents = Array.from(gcalMock.ensureCal("primary").values());
      assert.equal(primaryCalEvents.length, 0, "Calendario primary di Roberto MAI toccato durante test target");
      assert.equal(testCalEvents.length, 2, "Devono esistere 2 eventi collegati (Scadenza + Data Evento)");

      const dlEv = testCalEvents.find((e) => e.extendedProperties?.private?.tdaEntityType === "option_deadline");
      const slEv = testCalEvents.find((e) => e.extendedProperties?.private?.tdaEntityType === "option_slot");
      assert.ok(dlEv, "Manca Voce A Scadenza opzione");
      assert.ok(slEv, "Manca Voce B Slot evento opzionato");
      assert.equal(dlEv.colorId, "3");
      assert.equal(slEv.colorId, "3");
      assert.equal(slEv.summary.startsWith("?"), false);
      assert.equal(String(slEv.start.dateTime || slEv.start.date).slice(0, 10), "2027-07-15");
    });

    await t.test("3. Proroga Bidirezionale (CRM + Spostamento GCal senza webhook loop)", async () => {
      process.env.GCAL_OPTIONS_WRITE_ENABLED = "1";
      process.env.GCAL_OPTIONS_TARGET_CALENDAR_ID = "cal-test-isolato";
      const gcalMock = createStatefulGCalFetchMock();
      globalThis.fetch = gcalMock.fetchMock;

      resetStores();
      await gcalCloud.saveGCalAuthCloud({
        connected: true,
        email: "segreteriatda@gmail.com",
        refresh_token: "mock-refresh",
        access_token: "mock-access-token",
        expires_at: Date.now() + 3_600_000,
        selected_calendars: [{ id: "primary", summary: "Calendario Roberto", role: "tda", primary: true }],
      });
      await gcalCloud.saveGCalSyncStateCloud({
        version: 1,
        events: [],
        clients: [],
        syncLinks: {},
        anomalies: [],
      });
      await setAdminCookie();

      const saved = await calActions.saveQuickCalendarOptionAction({
        nome: "Lorenzo & Anna",
        telefono: "3384455667",
        email: "lorenzo@esempio.it",
        dataEvento: "2027-09-10",
        turno: "cena",
        formula: "sala_tufo",
        scadenzaData: "2026-12-23",
      });
      assert.equal(saved.success, true);

      const extRes = await calActions.extendQuickCalendarOptionAction({
        quoteId: saved.quoteId,
        addDays: 7,
      });
      assert.equal(extRes.success, true, extRes.error);
      assert.equal(String(extRes.newExpiryIso).slice(0, 10), "2026-12-30");

      const storeAfterExt = localDb.getStore();
      const qAfterExt = storeAfterExt.quotes.find((q) => q.id === saved.quoteId);
      assert.equal(qAfterExt.opzione.proroghe.length, 1);

      const calEvs = Array.from(gcalMock.ensureCal("cal-test-isolato").values());
      const dlEv = calEvs.find((e) => e.extendedProperties?.private?.tdaEntityType === "option_deadline");
      const slEv = calEvs.find((e) => e.extendedProperties?.private?.tdaEntityType === "option_slot");
      assert.equal(dlEv.start.date, "2026-12-30");
      assert.ok(slEv.summary.includes("30/12/2026"));

      // Simula trascinamento su Google Calendar di option_deadline al 2027-01-05 (e anche eco su option_slot ignorata)
      const stateBeforeDelta = await gcalCloud.getGCalSyncStateCloud();
      const deltaRes = calendarSync.reconcileIncrementalGCalDelta({
        changedItems: [
          {
            ...dlEv,
            calendarId: "cal-test-isolato",
            start: { date: "2027-01-05" },
            end: { date: "2027-01-06" },
            updated: new Date().toISOString(),
          },
          {
            ...slEv,
            calendarId: "cal-test-isolato",
            start: { dateTime: "2027-09-10T19:00:00+01:00" },
            end: { dateTime: "2027-09-10T23:30:00+01:00" },
            updated: new Date().toISOString(),
          },
        ],
        existingEventsByGcalId: new Map(),
        existingQuotesByKey: new Map([[saved.quoteId, qAfterExt]]),
        candidateClients: storeAfterExt.clients,
        paidQuoteIdsForDeleted: new Set(),
        manualOverrides: {},
        syncLinks: stateBeforeDelta.syncLinks,
        anomalies: [],
        now: new Date(),
      });

      assert.equal(
        deltaRes.linkedUpdates.some((u) => u.entityType === "option_deadline" && u.entityId === saved.quoteId),
        true
      );
      assert.equal(
        deltaRes.linkedUpdates.some((u) => u.entityType === "option_slot"),
        false,
        "Lo spostamento/aggiornamento di option_slot NON deve generare loop su linkedUpdates"
      );

      localDb.extendQuickCalendarOptionLocal(saved.quoteId, {
        newExpiryIso: "2027-01-05",
        actor: "Google Calendar Sync",
      });
      await calendarSync.syncMovedOptionDeadlineSlots([{ quoteId: saved.quoteId, expiryIso: "2027-01-05" }]);
      const slAfterMove = Array.from(gcalMock.ensureCal("cal-test-isolato").values()).find(
        (e) => e.extendedProperties?.private?.tdaEntityType === "option_slot"
      );
      assert.ok(slAfterMove.summary.includes("05/01/2027"), "Slot aggiornato con nuova scadenza 05/01/2027");
    });

    await t.test("4. Email Automatica -1 Giorno via AWS SES, Riarmo su Proroga, Isolamento Demo e Zero WhatsApp", async () => {
      resetStores();
      delete process.env.GCAL_OPTIONS_WRITE_ENABLED;
      delete process.env.GCAL_OPTIONS_TARGET_CALENDAR_ID;
      await gcalCloud.saveGCalSyncStateCloud({
        version: 1,
        events: [],
        clients: [],
        syncLinks: {},
        anomalies: [],
      });

      const realCreated = localDb.saveQuickCalendarOptionLocal({
        nome: "Chiara Neri",
        telefono: "3351122334",
        email: "chiara.neri@esempio.it",
        dataEvento: "2027-06-20",
        turno: "pranzo",
        formula: "esclusiva",
        scadenzaData: "2026-12-28",
      });

      // Aggiungi anche un record Demo per verificare che NON parta SES live
      localDb.saveQuickCalendarOptionLocal({
        clientId: "cli-demo-opz-1",
        nome: "[DEMO] Coppia Test",
        telefono: "3330000001",
        email: "demo.rp@esempio.it",
        dataEvento: "2027-06-21",
        turno: "cena",
        formula: "esclusiva",
        scadenzaData: "2026-12-28",
      });
      const st = localDb.getStore();
      const demoQ = st.quotes.find((q) => q.client_id === "cli-demo-opz-1");
      demoQ.id = `demo-${demoQ.id}`;
      demoQ.is_demo = true;
      localDb.saveStore(st);

      const sesCalls = [];
      const mockSesFetch = async (url, init) => {
        sesCalls.push({ url: String(url), body: JSON.parse(String(init.body || "{}")) });
        return new Response(JSON.stringify({ MessageId: `ses-msg-${sesCalls.length}` }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      };

      // Giorno prima della scadenza (2026-12-27 per scadenza 2026-12-28)
      const sweep1 = await optionLifecycle.runOptionLifecycleSweep({
        todayIso: "2026-12-27",
        emailFetchImpl: mockSesFetch,
      });
      assert.equal(sweep1.remindersSent, 1);
      assert.equal(sweep1.remindersDemoSimulated, 1);
      assert.equal(sweep1.whatsappMessagesSent, 0);
      assert.equal(sesCalls.length, 1, "Demo simulata localmente: solo 1 chiamata HTTP SES reale");
      assert.deepEqual(sesCalls[0].body.Destination.ToAddresses, ["chiara.neri@esempio.it"]);

      // Ripetizione nello stesso giorno -> deduplicata
      const sweep2 = await optionLifecycle.runOptionLifecycleSweep({
        todayIso: "2026-12-27",
        emailFetchImpl: mockSesFetch,
      });
      assert.equal(sweep2.remindersSent, 0);
      assert.equal(sweep2.remindersDeduplicated, 1);
      assert.equal(sesCalls.length, 1);

      // Proroga fino al 2027-01-04 -> riarmo automatico promemoria al 2027-01-03
      localDb.extendQuickCalendarOptionLocal(realCreated.quoteId, {
        newExpiryIso: "2027-01-04",
        actor: "Direzione",
      });
      const sweep3 = await optionLifecycle.runOptionLifecycleSweep({
        todayIso: "2027-01-03",
        emailFetchImpl: mockSesFetch,
      });
      assert.equal(sweep3.remindersSent, 1, "Proroga deve riarmare email -1gg sulla nuova scadenza");
      assert.equal(sesCalls.length, 2);
    });

    await t.test("5. Scadenza con Snapshot Storico Obbligatorio + 6 Casi Avversari Hard Gate", async () => {
      resetStores();
      process.env.GCAL_OPTIONS_WRITE_ENABLED = "1";
      process.env.GCAL_OPTIONS_TARGET_CALENDAR_ID = "cal-test-isolato";
      const gcalMock = createStatefulGCalFetchMock();
      globalThis.fetch = gcalMock.fetchMock;

      await gcalCloud.saveGCalAuthCloud({
        connected: true,
        email: "segreteriatda@gmail.com",
        refresh_token: "mock-refresh",
        access_token: "mock-access-token",
        expires_at: Date.now() + 3_600_000,
        selected_calendars: [{ id: "primary", summary: "Calendario Roberto", role: "tda", primary: true }],
      });
      await gcalCloud.saveGCalSyncStateCloud({
        version: 1,
        events: [],
        clients: [],
        syncLinks: {},
        anomalies: [],
      });
      await setAdminCookie();

      // A) Crea opzione CRM scaduta il 2026-12-20 (con coppia presente su cal-test-isolato)
      const expOpt = await calActions.saveQuickCalendarOptionAction({
        nome: "Federica Conti",
        telefono: "3319988776",
        email: "federica@esempio.it",
        dataEvento: "2027-08-22",
        turno: "pranzo",
        formula: "sala_bianca",
        scadenzaData: "2026-12-20",
      });
      assert.equal(expOpt.success, true);

      // B) Aggiungi Scadenza grezza post-cutoff, scadenza grezza storica pre-cutoff e slot rinominato in "Matrimonio Confermato"
      const testCal = gcalMock.ensureCal("cal-test-isolato");
      testCal.set("raw-expired-1", {
        id: "raw-expired-1",
        summary: "Scadenza opzione Valeria 12 settembre 27 - 3391100220",
        start: { date: "2026-12-19" },
        end: { date: "2026-12-20" },
      });
      testCal.set("raw-hist-2026-11-28", {
        id: "raw-hist-2026-11-28",
        summary: "Scadenza optione Storica 12 giugno 2027",
        start: { date: "2026-11-28" },
        end: { date: "2026-11-29" },
      });

      const tamperedOpt = await calActions.saveQuickCalendarOptionAction({
        nome: "Matteo & Silvia",
        telefono: "3395544332",
        dataEvento: "2027-09-18",
        turno: "intera_giornata",
        formula: "esclusiva",
        scadenzaData: "2026-12-20",
      });
      const stBeforeTamper = await gcalCloud.getGCalSyncStateCloud();
      const tamperedSlotGid = stBeforeTamper.syncLinks[`option_slot:${tamperedOpt.quoteId}`].gcalEventId;
      // Roberto rinomina lo slot sul calendario reale in "Matrimonio Matteo & Silvia"
      const tamperedLiveEv = testCal.get(tamperedSlotGid);
      tamperedLiveEv.summary = "Matrimonio Matteo & Silvia - Acconto versato";

      await gcalCloud.mutateGCalSyncStateCloud((s) => {
        s.events.push(
          {
            id: "gcal-raw-expired-1",
            gcal_id: "raw-expired-1",
            calendar_id: "cal-test-isolato",
            summary: "Scadenza opzione Valeria 12 settembre 27 - 3391100220",
            start: "2026-12-19",
            end: "2026-12-20",
            is_verbal_confirmation: false,
            is_option_deadline: true,
            event_kind: "opzione",
            has_incomplete_data: false,
            imported_at: new Date().toISOString(),
          },
          {
            id: "gcal-raw-hist-2026-11-28",
            gcal_id: "raw-hist-2026-11-28",
            calendar_id: "cal-test-isolato",
            summary: "Scadenza optione Storica 12 giugno 2027",
            start: "2026-11-28",
            end: "2026-11-29",
            is_verbal_confirmation: false,
            is_option_deadline: true,
            event_kind: "opzione",
            has_incomplete_data: false,
            imported_at: new Date().toISOString(),
          }
        );
      });

      const requestsBeforeSweep = gcalMock.requests.length;
      const sweepExp = await optionLifecycle.runOptionLifecycleSweep({ todayIso: "2026-12-28" });

      assert.equal(sweepExp.expiredCrmClosed, 2, "Entrambe le opzioni CRM scadute chiuse in CRM");
      assert.equal(sweepExp.expiredGCalRawSnapshotted, 2, "Snapshot storico CRM salvato per entrambe le scadenze grezze");
      assert.ok(sweepExp.historicalCutoffProtected >= 1, "Soglia storica GCAL_OPTIONS_CLEANUP_MIN_DATE DEVE proteggere le vecchie scadenze pre-go-live");
      assert.ok(sweepExp.blockedByHardGate >= 1, "Hard Gate DEVE bloccare la DELETE sullo slot rinominato in Matrimonio");
      assert.ok(testCal.has(tamperedSlotGid), "Lo slot rinominato in Matrimonio DEVE restare intatto su Google Calendar");
      assert.ok(testCal.has("raw-hist-2026-11-28"), "La scadenza storica pre-cutoff NON deve MAI essere cancellata da Google Calendar");
      assert.equal(testCal.has("raw-expired-1"), false, "La scadenza grezza post-cutoff davvero scaduta viene rimossa dopo snapshot");

      // Verifica zero perdita dati nel CRM: gli snapshot e le quote scadute esistono ancora in store.quotes!
      const postStore = localDb.getStore();
      assert.equal(postStore.quotes.find((q) => q.id === expOpt.quoteId)?.status, "scaduto");
      assert.equal(postStore.quotes.find((q) => q.id === "gcal-opt-hist-raw-expired-1")?.status, "scaduto");
      assert.equal(postStore.quotes.find((q) => q.id === "gcal-opt-hist-raw-expired-1")?.data_evento, "2027-09-12");
      assert.equal(postStore.quotes.find((q) => q.id === "gcal-opt-hist-raw-hist-2026-11-28")?.status, "scaduto");
      assert.equal(postStore.quotes.find((q) => q.id === "gcal-opt-hist-raw-hist-2026-11-28")?.data_evento, "2027-06-12");

      const sweepDeletes = gcalMock.requests.slice(requestsBeforeSweep).filter((r) => r.method === "DELETE");
      assert.equal(
        sweepDeletes.some((r) => r.evId === tamperedSlotGid),
        false,
        "Nessuna richiesta HTTP DELETE deve partire verso lo slot rinominato"
      );

      // Verifica tutti e 6 i casi avversari sul Hard Gate puro
      assert.equal(
        optionGuard.isSafeToDeleteAsOptionOnGCal(
          { summary: "? Matrimonio Marco", startDateIso: "2026-12-10" },
          { todayIso: "2026-12-28", reason: "expired" }
        ).allowed,
        false
      );
      assert.equal(
        optionGuard.isSafeToDeleteAsOptionOnGCal(
          { summary: "Matrimonio Verdi 15/07/27", startDateIso: "2026-12-10" },
          { todayIso: "2026-12-28", reason: "expired" }
        ).allowed,
        false
      );
      assert.equal(
        optionGuard.isSafeToDeleteAsOptionOnGCal(
          { summary: "Battesimo Piccolo Luca", startDateIso: "2026-12-10" },
          { todayIso: "2026-12-28", reason: "expired" }
        ).allowed,
        false
      );
      assert.equal(
        optionGuard.isSafeToDeleteAsOptionOnGCal(
          { summary: "Appuntamento Sposi Ferri", startDateIso: "2026-12-10" },
          { todayIso: "2026-12-28", reason: "expired" }
        ).allowed,
        false
      );
      assert.equal(
        optionGuard.isSafeToDeleteAsOptionOnGCal(
          {
            summary: "Matrimonio Confermato Rossi",
            startDateIso: "2027-07-15",
            extendedProperties: { private: { tdaSource: "ecosistema-tda", tdaEntityType: "option_slot" } },
          },
          { todayIso: "2026-12-28", reason: "expired" }
        ).allowed,
        false
      );
      assert.equal(
        optionGuard.isSafeToDeleteAsOptionOnGCal(
          { summary: "Scadenza opzione Rosa 20/08/27", startDateIso: "2027-01-15" },
          { todayIso: "2026-12-28", reason: "expired" }
        ).allowed,
        false
      );

      // Fail-closed se GET live restituisce HTTP 500
      testCal.set("raw-fail-500", {
        id: "raw-fail-500",
        summary: "Scadenza opzione Fail Test",
        start: { date: "2026-12-01" },
      });
      let deleteIssuedOn500 = false;
      globalThis.fetch = async (url, init = {}) => {
        if (String(init.method || "GET").toUpperCase() === "DELETE") deleteIssuedOn500 = true;
        if (String(url).includes("raw-fail-500")) {
          return new Response("Internal Server Error", { status: 500 });
        }
        return gcalMock.fetchMock(url, init);
      };
      const failRes = await calendarSync.deleteRawGCalOptionDeadlineIfSafe({
        calendarId: "cal-test-isolato",
        gcalEventId: "raw-fail-500",
        reason: "expired",
        todayIso: "2026-12-28",
      });
      assert.equal(failRes.deleted, false);
      assert.equal(deleteIssuedOn500, false, "Su errore HTTP 500 nel GET live, la DELETE DEVE abortire fail-closed");
    });

    await t.test("6. Verifiche statiche UI, Server Actions, Cron e Brand Vault", () => {
      const actionsSrc = fs.readFileSync(
        path.join(projectRoot, "src/app/admin/calendario/calendarioActions.ts"),
        "utf8"
      );
      assert.match(actionsSrc, /assertAdminRole/);
      assert.match(actionsSrc, /extendQuickCalendarOptionAction/);
      assert.match(actionsSrc, /releaseQuickCalendarOptionKeepHistoryLocal/);

      const calSrc = fs.readFileSync(
        path.join(projectRoot, "src/app/admin/calendario/CalendarioClient.tsx"),
        "utf8"
      );
      assert.match(calSrc, /OPTION_LIGHT_BG\s*=\s*"#f3e8ff"/);
      assert.match(calSrc, /OPTION_LIGHT_BORDER\s*=\s*"#9333ea"/);
      assert.match(calSrc, /optionTargetDate/);
      assert.match(calSrc, /live=1|live:\s*"1"/);
      assert.match(calSrc, /sinceRev/);
      assert.match(calSrc, /document\.hidden/);
      assert.doesNotMatch(calSrc, /isPending\s*\?\s*"❓/);
      assert.doesNotMatch(calSrc, /turnoGlyph\}❓/);
      assert.match(calSrc, /Proroga \+7gg/);
      assert.match(calSrc, /quickOptionToEvents/);
      assert.doesNotMatch(calSrc, /Banquetting|celiachia|Revoca opzione/i);

      const cronSrc = fs.readFileSync(
        path.join(projectRoot, "src/app/api/cron/gcal-sync/route.ts"),
        "utf8"
      );
      assert.match(cronSrc, /runOptionLifecycleSweep/);

      const engineSrc = fs.readFileSync(
        path.join(projectRoot, "src/lib/optionLifecycleEngine.ts"),
        "utf8"
      );
      assert.doesNotMatch(engineSrc, /\b(?:Banquetting|Tenuta|celiachia|Revoca opzione)\b/i);
    });
  } finally {
    globalThis.fetch = origFetch;
    testCookieJar.clear();
    mockR2.reset();
    restoreLocalDatabases(backup);
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});
