import { test, describe, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  mockR2,
  loadModule,
  backupLocalDatabases,
  restoreLocalDatabases,
  projectRoot,
} from "./test-helper.mjs";

const {
  buildPaymentExpiryNotifications,
  cleanClientDisplayName,
  PAYMENT_PAST_RETENTION_DAYS,
} = loadModule("src/lib/paymentExpiryAlerts.ts");
const { buildOptionExpiryNotifications } = loadModule("src/lib/optionExpiryAlerts.ts");
const {
  archiveBlackboxEntriesToR2,
  archiveNotificationsToR2,
  archiveDispatchLogToR2,
  buildArchiveSummaryFromObjects,
  resetR2ArchiveThrottleForTests,
} = loadModule("src/lib/r2Archive.ts");
const {
  logActivity,
  RETENTION_DAYS,
  SUPABASE_RETENTION_DAYS,
} = loadModule("src/lib/blackbox.ts");
const { getAdminNotificationsAction } = loadModule("src/app/admin/notificationsAction.ts");

describe("Test 16: Notifiche Pagamenti Clienti (Caparra/-6 mesi/Saldo), Finestra 60gg e Cartella Archivio R2 Cifrata", () => {
  beforeEach(() => {
    backupLocalDatabases();
    mockR2.reset();
    resetR2ArchiveThrottleForTests();
  });

  afterEach(() => {
    restoreLocalDatabases();
    mockR2.reset();
    resetR2ArchiveThrottleForTests();
  });

  test("Rate contrattuali: notifica Caparra, 2° Acconto a -6 mesi e Saldo, escludendo €0 GCal e rate >60gg scadute", () => {
    const todayIso = "2026-12-14";

    const alerts = buildPaymentExpiryNotifications({
      todayIso,
      supabaseQuotes: [
        // 1. Matrimonio confermato con 2° acconto in scadenza tra 6 giorni (-6 mesi esatti prima del 20/06/2027 = 20/12/2026)
        {
          id: "q-wedding-upcoming",
          client_id: "cli-1",
          status: "firmato",
          tipo_evento: "wedding",
          data_evento: "2027-06-20",
          data_firma: "2026-10-01",
          totale_calcolato: 14500,
          importo_caparra: 1500,
          importo_secondo_acconto: 3000,
          clients: {
            nome: "Marco & Giulia",
            cognome: "Esposito",
            telefono: "3381122334",
          },
        },
        // 2. Saldo scaduto da 45 giorni (< 60gg -> visibile in campanella)
        {
          id: "q-saldo-overdue-45",
          client_id: "cli-2",
          status: "firmato",
          tipo_evento: "eventi",
          data_evento: "2026-10-30",
          data_firma: "2026-08-01",
          totale_calcolato: 6000,
          importo_caparra: 1500,
          importo_secondo_acconto: 0,
          clients: {
            nome: "Maria Giulia",
            cognome: "Giulia",
            telefono: "3395566778",
          },
        },
        // 3. Rata scaduta da 70 giorni (> 60gg -> rimossa dalla campanella, resta in Cassa/R2)
        {
          id: "q-saldo-old-70",
          client_id: "cli-3",
          status: "firmato",
          tipo_evento: "eventi",
          data_evento: "2026-10-05",
          data_firma: "2026-07-01",
          totale_calcolato: 5000,
          importo_caparra: 1500,
          importo_secondo_acconto: 0,
          clients: { nome: "Antico", cognome: "Cliente" },
        },
        // 4. Voce storica GCal a € 0 -> nessuna notifica finta di pagamento
        {
          id: "gcal-ev-zero-placeholder",
          client_id: "cli-4",
          status: "firmato",
          tipo_evento: "wedding",
          data_evento: "2026-12-20",
          prezzo: 0,
          totale_calcolato: 0,
          importo_caparra: 0,
          importo_secondo_acconto: 0,
          source: "google_calendar",
          is_gcal_projected: true,
        },
      ],
      payments: [
        // Caparra di Marco & Giulia già incassata -> NON deve notificare la caparra, SOLO il 2° acconto!
        {
          id: "pay-1",
          quote_id: "q-wedding-upcoming",
          data_incasso: "2026-10-01",
          importo_cents: 150000,
          metodo: "bonifico",
          incassato_da: "santo_stefano",
          stato: "valido",
          registrato_da: "Roberto Sola",
          created_at: "2026-10-01T10:00:00Z",
        },
        // Caparra del saldo overdue 45gg già pagata -> rimane scoperto il saldo da € 4.500
        {
          id: "pay-2",
          quote_id: "q-saldo-overdue-45",
          data_incasso: "2026-08-01",
          importo_cents: 150000,
          metodo: "bonifico",
          incassato_da: "santo_stefano",
          stato: "valido",
          registrato_da: "Roberto Sola",
          created_at: "2026-08-01T10:00:00Z",
        },
      ],
    });

    assert.strictEqual(PAYMENT_PAST_RETENTION_DAYS, 60);
    assert.strictEqual(alerts.length, 2, `Attese esattamente 2 rate attive, trovate: ${alerts.length}`);

    const upcomingSecondo = alerts.find((a) => a.id === "scadenza-upcoming:q-wedding-upcoming:secondo_acconto");
    assert.ok(upcomingSecondo, "Il 2° acconto a -6 mesi deve generare notifica imminente");
    assert.ok(upcomingSecondo.titolo.includes("tra 6 giorni"));
    assert.ok(upcomingSecondo.messaggio.includes("Marco & Giulia Esposito"));
    assert.ok(upcomingSecondo.messaggio.includes("3.000,00"));
    assert.ok(upcomingSecondo.whatsappUrl?.includes("https://wa.me/393381122334"));
    assert.ok(!upcomingSecondo.whatsappUrl?.includes("Tenuta"));

    const overdueSaldo = alerts.find((a) => a.id === "scadenza-overdue:q-saldo-overdue-45:saldo");
    assert.ok(overdueSaldo, "Il saldo scaduto da 45gg (<60gg) deve comparire in campanella");
    assert.ok(overdueSaldo.messaggio.startsWith("Maria Giulia:"), `Cognome duplicato non pulito: ${overdueSaldo.messaggio}`);
    assert.ok(!overdueSaldo.messaggio.includes("Giulia Giulia"));
    assert.ok(overdueSaldo.messaggio.includes("4.500,00"));
    assert.strictEqual(
      alerts.some((a) => a.id.includes("q-saldo-old-70")),
      false,
      "Rate scadute oltre 60gg non devono restare in campanella"
    );
    assert.strictEqual(
      alerts.some((a) => a.id.includes("gcal-ev-zero")),
      false,
      "Eventi GCal a €0 non devono generare notifiche rata"
    );
  });

  test("cleanClientDisplayName deduplica cognomi ripetuti e rispetta la finestra 60gg sulle opzioni", () => {
    assert.strictEqual(cleanClientDisplayName("Alessandro Di Bello", "Di Bello"), "Alessandro Di Bello");
    assert.strictEqual(cleanClientDisplayName("Mario", "Rossi"), "Mario Rossi");

    const optAlerts = buildOptionExpiryNotifications({
      todayIso: "2026-12-14",
      gcalOptions: [
        {
          id: "dl-45",
          gcal_id: "dl-45",
          client_id: "c-45",
          summary: "Scadenza opzione Test 45gg",
          start_at: "2026-10-30T09:00:00Z", // 45gg fa -> dentro 60gg
          is_option_deadline: true,
        },
        {
          id: "dl-65",
          gcal_id: "dl-65",
          client_id: "c-65",
          summary: "Scadenza opzione Test 65gg",
          start_at: "2026-10-10T09:00:00Z", // 65gg fa -> fuori 60gg
          is_option_deadline: true,
        },
      ],
    });

    assert.strictEqual(optAlerts.length, 1);
    assert.strictEqual(optAlerts[0].id, "option-deadline:dl-45");
  });

  test("Cartella Archivio R2 (`archivio/`) cifra in AES-256-GCM Scatola Nera, Notifiche e Dispatch senza file sparsi", async () => {
    assert.strictEqual(RETENTION_DAYS, 60, "La ritenzione attiva della Scatola Nera deve essere 60 giorni");
    assert.strictEqual(SUPABASE_RETENTION_DAYS, 60, "La ritenzione su DB Supabase della Scatola Nera deve essere 60 giorni");

    const entry = logActivity({
      category: "CASSA",
      actor: "Roberto Sola",
      action: "TEST_ARCHIVIO_R2",
      message: "Verifica archiviazione permanente cifrata su Cloudflare R2",
      metadata: { email: "privato@test.it", amount: 1500 },
    });

    await new Promise((r) => setTimeout(r, 40));

    await archiveNotificationsToR2(
      [
        {
          id: "scadenza-overdue:q1:saldo",
          tipo: "scadenza_rata",
          titolo: "🚨 Scadenza Rata Superata",
          messaggio: "Coppia Test: Saldo di € 3.000,00 scaduta da 10 giorni!",
          data: "2026-12-04",
          link: "/admin/eventi/q1?tab=cassa",
          badgeLabel: "Scaduta",
          priorita: "alta",
        },
      ],
      { force: true }
    );

    await archiveDispatchLogToR2({
      timestamp: "2026-12-14T11:30:00Z",
      ticket_id: "t-1",
      client_name: "Coppia Test",
      channel: "simulated",
      success: true,
    });

    const bucketName = process.env.R2_BUCKET_NAME || "la-terra-degli-aranci";
    const bucket = mockR2.buckets.get(bucketName);
    assert.ok(bucket, "Il bucket MockR2 deve esistere");

    const r2Objects = Array.from(bucket.entries()).map(([key, body]) => ({
      key,
      size: typeof body === "string" ? body.length : Buffer.byteLength(body || ""),
      lastModified: new Date(),
    }));
    const summary = buildArchiveSummaryFromObjects(r2Objects);

    assert.strictEqual(summary.folder, "archivio/");
    assert.ok(summary.streams.scatola_nera >= 1, "Deve esistere archivio/scatola_nera/YYYY_MM.enc.json");
    assert.ok(summary.streams.notifiche >= 1, "Deve esistere archivio/notifiche/YYYY_MM.enc.json");
    assert.ok(summary.streams.dispatch_log >= 1, "Deve esistere archivio/dispatch_log/YYYY_MM.enc.json");

    const notifFile = summary.files.find((f) => f.stream === "notifiche");
    const bbFile = summary.files.find((f) => f.stream === "scatola_nera");
    assert.ok(notifFile && bbFile);

    const rawNotifVal = bucket.get(notifFile.key);
    const rawBbVal = bucket.get(bbFile.key);
    const rawNotifBody = typeof rawNotifVal === "string" ? rawNotifVal : Buffer.from(rawNotifVal?.Body || "").toString("utf8");
    const rawBbBody = typeof rawBbVal === "string" ? rawBbVal : Buffer.from(rawBbVal?.Body || "").toString("utf8");

    // Verifica crittografia AES-256-GCM: nessuna PII in chiaro sul bucket!
    assert.ok(rawNotifBody.includes('"alg":"aes-256-gcm"'));
    assert.strictEqual(rawNotifBody.includes("Coppia Test"), false, "Il payload notifiche su R2 deve essere cifrato");
    assert.ok(rawBbBody.includes('"alg":"aes-256-gcm"'));
    assert.strictEqual(rawBbBody.includes("privato@test.it"), false, "I log Scatola Nera su R2 devono essere cifrati");
    assert.ok(entry.id);

    // Verifica ulteriore deduplicazione e merge mensile esplicito su archiveBlackboxEntriesToR2
    const mergedCount = await archiveBlackboxEntriesToR2([
      entry,
      { id: "bb-extra-2", timestamp: "2026-12-14T12:00:00Z", level: "INFO", category: "CASSA", actor: "Roberto", action: "INCASSO", message: "Test" },
    ]);
    assert.strictEqual(mergedCount, 2);

    // Chiamando getAdminNotificationsAction verifica nessun errore in ambiente test
    const bellNotifs = await getAdminNotificationsAction();
    assert.ok(Array.isArray(bellNotifs));
  });

  test("Copertura totale Scatola Nera + Next.js after(): GCal, Cron, Webhook, Login, Blog, Media, Clienti, Eventi", () => {
    const blackboxSrc = fs.readFileSync(path.join(projectRoot, "src", "lib", "blackbox.ts"), "utf8");
    assert.ok(blackboxSrc.includes("from 'next/server'"), "blackbox.ts deve importare after() da next/server");
    assert.ok(blackboxSrc.includes("after("), "blackbox.ts deve usare after() per il flush cloud serverless");

    const monitoredFiles = [
      "src/lib/calendarSyncEngine.ts",
      "src/app/api/cron/gcal-sync/route.ts",
      "src/app/api/gcal/webhook/route.ts",
      "src/app/admin/calendario/gcalActions.ts",
      "src/app/api/auth/login/route.ts",
      "src/app/api/admin/wp-posts/route.ts",
      "src/app/api/admin/wp-media/route.ts",
      "src/app/admin/clienti/actions.ts",
      "src/app/admin/eventi/[id]/actions.ts",
      "src/app/admin/preventivi/actions.ts",
    ];
    for (const rel of monitoredFiles) {
      const content = fs.readFileSync(path.join(projectRoot, rel), "utf8");
      assert.ok(
        content.includes("logActivity") || content.includes("logError"),
        `Il modulo ${rel} deve registrare attività/errori nella Scatola Nera`
      );
    }

    const gcalStoreSrc = fs.readFileSync(path.join(projectRoot, "src", "lib", "gcalCloudStore.ts"), "utf8");
    assert.ok(gcalStoreSrc.includes("GCAL_SUPABASE_SYNC_ERRORE"), "gcalCloudStore deve tracciare errori sync Supabase nella Scatola Nera");

    const layoutSrc = fs.readFileSync(path.join(projectRoot, "src", "app", "admin", "layout.tsx"), "utf8");
    assert.strictEqual(layoutSrc.includes("Open Day Live"), false, "La tab 'Open Day Live' va rimossa dalla sidebar admin");

    const clientiPageSrc = fs.readFileSync(path.join(projectRoot, "src", "app", "admin", "clienti", "page.tsx"), "utf8");
    const clientiClientSrc = fs.readFileSync(path.join(projectRoot, "src", "app", "admin", "clienti", "ClientiClient.tsx"), "utf8");
    assert.ok(clientiPageSrc.includes("getOpenDayAdminData"), "Clienti & Eventi (CRM) deve includere gli iscritti Open Day");
    assert.ok(clientiClientSrc.includes('selectedStage === "openday"'), "ClientiClient deve preservare il filtro 'Registrati Open Day'");
  });
});
