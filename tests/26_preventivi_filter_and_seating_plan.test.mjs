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

const { isVisibleInPreventiviOverview } = loadModule("src/lib/preventiviFilter.ts");
const seating = loadModule("src/lib/seatingPlan.ts");
const sbDb = loadModule("src/lib/supabaseDb.ts");
const clienteActions = loadModule("src/app/cliente/actions.ts");
const demoRolePlay = loadModule("src/lib/demoRolePlay.ts");
const demoPercorsoActions = loadModule("src/app/admin/demo-percorso/actions.ts");
const localDb = loadModule("src/lib/localDb.ts");
const cloudSync = loadModule("src/lib/cloudStoreSync.ts");
const { signSessionToken, SESSION_COOKIE_NAME } = loadModule("src/lib/session.ts");

async function setRoleCookie(role, extra = {}) {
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

test("1. Brand Vault Guard su preventiviFilter, seatingPlan e GuestManager", () => {
  const files = [
    "src/lib/preventiviFilter.ts",
    "src/lib/seatingPlan.ts",
    "src/app/cliente/components/GuestManager.tsx",
  ];
  const forbidden = [
    /\bbanquetting\b/i,
    /\btenuta\b/i,
    /\bceliachia\b/i,
    /\bceliaco\b/i,
    /\brevoca\s+opzione\b/i,
    /\brevoca\s+contratto\b/i,
  ];
  for (const rel of files) {
    const txt = fs.readFileSync(path.join(projectRoot, rel), "utf8");
    for (const pat of forbidden) {
      assert.equal(pat.test(txt), false, `Trovato termine vietato ${pat} in ${rel}`);
    }
  }
});

test("2. isVisibleInPreventiviOverview esclude gcal-opt-hist €0 e segnaposto GCal €0, mantiene preventivi reali e Percorso C", () => {
  assert.equal(isVisibleInPreventiviOverview(null), false);
  assert.equal(
    isVisibleInPreventiviOverview({
      id: "gcal-opt-hist-abc123",
      source: "option_history_snapshot",
      fase_contratto: "opzione_storico",
      status: "scaduto",
      prezzo: 0,
      totale_calcolato: 0,
    }),
    false
  );
  assert.equal(
    isVisibleInPreventiviOverview({
      id: "opt-123",
      is_option_deadline: true,
      totale_calcolato: 0,
    }),
    false
  );
  assert.equal(
    isVisibleInPreventiviOverview({
      id: "gcal-ev-999",
      source: "google_calendar",
      status: "firmato",
      totale_calcolato: 0,
      items: [],
    }),
    false
  );
  assert.equal(
    isVisibleInPreventiviOverview({
      id: "gcal-ev-888",
      source: "google_calendar",
      status: "firmato",
      totale_calcolato: 14500,
      items: [],
    }),
    true
  );
  assert.equal(
    isVisibleInPreventiviOverview({
      id: "quote-demo-rp-p1",
      source: "tablet_segreteria",
      status: "bozza_visita",
      totale_calcolato: 0,
    }),
    true
  );
  assert.equal(
    isVisibleInPreventiviOverview({
      id: "quote-demo-rp-p2",
      source: "preventivatore_2026",
      status: "inviato",
      totale_calcolato: 16080,
    }),
    true
  );
  assert.equal(
    isVisibleInPreventiviOverview({
      id: "quote-demo-rp-p3",
      source: "preventivatore_2026",
      status: "accettato",
      totale_calcolato: 8400,
    }),
    true
  );
});

test("3. supabaseDb schema resilience: omette sconto_fisso se hasQuotesScontoFisso=false, lo preserva se true", async () => {
  const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://mock-sconto.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "mock-key-sconto";

  const selectedCols = [];
  const upsertedPayloads = [];

  const mockClient = {
    from(table) {
      let cols = "*";
      const builder = {
        select(c = "*") {
          cols = c;
          if (table === "quotes") selectedCols.push(c);
          return builder;
        },
        upsert(rows) {
          if (table === "quotes") upsertedPayloads.push(...(Array.isArray(rows) ? rows : [rows]));
          return Promise.resolve({ data: rows, error: null });
        },
        eq() { return builder; },
        gte() { return builder; },
        lte() { return builder; },
        in() { return builder; },
        ilike() { return builder; },
        order() { return builder; },
        range() { return builder; },
        limit() { return builder; },
        maybeSingle: async () => ({
          data: table === "quotes" ? { id: "q-test-1", sconto_fisso: 500, prezzo: 15000 } : null,
          error: null,
        }),
        then: (resolve) => resolve({ data: [], error: null }),
      };
      return builder;
    },
  };

  try {
    sbDb.setSupabaseClientFactoryForTest(() => mockClient);
    sbDb.setSupabaseSchemaCapabilitiesForTest({
      online: true,
      hasClientsBase: true,
      hasClientsExtended: true,
      hasQuotesBase: true,
      hasQuotesExtended: true,
      hasQuotesScontoFisso: false,
      hasAppointmentsTable: true,
      hasGCalEventsTable: true,
      hasPaymentsTable: true,
      hasServiceTicketsTable: true,
      hasExtraQuotesTable: true,
      hasGCalSyncMetaTable: true,
      checkedAt: Date.now(),
    });

    await sbDb.fetchAllQuotesFromSupabase(true);
    await sbDb.getQuoteByIdFromSupabase("q-test-1");
    await sbDb.fetchCalendarQuotesWindowFromSupabase("2026-01-01", "2027-01-01", true);
    await sbDb.upsertQuotesToSupabase([
      { id: "q-real-1", tipo_evento: "wedding", prezzo: 15000, sconto_fisso: 500, status: "inviato" },
    ]);

    assert.ok(selectedCols.length >= 3);
    for (const c of selectedCols) {
      assert.equal(c.includes("sconto_fisso"), false, `Non deve selezionare sconto_fisso: ${c}`);
    }
    assert.equal(Object.prototype.hasOwnProperty.call(upsertedPayloads[0], "sconto_fisso"), false);

    // Con hasQuotesScontoFisso: true deve includerlo
    selectedCols.length = 0;
    upsertedPayloads.length = 0;
    sbDb.setSupabaseSchemaCapabilitiesForTest({
      online: true,
      hasClientsBase: true,
      hasClientsExtended: true,
      hasQuotesBase: true,
      hasQuotesExtended: true,
      hasQuotesScontoFisso: true,
      hasAppointmentsTable: true,
      hasGCalEventsTable: true,
      hasPaymentsTable: true,
      hasServiceTicketsTable: true,
      hasExtraQuotesTable: true,
      hasGCalSyncMetaTable: true,
      checkedAt: Date.now(),
    });

    await sbDb.fetchAllQuotesFromSupabase(true);
    await sbDb.upsertQuotesToSupabase([
      { id: "q-real-2", tipo_evento: "wedding", prezzo: 15000, sconto_fisso: 750, status: "inviato" },
    ]);
    assert.equal(selectedCols[0].includes("sconto_fisso"), true);
    assert.equal(upsertedPayloads[0].sconto_fisso, 750);
  } finally {
    sbDb.setSupabaseClientFactoryForTest(null);
    sbDb.setSupabaseSchemaCapabilitiesForTest(null);
    sbDb.resetSupabaseDbCachesForTest();
    if (prevUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = prevUrl;
    if (prevKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
  }
});

test("4. seatingPlan helper puro: defaults demo/reale, sanitize, bulk parse, auto-assign e summary", () => {
  const demoPlan = seating.createDefaultSeatingPlan({ isDemo: true });
  assert.equal(demoPlan.tables.length, 4);
  assert.ok(demoPlan.guests.length >= 8);

  const realPlan = seating.createDefaultSeatingPlan({ isDemo: false });
  assert.equal(realPlan.tables.length, 4);
  assert.equal(realPlan.guests.length, 0, "Cliente reale nuovo deve partire con 0 invitati finti");

  const sanitized = seating.sanitizeSeatingPlan({
    tables: [{ id: "t1", name: "Tavolo Prova", shape: "bad", capacity: 999 }],
    guests: [
      { id: "g1", name: "Luca", group: "Amici", category: "Adulto", rsvp: "confermato", dietary: "Nessuna", tableId: "t-inesistente" },
      { id: "g2", name: "", tableId: "t1" },
    ],
  });
  assert.equal(sanitized.tables[0].shape, "round");
  assert.equal(sanitized.tables[0].capacity, 40);
  assert.equal(sanitized.guests.length, 1);
  assert.equal(sanitized.guests[0].tableId, null, "tableId orfano deve essere azzerato");

  const bulk = seating.parseBulkGuestsText(
    "Mario Rossi, Famiglia Sposa, Vegetariano\nSofia Conti; Famiglia Sposo; Bambino\nLeo Verdi, Amici, Seggiolone\nGiulia Neri",
    "Colleghi"
  );
  assert.equal(bulk.length, 4);
  assert.equal(bulk[0].group, "Famiglia Sposa");
  assert.equal(bulk[0].dietary, "Vegetariano");
  assert.equal(bulk[1].category, "Bambino (3-12)");
  assert.equal(bulk[2].highChair, true);
  assert.equal(bulk[3].group, "Colleghi");

  const autoRes = seating.autoAssignUnassignedGuests({
    version: 1,
    updatedAt: new Date().toISOString(),
    tables: [
      { id: "ta", name: "Tavolo A", shape: "round", capacity: 2 },
      { id: "tb", name: "Tavolo B", shape: "round", capacity: 4 },
    ],
    guests: [
      { id: "g1", name: "A1", group: "Amici", category: "Adulto", rsvp: "confermato", dietary: "Nessuna", tableId: null },
      { id: "g2", name: "A2", group: "Amici", category: "Adulto", rsvp: "confermato", dietary: "Vegano", tableId: null },
      { id: "g3", name: "A3", group: "Amici", category: "Adulto", rsvp: "confermato", dietary: "Nessuna", tableId: null },
      { id: "g4", name: "No", group: "Amici", category: "Adulto", rsvp: "rifiutato", dietary: "Nessuna", tableId: null },
    ],
  });
  assert.equal(autoRes.assignedNow, 3);
  assert.equal(autoRes.remainingUnassigned, 0);
  // I 3 amici confermati devono stare tutti sullo stesso Tavolo B (capienza 4)
  assert.equal(autoRes.plan.guests[0].tableId, "tb");
  assert.equal(autoRes.plan.guests[1].tableId, "tb");
  assert.equal(autoRes.plan.guests[2].tableId, "tb");
  assert.equal(autoRes.plan.guests[3].tableId, null, "Ospite declinato non va seduto");

  const sum = seating.computeSeatingSummary(autoRes.plan);
  assert.equal(sum.assignedCount, 3);
  assert.equal(sum.declinedGuests, 1);
  assert.equal(sum.dietaryCounts.Vegano, 1);
  assert.equal(sum.overCapacityTables.length, 0);
});

test("5. saveSeatingPlanAction E2E: isolamento demo (0 scritture Supabase), RBAC e freeze -10gg", async () => {
  backupLocalDatabases();
  mockR2.reset();
  const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://mock-seat.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "mock-key-seat";

  const sbWrites = [];
  const spySb = {
    from(table) {
      return {
        select() { return this; },
        eq() { return this; },
        maybeSingle: async () => ({ data: null, error: null }),
        upsert(rows) { sbWrites.push({ table, rows }); return Promise.resolve({ data: rows, error: null }); },
        insert(rows) { sbWrites.push({ table, rows }); return Promise.resolve({ data: rows, error: null }); },
        update(patch) { sbWrites.push({ table, patch }); return { eq: async () => ({ data: [], error: null }) }; },
        then: (r) => r({ data: [], error: null }),
      };
    },
  };
  sbDb.setSupabaseClientFactoryForTest(() => spySb);

  try {
    await setRoleCookie("admin");
    await demoPercorsoActions.seedAllDemoRolePlayAction();

    const samplePlan = seating.createDefaultSeatingPlan({ isDemo: true });
    samplePlan.tables.push({ id: "t-custom", name: "Tavolo Limoni", shape: "imperial", capacity: 12, zone: "Terrazza" });

    // Segreteria e Planner bloccati
    await setRoleCookie("segreteria");
    const segRes = await clienteActions.saveSeatingPlanAction({
      clientId: "client-demo-rp-w4",
      quoteId: "quote-demo-rp-w4",
      seatingPlan: samplePlan,
    });
    assert.equal(segRes.success, false);

    await setRoleCookie("planner");
    const plRes = await clienteActions.saveSeatingPlanAction({
      clientId: "client-demo-rp-w4",
      quoteId: "quote-demo-rp-w4",
      seatingPlan: samplePlan,
    });
    assert.equal(plRes.success, false);

    // Wedding demo autorizzato sulla Fase 4 (non congelata) -> salva locale/R2 con 0 scritture Supabase
    await setRoleCookie("wedding", { clientId: "demo1", clientMode: "wedding" });
    const okRes = await clienteActions.saveSeatingPlanAction({
      clientId: "client-demo-rp-w4",
      quoteId: "quote-demo-rp-w4",
      seatingPlan: samplePlan,
    });
    assert.equal(okRes.success, true, okRes.error);
    assert.equal(okRes.data.tables.some((t) => t.name === "Tavolo Limoni"), true);
    assert.equal(sbWrites.length, 0, "Piano tavoli demo non deve scrivere nulla su Supabase");
    const savedDiary = localDb.getWeddingDiaryLocal("client-demo-rp-w4");
    assert.equal(savedDiary?.answers?.seating_plan?.tables?.some((t) => t.name === "Tavolo Limoni"), true);

    // Wedding demo bloccato su scenario Fase 5 congelato (-10gg, eventDaysOffset: 5)
    const frozenRes = await clienteActions.saveSeatingPlanAction({
      clientId: "client-demo-rp-w5",
      quoteId: "quote-demo-rp-w5",
      seatingPlan: samplePlan,
    });
    assert.equal(frozenRes.success, false, "Sotto -10gg il cliente non può modificare il piano tavoli");

    // Admin cross-check: sbloccato anche su demo
    assert.equal(demoRolePlay.isDemoEntity(localDb.getQuoteLocal("quote-demo-rp-w4")), true);
  } finally {
    sbDb.setSupabaseClientFactoryForTest(null);
    sbDb.setSupabaseSchemaCapabilitiesForTest(null);
    sbDb.resetSupabaseDbCachesForTest();
    cloudSync.invalidateCloudStoreHydration();
    testCookieJar.clear();
    restoreLocalDatabases();
    mockR2.reset();
    if (prevUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = prevUrl;
    if (prevKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
  }
});
