/**
 * tests/32_calendar_sigle_scheda_unica_and_private_filter.test.mjs
 *
 * Collaudo completo modifiche Call 23/12/2026 sul Calendario TDA:
 *  1. Sigle deterministiche nuove (SBC, STC, SBP, STP) + retrocompatibilità totale espressioni storiche
 *     (Sala Bianca, Sala Tufo, (ST sera), (SB sera), VP, Pagodina, Semiesclusiva, Esclusiva/tutta la struttura)
 *  2. Simbolo `X` (conteggio/ripartizioni chiuse): formato 2024-2026 (`X ...`) e storico 2023 (`... X`)
 *  3. Pulizia nomi senza residui `SBC`/`SBP`/`STC`/`STP`/`SB`/`ST`/`ore`/`X` finale
 *  4. Filtro eventi privati/grigi di Roberto (es. Dec 2 `Visite mediche ore 9,00`, `X Bni`, `Energy flows`)
 *     senza MAI rimuovere eventi cliente reali (`Sala Tufo riunione condominio con aperitivo`, `Dott.ssa Salerno-Sicoli`)
 *  5. Payload Scadenza Opzione `optionGuard.ts` (`Scadenza opzione <Nome> (<data>) <sigla>`, zero telefono nel titolo)
 *  6. Server action `saveCalendarSchedaUnicaAction`: auth Admin & Segreteria, blocco anonimi, persistenza 14 campi,
 *     aggiornamento cliente CRM e zero chiamate Google Calendar
 *  7. Verifiche statiche UI `CalendarioClient.tsx` & Brand Vault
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

const parser = loadModule("src/lib/gcalSmartParser.ts");
const optionGuard = loadModule("src/lib/optionGuard.ts");
const clientJourney = loadModule("src/lib/clientJourneyHelper.ts");
const calActions = loadModule("src/app/admin/calendario/calendarioActions.ts");
const gcalCloud = loadModule("src/lib/gcalCloudStore.ts");
const localDb = loadModule("src/lib/localDb.ts");
const { SESSION_COOKIE_NAME, signSessionToken } = loadModule("src/lib/session.ts");

async function setStaffCookie(role, displayName) {
  testCookieJar.clear();
  const tok = await signSessionToken({
    username: `${role}-test`,
    role,
    displayName,
    defaultRedirect: role === "segreteria" ? "/segreteria" : "/admin/calendario",
  });
  testCookieJar.set(SESSION_COOKIE_NAME, tok);
}

test("Suite 32 — Sigle deterministiche, simbolo X, filtro eventi privati e Scheda Unica editabile", async (t) => {
  await t.test("1. Nuove sigle SBC/SBP/STC/STP + retrocompatibilità totale espressioni storiche", () => {
    const cases = [
      { summary: "SBC Evento Rossi", expectedSigla: "SBC", expectedLoc: "sala_bianca", expectedTurno: "cena" },
      { summary: "SBP Battesimo Bianchi", expectedSigla: "SBP", expectedLoc: "sala_bianca", expectedTurno: "pranzo" },
      { summary: "STC Compleanno Verdi", expectedSigla: "STC", expectedLoc: "sala_tufo", expectedTurno: "cena" },
      { summary: "STP Comunione Esposito", expectedSigla: "STP", expectedLoc: "sala_tufo", expectedTurno: "pranzo" },
      {
        summary: "X Sala Bianca Evento Aziendale Tim Motorola   fzitani@pardforce.com",
        start: "2026-12-16T19:45:00+01:00",
        expectedSigla: "SBC",
        expectedLoc: "sala_bianca",
        expectedX: true,
      },
      {
        summary: "X Sala Bianca Evento aziendale Iniziativa Marco Messina 3381615998",
        start: "2026-12-16T12:00:00+01:00",
        expectedSigla: "SBP",
        expectedLoc: "sala_bianca",
        expectedX: true,
      },
      {
        summary: "? Sala Tufo Cena Roberti",
        start: "2026-12-24T19:00:00+01:00",
        expectedSigla: "STC",
        expectedLoc: "sala_tufo",
        expectedX: false,
        expectedQ: true,
      },
      {
        summary: "Sala Tufo matr semiesclusiva 3683815609 93.26",
        start: "2026-12-17T13:00:00+01:00",
        expectedSigla: "STP",
        expectedLoc: "sala_tufo",
        expectedSemi: true,
        expectedFull: false,
      },
      {
        summary: "X Ricevimento prenotato semiesclusiva Maria Coraci",
        start: "2026-04-12T13:00:00+02:00",
        expectedSigla: "SEMI",
        expectedLoc: "laterradegliaranci",
        expectedSemi: true,
        expectedFull: false,
        expectedX: true,
      },
      {
        summary: "X Ricevimento prenotato Fiorella Billanova e Vincenzo Gallo 3348006626 3458383169 77.26",
        start: "2026-12-06T12:30:00+01:00",
        expectedSigla: "ESCL",
        expectedLoc: "laterradegliaranci",
        expectedFull: true,
        expectedX: true,
      },
      {
        summary: "Evento tutta la struttura Azienda Beta",
        start: "2026-11-10T10:00:00+01:00",
        expectedSigla: "ESCL",
        expectedLoc: "laterradegliaranci",
        expectedFull: true,
      },
      {
        summary: "Scadenza 16.12.26 (ST sera) e 17.12.26 (SB sera) c.rastelli@medical-net.it",
        location: "sala_tufo",
        is_option_deadline: true,
        expectedSigla: "STC",
        expectedLoc: "sala_tufo",
      },
      {
        summary: "VP Comunione Di Palo 3335659750",
        start: "2027-06-06T19:30:00+02:00",
        expectedSigla: "VP",
        expectedLoc: "villa_pagodina",
      },
      {
        summary: "Evento in giardino Conti",
        start: "2026-06-14T18:00:00+02:00",
        expectedSigla: "GIARD",
        expectedLoc: "giardino",
      },
      {
        summary: "SB Cena Test Bare Upper",
        start: "2026-10-10T20:00:00+02:00",
        expectedSigla: "SBC",
        expectedLoc: "sala_bianca",
      },
      {
        summary: "S.T. Pranzo Test Dotted",
        start: "2026-10-11T13:00:00+02:00",
        expectedSigla: "STP",
        expectedLoc: "sala_tufo",
      },
    ];

    for (const c of cases) {
      const badge = parser.resolveHallAndCoverageBadge(c);
      assert.equal(badge.sigla, c.expectedSigla, `Sigla errata per: ${c.summary}`);
      assert.equal(badge.location, c.expectedLoc, `Location errata per: ${c.summary}`);
      if (c.expectedTurno) assert.equal(badge.turnoHint, c.expectedTurno, `Turno errato per: ${c.summary}`);
      if (typeof c.expectedSemi === "boolean") assert.equal(badge.isSemiExclusive, c.expectedSemi, `Semi errato per: ${c.summary}`);
      if (typeof c.expectedFull === "boolean") assert.equal(badge.isFullLocation, c.expectedFull, `Full errato per: ${c.summary}`);
      if (typeof c.expectedX === "boolean") assert.equal(parser.isConteggioChiusoEvent(c), c.expectedX, `Flag X errato per: ${c.summary}`);
      if (typeof c.expectedQ === "boolean") assert.equal(parser.isQuestionMarkUnpaidEvent(c), c.expectedQ, `Flag ? errato per: ${c.summary}`);
    }
  });

  await t.test("2. Simbolo storico 2023 (X finale) + pulizia nomi (zero residui 'Ore', 'SBC', 'X')", () => {
    const trailing2023 = parser.parseSmartGCalEvent({
      summary: "Evento Stefania Artista X",
      start: "2023-06-15T20:00:00+02:00",
    });
    assert.equal(trailing2023.is_conteggio_chiuso, true);
    assert.equal(trailing2023.client_display_name, "Stefania Artista");

    const xavier = parser.isConteggioChiusoEvent({
      summary: "Battesimo Xavier Rossi",
      event_kind: "evento",
    });
    assert.equal(xavier, false, "La lettera X dentro un nome non deve attivare il badge X");

    const bratti = parser.parseSmartGCalEvent({
      summary: "Scadenza opzione Salvatore Bratti 9.05.27 ore 20.00 3332448302 0815798195",
      start: "2027-01-11",
    });
    assert.equal(bratti.client_display_name, "Salvatore Bratti");
    assert.equal(bratti.is_option_deadline, true);
    assert.equal(
      clientJourney.extractTargetDateFromDeadlineSummary(
        "Scadenza optione Perricone 17/06/2027 - 3384328490",
        "2026-12-02"
      ),
      "2027-06-17"
    );

    const sbcClean = parser.parseSmartGCalEvent({
      summary: "X SBC Battesimo Ferri 3331122334",
      start: "2027-02-14T20:00:00+01:00",
    });
    assert.equal(sbcClean.hall_sigla, "SBC");
    assert.equal(sbcClean.turno_hint, "cena");
    assert.equal(sbcClean.location, "sala_bianca");
    assert.equal(sbcClean.is_conteggio_chiuso, true);
    assert.equal(sbcClean.client_display_name, "Ferri");
  });

  await t.test("3. Esclusione eventi privati/grigi di Roberto senza falsi positivi sugli eventi cliente", () => {
    const privateSamples = [
      { summary: "Visite mediche ore 9,00", event_kind: "interno" },
      { summary: "Visite mediche ore 9,00", event_kind: "evento" },
      { summary: "X Bni", event_kind: "interno" },
      { summary: "X Bni", event_kind: "appuntamento" },
      { summary: "Energy flows where attention goes", event_kind: "evento" },
      { summary: "? Riunione condominio", event_kind: "evento" },
      { summary: "X Riunione di cond", event_kind: "interno" },
      { summary: "Chiusura segreteria", event_kind: "evento" },
      { summary: "Prove Stefania", event_kind: "evento" },
      { summary: "Metti macchina in carica", event_kind: "evento" },
      { summary: "App. Dentista", event_kind: "appuntamento" },
      { summary: "No simona", event_kind: "evento" },
      { summary: "Rosaria assente", event_kind: "evento" },
    ];
    for (const s of privateSamples) {
      assert.equal(
        parser.isPrivateOrPersonalGCalEvent(s),
        true,
        `Dovrebbe essere escluso come privato/interno: ${s.summary}`
      );
    }
    assert.equal(
      parser.isConteggioChiusoEvent({ summary: "X Bni", event_kind: "appuntamento" }),
      false,
      "X Bni non deve mai attivare il conteggio chiuso"
    );

    const protectedRealEvents = [
      { summary: "Sala Tufo riunione condominio con aperitivo", event_kind: "evento" },
      { summary: "Riunione condominio Musto con aperitivo per 9 pax", event_kind: "evento" },
      { summary: "18mo compl. Sala Bianca notaio Simonetti (p.co Matarazzo) 3464754746", event_kind: "evento" },
      { summary: "Sala Bianca Compleanno Dott.ssa Salerno-Sicoli 3391166709 3389045721", event_kind: "evento" },
      { summary: "X Ricevimento prenotato Francesca Annunziata 3933057625 78.26", event_kind: "evento", contract_code: "78.26" },
      { summary: "Scadenza optione Perricone 17/06/2027 - 3384328490", event_kind: "opzione", is_option_deadline: true },
    ];
    for (const e of protectedRealEvents) {
      assert.equal(
        parser.isPrivateOrPersonalGCalEvent(e),
        false,
        `Evento cliente reale NON deve mai essere escluso: ${e.summary}`
      );
    }
  });

  await t.test("4. Payload optionGuard: Scadenza opzione <Nome> (<data>) <sigla>, telefono solo in description", () => {
    const { deadlinePayload } = optionGuard.buildOptionGCalPairPayloads({
      optionId: "opt-test-32",
      clientName: "Turrini",
      telefono: "3331122334",
      targetEventDate: "2027-02-06",
      expiryDate: "2026-12-30",
      turno: "cena",
      formula: "sala_bianca",
    });
    assert.equal(deadlinePayload.summary, "Scadenza opzione Turrini (06/02/2027) SBC");
    assert.equal(deadlinePayload.summary.includes("3331122334"), false, "Telefono fuori dal titolo sintetico");
    assert.ok(deadlinePayload.description.includes("3331122334"), "Telefono cliccabile nella description");
  });

  await t.test("5. saveCalendarSchedaUnicaAction: auth, persistenza 14 campi, zero chiamate GCal", async () => {
    const backup = backupLocalDatabases();
    mockR2.reset();
    const prevEnv = {
      TDA_LOCAL_ONLY: process.env.TDA_LOCAL_ONLY,
      TDA_GCAL_LOCAL_ONLY: process.env.TDA_GCAL_LOCAL_ONLY,
      NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
      SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
    };
    const origFetch = globalThis.fetch;
    let gcalFetchCount = 0;
    globalThis.fetch = async (url, init) => {
      if (String(url).includes("googleapis.com")) gcalFetchCount += 1;
      return origFetch(url, init);
    };

    try {
      process.env.TDA_LOCAL_ONLY = "1";
      process.env.TDA_GCAL_LOCAL_ONLY = "1";
      delete process.env.NEXT_PUBLIC_SUPABASE_URL;
      delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      await gcalCloud.saveGCalSyncStateCloud({
        version: 1,
        events: [],
        clients: [],
        syncLinks: {},
        anomalies: [],
        manualOverrides: {},
      });

      // Utente anonimo -> bloccato
      testCookieJar.clear();
      const unauth = await calActions.saveCalendarSchedaUnicaAction({
        eventId: "gcal-abc123",
        gcalId: "abc123",
        scheda: { nome: "Mario" },
      });
      assert.equal(unauth.success, false);

      // Segreteria (Simona) -> autorizzata a compilare la Scheda Unica
      await setStaffCookie("segreteria", "Simona");
      const segRes = await calActions.saveCalendarSchedaUnicaAction({
        eventId: "gcal-evtest32",
        gcalId: "evtest32",
        isVisita: true,
        scheda: {
          nome: "Erica",
          cognome: "Rampini",
          partner: "Marco Verdi",
          email: "erica@esempio.it",
          telefono: "3339988776",
          tipoEvento: "wedding",
          sottoTipoEvento: "Matrimonio",
          dataEvento: "2027-09-18",
          periodoIndicativo: "Settembre 2027",
          adulti: 110,
          bambini: 12,
          preferenzaSalaTurno: "esclusiva",
          stile: "Botanico Chic",
          ritoInVilla: "si",
          tipoCliente: "privato",
          noteLibere: "Desiderano mago per bimbi",
          esitoVisita: "rimandato_hot",
          referenteInterno: "Simona",
          questionarioNote: "Interessati a taglio torta in terrazza",
          consensoEcosistema: true,
        },
      });
      assert.equal(segRes.success, true, segRes.error);
      assert.equal(segRes.overrideKey, "gcal-ev-evtest32");
      assert.equal(segRes.scheda.adulti, 110);
      assert.equal(segRes.scheda.bambini, 12);
      assert.equal(segRes.scheda.esitoVisita, "rimandato_hot");
      assert.equal(segRes.scheda.referenteInterno, "Simona");
      assert.equal(gcalFetchCount, 0, "Zero scritture verso Google Calendar");

      const stateAfter = await gcalCloud.getGCalSyncStateCloud();
      assert.equal(stateAfter.manualOverrides["gcal-ev-evtest32"].schedaUnica.stile, "Botanico Chic");
      const st = localDb.getStore();
      const createdCli = st.clients.find((c) => c.id === segRes.clientId);
      assert.ok(createdCli, "Cliente CRM creato/aggiornato");
      assert.equal(createdCli.email, "erica@esempio.it");
      assert.equal(createdCli.partner, "Marco Verdi");

      // Validazione email non valida
      await setStaffCookie("admin", "Roberto Sola");
      const badEmail = await calActions.saveCalendarSchedaUnicaAction({
        eventId: "gcal-evtest32",
        gcalId: "evtest32",
        scheda: { email: "non-valida" },
      });
      assert.equal(badEmail.success, false);

      // Salvataggio Azienda (Agritalia): ragioneSociale valorizzata, zero Nome/Cognome persona
      const corpRes = await calActions.saveCalendarSchedaUnicaAction({
        eventId: "gcal-agritalia32",
        gcalId: "agritalia32",
        scheda: {
          tipoCliente: "azienda",
          ragioneSociale: "Agritalia",
          referenteAziendale: "Sabrina",
          nome: "",
          cognome: "",
          sottoTipoEvento: "Evento Aziendale",
          tipoEvento: "privato",
          telefono: "3331112233",
          esitoVisita: "confermato",
        },
      });
      assert.equal(corpRes.success, true, corpRes.error);
      assert.equal(corpRes.scheda.ragioneSociale, "Agritalia");
      assert.equal(corpRes.scheda.referenteAziendale, "Sabrina");
      const stCorp = localDb.getStore();
      const corpCli = stCorp.clients.find((c) => c.id === corpRes.clientId);
      assert.equal(corpCli.tipo_cliente, "azienda");
      assert.equal(corpCli.ragione_sociale, "Agritalia");
      assert.equal(corpCli.nome, "Agritalia");
      assert.equal(corpCli.cognome, "Sabrina");

      // Salvataggio Privato solo cognome (Roberti): NON deve forzare il cognome in nome
      const surnameRes = await calActions.saveCalendarSchedaUnicaAction({
        eventId: "gcal-roberti32",
        gcalId: "roberti32",
        scheda: {
          tipoCliente: "privato",
          nome: "",
          cognome: "Roberti",
          sottoTipoEvento: "Cena",
          tipoEvento: "privato",
          esitoVisita: "confermato",
        },
      });
      assert.equal(surnameRes.success, true, surnameRes.error);
      const stSur = localDb.getStore();
      const surCli = stSur.clients.find((c) => c.id === surnameRes.clientId);
      assert.equal(surCli.tipo_cliente, "privato");
      assert.equal(surCli.nome, "");
      assert.equal(surCli.cognome, "Roberti");
      assert.equal(gcalFetchCount, 0, "Zero scritture verso Google Calendar");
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

  await t.test("6. Classificatore identità italiana (cognomi singoli, composti, aziende, Famiglia/demo)", () => {
    const cases = [
      // Singoli cognomi italiani -> Cognome (Nome vuoto)
      { fullName: "Roberti", gcalRawSummary: "? Sala Tufo Cena Roberti", exp: { tipoCliente: "privato", nome: "", cognome: "Roberti" } },
      { fullName: "Moschini", gcalRawSummary: "Sala Bianca Cena Moschini", exp: { tipoCliente: "privato", nome: "", cognome: "Moschini" } },
      // Nomi propri certi -> Nome
      { fullName: "Lucia", exp: { tipoCliente: "privato", nome: "Lucia", cognome: "" } },
      { fullName: "Ilaria", exp: { tipoCliente: "privato", nome: "Ilaria", cognome: "" } },
      // Nome + Cognome/i
      { fullName: "Erica Rampini Borghese", exp: { tipoCliente: "privato", nome: "Erica", cognome: "Rampini Borghese" } },
      { fullName: "Maria Giulia", exp: { tipoCliente: "privato", nome: "Maria", cognome: "Giulia" } },
      // Cognomi composti e coppie di cognomi -> Cognome
      { fullName: "De Peppo", exp: { tipoCliente: "privato", nome: "", cognome: "De Peppo" } },
      { fullName: "Di Palo", exp: { tipoCliente: "privato", nome: "", cognome: "Di Palo" } },
      { fullName: "Borrelli Esposito", exp: { tipoCliente: "privato", nome: "", cognome: "Borrelli Esposito" } },
      { fullName: "Ciccarelli Arpaia", exp: { tipoCliente: "privato", nome: "", cognome: "Ciccarelli Arpaia" } },
      // Famiglia + evento + demo -> solo Cognome pulito
      { fullName: "Famiglia Ferretti — Battesimo Sara [DEMO]", sottoTipo: "Battesimo", exp: { tipoCliente: "privato", nome: "", cognome: "Ferretti" } },
      { fullName: "Famiglia Ferretti Battesimo Sara Demo", sottoTipo: "Battesimo", exp: { tipoCliente: "privato", nome: "", cognome: "Ferretti" } },
      { fullName: "Famiglia De Luca — Battesimo Leo [DEMO]", sottoTipo: "Battesimo", exp: { tipoCliente: "privato", nome: "", cognome: "De Luca" } },
      { fullName: "Famiglia Conti — Battesimo Emma [DEMO LIVE]", sottoTipo: "Battesimo", exp: { tipoCliente: "privato", nome: "", cognome: "Conti" } },
      // Aziende & Enti -> tipoCliente: "azienda", ragioneSociale
      { fullName: "Agritalia", sottoTipo: "Evento Aziendale", gcalRawSummary: "? Sala Bianca Agritalia", exp: { tipoCliente: "azienda", ragioneSociale: "Agritalia", referenteAziendale: "", nome: "", cognome: "" } },
      { fullName: "TIM Motorola", gcalRawSummary: "X Sala Bianca Evento Aziendale Tim Motorola", exp: { tipoCliente: "azienda", ragioneSociale: "TIM Motorola", nome: "", cognome: "" } },
      { fullName: "Cisalpina", gcalRawSummary: "Sala Bianca Cisalpina", exp: { tipoCliente: "azienda", ragioneSociale: "Cisalpina", nome: "", cognome: "" } },
      { fullName: "Progetto Acque", gcalRawSummary: "X Sala Bianca Progetto Acque (Sabrina)", exp: { tipoCliente: "azienda", ragioneSociale: "Progetto Acque", referenteAziendale: "Sabrina", nome: "", cognome: "" } },
      { fullName: "Napoli Woman", gcalRawSummary: "Sala Bianca Napoli Woman", exp: { tipoCliente: "azienda", ragioneSociale: "Napoli Woman", nome: "", cognome: "" } },
      { fullName: "Memodo srl", gcalRawSummary: "Evento Memodo srl", exp: { tipoCliente: "azienda", ragioneSociale: "Memodo srl", nome: "", cognome: "" } },
      { fullName: "Daniela Salvadori", gcalRawSummary: "Evento aziendale Daniela Salvadori (Partner-Graf Srl)", exp: { tipoCliente: "azienda", ragioneSociale: "Partner-Graf srl", referenteAziendale: "Daniela Salvadori", nome: "", cognome: "" } },
      { fullName: "Dott. Fabio Bellini [DEMO]", savedTipoCliente: "azienda", ragioneSocialeHint: "Studio Medico Bellini S.r.l.", exp: { tipoCliente: "azienda", ragioneSociale: "Studio Medico Bellini S.r.l.", referenteAziendale: "Dott. Fabio Bellini", nome: "", cognome: "" } },
      // Protezione matrimonio personale che contiene "Tim"
      { fullName: "Tim", sottoTipo: "Matrimonio", gcalRawSummary: "App conferma matr Tim 17 ottobre +491727379737", exp: { tipoCliente: "privato", nome: "Tim", cognome: "" } },
    ];

    for (const c of cases) {
      const got = parser.classifyClientIdentityForScheda(c);
      assert.equal(got.tipoCliente, c.exp.tipoCliente, `tipoCliente errato per ${c.fullName}`);
      if ("ragioneSociale" in c.exp) assert.equal(got.ragioneSociale, c.exp.ragioneSociale, `ragioneSociale errata per ${c.fullName}`);
      if ("referenteAziendale" in c.exp) assert.equal(got.referenteAziendale, c.exp.referenteAziendale, `referenteAziendale errato per ${c.fullName}`);
      if ("nome" in c.exp) assert.equal(got.nome, c.exp.nome, `nome errato per ${c.fullName}`);
      if ("cognome" in c.exp) assert.equal(got.cognome, c.exp.cognome, `cognome errato per ${c.fullName}`);
    }
  });

  await t.test("7. Verifiche statiche UI CalendarioClient, Legenda Viola/Sigle e Brand Vault", () => {
    const calSrc = fs.readFileSync(
      path.join(projectRoot, "src/app/admin/calendario/CalendarioClient.tsx"),
      "utf8"
    );
    const actionsSrc = fs.readFileSync(
      path.join(projectRoot, "src/app/admin/calendario/calendarioActions.ts"),
      "utf8"
    );
    const segSrc = fs.readFileSync(
      path.join(projectRoot, "src/app/segreteria/SegreteriaClient.tsx"),
      "utf8"
    );

    // Legenda viola corretta + sigle presenti
    assert.match(calSrc, /🟣 Viola = Opzioni 7gg/);
    assert.equal(calSrc.includes("🟡 Giallo chiaro = Opzioni 7gg"), false);
    assert.match(calSrc, /SIGLE_LEGEND_ITEMS/);
    assert.match(calSrc, /Conteggio ripartizioni chiuso/);
    assert.match(calSrc, /formatOptionDeadlinePreview/);
    assert.match(calSrc, /formatEventTimeRange/);
    assert.match(calSrc, /isPrivateOrPersonalGCalEvent/);
    assert.match(calSrc, /saveCalendarSchedaUnicaAction/);
    assert.match(calSrc, /Salvataggio automatico attivo/);
    assert.match(calSrc, /Consenso Privacy Cliente \(GDPR\)/);
    assert.match(calSrc, /generateClientPrivacyConsentLinkAction/);
    assert.match(calSrc, /sendClientPrivacyConsentEmailAction/);
    assert.match(calSrc, /Preventivo PDF/);
    assert.match(calSrc, /Fissa Opzione 7gg/);
    assert.match(calSrc, /(?:il|nel) nostro ecosistema/);
    assert.match(calSrc, /Nome Azienda \/ Ente/);
    assert.match(calSrc, /Referente Aziendale/);
    assert.match(calSrc, /Inverti Nome\/Cognome/);
    assert.match(calSrc, /Esigenze Evento Aziendale/);
    assert.match(calSrc, /isWeddingScheda && \(/);
    assert.match(calSrc, /Campi wedding \(stile e rito in villa\) solo per Matrimoni/);
    assert.match(segSrc, /schedaOverrides=\{calendarData\.schedaOverrides\}/);

    // Brand Vault: zero termini vietati nel codice/UI (rimuove i soli commenti JS/TS storici)
    const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    const banned = /\b(?:banquetting|tenuta|celiachia|celiaco|revoca opzione|revoca contratto|amazon ses)\b/i;
    assert.doesNotMatch(stripComments(calSrc), banned, "CalendarioClient viola il Brand Vault");
    assert.doesNotMatch(stripComments(actionsSrc), banned, "calendarioActions viola il Brand Vault");
    assert.doesNotMatch(stripComments(segSrc), banned, "SegreteriaClient viola il Brand Vault");
  });
});
