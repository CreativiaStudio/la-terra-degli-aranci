import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

process.env.JITI_JSX = "true";
const {
  loadModule,
  backupLocalDatabases,
  restoreLocalDatabases,
  mockR2,
  projectRoot,
  testCookieJar,
} = await import("./test-helper.mjs");

const eventWindow = loadModule("src/lib/eventWindow.ts");
const { buildAccountStatementData } = loadModule("src/lib/accountStatement.ts");
const { generateAccountStatementPdfBuffer } = loadModule("src/lib/pdf/generateAccountStatementPdf.ts");
const { computeEventLedger } = loadModule("src/lib/eventLedger.ts");
const { computeContractFinancials } = loadModule("src/lib/contractPayments.ts");
const modificaActions = loadModule("src/app/preventivi/modifica/actions.ts");
const clienteActions = loadModule("src/app/cliente/actions.ts");
const { GET: getEstrattoContoPdf } = loadModule("src/app/api/estratto-conto/route.ts");
const localDb = loadModule("src/lib/localDb.ts");
const sbDb = loadModule("src/lib/supabaseDb.ts");
const cloudSync = loadModule("src/lib/cloudStoreSync.ts");
const { signSessionToken, SESSION_COOKIE_NAME } = loadModule("src/lib/session.ts");
const { signClientSession } = loadModule("src/lib/magicLinkAuth.ts");

function addDaysIso(baseIso, deltaDays) {
  const [y, m, d] = baseIso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + deltaDays)).toISOString().slice(0, 10);
}

function fullCaps() {
  return {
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
  };
}

function createTargetedTrackingSupabaseMock(seed = {}) {
  const tables = {
    clients: new Map(Object.entries(seed.clients || {})),
    quotes: new Map(Object.entries(seed.quotes || {})),
    quote_changes: new Map(Object.entries(seed.quote_changes || {})),
    payments: new Map(Object.entries(seed.payments || {})),
    service_tickets: new Map(Object.entries(seed.service_tickets || {})),
    extra_quotes: new Map(Object.entries(seed.extra_quotes || {})),
    appointments: new Map(),
    gcal_events: new Map(),
    gcal_sync_meta: new Map(),
  };
  const selectLog = [];

  const client = {
    from(table) {
      const state = {
        mode: "select",
        columns: "*",
        eqFilters: [],
        inFilters: [],
        ilikeFilters: [],
        limitVal: null,
        patch: null,
      };
      const execSelect = async () => {
        selectLog.push({
          table,
          columns: state.columns,
          eqFilters: [...state.eqFilters],
          inFilters: [...state.inFilters],
          ilikeFilters: [...state.ilikeFilters],
          limitVal: state.limitVal,
        });
        const rows = Array.from((tables[table] || new Map()).values()).filter((row) => {
          for (const [k, v] of state.eqFilters) {
            if (row[k] !== v) return false;
          }
          for (const [k, arr] of state.inFilters) {
            if (!arr.includes(row[k])) return false;
          }
          for (const [k, pat] of state.ilikeFilters) {
            const prefix = String(pat).replace(/%$/, "").toLowerCase();
            if (!String(row[k] || "").toLowerCase().startsWith(prefix)) return false;
          }
          return true;
        });
        const sliced = state.limitVal != null ? rows.slice(0, state.limitVal) : rows;
        return { data: sliced, error: null };
      };

      const chain = {
        select(cols = "*") {
          state.columns = cols;
          return chain;
        },
        update(patch) {
          state.mode = "update";
          state.patch = patch;
          return chain;
        },
        insert(rowOrRows) {
          const arr = Array.isArray(rowOrRows) ? rowOrRows : [rowOrRows];
          const inserted = [];
          for (const raw of arr) {
            const id = raw.id || `sb-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
            const rec = { ...raw, id, created_at: raw.created_at || new Date().toISOString() };
            tables[table].set(id, rec);
            inserted.push(rec);
          }
          return {
            select() {
              return {
                single: async () => ({ data: inserted[0], error: null }),
                then: (resolve) => resolve({ data: inserted, error: null }),
              };
            },
            then: (resolve) => resolve({ data: inserted, error: null }),
          };
        },
        eq(k, v) {
          state.eqFilters.push([k, v]);
          return chain;
        },
        in(k, arr) {
          state.inFilters.push([k, Array.isArray(arr) ? arr : []]);
          return chain;
        },
        ilike(k, pat) {
          state.ilikeFilters.push([k, pat]);
          return chain;
        },
        order() {
          return chain;
        },
        limit(n) {
          state.limitVal = n;
          return chain;
        },
        abortSignal() {
          return chain;
        },
        maybeSingle: async () => {
          const res = await execSelect();
          return { data: res.data[0] || null, error: null };
        },
        single: async () => {
          const res = await execSelect();
          return { data: res.data[0] || null, error: null };
        },
        then: async (resolve, reject) => {
          try {
            if (state.mode === "update") {
              const updated = [];
              for (const [k, row] of tables[table].entries()) {
                let ok = true;
                for (const [fk, fv] of state.eqFilters) {
                  if (row[fk] !== fv) ok = false;
                }
                if (ok) {
                  const next = { ...row, ...state.patch };
                  tables[table].set(k, next);
                  updated.push(next);
                }
              }
              resolve({ data: updated, error: null });
              return;
            }
            resolve(await execSelect());
          } catch (err) {
            if (reject) reject(err);
          }
        },
      };
      return chain;
    },
  };

  return { client, tables, selectLog };
}

test("1. Finestra -10 giorni UTC: confini esatti provvisorio / definitivo / concluso", () => {
  const ref = "2027-07-10";
  assert.equal(eventWindow.getFreezeDateIso("2027-07-20"), "2027-07-10");
  assert.equal(eventWindow.getDaysUntilEvent("2027-07-20", ref), 10);

  // Esattamente 10 giorni -> ancora modificabile (provvisorio)
  const at10 = eventWindow.getEventFreezeStatus("2027-07-20", "2027-07-10");
  assert.equal(at10.isFrozen, false);
  assert.equal(at10.isPast, false);
  assert.equal(at10.statusLabel, "provvisorio");
  assert.equal(eventWindow.isWithinEditableWindow("2027-07-20", "2027-07-10"), true);

  // 9 giorni prima -> congelato definitivamente
  const at9 = eventWindow.getEventFreezeStatus("2027-07-20", "2027-07-11");
  assert.equal(at9.isFrozen, true);
  assert.equal(at9.isPast, false);
  assert.equal(at9.daysLeft, 9);
  assert.equal(at9.statusLabel, "definitivo");
  assert.equal(eventWindow.isWithinEditableWindow("2027-07-20", "2027-07-11"), false);

  // Giorno evento -> congelato definitivamente
  const at0 = eventWindow.getEventFreezeStatus("2027-07-20", "2027-07-20");
  assert.equal(at0.isFrozen, true);
  assert.equal(at0.isPast, false);
  assert.equal(at0.statusLabel, "definitivo");

  // Giorno successivo -> concluso
  const past = eventWindow.getEventFreezeStatus("2027-07-20", "2027-07-21");
  assert.equal(past.isFrozen, true);
  assert.equal(past.isPast, true);
  assert.equal(past.statusLabel, "concluso");

  // Nessuna data impostata -> provvisorio
  const noDate = eventWindow.getEventFreezeStatus(null, "2027-07-10");
  assert.equal(noDate.isFrozen, false);
  assert.equal(noDate.statusLabel, "provvisorio");
});

test("2. Ciclo completo: Base Location vuota + Allegato B quantita>1 + Congelamento -10gg", async () => {
  const backup = backupLocalDatabases();
  mockR2.reset();

  try {
    const todayIso = new Date().toISOString().slice(0, 10);
    const futureDate = addDaysIso(todayIso, 35);
    const freezeDate = addDaysIso(todayIso, 5);

    const store = localDb.getLocalStore();
    store.clients.push({
      id: "cli-ec-lifecycle",
      nome: "Luca",
      cognome: "Moretti",
      email: "luca.moretti@example.com",
      telefono: "3331234567",
    });
    // Quote firmata con soli canone/prezzo e items inizialmente vuoti (caso tipico evento GCal)
    store.quotes.push({
      id: "q-ec-lifecycle",
      client_id: "cli-ec-lifecycle",
      codice_evento: "26.99",
      tipo_evento: "wedding",
      data_evento: futureDate,
      numero_ospiti: 110,
      turno: "pranzo",
      items: [],
      sconto_fisso: 0,
      prezzo: 14000,
      totale_calcolato: 14000,
      status: "firmato",
    });
    store.quotes.push({
      id: "q-ec-frozen",
      client_id: "cli-ec-lifecycle",
      codice_evento: "26.98",
      tipo_evento: "eventi",
      sotto_tipo_evento: "Battesimo",
      data_evento: freezeDate,
      numero_ospiti: 50,
      items: [{ id: "base-b", descrizione: "Location & Menu Battesimo", quantita: 1, prezzo_unitario: 3500, totale: 3500 }],
      totale_calcolato: 3500,
      prezzo: 3500,
      importo_caparra: 1000,
      importo_secondo_acconto: 0,
      status: "firmato",
    });
    localDb.saveStore(store);

    // Nessun mock hardcoded Roberto Sola su quote inesistente
    const missingAdminQuote = await modificaActions.getQuoteForAdmin("quote-does-not-exist-999");
    assert.equal(missingAdminQuote, null, "loadQuote deve restituire null e mai mock hardcoded su ID inesistente");

    // 0. Sicurezza Server Action Ticket: blocca chiamate anonime e cross-cliente IDOR
    testCookieJar.clear();
    const unauthTicket = await clienteActions.submitServiceTicketAction({
      quoteId: "q-ec-lifecycle",
      kind: "servizi",
      servizi: [{ id: "s-conf", nome: "Confettata", categoria: "Dolci", prezzo_unitario: 350, quantita: 1 }],
    });
    assert.equal(unauthTicket.success, false);
    assert.match(unauthTicket.error, /autorizzato|sessione/i);

    testCookieJar.set("tda_client_session", signClientSession("intruder@example.com", "cli-other"));
    const idorTicket = await clienteActions.submitServiceTicketAction({
      quoteId: "q-ec-lifecycle",
      kind: "servizi",
      servizi: [{ id: "s-conf", nome: "Confettata", categoria: "Dolci", prezzo_unitario: 350, quantita: 1 }],
    });
    assert.equal(idorTicket.success, false);

    // 1. Cliente proprietario autenticato invia richiesta servizio a +35gg (ammessa)
    testCookieJar.set("tda_client_session", signClientSession("luca.moretti@example.com", "cli-ec-lifecycle"));
    const okTicket = await clienteActions.submitServiceTicketAction({
      quoteId: "q-ec-lifecycle",
      kind: "servizi",
      servizi: [{ id: "s-conf", nome: "Confettata", categoria: "Dolci", prezzo_unitario: 350, quantita: 2, azione: "aggiunta" }],
      noteSposi: "Vorremmo aggiungere 2 postazioni confettata",
    });
    assert.equal(okTicket.success, true);

    // 2. Direzione approva creando Allegato B con quantita=2 (deve moltiplicare 350*2 = 700 e preservare Base Location 14.000!)
    const changeRes = await modificaActions.createQuoteChange(
      "q-ec-lifecycle",
      [
        { id: "base-location", descrizione: "Concessione Location — La Terra degli Aranci", quantita: 1, prezzo_unitario: 14000, splitKey: "ss100" },
        { id: "s-conf", descrizione: "Confettata Gourmet", quantita: 2, prezzo_unitario: 350 },
      ],
      "admin"
    );
    assert.equal(changeRes.success, true);
    assert.equal(changeRes.totaleAfter, 14700);

    // Verifica in pendenza: Estratto Conto resta 14.000 finché non firma, con pendingAddendaCount = 1
    const pendingChanges = await modificaActions.getQuoteChangesHistory("q-ec-lifecycle");
    const preSignStmt = buildAccountStatementData({
      quote: localDb.getQuoteLocal("q-ec-lifecycle"),
      payments: [],
      changes: pendingChanges,
      todayIso,
    });
    assert.equal(preSignStmt.concordatoCents, 1400000);
    assert.equal(preSignStmt.pendingAddendaCount, 1);
    assert.equal(preSignStmt.pendingAddendaDeltaCents, 70000);
    assert.equal(preSignStmt.freezeStatus.statusLabel, "provvisorio");

    // 3. Cliente firma l'Allegato B -> aggiorna quote.items, totale_calcolato e prezzo a 14.700
    const confirmRes = await modificaActions.confirmQuoteChange(
      changeRes.changeId,
      changeRes.sig,
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
    );
    assert.equal(confirmRes.success, true);

    const updatedQuote = localDb.getQuoteLocal("q-ec-lifecycle");
    assert.equal(updatedQuote.totale_calcolato, 14700);
    assert.equal(updatedQuote.prezzo, 14700);
    assert.equal(updatedQuote.items.length, 2);

    // 4. Incasso 1° Acconto ufficiale + tentato incasso Extra (che NON deve apparire nell'estratto cliente) + incasso annullato
    const postChanges = await modificaActions.getQuoteChangesHistory("q-ec-lifecycle");
    const payments = [
      { id: "p-cap", quote_id: "q-ec-lifecycle", importo_cents: 150000, data_incasso: todayIso, tipo: "caparra", metodo: "bonifico", incassato_da: "santo_stefano", natura: "ufficiale", stato: "valido" },
      { id: "p-2ac", quote_id: "q-ec-lifecycle", importo_cents: 300000, data_incasso: todayIso, tipo: "secondo_acconto", metodo: "bonifico", incassato_da: "iovino", natura: "ufficiale", stato: "valido" },
      { id: "p-ann", quote_id: "q-ec-lifecycle", importo_cents: 200000, data_incasso: todayIso, tipo: "acconto", metodo: "bonifico", incassato_da: "iovino", natura: "ufficiale", stato: "annullato" },
      { id: "p-ext", quote_id: "q-ec-lifecycle", importo_cents: 90000, data_incasso: todayIso, tipo: "saldo", metodo: "contanti", incassato_da: "santo_stefano", natura: "extra", stato: "valido" },
    ];
    const postStmt = buildAccountStatementData({
      quote: updatedQuote,
      payments,
      changes: postChanges,
      todayIso,
    });
    assert.equal(postStmt.concordatoCents, 1470000);
    assert.equal(postStmt.incassatoCents, 450000, "Solo acconti ufficiali non annullati (zero Extra!)");
    assert.equal(postStmt.residuoCents, 1020000);
    assert.equal(postStmt.confirmedAddendaCount, 1);
    assert.equal(postStmt.pendingAddendaCount, 0);
    assert.equal(postStmt.services.reduce((s, l) => s + l.totaleCents, 0) - postStmt.scontoCents, postStmt.concordatoCents);

    // Zero leak interni o split societari (anche su voci provenienti dal catalogo ServiceItemsEditor / PreventivoForm)
    const dirtyCatalogQuote = {
      ...updatedQuote,
      items: [
        {
          id: "cat-1",
          nome: "Matrimonio adulti",
          descrizione: "Matrimonio adulti — Servizio Ufficiale TDA: Matrimonio adulti (70-99 adulti) • Ripartizione: 40% Santo Stefano / 60% Iovino",
          quantita: 1,
          prezzo_unitario: 12000,
          totale: 12000,
        },
        {
          id: "cat-2",
          nome: "Confettata",
          descrizione: "Confettata — Servizio Ufficiale TDA: Confettata (70-120 invitati) • Ripartizione: €100 Santo Stefano sul totale evento, resto Iovino",
          quantita: 1,
          prezzoUnitario: 500,
        },
      ],
    };
    const sanitizedStmt = buildAccountStatementData({
      quote: dirtyCatalogQuote,
      payments: [
        { id: "p-custom", quote_id: "q-ec-lifecycle", importo_cents: 150000, data_incasso: todayIso, tipo: "Acconto 40/60 Iovino", metodo: "bonifico", incassato_da: "santo_stefano", natura: "ufficiale", stato: "valido" },
      ],
      changes: [],
      todayIso,
    });
    assert.equal(sanitizedStmt.services[0].descrizione, "Matrimonio adulti");
    assert.equal(sanitizedStmt.services[1].descrizione, "Confettata");
    assert.equal(sanitizedStmt.services[1].totaleCents, 50000, "Supporta fallback camelCase prezzoUnitario");

    const serializedSanitized = JSON.stringify(sanitizedStmt).toLowerCase();
    for (const forbidden of ["ripartizione", "iovino", "santo stefano", "40_60", "40/60", "60/40", "conguaglio", "extra", "banquetting", "tenuta", "celiachia"]) {
      assert.equal(serializedSanitized.includes(forbidden), false, `Nessun leak catalogo consentito: trovato "${forbidden}"`);
    }

    const serialized = JSON.stringify(postStmt).toLowerCase();
    for (const forbidden of ["iovino", "santo stefano", "40_60", "40/60", "60/40", "conguaglio", "extra", "banquetting", "tenuta", "celiachia"]) {
      assert.equal(serialized.includes(forbidden), false, `Nessun leak consentito nell'Estratto Conto: trovato "${forbidden}"`);
    }

    // 5. Evento Battesimo entro -10gg: blocco modifiche servizi lato server (cliente & admin), ma logistica aperta
    const frozenTicketBlock = await clienteActions.submitServiceTicketAction({
      quoteId: "q-ec-frozen",
      kind: "servizi",
      servizi: [{ id: "s-late", nome: "Barman Extra", prezzo_unitario: 400, quantita: 1, azione: "aggiunta" }],
      noteSposi: "Vorrei aggiungere un barman tardi",
    });
    assert.equal(frozenTicketBlock.success, false);
    assert.match(frozenTicketBlock.error, /congelato|10 giorni/i);

    const bypassAttemptBlock = await clienteActions.submitServiceTicketAction({
      quoteId: "q-ec-frozen",
      kind: "comunicazione",
      servizi: [{ id: "s-bypass", nome: "Menu Buffet Extra", prezzo_unitario: 600, quantita: 1, azione: "aggiunta" }],
      noteSposi: "Tentativo bypass kind=comunicazione con servizi valorizzati",
    });
    assert.equal(bypassAttemptBlock.success, false, "kind=comunicazione non può aggirare -10gg se contiene servizi");

    const urgentCommOk = await clienteActions.submitServiceTicketAction({
      quoteId: "q-ec-frozen",
      kind: "comunicazione",
      servizi: [],
      noteSposi: "[Logistica] Orario arrivo pullman confermato alle 11:30",
    });
    assert.equal(urgentCommOk.success, true, "Comunicazioni logistiche urgenti restano aperte sotto -10gg");

    const frozenAdminBlock = await modificaActions.createQuoteChange(
      "q-ec-frozen",
      [{ id: "base-b", descrizione: "Location & Menu Battesimo", quantita: 1, prezzo_unitario: 3500 }],
      "admin"
    );
    assert.equal(frozenAdminBlock.success, false);

    // Rate eventi privati: default €1.000 caparra e €0 secondo acconto sia in contractPayments che eventLedger
    const privFin = computeContractFinancials({ id: "q-priv", prezzo: 3800 }, 3800, "eventi");
    assert.equal(privFin.caparra, 1000);
    assert.equal(privFin.secondoAcconto, 0);
    assert.equal(privFin.saldo, 2800);
    const privLedger = computeEventLedger(
      { id: "q-priv-no-frozen", tipo_evento: "eventi", status: "firmato", prezzo: 3800, items: [] },
      [],
      [],
      [],
      todayIso
    );
    assert.equal(privLedger.rate.length, 2, "Evento privato senza 2° acconto ha esattamente 2 rate (caparra + saldo)");
    assert.equal(privLedger.rate[0].key, "caparra");
    assert.equal(privLedger.rate[0].importo_cents, 100000);
    assert.equal(privLedger.rate[1].key, "saldo");
    assert.equal(privLedger.rate[1].importo_cents, 280000);

    // Evento privato senza secondo acconto -> scadenzario a 2 rate (Caparra 1.000 + Saldo 2.500)
    const frozenStmt = buildAccountStatementData({
      quote: localDb.getQuoteLocal("q-ec-frozen"),
      payments: [],
      changes: [],
      todayIso,
    });
    assert.equal(frozenStmt.freezeStatus.statusLabel, "definitivo");
    assert.equal(frozenStmt.rate.length, 2, "Evento privato con importo_secondo_acconto=0 non genera rata 2° acconto da 3.000€");
    assert.equal(frozenStmt.rate[0].importo_cents, 100000);
    assert.equal(frozenStmt.rate[1].importo_cents, 250000);

    // 6. Generazione binaria reale PDF (Provisional & Frozen)
    const pdfProv = await generateAccountStatementPdfBuffer(postStmt);
    const pdfFrozen = await generateAccountStatementPdfBuffer(frozenStmt);
    assert.ok(Buffer.isBuffer(pdfProv) && pdfProv.byteLength > 3000);
    assert.equal(pdfProv.subarray(0, 5).toString("utf8"), "%PDF-");
    assert.ok(Buffer.isBuffer(pdfFrozen) && pdfFrozen.byteLength > 3000);
    assert.equal(pdfFrozen.subarray(0, 5).toString("utf8"), "%PDF-");
  } finally {
    testCookieJar.clear();
    cloudSync.invalidateCloudStoreHydration();
    restoreLocalDatabases(backup);
    mockR2.reset();
  }
});

test("3. /api/estratto-conto: RBAC (401/403/200), Anti-IDOR cross-cliente e Zero Full-Table Scans", async () => {
  const backup = backupLocalDatabases();
  mockR2.reset();

  const mock = createTargetedTrackingSupabaseMock({
    clients: {
      "cli-a": {
        id: "cli-a",
        nome: "Elena",
        cognome: "Rossi",
        email: "elena.rossi@example.com",
        email_secondarie: ["marco.sposo@example.com"],
        telefono: "3331110001",
      },
      "cli-b": { id: "cli-b", nome: "Giulia", cognome: "Verdi", email: "giulia.verdi@example.com", telefono: "3331110002" },
    },
    quotes: {
      "gcal-ev-1001": {
        id: "gcal-ev-1001",
        client_id: "cli-a",
        codice_evento: "26.10",
        tipo_evento: "wedding",
        data_evento: "2027-08-22",
        numero_ospiti: 100,
        status: "firmato",
        sconto_fisso: 500,
        items: [{ id: "m1", descrizione: "Menu & Location Wedding", quantita: 1, prezzo_unitario: 16000, totale: 16000 }],
        totale_calcolato: 15500,
        prezzo: 15500,
      },
      "quote_underscore_id": {
        id: "quote_underscore_id",
        client_id: "cli-b",
        codice_evento: "26.12",
        tipo_evento: "eventi",
        data_evento: "2027-09-18",
        numero_ospiti: 30,
        status: "firmato",
        items: [{ id: "m3", descrizione: "Evento Privato Underscore", quantita: 1, prezzo_unitario: 3000, totale: 3000 }],
        totale_calcolato: 3000,
        prezzo: 3000,
      },
      "gcal-ev-2002": {
        id: "gcal-ev-2002",
        client_id: "cli-b",
        codice_evento: "26.11",
        tipo_evento: "eventi",
        data_evento: "2027-09-12",
        numero_ospiti: 40,
        status: "firmato",
        items: [{ id: "m2", descrizione: "Evento Privato", quantita: 1, prezzo_unitario: 4000, totale: 4000 }],
        totale_calcolato: 4000,
        prezzo: 4000,
      },
    },
    payments: {
      "pay-a-1": {
        id: "pay-a-1",
        quote_id: "gcal-ev-1001",
        importo_cents: 150000,
        data_incasso: "2026-06-01",
        metodo: "contanti",
        riferimento: "Caparra in sede",
        incassato_da: "santo_stefano",
        natura: "ufficiale",
        stato: "valido",
      },
      "pay-a-extra": {
        id: "pay-a-extra",
        quote_id: "gcal-ev-1001",
        importo_cents: 80000,
        data_incasso: "2026-06-02",
        metodo: "contanti",
        incassato_da: "iovino",
        natura: "extra",
        stato: "valido",
      },
    },
  });

  sbDb.setSupabaseClientFactoryForTest(() => mock.client);
  sbDb.setSupabaseSchemaCapabilitiesForTest(fullCaps());

  const makeReq = (url, cookiesMap = {}) => ({
    nextUrl: new URL(url),
    headers: { get: () => null },
    cookies: {
      get(name) {
        return cookiesMap[name] ? { value: cookiesMap[name] } : undefined;
      },
    },
  });

  try {
    // 0. Protezione prefix & wildcard ILIKE su getQuoteByIdFromSupabase + preservazione underscore esatti, sconto_fisso e metodo reale
    assert.equal(await sbDb.getQuoteByIdFromSupabase("______"), null, "Wildcard underscore ILIKE non deve corrispondere a nulla");
    assert.equal(await sbDb.getQuoteByIdFromSupabase("gcal-ev"), null, "Prefisso < 8 char non ammesso in lookup");
    const underscoreQuote = await sbDb.getQuoteByIdFromSupabase("quote_underscore_id");
    assert.equal(underscoreQuote?.id, "quote_underscore_id", "ID esatti contenenti underscore devono restare leggibili");
    const targetedQuote = await sbDb.getQuoteByIdFromSupabase("gcal-ev-1001");
    assert.equal(targetedQuote.sconto_fisso, 500, "sconto_fisso deve arrivare integralmente da Supabase");
    const targetedPayments = await sbDb.fetchPaymentsForQuoteIdsFromSupabase(["gcal-ev-1001"]);
    const capPay = targetedPayments.find((p) => p.id === "pay-a-1");
    assert.equal(capPay.metodo, "contanti", "metodo reale (contanti) non deve essere forzato a bonifico");
    assert.equal(capPay.riferimento, "Caparra in sede", "riferimento reale non deve essere scartato");

    // 1. Unauthenticated -> 401
    const res401 = await getEstrattoContoPdf(makeReq("https://example.com/api/estratto-conto?quoteId=gcal-ev-1001"));
    assert.equal(res401.status, 401);

    // 2. Segreteria / Planner -> 403
    const segTok = await signSessionToken({ username: "segreteria", role: "segreteria", displayName: "Segreteria", defaultRedirect: "/segreteria" });
    const resSeg = await getEstrattoContoPdf(makeReq("https://example.com/api/estratto-conto?quoteId=gcal-ev-1001", { [SESSION_COOKIE_NAME]: segTok }));
    assert.equal(resSeg.status, 403);

    const plannerTok = await signSessionToken({ username: "planner", role: "planner", displayName: "Planner", defaultRedirect: "/planner" });
    const resPlanner = await getEstrattoContoPdf(makeReq("https://example.com/api/estratto-conto?quoteId=gcal-ev-1001", { [SESSION_COOKIE_NAME]: plannerTok }));
    assert.equal(resPlanner.status, 403);

    // 3. Anti-IDOR: Cliente A prova ad accedere al preventivo di Cliente B (con prefisso simile gcal-ev-!) -> 403
    const clientATok = signClientSession("elena.rossi@example.com", "cli-a");
    const resIdor = await getEstrattoContoPdf(makeReq("https://example.com/api/estratto-conto?quoteId=gcal-ev-2002", { tda_client_session: clientATok }));
    assert.equal(resIdor.status, 403);

    // 3b. Anti-IDOR con prefisso identico >=6 char ("gcal-ev-") come finto clientId -> 403
    const forgedPrefixClientTok = await signSessionToken({
      username: "prefix-probe",
      role: "wedding",
      displayName: "Probe",
      clientId: "gcal-ev-",
      defaultRedirect: "/cliente",
    });
    const resPrefixProbe = await getEstrattoContoPdf(
      makeReq("https://example.com/api/estratto-conto?quoteId=gcal-ev-1001", { [SESSION_COOKIE_NAME]: forgedPrefixClientTok })
    );
    assert.equal(resPrefixProbe.status, 403, "Prefissi parziali non devono mai autorizzare l'accesso IDOR");

    // 3c. Anti-IDOR tramite tda_session role=wedding con altro clientId -> 403
    const weddingOtherTok = await signSessionToken({
      username: "cli-other",
      role: "wedding",
      displayName: "Altra Coppia",
      clientId: "cli-other",
      defaultRedirect: "/cliente",
    });
    const resIdorSession = await getEstrattoContoPdf(
      makeReq("https://example.com/api/estratto-conto?quoteId=gcal-ev-1001", { [SESSION_COOKIE_NAME]: weddingOtherTok })
    );
    assert.equal(resIdorSession.status, 403);

    // 4. Cliente A accede al proprio preventivo (Magic Link cookie) -> 200 PDF valido!
    mock.selectLog.length = 0;
    const resClientOk = await getEstrattoContoPdf(makeReq("https://example.com/api/estratto-conto?quoteId=gcal-ev-1001", { tda_client_session: clientATok }));
    assert.equal(resClientOk.status, 200);
    assert.equal(resClientOk.headers.get("content-type"), "application/pdf");
    const clientPdfBytes = Buffer.from(await resClientOk.arrayBuffer());
    assert.equal(clientPdfBytes.subarray(0, 5).toString("utf8"), "%PDF-");

    // 4a. Email secondaria (partner) via Magic Link senza clientId -> 200 PDF valido
    const partnerEmailTok = signClientSession("marco.sposo@example.com");
    const resPartnerOk = await getEstrattoContoPdf(makeReq("https://example.com/api/estratto-conto?quoteId=gcal-ev-1001", { tda_client_session: partnerEmailTok }));
    assert.equal(resPartnerOk.status, 200);

    // 4b. Cliente B accede al proprio preventivo tramite tda_session (role=privato, clientId=cli-b) -> 200 PDF valido
    const clientBOwnerTok = await signSessionToken({
      username: "giulia",
      role: "privato",
      displayName: "Giulia Verdi",
      clientId: "cli-b",
      defaultRedirect: "/cliente",
    });
    const resClientBOk = await getEstrattoContoPdf(
      makeReq("https://example.com/api/estratto-conto?quoteId=gcal-ev-2002", { [SESSION_COOKIE_NAME]: clientBOwnerTok })
    );
    assert.equal(resClientBOk.status, 200);
    assert.equal(resClientBOk.headers.get("content-type"), "application/pdf");

    // 4c. Demo login utente autenticato (role=wedding, clientId=demo1 -> quote-demo-firmato) -> 200, ma NON quote reali!
    const demoWeddingTok = await signSessionToken({
      username: "wedding.demo",
      role: "wedding",
      displayName: "Marco & Sofia Demo",
      clientId: "demo1",
      defaultRedirect: "/cliente",
    });
    const resDemoOk = await getEstrattoContoPdf(
      makeReq("https://example.com/api/estratto-conto?quoteId=quote-demo-firmato", { [SESSION_COOKIE_NAME]: demoWeddingTok })
    );
    assert.equal(resDemoOk.status, 200);
    const resDemoBlockReal = await getEstrattoContoPdf(
      makeReq("https://example.com/api/estratto-conto?quoteId=gcal-ev-1001", { [SESSION_COOKIE_NAME]: demoWeddingTok })
    );
    assert.equal(resDemoBlockReal.status, 403);

    // Verifica Zero-Egress: NESSUNA full scan su appointments, extra_quotes, o tabella quotes/payments senza filtro
    for (const call of mock.selectLog) {
      assert.notEqual(call.table, "extra_quotes", "L'estratto conto non deve mai interrogare extra_quotes");
      assert.notEqual(call.table, "appointments", "L'estratto conto non deve mai interrogare appointments");
      const hasTargetedFilter = call.eqFilters.length > 0 || call.inFilters.length > 0 || call.ilikeFilters.length > 0;
      assert.equal(hasTargetedFilter, true, `Query non mirata sulla tabella ${call.table}`);
    }

    // 5. Admin Direzione accede a qualsiasi preventivo -> 200 PDF valido
    const adminTok = await signSessionToken({ username: "admin", role: "admin", displayName: "Roberto Sola", defaultRedirect: "/admin" });
    const resAdminOk = await getEstrattoContoPdf(makeReq("https://example.com/api/estratto-conto?quoteId=gcal-ev-2002&download=1", { [SESSION_COOKIE_NAME]: adminTok }));
    assert.equal(resAdminOk.status, 200);
    assert.match(String(resAdminOk.headers.get("content-disposition") || ""), /^attachment;/);
    const adminPdfBytes = Buffer.from(await resAdminOk.arrayBuffer());
    assert.equal(adminPdfBytes.subarray(0, 5).toString("utf8"), "%PDF-");
  } finally {
    sbDb.setSupabaseClientFactoryForTest(null);
    sbDb.setSupabaseSchemaCapabilitiesForTest(null);
    sbDb.resetSupabaseDbCachesForTest();
    cloudSync.invalidateCloudStoreHydration();
    restoreLocalDatabases(backup);
    mockR2.reset();
  }
});

test("4. Integrità strutturale Middleware RBAC & Brand Vault sui nuovi moduli Estratto Conto", () => {
  const middlewareSrc = fs.readFileSync(path.join(projectRoot, "src/middleware.ts"), "utf8");
  const matches = middlewareSrc.match(/pathname\.startsWith\('\/api\/estratto-conto'\)/g) || [];
  assert.equal(matches.length, 1, "Deve esistere esattamente 1 guardia /api/estratto-conto in middleware.ts");
  assert.ok(middlewareSrc.includes("'/api/estratto-conto'"), "Matcher di middleware deve includere /api/estratto-conto");

  const brandCleanFiles = [
    "src/lib/eventWindow.ts",
    "src/lib/accountStatement.ts",
    "src/lib/pdf/AccountStatementPdfTemplate.tsx",
    "src/lib/pdf/generateAccountStatementPdf.ts",
    "src/app/api/estratto-conto/route.ts",
  ];
  const forbiddenBrandTerms = [
    /\bbanquetting\b/i,
    /\btenuta\b/i,
    /\brevoca\s+opzione\b/i,
    /\brevoca\s+contratto\b/i,
    /\bceliachia\b/i,
    /\biovino\b/i,
    /\bconguaglio\b/i,
  ];
  for (const rel of brandCleanFiles) {
    const content = fs.readFileSync(path.join(projectRoot, rel), "utf8");
    for (const pattern of forbiddenBrandTerms) {
      assert.equal(pattern.test(content), false, `Violazione Brand Vault (${pattern}) in ${rel}`);
    }
  }

  // Verifica anti-full-scan & -10gg su pagina pubblica firma Allegato B
  const eventRegiaPageSrc = fs.readFileSync(path.join(projectRoot, "src/app/admin/eventi/[id]/page.tsx"), "utf8");
  assert.ok(/hydrateStoreFromCloud\(\s*\{\s*scopes:\s*\[/.test(eventRegiaPageSrc), "EventRegiaPage non deve fare hydrate full-scope");
  assert.equal(/fetchAllPaymentsFromSupabase/.test(eventRegiaPageSrc), false, "EventRegiaPage non deve chiamare fetchAllPaymentsFromSupabase");

  const confirmChangePageSrc = fs.readFileSync(path.join(projectRoot, "src/app/preventivi/modifica/[changeId]/page.tsx"), "utf8");
  assert.ok(confirmChangePageSrc.includes("getEventFreezeStatus"), "Pagina firma Allegato B deve bloccare UI sotto -10gg");
  assert.ok(confirmChangePageSrc.includes("quantita"), "Pagina firma Allegato B deve considerare quantita > 1");
});
