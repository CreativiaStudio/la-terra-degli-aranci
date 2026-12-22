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
const segreteriaActions = loadModule("src/app/segreteria/actions.ts");
const localDb = loadModule("src/lib/localDb.ts");
const sb = loadModule("src/lib/supabase.ts");
const { signSessionToken, SESSION_COOKIE_NAME } = loadModule("src/lib/session.ts");

async function setAdminCookie() {
  testCookieJar.clear();
  const tok = await signSessionToken({
    username: "admin",
    role: "admin",
    displayName: "Admin",
    defaultRedirect: "/admin",
  });
  testCookieJar.set(SESSION_COOKIE_NAME, tok);
}

test("1. Brand Vault e guardie Zero-Prezzi su tutti i file multiutente modificati", () => {
  const files = [
    "src/lib/demoRolePlay.ts",
    "src/app/admin/demo-percorso/DemoPercorsoClient.tsx",
    "src/app/segreteria/page.tsx",
    "src/app/segreteria/actions.ts",
    "src/app/segreteria/SegreteriaClient.tsx",
    "src/app/planner/page.tsx",
    "src/app/planner/PlannerClient.tsx",
    "src/app/admin/cassa/page.tsx",
    "src/app/admin/cassa/CassaClient.tsx",
  ];
  const forbidden = [
    /\bbanquetting\b/i,
    /\btenuta\b/i,
    /\bceliachia\b/i,
    /\brevoca\s+opzione\b/i,
    /\brevoca\s+contratto\b/i,
    /Elena\s*\(?.*Planner|Coordinatrice\s+Elena/i,
  ];
  for (const rel of files) {
    const content = fs.readFileSync(path.join(projectRoot, rel), "utf8");
    for (const pat of forbidden) {
      assert.equal(pat.test(content), false, `Trovato termine vietato ${pat} in ${rel}`);
    }
  }

  const segPage = fs.readFileSync(path.join(projectRoot, "src/app/segreteria/page.tsx"), "utf8");
  assert.match(segPage, /includeFinancials:\s*false/, "SegreteriaPage deve mantenere includeFinancials: false");
  assert.match(segPage, /initialFocusAppointmentId=\{appointmentId\}/);

  const segClient = fs.readFileSync(path.join(projectRoot, "src/app/segreteria/SegreteriaClient.tsx"), "utf8");
  assert.match(segClient, /function CoppiaFocusCard\(/);
  assert.match(segClient, /Coppia in Focus · Vista Segreteria iPad · Zero Prezzi/);
  assert.match(segClient, /Preferenze &amp; intolleranze alimentari lievi/);
  const focusFnStart = segClient.indexOf("function CoppiaFocusCard(");
  const focusFnEnd = segClient.indexOf("function AppuntamentoCard(", focusFnStart);
  const focusFnSrc = segClient.slice(focusFnStart, focusFnEnd);
  assert.doesNotMatch(focusFnSrc, /totale_calcolato|importo_caparra|prezzo|€/i, "CoppiaFocusCard deve restare priva di dati economici");

  const plannerClient = fs.readFileSync(path.join(projectRoot, "src/app/planner/PlannerClient.tsx"), "utf8");
  assert.match(plannerClient, /Coppia in Focus · Vista Planner \(Zero Prezzi\)/);
  assert.match(plannerClient, /useState<PlannerEvent \| null>\(\s*initialFocusedEvent\s*\)/);

  const demoClient = fs.readFileSync(path.join(projectRoot, "src/app/admin/demo-percorso/DemoPercorsoClient.tsx"), "utf8");
  assert.match(demoClient, /\{Boolean\(scenario\.quoteId\)\s*&&\s*\(\s*<a href=\{scenario\.links\.cassa\}/);
  assert.match(demoClient, /Segreteria \(iPad · Scheda Coppia\)/);
  assert.match(demoClient, /Planner \(Dossier Coppia\)/);
});

test("2. describeRolePlayScenarios genera deep-link mirati per Fase 1..5", () => {
  const refIso = "2026-12-22";
  const staticBundle = demoRolePlay.buildStaticRolePlayBundle(refIso);
  const liveW1 = demoRolePlay.buildLiveRolePlayBundle("wedding", 1, refIso);
  const liveE1 = demoRolePlay.buildLiveRolePlayBundle("eventi", 1, refIso);

  const fakeStore = {
    clients: [...staticBundle.clients, ...liveW1.clients, ...liveE1.clients],
    quotes: [...staticBundle.quotes, ...liveW1.quotes, ...liveE1.quotes],
    appointments: [...staticBundle.appointments, ...liveW1.appointments, ...liveE1.appointments],
    payments: [...staticBundle.payments, ...liveW1.payments, ...liveE1.payments],
    extra_quotes: [...staticBundle.extra_quotes, ...liveW1.extra_quotes, ...liveE1.extra_quotes],
  };

  const summaries = demoRolePlay.describeRolePlayScenarios(fakeStore, refIso);
  for (const key of ["rp-live-w", "rp-w1", "rp-e1"]) {
    const sc = summaries.find((s) => s.key === key);
    assert.ok(sc, `Scenario ${key} mancante`);
    assert.equal(sc.quoteId, null, `${key} Fase 1 non deve avere quoteId`);
    assert.ok(sc.appointmentId, `${key} Fase 1 deve avere appointmentId`);
    assert.equal(
      sc.links.segreteria,
      `/segreteria?tab=agenda&appointmentId=${encodeURIComponent(sc.appointmentId)}&clientId=${encodeURIComponent(sc.clientId)}`
    );
    assert.match(sc.links.calendario, /^\/admin\/calendario\?month=\d{4}-\d{2}&date=\d{4}-\d{2}-\d{2}&view=giorno$/);
  }

  for (const key of ["rp-w4", "rp-w5", "rp-e4", "rp-e5"]) {
    const sc = summaries.find((s) => s.key === key);
    assert.ok(sc && sc.quoteId && sc.eventDateIso, `Scenario ${key} incompleto`);
    assert.equal(
      sc.links.planner,
      `/planner?quoteId=${encodeURIComponent(sc.quoteId)}&clientId=${encodeURIComponent(sc.clientId)}`
    );
    assert.equal(
      sc.links.cassa,
      `/admin/cassa?tab=societa&quoteId=${encodeURIComponent(sc.quoteId)}`
    );
    assert.equal(
      sc.links.calendario,
      `/admin/calendario?month=${sc.eventDateIso.slice(0, 7)}&date=${sc.eventDateIso}&view=giorno`
    );
  }

  // Verifica avanzamento Live Wedding -> Fase 4
  const liveW4 = demoRolePlay.buildLiveRolePlayBundle("wedding", 4, refIso);
  const storeW4 = {
    clients: [...liveW4.clients],
    quotes: [...liveW4.quotes],
    appointments: [...liveW4.appointments],
    payments: [...liveW4.payments],
    extra_quotes: [...liveW4.extra_quotes],
  };
  const [scW4] = demoRolePlay.describeRolePlayScenarios(storeW4, refIso);
  assert.equal(scW4.phase, 4);
  assert.equal(scW4.links.planner, `/planner?quoteId=quote-demo-rp-live-w&clientId=client-demo-rp-live-w`);
  assert.equal(scW4.links.cassa, `/admin/cassa?tab=societa&quoteId=quote-demo-rp-live-w`);
});

test("3. Azioni Segreteria su appt-demo-rp-live-w persistono in R2 e fanno 0 scritture Supabase", async () => {
  backupLocalDatabases();
  mockR2.reset();

  const origGetServiceSupabase = sb.getServiceSupabase;
  const origFetch = globalThis.fetch;
  const sbMutations = [];

  try {
    globalThis.fetch = async (input, init) => {
      const url = String(typeof input === "string" ? input : input?.url || "");
      const method = String(init?.method || "GET").toUpperCase();
      if (url.includes("supabase") && ["POST", "PUT", "PATCH", "DELETE"].includes(method)) {
        sbMutations.push({ url, method, body: init?.body });
      }
      return origFetch(input, init);
    };
    sb.getServiceSupabase = () => ({
      from: (table) => ({
        insert: async (rows) => { sbMutations.push({ table, op: "insert", rows }); return { error: null }; },
        upsert: async (rows) => { sbMutations.push({ table, op: "upsert", rows }); return { error: null }; },
        update: (rows) => ({ eq: async () => { sbMutations.push({ table, op: "update", rows }); return { error: null }; } }),
        delete: () => ({ eq: async () => { sbMutations.push({ table, op: "delete" }); return { error: null }; } }),
      }),
    });

    await setAdminCookie();
    const seeded = await demoPercorsoActions.seedAllDemoRolePlayAction();
    assert.equal(seeded.success, true);

    const stRes = await segreteriaActions.updateAppointmentStatoAction("appt-demo-rp-live-w", "effettuato");
    assert.equal(stRes.success, true, stRes.error);
    assert.equal(localDb.getAppointmentLocal("appt-demo-rp-live-w")?.stato, "effettuato");

    const detRes = await segreteriaActions.updateAppointmentDetailsAction("appt-demo-rp-live-w", {
      ospitiPrevisti: 145,
      note: "Verifica focus scheda Segreteria iPad",
    });
    assert.equal(detRes.success, true, detRes.error);
    assert.equal(localDb.getAppointmentLocal("appt-demo-rp-live-w")?.ospitiPrevisti, 145);

    const tourRes = await segreteriaActions.toggleAppointmentTourServiceAction(
      "appt-demo-rp-live-w",
      "L'Agrumeto Storico"
    );
    assert.equal(tourRes.success, true, tourRes.message);
    assert.equal(tourRes.active, true);

    const prefRes = await segreteriaActions.saveAppointmentPreferencesAction("appt-demo-rp-live-w", {
      stileMood: "Botanico Chic & Agrumi",
      spaziSelezionati: ["Agrumeto Storico", "Sala Bianca"],
      tipoCerimonia: "Rito Simbolico in Location",
      serviziInteresse: ["Open Bar Illimitato"],
      preferenzeServizi: ["L'Agrumeto Storico"],
      dateCandidate: ["2027-07-17"],
      mesePreferenza: "2027-07",
      musicaNote: "Quartetto acustico",
      celiaciNote: "2 ospiti vegetariani",
      noteGenerali: "Preferenza per tramonto in giardino",
    });
    assert.equal(prefRes.success, true, prefRes.message);

    // Verifica persistenza effettiva nello snapshot R2 mock (almeno 1 PUT per seed + azioni segreteria)
    const r2Puts = mockR2.callHistory.filter((c) => c.action === "PUT");
    assert.ok(r2Puts.length >= 4, `Cloudflare R2 mock deve ricevere i salvataggi dello snapshot (trovati ${r2Puts.length} PUT)`);
    // Verifica zero scritture Supabase su record demo
    assert.equal(
      sbMutations.length,
      0,
      `Trovate mutazioni Supabase vietate su appuntamento demo: ${JSON.stringify(sbMutations)}`
    );
  } finally {
    sb.getServiceSupabase = origGetServiceSupabase;
    globalThis.fetch = origFetch;
    testCookieJar.clear();
    mockR2.reset();
    restoreLocalDatabases();
  }
});
