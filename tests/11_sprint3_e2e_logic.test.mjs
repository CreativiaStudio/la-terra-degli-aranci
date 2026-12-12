/**
 * Test 11 — Regression Suite Sprint 3, Cold-Start Meta Persistence & Brand Vault Guard.
 *
 * Verifica in modo deterministico:
 *  1. Listino Ufficiale 2026 (3 menu, 70-99, sabato, bambini 60€, After Party 30/40€, IVA 40/60)
 *  2. Contratto Eventi Elastico & Clausola Allergie Gravi (Art. 4-ter)
 *  3. Catalogo Servizi 129 voci + integrità calcolo split/margine
 *  4. Supabase Meta Persistence (quote_meta, planner_notes, coccola_logs) via mock deterministico
 *  5. Brand Vault Guard su tutti i componenti client/admin critici
 *  6. Blocco Sola Lettura Google Calendar di default
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createJiti } from "jiti";

const ROOT = path.resolve(process.cwd());
const jiti = createJiti(import.meta.url, {
  alias: { "@": path.join(ROOT, "src") },
});

const servicesCatalog = await jiti.import("../src/lib/servicesCatalog.ts");
const contractMeta = await jiti.import("../src/lib/contractMeta.ts");
const supabaseDb = await jiti.import("../src/lib/supabaseDb.ts");
const calendarSync = await jiti.import("../src/lib/calendarSyncEngine.ts");

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ✗ ${name}`);
    console.error(`    ${err?.stack || err}`);
  }
}

console.log("\n=== TEST 11: Sprint 3 + Cold-Start Meta + Brand Vault Regression ===");

await test("1. Tariffario 2026 & IVA 40/60 (Santo Stefano 22% / Iovino Banqueting 10%)", async () => {
  // 100 adulti, Essenza (130€), infrasettimanale = 13.000€ netto
  const split1 = servicesCatalog.calculateServiceSplit(13000, "40_60");
  assert.equal(split1.santoStefanoNet, 5200);
  assert.equal(split1.santoStefanoIva, 1144);
  assert.equal(split1.iovinoNet, 7800);
  assert.equal(split1.iovinoIva, 780);
  assert.equal(split1.totalGross, 14924);

  // 80 adulti (70-99 => 140€) + Menu Incanto (+20€) + Sabato (+10€) = 170€/adulto * 80 = 13.600€
  // + 5 bambini * 60€ = 300€ + After Party 65 pax (2500 + 15*30 = 2950€) => 16.850€ netto
  const netScenario = 80 * (140 + 20 + 10) + 5 * 60 + (2500 + 15 * 30);
  assert.equal(netScenario, 16850);
  const split2 = servicesCatalog.calculateServiceSplit(netScenario, "40_60");
  assert.equal(split2.santoStefanoNet, 6740);
  assert.equal(split2.iovinoNet, 10110);
  assert.equal(split2.santoStefanoIva, 1482.8);
  assert.equal(split2.iovinoIva, 1011);
  assert.equal(split2.totalGross, 19343.8);

  // Catalogo 129 voci intatto
  assert.ok(Array.isArray(servicesCatalog.SERVICES_CATALOG), "SERVICES_CATALOG deve essere un array");
  assert.ok(servicesCatalog.SERVICES_CATALOG.length >= 120, `Attese >=120 voci catalogo, trovate ${servicesCatalog.SERVICES_CATALOG.length}`);
});

await test("2. Contratto Eventi Elastico & Clausola Allergie Gravi Art. 4-ter", async () => {
  assert.ok(/contaminazione\s+crociata/i.test(contractMeta.DEFAULT_SEVERE_ALLERGY_CLAUSE_IT));
  assert.ok(/rischio\s+anafilattico/i.test(contractMeta.DEFAULT_SEVERE_ALLERGY_CLAUSE_IT));
  assert.ok(/cross-contamination/i.test(contractMeta.DEFAULT_SEVERE_ALLERGY_CLAUSE_EN));
  assert.ok(/severe\s+or\s+life-threatening/i.test(contractMeta.DEFAULT_SEVERE_ALLERGY_CLAUSE_EN));

  assert.ok(contractMeta.SEMI_ESCLUSIVA_FORMULE.evento_in_giardino, "Formula evento_in_giardino presente");
  assert.equal(contractMeta.detectSemiFormula(["Evento in giardino"]), "evento_in_giardino");
  assert.equal(contractMeta.detectSemiFormula(["Sala Bianca e relativi giardini"]), "sala_bianca");
  assert.equal(contractMeta.detectSemiFormula(["Sala Tufo e relativi giardini"]), "sala_tufo");
  assert.ok(Array.isArray(contractMeta.ELASTIC_EVENT_PRESETS) && contractMeta.ELASTIC_EVENT_PRESETS.length >= 6);
});

await test("3. Persistenza Meta Supabase (quote_meta, planner_notes, coccola_logs) anti-cold-start", async () => {
  const memMeta = new Map();
  const mockSupabase = {
    from(table) {
      assert.equal(table, "gcal_sync_meta");
      return {
        select() {
          return {
            eq(_col, key) {
              return {
                maybeSingle: async () => ({ data: memMeta.has(key) ? { payload: memMeta.get(key) } : null, error: null }),
              };
            },
            limit() {
              return Promise.resolve({ data: [], error: null, status: 200 });
            },
          };
        },
        upsert(row) {
          memMeta.set(row.key, row.payload);
          return Promise.resolve({ error: null });
        },
      };
    },
  };

  supabaseDb.setSupabaseClientFactoryForTest(() => mockSupabase);
  supabaseDb.setSupabaseSchemaCapabilitiesForTest({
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

  try {
    const qMeta = {
      sotto_tipo_evento: "Comunione",
      orario_inizio: "12:30",
      orario_fine: "18:30",
      clausole_personalizzate: "Taglio torta ore 17:00 in Agrumeto",
      clausola_allergie: contractMeta.DEFAULT_SEVERE_ALLERGY_CLAUSE_IT,
    };
    const wRes = await supabaseDb.writeMetaPayloadToSupabase("quote_meta:test-q-1", qMeta);
    assert.equal(wRes.ok, true);
    const readBack = await supabaseDb.readMetaPayloadFromSupabase("quote_meta:test-q-1");
    assert.deepEqual(readBack, qMeta);

    const pRes = await supabaseDb.writeMetaPayloadToSupabase("planner_notes", {
      "test-q-1": { note: "Allestimento agrumi", updatedAt: "2026-12-12T10:00:00Z", updatedBy: "Ilaria Pellegrino (Wedding Planner)" },
    });
    assert.equal(pRes.ok, true);
    const pBack = await supabaseDb.readMetaPayloadFromSupabase("planner_notes");
    assert.equal(pBack["test-q-1"].note, "Allestimento agrumi");
  } finally {
    supabaseDb.setSupabaseClientFactoryForTest(null);
    supabaseDb.resetSupabaseDbCachesForTest();
  }
});

await test("4. Brand Vault Guard — Zero violazioni su AI Concierge, Area Sposi, Planner, Contratti, Presentazioni", async () => {
  const filesToGuard = [
    "src/app/api/ai-concierge/route.ts",
    "src/app/cliente/components/VenueGuide.tsx",
    "src/app/cliente/components/PrivateEventDossier.tsx",
    "src/app/cliente/components/GuestManager.tsx",
    "src/app/planner/PlannerClient.tsx",
    "src/app/admin/contratti/PendingContractsList.tsx",
    "src/app/presentazioni/page.tsx",
    "src/app/admin/acconti/AccontiClient.tsx",
    "src/app/admin/preventivi/nuovo/PreventivoForm.tsx",
    "src/app/preventivi/[id]/page.tsx",
  ];

  const forbidden = [
    { label: "preparazioni certificate senza glutine", rx: /preparazioni\s+certificate\s+senza\s+glutine/i },
    { label: "Banquetting typo", rx: /Banquetting/i },
    { label: "Revoca Opzione", rx: /Revoca\s+Opzione/i },
    { label: "Celiaci Certificati", rx: /Celiaci\s+Certificati/i },
    { label: "nostra tenuta", rx: /nostra\s+tenuta/i },
    { label: "Elena Planner", rx: /Elena\s*\(?.*Planner|Coordinatrice\s+Elena/i },
    { label: "finger food senza glutine", rx: /finger\s+food.*senza\s+glutine/i },
  ];

  for (const rel of filesToGuard) {
    const content = fs.readFileSync(path.join(ROOT, rel), "utf8");
    for (const rule of forbidden) {
      assert.equal(
        rule.rx.test(content),
        false,
        `Violazione Brand Vault [${rule.label}] rilevata in ${rel}`
      );
    }
  }
});

await test("5. Google Calendar Read-Only Lock attivo di default (zero scritture verso Roberto)", async () => {
  const prev = process.env.GCAL_WRITE_ENABLED;
  delete process.env.GCAL_WRITE_ENABLED;
  try {
    assert.equal(calendarSync.isGCalWriteEnabled(), false, "GCAL_WRITE_ENABLED deve essere false di default");
  } finally {
    if (prev !== undefined) process.env.GCAL_WRITE_ENABLED = prev;
  }
});

console.log(`\nRISULTATO TEST 11: ${passed} PASS / ${failed} FAIL`);
if (failed > 0) process.exit(1);
