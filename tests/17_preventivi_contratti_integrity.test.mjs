import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  backupLocalDatabases,
  loadModule,
  projectRoot,
  restoreLocalDatabases,
} from "./test-helper.mjs";

const {
  normalizePhoneSearch,
  filterCrmContacts,
  computeServiceLineTotal,
  filterCatalogServices,
} = loadModule("src/lib/crmSearchHelper.ts");
const { SERVICES_CATALOG } = loadModule("src/lib/servicesCatalog.ts");
const { computeEventLedger } = loadModule("src/lib/eventLedger.ts");
const { saveAdminQuickQuoteLocal, getStore, saveStore } = loadModule("src/lib/localDb.ts");

function readSource(relPath) {
  return fs.readFileSync(path.join(projectRoot, relPath), "utf8");
}

before(() => {
  backupLocalDatabases();
});

after(() => {
  restoreLocalDatabases();
});

test("normalizePhoneSearch rimuove separatori e prefissi +39 / 0039 mantenendo le cifre", () => {
  assert.equal(normalizePhoneSearch("+39 338 349 1829"), "3383491829");
  assert.equal(normalizePhoneSearch("0039-338-3491829"), "3383491829");
  assert.equal(normalizePhoneSearch("338 349 1829"), "3383491829");
  assert.equal(normalizePhoneSearch("081 714 8159"), "0817148159");
  assert.equal(normalizePhoneSearch(""), "");
});

test("filterCrmContacts filtra per nome, cognome, partner, ragione sociale, telefono normalizzato ed email con limit", () => {
  const sample = [
    {
      id: "c1",
      nome: "Carmine",
      cognome: "Preziosi",
      partnerNome: "Valeria",
      telefono: "+39 338 349 1829",
      email: "carmine.p@example.it",
    },
    {
      id: "c2",
      nome: "Maria Antonietta",
      cognome: "Ferraioli",
      telefono: "0039 340 998 1122",
      email: "ferraioli@example.it",
    },
    {
      id: "c3",
      nome: "Studio",
      cognome: "Verdi",
      ragioneSociale: "BioGreen S.r.l.",
      telefono: "081 555 9090",
      email: "amministrazione@biogreen.it",
    },
  ];

  // Ricerca per cifre parziali di telefono senza prefisso +39
  const byPhone = filterCrmContacts(sample, "338349", 15);
  assert.equal(byPhone.totalMatches, 1);
  assert.equal(byPhone.matches[0].id, "c1");

  // Ricerca combinata nome + partner
  const byPartner = filterCrmContacts(sample, "carmine valeria", 15);
  assert.equal(byPartner.totalMatches, 1);
  assert.equal(byPartner.matches[0].id, "c1");

  // Ricerca per email / ragione sociale
  const byBiz = filterCrmContacts(sample, "biogreen.it", 15);
  assert.equal(byBiz.totalMatches, 1);
  assert.equal(byBiz.matches[0].id, "c3");

  // Rispetta il limit preservando totalMatches
  const allLimited = filterCrmContacts(sample, "", 2);
  assert.equal(allLimited.matches.length, 2);
  assert.equal(allLimited.totalMatches, 3);
});

test("computeServiceLineTotal e filterCatalogServices gestiscono tariffe a persona, a corpo e ricerca catalogo reale", () => {
  assert.equal(
    computeServiceLineTotal({ pricing_mode: "persona", tariffa_persona: 14.5, persone_calcolo: 120 }),
    1740
  );
  assert.equal(
    computeServiceLineTotal({ pricing_mode: "corpo", prezzo_unitario: 950 }),
    950
  );
  assert.equal(
    computeServiceLineTotal({ pricing_mode: "persona", tariffa_persona: -10, persone_calcolo: 50 }),
    0
  );

  assert.ok(Array.isArray(SERVICES_CATALOG) && SERVICES_CATALOG.length > 10);
  const firstCat = SERVICES_CATALOG[0];
  const found = filterCatalogServices(SERVICES_CATALOG, firstCat.nome.slice(0, 6), firstCat.categoria);
  assert.ok(found.some((item) => item.id === firstCat.id));
});

test("Regressione 100x: PreventivoForm emette quantita=1 + totale e computeEventLedger calcola 1x esatto", () => {
  const formSrc = readSource("src/app/admin/preventivi/nuovo/PreventivoForm.tsx");
  for (const presetId of [
    "base-wedding-2026",
    "kids-wedding-2026",
    "after-party-tufo",
    "base-evento-privato",
    "kids-privato",
  ]) {
    const idx = formSrc.indexOf(`id: "${presetId}"`);
    assert.ok(idx !== -1, `Manca preset ${presetId}`);
    const block = formSrc.slice(idx, idx + 420);
    assert.match(block, /quantita:\s*1,/);
    assert.match(block, /totale:/);
  }

  const ledger = computeEventLedger(
    {
      id: "quote-regression-100x",
      tipo_evento: "wedding",
      data_evento: "2027-07-15",
      created_at: "2026-12-14",
      totale_calcolato: 13000,
      items: [
        {
          id: "base-wedding-2026",
          descrizione: "Ricevimento Matrimonio · Menu Essenza (100 adulti)",
          quantita: 1,
          prezzo_unitario: 13000,
          totale: 13000,
          pricing_mode: "persona",
          tariffa_persona: 130,
          persone_calcolo: 100,
          splitKey: "40_60",
        },
      ],
    },
    []
  );
  assert.equal(ledger.concordato_cents, 1300000);
});

test("saveAdminQuickQuoteLocal preserva client_id CRM senza duplicare il cliente o svuotare i campi esistenti", () => {
  const existingId = `crm-existing-${Date.now()}`;
  const storeBefore = getStore();
  storeBefore.clients.unshift({
    id: existingId,
    nome: "Elena",
    cognome: "Esposito",
    email: "elena@example.it",
    telefono: "+39 333 1122334",
    codice_fiscale: "SPSLNE95A01F839K",
  });
  saveStore(storeBefore);

  const result = saveAdminQuickQuoteLocal({
    client_id: existingId,
    cliente: {
      nome: "Elena",
      cognome: "Esposito",
      email: "",
      telefono: "",
      partnerNome: "Marco",
    },
    tipo_evento: "wedding",
    data_evento: "2027-09-18",
    turno: "cena",
    tipo_esclusiva: "esclusiva",
    prezzo: 14000,
  });

  assert.equal(result.client.id, existingId);
  assert.equal(result.quote.client_id, existingId);
  assert.equal(result.client.email, "elena@example.it");
  assert.equal(result.client.telefono, "+39 333 1122334");
  assert.equal(result.client.sposera_nome, "Marco");

  const storeAfter = getStore();
  const matchingCount = storeAfter.clients.filter((c) => c.id === existingId).length;
  assert.equal(matchingCount, 1);

  // Cold-start Supabase Primary: client_id presente ma assente in store locale -> preserva comunque client_id
  const coldId = `sb-cold-${Date.now()}`;
  const coldRes = saveAdminQuickQuoteLocal({
    client_id: coldId,
    existing_client: {
      id: coldId,
      nome: "Luca",
      cognome: "Verdi",
      email: "luca.verdi@example.it",
      telefono: "+39 347 0001122",
      provenienza: "Supabase CRM",
    },
    cliente: {
      nome: "Luca",
      cognome: "Verdi",
      email: "",
      telefono: "+39 347 0001122",
    },
    tipo_evento: "eventi",
    data_evento: "2027-06-20",
    turno: "pranzo",
    tipo_esclusiva: "esclusiva",
    prezzo: 6500,
  });
  assert.equal(coldRes.client.id, coldId);
  assert.equal(coldRes.quote.client_id, coldId);
  assert.equal(coldRes.client.email, "luca.verdi@example.it");
  assert.equal(coldRes.client.provenienza, "Supabase CRM");
});

test("Controlli strutturali UI & integrità: QuickContractPanel, PreventivoForm, Overview, Dettaglio e Brand Vault", () => {
  const qcp = readSource("src/app/admin/contratti/QuickContractPanel.tsx");
  assert.equal(/availableClients\.map/.test(qcp), false, "Non deve usare select <option> su availableClients.map");
  assert.match(qcp, /filterCrmContacts/);
  assert.match(qcp, /clientId:\s*selectedClientId\s*\|\|\s*undefined/);
  assert.match(qcp, /codiceFiscale:\s*codiceFiscale\.trim\(\)\s*\?\s*codiceFiscale\.trim\(\)\s*:\s*undefined/);

  const pf = readSource("src/app/admin/preventivi/nuovo/PreventivoForm.tsx");
  assert.equal(/repeat\(auto-fit/.test(pf), false, "PreventivoForm non deve più usare griglie repeat(auto-fit)");
  assert.match(pf, /tda-prev-grid-2/);
  assert.match(pf, /tda-prev-grid-3/);
  assert.match(pf, /tda-prev-grid-4/);

  const overview = readSource("src/app/admin/preventivi/PreventiviOverviewClient.tsx");
  assert.match(overview, /filterStatus === "convertito"/);
  assert.match(overview, /q\.status !== "firmato"/);
  assert.match(overview, /q\.clients\?\.telefono/);

  const dettaglio = readSource("src/app/preventivi/[id]/page.tsx");
  assert.match(dettaglio, /contractParams\.set\("clientId"/);
  assert.match(dettaglio, /item\.totale !== undefined/);
  assert.match(dettaglio, /diritto di recesso/);

  const css = readSource("src/app/globals.css");
  for (const cls of [".tda-prev-grid-2", ".tda-prev-grid-3", ".tda-prev-grid-4", ".tda-catalog-modal-grid"]) {
    assert.ok(css.includes(cls), `Manca classe CSS ${cls}`);
  }

  const brandForbidden = /\b(Tenuta|Banquetting|Revoca opzione|Revoca Contratto|celiachia)\b/i;
  for (const file of [
    "src/lib/crmSearchHelper.ts",
    "src/components/ServiceItemsEditor.tsx",
    "src/app/admin/preventivi/nuovo/PreventivoForm.tsx",
    "src/app/admin/preventivi/nuovo/page.tsx",
    "src/app/admin/preventivi/PreventiviOverviewClient.tsx",
    "src/app/preventivi/[id]/page.tsx",
    "src/app/admin/contratti/QuickContractPanel.tsx",
    "src/app/admin/contratti/quickActions.ts",
  ]) {
    const content = readSource(file);
    assert.equal(brandForbidden.test(content), false, `Parola vietata Brand Vault trovata in ${file}`);
  }
});
