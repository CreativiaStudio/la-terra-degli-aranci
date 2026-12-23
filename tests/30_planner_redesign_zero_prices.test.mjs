import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const projectRoot = path.resolve(import.meta.dirname, "..");
const read = (rel) => fs.readFileSync(path.join(projectRoot, rel), "utf8");

test("1. planner/page.tsx applica proiezione server-side ZERO-PREZZI e carica seating_plan meta", () => {
  const pageSrc = read("src/app/planner/page.tsx");
  assert.match(pageSrc, /function toPlannerSafeQuote/);
  assert.match(pageSrc, /function toPlannerSafeTicket/);
  assert.match(pageSrc, /seating_plan:\$\{q\.id\}/);
  assert.match(pageSrc, /quotes=\{safeQuotes\}/);
  assert.match(pageSrc, /tickets=\{safeTickets\}/);
  assert.doesNotMatch(pageSrc, /quotes=\{quotes\}/);
  assert.doesNotMatch(pageSrc, /tickets=\{tickets\}/);

  const mwSrc = read("src/middleware.ts");
  assert.match(mwSrc, /currentRole === 'planner'[\s\S]*x-financial-data-access', 'blocked'/);
});

test("2. PlannerClient & PlannerDossierModal rispettano accessibilità, card cliccabili, stampa e Brand Vault", () => {
  const files = [
    "src/app/planner/layout.tsx",
    "src/app/planner/PlannerClient.tsx",
    "src/app/planner/components/plannerTypes.ts",
    "src/app/planner/components/PlannerDossierModal.tsx",
  ];
  const banned = /\b(banquetting|tenuta|celiachia|celiaco|revoca opzione|revoca contratto)\b/i;
  for (const rel of files) {
    assert.doesNotMatch(read(rel), banned, `Termine vietato Brand Vault in ${rel}`);
  }

  const client = read("src/app/planner/PlannerClient.tsx");
  assert.match(client, /role="button"/);
  assert.match(client, /onKeyDown/);
  assert.match(client, /Coppia in Focus · Vista Planner \(/);
  assert.match(client, /useState<PlannerEvent \| null>\(/);
  assert.doesNotMatch(client, /INITIAL_EVENTS/);
  assert.doesNotMatch(client, /statoAi:\s*true/);

  const modal = read("src/app/planner/components/PlannerDossierModal.tsx");
  assert.match(modal, /role="dialog"/);
  assert.match(modal, /aria-modal="true"/);
  assert.match(modal, /e\.key === "Escape"/);
  assert.match(modal, /WEDDING_DIARY_SECTIONS/);
  assert.match(modal, /kitchenByTable/);
  assert.match(modal, /event\.notePlanner\.author/);

  const css = read("src/app/globals.css");
  assert.match(css, /\.tda-planner-grid/);
  assert.match(css, /\.tda-planner-modal-sheet/);
  assert.match(css, /@media print[\s\S]*\.tda-planner-modal-backdrop/);
});

test("3. buildPlannerEvents calcola giorni con segno (zero bug eventi passati in 45gg) e diary/seating reali", async () => {
  const { loadModule } = await import("./test-helper.mjs");
  const { buildPlannerEvents, buildPreFirmaPrefs } = loadModule("src/app/planner/components/plannerTypes.ts");

  const todayIso = "2026-12-23";
  const events = buildPlannerEvents({
    todayIso,
    quotes: [
      {
        id: "q-past",
        client_id: "c-past",
        data_evento: "2026-11-10",
        status: "firmato",
        tipo_evento: "wedding",
        turno: "cena",
        numero_ospiti: 120,
        servizi: [{ nome: "Allestimento base", quantita: 1 }],
      },
      {
        id: "q-future",
        client_id: "c-future",
        data_evento: "2027-01-20",
        status: "firmato",
        tipo_evento: "wedding",
        turno: "pranzo",
        numero_ospiti: 100,
        ospiti_senza_glutine: 3,
        servizi: [{ nome: "Open bar", quantita: 1 }],
      },
    ],
    clients: [
      { id: "c-past", nome: "Luca", cognome: "Verdi", partner: "Anna", email: "a@b.it", telefono: "3331234567" },
      { id: "c-future", nome: "Marco", cognome: "Rossi", sposera_nome: "Giulia", email: "m@r.it", telefono: "3339876543" },
    ],
    diaries: [
      {
        id: "d-future",
        quote_id: "q-future",
        client_id: "c-future",
        answers: {
          Stile_evento: "Botanico elegante",
          canzone_primo_ballo: "Perfect",
          seating_plan: {
            version: 1,
            updatedAt: "2026-12-20T10:00:00Z",
            tables: [{ id: "t1", name: "Tavolo Sposi", shape: "sweetheart", capacity: 6, zone: "Sala Bianca" }],
            guests: [
              { id: "g1", name: "Marco Rossi", group: "Famiglia Sposo", category: "Adulto", rsvp: "confermato", dietary: "Nessuna", tableId: "t1" },
              { id: "g2", name: "Foto Studio", group: "Fornitori", category: "Fornitore", rsvp: "confermato", dietary: "Nessuna", tableId: null },
            ],
          },
        },
      },
    ],
    tickets: [
      { id: "tk1", quote_id: "q-future", status: "in_attesa", servizi: [{ nome: "Luci Extra", quantita: 1 }] },
    ],
    plannerNotes: {
      "q-future": { note: "Allestimento agrumi", author: "Ilaria", updatedAt: "2026-12-22T15:00:00Z" },
    },
  });

  assert.equal(events.length, 2);
  // Futuro ordinato prima del passato
  assert.equal(events[0].id, "q-future");
  assert.equal(events[0].isPast, false);
  assert.equal(events[0].daysLeft, 28);
  assert.equal(events[0].openTicketsCount, 1);
  assert.equal(events[0].musica.primoBallo, "Perfect");
  assert.equal(events[0].seatingSummary.assignedCount, 1);
  assert.equal(events[0].fornitori.length, 1);
  assert.equal(events[0].notePlanner.author, "Ilaria");
  assert.ok(events[0].diaryProgress > 0);

  // Passato NON viene contato tra gli urgenti
  assert.equal(events[1].id, "q-past");
  assert.equal(events[1].isPast, true);
  assert.ok(events[1].daysLeft < 0);

  // Pre-firma deduplica i clienti già presenti in events
  const prefs = buildPreFirmaPrefs({
    events,
    appointments: [],
    clients: [{ id: "c-lead", nome: "Elena", cognome: "Neri", email: "", telefono: "" }],
    diaries: [
      { id: "d-future", client_id: "c-future", answers: { notes: "Già evento!" } },
      { id: "d-lead", client_id: "c-lead", answers: { Stile_evento: "Minimal" } },
    ],
  });
  assert.equal(prefs.length, 1);
  assert.equal(prefs[0].clientId, "c-lead");
});
