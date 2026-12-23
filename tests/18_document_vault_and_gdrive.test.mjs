import test, { after, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  backupLocalDatabases,
  loadModule,
  mockR2,
  projectRoot,
  restoreLocalDatabases,
  setS3MockActive,
} from "./test-helper.mjs";

const sbDb = loadModule("src/lib/supabaseDb.ts");
const gcalCloud = loadModule("src/lib/gcalCloudStore.ts");
const gdrive = loadModule("src/lib/gdriveBackup.ts");
const vault = loadModule("src/lib/documentVault.ts");
const blackbox = loadModule("src/lib/blackbox.ts");
const presentazioniCloud = loadModule("src/lib/presentazioniCloud.ts");
const r2Archive = loadModule("src/lib/r2Archive.ts");
const healthMonitor = loadModule("src/lib/systemHealthMonitor.ts");
const notifications = loadModule("src/app/admin/notificationsAction.ts");

function readSource(relPath) {
  return fs.readFileSync(path.join(projectRoot, relPath), "utf8");
}

function createMetaSupabaseMock(options = {}) {
  const state = {
    failAll: Boolean(options.failAll),
    metaRows: new Map(),
  };

  const factory = () => ({
    from(table) {
      let mode = "select";
      let eqFilter = null;
      let likeFilter = null;
      let orderAsc = true;
      let limitVal = 100;
      let upsertRow = null;

      const exec = async () => {
        if (state.failAll) {
          return { data: null, error: { message: "MOCK_SUPABASE_OFFLINE" }, status: 503 };
        }
        if (table !== "gcal_sync_meta") {
          return { data: [], error: null, status: 200 };
        }

        if (mode === "upsert") {
          const k = String(upsertRow?.key || "");
          if (k) {
            state.metaRows.set(k, {
              key: k,
              payload: upsertRow.payload,
              updated_at: upsertRow.updated_at || new Date().toISOString(),
            });
          }
          return { data: [upsertRow], error: null, status: 200 };
        }

        if (mode === "delete") {
          if (eqFilter?.col === "key") {
            state.metaRows.delete(String(eqFilter.val));
          }
          return { data: [], error: null, status: 200 };
        }

        let rows = Array.from(state.metaRows.values());
        if (eqFilter?.col === "key") {
          rows = rows.filter((r) => r.key === String(eqFilter.val));
        }
        if (likeFilter?.col === "key") {
          const prefix = String(likeFilter.pattern || "").replace(/%$/, "");
          rows = rows.filter((r) => r.key.startsWith(prefix));
        }
        rows.sort((a, b) =>
          orderAsc
            ? String(a.updated_at).localeCompare(String(b.updated_at))
            : String(b.updated_at).localeCompare(String(a.updated_at))
        );
        if (limitVal > 0) rows = rows.slice(0, limitVal);
        return { data: rows, error: null, status: 200 };
      };

      const chain = {
        select() {
          mode = "select";
          return chain;
        },
        upsert(row) {
          mode = "upsert";
          upsertRow = row;
          return chain;
        },
        delete() {
          mode = "delete";
          return chain;
        },
        eq(col, val) {
          eqFilter = { col, val };
          return chain;
        },
        like(col, pattern) {
          likeFilter = { col, pattern };
          return chain;
        },
        order(_col, opts) {
          orderAsc = opts?.ascending !== false;
          return chain;
        },
        limit(n) {
          limitVal = n;
          return chain;
        },
        async maybeSingle() {
          const res = await exec();
          if (res.error) return res;
          return { data: res.data[0] || null, error: null, status: 200 };
        },
        then(resolve, reject) {
          return exec().then(resolve, reject);
        },
      };
      return chain;
    },
  });

  return { state, factory };
}

const originalFetch = globalThis.fetch;
const originalFolderEnv = process.env.GOOGLE_DRIVE_CONTRACTS_FOLDER_ID;
const originalSubfolderMapEnv = process.env.GOOGLE_DRIVE_SUBFOLDER_IDS;
const originalBridgeUrlEnv = process.env.GDRIVE_BACKUP_WEBHOOK_URL;
const originalBridgeSecretEnv = process.env.GDRIVE_BACKUP_WEBHOOK_SECRET;
const originalLocalOnlyEnv = process.env.TDA_LOCAL_ONLY;

before(() => {
  backupLocalDatabases();
  delete process.env.TDA_LOCAL_ONLY;
});

beforeEach(() => {
  mockR2.reset();
  setS3MockActive(true);
  gdrive.clearGDriveBackupCacheForTest();
  globalThis.fetch = originalFetch;
});

after(() => {
  globalThis.fetch = originalFetch;
  sbDb.setSupabaseClientFactoryForTest(null);
  sbDb.setSupabaseSchemaCapabilitiesForTest(null);
  sbDb.resetSupabaseDbCachesForTest();
  mockR2.reset();
  setS3MockActive(false);
  if (originalFolderEnv === undefined) delete process.env.GOOGLE_DRIVE_CONTRACTS_FOLDER_ID;
  else process.env.GOOGLE_DRIVE_CONTRACTS_FOLDER_ID = originalFolderEnv;
  if (originalSubfolderMapEnv === undefined) delete process.env.GOOGLE_DRIVE_SUBFOLDER_IDS;
  else process.env.GOOGLE_DRIVE_SUBFOLDER_IDS = originalSubfolderMapEnv;
  if (originalBridgeUrlEnv === undefined) delete process.env.GDRIVE_BACKUP_WEBHOOK_URL;
  else process.env.GDRIVE_BACKUP_WEBHOOK_URL = originalBridgeUrlEnv;
  if (originalBridgeSecretEnv === undefined) delete process.env.GDRIVE_BACKUP_WEBHOOK_SECRET;
  else process.env.GDRIVE_BACKUP_WEBHOOK_SECRET = originalBridgeSecretEnv;
  if (originalLocalOnlyEnv === undefined) delete process.env.TDA_LOCAL_ONLY;
  else process.env.TDA_LOCAL_ONLY = originalLocalOnlyEnv;
  restoreLocalDatabases();
});

test("AES-256-GCM binario: cifra/decifra Buffer PDF esatto e rileva manomissione", () => {
  const samplePdf = Buffer.from("%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF", "utf8");
  const env = vault.encryptVaultBuffer(samplePdf, {
    contentType: "application/pdf",
    fileName: "contratto_test.pdf",
  });

  assert.equal(env.alg, "aes-256-gcm");
  assert.equal(env.v, 1);
  assert.equal(env.fileName, undefined, "Nessun nome file/PII in chiaro fuori dal ciphertext");
  assert.ok(!env.ct.includes("Catalog"), "Il payload su R2 non deve mai essere leggibile in chiaro");

  const dec = vault.decryptVaultBuffer(env);
  assert.deepEqual(dec.buffer, samplePdf);
  assert.equal(dec.contentType, "application/pdf");

  const tampered = { ...env, ct: Buffer.from("tampered").toString("base64") };
  assert.throws(() => vault.decryptVaultBuffer(tampered));
});

test("Regime normale R2 online: salva cifrato su R2 con ZERO righe lasciate su Supabase", async () => {
  const sb = createMetaSupabaseMock();
  sbDb.setSupabaseClientFactoryForTest(sb.factory);
  sbDb.setSupabaseSchemaCapabilitiesForTest({ online: true, hasGCalSyncMetaTable: true });
  await gcalCloud.saveGCalAuthCloud({ connected: false });

  const pdfBytes = Buffer.from("%PDF-1.7 test contratto matrimonio Carmine & Valeria", "utf8");
  const res = await vault.saveEncryptedDocumentToVault({
    kind: "contract_pdf",
    id: "quote-normale-001",
    fileName: "Carmine-Preziosi.pdf",
    contentType: "application/pdf",
    buffer: pdfBytes,
    retryDelaysMs: [0],
    skipGDrive: true,
  });

  assert.equal(res.ok, true);
  assert.equal(res.storage, "r2");
  assert.equal(res.r2Key, "archivio/contratti/pdf/quote-normale-001.pdf.enc");
  assert.equal(sb.state.metaRows.size, 0, "Con R2 online non va salvato nulla su Supabase");

  const rawStored = mockR2.getRaw("la-terra-degli-aranci", res.r2Key);
  assert.ok(rawStored && typeof rawStored === "string");
  assert.ok(!rawStored.includes("Carmine"), "Su R2 il PDF deve essere cifrato AES-256-GCM");

  const readRes = await vault.readEncryptedDocumentFromVault({
    kind: "contract_pdf",
    id: "quote-normale-001",
  });
  assert.equal(readRes.found, true);
  assert.equal(readRes.source, "r2");
  assert.deepEqual(readRes.buffer, pdfBytes);
});

test("Failover temporaneo Supabase su outage R2 + svuotamento automatico al ripristino R2", async () => {
  const sb = createMetaSupabaseMock();
  sbDb.setSupabaseClientFactoryForTest(sb.factory);
  sbDb.setSupabaseSchemaCapabilitiesForTest({ online: true, hasGCalSyncMetaTable: true });
  await gcalCloud.saveGCalAuthCloud({ connected: false });

  // 1. Simula Cloudflare R2 irraggiungibile durante una firma
  mockR2.setFailover(true, new Error("R2_TIMEOUT_SIMULATED"));
  const contractBytes = Buffer.from("%PDF-1.7 Firma Critica Sposi", "utf8");

  const parkRes = await vault.saveEncryptedDocumentToVault({
    kind: "contract_pdf",
    id: "quote-failover-002",
    fileName: "Maria-Ferraioli.pdf",
    contentType: "application/pdf",
    buffer: contractBytes,
    retryDelaysMs: [0, 0, 0],
    skipGDrive: true,
  });

  assert.equal(parkRes.ok, true);
  assert.equal(parkRes.storage, "supabase_outbox_temp");
  assert.equal(sb.state.metaRows.size, 1, "Deve esserci 1 record temporaneo in outbox Supabase");

  // 2. R2 torna online -> il cron/dashboard chiama drainPendingR2Outbox()
  mockR2.setFailover(false);
  const drainRes = await vault.drainPendingR2Outbox();

  assert.equal(drainRes.ok, true);
  assert.equal(drainRes.checked, 1);
  assert.equal(drainRes.drained, 1);
  assert.equal(drainRes.remaining, 0);
  assert.equal(sb.state.metaRows.size, 0, "Dopo il drain Supabase deve tornare a 0 righe!");

  // 3. Verifica che il PDF ora sia decifrabile direttamente da R2 bit-per-bit
  const readRes = await vault.readEncryptedDocumentFromVault({
    kind: "contract_pdf",
    id: "quote-failover-002",
  });
  assert.equal(readRes.found, true);
  assert.equal(readRes.source, "r2");
  assert.deepEqual(readRes.buffer, contractBytes);
});

test("Self-healing read: lettura durante recupero sposta il file da Supabase a R2 e libera il DB", async () => {
  const sb = createMetaSupabaseMock();
  sbDb.setSupabaseClientFactoryForTest(sb.factory);
  sbDb.setSupabaseSchemaCapabilitiesForTest({ online: true, hasGCalSyncMetaTable: true });

  mockR2.setFailover(true);
  const addendumBytes = Buffer.from("%PDF-1.7 Addendum B Variazione", "utf8");
  await vault.saveEncryptedDocumentToVault({
    kind: "addendum_pdf",
    id: "chg-selfheal-003",
    fileName: "Addendum-Test.pdf",
    contentType: "application/pdf",
    buffer: addendumBytes,
    retryDelaysMs: [0],
    skipGDrive: true,
  });
  assert.equal(sb.state.metaRows.size, 1);

  // R2 torna online senza aver ancora lanciato il cron: Roberto apre il PDF e innesca self-healing
  mockR2.setFailover(false);
  const readRes = await vault.readEncryptedDocumentFromVault({
    kind: "addendum_pdf",
    id: "chg-selfheal-003",
  });
  assert.equal(readRes.found, true);
  assert.equal(readRes.source, "r2");
  assert.deepEqual(readRes.buffer, addendumBytes);
  assert.equal(sb.state.metaRows.size, 0, "Self-healing deve eliminare subito la riga da Supabase");
});

test("Doppio blackout (R2 down + Supabase down): fallisce in modo esplicito senza falsi OK", async () => {
  const sb = createMetaSupabaseMock({ failAll: true });
  sbDb.setSupabaseClientFactoryForTest(sb.factory);
  sbDb.setSupabaseSchemaCapabilitiesForTest({ online: true, hasGCalSyncMetaTable: true });
  mockR2.setFailover(true);

  const res = await vault.saveEncryptedDocumentToVault({
    kind: "contract_pdf",
    id: "quote-total-fail",
    fileName: "Fail.pdf",
    contentType: "application/pdf",
    buffer: Buffer.from("PDF"),
    retryDelaysMs: [0, 0],
    skipGDrive: true,
  });

  assert.equal(res.ok, false);
  assert.ok(res.error && res.error.length > 10);
});

test("Doppio backup Google Drive nella cartella cliente + retry puntatore leggero senza binari su Supabase", async () => {
  const sb = createMetaSupabaseMock();
  sbDb.setSupabaseClientFactoryForTest(sb.factory);
  sbDb.setSupabaseSchemaCapabilitiesForTest({ online: true, hasGCalSyncMetaTable: true });

  process.env.GOOGLE_DRIVE_CONTRACTS_FOLDER_ID = "folder_n8n_tda_root";
  await gcalCloud.saveGCalAuthCloud({
    connected: true,
    email: "segreteriatda@gmail.com",
    refresh_token: "rt_test",
    access_token: "at_test_valid",
    expires_at: Date.now() + 3600_000,
    scope: "https://www.googleapis.com/auth/calendar https://www.googleapis.com/auth/drive",
    gdrive_enabled: true,
  });

  const driveCalls = [];
  let driveUploadStatus = 503;

  globalThis.fetch = async (url, init = {}) => {
    const urlStr = String(url);
    driveCalls.push({ url: urlStr, method: init.method || "GET", body: init.body });

    if (urlStr.startsWith("https://www.googleapis.com/drive/v3/files?")) {
      if (urlStr.includes("mimeType%20%3D%20'application%2Fvnd.google-apps.folder'") || urlStr.includes("mimeType+%3D")) {
        return new Response(JSON.stringify({ files: [{ id: "subfolder_wedding_id", name: "Contratti Wedding" }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      // File existence check -> not found
      return new Response(JSON.stringify({ files: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (urlStr.startsWith("https://www.googleapis.com/upload/drive/v3/files")) {
      if (driveUploadStatus >= 500) {
        return new Response("Drive temporaneamente offline", { status: driveUploadStatus });
      }
      return new Response(JSON.stringify({ id: "drive_file_123", webViewLink: "https://drive.google.com/file/d/drive_file_123/view" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    throw new Error(`Unexpected fetch URL in test: ${urlStr}`);
  };

  // 1. Prima chiamata: R2 OK, ma Drive dà 503 -> salva su R2 + SOLO micro-puntatore JSON su Supabase (nessun binario!)
  const pdfBytes = Buffer.from("%PDF-1.7 Doppio Backup Drive Test", "utf8");
  const saveRes = await vault.saveEncryptedDocumentToVault({
    kind: "contract_pdf",
    id: "quote-drive-004",
    fileName: "Sposi-Drive.pdf",
    contentType: "application/pdf",
    buffer: pdfBytes,
    gdriveSubfolder: "Contratti Wedding",
    retryDelaysMs: [0],
  });

  assert.equal(saveRes.ok, true);
  assert.equal(saveRes.storage, "r2");
  assert.equal(saveRes.gdrive?.ok, false);
  assert.equal(sb.state.metaRows.size, 1);

  const queuedRow = Array.from(sb.state.metaRows.values())[0];
  assert.ok(queuedRow.key.startsWith("gdrive_outbox:"));
  assert.equal(queuedRow.payload.envelope, undefined, "Il puntatore gdrive_outbox NON deve contenere binari PDF in Supabase");
  assert.equal(queuedRow.payload.r2Key, "archivio/contratti/pdf/quote-drive-004.pdf.enc");

  // 2. Drive torna disponibile -> drainPendingR2Outbox legge da R2, carica su Drive e cancella il puntatore Supabase
  driveUploadStatus = 200;
  const drainRes = await vault.drainPendingR2Outbox();
  assert.equal(drainRes.gdriveSynced, 1);
  assert.equal(sb.state.metaRows.size, 0, "Puntatore gdrive_outbox rimosso da Supabase dopo upload");

  const uploadCall = driveCalls.find(
    (c) => c.url.startsWith("https://www.googleapis.com/upload/drive/v3/files") && c.method === "POST"
  );
  assert.ok(uploadCall, "Deve aver invocato l'upload multipart su Google Drive v3");
});

test("Monitoraggio collegamenti & Scatola Nera: registra GDRIVE_BACKUP_ERRORE, R2_LETTURA_O_DECIFRA_ERRORE, CONNESSIONE_R2_KO e allerta in Campanella", async () => {
  const sb = createMetaSupabaseMock();
  sbDb.setSupabaseClientFactoryForTest(sb.factory);
  sbDb.setSupabaseSchemaCapabilitiesForTest({ online: true, hasGCalSyncMetaTable: true });

  process.env.GDRIVE_BACKUP_WEBHOOK_URL = "https://n8n.creativiastudio.com/webhook/tda-drive-backup";
  process.env.GDRIVE_BACKUP_WEBHOOK_SECRET = "test_secret_monitor";
  await gcalCloud.saveGCalAuthCloud({
    connected: true,
    email: "segreteriatda@gmail.com",
    refresh_token: "rt_mon",
    access_token: "at_mon_valid",
    expires_at: Date.now() + 3600_000,
  });

  try {
    // 1. Tutto sano -> nessun issue
    const okHealth = await healthMonitor.runSystemConnectionsHealthCheck({ logToBlackbox: false });
    assert.equal(okHealth.ok, true);
    assert.equal(okHealth.issues.length, 0);

    // 2. Errore Drive 503 -> registra GDRIVE_BACKUP_ERRORE in Scatola Nera
    globalThis.fetch = async () => new Response("Drive 503", { status: 503 });
    await vault.saveEncryptedDocumentToVault({
      kind: "contract_pdf",
      id: "mon-drive-fail",
      fileName: "Test-Monitor.pdf",
      contentType: "application/pdf",
      buffer: Buffer.from("%PDF-1.7 monitor"),
      gdriveSubfolder: "Preventivi",
      retryDelaysMs: [0],
    });

    const entriesAfterDrive = blackbox.getBlackboxEntries({ category: "SISTEMA", limit: 30 });
    assert.ok(
      entriesAfterDrive.some((e) => e.action === "GDRIVE_BACKUP_ERRORE" && e.level === "ERROR"),
      "GDRIVE_BACKUP_ERRORE deve essere registrato in Scatola Nera"
    );

    // 3. Envelope R2 corrotto/manomesso in lettura -> registra R2_LETTURA_O_DECIFRA_ERRORE in Scatola Nera
    const r2KeyCorrupt = vault.buildDocumentVaultR2Key("contract_pdf", "mon-corrupt-001");
    mockR2.setRaw("la-terra-degli-aranci", r2KeyCorrupt, JSON.stringify({ v: 1, alg: "aes-256-gcm", iv: "bad", tag: "bad", ct: "bad", sha256: "bad" }));
    const corruptRead = await vault.readEncryptedDocumentFromVault({ kind: "contract_pdf", id: "mon-corrupt-001" });
    assert.equal(corruptRead.found, false);
    const entriesAfterCorrupt = blackbox.getBlackboxEntries({ category: "SISTEMA", limit: 30 });
    assert.ok(
      entriesAfterCorrupt.some((e) => e.action === "R2_LETTURA_O_DECIFRA_ERRORE" && e.level === "ERROR"),
      "R2_LETTURA_O_DECIFRA_ERRORE deve essere registrato in Scatola Nera"
    );

    // 4. R2 offline -> monitor collegamenti logga CONNESSIONE_R2_KO e Campanella Notifiche espone sistema_allerta
    mockR2.setFailover(true, new Error("R2_DOWN_MONITOR_TEST"));
    const koHealth = await healthMonitor.runSystemConnectionsHealthCheck({ logToBlackbox: true });
    assert.equal(koHealth.ok, false);
    assert.equal(koHealth.services.r2.ok, false);
    assert.ok(koHealth.issues.some((i) => i.action === "CONNESSIONE_R2_KO"));

    const entriesAfterMonitor = blackbox.getBlackboxEntries({ category: "SISTEMA", limit: 30 });
    assert.ok(
      entriesAfterMonitor.some((e) => e.action === "CONNESSIONE_R2_KO" && e.level === "ERROR"),
      "CONNESSIONE_R2_KO deve essere registrato in Scatola Nera"
    );

    mockR2.setFailover(false);
    const bellAlerts = await notifications.getAdminNotificationsAction();
    const r2BellAlert = bellAlerts.find((n) => n.id === "sistema_allerta:r2");
    assert.ok(r2BellAlert, "La Campanella Notifiche deve mostrare l'allerta collegamento R2");
    assert.equal(r2BellAlert.tipo, "sistema_allerta");
    assert.equal(r2BellAlert.link, "/admin/scatola-nera");
    assert.equal(r2BellAlert.badgeLabel, "Allerta Sistema");
    assert.equal(r2BellAlert.priorita, "alta");
  } finally {
    delete process.env.GDRIVE_BACKUP_WEBHOOK_URL;
    delete process.env.GDRIVE_BACKUP_WEBHOOK_SECRET;
  }
});

test("Canale 1 n8n Drive Bridge: backup automatico senza OAuth Roberto + routing sottocartelle e retry 503", async () => {
  const sb = createMetaSupabaseMock();
  sbDb.setSupabaseClientFactoryForTest(sb.factory);
  sbDb.setSupabaseSchemaCapabilitiesForTest({ online: true, hasGCalSyncMetaTable: true });
  await gcalCloud.saveGCalAuthCloud({ connected: false });

  process.env.GDRIVE_BACKUP_WEBHOOK_URL = "https://n8n.creativiastudio.com/webhook/tda-drive-backup";
  process.env.GDRIVE_BACKUP_WEBHOOK_SECRET = "test_secret_256bit";
  process.env.GOOGLE_DRIVE_SUBFOLDER_IDS = JSON.stringify({
    "Contratti Wedding": "1gSTfWMZaVKenP6DlOAQo-yI4M-6k4IgH",
    "Contratti Eventi": "15zCObQ93WJpzj4DniXsRtYTo4RUxTSBo",
    "Addenda": "16uOir30oEmZY1Y2glmTiJtLVWgl-6ffr",
    "Preventivi": "1xG-sVzFbI4dUO0pSC_xpXuZbq62SOOO-",
  });

  try {
    const status = await gdrive.getGoogleDriveBackupStatus();
    assert.equal(status.hasDriveScope, true);
    assert.equal(status.mode, "n8n_bridge");

    const captured = [];
    let bridgeStatus = 503;

    globalThis.fetch = async (url, init = {}) => {
      captured.push({ url: String(url), headers: init.headers, body: JSON.parse(String(init.body || "{}")) });
      if (bridgeStatus >= 500) {
        return new Response("n8n busy", { status: bridgeStatus });
      }
      return new Response(JSON.stringify({ ok: true, fileId: "drive_n8n_999" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    };

    const pdfBytes = Buffer.from("%PDF-1.7 Contratto Eventi via n8n bridge", "utf8");
    const res1 = await vault.saveEncryptedDocumentToVault({
      kind: "contract_pdf",
      id: "quote-bridge-005",
      fileName: "Azienda-Rossi.pdf",
      contentType: "application/pdf",
      buffer: pdfBytes,
      gdriveSubfolder: "Contratti Eventi",
      retryDelaysMs: [0],
    });

    assert.equal(res1.ok, true);
    assert.equal(res1.storage, "r2");
    assert.equal(res1.gdrive?.ok, false);
    assert.equal(sb.state.metaRows.size, 1);

    bridgeStatus = 200;
    const drain = await vault.drainPendingR2Outbox();
    assert.equal(drain.gdriveSynced, 1);
    assert.equal(sb.state.metaRows.size, 0);

    const lastReq = captured[captured.length - 1];
    assert.equal(lastReq.headers["x-tda-backup-secret"], "test_secret_256bit");
    assert.equal(lastReq.body.folderId, "15zCObQ93WJpzj4DniXsRtYTo4RUxTSBo");
    assert.equal(lastReq.body.contentBase64, pdfBytes.toString("base64"));
  } finally {
    delete process.env.GDRIVE_BACKUP_WEBHOOK_URL;
    delete process.env.GDRIVE_BACKUP_WEBHOOK_SECRET;
    delete process.env.GOOGLE_DRIVE_SUBFOLDER_IDS;
  }
});

test("Controlli statici sicurezza archivio documenti, zero URL pubblici e Brand Vault", () => {
  const genPdf = readSource("src/app/api/generate-pdf/route.ts");
  assert.match(genPdf, /saveEncryptedDocumentToVault/);
  assert.equal(genPdf.includes("pub-ace85c0d"), false, "Nessun fallback su URL pubblico pub-r2.dev");
  assert.match(genPdf, /status:\s*503/);

  const pdfGet = readSource("src/app/api/pdf/[id]/route.ts");
  assert.match(pdfGet, /readEncryptedDocumentFromVault/);
  assert.match(pdfGet, /readRawR2ObjectBuffer/);
  assert.equal(/NextResponse\.redirect\(matchedPdf\.url\)/.test(pdfGet), false, "Mai redirect verso URL pubblici R2");

  const prevAct = readSource("src/app/admin/preventivi/actions.ts");
  assert.match(prevAct, /saveEncryptedDocumentToVault/);
  assert.equal(/uploadJsonToR2\(/.test(prevAct), false, "Preventivi non devono essere salvati in chiaro su R2");

  const addPdf = readSource("src/lib/pdf/generateAddendumPdf.ts");
  assert.match(addPdf, /saveEncryptedDocumentToVault/);
  assert.equal(/uploadPdfToR2\(/.test(addPdf), false);

  const modAct = readSource("src/app/preventivi/modifica/actions.ts");
  assert.match(modAct, /archived_in_r2/);

  const contrattiPage = readSource("src/app/admin/contratti/page.tsx");
  assert.match(contrattiPage, /drainPendingR2Outbox/);
  assert.match(contrattiPage, /getDocumentVaultHealthSummary/);
  assert.match(contrattiPage, /\/api\/auth\/google\?return_to=\/admin\/contratti/);

  const brandForbidden = /\b(Tenuta|Banquetting|Revoca opzione|Revoca Contratto|celiachia)\b/i;
  for (const file of [
    "src/lib/documentVault.ts",
    "src/lib/gdriveBackup.ts",
    "src/lib/presentazioniCloud.ts",
    "src/lib/presentazioniAnalyticsUtils.ts",
    "src/lib/calendarioLoader.ts",
    "src/app/admin/presentazioni/PresentazioniAdminClient.tsx",
    "src/app/segreteria/SegreteriaClient.tsx",
    "src/app/cliente/ClientPortalWrapper.tsx",
    "src/app/cliente/components/ClientDocuments.tsx",
    "src/app/cliente/components/PaymentSchedule.tsx",
    "src/app/api/generate-pdf/route.ts",
    "src/app/api/pdf/[id]/route.ts",
    "src/app/admin/contratti/page.tsx",
    "src/app/preventivi/modifica/actions.ts",
  ]) {
    assert.equal(brandForbidden.test(readSource(file)), false, `Brand Vault violation in ${file}`);
  }
});

test("Anti-overwrite R2: errore transitorio in lettura NON azzera mai analytics Presentazioni, archivio mensile né feed Scatola Nera", async () => {
  await blackbox.flushBlackboxR2Queue();

  // 1. Seed dati reali preesistenti su tutti e 3 i flussi R2
  await presentazioniCloud.recordPresentationScan({
    slug: "matrimonio-test-integrita",
    source: "qr",
    isUnique: true,
    userAgent: "TestAgent/1.0",
  });
  await presentazioniCloud.recordPresentationScan({
    slug: "matrimonio-test-integrita",
    source: "direct",
    isUnique: false,
    userAgent: "TestAgent/1.0",
  });

  const seededMonthCount = await r2Archive.archiveBlackboxEntriesToR2([
    {
      id: "bb_hist_seed_1",
      timestamp: "2026-12-15T10:00:00.000Z",
      actor: "admin",
      action: "SEED_STORICO",
      target: "Contratto 1",
    },
  ]);
  assert.equal(seededMonthCount, 1);

  blackbox.logActivity({
    category: "SISTEMA",
    actor: "admin",
    action: "SEED_FEED_TEST",
    message: "Voce storica 1",
  });
  await new Promise((r) => setTimeout(r, 25));
  await blackbox.flushBlackboxR2Queue();

  // 2. Simula errore transitorio GetObject (timeout di rete / 5xx) mantenendo PutObject attivo
  const origGetObject = mockR2.getObject.bind(mockR2);
  const historyIndexBefore = mockR2.callHistory.length;
  mockR2.getObject = async () => {
    const err = new Error("ETIMEDOUT_SIMULATED");
    err.name = "TimeoutError";
    throw err;
  };

  try {
    await assert.rejects(
      () =>
        presentazioniCloud.recordPresentationScan({
          slug: "matrimonio-test-integrita",
          source: "qr",
          isUnique: true,
          userAgent: "TestAgent/2.0",
        }),
      /ETIMEDOUT_SIMULATED/
    );

    const archivedDuringOutage = await r2Archive.archiveBlackboxEntriesToR2([
      {
        id: "bb_new_during_outage",
        timestamp: "2026-12-15T11:00:00.000Z",
        actor: "admin",
        action: "NUOVA_VOCE_OUTAGE",
        target: "Non deve sovrascrivere",
      },
    ]);
    assert.equal(archivedDuringOutage, 0);

    blackbox.logActivity({
      category: "SISTEMA",
      actor: "admin",
      action: "NEW_FEED_DURING_OUTAGE",
      message: "Non deve sovrascrivere recent_feed",
    });
    await new Promise((r) => setTimeout(r, 25));
    await blackbox.flushBlackboxR2Queue();

    // Nessuna PUT distruttiva deve essere partita durante l'errore di lettura
    const putCallsDuringOutage = mockR2.callHistory.slice(historyIndexBefore).filter((c) => c.action === "PUT");
    assert.equal(
      putCallsDuringOutage.length,
      0,
      `Nessuna PutObject consentita quando GetObject fallisce: trovate ${putCallsDuringOutage.map((c) => c.key).join(", ")}`
    );
  } finally {
    mockR2.getObject = origGetObject;
  }

  // 3. Ripristino lettura R2: tutti gli storici devono essere intatti e incrementabili senza perdite
  const analyticsAfter = await presentazioniCloud.getPresentationAnalytics();
  assert.equal(analyticsAfter.bySlug["matrimonio-test-integrita"]?.qrScansTotal, 1);
  assert.equal(analyticsAfter.bySlug["matrimonio-test-integrita"]?.qrScansUnique, 1);
  assert.equal(analyticsAfter.bySlug["matrimonio-test-integrita"]?.directViewsTotal, 1);
  assert.equal(analyticsAfter.recentEvents.length, 2);

  await presentazioniCloud.recordPresentationScan({
    slug: "matrimonio-test-integrita",
    source: "qr",
    isUnique: true,
    userAgent: "TestAgent/3.0",
  });
  const analyticsFinal = await presentazioniCloud.getPresentationAnalytics();
  assert.equal(analyticsFinal.bySlug["matrimonio-test-integrita"]?.qrScansTotal, 2);
  assert.equal(analyticsFinal.bySlug["matrimonio-test-integrita"]?.directViewsTotal, 1);
  assert.equal(analyticsFinal.recentEvents.length, 3);

  const monthRaw = mockR2.getRaw("la-terra-degli-aranci", "archivio/scatola_nera/2026_12.enc.json");
  assert.ok(monthRaw, "Archivio mensile cifrato R2 deve restare presente");
  const monthDecrypted = gcalCloud.decryptVaultJson(JSON.parse(monthRaw));
  assert.ok(Array.isArray(monthDecrypted));
  assert.equal(monthDecrypted.some((e) => e.id === "bb_hist_seed_1"), true);

  const feedRaw = mockR2.getRaw("la-terra-degli-aranci", "blackbox/recent_feed.json");
  assert.ok(feedRaw, "blackbox/recent_feed.json deve restare intatto");
  const feedParsed = JSON.parse(feedRaw);
  assert.equal(feedParsed.some((e) => e.action === "SEED_FEED_TEST"), true);
});

test("Analytics Presentazioni: aggregazione mensile permanente su R2, backfill storico da recentEvents e filtro per presentazione", async () => {
  // 1. Seed legacy qr_analytics.json senza byMonth (solo bySlug + recentEvents di Ottobre e Novembre 2026)
  const legacyAnalytics = {
    bySlug: {
      matrimoni: {
        qrScansTotal: 5,
        qrScansUnique: 3,
        directViewsTotal: 2,
        directViewsUnique: 2,
        lastScanAt: "2026-11-20T15:00:00.000Z",
      },
      hub: {
        qrScansTotal: 1,
        qrScansUnique: 1,
        directViewsTotal: 1,
        directViewsUnique: 1,
        lastScanAt: "2026-10-12T10:00:00.000Z",
      },
    },
    recentEvents: [
      {
        timestamp: "2026-11-20T15:00:00.000Z",
        slug: "matrimoni",
        source: "qr",
        isUnique: true,
        device: "iPhone / iPad",
      },
      {
        timestamp: "2026-11-05T12:00:00.000Z",
        slug: "matrimoni",
        source: "direct",
        isUnique: false,
        device: "Desktop",
      },
      {
        timestamp: "2026-10-12T10:00:00.000Z",
        slug: "hub",
        source: "qr",
        isUnique: true,
        device: "Android",
      },
    ],
    updatedAt: "2026-11-20T15:00:00.000Z",
  };

  mockR2.setRaw(
    "la-terra-degli-aranci",
    "presentazioni/qr_analytics.json",
    JSON.stringify(legacyAnalytics, null, 2)
  );

  // Backfill in lettura preserva i totali lifetime e ricostruisce i mesi reali da recentEvents
  const backfilled = await presentazioniCloud.getPresentationAnalytics();
  assert.equal(backfilled.bySlug.matrimoni.qrScansTotal, 5);
  assert.equal(backfilled.byMonth["2026-10"]?.qrScansTotal, 1);
  assert.equal(backfilled.byMonth["2026-10"]?.bySlug.hub?.qrScansUnique, 1);
  assert.equal(backfilled.byMonth["2026-11"]?.qrScansTotal, 1);
  assert.equal(backfilled.byMonth["2026-11"]?.directViewsTotal, 1);

  // 2. Nuove scansioni di Dicembre 2026 salvate su R2 preservando byMonth permanente
  await presentazioniCloud.recordPresentationScan({
    slug: "matrimoni",
    source: "qr",
    isUnique: true,
    userAgent: "TestAgent/1.0",
    timestamp: "2026-12-15T10:00:00.000Z",
  });
  await presentazioniCloud.recordPresentationScan({
    slug: "hub",
    source: "direct",
    isUnique: true,
    userAgent: "TestAgent/1.0",
    timestamp: "2026-12-15T11:00:00.000Z",
  });

  const storedRaw = mockR2.getRaw("la-terra-degli-aranci", "presentazioni/qr_analytics.json");
  assert.ok(storedRaw, "presentazioni/qr_analytics.json deve essere salvato su R2");
  const stored = JSON.parse(storedRaw);

  // Totali lifetime mai azzerati
  assert.equal(stored.bySlug.matrimoni.qrScansTotal, 6);
  assert.equal(stored.bySlug.matrimoni.qrScansUnique, 4);
  assert.equal(stored.bySlug.hub.directViewsTotal, 2);

  // Mesi storici intatti + nuovo mese 2026-12
  assert.equal(stored.byMonth["2026-10"]?.qrScansTotal, 1);
  assert.equal(stored.byMonth["2026-11"]?.qrScansTotal, 1);
  assert.equal(stored.byMonth["2026-11"]?.directViewsTotal, 1);
  assert.equal(stored.byMonth["2026-12"]?.qrScansTotal, 1);
  assert.equal(stored.byMonth["2026-12"]?.qrScansUnique, 1);
  assert.equal(stored.byMonth["2026-12"]?.directViewsTotal, 1);
  assert.equal(stored.byMonth["2026-12"]?.bySlug.matrimoni?.qrScansTotal, 1);
  assert.equal(stored.byMonth["2026-12"]?.bySlug.hub?.directViewsTotal, 1);

  // 3. Serie 12 mesi per tutte le presentazioni vs singolo slug
  const seriesAll = presentazioniCloud.buildMonthlyChartSeries(stored, 2026, "all");
  assert.equal(seriesAll.length, 12);
  assert.equal(seriesAll[9].monthKey, "2026-10");
  assert.equal(seriesAll[9].qrScansTotal, 1);
  assert.equal(seriesAll[10].monthKey, "2026-11");
  assert.equal(seriesAll[10].totalViews, 2);
  assert.equal(seriesAll[11].monthKey, "2026-12");
  assert.equal(seriesAll[11].qrScansTotal, 1);
  assert.equal(seriesAll[11].directViewsTotal, 1);

  const seriesMatrimoni = presentazioniCloud.buildMonthlyChartSeries(stored, 2026, "matrimoni");
  assert.equal(seriesMatrimoni[9].totalViews, 0);
  assert.equal(seriesMatrimoni[10].qrScansTotal, 1);
  assert.equal(seriesMatrimoni[11].qrScansTotal, 1);
  assert.equal(seriesMatrimoni[11].directViewsTotal, 0);

  // 4. Verifica UI Dashboard Andamento Mensile (client-safe)
  const presUiSrc = readSource("src/app/admin/presentazioni/PresentazioniAdminClient.tsx");
  assert.match(presUiSrc, /buildMonthlyChartSeries/);
  assert.match(presUiSrc, /Andamento Mensile/);
  assert.equal(
    presUiSrc.includes('from "@/lib/presentazioniCloud"'),
    false,
    "Client Component non deve importare a runtime il modulo S3 server-only"
  );
});

test("Allineamento Segreteria Calendar + Focus Appuntamenti e Area Cliente wedding-only / zero mock", () => {
  const segPage = readSource("src/app/segreteria/page.tsx");
  assert.match(segPage, /loadCalendarioPageData\(\{\s*includeFinancials:\s*false\s*\}\)/);

  const segClient = readSource("src/app/segreteria/SegreteriaClient.tsx");
  assert.match(segClient, /roleMode="segreteria"/);
  assert.match(segClient, /Focus Appuntamenti/);
  assert.match(segClient, /CalendarioClient/);

  const clientPortal = readSource("src/app/cliente/ClientPortalWrapper.tsx");
  assert.match(clientPortal, /isWedding && !isHistorical && perms\.showDiary && \(\s*<button[^>]*onClick=\{\(\) => setActiveTab\("diary"\)\}/s);
  assert.match(clientPortal, /isWedding && !isHistorical && perms\.showTavoli && \(\s*<button[^>]*onClick=\{\(\) => setActiveTab\("tavoli"\)\}/s);
  assert.equal(clientPortal.includes("PrivateEventDossier"), false, "Eventi non matrimonio non devono mostrare Wedding Diary / Dossier");
  assert.equal(clientPortal.includes("15200"), false, "Nessun fallback hardcoded 15200 in ClientPortalWrapper");

  const clientDocs = readSource("src/app/cliente/components/ClientDocuments.tsx");
  assert.match(clientDocs, /const pdfDownloadUrl = `\/api\/pdf\/\$\{encodeURIComponent/);
  assert.equal(clientDocs.includes("signedPdf?.url"), false, "ClientDocuments non deve mai esporre URL pubblici R2");
  assert.equal(clientDocs.includes("15200"), false, "Nessun totale fittizio 15200 in ClientDocuments");

  const paySched = readSource("src/app/cliente/components/PaymentSchedule.tsx");
  assert.match(paySched, /recordedPayments/);
  assert.equal(paySched.includes("15200"), false, "Nessun totale fittizio 15200 in PaymentSchedule");
});
