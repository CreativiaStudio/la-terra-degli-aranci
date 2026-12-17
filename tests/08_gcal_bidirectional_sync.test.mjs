/**
 * tests/08_gcal_bidirectional_sync.test.mjs
 *
 * Verifica completa della sincronizzazione bidirezionale Google Calendar <-> Gestionale:
 * 1. Cifratura AES-256-GCM (gcalCloudStore) + rifiuto payload manomesso
 * 2. Parsing completo della nomenclatura (opzioni ?, scadenza, appuntamenti, spazi, amici, telefoni/email)
 * 3. Prevenzione loop bidirezionale e rilevazione modifiche esterne da Google Calendar
 * 4. Promozione automatica CRM da Opzione GCal (?) a Evento Confermato GCal
 * 5. Rilevazione anomalie (deleted_on_gcal) + persistenza anagrafica CRM dopo cancellazione evento
 */

process.env.TDA_GCAL_LOCAL_ONLY = "1";

import test from "node:test";
import assert from "node:assert/strict";
import {
  loadModule,
  backupLocalDatabases,
  restoreLocalDatabases,
} from "./test-helper.mjs";

test.before(() => {
  backupLocalDatabases();
});

test.after(() => {
  restoreLocalDatabases();
});

test("1. Cifratura AES-256-GCM del Vault Cloud e rifiuto manomissioni", async (t) => {
  const { encryptVaultJson, decryptVaultJson } = loadModule("src/lib/gcalCloudStore.ts");

  await t.test("Cifra e decifra correttamente credenziali OAuth senza esporle in chiaro", () => {
    const payload = {
      connected: true,
      email: "segreteriatda@gmail.com",
      refresh_token: "1//0gTEST_SECRET_REFRESH_TOKEN",
      webhook_token: "wh_secret_999",
    };
    const envelope = encryptVaultJson(payload);
    assert.equal(envelope.v, 1);
    assert.equal(envelope.alg, "aes-256-gcm");
    assert.ok(!JSON.stringify(envelope).includes("1//0gTEST_SECRET_REFRESH_TOKEN"));

    const restored = decryptVaultJson(envelope);
    assert.deepEqual(restored, payload);
  });

  await t.test("Rifiuta envelope manomesso (ciphertext o tag alterati)", () => {
    const envelope = encryptVaultJson({ secret: "tda-oauth-token" });
    const tamperedCt = {
      ...envelope,
      ct: Buffer.from("tampered-ciphertext-bytes").toString("base64"),
    };
    assert.throws(() => decryptVaultJson(tamperedCt));

    const tamperedTag = {
      ...envelope,
      tag: Buffer.alloc(16, 1).toString("base64"),
    };
    assert.throws(() => decryptVaultJson(tamperedTag));
  });
});

test("2. Parsing completo della nomenclatura Google Calendar TDA & Villa Pagodina", async (t) => {
  const { parseGCalEvent } = loadModule("src/lib/calendarSyncEngine.ts");

  await t.test("Conferma senza acconto con '?' (data certa) vs vera 'Scadenza opzione'", () => {
    const opt1 = parseGCalEvent({
      summary: "? Esposito Ciro - 333 1248901",
      start: "2027-06-12T12:30:00",
      gcal_id: "g-opt-1",
    });
    assert.equal(opt1.is_verbal_confirmation, true);
    assert.equal(opt1.is_unpaid_confirmation, true);
    assert.equal(opt1.is_option_deadline, false);
    assert.equal(opt1.event_kind, "evento");
    assert.equal(opt1.client_telefono, "333 1248901");

    const opt2 = parseGCalEvent({
      summary: "Scadenza opzione Russo & Elena - elena@example.com",
      start: "2027-07-03",
      gcal_id: "g-opt-2",
    });
    assert.equal(opt2.is_option_deadline, true);
    assert.equal(opt2.is_verbal_confirmation, false);
    assert.equal(opt2.is_unpaid_confirmation, false);
    assert.equal(opt2.event_kind, "opzione");
    assert.equal(opt2.client_email, "elena@example.com");
  });

  await t.test("Appuntamento / Visita classificato come appuntamento (non blocca slot)", () => {
    const visit = parseGCalEvent({
      summary: "Appuntamento Marco & Giulia - 081 7148768",
      start: "2027-04-10T11:00:00",
      attendees: [{ email: "segreteriatda@gmail.com" }, { email: "giulia.m@example.com" }],
      gcal_id: "g-visit-1",
    });
    assert.equal(visit.event_kind, "appuntamento");
    assert.equal(visit.is_verbal_confirmation, false);
    assert.equal(visit.client_telefono, "081 7148768");
    assert.equal(visit.client_email, "giulia.m@example.com");
  });

  await t.test("Spazi: Villa Pagodina, Sala Bianca, Sala Tufo, Evento in giardino e Amici", () => {
    const pagodina = parseGCalEvent({
      summary: "Compleanno 50 anni Rossi",
      start: "2027-05-15T20:00:00",
      calendarId: "pagodina@group.calendar.google.com",
      calendarName: "Villa Pagodina",
      calendarRole: "villa_pagodina",
    });
    assert.equal(pagodina.location, "villa_pagodina");
    assert.equal(pagodina.tipo_evento, "villa_pagodina");

    const giardino = parseGCalEvent({
      summary: "Evento in giardino Laurea Conti - 347 9988112",
      start: "2027-05-20T18:30:00",
    });
    assert.equal(giardino.location, "giardino");
    assert.equal(giardino.event_kind, "evento");

    const tufo = parseGCalEvent({
      summary: "Matrimonio Bianchi (Sala Tufo)",
      start: "2027-06-20T12:30:00",
    });
    assert.equal(tufo.location, "sala_tufo");
    assert.equal(tufo.tipo_evento, "wedding");

    const bianca = parseGCalEvent({
      summary: "Comunione De Rosa (Sala Bianca)",
      start: "2027-05-25T13:00:00",
    });
    assert.equal(bianca.location, "sala_bianca");

    const amici = parseGCalEvent({
      summary: "Festa Amici Marco - 338 5544332",
      start: "2027-08-12T20:00:00",
    });
    assert.equal(amici.is_amici, true);
    assert.equal(amici.event_kind, "amici");
  });
});

test("3. Riconciliazione bidirezionale: anti-loop, update da GCal, promozione CRM e anomalie", async (t) => {
  const { reconcileInboundGCalItems } = loadModule("src/lib/calendarSyncEngine.ts");

  await t.test("Anti-loop e inbound update: evento TDA modificato su GCal non duplica e segnala update", () => {
    const state = {
      version: 1,
      updatedAt: "2026-12-01T10:00:00Z",
      events: [],
      clients: [],
      syncLinks: {
        "option:opt-100": {
          entityType: "option",
          entityId: "opt-100",
          calendarId: "primary",
          gcalEventId: "gcal-linked-100",
          lastHash: "abc123",
          lastSyncedAt: "2026-12-01T10:00:00Z",
          summary: "? Opzione Luca & Sara - 333 1112233",
          start: "2027-07-10T12:00:00+01:00",
        },
      },
      anomalies: [],
    };

    const items = [
      {
        id: "gcal-linked-100",
        summary: "Opzione Luca & Sara - 333 1112233",
        start: { dateTime: "2027-07-17T12:00:00+02:00" },
        end: { dateTime: "2027-07-17T19:00:00+02:00" },
        calendarId: "primary",
        extendedProperties: {
          private: {
            tdaSource: "ecosistema-tda",
            tdaEntityType: "option",
            tdaEntityId: "opt-100",
          },
        },
      },
    ];

    const res = reconcileInboundGCalItems({
      items,
      currentState: state,
      localClients: [],
      localQuotes: [{ id: "opt-100", data_evento: "2027-07-10" }],
      localAppointments: [],
      syncedCalendarIds: ["primary"],
      now: new Date("2026-12-07T10:00:00Z"),
    });

    assert.equal(res.nativeEventsCount, 0, "Evento generato dal gestionale non deve essere duplicato");
    assert.equal(res.linkedUpdates.length, 1);
    assert.equal(res.linkedUpdates[0].entityId, "opt-100");
    assert.equal(res.linkedUpdates[0].newStart?.slice(0, 10), "2027-07-17");
    assert.equal(res.linkedUpdates[0].questionRemoved, true);
    assert.equal(res.newAnomalies.length, 0);
  });

  await t.test("Promozione CRM da Senza acconto (?) / Opzione GCal a Evento Confermato GCal + persistenza anagrafica", () => {
    const initialClient = {
      id: "cli-gcal-1",
      nome: "Chiara",
      cognome: "Moretti",
      telefono: "339 7654321",
      email: "",
      tags: ["Import GCal", "Opzione GCal", "Senza acconto (?)", "laterradegliaranci"],
    };

    // Passo 1: evento GCal senza '?' (confermato dalla segreteria)
    const step1 = reconcileInboundGCalItems({
      items: [
        {
          id: "gcal-native-77",
          summary: "Matrimonio Chiara Moretti - 339 7654321",
          description: "chiara.moretti@example.com",
          start: { dateTime: "2027-09-18T12:30:00+02:00" },
          end: { dateTime: "2027-09-18T20:00:00+02:00" },
          calendarId: "primary",
        },
      ],
      currentState: {
        version: 1,
        updatedAt: "2026-12-01T10:00:00Z",
        events: [],
        clients: [initialClient],
        syncLinks: {},
        anomalies: [],
      },
      localClients: [initialClient],
      syncedCalendarIds: ["primary"],
      now: new Date("2026-12-07T10:00:00Z"),
    });

    const promotedClient = step1.mergedClients.find((c) => c.id === "cli-gcal-1");
    assert.ok(promotedClient);
    assert.equal(promotedClient.email, "chiara.moretti@example.com");
    assert.ok(!promotedClient.tags.includes("Opzione GCal"));
    assert.ok(!promotedClient.tags.includes("Senza acconto (?)"));
    assert.ok(promotedClient.tags.includes("Evento Confermato GCal"));

    // Passo 2: l'evento nativo viene poi cancellato da Google Calendar -> evento sparisce, anagrafica resta!
    const step2 = reconcileInboundGCalItems({
      items: [],
      currentState: step1.nextState,
      localClients: step1.mergedClients,
      syncedCalendarIds: ["primary"],
      now: new Date("2026-12-07T11:00:00Z"),
    });

    assert.equal(step2.nativeEventsCount, 0);
    assert.ok(step2.mergedClients.some((c) => c.id === "cli-gcal-1"));
  });

  await t.test("Rilevazione anomalia deleted_on_gcal se un evento gestionale sparisce da Google Calendar", () => {
    const state = {
      version: 1,
      updatedAt: "2026-12-01T10:00:00Z",
      events: [],
      clients: [],
      syncLinks: {
        "contract:ctr-555": {
          entityType: "contract",
          entityId: "ctr-555",
          calendarId: "primary",
          gcalEventId: "gcal-ctr-555",
          lastHash: "xyz",
          lastSyncedAt: "2026-12-01T10:00:00Z",
          summary: "Matrimonio Verdi - 340 0001122",
          start: "2027-08-22T12:00:00+02:00",
        },
      },
      anomalies: [],
    };

    const res = reconcileInboundGCalItems({
      items: [],
      currentState: state,
      localClients: [],
      localQuotes: [{ id: "ctr-555", status: "firmato", data_evento: "2027-08-22" }],
      localAppointments: [],
      syncedCalendarIds: ["primary"],
      now: new Date("2026-12-07T10:00:00Z"),
    });

    assert.equal(res.newAnomalies.length, 1);
    assert.equal(res.newAnomalies[0].reason, "deleted_on_gcal");
    assert.equal(res.newAnomalies[0].entityId, "ctr-555");
  });
});
