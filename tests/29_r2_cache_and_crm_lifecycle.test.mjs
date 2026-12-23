import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const projectRoot = path.resolve(import.meta.dirname, "..");
const read = (rel) => fs.readFileSync(path.join(projectRoot, rel), "utf8");

test("1. Tutti gli endpoint e le pagine critiche forzano hydrateStoreFromCloud R2 su miss/caricamento", () => {
  const mustForceR2 = [
    "src/app/admin/contratti/converti/page.tsx",
    "src/app/api/pdf/[id]/route.ts",
    "src/app/contratti/wedding/page.tsx",
    "src/app/contratti/eventi/page.tsx",
    "src/app/api/generate-pdf/route.ts",
    "src/app/preventivi/[id]/page.tsx",
    "src/app/admin/preventivi/page.tsx",
    "src/app/admin/contratti/page.tsx",
    "src/app/admin/clienti/page.tsx",
    "src/app/admin/contratti/quickActions.ts",
    "src/app/admin/preventivi/actions.ts",
  ];

  for (const rel of mustForceR2) {
    const src = read(rel);
    assert.match(
      src,
      /hydrateStoreFromCloud\(\{\s*force:\s*true,\s*scopes:\s*\["r2"\]\s*\}\)/,
      `${rel} deve forzare il refresh R2 cross-istanza`
    );
  }

  // Guardia tests/20 intatta su dataHelper.ts
  const dataHelper = read("src/lib/dataHelper.ts");
  assert.doesNotMatch(dataHelper, /await hydrateStoreFromCloud\(\)/);
});

test("2. Preventivi taggano sempre il cliente con 'Preventivo' e ContractLinkShare usa il telefono normalizzato", () => {
  const actions = read("src/app/admin/preventivi/actions.ts");
  assert.match(actions, /"Preventivo"/);
  assert.match(actions, /"Aziendale"/);

  const converti = read("src/app/admin/contratti/converti/page.tsx");
  assert.match(converti, /getSafeQuoteUrlRef/);
  assert.match(converti, /isDemoEntity/);
  assert.match(converti, /skipSupabase:\s*isDemoEntity\(quote\)/);
  assert.match(converti, /!isDemoEntity\(quote\)\s*&&\s*isUuidQuote/);

  const share = read("src/components/ContractLinkShare.tsx");
  assert.match(share, /telefono\?:\s*string/);
  assert.match(share, /normalizeWhatsappDigits/);
  assert.match(share, /https:\/\/wa\.me\/\$\{waDigits\}\?text=/);

  const qcp = read("src/app/admin/contratti/QuickContractPanel.tsx");
  assert.match(qcp, /searchParams\.get\("sotto_tipo_evento"\)/);
  assert.match(qcp, /searchParams\.get\("ragione_sociale"\)/);
  assert.match(qcp, /searchParams\.get\("caparra"\)/);
  assert.match(qcp, /telefono=\{result\.telefono\}/);

  const prevPage = read("src/app/preventivi/[id]/page.tsx");
  assert.match(prevPage, /contractParams\.set\("ragione_sociale"/);
  assert.match(prevPage, /contractParams\.set\("sotto_tipo_evento"/);
  assert.match(prevPage, /contractParams\.set\("caparra"/);
});

test("3. Modulo crmLifecycle classifica correttamente tutte le fasi e rimuove il tag 'Preventivo' a contratto", async () => {
  const { loadModule } = await import("./test-helper.mjs");
  const mod = loadModule("src/lib/crmLifecycle.ts");
  const { classifyClientLifecycle, normalizeClientLifecycleTags } = mod;
  const today = "2026-12-23";

  // Solo Appuntamento
  const appt = classifyClientLifecycle({
    today,
    createdAt: "2026-12-01",
    hasSignedContract: false,
    eventi: [{ isAppointment: true, stage: "visita", data: "2027-01-15" }],
    quotes: [],
  });
  assert.equal(appt.primaryPhase, "solo_appuntamento");
  assert.equal(appt.isSoloAppuntamento, true);
  assert.equal(appt.isStaleCleanupCandidate, false);

  // Solo Preventivo recente
  const prev = classifyClientLifecycle({
    today,
    createdAt: "2026-12-10",
    hasSignedContract: false,
    eventi: [],
    quotes: [{ status: "inviato", created_at: "2026-12-10" }],
  });
  assert.equal(prev.primaryPhase, "solo_preventivo");
  assert.equal(prev.isSoloPreventivo, true);
  assert.equal(prev.isStaleCleanupCandidate, false);
  const prevTags = normalizeClientLifecycleTags(["Sposi", "Preventivo 2026"], prev);
  assert.deepEqual(prevTags, ["Preventivo", "Sposi"]);

  // Solo Preventivo vecchio (>90gg) => candidato pulizia
  const stale = classifyClientLifecycle({
    today,
    createdAt: "2026-08-01",
    hasSignedContract: false,
    eventi: [],
    quotes: [{ status: "inviato", created_at: "2026-08-01" }],
  });
  assert.equal(stale.isSoloPreventivo, true);
  assert.equal(stale.isStaleCleanupCandidate, true);
  assert.ok(stale.daysInactive >= 120);

  // Opzione attiva
  const opt = classifyClientLifecycle({
    today,
    createdAt: "2026-12-10",
    hasSignedContract: false,
    eventi: [{ isAppointment: false, stage: "opzione", data: "2027-06-24" }],
    quotes: [{ status: "opzione", created_at: "2026-12-10" }],
  });
  assert.equal(opt.primaryPhase, "opzione");
  assert.equal(opt.hasOpzione, true);
  assert.equal(opt.isSoloPreventivo, false);

  // Contratto convertito/in firma => rimuove 'Preventivo'
  const ctr = classifyClientLifecycle({
    today,
    createdAt: "2026-12-10",
    hasSignedContract: false,
    eventi: [{ isAppointment: false, stage: "in_firma", data: "2027-07-10" }],
    quotes: [{ status: "convertito", created_at: "2026-12-10" }],
  });
  assert.equal(ctr.primaryPhase, "contratto");
  assert.equal(ctr.hasContract, true);
  assert.equal(ctr.isSoloPreventivo, false);
  assert.deepEqual(normalizeClientLifecycleTags(["Preventivo", "Sposi", "Preventivo 2026"], ctr), ["Sposi"]);

  // Evento attivo
  const active = classifyClientLifecycle({
    today,
    createdAt: "2026-05-01",
    hasSignedContract: true,
    eventi: [{ isAppointment: false, stage: "in_regia", data: "2027-04-20" }],
    quotes: [{ status: "firmato", created_at: "2026-05-01" }],
  });
  assert.equal(active.primaryPhase, "evento_attivo");
  assert.equal(active.hasEventoAttivo, true);

  // Storico svolto
  const past = classifyClientLifecycle({
    today,
    createdAt: "2025-05-01",
    hasSignedContract: true,
    eventi: [{ isAppointment: false, stage: "svolto", data: "2025-09-10" }],
    quotes: [{ status: "firmato", created_at: "2025-05-01" }],
  });
  assert.equal(past.primaryPhase, "storico");
  assert.equal(past.hasStoricoSvolto, true);
  assert.equal(past.isStaleCleanupCandidate, false);
});

test("4. Brand Vault guard sui file UI modificati (zero termini vietati)", () => {
  const checked = [
    "src/lib/crmLifecycle.ts",
    "src/app/admin/clienti/TagEditorModal.tsx",
    "src/app/admin/clienti/ClientiClient.tsx",
    "src/app/admin/clienti/page.tsx",
    "src/app/admin/preventivi/PreventiviOverviewClient.tsx",
    "src/components/ContractLinkShare.tsx",
    "src/app/admin/contratti/QuickContractPanel.tsx",
    "src/app/admin/contratti/converti/page.tsx",
  ];
  const banned = /\b(banquetting|tenuta|celiachia|celiaco|revoca opzione|revoca contratto)\b/i;
  for (const rel of checked) {
    const src = read(rel);
    assert.doesNotMatch(src, banned, `Termine vietato Brand Vault trovato in ${rel}`);
  }
});
