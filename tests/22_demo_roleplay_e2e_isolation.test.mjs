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

const demoRolePlay = loadModule("src/lib/demoRolePlay.ts");
const demoPercorsoActions = loadModule("src/app/admin/demo-percorso/actions.ts");
const localDb = loadModule("src/lib/localDb.ts");
const cloudSync = loadModule("src/lib/cloudStoreSync.ts");
const dataHelper = loadModule("src/lib/dataHelper.ts");
const sbDb = loadModule("src/lib/supabaseDb.ts");
const gcalEngine = loadModule("src/lib/calendarSyncEngine.ts");
const statsEngine = loadModule("src/lib/statisticheEngine.ts");
const calendarioLoader = loadModule("src/lib/calendarioLoader.ts");
const { buildAccountStatementData } = loadModule("src/lib/accountStatement.ts");
const { GET: getEstrattoContoPdf } = loadModule("src/app/api/estratto-conto/route.ts");
const paymentActions = loadModule("src/app/admin/cassa/paymentActions.ts");
const pendingActions = loadModule("src/app/admin/contratti/pendingActions.ts");
const modificaActions = loadModule("src/app/preventivi/modifica/actions.ts");
const clienteActions = loadModule("src/app/cliente/actions.ts");
const { GET: getContractPdfRoute } = loadModule("src/app/api/pdf/[id]/route.ts");
const { POST: postGeneratePdfRoute } = loadModule("src/app/api/generate-pdf/route.ts");
const { GET: getRicevutaPdfRoute } = loadModule("src/app/api/ricevuta/route.ts");
const plannerActions = loadModule("src/app/planner/actions.ts");
const eventiIdActions = loadModule("src/app/admin/eventi/[id]/actions.ts");
const { acceptQuote } = loadModule("src/app/preventivi/actions.ts");
const { purgeDemoDataAction } = loadModule("src/app/admin/clienti/actions.ts");
const docVault = loadModule("src/lib/documentVault.ts");
const { computeCassaGlobalBreakdown } = loadModule("src/lib/cassaTotals.ts");
const { signSessionToken, SESSION_COOKIE_NAME } = loadModule("src/lib/session.ts");
const { signClientSession } = loadModule("src/lib/magicLinkAuth.ts");
const { isQuestionMarkUnpaidEvent } = loadModule("src/lib/gcalSmartParser.ts");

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

function makeReq(url, cookiesMap = {}) {
  return {
    nextUrl: new URL(url),
    headers: { get: () => null },
    cookies: {
      get(name) {
        return cookiesMap[name] ? { value: cookiesMap[name] } : undefined;
      },
    },
  };
}

async function setStaffCookie(role, extra = {}) {
  testCookieJar.clear();
  const tok = await signSessionToken({
    username: extra.username || role,
    role,
    displayName: extra.displayName || role,
    clientId: extra.clientId,
    clientMode: extra.clientMode,
    defaultRedirect: extra.defaultRedirect || "/admin",
  });
  testCookieJar.set(SESSION_COOKIE_NAME, tok);
  return tok;
}

test("1. Brand Vault e regole semantiche su tutti i nuovi moduli Role Play", () => {
  const files = [
    "src/lib/demoRolePlay.ts",
    "src/app/admin/demo-percorso/actions.ts",
    "src/app/admin/demo-percorso/page.tsx",
    "src/app/admin/demo-percorso/DemoPercorsoClient.tsx",
  ];
  const forbidden = [
    /\bbanquetting\b/i,
    /\btenuta\b/i,
    /\bceliachia\b/i,
    /\brevoca\s+opzione\b/i,
    /\brevoca\s+contratto\b/i,
  ];
  for (const rel of files) {
    const content = fs.readFileSync(path.join(projectRoot, rel), "utf8");
    for (const pat of forbidden) {
      assert.equal(pat.test(content), false, `Trovato termine vietato ${pat} in ${rel}`);
    }
  }
});

test("2. Seeding 10+2 idempotente, ciclo Live 1->5 Wedding & Battesimo, Data '?' -> rimozione acconto, Extra & Freeze -10gg", async () => {
  backupLocalDatabases();
  mockR2.reset();

  try {
    // Isola anche i dati in store pulito + record reale di controllo
    const cleanStore = {
      ...localDb.getStore(),
      clients: [
        {
          id: "cli-real-test-keep",
          nome: "Antonio",
          cognome: "Reale",
          email: "antonio.reale@example.com",
          telefono: "3339998877",
        },
        {
          id: "client-od-reale-keep",
          nome: "Sofia",
          cognome: "OpenDayReale",
          email: "sofia.od@example.com",
          telefono: "3339998866",
          tags: ["Open Day"],
        },
      ],
      quotes: [
        {
          id: "gcal-ev-real-keep",
          client_id: "cli-real-test-keep",
          tipo_evento: "wedding",
          sotto_tipo_evento: "Matrimonio",
          data_evento: "2027-07-24",
          turno: "pranzo",
          status: "firmato",
          totale_calcolato: 16000,
          prezzo: 16000,
          items: [{ id: "r1", descrizione: "Menu & Location Wedding", quantita: 1, prezzo_unitario: 16000, totale: 16000 }],
        },
      ],
      appointments: [
        {
          id: "appt-real-keep",
          client_id: "cli-real-test-keep",
          tipo: "wedding",
          nome: "Antonio",
          cognome: "Reale",
          telefono: "3339998877",
          dataOra: "2026-12-20T11:00",
          dataAppuntamento: "2026-12-20",
          orarioAppuntamento: "11:00",
          interesse: "esclusiva",
          canale: "telefono",
          stato: "confermato",
          created_at: new Date().toISOString(),
        },
      ],
      payments: [
        {
          id: "pay-real-keep",
          quote_id: "gcal-ev-real-keep",
          data_incasso: "2026-12-01",
          importo_cents: 150000,
          metodo: "bonifico",
          incassato_da: "santo_stefano",
          natura: "ufficiale",
          stato: "valido",
          registrato_da: "admin",
          created_at: new Date().toISOString(),
        },
      ],
      service_tickets: [],
      extra_quotes: [],
      signed_contracts: [],
      quote_changes: [],
      wedding_diaries: [],
    };
    localDb.saveStore(cleanStore);

    await setStaffCookie("admin");

    // Prima inizializzazione Percorsi A·B·C (5W + 5E + 3 Preventivi + 2 Live)
    const seedRes1 = await demoPercorsoActions.seedAllDemoRolePlayAction();
    assert.equal(seedRes1.success, true, seedRes1.error);
    assert.equal(seedRes1.scenarios.length, 15, "Devono risultare esattamente 15 scenari (5W + 5E + 3P + 2 Live)");

    // Seconda inizializzazione -> idempotente (zero duplicati)
    const seedRes2 = await demoPercorsoActions.seedAllDemoRolePlayAction();
    assert.equal(seedRes2.success, true);
    assert.equal(seedRes2.scenarios.length, 15, "Re-seed deve essere idempotente a 15 scenari");

    const seededStore = localDb.getStore();
    const demoClients = seededStore.clients.filter((c) => demoRolePlay.isDemoEntity(c));
    assert.equal(demoClients.length, 15);

    // Verifica Percorso C: 3 Preventivi Autonomi Stand-Alone
    const rpP1 = seedRes2.scenarios.find((s) => s.key === "rp-p1");
    const rpP2 = seedRes2.scenarios.find((s) => s.key === "rp-p2");
    const rpP3 = seedRes2.scenarios.find((s) => s.key === "rp-p3");
    assert.ok(rpP1 && rpP1.track === "preventivi" && rpP1.quoteStatus === "bozza_visita" && rpP1.concordatoEuro === 0);
    assert.ok(rpP1.links.calibraPreventivo && rpP1.links.propostaPubblica === null);
    assert.ok(rpP2 && rpP2.track === "preventivi" && rpP2.quoteStatus === "inviato" && rpP2.concordatoEuro === 16080);
    assert.equal(rpP2.links.propostaPubblica, "/preventivi/quote-demo-rp-p2");
    assert.ok(rpP3 && rpP3.track === "preventivi" && rpP3.quoteStatus === "accettato" && rpP3.concordatoEuro === 8400);
    assert.equal(rpP3.links.convertiContratto, "/admin/contratti/converti?quote_id=quote-demo-rp-p3");
    assert.equal(localDb.getQuoteLocal("quote-demo-rp-p1")?.source, "tablet_segreteria");
    assert.equal(rpP1.hasQuestionMark, false);
    assert.equal(rpP2.hasQuestionMark, false);
    assert.equal(rpP3.hasQuestionMark, false);

    // Percorso C escluso da Calendario e Contratti Pendenti, ma presente in getQuotesFast (/admin/preventivi)
    const calCheck = await calendarioLoader.loadCalendarioPageData({ includeFinancials: true });
    for (const pQuoteId of ["quote-demo-rp-p1", "quote-demo-rp-p2", "quote-demo-rp-p3"]) {
      assert.equal(
        calCheck.quotes.some((q) => q.id === pQuoteId),
        false,
        `Preventivo autonomo ${pQuoteId} NON deve comparire sul Calendario`
      );
      assert.equal(
        localDb.getPendingContractsLocal().some((p) => p.quoteId === pQuoteId),
        false,
        `Preventivo autonomo ${pQuoteId} NON deve comparire tra i contratti pendenti`
      );
      for (const r of ["wedding", "privato", "storico"]) {
        assert.equal(
          demoRolePlay.isDemoRoleAuthorizedForTarget({
            role: r,
            sessionClientId: r === "wedding" ? "demo1" : r === "privato" ? "demo2" : "demo4",
            quoteOrClient: localDb.getQuoteLocal(pQuoteId),
          }),
          false,
          `Ruolo portale ${r} NON deve accedere al preventivo autonomo ${pQuoteId}`
        );
      }
    }

    // Accettazione live di C2: persiste su R2 e aggiorna lo stato in describeRolePlayScenarios
    const accC2 = await acceptQuote("quote-demo-rp-p2");
    assert.equal(accC2.success, true);
    assert.equal(localDb.getQuoteLocal("quote-demo-rp-p2")?.status, "accettato");
    const postAcceptScenarios = demoRolePlay.describeRolePlayScenarios(localDb.getStore());
    assert.equal(postAcceptScenarios.find((s) => s.key === "rp-p2")?.quoteStatus, "accettato");
    assert.equal(postAcceptScenarios.find((s) => s.key === "rp-p2")?.stageLabel, "Accettato dal Cliente");

    // Controlla overlay DataHelper (clienti + quote reali + demo)
    dataHelper.invalidateDataCache();
    const fastClients = await dataHelper.getClientsFast();
    const fastQuotes = await dataHelper.getQuotesFast();
    assert.ok(fastClients.some((c) => c.id === "cli-real-test-keep"));
    assert.ok(fastClients.some((c) => c.id === "client-demo-rp-w3"));
    assert.ok(fastQuotes.some((q) => q.id === "quote-demo-rp-e4"));
    assert.ok(fastQuotes.some((q) => q.id === "quote-demo-rp-p1"));
    assert.ok(fastQuotes.some((q) => q.id === "quote-demo-rp-p2"));
    assert.ok(fastQuotes.some((q) => q.id === "quote-demo-rp-p3"));

    // --- TEST LIVE PERCORSO A: WEDDING 1 -> 5 ---
    let sc = seedRes2.scenarios.find((s) => s.key === "rp-live-w");
    assert.equal(sc.phase, 1);
    assert.equal(sc.hasQuestionMark, false);
    assert.equal(sc.concordatoEuro, 0);

    const w2 = await demoPercorsoActions.advanceLiveDemoPhaseAction("wedding", 2);
    assert.equal(w2.success, true);
    sc = w2.scenarios.find((s) => s.key === "rp-live-w");
    assert.equal(sc.phase, 2);
    assert.equal(sc.hasQuestionMark, true, "Fase 2 Wedding deve mostrare '?' senza acconto");
    assert.equal(sc.incassatoOfficialEuro, 0);
    assert.equal(isQuestionMarkUnpaidEvent(localDb.getQuoteLocal("quote-demo-rp-live-w")), true);

    const w3 = await demoPercorsoActions.advanceLiveDemoPhaseAction("wedding", 3);
    assert.equal(w3.success, true);
    sc = w3.scenarios.find((s) => s.key === "rp-live-w");
    assert.equal(sc.phase, 3);
    assert.equal(sc.hasQuestionMark, false, "Fase 3 Wedding con 1° acconto €1.500 deve rimuovere '?'");
    assert.equal(sc.incassatoOfficialEuro, 1500);
    const liveW3Quote = localDb.getQuoteLocal("quote-demo-rp-live-w");
    assert.equal(liveW3Quote.importo_caparra, 1500);
    assert.equal(liveW3Quote.importo_secondo_acconto, 3000);

    const w4 = await demoPercorsoActions.advanceLiveDemoPhaseAction("wedding", 4);
    assert.equal(w4.success, true);
    sc = w4.scenarios.find((s) => s.key === "rp-live-w");
    assert.equal(sc.phase, 4);
    assert.equal(sc.incassatoOfficialEuro, 4500, "Fase 4 include 1° €1.500 + 2° €3.000");
    assert.ok(sc.extraEuro > 0, "Fase 4 Wedding deve avere Area Extra isolata");

    // Estratto Conto ufficiale in Fase 4 esclude Extra
    const w4Changes = await modificaActions.getQuoteChangesHistory("quote-demo-rp-live-w");
    const w4Pays = localDb.getPaymentsForQuoteLocal("quote-demo-rp-live-w");
    const w4Stmt = buildAccountStatementData({
      quote: localDb.getQuoteLocal("quote-demo-rp-live-w"),
      payments: w4Pays,
      changes: w4Changes,
    });
    assert.equal(w4Stmt.incassatoCents, 450000);
    assert.equal(w4Stmt.freezeStatus.statusLabel, "provvisorio");

    const w5 = await demoPercorsoActions.advanceLiveDemoPhaseAction("wedding", 5);
    assert.equal(w5.success, true);
    sc = w5.scenarios.find((s) => s.key === "rp-live-w");
    assert.equal(sc.phase, 5);
    assert.equal(sc.freezeStatusLabel, "definitivo", "Fase 5 Wedding a <10gg deve attivare blocco definitivo");
    assert.equal(sc.residuoEuro, 0, "Fase 5 Wedding ha saldo completato €0");

    // Sotto -10gg le modifiche servizi/Allegato B sono bloccate ma la logistica resta aperta
    const blockedChange = await modificaActions.createQuoteChange(
      "quote-demo-rp-live-w",
      [{ id: "x1", descrizione: "Extra non modificabile", quantita: 1, prezzo_unitario: 100 }],
      "admin"
    );
    assert.equal(blockedChange.success, false);

    const blockedTicket = await clienteActions.submitServiceTicketAction({
      quoteId: "quote-demo-rp-live-w",
      kind: "servizi",
      servizi: [{ id: "srv-x", nome: "Servizio tardivo", categoria: "Dolci", prezzo_unitario: 300, quantita: 1 }],
    });
    assert.equal(blockedTicket.success, false);

    const okLogistica = await clienteActions.submitServiceTicketAction({
      quoteId: "quote-demo-rp-live-w",
      kind: "comunicazione",
      servizi: [],
      noteSposi: "Conferma orario arrivo sposi",
    });
    assert.equal(okLogistica.success, true, "Comunicazione logistica deve restare permessa anche a -10gg");

    // --- TEST LIVE PERCORSO B: BATTESIMO / EVENTI PRIVATI 1 -> 5 ---
    const e2 = await demoPercorsoActions.advanceLiveDemoPhaseAction("eventi", 2);
    assert.equal(e2.success, true);
    let sce = e2.scenarios.find((s) => s.key === "rp-live-e");
    assert.equal(sce.hasQuestionMark, true);

    const e3 = await demoPercorsoActions.advanceLiveDemoPhaseAction("eventi", 3);
    assert.equal(e3.success, true);
    sce = e3.scenarios.find((s) => s.key === "rp-live-e");
    assert.equal(sce.hasQuestionMark, false, "Acconto unico €1.000 su Battesimo deve togliere '?'");
    assert.equal(sce.incassatoOfficialEuro, 1000);
    const liveE3Quote = localDb.getQuoteLocal("quote-demo-rp-live-e");
    assert.equal(liveE3Quote.importo_caparra, 1000);
    assert.equal(liveE3Quote.importo_secondo_acconto, 0, "Evento privato ha 2° acconto = 0");

    const e4 = await demoPercorsoActions.advanceLiveDemoPhaseAction("eventi", 4);
    assert.equal(e4.success, true);
    sce = e4.scenarios.find((s) => s.key === "rp-live-e");
    assert.equal(sce.concordatoEuro, 4800, "Battesimo Fase 4 include addendum +€600 (4200 + 600)");

    const e5 = await demoPercorsoActions.advanceLiveDemoPhaseAction("eventi", 5);
    assert.equal(e5.success, true);
    sce = e5.scenarios.find((s) => s.key === "rp-live-e");
    assert.equal(sce.freezeStatusLabel, "definitivo");
    assert.equal(sce.residuoEuro, 0);
  } finally {
    cloudSync.invalidateCloudStoreHydration();
    dataHelper.invalidateDataCache();
    testCookieJar.clear();
    restoreLocalDatabases();
    mockR2.reset();
  }
});

test("3. Isolamento Assoluto DB (0 scritture Supabase), GCal (0 push anche con WRITE=1), Statistiche e Cassa", async () => {
  backupLocalDatabases();
  mockR2.reset();

  const prevSbUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const prevSbKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const prevGCalWrite = process.env.GCAL_WRITE_ENABLED;
  const origFetch = globalThis.fetch;

  const sbClientMutationLog = [];
  const restNetworkMutationLog = [];
  const gcalNetworkCalls = [];

  try {
    // Baseline reale pre-seed
    const baseStore = {
      ...localDb.getStore(),
      clients: [
        { id: "cli-real-iso", nome: "Elena", cognome: "Veri", email: "elena.veri@example.com", telefono: "3330001122" },
      ],
      quotes: [
        {
          id: "gcal-ev-real-iso",
          client_id: "cli-real-iso",
          tipo_evento: "wedding",
          sotto_tipo_evento: "Matrimonio",
          data_evento: "2027-08-20",
          turno: "pranzo",
          status: "firmato",
          totale_calcolato: 15000,
          prezzo: 15000,
          items: [{ id: "m1", descrizione: "Menu Gourmet", quantita: 1, prezzo_unitario: 15000, totale: 15000 }],
        },
      ],
      appointments: [
        {
          id: "appt-real-iso",
          client_id: "cli-real-iso",
          tipo: "wedding",
          nome: "Elena",
          cognome: "Veri",
          telefono: "3330001122",
          dataOra: "2026-12-22T10:00",
          dataAppuntamento: "2026-12-22",
          orarioAppuntamento: "10:00",
          interesse: "esclusiva",
          canale: "sito_web",
          stato: "confermato",
          created_at: new Date().toISOString(),
        },
      ],
      payments: [],
      service_tickets: [],
      extra_quotes: [],
      signed_contracts: [],
      quote_changes: [],
      wedding_diaries: [],
    };
    localDb.saveStore(baseStore);

    const statsBefore = statsEngine.computeRealStatistics({
      quotes: baseStore.quotes,
      appointments: baseStore.appointments,
      extraQuotes: [],
      tickets: [],
      totalClientsCount: baseStore.clients.length,
      referenceDateIso: "2026-12-17",
    });

    // Attiva Supabase Mock in modalità Online + intercetta global fetch per verificare 0 mutazioni Supabase/GCal
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://mock-iso.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "mock-service-role-iso";
    process.env.GCAL_WRITE_ENABLED = "1";

    const spyClient = {
      from(table) {
        const execEmpty = async () => ({ data: [], error: null });
        return {
          select() {
            return this;
          },
          eq() {
            return this;
          },
          in() {
            return this;
          },
          ilike() {
            return this;
          },
          or() {
            return this;
          },
          order() {
            return this;
          },
          limit() {
            return this;
          },
          abortSignal() {
            return this;
          },
          maybeSingle: async () => ({ data: null, error: null }),
          single: async () => ({ data: null, error: null }),
          upsert(rows) {
            sbClientMutationLog.push({ op: "upsert", table, rows });
            return { select: () => ({ single: execEmpty }), then: (r) => r({ data: rows, error: null }) };
          },
          insert(rows) {
            sbClientMutationLog.push({ op: "insert", table, rows });
            return { select: () => ({ single: execEmpty }), then: (r) => r({ data: rows, error: null }) };
          },
          update(patch) {
            sbClientMutationLog.push({ op: "update", table, patch });
            return {
              eq: () => ({
                eq: () => ({ select: async () => ({ data: [], error: null }) }),
                or: async () => ({ data: [], error: null }),
                select: async () => ({ data: [], error: null }),
              }),
              then: (r) => r({ data: [], error: null }),
            };
          },
          delete() {
            sbClientMutationLog.push({ op: "delete", table });
            return { eq: async () => ({ data: [], error: null }) };
          },
          then: (resolve) => resolve({ data: [], error: null }),
        };
      },
    };
    sbDb.setSupabaseClientFactoryForTest(() => spyClient);
    sbDb.setSupabaseSchemaCapabilitiesForTest(fullCaps());

    globalThis.fetch = async (input, init = {}) => {
      const url = typeof input === "string" ? input : input?.url || "";
      const method = String(init?.method || "GET").toUpperCase();
      if (url.includes("googleapis.com/calendar/v3")) {
        if (method !== "GET") {
          gcalNetworkCalls.push({ url, method });
        }
        return new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (url.includes(".supabase.co")) {
        if (["POST", "PATCH", "PUT", "DELETE"].includes(method) && !url.includes("/rest/v1/blackbox_logs")) {
          restNetworkMutationLog.push({ url, method });
        }
        return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return origFetch(input, init);
    };

    await setStaffCookie("admin");
    await demoPercorsoActions.seedAllDemoRolePlayAction();
    await demoPercorsoActions.advanceLiveDemoPhaseAction("wedding", 4);
    assert.equal(sbClientMutationLog.length, 0, "Seed / Advance Live Demo non deve generare alcuna scrittura Supabase");

    // Chiamate dirette ai gateway Supabase con record demo (devono restituire 0 righe)
    const demoStore = localDb.getStore();
    const demoClients = demoStore.clients.filter((c) => demoRolePlay.isDemoEntity(c));
    const demoQuotes = demoStore.quotes.filter((q) => demoRolePlay.isDemoEntity(q));
    await sbDb.upsertClientsToSupabase(demoClients);
    await sbDb.upsertQuotesToSupabase(demoQuotes);
    await sbDb.upsertAppointmentsToSupabase(demoStore.appointments.filter((a) => demoRolePlay.isDemoEntity(a)));
    await sbDb.upsertPaymentsToSupabase(demoStore.payments.filter((p) => demoRolePlay.isDemoEntity(p)));
    await sbDb.upsertServiceTicketsToSupabase(demoStore.service_tickets.filter((t) => demoRolePlay.isDemoEntity(t)));
    await sbDb.upsertExtraQuotesToSupabase(demoStore.extra_quotes.filter((e) => demoRolePlay.isDemoEntity(e)));

    // Azioni operative live su entità demo (pagamento Cassa, Ticket, Diario, Allegato B, Controfirma, Eliminazione bozza)
    const payRes = await paymentActions.recordPaymentAction({
      quote_id: "quote-demo-rp-w3",
      data_incasso: new Date().toISOString().slice(0, 10),
      importo_cents: 50000,
      metodo: "bonifico",
      incassato_da: "santo_stefano",
      natura: "ufficiale",
      riferimento: "TEST-DEMO-PAY",
    });
    assert.equal(payRes.success, true);
    assert.equal(payRes.payment.is_demo, true);
    assert.ok(payRes.payment.id.startsWith("pay-demo-"));

    const diaryRes = await clienteActions.saveWeddingDiaryAction({
      client_id: "client-demo-rp-w4",
      answers: { rito_tipo: "Simbolico tra gli aranci", ospiti_speciali: "Menu senza glutine per 2 ospiti" },
    });
    assert.equal(diaryRes.success, true);

    const chRes = await modificaActions.createQuoteChange(
      "quote-demo-rp-w4",
      [
        ...localDb.getQuoteLocal("quote-demo-rp-w4").items,
        { id: "add-demo-1", descrizione: "Violino in Giardino", quantita: 1, prezzo_unitario: 600 },
      ],
      "admin"
    );
    assert.equal(chRes.success, true);
    const cfmRes = await modificaActions.confirmQuoteChange(
      chRes.changeId,
      chRes.sig,
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
    );
    assert.equal(cfmRes.success, true, `confirmQuoteChange failed: ${JSON.stringify(cfmRes)}`);

    const csRes = await pendingActions.countersignContractAction("quote-demo-rp-w2");
    assert.equal(csRes.success, true, `countersignContractAction failed: ${JSON.stringify(csRes)}`);
    const delPendingRes = await pendingActions.deletePendingContractAction("quote-demo-rp-e2");
    assert.equal(delPendingRes.success, true, `deletePendingContractAction failed: ${JSON.stringify(delPendingRes)}`);

    const demoMutations = sbClientMutationLog.filter((m) => {
      const arr = Array.isArray(m.rows) ? m.rows : m.rows ? [m.rows] : [];
      return arr.length === 0 || arr.some((row) => demoRolePlay.isDemoEntity(row));
    });
    assert.equal(
      demoMutations.length,
      0,
      `Trovate mutazioni Supabase vietate su entità demo: ${JSON.stringify(demoMutations)}`
    );
    assert.equal(
      restNetworkMutationLog.length,
      0,
      `Trovate chiamate REST mutative Supabase su demo: ${JSON.stringify(restNetworkMutationLog)}`
    );

    // Verifica Google Calendar Write Guard anche con GCAL_WRITE_ENABLED="1"
    const s = localDb.getStore();
    s.google_calendar_auth = { connected: true, refresh_token: "fake-token" };
    localDb.saveStore(s);

    const g1 = await gcalEngine.pushContractToGCal({
      quoteId: "quote-demo-rp-w3",
      nome: "Lorenzo",
      cognome: "Marchetti",
      tipoEvento: "wedding",
      dataEvento: "2027-06-20",
    });
    const g2 = await gcalEngine.pushQuickOptionToGCal({
      quoteId: "quote-demo-rp-w2",
      nome: "Luca",
      cognome: "Moretti",
      tipoEvento: "wedding",
      dataEvento: "2027-08-15",
    });
    const g3 = await gcalEngine.pushAppointmentToGCal({
      id: "appt-demo-rp-w1",
      nome: "Marco",
      cognome: "Ferri",
      telefono: "333",
      dataAppuntamento: "2027-01-10",
      orarioAppuntamento: "10:30",
    });
    const g4 = await gcalEngine.deleteEntityFromGCal("contract", "quote-demo-rp-w3");
    assert.equal(g1.skipped, true);
    assert.equal(g2.skipped, true);
    assert.equal(g3.skipped, true);
    assert.equal(g4.skipped, true);
    assert.equal(gcalNetworkCalls.length, 0, "Zero chiamate HTTP verso Google Calendar per entità demo");

    // Verifica Statistiche 100% immuni dai dati demo
    const fullStore = localDb.getStore();
    const realClientsOnly = fullStore.clients.filter((c) => !demoRolePlay.isDemoEntity(c));
    const statsAfter = statsEngine.computeRealStatistics({
      quotes: fullStore.quotes,
      appointments: fullStore.appointments,
      extraQuotes: fullStore.extra_quotes,
      tickets: fullStore.service_tickets,
      totalClientsCount: realClientsOnly.length,
      referenceDateIso: "2026-12-17",
    });
    assert.deepEqual(statsAfter.totaliGlobali, statsBefore.totaliGlobali, "Le statistiche reali devono ignorare il 100% dei dati demo");
    assert.equal(statsAfter.events.some((e) => demoRolePlay.isDemoEntity(e)), false);
  } finally {
    globalThis.fetch = origFetch;
    if (prevSbUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = prevSbUrl;
    if (prevSbKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = prevSbKey;
    if (prevGCalWrite === undefined) delete process.env.GCAL_WRITE_ENABLED;
    else process.env.GCAL_WRITE_ENABLED = prevGCalWrite;

    sbDb.setSupabaseClientFactoryForTest(null);
    sbDb.setSupabaseSchemaCapabilitiesForTest(null);
    sbDb.resetSupabaseDbCachesForTest();
    cloudSync.invalidateCloudStoreHydration();
    dataHelper.invalidateDataCache();
    testCookieJar.clear();
    restoreLocalDatabases();
    mockR2.reset();
  }
});

test("4. RBAC 6 Ruoli + Anti-IDOR incrociato + Segreteria senza prezzi + Purge 10 collezioni safe", async () => {
  backupLocalDatabases();
  mockR2.reset();

  try {
    const cleanStore = {
      ...localDb.getStore(),
      clients: [
        { id: "cli-real-keep", nome: "Elena", cognome: "Reale", email: "elena@real.it", telefono: "3331110000" },
        { id: "client-od-real-keep", nome: "Sara", cognome: "OpenDay", email: "sara@real.it", telefono: "3332220000", tags: ["Open Day"] },
      ],
      quotes: [
        {
          id: "gcal-ev-real-1",
          client_id: "cli-real-keep",
          tipo_evento: "wedding",
          data_evento: "2027-07-10",
          status: "firmato",
          totale_calcolato: 14000,
          prezzo: 14000,
          items: [{ id: "m1", descrizione: "Menu Reale", quantita: 1, prezzo_unitario: 14000, totale: 14000 }],
        },
      ],
      appointments: [
        {
          id: "appt-real-keep-2",
          client_id: "cli-real-keep",
          tipo: "wedding",
          nome: "Elena",
          cognome: "Reale",
          telefono: "3331110000",
          dataOra: "2026-12-28T11:00",
          dataAppuntamento: "2026-12-28",
          orarioAppuntamento: "11:00",
          interesse: "esclusiva",
          canale: "telefono",
          stato: "confermato",
          created_at: new Date().toISOString(),
        },
      ],
      payments: [],
      service_tickets: [],
      extra_quotes: [],
      signed_contracts: [],
      quote_changes: [],
      wedding_diaries: [],
    };
    localDb.saveStore(cleanStore);

    await setStaffCookie("admin");
    await demoPercorsoActions.seedAllDemoRolePlayAction();

    // Non-admin bloccati sulle server action di /admin/demo-percorso
    for (const nonAdminRole of ["segreteria", "planner", "wedding", "privato", "storico"]) {
      await setStaffCookie(nonAdminRole);
      const deniedSeed = await demoPercorsoActions.seedAllDemoRolePlayAction();
      const deniedAdv = await demoPercorsoActions.advanceLiveDemoPhaseAction("wedding", 3);
      const deniedPurge = await demoPercorsoActions.purgeAllDemoRolePlayAction();
      assert.equal(deniedSeed.success, false, `Ruolo ${nonAdminRole} deve essere bloccato su seedAllDemoRolePlayAction`);
      assert.equal(deniedAdv.success, false, `Ruolo ${nonAdminRole} deve essere bloccato su advanceLiveDemoPhaseAction`);
      assert.equal(deniedPurge.success, false, `Ruolo ${nonAdminRole} deve essere bloccato su purgeAllDemoRolePlayAction`);
    }

    // Segreteria: calendario visibile ma prezzi completamente spogliati
    const segCal = await calendarioLoader.loadCalendarioPageData({ includeFinancials: false });
    const demoW4Cal = segCal.quotes.find((q) => q.id === "quote-demo-rp-w4");
    assert.ok(demoW4Cal, "Segreteria deve vedere l'evento demo sul calendario");
    assert.equal(demoW4Cal.prezzo, 0, "Segreteria non deve ricevere prezzo");
    assert.equal(demoW4Cal.totale_calcolato, 0, "Segreteria non deve ricevere totale_calcolato");
    assert.equal(demoW4Cal.items.length, 0, "Segreteria non deve ricevere items");
    assert.equal(segCal.signedPdfs.length, 0);

    // RBAC Estratto Conto PDF sui 6 ruoli
    const adminTok = await signSessionToken({ username: "admin", role: "admin", displayName: "Roberto Sola", defaultRedirect: "/admin" });
    const segTok = await signSessionToken({ username: "segreteria", role: "segreteria", displayName: "Segreteria", defaultRedirect: "/segreteria" });
    const plannerTok = await signSessionToken({ username: "planner", role: "planner", displayName: "Ilaria", defaultRedirect: "/planner" });
    const wedTok = await signSessionToken({ username: "wedding.demo", role: "wedding", displayName: "Demo Wedding", clientId: "demo1", clientMode: "wedding", defaultRedirect: "/cliente?id=demo1" });
    const privTok = await signSessionToken({ username: "privato.demo", role: "privato", displayName: "Demo Privato", clientId: "demo2", clientMode: "privato", defaultRedirect: "/cliente?id=demo2" });
    const stoTok = await signSessionToken({ username: "storico.demo", role: "storico", displayName: "Demo Storico", clientId: "demo4", clientMode: "storico", defaultRedirect: "/cliente?id=demo4" });

    assert.equal((await getEstrattoContoPdf(makeReq("https://x.it/api/estratto-conto?quoteId=quote-demo-rp-w4", { [SESSION_COOKIE_NAME]: adminTok }))).status, 200);
    assert.equal((await getEstrattoContoPdf(makeReq("https://x.it/api/estratto-conto?quoteId=quote-demo-rp-w4", { [SESSION_COOKIE_NAME]: segTok }))).status, 403);
    assert.equal((await getEstrattoContoPdf(makeReq("https://x.it/api/estratto-conto?quoteId=quote-demo-rp-w4", { [SESSION_COOKIE_NAME]: plannerTok }))).status, 403);

    const wedPdfRes = await getEstrattoContoPdf(makeReq("https://x.it/api/estratto-conto?quoteId=quote-demo-rp-w4", { [SESSION_COOKIE_NAME]: wedTok }));
    assert.equal(wedPdfRes.status, 200);
    assert.equal(Buffer.from(await wedPdfRes.arrayBuffer()).subarray(0, 5).toString("utf8"), "%PDF-");
    assert.equal((await getEstrattoContoPdf(makeReq("https://x.it/api/estratto-conto?quoteId=quote-demo-rp-e4", { [SESSION_COOKIE_NAME]: wedTok }))).status, 403, "Wedding demo non può aprire Battesimo");
    assert.equal((await getEstrattoContoPdf(makeReq("https://x.it/api/estratto-conto?quoteId=gcal-ev-real-1", { [SESSION_COOKIE_NAME]: wedTok }))).status, 403, "Wedding demo non può aprire evento reale");

    assert.equal((await getEstrattoContoPdf(makeReq("https://x.it/api/estratto-conto?quoteId=quote-demo-rp-e4", { [SESSION_COOKIE_NAME]: privTok }))).status, 200);
    assert.equal((await getEstrattoContoPdf(makeReq("https://x.it/api/estratto-conto?quoteId=quote-demo-rp-w4", { [SESSION_COOKIE_NAME]: privTok }))).status, 403, "Privato demo non può aprire Matrimonio");
    assert.equal((await getEstrattoContoPdf(makeReq("https://x.it/api/estratto-conto?quoteId=gcal-ev-real-1", { [SESSION_COOKIE_NAME]: privTok }))).status, 403);

    assert.equal((await getEstrattoContoPdf(makeReq("https://x.it/api/estratto-conto?quoteId=quote-demo-rp-w5", { [SESSION_COOKIE_NAME]: stoTok }))).status, 200);
    assert.equal((await getEstrattoContoPdf(makeReq("https://x.it/api/estratto-conto?quoteId=quote-demo-rp-e5", { [SESSION_COOKIE_NAME]: stoTok }))).status, 200);
    assert.equal((await getEstrattoContoPdf(makeReq("https://x.it/api/estratto-conto?quoteId=quote-demo-rp-w3", { [SESSION_COOKIE_NAME]: stoTok }))).status, 403);

    // Purge completo preserva i record reali e azzera i demo su tutte le 10 collezioni
    await setStaffCookie("admin");
    const purgeRes = await demoPercorsoActions.purgeAllDemoRolePlayAction();
    assert.equal(purgeRes.success, true);
    assert.equal(purgeRes.scenarios.length, 0);
    assert.equal(purgeRes.purged.removedClients, 15);

    const finalStore = localDb.getStore();
    assert.equal(finalStore.clients.some((c) => demoRolePlay.isDemoEntity(c)), false);
    assert.equal(finalStore.quotes.some((q) => demoRolePlay.isDemoEntity(q)), false);
    assert.equal(finalStore.appointments.some((a) => demoRolePlay.isDemoEntity(a)), false);
    assert.equal(finalStore.payments.some((p) => demoRolePlay.isDemoEntity(p)), false);
    assert.equal(finalStore.service_tickets.some((t) => demoRolePlay.isDemoEntity(t)), false);
    assert.equal(finalStore.extra_quotes.some((e) => demoRolePlay.isDemoEntity(e)), false);
    assert.equal(finalStore.signed_contracts.some((s) => demoRolePlay.isDemoEntity(s)), false);
    assert.equal(finalStore.quote_changes.some((ch) => demoRolePlay.isDemoEntity(ch)), false);
    assert.equal(finalStore.wedding_diaries.some((d) => demoRolePlay.isDemoEntity(d)), false);

    assert.ok(finalStore.clients.some((c) => c.id === "cli-real-keep"), "Cliente reale intatto");
    assert.ok(finalStore.clients.some((c) => c.id === "client-od-real-keep"), "Cliente Open Day reale intatto");
    assert.ok(finalStore.quotes.some((q) => q.id === "gcal-ev-real-1"), "Evento reale intatto");
    assert.ok(finalStore.appointments.some((a) => a.id === "appt-real-keep-2"), "Appuntamento reale intatto");
  } finally {
    cloudSync.invalidateCloudStoreHydration();
    dataHelper.invalidateDataCache();
    testCookieJar.clear();
    restoreLocalDatabases();
    mockR2.reset();
  }
});

test("5. Regressione completa sui 9 rilievi Critic: R2 hydrate demo preservation, prefissi 'quote-de', Cassa breakdown, IDOR /cliente, /api/pdf e /api/ricevuta, Coccola/Planner/Outbox guards", async () => {
  backupLocalDatabases();
  mockR2.reset();

  const prevSbUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const prevSbKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const origFetch = globalThis.fetch;

  try {
    localDb.saveStore({
      ...localDb.getStore(),
      clients: [
        { id: "cli-real-crit", nome: "Laura", cognome: "RealeCrit", email: "laura.crit@real.it", telefono: "3330009999" },
      ],
      quotes: [
        {
          id: "gcal-ev-real-crit",
          client_id: "cli-real-crit",
          tipo_evento: "wedding",
          data_evento: "2027-07-15",
          status: "firmato",
          totale_calcolato: 15000,
          prezzo: 15000,
          items: [{ id: "m1", descrizione: "Menu Crit Reale", quantita: 1, prezzo_unitario: 15000, totale: 15000 }],
        },
      ],
      appointments: [],
      payments: [],
      service_tickets: [],
      extra_quotes: [],
      signed_contracts: [],
      quote_changes: [],
      wedding_diaries: [],
    });

    await setStaffCookie("admin");
    await demoPercorsoActions.seedAllDemoRolePlayAction();
    // Porta Fase 4 entrambi i Live così esistono appointments, payments, service_tickets ed extra_quotes demo
    await demoPercorsoActions.advanceLiveDemoPhaseAction("wedding", 4);
    await demoPercorsoActions.advanceLiveDemoPhaseAction("eventi", 4);

    // #2 Prefisso 'quote-de' mai ambiguo + Fase 2 convertito resta pendente anche con Fase 3/4/5 firmati!
    assert.equal(demoRolePlay.getSafeQuoteUrlRef("quote-demo-rp-w2"), "quote-demo-rp-w2");
    assert.equal(demoRolePlay.getSafeQuoteUrlRef("12345678-1234-1234-1234-1234567890ab"), "12345678");
    assert.equal(demoRolePlay.findUniqueQuoteByIdOrPrefix(localDb.getStore().quotes, "quote-de"), undefined);

    const pendingContracts = localDb.getPendingContractsLocal();
    const pW2 = pendingContracts.find((p) => p.quoteId === "quote-demo-rp-w2");
    const pE2 = pendingContracts.find((p) => p.quoteId === "quote-demo-rp-e2");
    assert.ok(pW2, "Fase 2 Wedding deve rimanere in contratti pendenti");
    assert.ok(pE2, "Fase 2 Eventi deve rimanere in contratti pendenti");
    assert.equal(pW2.preventivo, "quote-demo-rp-w2", "Il codice preventivo demo pendente NON deve essere troncato a 'quote-de'");
    assert.ok(pW2.url.includes("preventivo=quote-demo-rp-w2&"), "URL pendente deve contenere l'ID completo quote-demo-rp-w2");
    assert.equal(pW2.url.includes("preventivo=quote-de&"), false, "URL pendente non deve contenere preventivo=quote-de troncato");
    assert.equal(pE2.preventivo, "quote-demo-rp-e2");

    // createClientEventQuoteLocal su cliente demo deve propagare is_demo e prefisso quote-demo-
    const createdForDemo = localDb.createClientEventQuoteLocal({
      client_id: "client-demo-rp-w1",
      tipo_evento: "wedding",
      data_evento: "2027-09-20",
      prezzo: 15000,
    });
    assert.ok(createdForDemo?.quote?.is_demo === true);
    assert.ok(String(createdForDemo?.quoteId || "").startsWith("quote-demo-"));
    assert.equal(demoRolePlay.getSafeQuoteUrlRef(createdForDemo.quoteId), createdForDemo.quoteId);

    const calAdmin = await calendarioLoader.loadCalendarioPageData({ includeFinancials: true });
    const w2Cal = calAdmin.quotes.find((q) => q.id === "quote-demo-rp-w2");
    assert.equal(w2Cal?.status, "convertito", "Fase 2 Wedding non deve essere marcata 'firmato' per collisione slice(0,8)");

    // #3 Cassa globale esclude is_demo sia da ripartizione ufficiale/extra che da conguaglio
    const cassaBreakdown = computeCassaGlobalBreakdown(
      [
        {
          is_demo: false,
          spettanza: { santo_stefano: 700000, iovino: 800000 },
          extra_quote: { totale_santo_stefano: 0, totale_iovino: 0 },
        },
        {
          is_demo: true,
          spettanza: { santo_stefano: 900000, iovino: 950000 },
          extra_quote: { totale_santo_stefano: 600, totale_iovino: 600 },
        },
      ],
      [
        { is_demo: false, stato: "valido", incassato_da: "santo_stefano", natura: "ufficiale", importo_cents: 150000 },
        { is_demo: true, stato: "valido", incassato_da: "iovino", natura: "ufficiale", importo_cents: 450000 },
        { is_demo: true, stato: "valido", incassato_da: "santo_stefano", natura: "extra", importo_cents: 120000 },
      ]
    );
    assert.equal(cassaBreakdown.totOffSp, 1500000);
    assert.equal(cassaBreakdown.totOffInc, 150000);
    assert.equal(cassaBreakdown.totExtSp, 0);
    assert.equal(cassaBreakdown.totExtInc, 0);
    assert.equal(cassaBreakdown.totGlobaleSp, 1500000);
    assert.equal(cassaBreakdown.totGlobaleInc, 150000);

    // #4 Guardia Anti-IDOR /cliente per ruoli demo & magic link
    const qW4 = localDb.getQuoteLocal("quote-demo-rp-w4");
    const qE4 = localDb.getQuoteLocal("quote-demo-rp-e4");
    const qReal = localDb.getQuoteLocal("gcal-ev-real-crit");
    assert.equal(demoRolePlay.isClientPortalAuthorized({ session: { role: "wedding", clientId: "demo1" }, clientSession: null, quoteOrClient: qW4 }), true);
    assert.equal(demoRolePlay.isClientPortalAuthorized({ session: { role: "wedding", clientId: "demo1" }, clientSession: null, quoteOrClient: qE4 }), false, "Wedding demo bloccato su Battesimo");
    assert.equal(demoRolePlay.isClientPortalAuthorized({ session: { role: "wedding", clientId: "demo1" }, clientSession: null, quoteOrClient: qReal }), false, "Wedding demo bloccato su cliente reale");
    assert.equal(demoRolePlay.isClientPortalAuthorized({ session: { role: "privato", clientId: "demo2" }, clientSession: null, quoteOrClient: qE4 }), true);
    assert.equal(demoRolePlay.isClientPortalAuthorized({ session: { role: "privato", clientId: "demo2" }, clientSession: null, quoteOrClient: qW4 }), false);
    assert.equal(demoRolePlay.isClientPortalAuthorized({ session: { role: "segreteria" }, clientSession: null, quoteOrClient: qW4 }), false);
    assert.equal(demoRolePlay.isClientPortalAuthorized({ session: { role: "planner" }, clientSession: null, quoteOrClient: qW4 }), false);
    assert.equal(demoRolePlay.isClientPortalAuthorized({ session: null, clientSession: { email: "laura.crit@real.it", clientId: "cli-real-crit" }, quoteOrClient: qReal }), true);
    assert.equal(demoRolePlay.isClientPortalAuthorized({ session: null, clientSession: { email: "intruder@x.it", clientId: "cli-other" }, quoteOrClient: qReal }), false);

    // #1 + #5 Test live Supabase mock: hydrateStoreFromCloud NON cancella demo in 4 tabelle + Planner/Coccola/acceptQuote/Outbox 0 scritture
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://mock-crit.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "mock-crit-key";
    const metaWrites = [];
    const tableWrites = [];

    const critSbClient = {
      from(table) {
        return {
          select() { return this; },
          eq() { return this; },
          in() { return this; },
          ilike() { return this; },
          order() { return this; },
          limit() { return this; },
          range() { return this; },
          abortSignal() { return this; },
          maybeSingle: async () => ({ data: null, error: null }),
          single: async () => ({ data: null, error: null }),
          upsert(rows) {
            tableWrites.push({ op: "upsert", table, rows });
            if (table === "gcal_sync_meta") metaWrites.push(...(Array.isArray(rows) ? rows : [rows]));
            return { select: () => ({ single: async () => ({ data: null, error: null }) }), then: (r) => r({ data: rows, error: null }) };
          },
          insert(rows) {
            tableWrites.push({ op: "insert", table, rows });
            return { select: () => ({ single: async () => ({ data: null, error: null }) }), then: (r) => r({ data: rows, error: null }) };
          },
          update(patch) {
            tableWrites.push({ op: "update", table, patch });
            return { eq: () => ({ then: (r) => r({ data: [], error: null }) }), then: (r) => r({ data: [], error: null }) };
          },
          then: (resolve) => {
            if (table === "appointments") {
              return resolve({ data: [{ id: "appt-real-sb-1", client_id: "cli-real-crit", tipo: "wedding", nome: "Laura", cognome: "RealeCrit", telefono: "333", data_ora: "2026-12-29T11:00", data_appuntamento: "2026-12-29", orario_appuntamento: "11:00", interesse: "esclusiva", canale: "sito_web", stato: "confermato", created_at: "2026-12-10T10:00:00Z" }], error: null });
            }
            if (table === "payments") {
              return resolve({ data: [{ id: "pay-real-sb-1", quote_id: "gcal-ev-real-crit", data_incasso: "2026-12-01", importo_cents: 150000, metodo: "bonifico", incassato_da: "santo_stefano", natura: "ufficiale", stato: "valido", registrato_da: "admin", created_at: "2026-12-01T10:00:00Z" }], error: null });
            }
            if (table === "service_tickets") {
              return resolve({ data: [{ id: "ticket-real-sb-1", quote_id: "gcal-ev-real-crit", client_id: "cli-real-crit", client_name: "Laura RealeCrit", servizi: [], stato: "nuovo", status: "nuovo", created_at: "2026-12-01T10:00:00Z" }], error: null });
            }
            if (table === "extra_quotes") {
              return resolve({ data: [{ id: "extra-real-sb-1", quote_id: "gcal-ev-real-crit", items: [], totale: 500, created_at: "2026-12-01T10:00:00Z", updated_at: "2026-12-01T10:00:00Z" }], error: null });
            }
            return resolve({ data: [], error: null });
          },
        };
      },
    };
    sbDb.setSupabaseClientFactoryForTest(() => critSbClient);
    sbDb.setSupabaseSchemaCapabilitiesForTest(fullCaps());
    globalThis.fetch = async (input, init = {}) => {
      const url = typeof input === "string" ? input : input?.url || "";
      if (url.includes(".supabase.co") && !url.includes("/rest/v1/blackbox_logs")) {
        const method = String(init?.method || "GET").toUpperCase();
        if (["POST", "PATCH", "PUT", "DELETE"].includes(method)) {
          tableWrites.push({ op: `rest:${method}`, url });
        }
        return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return origFetch(input, init);
    };

    cloudSync.invalidateCloudStoreHydration();
    await cloudSync.hydrateStoreFromCloud({ force: true });
    const afterHydrate = localDb.getStore();
    assert.ok(afterHydrate.appointments.some((a) => a.id === "appt-real-sb-1"), "Appuntamento reale caricato da Supabase");
    assert.ok(afterHydrate.appointments.some((a) => a.id === "appt-demo-rp-w1"), "Appuntamento demo preservato dopo hydrateStoreFromCloud");
    assert.ok(afterHydrate.payments.some((p) => p.quote_id === "quote-demo-rp-live-w"), "Payment demo preservato dopo hydrateStoreFromCloud");
    assert.ok(afterHydrate.service_tickets.some((t) => t.quote_id === "quote-demo-rp-w4"), "ServiceTicket demo preservato dopo hydrateStoreFromCloud");
    assert.ok(afterHydrate.extra_quotes.some((e) => e.quote_id === "quote-demo-rp-w4"), "ExtraQuote demo preservato dopo hydrateStoreFromCloud");

    // Reset tracking prima dei test Planner/Coccola/acceptQuote/Outbox
    metaWrites.length = 0;
    tableWrites.length = 0;

    await plannerActions.savePlannerNoteAction({ quoteId: "quote-demo-rp-w4", note: "Nota planner demo" });
    await eventiIdActions.saveCoccolaCustomTextAction({ quoteId: "quote-demo-rp-w4", templateKey: "conferma_visita", text: "Testo coccola demo" });
    await eventiIdActions.logCoccolaSentAction({ quoteId: "quote-demo-rp-w4", templateKey: "conferma_visita", channel: "whatsapp" });
    await acceptQuote("quote-demo-rp-w2");

    // DocumentVault con R2 down + skipGDrive su demo non deve parcheggiare su r2_outbox Supabase!
    mockR2.setFailover(true);
    const failVaultRes = await docVault.saveEncryptedDocumentToVault({
      kind: "contract_pdf",
      id: "quote-demo-rp-w3",
      fileName: "demo.pdf",
      contentType: "application/pdf",
      buffer: Buffer.from("%PDF-1.4 demo"),
      gdriveSubfolder: "Contratti Wedding",
      retryDelaysMs: [0],
      skipGDrive: true,
    });
    assert.equal(failVaultRes.ok, false, "Doc demo offline R2 non deve usare fallback r2_outbox Supabase");
    assert.equal(metaWrites.length, 0, `Zero scritture gcal_sync_meta per Planner/Coccola/Outbox demo: ${JSON.stringify(metaWrites)}`);
    const leakedDemoWrites = tableWrites.filter((w) => {
      if (w.op === "update" || String(w.op).startsWith("rest:")) return true;
      const rows = Array.isArray(w.rows) ? w.rows : [w.rows];
      return rows.some((r) => demoRolePlay.isDemoEntity(r));
    });
    assert.equal(leakedDemoWrites.length, 0, `Zero scritture Supabase su entità demo: ${JSON.stringify(leakedDemoWrites)}`);

    // #6 advanceLiveDemoPhaseAction segnala errore esplicito se R2 è giù
    await setStaffCookie("admin");
    const r2ErrAdv = await demoPercorsoActions.advanceLiveDemoPhaseAction("wedding", 5);
    assert.equal(r2ErrAdv.success, false, "advanceLiveDemoPhaseAction non deve restituire falso successo se R2 fallisce");
    mockR2.setFailover(false);

    // #7 /api/pdf/[id] e /api/ricevuta accessibili a ruoli demo sulla propria pista e 403 su pista opposta / reale
    const wedTok = await signSessionToken({ username: "wedding.demo", role: "wedding", displayName: "Demo W", clientId: "demo1", clientMode: "wedding", defaultRedirect: "/cliente?id=demo1" });
    const privTok = await signSessionToken({ username: "privato.demo", role: "privato", displayName: "Demo P", clientId: "demo2", clientMode: "privato", defaultRedirect: "/cliente?id=demo2" });
    const segTok = await signSessionToken({ username: "segreteria", role: "segreteria", displayName: "Seg", defaultRedirect: "/segreteria" });

    const pdfWedRes = await getContractPdfRoute(makeReq("https://x.it/api/pdf/quote-demo-rp-w4", { [SESSION_COOKIE_NAME]: wedTok }), { params: Promise.resolve({ id: "quote-demo-rp-w4" }) });
    assert.equal(pdfWedRes.status, 200);
    assert.equal(Buffer.from(await pdfWedRes.arrayBuffer()).subarray(0, 5).toString("utf8"), "%PDF-");
    assert.equal((await getContractPdfRoute(makeReq("https://x.it/api/pdf/quote-demo-rp-e4", { [SESSION_COOKIE_NAME]: wedTok }), { params: Promise.resolve({ id: "quote-demo-rp-e4" }) })).status, 403);
    assert.equal((await getContractPdfRoute(makeReq("https://x.it/api/pdf/gcal-ev-real-crit", { [SESSION_COOKIE_NAME]: wedTok }), { params: Promise.resolve({ id: "gcal-ev-real-crit" }) })).status, 403);
    assert.equal((await getContractPdfRoute(makeReq("https://x.it/api/pdf/quote-demo-rp-w4", { [SESSION_COOKIE_NAME]: segTok }), { params: Promise.resolve({ id: "quote-demo-rp-w4" }) })).status, 403);

    const ricPrivRes = await getRicevutaPdfRoute(makeReq("https://x.it/api/ricevuta?quoteId=quote-demo-rp-e4&step=1", { [SESSION_COOKIE_NAME]: privTok }));
    assert.equal(ricPrivRes.status, 200);
    assert.equal(Buffer.from(await ricPrivRes.arrayBuffer()).subarray(0, 5).toString("utf8"), "%PDF-");
    assert.equal((await getRicevutaPdfRoute(makeReq("https://x.it/api/ricevuta?quoteId=quote-demo-rp-w4&step=1", { [SESSION_COOKIE_NAME]: privTok }))).status, 403);
    assert.equal((await getRicevutaPdfRoute(makeReq("https://x.it/api/ricevuta?quoteId=gcal-ev-real-crit&step=1", { [SESSION_COOKIE_NAME]: privTok }))).status, 403);

    // #8 Verifica statica UI Phase 1 lead_visita + Phase 2 convertito su ClientDocuments.tsx & !p.is_demo su CassaClient.tsx:1847
    const clientDocsSrc = fs.readFileSync(path.join(projectRoot, "src/app/cliente/components/ClientDocuments.tsx"), "utf8");
    assert.ok(clientDocsSrc.includes('"convertito"'), "ClientDocuments deve supportare status convertito in Fase 2");
    assert.ok(clientDocsSrc.includes('"lead_visita"'), "ClientDocuments deve gestire Fase 1 pre-preventivo");
    const cassaClientSrc = fs.readFileSync(path.join(projectRoot, "src/app/admin/cassa/CassaClient.tsx"), "utf8");
    const cassaTotalsSrc = fs.readFileSync(path.join(projectRoot, "src/lib/cassaTotals.ts"), "utf8");
    assert.ok(
      /computeCassaGlobalBreakdown\(eventi,\s*payments\)/.test(cassaClientSrc) &&
        /<CompanySplitDashboard\s+scope="globale"/.test(cassaClientSrc) &&
        /!ev\?\.is_demo/.test(cassaTotalsSrc) &&
        /!p\.is_demo/.test(cassaTotalsSrc),
      "CassaClient Rendicontazione Globale Ufficiale deve escludere !ev.is_demo e !p.is_demo tramite computeCassaGlobalBreakdown"
    );

    const convertiSrc = fs.readFileSync(
      path.join(projectRoot, "src/app/admin/contratti/converti/page.tsx"),
      "utf8"
    );
    assert.ok(convertiSrc.includes("getSafeQuoteUrlRef"), "converti/page.tsx deve usare getSafeQuoteUrlRef");
    assert.ok(convertiSrc.includes("isDemoEntity"), "converti/page.tsx deve importare e usare isDemoEntity");
    assert.ok(convertiSrc.includes("!isDemoId"), "converti/page.tsx deve saltare Supabase su !isDemoId");
    assert.ok(
      /skipSupabase:\s*isDemoEntity\(quote\)/.test(convertiSrc),
      "converti/page.tsx deve passare skipSupabase: isDemoEntity(quote) a persistStoreToCloud"
    );
    assert.ok(
      !/quote\.id\.split\('-'\)\[0\]/.test(convertiSrc) &&
        /!isDemoEntity\(quote\)\s*&&\s*isUuidQuote/.test(convertiSrc),
      "converti/page.tsx non deve troncare quote.id senza guardia !isDemoEntity(quote) && isUuidQuote"
    );

    // #2B + #9 Flusso E2E POST /api/generate-pdf su pW2 (prezzo/preventivo/sig reali da getPendingContractsLocal)
    tableWrites.length = 0;
    metaWrites.length = 0;
    const prevGCalFlag = process.env.GCAL_WRITE_ENABLED;
    process.env.GCAL_WRITE_ENABLED = "1";
    try {
      const pdfSignReq = {
        json: async () => ({
          tipoContratto: "wedding",
          lingua: "it",
          preventivo: pW2.preventivo,
          prezzo: pW2.prezzo,
          sig: pW2.sig,
          datiCliente: {
            nome: "Luca",
            cognome: "Moretti [DEMO]",
            nome_sposo: "Luca Moretti",
            nome_sposa: "Valentina",
            data_evento: "2027-08-18",
          },
          firma_disegnata: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
        }),
      };
      const pdfGenRes = await postGeneratePdfRoute(pdfSignReq);
      assert.equal(pdfGenRes.status, 200, "POST /api/generate-pdf su pendente demo deve riuscire senza errori");
      assert.equal(localDb.getQuoteLocal("quote-demo-rp-w2")?.status, "in_attesa_controfirma", "Solo quote-demo-rp-w2 deve avanzare");
      assert.equal(localDb.getQuoteLocal("quote-demo-rp-e2")?.status, "convertito", "quote-demo-rp-e2 NON deve subire collisioni");
      const scW2 = (localDb.getStore().signed_contracts || []).find((s) => s.quote_id === "quote-demo-rp-w2");
      assert.ok(scW2 && scW2.is_demo === true && String(scW2.id).startsWith("sc-demo-"), "signed_contract demo deve preservare is_demo e prefisso sc-demo-");
      const postPdfDemoWrites = tableWrites.filter((w) => {
        if (w.op === "update" || String(w.op).startsWith("rest:")) return true;
        const rows = Array.isArray(w.rows) ? w.rows : [w.rows];
        return rows.some((r) => demoRolePlay.isDemoEntity(r));
      });
      assert.equal(postPdfDemoWrites.length, 0, "POST /api/generate-pdf su demo non deve toccare Supabase");
    } finally {
      if (prevGCalFlag === undefined) delete process.env.GCAL_WRITE_ENABLED;
      else process.env.GCAL_WRITE_ENABLED = prevGCalFlag;
    }

    // #6 purgeDemoDataAction propaga su R2 e impedisce resurrezione zombie su hydrateStoreFromCloud
    await purgeDemoDataAction();
    cloudSync.invalidateCloudStoreHydration();
    await cloudSync.hydrateStoreFromCloud({ force: true });
    const postPurgeStore = localDb.getStore();
    assert.equal(postPurgeStore.clients.some((c) => demoRolePlay.isDemoEntity(c)), false, "Nessun zombie client demo dopo hydrate post-purge");
    assert.equal(postPurgeStore.signed_contracts.some((s) => demoRolePlay.isDemoEntity(s)), false, "Nessun zombie signed_contract demo dopo purge");
  } finally {
    globalThis.fetch = origFetch;
    if (prevSbUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = prevSbUrl;
    if (prevSbKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = prevSbKey;

    sbDb.setSupabaseClientFactoryForTest(null);
    sbDb.setSupabaseSchemaCapabilitiesForTest(null);
    sbDb.resetSupabaseDbCachesForTest();
    cloudSync.invalidateCloudStoreHydration();
    dataHelper.invalidateDataCache();
    testCookieJar.clear();
    restoreLocalDatabases();
    mockR2.reset();
  }
});
