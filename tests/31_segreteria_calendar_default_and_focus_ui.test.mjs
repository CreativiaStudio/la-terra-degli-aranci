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

test("6. Storico Statistiche 2013-2028, appuntamenti cristallizzati, smart search Cassa e zero overlap Vetrina", async () => {
  const { loadModule } = await import("./test-helper.mjs");
  const stats = loadModule("src/lib/statisticheEngine.ts");
  assert.equal(stats.normalizeStatCategory("Anniversario di matrimonio", "wedding", ""), "anniversario");

  const bundle = stats.computeRealStatistics({
    quotes: [
      { id: "q-2015", client_id: "c1", data_evento: "2015-06-10", tipo_evento: "wedding", sotto_tipo_evento: "Matrimonio", status: "firmato" },
      { id: "q-2016", client_id: "c2", data_evento: "2016-05-12", tipo_evento: "eventi", sotto_tipo_evento: "Comunione", status: "firmato" },
      { id: "q-ann", client_id: "c3", data_evento: "2026-06-15", tipo_evento: "wedding", sotto_tipo_evento: "Matrimonio", status: "annullato" },
      { id: "q-scad", client_id: "c4", data_evento: "2026-07-01", tipo_evento: "wedding", sotto_tipo_evento: "Matrimonio", status: "scaduto" },
      { id: "q-vis", client_id: "c5", data_evento: "2026-08-01", tipo_evento: "wedding", sotto_tipo_evento: "Matrimonio", status: "bozza_visita" },
    ],
    appointments: [
      { id: "a-arch", client_id: "c1", dataAppuntamento: "2015-01-20", tipo: "wedding", stato: "archiviato" },
      { id: "a-cancel", client_id: "c2", dataAppuntamento: "2016-02-10", tipo: "privato", stato: "annullato" },
    ],
    referenceDateIso: "2026-12-23",
  });
  assert.equal(bundle.totaliGlobali.ricevimentiTotali, 2, "Stati terminali annullato/scaduto/bozza_visita vanno esclusi");
  assert.equal(bundle.totaliGlobali.appuntamentiTotali, 1, "Appuntamento archiviato resta contato, annullato escluso");
  assert.equal(bundle.totaliGlobali.clientiConvertitiTotali, 1);

  const summary = stats.computeExecutiveSummary(bundle);
  assert.ok(summary.yearlySeries.some((y) => y.year === 2015), "computeExecutiveSummary deve includere il 2015");
  assert.ok(summary.yearlySeries.some((y) => y.year === 2016), "computeExecutiveSummary deve includere il 2016");

  const retention = loadModule("src/lib/statsRetention.ts");
  const merged = retention.mergeAppointmentsWithSnapshot(
    [{ id: "a-live", gcal_id: "g-live", dataAppuntamento: "2026-01-10", client_id: "c1" }],
    [
      { id: "a-live", gcal_id: "g-live", dataAppuntamento: "2026-01-10", client_id: "c1", crystallized_at: "2026-12-23T09:00:00Z" },
      { id: "a-old-del", gcal_id: "g-old", dataAppuntamento: "2014-03-11", client_id: "c99", crystallized_at: "2026-12-23T09:00:00Z" },
    ]
  );
  assert.equal(merged.length, 2, "Snapshot preserva gli appuntamenti rimossi senza duplicare quelli live");
  assert.equal(merged[1].stato, "archiviato");

  const cassa = read("src/app/admin/cassa/CassaClient.tsx");
  assert.match(cassa, /Cerca evento per nome, cognome, data/);
  assert.equal(cassa.includes("aria-label=\"Seleziona evento dal menu a tendina\""), false);
  assert.equal(cassa.includes("overflowX: \"auto\", padding: \"0.5rem 0 0.2rem 0\""), false);

  const wish = read("src/app/cliente/components/ClientServiceWishlist.tsx");
  assert.match(wish, /IntersectionObserver/);
  assert.match(wish, /selectionInView/);
});

test("7. Hotfix F2 -> Portale Cliente deterministico e force hydrate in demo-percorso/actions.ts", async () => {
  const actions = read("src/app/admin/demo-percorso/actions.ts");
  const matches = actions.match(/hydrateStoreFromCloud\(\{\s*force:\s*true,\s*scopes:\s*\["r2"\]\s*\}\)/g) || [];
  assert.equal(matches.length, 2, "seed e advance devono forzare force: true su R2");

  const { loadModule } = await import("./test-helper.mjs");
  const drp = loadModule("src/lib/demoRolePlay.ts");
  const f2 = drp.resolveDeterministicDemoPortalQuote("quote-demo-rp-live-w", 2);
  assert.ok(f2, "quote-demo-rp-live-w in Fase 2 deve sempre risolversi");
  assert.equal(f2.demo_phase, 2);
  assert.equal(f2.clients?.nome, "Simone");
  assert.equal(drp.resolveDeterministicDemoPortalQuote("quote-demo-inesistente"), null);
});

test("8. Regia Evento: tab Comunicazioni dedicata, Panoramica/Cassa lineari e fix Brand Vault cucina", () => {
  const pageSrc = read("src/app/admin/eventi/[id]/page.tsx");
  assert.match(pageSrc, /"comunicazioni"/);
  assert.match(pageSrc, /hydrateStoreFromCloud\(\{\s*scopes:\s*\["r2",\s*"tickets"\],\s*force:\s*isDemoRoute\s*\}\)/);
  assert.match(pageSrc, /resolveDeterministicDemoPortalQuote/);

  const regiaSrc = read("src/app/admin/eventi/[id]/EventRegiaClient.tsx");
  assert.match(regiaSrc, /key:\s*"comunicazioni"/);
  assert.match(regiaSrc, /function ComunicazioniTab/);
  assert.match(regiaSrc, /"conferma_visita"/);
  assert.match(regiaSrc, /Note Condivise Event \/ Wedding Planner/);
  assert.match(regiaSrc, /EmailComposerPreviewPanel/);
  assert.match(regiaSrc, /saveCoccolaCustomTextAction/);
  assert.match(regiaSrc, /tda-sym-tabs/);
  assert.match(regiaSrc, /Modifica Servizi \/ Genera Allegato B/);
  assert.equal(regiaSrc.includes("Aggiungi Servizio dal Listino"), false);
  assert.equal(regiaSrc.includes('"Celiaci"'), false);
  assert.equal(regiaSrc.includes("Piano Contrattuale (Rate Teoriche)"), false);
  assert.equal(regiaSrc.includes("Cambia / Riassocia Cliente"), false);
  assert.match(regiaSrc, /showTotalizzatori/);
});

test("9. Template email luxury con logo/banner villa e white-label senza 'Amazon SES' in UI", async () => {
  const bannerPath = path.join(projectRoot, "public/email-banner-tda.jpg");
  assert.equal(fs.existsSync(bannerPath), true, "public/email-banner-tda.jpg deve esistere");
  const stat = fs.statSync(bannerPath);
  assert.ok(stat.size > 10000 && stat.size < 200000, `Banner troppo pesante o vuoto: ${stat.size} bytes`);

  const { loadModule } = await import("./test-helper.mjs");
  const tpl = loadModule("src/lib/emailTemplatePreview.ts");
  const html = tpl.renderBrandedTdaEmailHtml({
    subject: "Conferma incontro",
    bodyText: "Gentili Sposi, vi aspettiamo.",
    recipientName: "Simone e Martina",
    ctaLabel: "Apri Area Riservata",
    ctaUrl: "https://ecosistema.laterradegliaranci.it/cliente?id=123",
  });
  assert.ok(html.includes("logo-simbolo.png"));
  assert.ok(html.includes("email-banner-tda.jpg"));
  assert.ok(html.includes("#e58c2c"));
  assert.equal(/amazon ses|ses milano|\baws\b/i.test(html), false);
  assert.equal(/\b(tenuta|banquetting|celiachia|revoca opzione)\b/i.test(html), false);

  const panelSrc = read("src/components/admin/EmailComposerPreviewPanel.tsx");
  const regiaSrc = read("src/app/admin/eventi/[id]/EventRegiaClient.tsx");
  assert.equal(panelSrc.includes("Amazon SES"), false);
  assert.equal(regiaSrc.includes("Amazon SES"), false);
});

test("10. Sync live GCal istantaneo (3-4s) e pulizia eventi cancelled anche con data passata", async () => {
  const calClient = read("src/app/admin/calendario/CalendarioClient.tsx");
  assert.match(calClient, /const POLL_BASE_MS = 4_000;/);
  assert.match(calClient, /const MAX_BACKOFF_MS = 60_000;/);

  const calRoute = read("src/app/api/calendario-window/route.ts");
  assert.match(calRoute, /syncGCalIncrementalFastIfStale\(3_000\)/);

  const { loadModule } = await import("./test-helper.mjs");
  const engine = loadModule("src/lib/calendarSyncEngine.ts");
  const gcalId = "6li62p1j6ti38b9k75imab9k6gp30b9p71j62b9g6ss38cb3c9hj0c356k";
  const quoteId = `gcal-ev-${gcalId}`;
  const existingEventsByGcalId = new Map([
    [
      gcalId,
      {
        id: `gcal-${gcalId}`,
        gcal_id: gcalId,
        summary: "Nota test 16 dic",
        start: "2026-12-16T02:00:00+01:00",
        event_kind: "evento",
        tda_entity_id: quoteId,
      },
    ],
  ]);
  const existingQuotesByKey = new Map([
    [
      quoteId,
      {
        id: quoteId,
        gcal_id: gcalId,
        data_evento: "2026-12-16",
        status: "firmato",
        items: [],
      },
    ],
  ]);

  const res = engine.reconcileIncrementalGCalDelta({
    changedItems: [{ id: gcalId, status: "cancelled" }],
    existingEventsByGcalId,
    existingQuotesByKey,
    candidateClients: [],
    paidQuoteIdsForDeleted: new Set(),
    syncLinks: {},
    anomalies: [],
    manualOverrides: {},
    now: new Date("2026-12-23T11:00:00.000Z"),
  });
  assert.ok(
    res.safePruneQuoteIds.includes(quoteId),
    "Un evento puro gcal-ev-* esplicitamente cancelled deve essere rimosso anche se la data è passata"
  );

  // Protezione intatta per eventi con incassi o contratto
  const resPaid = engine.reconcileIncrementalGCalDelta({
    changedItems: [{ id: gcalId, status: "cancelled" }],
    existingEventsByGcalId,
    existingQuotesByKey,
    candidateClients: [],
    paidQuoteIdsForDeleted: new Set([quoteId]),
    syncLinks: {},
    anomalies: [],
    manualOverrides: {},
    now: new Date("2026-12-23T11:00:00.000Z"),
  });
  assert.equal(
    resPaid.safePruneQuoteIds.includes(quoteId),
    false,
    "Un evento con pagamenti NON deve essere eliminato"
  );
});

