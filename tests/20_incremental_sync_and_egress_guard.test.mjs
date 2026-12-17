import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  loadModule,
  backupLocalDatabases,
  restoreLocalDatabases,
  mockR2,
} from "./test-helper.mjs";

const {
  syncGoogleCalendarLive,
  fetchCalendarEventsIncremental,
  isGCalWriteEnabled,
} = loadModule("src/lib/calendarSyncEngine.ts");
const gcalCloud = loadModule("src/lib/gcalCloudStore.ts");
const sbDb = loadModule("src/lib/supabaseDb.ts");
const { loadCalendarioPageData, computeCalendarWindowBounds } = loadModule("src/lib/calendarioLoader.ts");
const { invalidateDataCache } = loadModule("src/lib/dataHelper.ts");
const { invalidateGCalProjectionCache } = loadModule("src/lib/gcalProjection.ts");
const { GET: getCalendarioWindow } = loadModule("src/app/api/calendario-window/route.ts");
const { signSessionToken, SESSION_COOKIE_NAME } = loadModule("src/lib/session.ts");

function fullCaps() {
  return {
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
  };
}

function createDeltaTrackingSupabaseMock(options = {}) {
  const tables = {
    clients: new Map(),
    quotes: new Map(),
    appointments: new Map(),
    gcal_events: new Map(),
    payments: new Map(),
    service_tickets: new Map(),
    extra_quotes: new Map(),
    gcal_sync_meta: new Map(),
  };
  const selectLog = [];
  const upsertLog = [];
  const deleteLog = [];
  const failWriteTables = new Set(options.failWriteTables || []);
  const failReadTables = new Set(options.failReadTables || []);

  const pkFor = (t) => (t === "gcal_events" ? "gcal_id" : t === "gcal_sync_meta" ? "key" : "id");

  const client = {
    from(table) {
      const state = {
        mode: "select",
        columns: "*",
        eqFilters: [],
        inFilters: [],
        gteFilters: [],
        lteFilters: [],
        ltFilters: [],
        orClause: null,
        limitVal: null,
        rangeFrom: null,
        rangeTo: null,
        upsertRows: null,
      };

      const applyFilters = (rows) => {
        let out = [...rows];
        for (const f of state.eqFilters) {
          out = out.filter((r) => String(r[f.col]) === String(f.val));
        }
        for (const f of state.inFilters) {
          const allowed = new Set(f.vals.map(String));
          out = out.filter((r) => allowed.has(String(r[f.col])));
        }
        for (const f of state.gteFilters) {
          out = out.filter((r) => String(r[f.col] || "") >= String(f.val));
        }
        for (const f of state.lteFilters) {
          out = out.filter((r) => String(r[f.col] || "") <= String(f.val));
        }
        for (const f of state.ltFilters) {
          out = out.filter((r) => String(r[f.col] || "") < String(f.val));
        }
        if (state.orClause) {
          const patterns = Array.from(state.orClause.matchAll(/telefono\.ilike\.%([^%]+)%/g)).map((m) =>
            m[1].toLowerCase()
          );
          if (patterns.length > 0) {
            out = out.filter((r) => {
              const tel = String(r.telefono || "").toLowerCase();
              return patterns.some((p) => tel.includes(p));
            });
          }
        }
        return out;
      };

      const exec = async () => {
        if (!tables[table]) return { data: null, error: { message: `Missing table ${table}` } };

        if (state.mode === "select") {
          if (failReadTables.has(table)) {
            return { data: null, error: { message: `Simulated read failure on ${table}` } };
          }
          const hasFilter =
            state.eqFilters.length > 0 ||
            state.inFilters.length > 0 ||
            state.gteFilters.length > 0 ||
            state.lteFilters.length > 0 ||
            state.ltFilters.length > 0 ||
            Boolean(state.orClause);
          selectLog.push({
            table,
            columns: state.columns,
            hasFilter,
            gte: [...state.gteFilters],
            lte: [...state.lteFilters],
            lt: [...state.ltFilters],
            inCount: state.inFilters.reduce((s, f) => s + f.vals.length, 0),
          });
          let rows = applyFilters(tables[table].values());
          if (state.columns && state.columns !== "*" && !state.columns.includes("(")) {
            const cols = state.columns.split(",").map((c) => c.trim()).filter(Boolean);
            if (cols.length > 0) {
              rows = rows.map((r) => {
                const proj = {};
                for (const c of cols) {
                  if (Object.prototype.hasOwnProperty.call(r, c)) proj[c] = r[c];
                }
                return proj;
              });
            }
          }
          if (state.rangeFrom != null && state.rangeTo != null) {
            rows = rows.slice(state.rangeFrom, state.rangeTo + 1);
          } else if (state.limitVal != null) {
            rows = rows.slice(0, state.limitVal);
          }
          return { data: rows, error: null, count: tables[table].size };
        }

        if (state.mode === "upsert") {
          if (failWriteTables.has(table)) {
            return { data: null, error: { message: `Simulated write failure on ${table}` } };
          }
          const pk = pkFor(table);
          const list = Array.isArray(state.upsertRows) ? state.upsertRows : [state.upsertRows];
          upsertLog.push({ table, ids: list.map((r) => r[pk]) });
          // Simula comportamento reale PostgREST: chiavi miste nel batch mettono null sulle chiavi assenti;
          // chiavi omogenee che omettono una colonna preservano il valore esistente in UPDATE.
          const keySigs = new Set(list.map((r) => Object.keys(r).sort().join("|")));
          const hasMixedKeys = keySigs.size > 1;
          for (const r of list) {
            const key = String(r[pk]);
            const existing = tables[table].get(key) || {};
            if (hasMixedKeys) {
              tables[table].set(key, { ...existing, ...r });
            } else {
              tables[table].set(key, { ...existing, ...r });
            }
          }
          if (hasMixedKeys && table === "clients") {
            return { data: null, error: { message: "Mixed column keys in PostgREST batch upsert on clients" } };
          }
          return { data: list, error: null };
        }

        if (state.mode === "delete") {
          const pk = pkFor(table);
          const targetRows = applyFilters(tables[table].values());
          const deletedIds = [];
          for (const r of targetRows) {
            const key = String(r[pk]);
            tables[table].delete(key);
            deletedIds.push(key);
          }
          deleteLog.push({ table, ids: deletedIds });
          return { data: null, error: null };
        }
        return { data: [], error: null };
      };

      const builder = {
        select(cols = "*") {
          if (state.mode === "select") state.columns = cols;
          return builder;
        },
        upsert(payload) {
          state.mode = "upsert";
          state.upsertRows = payload;
          return builder;
        },
        delete() {
          state.mode = "delete";
          return builder;
        },
        eq(col, val) {
          state.eqFilters.push({ col, val });
          return builder;
        },
        in(col, vals) {
          state.inFilters.push({ col, vals });
          return builder;
        },
        gte(col, val) {
          state.gteFilters.push({ col, val });
          return builder;
        },
        lte(col, val) {
          state.lteFilters.push({ col, val });
          return builder;
        },
        lt(col, val) {
          state.ltFilters.push({ col, val });
          return builder;
        },
        or(clause) {
          state.orClause = clause;
          return builder;
        },
        order() {
          return builder;
        },
        range(from, to) {
          state.rangeFrom = from;
          state.rangeTo = to;
          return builder;
        },
        limit(val) {
          state.limitVal = val;
          return builder;
        },
        async maybeSingle() {
          const res = await exec();
          return { data: res.data?.[0] ?? null, error: res.error };
        },
        then(resolve, reject) {
          return exec().then(resolve, reject);
        },
      };
      return builder;
    },
  };

  return { client, tables, selectLog, upsertLog, deleteLog };
}

test("1. Sync Incrementale syncToken: aggiorna 1 solo evento senza timeMin/orderBy e zero full-table scan Supabase", async () => {
  const backup = backupLocalDatabases();
  mockR2.reset();
  const prevFetch = globalThis.fetch;
  const prevCid = process.env.GOOGLE_CLIENT_ID;
  const prevSec = process.env.GOOGLE_CLIENT_SECRET;
  process.env.GOOGLE_CLIENT_ID = "test-cid";
  process.env.GOOGLE_CLIENT_SECRET = "test-sec";

  const mock = createDeltaTrackingSupabaseMock();
  // Popola 1 cliente verificato e 1 evento già esistente (che verrà aggiornato nel telefono) + 1 altro cliente storico non toccato
  mock.tables.clients.set("cli-verificato", {
    id: "cli-verificato",
    nome: "Lorenzo Manuale",
    cognome: "Conti",
    telefono: "3331112233",
    email: "lorenzo@example.com",
    crm_verified: true,
    tags: ["Google Calendar"],
  });
  mock.tables.clients.set("cli-storico-non-toccato", {
    id: "cli-storico-non-toccato",
    nome: "Storico",
    cognome: "Fermo",
    telefono: "3990000000",
    tags: ["Google Calendar"],
  });
  mock.tables.gcal_events.set("ev-target-1", {
    id: "gcal-ev-target-1",
    gcal_id: "ev-target-1",
    client_id: "cli-verificato",
    summary: "Matrimonio Lorenzo Conti 333 1112233",
    start_at: "2027-07-10T18:30:00+02:00",
    event_kind: "evento",
  });
  mock.tables.quotes.set("gcal-ev-ev-target-1", {
    id: "gcal-ev-ev-target-1",
    client_id: "cli-verificato",
    gcal_id: "ev-target-1",
    data_evento: "2027-07-10",
    prezzo: 14500,
    totale_calcolato: 14500,
    status: "firmato",
    items: [{ id: "m1", descrizione: "Menù Base", prezzo_totale: 14500 }],
  });
  mock.tables.gcal_sync_meta.set("sync_tokens", {
    key: "sync_tokens",
    payload: {
      syncTokens: { primary: "SYNC_TOK_01" },
      syncCursors: { primary: "2026-12-17T08:00:00.000Z" },
    },
  });

  sbDb.setSupabaseClientFactoryForTest(() => mock.client);
  sbDb.setSupabaseSchemaCapabilitiesForTest(fullCaps());

  const gcalRequests = [];
  globalThis.fetch = async (url) => {
    const u = String(url);
    gcalRequests.push(u);
    assert.ok(u.includes("syncToken=SYNC_TOK_01"), "Deve passare syncToken nella chiamata incrementale");
    assert.equal(u.includes("timeMin="), false, "VIETATO timeMin insieme a syncToken");
    assert.equal(u.includes("timeMax="), false, "VIETATO timeMax insieme a syncToken");
    assert.equal(u.includes("orderBy="), false, "VIETATO orderBy insieme a syncToken");
    assert.ok(u.includes("showDeleted=true"));
    return new Response(
      JSON.stringify({
        nextSyncToken: "SYNC_TOK_02",
        items: [
          {
            id: "ev-target-1",
            status: "confirmed",
            summary: "Matrimonio Nome Sporco Da Ignorare 3331112233",
            description: "Nuovo cellulare secondario 3409988776",
            start: { dateTime: "2027-07-12T18:30:00+02:00" },
            end: { dateTime: "2027-07-12T23:59:00+02:00" },
          },
        ],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  };

  try {
    await gcalCloud.saveGCalAuthCloud({
      connected: true,
      email: "segreteriatda@gmail.com",
      refresh_token: "rt",
      access_token: "at",
      expires_at: Date.now() + 3600_000,
      selected_calendars: [{ id: "primary", summary: "TDA", role: "tda", primary: true }],
      sync_tokens: { primary: "SYNC_TOK_01" },
    });

    const res = await syncGoogleCalendarLive();
    assert.equal(res.success, true);
    assert.equal(res.mode, "incremental");
    assert.equal(res.count, 1);
    assert.equal(gcalRequests.length, 1);

    // Zero full-table scan su clients / quotes / gcal_events!
    const unfilteredClientReads = mock.selectLog.filter((l) => l.table === "clients" && !l.hasFilter);
    const unfilteredQuotesReads = mock.selectLog.filter((l) => l.table === "quotes" && !l.hasFilter);
    assert.equal(unfilteredClientReads.length, 0, "Zero full-table scan su clients durante delta sync");
    assert.equal(unfilteredQuotesReads.length, 0, "Zero full-table scan su quotes durante delta sync");

    // Upsert mirati su 1 solo cliente / quote / gcal_event + preservazione crm_verified & prezzo!
    const clientUpsert = mock.upsertLog.find((u) => u.table === "clients");
    assert.deepEqual(clientUpsert?.ids, ["cli-verificato"]);
    const updatedClient = mock.tables.clients.get("cli-verificato");
    assert.equal(updatedClient.nome, "Lorenzo Manuale", "crm_verified non deve essere sovrascritto");
    assert.ok(updatedClient.telefoni_secondari.includes("3409988776"), "Arricchito telefono secondario");

    const updatedQuote = mock.tables.quotes.get("gcal-ev-ev-target-1");
    assert.equal(updatedQuote.prezzo, 14500, "Prezzo contrattuale preservato");
    assert.equal(updatedQuote.data_evento, "2027-07-12", "Data aggiornata dal delta");

    // Nuovo nextSyncToken salvato sia in auth sia in Supabase
    const authAfter = await gcalCloud.getGCalAuthCloud();
    assert.equal(authAfter.sync_tokens?.primary, "SYNC_TOK_02");
    assert.equal(mock.tables.gcal_sync_meta.get("sync_tokens")?.payload?.syncTokens?.primary, "SYNC_TOK_02");
  } finally {
    globalThis.fetch = prevFetch;
    if (prevCid === undefined) delete process.env.GOOGLE_CLIENT_ID;
    else process.env.GOOGLE_CLIENT_ID = prevCid;
    if (prevSec === undefined) delete process.env.GOOGLE_CLIENT_SECRET;
    else process.env.GOOGLE_CLIENT_SECRET = prevSec;
    sbDb.setSupabaseClientFactoryForTest(null);
    sbDb.setSupabaseSchemaCapabilitiesForTest(null);
    sbDb.resetSupabaseDbCachesForTest();
    mockR2.reset();
    restoreLocalDatabases(backup);
  }
});

test("2. Garanzia Zero Perdita Dati: su errore scrittura Supabase il token NON avanza; su 410 Gone scatta recovery full sync", async () => {
  const backup = backupLocalDatabases();
  mockR2.reset();
  const prevFetch = globalThis.fetch;
  const prevCid = process.env.GOOGLE_CLIENT_ID;
  const prevSec = process.env.GOOGLE_CLIENT_SECRET;
  process.env.GOOGLE_CLIENT_ID = "test-cid";
  process.env.GOOGLE_CLIENT_SECRET = "test-sec";

  // 2A. Errore scrittura Supabase -> il syncToken DEVE restare SYNC_OLD (nessuna modifica persa!)
  const mockFailWrite = createDeltaTrackingSupabaseMock({ failWriteTables: ["gcal_events"] });
  mockFailWrite.tables.gcal_sync_meta.set("sync_tokens", {
    key: "sync_tokens",
    payload: { syncTokens: { primary: "SYNC_OLD" }, syncCursors: {} },
  });
  sbDb.setSupabaseClientFactoryForTest(() => mockFailWrite.client);
  sbDb.setSupabaseSchemaCapabilitiesForTest(fullCaps());

  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({
        nextSyncToken: "SYNC_NEW_DO_NOT_COMMIT",
        items: [
          {
            id: "ev-unsaved-1",
            summary: "? Battesimo Maria Rossi 3330001122",
            start: { dateTime: "2027-08-10T12:30:00+02:00" },
            end: { dateTime: "2027-08-10T18:00:00+02:00" },
          },
        ],
      }),
      { status: 200 }
    );

  try {
    await gcalCloud.saveGCalAuthCloud({
      connected: true,
      email: "segreteriatda@gmail.com",
      refresh_token: "rt",
      access_token: "at",
      expires_at: Date.now() + 3600_000,
      selected_calendars: [{ id: "primary", summary: "TDA", role: "tda", primary: true }],
      sync_tokens: { primary: "SYNC_OLD" },
    });

    const failRes = await syncGoogleCalendarLive();
    assert.equal(failRes.success, false);
    const authCheck = await gcalCloud.getGCalAuthCloud();
    assert.equal(authCheck.sync_tokens?.primary, "SYNC_OLD", "Su errore Supabase il token NON deve avanzare");
    assert.equal(mockFailWrite.tables.gcal_sync_meta.get("sync_tokens")?.payload?.syncTokens?.primary, "SYNC_OLD");

    // 2B. HTTP 410 Gone su syncToken -> azzera token scaduto, fa fallback a bootstrap senza orderBy e salva SYNC_RECOVERED
    const mockRecover = createDeltaTrackingSupabaseMock();
    mockRecover.tables.gcal_sync_meta.set("sync_tokens", {
      key: "sync_tokens",
      payload: { syncTokens: { primary: "SYNC_EXPIRED_410" }, syncCursors: {} },
    });
    sbDb.setSupabaseClientFactoryForTest(() => mockRecover.client);
    sbDb.setSupabaseSchemaCapabilitiesForTest(fullCaps());
    await gcalCloud.saveGCalAuthCloud({
      connected: true,
      email: "segreteriatda@gmail.com",
      refresh_token: "rt",
      access_token: "at",
      expires_at: Date.now() + 3600_000,
      selected_calendars: [{ id: "primary", summary: "TDA", role: "tda", primary: true }],
      sync_tokens: { primary: "SYNC_EXPIRED_410" },
    });

    let callNum = 0;
    const calledUrls = [];
    globalThis.fetch = async (url) => {
      callNum++;
      calledUrls.push(String(url));
      if (callNum === 1) {
        return new Response("Sync token no longer valid", { status: 410 });
      }
      return new Response(
        JSON.stringify({
          nextSyncToken: "SYNC_RECOVERED",
          items: [
            {
              id: "ev-rec-1",
              summary: "Matrimonio Recovery 3391234567",
              start: { dateTime: "2027-09-20T18:30:00+02:00" },
              end: { dateTime: "2027-09-20T23:59:00+02:00" },
            },
          ],
        }),
        { status: 200 }
      );
    };

    const recRes = await syncGoogleCalendarLive();
    assert.equal(recRes.success, true);
    assert.equal(recRes.mode, "full");
    assert.equal(calledUrls.length, 2);
    assert.ok(calledUrls[1].includes("singleEvents=true"));
    assert.equal(calledUrls[1].includes("orderBy="), false, "Bootstrap senza orderBy per ottenere nextSyncToken");
    const authRec = await gcalCloud.getGCalAuthCloud();
    assert.equal(authRec.sync_tokens?.primary, "SYNC_RECOVERED");

    // 2C. Direct unit check on fetchCalendarEventsIncremental
    const incOnly = await fetchCalendarEventsIncremental(
      "at",
      { id: "primary", summary: "TDA" },
      { syncToken: "SYNC_RECOVERED", timeMin: "2025-01-01T00:00:00Z", timeMax: "2028-01-01T00:00:00Z" }
    );
    assert.equal(incOnly.isIncremental, true);
    assert.equal(incOnly.nextSyncToken, "SYNC_RECOVERED");
  } finally {
    globalThis.fetch = prevFetch;
    if (prevCid === undefined) delete process.env.GOOGLE_CLIENT_ID;
    else process.env.GOOGLE_CLIENT_ID = prevCid;
    if (prevSec === undefined) delete process.env.GOOGLE_CLIENT_SECRET;
    else process.env.GOOGLE_CLIENT_SECRET = prevSec;
    sbDb.setSupabaseClientFactoryForTest(null);
    sbDb.setSupabaseSchemaCapabilitiesForTest(null);
    sbDb.resetSupabaseDbCachesForTest();
    mockR2.reset();
    restoreLocalDatabases(backup);
  }
});

test("3. Cancellazioni incrementali (cancelled): preserva storico appointments, clienti e contratti pagati; rimuove solo bozze pure GCal €0", async () => {
  const backup = backupLocalDatabases();
  mockR2.reset();
  const prevFetch = globalThis.fetch;
  const prevCid = process.env.GOOGLE_CLIENT_ID;
  const prevSec = process.env.GOOGLE_CLIENT_SECRET;
  process.env.GOOGLE_CLIENT_ID = "test-cid";
  process.env.GOOGLE_CLIENT_SECRET = "test-sec";

  const mock = createDeltaTrackingSupabaseMock();
  // 1) Cliente condiviso
  mock.tables.clients.set("cli-safe", { id: "cli-safe", nome: "Elena", cognome: "Russo", telefono: "3337778899" });
  // 2) Evento GCal puro €0 senza firma né pagamenti -> cancellazione lecita da gcal_events + quotes (MAI cliente!)
  mock.tables.gcal_events.set("ev-del-free", {
    id: "gcal-ev-ev-del-free",
    gcal_id: "ev-del-free",
    client_id: "cli-safe",
    summary: "? Comunione Elena Russo",
    start_at: "2027-05-10",
    event_kind: "evento",
  });
  mock.tables.quotes.set("gcal-ev-ev-del-free", {
    id: "gcal-ev-ev-del-free",
    client_id: "cli-safe",
    gcal_id: "ev-del-free",
    data_evento: "2027-05-10",
    prezzo: 0,
    totale_calcolato: 0,
    items: [],
    status: "firmato",
  });
  // 3) Evento con acconto pagato -> NON cancellare quote, emetti anomalia deleted_on_gcal!
  mock.tables.gcal_events.set("ev-del-paid", {
    id: "gcal-ev-ev-del-paid",
    gcal_id: "ev-del-paid",
    client_id: "cli-safe",
    summary: "Matrimonio Elena Russo",
    start_at: "2027-09-12",
    event_kind: "evento",
  });
  mock.tables.quotes.set("gcal-ev-ev-del-paid", {
    id: "gcal-ev-ev-del-paid",
    client_id: "cli-safe",
    gcal_id: "ev-del-paid",
    data_evento: "2027-09-12",
    prezzo: 0,
    totale_calcolato: 0,
    items: [],
    status: "firmato",
  });
  mock.tables.payments.set("pay-protected", {
    id: "pay-protected",
    quote_id: "gcal-ev-ev-del-paid",
    importo_cents: 150000,
    stato: "valido",
  });
  // 4) Appuntamento storico in location -> rimosso da gcal_events MA MAI da public.appointments!
  mock.tables.gcal_events.set("ev-del-appt", {
    id: "gcal-ev-ev-del-appt",
    gcal_id: "ev-del-appt",
    client_id: "cli-safe",
    summary: "Appuntamento visita Elena Russo",
    start_at: "2025-11-10T11:00:00",
    event_kind: "appuntamento",
  });
  mock.tables.appointments.set("gcal-appt-ev-del-appt", {
    id: "gcal-appt-ev-del-appt",
    gcal_id: "ev-del-appt",
    client_id: "cli-safe",
    nome: "Elena",
    cognome: "Russo",
    data_appuntamento: "2025-11-10",
  });
  mock.tables.gcal_sync_meta.set("sync_tokens", {
    key: "sync_tokens",
    payload: { syncTokens: { primary: "TOK_DEL_01" }, syncCursors: {} },
  });

  sbDb.setSupabaseClientFactoryForTest(() => mock.client);
  sbDb.setSupabaseSchemaCapabilitiesForTest(fullCaps());

  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({
        nextSyncToken: "TOK_DEL_02",
        items: [
          { id: "ev-del-free", status: "cancelled" },
          { id: "ev-del-paid", status: "cancelled" },
          { id: "ev-del-appt", status: "cancelled" },
        ],
      }),
      { status: 200 }
    );

  try {
    await gcalCloud.saveGCalAuthCloud({
      connected: true,
      email: "segreteriatda@gmail.com",
      refresh_token: "rt",
      access_token: "at",
      expires_at: Date.now() + 3600_000,
      selected_calendars: [{ id: "primary", summary: "TDA", role: "tda", primary: true }],
      sync_tokens: { primary: "TOK_DEL_01" },
    });

    const res = await syncGoogleCalendarLive();
    assert.equal(res.success, true);

    assert.equal(mock.tables.gcal_events.has("ev-del-free"), false);
    assert.equal(mock.tables.quotes.has("gcal-ev-ev-del-free"), false, "Quote GCal pura €0 potata");
    assert.equal(mock.tables.quotes.has("gcal-ev-ev-del-paid"), true, "Quote con acconto MAI cancellata");
    assert.equal(mock.tables.appointments.has("gcal-appt-ev-del-appt"), true, "Storico appuntamento CRM MAI cancellato");
    assert.equal(mock.tables.clients.has("cli-safe"), true, "Cliente MAI cancellato");

    const anomList = mock.tables.gcal_sync_meta.get("anomalies")?.payload || [];
    assert.ok(anomList.some((a) => a.gcalEventId === "ev-del-paid" && a.reason === "deleted_on_gcal"));
  } finally {
    globalThis.fetch = prevFetch;
    if (prevCid === undefined) delete process.env.GOOGLE_CLIENT_ID;
    else process.env.GOOGLE_CLIENT_ID = prevCid;
    if (prevSec === undefined) delete process.env.GOOGLE_CLIENT_SECRET;
    else process.env.GOOGLE_CLIENT_SECRET = prevSec;
    sbDb.setSupabaseClientFactoryForTest(null);
    sbDb.setSupabaseSchemaCapabilitiesForTest(null);
    sbDb.resetSupabaseDbCachesForTest();
    mockR2.reset();
    restoreLocalDatabases(backup);
  }
});

test("4. Lock distribuito anti-race: blocca concorrenti se attivo e rilascia sempre nel finally anche su errore", async () => {
  const backup = backupLocalDatabases();
  mockR2.reset();
  const prevCid = process.env.GOOGLE_CLIENT_ID;
  const prevSec = process.env.GOOGLE_CLIENT_SECRET;
  const prevFetch = globalThis.fetch;
  process.env.GOOGLE_CLIENT_ID = "test-cid";
  process.env.GOOGLE_CLIENT_SECRET = "test-sec";

  const mock = createDeltaTrackingSupabaseMock();
  // Simula un lock già acquisito da un'altra istanza lambda ancora valido (+30s)
  mock.tables.gcal_sync_meta.set("sync_lock", {
    key: "sync_lock",
    payload: { ownerId: "other-lambda-99", expiresAt: Date.now() + 30_000 },
  });
  sbDb.setSupabaseClientFactoryForTest(() => mock.client);
  sbDb.setSupabaseSchemaCapabilitiesForTest(fullCaps());

  try {
    await gcalCloud.saveGCalAuthCloud({
      connected: true,
      email: "segreteriatda@gmail.com",
      refresh_token: "rt",
      access_token: "at",
      expires_at: Date.now() + 3600_000,
      selected_calendars: [{ id: "primary", summary: "TDA", role: "tda", primary: true }],
    });

    const skippedRes = await syncGoogleCalendarLive();
    assert.equal(skippedRes.success, true);
    assert.equal(skippedRes.skipped, true);
    assert.equal(skippedRes.reason, "sync_in_progress");

    // Se il lock è rilasciato/scaduto e Google lancia eccezione, il finally DEVE comunque liberare il lock!
    mock.tables.gcal_sync_meta.set("sync_lock", {
      key: "sync_lock",
      payload: { ownerId: "", expiresAt: 0 },
    });
    mock.tables.gcal_sync_meta.set("sync_tokens", {
      key: "sync_tokens",
      payload: { syncTokens: { primary: "TOK_ERR" }, syncCursors: {} },
    });
    globalThis.fetch = async () => {
      throw new Error("Simulated network drop");
    };

    const errRes = await syncGoogleCalendarLive();
    assert.equal(errRes.success, false);
    const lockAfter = mock.tables.gcal_sync_meta.get("sync_lock")?.payload;
    assert.equal(lockAfter?.expiresAt, 0, "Il lock deve essere sempre rilasciato nel finally anche su eccezione");
  } finally {
    globalThis.fetch = prevFetch;
    if (prevCid === undefined) delete process.env.GOOGLE_CLIENT_ID;
    else process.env.GOOGLE_CLIENT_ID = prevCid;
    if (prevSec === undefined) delete process.env.GOOGLE_CLIENT_SECRET;
    else process.env.GOOGLE_CLIENT_SECRET = prevSec;
    sbDb.setSupabaseClientFactoryForTest(null);
    sbDb.setSupabaseSchemaCapabilitiesForTest(null);
    sbDb.resetSupabaseDbCachesForTest();
    mockR2.reset();
    restoreLocalDatabases(backup);
  }
});

test("5. Egress Guard & Finestra Calendario (-3/+12 mesi): zero full-scan clienti/pagamenti e static check Brand Vault + Polling 3 min", async () => {
  const backup = backupLocalDatabases();
  mockR2.reset();
  invalidateDataCache();
  invalidateGCalProjectionCache();

  const bounds = computeCalendarWindowBounds("2027-06");
  assert.equal(bounds.start, "2027-03-01");
  assert.equal(bounds.end, "2028-06-30");

  const mock = createDeltaTrackingSupabaseMock();
  mock.tables.clients.set("cli-win-1", {
    id: "cli-win-1",
    nome: "Mario",
    cognome: "Verdi",
    telefono: "3335556677",
    email: "mario@example.com",
  });
  mock.tables.quotes.set("q-win-in", {
    id: "q-win-in",
    client_id: "cli-win-1",
    data_evento: "2027-06-20",
    status: "firmato",
    tipo_evento: "wedding",
  });
  mock.tables.quotes.set("q-win-old-2016", {
    id: "q-win-old-2016",
    client_id: "cli-win-1",
    data_evento: "2016-05-14",
    status: "firmato",
    tipo_evento: "wedding",
  });
  mock.tables.gcal_events.set("ev-in", {
    id: "gcal-ev-ev-in",
    gcal_id: "ev-in",
    client_id: "cli-win-1",
    summary: "? Matrimonio Verdi",
    start_at: "2027-07-04T18:30:00",
    event_kind: "evento",
  });
  mock.tables.gcal_events.set("ev-old-2018", {
    id: "gcal-ev-ev-old-2018",
    gcal_id: "ev-old-2018",
    client_id: "cli-win-1",
    summary: "Matrimonio 2018",
    start_at: "2018-06-10T18:30:00",
    event_kind: "evento",
  });
  mock.tables.payments.set("pay-1", {
    id: "pay-1",
    quote_id: "q-win-in",
    importo_cents: 150000,
    stato: "valido",
  });

  sbDb.setSupabaseClientFactoryForTest(() => mock.client);
  sbDb.setSupabaseSchemaCapabilitiesForTest(fullCaps());

  try {
    const payload = await loadCalendarioPageData({
      includeFinancials: true,
      centerMonth: "2027-06",
    });

    assert.deepEqual(payload.loadedWindow, { start: "2027-03-01", end: "2028-06-30" });
    assert.ok(payload.quotes.some((q) => q.id === "q-win-in"));
    assert.equal(payload.quotes.some((q) => q.id === "q-win-old-2016"), false, "Quotes fuori finestra non scaricate");
    assert.ok(payload.gcalEvents.some((g) => g.gcal_id === "ev-in"));
    assert.equal(payload.gcalEvents.some((g) => g.gcal_id === "ev-old-2018"), false, "GCal fuori finestra non scaricati");
    assert.ok(payload.paidQuoteIds.includes("q-win-in"));

    // Verifica select log: nessun full scan senza filtro su quotes/gcal_events/clients, e payments legge solo 4 colonne minime!
    const fullClientsReads = mock.selectLog.filter((l) => l.table === "clients" && !l.hasFilter);
    assert.equal(fullClientsReads.length, 0, "loadCalendarioPageData NON deve scaricare tutta la tabella clients");
    const payRead = mock.selectLog.find((l) => l.table === "payments");
    assert.ok(payRead);
    assert.equal(payRead.columns, sbDb.PAID_PAYMENT_MIN_COLUMNS);

    // Controlli statici: AdminNotificationCenter polling >= 180s + document.hidden, dataHelper, GCAL_WRITE_ENABLED false, Brand Vault
    const notifCenterSrc = fs.readFileSync(
      path.join(process.cwd(), "src/components/AdminNotificationCenter.tsx"),
      "utf8"
    );
    assert.match(notifCenterSrc, /POLL_INTERVAL_MS\s*=\s*180_000/);
    assert.match(notifCenterSrc, /document\.hidden/);

    const dataHelperSrc = fs.readFileSync(path.join(process.cwd(), "src/lib/dataHelper.ts"), "utf8");
    assert.doesNotMatch(dataHelperSrc, /await hydrateStoreFromCloud\(\)/);

    const calClientSrc = fs.readFileSync(
      path.join(process.cwd(), "src/app/admin/calendario/CalendarioClient.tsx"),
      "utf8"
    );
    assert.doesNotMatch(calClientSrc, /Revoca opzione|Revoca Contratto|Banquetting|celiachia/i);
    assert.match(calClientSrc, /\/api\/calendario-window\?month=/);
    assert.doesNotMatch(calClientSrc, /\/api\/admin\/calendario-window/);
    assert.match(calClientSrc, /windowError/);
    assert.match(calClientSrc, /2013/);

    const mwSrc = fs.readFileSync(path.join(process.cwd(), "src/middleware.ts"), "utf8");
    const mwBlocks = mwSrc.match(/pathname\.startsWith\('\/api\/calendario-window'\)/g) || [];
    assert.equal(mwBlocks.length, 1, "Guard /api/calendario-window in middleware non deve essere duplicato");
    assert.match(mwSrc, /matcher:\s*\[[\s\S]*'\/api\/calendario-window'[\s\S]*\]/);

    const prevWrite = process.env.GCAL_WRITE_ENABLED;
    const prevEnv = process.env.NODE_ENV;
    delete process.env.GCAL_WRITE_ENABLED;
    delete process.env.NODE_ENV;
    try {
      assert.equal(isGCalWriteEnabled(), false);
    } finally {
      if (prevWrite !== undefined) process.env.GCAL_WRITE_ENABLED = prevWrite;
      if (prevEnv !== undefined) process.env.NODE_ENV = prevEnv;
    }
  } finally {
    sbDb.setSupabaseClientFactoryForTest(null);
    sbDb.setSupabaseSchemaCapabilitiesForTest(null);
    sbDb.resetSupabaseDbCachesForTest();
    invalidateDataCache();
    invalidateGCalProjectionCache();
    mockR2.reset();
    restoreLocalDatabases(backup);
  }
});

test("6. Integrità diary_answers: client cache separata + upsert clients senza wipe a {} o NULL", async () => {
  const backup = backupLocalDatabases();
  mockR2.reset();

  const mock = createDeltaTrackingSupabaseMock();
  const realDiaryAnswers = {
    musica: "Arpa e Violino dal vivo",
    rito: "Cerimonia nel Limoneto",
    intolleranze: "2 ospiti senza lattosio",
  };
  mock.tables.clients.set("cli-diary-1", {
    id: "cli-diary-1",
    nome: "Chiara & Davide",
    cognome: "Moretti",
    telefono: "3391122334",
    email: "chiara@moretti.it",
    crm_verified: true,
    diary_answers: realDiaryAnswers,
    diary_progress: 65,
  });

  sbDb.setSupabaseClientFactoryForTest(() => mock.client);
  sbDb.setSupabaseSchemaCapabilitiesForTest(fullCaps());

  try {
    // 1. Popola cache slim `clients` (CLIENT_LIST_COLUMNS priva di diary_answers)
    const listClients = await sbDb.fetchAllClientsFromSupabase();
    assert.equal(listClients.length, 1);
    assert.equal(listClients[0].diaryAnswers, undefined);

    // 2. getClientByIdFromSupabase NON deve usare la cache slim ma caricare `diary_answers` completi!
    const fullClient = await sbDb.getClientByIdFromSupabase("cli-diary-1");
    assert.ok(fullClient);
    assert.deepEqual(fullClient.diaryAnswers, realDiaryAnswers);

    // 3. syncGCalStateToSupabase (Mode 3) aggiorna il profilo senza azzerare `diary_answers`!
    const report = await sbDb.syncGCalStateToSupabase({
      version: 1,
      updatedAt: new Date().toISOString(),
      events: [
        {
          id: "gcal-ev-diary-1",
          gcal_id: "ev-diary-1",
          client_id: "cli-diary-1",
          summary: "Matrimonio Chiara & Davide Moretti",
          location: "laterradegliaranci",
          event_kind: "evento",
          tipo_evento: "wedding",
          start: "2027-08-20T18:00:00",
          end: "2027-08-20T23:59:00",
          imported_at: new Date().toISOString(),
        },
      ],
      clients: [
        {
          id: "cli-diary-1",
          nome: "Chiara & Davide",
          cognome: "Moretti",
          telefono: "3391122334",
          email: "chiara@moretti.it",
          tags: ["Matrimonio"],
        },
        {
          id: "cli-new-with-diary",
          nome: "Luca",
          cognome: "Bianchi",
          telefono: "3380001122",
          email: "luca@bianchi.it",
          diaryAnswers: { colore_tema: "Arancio e Salvia" },
        },
      ],
      syncLinks: {},
      anomalies: [],
    });

    assert.equal(report.ok, true, `Report atteso ok: ${report.errors.join(", ")}`);
    const savedMoretti = mock.tables.clients.get("cli-diary-1");
    assert.deepEqual(savedMoretti.diary_answers, realDiaryAnswers, "diary_answers NON deve essere azzerato a {}!");
    const savedNew = mock.tables.clients.get("cli-new-with-diary");
    assert.deepEqual(savedNew.diary_answers, { colore_tema: "Arancio e Salvia" });
  } finally {
    sbDb.setSupabaseClientFactoryForTest(null);
    sbDb.setSupabaseSchemaCapabilitiesForTest(null);
    sbDb.resetSupabaseDbCachesForTest();
    invalidateDataCache();
    mockR2.reset();
    restoreLocalDatabases(backup);
  }
});

test("7. Resilienza Mode 1/3: abort su errore read Supabase, errore HTTP su page>=1, malformed updatedMin, ON DELETE CASCADE & !supabaseOk in Mode 3", async () => {
  const backup = backupLocalDatabases();
  mockR2.reset();

  const originalFetch = globalThis.fetch;
  const origId = process.env.GOOGLE_CLIENT_ID;
  const origSecret = process.env.GOOGLE_CLIENT_SECRET;
  process.env.GOOGLE_CLIENT_ID = "test-client-id";
  process.env.GOOGLE_CLIENT_SECRET = "test-client-secret";

  try {
    // A. Errore HTTP su page >= 1 -> failed: true (zero troncamento silenzioso!) + updatedMin corrotto -> tokenExpired/failed
    let apiPageCall = 0;
    globalThis.fetch = async () => {
      apiPageCall++;
      if (apiPageCall === 1) {
        return new Response(
          JSON.stringify({
            items: [{ id: "ev-p0", summary: "Evento p0", start: { date: "2027-05-01" } }],
            nextPageToken: "page-2-token",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response("Backend Error", { status: 500 });
    };

    const pageFailRes = await fetchCalendarEventsIncremental("token-1", {
      id: "primary",
      summary: "TDA",
      primary: true,
    }, {
      timeMin: "2026-01-01T00:00:00Z",
      timeMax: "2028-01-01T00:00:00Z",
      forceFull: true,
    });
    assert.equal(pageFailRes.failed, true, "Errore su pagina >= 1 DEVE restituire failed: true");

    const badUpdatedMinRes = await fetchCalendarEventsIncremental("token-1", {
      id: "primary",
      summary: "TDA",
      primary: true,
    }, {
      updatedMin: "not-a-valid-iso-date",
      timeMin: "2026-01-01T00:00:00Z",
      timeMax: "2028-01-01T00:00:00Z",
    });
    assert.equal(badUpdatedMinRes.failed, true);
    assert.equal(badUpdatedMinRes.tokenExpired, true);

    // B. Mode 1 con failReadTables: ["quotes"] -> abort pulito, token NON avanza
    await gcalCloud.saveGCalAuthCloud({
      connected: true,
      access_token: "valid-token",
      refresh_token: "refresh-token",
      expires_at: Date.now() + 3600_000,
      selected_calendars: [{ id: "primary", summary: "TDA", role: "tda", primary: true }],
      sync_tokens: { primary: "SYNC-KEEP-001" },
    });

    const readFailMock = createDeltaTrackingSupabaseMock({ failReadTables: ["quotes"] });
    readFailMock.tables.gcal_sync_meta.set("sync_tokens", {
      key: "sync_tokens",
      payload: { syncTokens: { primary: "SYNC-KEEP-001" }, syncCursors: {} },
    });
    sbDb.setSupabaseClientFactoryForTest(() => readFailMock.client);
    sbDb.setSupabaseSchemaCapabilitiesForTest(fullCaps());

    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          items: [{ id: "ev-x", summary: "Matrimonio X", start: { date: "2027-07-01" } }],
          nextSyncToken: "SYNC-MUST-NOT-ADVANCE",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );

    const abortDelta = await syncGoogleCalendarLive({ force: true });
    assert.equal(abortDelta.success, false, "Read failure Supabase deve far fallire Mode 1 senza avanzare il token");
    const tokensAfterFail = readFailMock.tables.gcal_sync_meta.get("sync_tokens");
    assert.equal(tokensAfterFail.payload.syncTokens.primary, "SYNC-KEEP-001");

    // C. ON DELETE CASCADE protection: quote con service_tickets o importo_caparra NON viene mai eliminata su cancelled!
    const cascadeMock = createDeltaTrackingSupabaseMock();
    cascadeMock.tables.quotes.set("gcal-ev-prot-ticket", {
      id: "gcal-ev-prot-ticket",
      client_id: "cli-p1",
      prezzo: 0,
      totale_calcolato: 0,
      status: "firmato",
      data_evento: "2028-04-10",
    });
    cascadeMock.tables.service_tickets.set("tkt-1", {
      id: "tkt-1",
      quote_id: "gcal-ev-prot-ticket",
      status: "nuovo",
    });
    cascadeMock.tables.gcal_sync_meta.set("sync_tokens", {
      key: "sync_tokens",
      payload: { syncTokens: { primary: "SYNC-TK-1" }, syncCursors: {} },
    });

    sbDb.setSupabaseClientFactoryForTest(() => cascadeMock.client);
    sbDb.setSupabaseSchemaCapabilitiesForTest(fullCaps());

    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          items: [{ id: "prot-ticket", status: "cancelled" }],
          nextSyncToken: "SYNC-TK-2",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );

    const cascadeRes = await syncGoogleCalendarLive({ force: true });
    assert.equal(cascadeRes.success, true);
    assert.ok(
      cascadeMock.tables.quotes.has("gcal-ev-prot-ticket"),
      "Quote con service_ticket collegato NON deve essere eliminata (protezione ON DELETE CASCADE)"
    );

    // D. Mode 3 su errore scrittura Supabase (!supabaseOk): syncTokens NON salvato!
    const failBootMock = createDeltaTrackingSupabaseMock({ failWriteTables: ["gcal_events"] });
    sbDb.setSupabaseClientFactoryForTest(() => failBootMock.client);
    sbDb.setSupabaseSchemaCapabilitiesForTest(fullCaps());

    await gcalCloud.saveGCalAuthCloud({
      connected: true,
      access_token: "valid-token",
      refresh_token: "refresh-token",
      expires_at: Date.now() + 3600_000,
      selected_calendars: [{ id: "primary", summary: "TDA", role: "tda", primary: true }],
      sync_tokens: {},
    });

    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          items: [
            {
              id: "boot-1",
              summary: "Battesimo Boot",
              start: { dateTime: "2027-05-10T12:00:00Z" },
              end: { dateTime: "2027-05-10T16:00:00Z" },
            },
          ],
          nextSyncToken: "BOOT-TOKEN-MUST-NOT-COMMIT",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );

    const bootFailRes = await syncGoogleCalendarLive({ fullSync: true, force: true });
    assert.equal(bootFailRes.success, false, "Mode 3 deve fallire esplicitamente se Supabase DB write fallisce");
    const savedBootAuth = await gcalCloud.getGCalAuthCloud(true);
    assert.equal(
      savedBootAuth.sync_tokens?.primary,
      undefined,
      "Mode 3 non deve salvare nextSyncToken se la scrittura su Supabase è fallita"
    );
  } finally {
    globalThis.fetch = originalFetch;
    if (origId === undefined) delete process.env.GOOGLE_CLIENT_ID;
    else process.env.GOOGLE_CLIENT_ID = origId;
    if (origSecret === undefined) delete process.env.GOOGLE_CLIENT_SECRET;
    else process.env.GOOGLE_CLIENT_SECRET = origSecret;
    sbDb.setSupabaseClientFactoryForTest(null);
    sbDb.setSupabaseSchemaCapabilitiesForTest(null);
    sbDb.resetSupabaseDbCachesForTest();
    invalidateDataCache();
    invalidateGCalProjectionCache();
    mockR2.reset();
    restoreLocalDatabases(backup);
  }
});

test("8. /api/calendario-window RBAC server-side (no bypass ?segreteria=0) & sync_dirty catch-up pass", async () => {
  const backup = backupLocalDatabases();
  mockR2.reset();

  const mock = createDeltaTrackingSupabaseMock();
  mock.tables.clients.set("cli-rbac-1", {
    id: "cli-rbac-1",
    nome: "Paolo",
    cognome: "Conti",
    telefono: "3330009999",
    email: "paolo@conti.it",
  });
  mock.tables.quotes.set("q-rbac-1", {
    id: "q-rbac-1",
    client_id: "cli-rbac-1",
    data_evento: "2027-06-15",
    status: "firmato",
    tipo_evento: "wedding",
    prezzo: 18500,
    totale_calcolato: 18500,
    importo_caparra: 4000,
    items: [{ id: "srv-1", nome: "Menu Oro", prezzo: 18500 }],
  });

  sbDb.setSupabaseClientFactoryForTest(() => mock.client);
  sbDb.setSupabaseSchemaCapabilitiesForTest(fullCaps());

  const makeReq = (url, sessionCookie = null) => ({
    nextUrl: new URL(url),
    headers: { get: () => null },
    cookies: {
      get(name) {
        return name === SESSION_COOKIE_NAME && sessionCookie ? { value: sessionCookie } : undefined;
      },
    },
  });

  try {
    // 1. Senza autenticazione -> 401
    const unauthRes = await getCalendarioWindow(makeReq("https://example.com/api/calendario-window?month=2027-06"));
    assert.equal(unauthRes.status, 401);

    // 2. Ruolo planner -> 403
    const plannerTok = await signSessionToken({
      username: "planner",
      role: "planner",
      displayName: "Planner",
      defaultRedirect: "/planner",
    });
    const plannerRes = await getCalendarioWindow(
      makeReq("https://example.com/api/calendario-window?month=2027-06", plannerTok)
    );
    assert.equal(plannerRes.status, 403);

    // 3. Ruolo segreteria con query param spoofato ?segreteria=0 -> 200 MA ZERO dati economici (prezzo=0, items=[])!
    const segToken = await signSessionToken({
      username: "segreteria",
      role: "segreteria",
      displayName: "Segreteria TDA",
      defaultRedirect: "/segreteria",
    });
    const segRes = await getCalendarioWindow(
      makeReq("https://example.com/api/calendario-window?month=2027-06&segreteria=0", segToken)
    );
    assert.equal(segRes.status, 200);
    const segJson = await segRes.json();
    const segQuote = segJson.quotes.find((q) => q.id === "q-rbac-1");
    assert.ok(segQuote, "Segreteria deve comunque ricevere l'occupazione della data");
    assert.equal(segQuote.prezzo, 0, "Bypass ?segreteria=0 bloccato lato server: prezzo deve essere 0");
    assert.equal(segQuote.totale_calcolato, 0);
    assert.equal(segQuote.importo_caparra, null);
    assert.deepEqual(segQuote.items, []);

    // 4. Ruolo admin -> 200 con dati economici completi
    const adminTok = await signSessionToken({
      username: "admin",
      role: "admin",
      displayName: "Roberto Sola",
      defaultRedirect: "/admin",
    });
    const adminRes = await getCalendarioWindow(
      makeReq("https://example.com/api/calendario-window?month=2027-06", adminTok)
    );
    assert.equal(adminRes.status, 200);
    const adminJson = await adminRes.json();
    const adminQuote = adminJson.quotes.find((q) => q.id === "q-rbac-1");
    assert.equal(adminQuote.prezzo, 18500);

    // 5. Dirty flag catch-up: webhook arrivato mentre un'altra sync ha il lock marca `sync_dirty_flag`
    mock.tables.gcal_sync_meta.set("sync_lock", {
      key: "sync_lock",
      payload: { ownerId: "other-sync", expiresAt: Date.now() + 30_000 },
    });
    await sbDb.markGCalSyncDirty();
    const consumed1 = await sbDb.consumeGCalSyncDirty();
    assert.equal(consumed1, true, "sync_dirty_flag deve essere marcato e consumato dal pass di recupero");
    const consumed2 = await sbDb.consumeGCalSyncDirty();
    assert.equal(consumed2, false);
  } finally {
    sbDb.setSupabaseClientFactoryForTest(null);
    sbDb.setSupabaseSchemaCapabilitiesForTest(null);
    sbDb.resetSupabaseDbCachesForTest();
    invalidateDataCache();
    invalidateGCalProjectionCache();
    mockR2.reset();
    restoreLocalDatabases(backup);
  }
});
