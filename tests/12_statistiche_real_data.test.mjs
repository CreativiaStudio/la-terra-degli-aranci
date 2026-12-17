/**
 * Test 12 — Motore Statistiche Reali (4 Anni GCal/Supabase EU, YoY a parità di data, Conversioni).
 */
import assert from "node:assert/strict";
import path from "node:path";
import { createJiti } from "jiti";

const ROOT = path.resolve(process.cwd());
const jiti = createJiti(import.meta.url, { alias: { "@": path.join(ROOT, "src") } });
const stats = await jiti.import("../src/lib/statisticheEngine.ts");

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ✗ ${name}\n    ${err?.stack || err}`);
  }
}

console.log("\n=== TEST 12: Statistiche Reali 4 Anni, YoY & Conversioni ===");

const sampleQuotes = [
  { id: "q1", client_id: "c1", data_evento: "2025-06-14", turno: "cena", tipo_evento: "wedding", sotto_tipo_evento: "Matrimonio", status: "firmato", location: "laterradegliaranci", clients: { id: "c1", nome: "Marco", cognome: "Rossi" }, items: [{ descrizione: "Open Bar Illimitato" }] },
  { id: "q2", client_id: "c2", data_evento: "2025-12-20", turno: "pranzo", tipo_evento: "eventi", sotto_tipo_evento: "Battesimo", status: "firmato", location: "sala_bianca", clients: { id: "c2", nome: "Anna", cognome: "Verdi" } },
  { id: "q3", client_id: "c3", data_evento: "2026-06-20", turno: "cena", tipo_evento: "wedding", sotto_tipo_evento: "Matrimonio", status: "firmato", location: "laterradegliaranci", clients: { id: "c3", nome: "Luca", cognome: "Bianchi" }, items: [{ descrizione: "Open Bar Illimitato" }, { descrizione: "Fontane Fredde" }] },
  { id: "q4", client_id: "c4", data_evento: "2026-07-04", turno: "pranzo", tipo_evento: "eventi", sotto_tipo_evento: "Comunione", status: "opzione", is_option_deadline: true, location: "villa_pagodina", clients: { id: "c4", nome: "Giulia", cognome: "Neri" } },
  { id: "q4b", client_id: "c4b", data_evento: "2026-08-18", turno: "cena", tipo_evento: "eventi", sotto_tipo_evento: "Battesimo", status: "opzione", is_verbal_confirmation: true, gcal_raw_summary: "? Battesimo Maria", location: "laterradegliaranci", clients: { id: "c4b", nome: "Maria", cognome: "Verdi" } },
  { id: "q5", client_id: "c5", data_evento: "2026-09-10", turno: "cena", tipo_evento: "eventi", sotto_tipo_evento: "Evento Privato", status: "firmato", is_amici: true, event_kind: "amici", location: "sala_tufo", clients: { id: "c5", nome: "Amico", cognome: "Test" } },
  { id: "q6", client_id: "c6", data_evento: "2026-09-15", turno: "cena", event_kind: "interno", summary: "Pulizia sala" },
  { id: "q7", client_id: "c7", data_evento: "2027-06-19", turno: "cena", tipo_evento: "wedding", sotto_tipo_evento: "Matrimonio", status: "firmato", location: "sala_tufo", clients: { id: "c7", nome: "Lorenzo", cognome: "Conti" } },
];

const sampleAppointments = [
  { id: "a1", client_id: "c3", dataAppuntamento: "2026-01-15", tipo: "wedding", sotto_tipo_evento: "Matrimonio" },
  { id: "a2", client_id: "c99", dataAppuntamento: "2026-02-10", tipo: "wedding", sotto_tipo_evento: "Matrimonio" },
  { id: "a3", client_id: "c4", dataAppuntamento: "2026-03-05", tipo: "privato", sotto_tipo_evento: "Comunione" },
  { id: "a4", client_id: "c98", dataAppuntamento: "2026-03-12", tipo: "privato", sotto_tipo_evento: "Comunione" },
];

await test("1. Esclude 'interno', separa 'amici' dai conteggi commerciali e calcola multi-year esatto", async () => {
  const b = stats.computeRealStatistics({
    quotes: sampleQuotes,
    appointments: sampleAppointments,
    referenceDateIso: "2026-12-12",
  });
  assert.equal(b.totaliGlobali.ricevimentiTotali, 6); // q1,q2,q3,q4,q4b(?),q7 (no q5 amici, no q6 interno)
  assert.equal(b.totaliGlobali.amiciTotali, 1);
  assert.equal(b.totaliGlobali.confermatiTotali, 5); // include q4b con '?' come data certa
  assert.equal(b.totaliGlobali.opzioniTotali, 1); // solo q4 (is_option_deadline)
  assert.equal(b.totaliGlobali.appuntamentiTotali, 4);
  assert.equal(b.totaliGlobali.clientiConvertitiTotali, 2); // c3 + c4
  assert.equal(b.totaliGlobali.tassoConversioneGlobale, 50);

  const y2026 = b.multiYear.find((m) => m.year === 2026);
  assert.equal(y2026.totale, 3);
  assert.equal(y2026.confermati, 2);
  assert.equal(y2026.opzioni, 1);
  assert.equal(y2026.amici, 1);
  assert.equal(y2026.pagodina, 1);
});

await test("2. Confronto YoY Mese per Mese e a Parità di Data (YTD al 12 Dicembre)", async () => {
  const b = stats.computeRealStatistics({
    quotes: sampleQuotes,
    appointments: sampleAppointments,
    referenceDateIso: "2026-12-12",
  });
  // 2025 ha 1 evento il 14/06 (entro 12/12) e 1 evento il 20/12 (DOPO 12/12!).
  // 2026 ha 3 eventi entro 12/12 (20/06, 04/07, 18/08).
  const yoy = stats.computeYoYComparison({
    events: b.events,
    yearA: 2026,
    yearB: 2025,
    referenceDateIso: "2026-12-12",
  });
  assert.equal(yoy.ytdYearA, 3);
  assert.equal(yoy.ytdYearB, 1); // esclude 2025-12-20 dal YTD 12/12!
  assert.equal(yoy.ytdDelta, 2);
  assert.equal(yoy.ytdDeltaPct, 200);
  assert.equal(yoy.fullYearA, 3);
  assert.equal(yoy.fullYearB, 2);
  assert.equal(yoy.fullDelta, 1);
});

await test("3. Conversione reale per tipologia e classifica Top Servizi Extra", async () => {
  const b = stats.computeRealStatistics({
    quotes: sampleQuotes,
    appointments: sampleAppointments,
    tickets: [{ servizi: [{ descrizione: "Fontane Fredde" }] }],
    referenceDateIso: "2026-12-12",
  });
  const conv = stats.computeConversionByCategory({
    events: b.events,
    appointments: b.appointments,
    year: 2026,
  });
  const wed = conv.find((r) => r.category === "wedding");
  const com = conv.find((r) => r.category === "comunione");
  assert.equal(wed.appuntamenti, 2);
  assert.equal(wed.convertiti, 1);
  assert.equal(wed.tassoConversione, 50);
  assert.equal(com.appuntamenti, 2);
  assert.equal(com.convertiti, 1);
  assert.equal(com.tassoConversione, 50);

  assert.equal(b.topExtraServices[0].descrizione, "Open Bar Illimitato");
  assert.equal(b.topExtraServices[0].conteggio, 2);
  assert.equal(b.topExtraServices[1].descrizione, "Fontane Fredde");
  assert.equal(b.topExtraServices[1].conteggio, 2);
});

console.log(`\nRISULTATO TEST 12: ${passed} PASS / ${failed} FAIL`);
if (failed > 0) process.exit(1);
