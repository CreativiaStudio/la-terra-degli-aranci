/**
 * tests/09_gcal_smart_parser.test.mjs
 *
 * Verifica il motore intelligente di parsing Google Calendar e l'integrità
 * relazionale 1-a-N Cliente (ID univoco) <-> Eventi/Appuntamenti (ID separati):
 * 1. Pulizia nomi da titoli liberi (date, turni, sale, causali, telefoni, codici contratto)
 * 2. Estrazione da booking widget Google ("Prenotato da" HTML)
 * 3. Fallback pulito "Cliente da definire" + isolamento anonimi non correlati
 * 4. Riconciliazione multi-evento sullo stesso client_id + upgrade retroattivo nome (Passaggio 2)
 * 5. Isolamento note interne staff (BNI, No simona, dentista) senza inquinare il CRM
 * 6. Codici leggibili univoci Cliente (CLI-...) ed Evento (TDA-26.27 / EV-...)
 */

process.env.TDA_GCAL_LOCAL_ONLY = "1";

import test from "node:test";
import assert from "node:assert/strict";
import { loadModule } from "./test-helper.mjs";

test("1. Pulizia nomi, estrazione sottotipi, telefoni internazionali e codici univoci", async (t) => {
  const {
    parseSmartGCalEvent,
    formatEventCode,
    formatClientCode,
    DEFAULT_UNKNOWN_CLIENT_NAME,
  } = loadModule("src/lib/gcalSmartParser.ts");

  await t.test("Caso esplicito Mario: 'Scadenza opzione 12.12.26 sera battesimo Lorena 3318264110'", () => {
    const res = parseSmartGCalEvent({
      summary: "Scadenza opzione 12.12.26 sera battesimo Lorena 3318264110",
      start: "2026-09-22",
      calendarName: "Segreteria",
    });
    assert.equal(res.client_display_name, "Lorena");
    assert.equal(res.client_nome, "Lorena");
    assert.equal(res.client_cognome, "");
    assert.equal(res.event_kind, "opzione");
    assert.equal(res.is_option_deadline, true);
    assert.equal(res.sotto_tipo_evento, "Battesimo");
    assert.equal(res.client_telefono, "3318264110");
  });

  await t.test("Booking widget HTML: estrae nome pulito da 'Prenotato da' invece di 'a La Terra degli Aranci.'", () => {
    const res = parseSmartGCalEvent({
      summary: "Appuntamento a La Terra degli Aranci.  (giuliana biscardi )",
      description:
        "<b>Prenotato da</b> giuliana biscardi jbiscardi@libero.it 3755512814 <br><b>Tipologia di evento</b> Matrimonio",
      start: "2026-11-07T16:00:00+01:00",
    });
    assert.equal(res.event_kind, "appuntamento");
    assert.equal(res.tipo_evento, "wedding");
    assert.equal(res.sotto_tipo_evento, "Matrimonio");
    assert.equal(res.client_nome, "Giuliana");
    assert.equal(res.client_cognome, "Biscardi");
    assert.equal(res.client_email, "jbiscardi@libero.it");
    assert.equal(res.client_telefono, "3755512814");
    assert.equal(res.name_quality, 100);
  });

  await t.test("Preserva cognomi composti italiani (Di Palo, La Palombara), coppie e codici contratto", () => {
    const diPalo = parseSmartGCalEvent({
      summary: "Comunione Di Palo 3335659750 (acc Anto)",
      start: "2027-06-06T19:30:00",
      calendarRole: "villa_pagodina",
    });
    assert.equal(diPalo.client_display_name, "Di Palo");
    assert.equal(diPalo.sotto_tipo_evento, "Comunione");
    assert.equal(diPalo.location, "villa_pagodina");

    const couple = parseSmartGCalEvent({
      summary: "Ricevimento prenotato Veronica Piscopo 3355738968 e Francesco 20.27Cilio 20.27",
      start: "2027-05-26T13:30:00",
    });
    assert.equal(couple.event_kind, "evento");
    assert.equal(couple.tipo_evento, "wedding");
    assert.equal(couple.sotto_tipo_evento, "Matrimonio");
    assert.equal(couple.client_display_name, "Veronica Piscopo & Francesco Cilio");
    assert.equal(couple.client_nome, "Veronica");
    assert.equal(couple.client_cognome, "Piscopo");
    assert.equal(couple.client_partner, "Francesco Cilio");
    assert.equal(couple.contract_code, "20.27");

    const elisa = parseSmartGCalEvent({
      summary: "Ricevimento prenotato Elisa Buffone 3400828153 26.27",
      start: "2027-06-06T10:00:00",
    });
    assert.equal(elisa.client_display_name, "Elisa Buffone");
    assert.equal(elisa.client_telefono, "3400828153");
    assert.equal(elisa.contract_code, "26.27");
  });

  await t.test("Fallback 'Cliente da definire' quando manca il nome + codici evento/cliente univoci", () => {
    const anon = parseSmartGCalEvent({
      summary: "App matr 3481171297",
      start: "2026-12-06T12:00:00",
    });
    assert.equal(anon.event_kind, "appuntamento");
    assert.equal(anon.client_nome, DEFAULT_UNKNOWN_CLIENT_NAME);
    assert.equal(anon.is_anonymous_fallback, true);
    assert.equal(anon.client_telefono, "3481171297");

    assert.equal(formatEventCode("gcal-ev-6i9duf80ssm7krrj", "26.27"), "TDA-26.27");
    assert.equal(formatEventCode("gcal-ev-6i9duf80ssm7krrj"), "EV-6I9DUF80");
    assert.equal(formatEventCode("gcal-appt-abc12345xyz"), "APP-ABC12345");
    assert.equal(formatClientCode("2b8b39e3-3a4b-4562-850a-507ee89c2647"), "CLI-2B8B39E3");
  });
  await t.test("Estrazione intelligente da email SOLO ad alta certezza (rifiuta generiche e nickname ambigui)", () => {
    const { extractNameFromEmail, parseSmartGCalEvent } = loadModule("src/lib/gcalSmartParser.ts");

    assert.equal(extractNameFromEmail("erika.rampini@yahoo.it")?.displayName, "Erika Rampini");
    assert.equal(extractNameFromEmail("paolabiancospino96@gmail.com")?.displayName, "Paola Biancospino");
    assert.equal(extractNameFromEmail("iovanegelsomina@gmail.com")?.displayName, "Gelsomina Iovane");
    assert.equal(extractNameFromEmail("silviagrieco02@gmail.com")?.displayName, "Silvia Grieco");
    assert.equal(extractNameFromEmail("alice.bellinilucini@aciblueteam.it")?.displayName, "Alice Bellinilucini");
    assert.equal(extractNameFromEmail("c.rastelli@medical-net.it")?.displayName, "C. Rastelli");

    // Rifiuta email generiche o nickname non riconducibili con certezza a nome/cognome
    assert.equal(extractNameFromEmail("info@azienda.it"), null);
    assert.equal(extractNameFromEmail("segreteria@location.it"), null);
    assert.equal(extractNameFromEmail("lazlo0708@gmail.com"), null);
    assert.equal(extractNameFromEmail("kmemccabe@gmail.com"), null);

    // Integrazione su evento senza nome nel titolo ma con email riconoscibile
    const evSilvia = parseSmartGCalEvent({
      summary: "Ricevimento prenotato 3318765054 silviagrieco02@gmail.com 40.27",
      start: "2027-06-25T10:00:00",
    });
    assert.equal(evSilvia.client_display_name, "Silvia Grieco");
    assert.equal(evSilvia.name_source, "email");
    assert.equal(evSilvia.is_anonymous_fallback, false);

    // Integrazione su evento con nickname email non sicuro -> resta "Cliente da definire"
    const evLazlo = parseSmartGCalEvent({
      summary: "App matr lazlo0708@gmail.com",
      start: "2026-10-03T12:00:00",
    });
    assert.equal(evLazlo.client_display_name, "Cliente da definire");
    assert.equal(evLazlo.name_source, "fallback");
  });
});

test("2. Riconciliazione relazionale 1-a-N Cliente <-> Eventi (ID indipendenti + Passaggio 2 + Zero note interne)", () => {
  const { reconcileInboundGCalItems } = loadModule("src/lib/calendarSyncEngine.ts");

  const items = [
    // Evento 1 senza nome per Laura Zullo (solo telefono)
    {
      id: "ev-laura-app",
      summary: "App matr 3405123208",
      start: { dateTime: "2026-11-05T12:00:00+01:00" },
      end: { dateTime: "2026-11-05T13:00:00+01:00" },
      calendarId: "primary",
      calendarName: "Segreteria",
    },
    // Evento 2 successivo: matrimonio prenotato con nome completo Laura Zullo e stesso telefono
    {
      id: "ev-laura-wedding",
      summary: "Ricevimento prenotato Laura Zullo +39 340 512 3208 45.27",
      start: { dateTime: "2027-10-06T10:00:00+02:00" },
      end: { dateTime: "2027-10-06T19:00:00+02:00" },
      calendarId: "primary",
      calendarName: "Segreteria",
    },
    // Due eventi completamente anonimi senza contatti: NON devono mai fondersi sullo stesso client_id
    {
      id: "ev-anon-1",
      summary: "App. def. 1 ott",
      start: { dateTime: "2026-09-30T12:00:00+02:00" },
      end: { dateTime: "2026-09-30T12:30:00+02:00" },
      calendarId: "primary",
    },
    {
      id: "ev-anon-2",
      summary: "App. def. 14 novembre",
      start: { dateTime: "2026-10-27T16:15:00+01:00" },
      end: { dateTime: "2026-10-27T16:45:00+01:00" },
      calendarId: "primary",
    },
    // Due eventi per Mathilde con prefisso internazionale diverso (0033 vs +33): devono unirsi sullo stesso client_id
    {
      id: "ev-mathilde-app",
      summary: "Appuntamento a La Terra degli Aranci.  (Mathilde André)",
      description: "<b>Prenotato da</b> Mathilde André math.andre.56@gmail.com 0033662849336",
      start: { dateTime: "2026-09-13T11:00:00+02:00" },
      end: { dateTime: "2026-09-13T12:00:00+02:00" },
      calendarId: "primary",
    },
    {
      id: "ev-mathilde-wed",
      summary: "Ricevimento prenotato Mathilde Andre e Luigi Guida +33662849336",
      start: { dateTime: "2028-06-03T10:00:00+02:00" },
      end: { dateTime: "2028-06-03T19:00:00+02:00" },
      calendarId: "primary",
    },
    // Promemoria interni dello staff: NON devono creare clienti CRM
    {
      id: "ev-bni",
      summary: "X Bni",
      start: { dateTime: "2026-11-18T10:00:00+01:00" },
      end: { dateTime: "2026-11-18T11:00:00+01:00" },
      calendarId: "primary",
    },
    {
      id: "ev-macchina",
      summary: "Metti macchina in carica",
      start: { dateTime: "2026-10-25T01:00:00+02:00" },
      end: { dateTime: "2026-10-25T02:00:00+02:00" },
      calendarId: "primary",
    },
  ];

  const res = reconcileInboundGCalItems({
    items,
    currentState: { version: 1, updatedAt: "", events: [], clients: [], syncLinks: {}, anomalies: [] },
    localClients: [],
    syncedCalendarIds: ["primary"],
    now: new Date("2026-12-12T10:00:00Z"),
  });

  const byGcalId = new Map(res.nextState.events.map((e) => [e.gcal_id, e]));

  // Laura Zullo: 1 solo client_id condiviso, 2 event_id distinti, e anche il primo appuntamento anonimo eredita "Laura Zullo"
  const lauraApp = byGcalId.get("ev-laura-app");
  const lauraWed = byGcalId.get("ev-laura-wedding");
  assert.ok(lauraApp && lauraWed);
  assert.notEqual(lauraApp.id, lauraWed.id);
  assert.equal(lauraApp.client_id, lauraWed.client_id);
  assert.equal(lauraApp.client_nome, "Laura Zullo");
  assert.equal(lauraWed.client_nome, "Laura Zullo");
  assert.equal(lauraApp.event_kind, "appuntamento");
  assert.equal(lauraWed.event_kind, "evento");

  // Anonimi senza contatti: client_id distinti e nome "Cliente da definire"
  const anon1 = byGcalId.get("ev-anon-1");
  const anon2 = byGcalId.get("ev-anon-2");
  assert.notEqual(anon1.client_id, anon2.client_id);
  assert.equal(anon1.client_nome, "Cliente da definire");
  assert.equal(anon2.client_nome, "Cliente da definire");

  // Mathilde (0033 vs +33): stesso client_id
  const mApp = byGcalId.get("ev-mathilde-app");
  const mWed = byGcalId.get("ev-mathilde-wed");
  assert.equal(mApp.client_id, mWed.client_id);

  // Note interne: event_kind="interno", zero client_id, zero clienti CRM creati
  const bni = byGcalId.get("ev-bni");
  const macchina = byGcalId.get("ev-macchina");
  assert.equal(bni.event_kind, "interno");
  assert.equal(bni.client_id, undefined);
  assert.equal(macchina.event_kind, "interno");
  assert.equal(macchina.client_id, undefined);

  // Totale clienti CRM: Laura Zullo + Mathilde + anon1 + anon2 = 4 (zero BNI/macchina!)
  assert.equal(res.mergedClients.length, 4);
});
