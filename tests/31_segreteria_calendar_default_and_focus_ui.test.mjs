import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const projectRoot = path.resolve(import.meta.dirname, "..");
const read = (rel) => fs.readFileSync(path.join(projectRoot, rel), "utf8");

test("1. Segreteria usa vista Mese ('griglia') di default nel Calendario e supporta 'dopodomani' nel Focus", () => {
  const seg = read("src/app/segreteria/SegreteriaClient.tsx");
  assert.match(seg, /initialView="griglia"/, "Calendario Segreteria deve aprirsi sempre in vista Mese ('griglia')");
  assert.match(seg, /"dopodomani"/);
  assert.match(seg, /DOPODOMANI/);
  assert.match(seg, /dayAfterTomorrowIso/);
  assert.match(seg, /rangeCounts/);
  assert.match(seg, /CoppiaFocusCard/);
  assert.match(seg, /Coppia in Focus · Vista Segreteria iPad · Zero Prezzi/);
});

test("2. Brand Vault & includeFinancials: false intatti in Segreteria", () => {
  const page = read("src/app/segreteria/page.tsx");
  assert.match(page, /includeFinancials:\s*false/);

  const seg = read("src/app/segreteria/SegreteriaClient.tsx");
  const banned = /\b(banquetting|tenuta|celiachia|celiaco|revoca opzione|revoca contratto)\b/i;
  assert.doesNotMatch(seg, banned);

  // Controllo zero gradienti arancioni doppi su AppuntamentoCard
  const start = seg.indexOf("function AppuntamentoCard(");
  const end = seg.indexOf("function quickBtn(", start);
  const cardSrc = seg.slice(start, end);
  assert.doesNotMatch(cardSrc, /linear-gradient\(135deg,\s*#e58c2c/);
  assert.match(cardSrc, /Modifica \/ Sposta/);
  assert.match(cardSrc, /Tour Foto/);
});

test("3. cliente/page.tsx forza R2 su demo e non fa mai fallback silenzioso su Roberto Sola", async () => {
  const cli = read("src/app/cliente/page.tsx");
  assert.match(cli, /hydrateStoreFromCloud\(\{\s*force:\s*true,\s*scopes:\s*\["r2",\s*"tickets"\]\s*\}\)/);
  assert.match(cli, /if \(searchId && isDemoRouteId\)/);
  assert.match(cli, /Scenario demo non trovato/);

  const { loadModule } = await import("./test-helper.mjs");
  const { resolveClientPhase } = loadModule("src/lib/clientPhaseStandard.ts");
  const p1 = resolveClientPhase({ demoPhase: 1 });
  assert.equal(p1.phase, 1);
  assert.equal(p1.permissions.showEstrattoConto, false);
  assert.equal(p1.permissions.showTavoli, false);
  assert.equal(p1.permissions.showConciergeTickets, false);

  const p2 = resolveClientPhase({ demoPhase: 2 });
  assert.equal(p2.phase, 2);
  assert.equal(p2.permissions.showEstrattoConto, true);
  assert.equal(p2.permissions.tavoliEditable, false);

  const p4 = resolveClientPhase({ status: "firmato", daysLeft: 90 });
  assert.equal(p4.phase, 4);
  assert.equal(p4.permissions.diaryEditable, true);
  assert.equal(p4.permissions.tavoliEditable, true);
  assert.equal(p4.permissions.ticketsEditable, true);

  const p5 = resolveClientPhase({ status: "firmato", isFrozen: true });
  assert.equal(p5.phase, 5);
  assert.equal(p5.permissions.readOnlyFreeze, true);
  assert.equal(p5.permissions.tavoliEditable, false);
});

test("4. Vetrina Servizi flottante ('I Vostri Desideri'), zero 'carrello', notifica preventivo_accettato e rimozione bottoni purge", () => {
  const wish = read("src/app/cliente/components/ClientServiceWishlist.tsx");
  assert.doesNotMatch(wish, /\bcarrello\b/i, "ClientServiceWishlist non deve usare la parola 'carrello'");
  assert.match(wish, /I Vostri Desideri/);
  assert.match(wish, /tda-wishlist-desktop-dock/);
  assert.match(wish, /tda-wishlist-mobile-bar/);
  assert.match(wish, /tda-wishlist-mobile-sheet/);
  assert.match(wish, /tda-wishlist-toast/);
  assert.match(wish, /tda-wishlist-selection/);

  const css = read("src/app/globals.css");
  assert.match(css, /\.tda-wishlist-desktop-dock/);
  assert.match(css, /\.tda-wishlist-mobile-bar/);
  assert.match(css, /\.tda-wishlist-mobile-sheet/);

  const notif = read("src/app/admin/notificationsAction.ts");
  assert.match(notif, /"preventivo_accettato"/);
  assert.match(notif, /quote-accepted:/);

  const bell = read("src/components/AdminNotificationCenter.tsx");
  assert.match(bell, /preventivo_accettato:/);

  const demo = read("src/app/admin/demo-percorso/DemoPercorsoClient.tsx");
  assert.equal(demo.includes("Pulisci Dati Demo"), false);
  const clienti = read("src/app/admin/clienti/ClientiClient.tsx");
  assert.equal(clienti.includes("Rimuovi Dati Demo"), false);
});

test("5. Cassa Ripartizione Societaria chiara con CompanySplitDashboard, split visivo e Brand Vault", () => {
  const cassa = read("src/app/admin/cassa/CassaClient.tsx");
  assert.match(cassa, /import CompanySplitDashboard from "\.\/components\/CompanySplitDashboard"/);
  assert.match(cassa, /<CompanySplitDashboard\s+scope="evento"/);
  assert.match(cassa, /<CompanySplitDashboard\s+scope="globale"/);

  const split = read("src/app/admin/cassa/components/CompanySplitDashboard.tsx");
  const banned = /\b(banquetting|tenuta|celiachia|celiaco|revoca opzione|revoca contratto)\b/i;
  assert.doesNotMatch(split, banned, "CompanySplitDashboard viola il Brand Vault");
  assert.match(split, /Santo Stefano S\.r\.l\./);
  assert.match(split, /Iovino Banqueting S\.r\.l\./);
  assert.match(split, /tda-cassa-ratio-bar/);
  assert.match(split, /tda-cassa-company-grid/);
  assert.match(split, /Nessun giroconto inter-societario dovuto al momento/);
});

