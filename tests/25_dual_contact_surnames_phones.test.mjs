/**
 * tests/25_dual_contact_surnames_phones.test.mjs
 *
 * Collaudo completo Gestione Dual-Contact CRM & Sync Google Calendar:
 *  1. Caso reale Erika Rampini / Borghese (`3939113902` -> Battesimo Borghese `3939113902 - 3452916706`):
 *     affiancamento cognome `Rampini / Borghese`, salvataggio `3452916706` in `telefoni_secondari`,
 *     e aggancio sullo STESSO `client_id` di un evento successivo arrivato con il SOLO `3452916706`.
 *  2. Doppio nome + doppio cognome (`Erika Rampini` + `Marco Borghese` -> `partner="Marco"` e `cognome="Rampini / Borghese"`;
 *     stesso cognome `Marco Rossi` + `Giulia Rossi` -> `cognome="Rossi"`, `partner="Giulia"`).
 *  3. Idempotenza 3 passaggi, filtro rumore (`Battesimo`, `Sala Bianca`, `Cliente da definire`), rispetto `crm_verified`.
 *  4. Classificazione automatica `azienda` vs `privato` (`detectClientTipoFromGCal`) e sync reale.
 *  5. Ricerca `filterCrmContacts` per numero secondario + verifica `.overlaps` su `fetchTargetedGCalDeltaContextFromSupabase`.
 */

import test from "node:test";
import assert from "node:assert/strict";
import {
  backupLocalDatabases,
  loadModule,
  mockR2,
  restoreLocalDatabases,
} from "./test-helper.mjs";

const mergeEngine = loadModule("src/lib/clientIdentityMerge.ts");
const calendarSync = loadModule("src/lib/calendarSyncEngine.ts");
const crmSearch = loadModule("src/lib/crmSearchHelper.ts");
const sbDb = loadModule("src/lib/supabaseDb.ts");

test("Suite 25 — Doppio Cognome, Telefoni Alternativi e Riconoscimento Azienda GCal", async (t) => {
  const backup = backupLocalDatabases();
  mockR2.reset();

  try {
    await t.test("1. Caso reale Erika Rampini / Borghese + aggancio delta dal solo numero coniuge", () => {
      const initialClient = {
        id: "cli-erika-rampini-1",
        nome: "Erika",
        cognome: "Rampini",
        telefono: "3939113902",
        email: "erika.rampini@yahoo.it",
        name_quality: 80,
      };

      const resInbound = calendarSync.reconcileInboundGCalItems({
        items: [
          {
            id: "gcal-appt-erika",
            calendarId: "primary",
            calendarName: "Segreteria",
            summary: "Appuntamento Erika Rampini 3939113902",
            start: { dateTime: "2026-10-15T18:00:00+02:00" },
            end: { dateTime: "2026-10-15T19:00:00+02:00" },
          },
          {
            id: "gcal-ev-battesimo-borghese",
            calendarId: "primary",
            calendarName: "Segreteria",
            summary: "Sala bianca Battesimo Borghese  3939113902 - 3452916706 99.26",
            start: { dateTime: "2026-12-27T12:00:00+01:00" },
            end: { dateTime: "2026-12-27T18:30:00+01:00" },
          },
        ],
        currentState: { version: 1, events: [], clients: [], syncLinks: {}, anomalies: [] },
        localClients: [initialClient],
        localQuotes: [],
        localAppointments: [],
        syncedCalendarIds: ["primary"],
        syncWindowMinIso: "2026-01-01T00:00:00.000Z",
        manualOverrides: {},
        now: new Date("2026-12-17T12:00:00Z"),
      });

      const erika = resInbound.mergedClients.find((c) => c.id === "cli-erika-rampini-1");
      assert.ok(erika, "Scheda cliente Erika deve esistere");
      assert.equal(erika.nome, "Erika");
      assert.equal(erika.cognome, "Rampini / Borghese");
      assert.equal(erika.telefono, "3939113902");
      assert.ok(
        Array.isArray(erika.telefoni_secondari) && erika.telefoni_secondari.includes("3452916706"),
        "Numero secondario coniuge 3452916706 deve finire in telefoni_secondari"
      );

      const evBattesimo = resInbound.nextState.events.find(
        (e) => e.gcal_id === "gcal-ev-battesimo-borghese"
      );
      assert.ok(evBattesimo);
      assert.equal(evBattesimo.client_id, "cli-erika-rampini-1");
      assert.equal(evBattesimo.client_cognome, "Rampini / Borghese");
      assert.ok(evBattesimo.all_phones.includes("3939113902"));
      assert.ok(evBattesimo.all_phones.includes("3452916706"));

      // Evento successivo con IL SOLO numero secondario del marito (3452916706)
      const deltaRes = calendarSync.reconcileIncrementalGCalDelta({
        changedItems: [
          {
            id: "gcal-appt-marito-solo-tel2",
            calendarId: "primary",
            calendarName: "Segreteria",
            summary: "Appuntamento Definizione Menu 3452916706",
            start: { dateTime: "2026-12-20T16:00:00+01:00" },
            end: { dateTime: "2026-12-20T17:00:00+01:00" },
          },
        ],
        existingEventsByGcalId: new Map(),
        existingQuotesByKey: new Map(),
        candidateClients: [erika],
        paidQuoteIdsForDeleted: new Set(),
        manualOverrides: {},
        syncLinks: resInbound.nextState.syncLinks,
        anomalies: [],
        now: new Date("2026-12-17T12:00:00Z"),
      });

      assert.equal(deltaRes.upsertedClients.length, 1, "Nessun cliente duplicato");
      assert.equal(deltaRes.upsertedClients[0].id, "cli-erika-rampini-1");
      const evDelta = deltaRes.upsertedEvents.find(
        (e) => e.gcal_id === "gcal-appt-marito-solo-tel2"
      );
      assert.equal(evDelta.client_id, "cli-erika-rampini-1");
      assert.equal(evDelta.client_cognome, "Rampini / Borghese");
    });

    await t.test("2. Doppio nome + doppio cognome e coppia stesso cognome", () => {
      const m1 = mergeEngine.mergeCoContactIdentity(
        { nome: "Erika", cognome: "Rampini", name_quality: 80 },
        { nome: "Marco", cognome: "Borghese", nameQuality: 80 }
      );
      assert.equal(m1.changed, true);
      assert.equal(m1.nome, "Erika");
      assert.equal(m1.cognome, "Rampini / Borghese");
      assert.equal(m1.partner, "Marco");

      const m2 = mergeEngine.mergeCoContactIdentity(
        { nome: "Marco", cognome: "Rossi", name_quality: 80 },
        { nome: "Giulia", cognome: "Rossi", nameQuality: 80 }
      );
      assert.equal(m2.changed, true);
      assert.equal(m2.nome, "Marco");
      assert.equal(m2.cognome, "Rossi");
      assert.equal(m2.partner, "Giulia");

      // Ordine inverso: prima solo cognome "Borghese", poi persona completa "Erika Rampini"
      const m3 = mergeEngine.mergeCoContactIdentity(
        { nome: "Borghese", cognome: "", name_quality: 50 },
        { nome: "Erika", cognome: "Rampini", nameQuality: 80 }
      );
      assert.equal(m3.changed, true);
      assert.equal(m3.nome, "Erika");
      assert.equal(m3.cognome, "Borghese / Rampini");
    });

    await t.test("3. Idempotenza 3 passaggi, filtro rumore evento e tutela crm_verified", () => {
      let state = { nome: "Erika", cognome: "Rampini", partner: "", name_quality: 80 };
      for (let i = 0; i < 3; i++) {
        const res = mergeEngine.mergeCoContactIdentity(state, {
          nome: "Borghese",
          cognome: "",
          nameQuality: 50,
        });
        state = {
          nome: res.nome,
          cognome: res.cognome,
          partner: res.partner,
          name_quality: res.nameQuality,
        };
      }
      assert.equal(state.cognome, "Rampini / Borghese", "Mai duplicare il cognome sui re-sync");

      const noiseAttempt = mergeEngine.mergeCoContactIdentity(state, {
        nome: "Battesimo",
        cognome: "Sala Bianca",
        nameQuality: 80,
      });
      assert.equal(noiseAttempt.changed, false);
      assert.equal(noiseAttempt.cognome, "Rampini / Borghese");

      const dirtyAttempt = mergeEngine.mergeCoContactIdentity(state, {
        nome: "Cliente da definire",
        cognome: "",
        nameQuality: 0,
      });
      assert.equal(dirtyAttempt.changed, false);

      // crm_verified protegge nome/cognome ma i telefoni secondari si accumulano comunque
      const verifiedClient = {
        id: "cli-verified-1",
        nome: "Erika",
        cognome: "Rampini",
        telefono: "3939113902",
        crm_verified: true,
        name_quality: 100,
      };
      const verifiedSync = calendarSync.reconcileIncrementalGCalDelta({
        changedItems: [
          {
            id: "gcal-verified-test",
            calendarId: "primary",
            summary: "Battesimo Borghese 3939113902 - 3452916706",
            start: { date: "2027-03-10" },
            end: { date: "2027-03-11" },
          },
        ],
        existingEventsByGcalId: new Map(),
        existingQuotesByKey: new Map(),
        candidateClients: [verifiedClient],
        paidQuoteIdsForDeleted: new Set(),
        manualOverrides: {},
        syncLinks: {},
        anomalies: [],
        now: new Date(),
      });
      assert.equal(verifiedSync.upsertedClients[0].cognome, "Rampini", "crm_verified non altera nome/cognome");
      assert.ok(
        verifiedSync.upsertedClients[0].telefoni_secondari.includes("3452916706"),
        "Telefono alternativo aggiunto comunque su crm_verified"
      );
    });

    await t.test("4. Classificazione automatica Azienda vs Privato da Google Calendar", () => {
      assert.equal(
        mergeEngine.detectClientTipoFromGCal("Evento Azienda Acme Srl - 3331122334", ""),
        "azienda"
      );
      assert.equal(
        mergeEngine.detectClientTipoFromGCal("Cena Corporate TechItalia", "Fattura azienda"),
        "azienda"
      );
      assert.equal(
        mergeEngine.detectClientTipoFromGCal("Sala bianca Battesimo Borghese", ""),
        "privato"
      );
    });

    await t.test("5. Ricerca filterCrmContacts e lookup delta .overlaps su telefoni_secondari ed email_secondarie", async () => {
      const contacts = [
        {
          id: "cli-erika",
          nome: "Erika",
          cognome: "Rampini / Borghese",
          partner: "Marco",
          telefono: "3939113902",
          telefoni_secondari: ["3452916706"],
          email: "erika.rampini@yahoo.it",
          email_secondarie: ["marco.borghese@esempio.it"],
        },
        {
          id: "cli-altro",
          nome: "Luca",
          cognome: "Verdi",
          telefono: "3330001122",
        },
      ];

      assert.equal(crmSearch.filterCrmContacts(contacts, "3452916706").totalMatches, 1);
      assert.equal(crmSearch.filterCrmContacts(contacts, "3452916706").matches[0].id, "cli-erika");
      assert.equal(crmSearch.filterCrmContacts(contacts, "Borghese").matches[0].id, "cli-erika");
      assert.equal(crmSearch.filterCrmContacts(contacts, "marco.borghese@esempio.it").matches[0].id, "cli-erika");

      // Spy Supabase .overlaps()
      const overlapsCalls = [];
      const rowErika = {
        id: "cli-erika",
        nome: "Erika",
        cognome: "Rampini / Borghese",
        telefono: "3939113902",
        telefoni_secondari: ["3452916706"],
        email: "erika.rampini@yahoo.it",
        email_secondarie: ["marco.borghese@esempio.it"],
      };

      const makeMockBuilder = (table) => {
        const filters = [];
        const b = {
          select() { return b; },
          in(col, vals) {
            filters.push({ op: "in", col, vals });
            return b;
          },
          or(clause) {
            filters.push({ op: "or", clause });
            return b;
          },
          overlaps(col, vals) {
            overlapsCalls.push({ table, col, vals });
            filters.push({ op: "overlaps", col, vals });
            return b;
          },
          limit() { return b; },
          then(resolve) {
            if (table !== "clients") return Promise.resolve({ data: [], error: null }).then(resolve);
            const matched = filters.some(
              (f) =>
                f.op === "overlaps" &&
                ((f.col === "telefoni_secondari" && f.vals.includes("3452916706")) ||
                  (f.col === "email_secondarie" && f.vals.includes("marco.borghese@esempio.it")))
            );
            return Promise.resolve({ data: matched ? [rowErika] : [], error: null }).then(resolve);
          },
        };
        return b;
      };

      sbDb.setSupabaseClientFactoryForTest(() => ({
        from: (t) => makeMockBuilder(t),
      }));
      sbDb.setSupabaseSchemaCapabilitiesForTest({
        online: true,
        hasClientsBase: true,
        hasClientsExtended: true,
        hasQuotesBase: true,
        hasQuotesExtended: true,
        hasAppointmentsTable: true,
        hasGCalEventsTable: true,
        hasPaymentsTable: true,
        hasServiceTicketsTable: true,
        hasExtraQuotesTable: true,
        hasGCalSyncMetaTable: true,
        checkedAt: Date.now(),
      });
      const prevSbUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
      const prevSbKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
      process.env.NEXT_PUBLIC_SUPABASE_URL = "https://mock.supabase.co";
      process.env.SUPABASE_SERVICE_ROLE_KEY = "mock-key";

      try {
        const ctx = await sbDb.fetchTargetedGCalDeltaContextFromSupabase({
          gcalIds: ["ev-x"],
          clientIds: [],
          emailCandidates: ["marco.borghese@esempio.it"],
          phoneCandidates: ["3452916706"],
          phoneSuffixes: ["916706"],
          deletedCandidateQuoteIds: [],
        });

        assert.ok(
          overlapsCalls.some((c) => c.col === "telefoni_secondari" && c.vals.includes("3452916706")),
          "Deve interrogare .overlaps('telefoni_secondari', ...)"
        );
        assert.ok(
          overlapsCalls.some((c) => c.col === "email_secondarie" && c.vals.includes("marco.borghese@esempio.it")),
          "Deve interrogare .overlaps('email_secondarie', ...)"
        );
        assert.equal(ctx.candidateClients.some((c) => c.id === "cli-erika"), true);
      } finally {
        sbDb.setSupabaseClientFactoryForTest(null);
        sbDb.setSupabaseSchemaCapabilitiesForTest(null);
        sbDb.resetSupabaseDbCachesForTest();
        if (prevSbUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
        else process.env.NEXT_PUBLIC_SUPABASE_URL = prevSbUrl;
        if (prevSbKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
        else process.env.SUPABASE_SERVICE_ROLE_KEY = prevSbKey;
      }
    });
  } finally {
    mockR2.reset();
    restoreLocalDatabases(backup);
  }
});
