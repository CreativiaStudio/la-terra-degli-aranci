/**
 * Test 14 — Archivio Permanente Cumulativo, Blocco Riassociazione Manuale (`manual_event_overrides`)
 *           & Metriche Esecutive "Colpo d'Occhio Direzione".
 */
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createRequire } from "node:module";

const APP_DIR = path.resolve(process.cwd());
const require = createRequire(path.join(APP_DIR, "package.json"));
const { createJiti } = require("jiti");
const jiti = createJiti(import.meta.url, { alias: { "@": path.join(APP_DIR, "src") } });

const syncEngine = await jiti.import(path.join(APP_DIR, "src/lib/calendarSyncEngine.ts"));
const sbDb = await jiti.import(path.join(APP_DIR, "src/lib/supabaseDb.ts"));
const stats = await jiti.import(path.join(APP_DIR, "src/lib/statisticheEngine.ts"));

function createSupabaseRetainMock() {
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

  function makeQuery(table) {
    const state = {
      mode: "select",
      selectCols: "*",
      rangeFrom: null,
      rangeTo: null,
      limitVal: null,
      eqFilter: null,
      inFilter: null,
      upsertPayload: null,
      updatePayload: null,
      onConflict: "id",
      orderCol: null,
      orderAsc: true,
    };

    const exec = async () => {
      if (!tables[table]) {
        return { data: null, error: { message: `Missing table ${table}` }, status: 404 };
      }
      if (state.mode === "select") {
        let rows = Array.from(tables[table].values());
        if (state.eqFilter) {
          rows = rows.filter((r) => String(r[state.eqFilter.col]) === String(state.eqFilter.val));
        }
        if (state.orderCol) {
          rows.sort((a, b) => {
            const av = String(a[state.orderCol] ?? "");
            const bv = String(b[state.orderCol] ?? "");
            return state.orderAsc ? av.localeCompare(bv) : bv.localeCompare(av);
          });
        }
        if (state.rangeFrom != null && state.rangeTo != null) {
          rows = rows.slice(state.rangeFrom, state.rangeTo + 1);
        } else if (state.limitVal != null) {
          rows = rows.slice(0, state.limitVal);
        }
        return { data: rows, error: null, count: tables[table].size, status: 200 };
      }
      if (state.mode === "upsert") {
        const list = Array.isArray(state.upsertPayload) ? state.upsertPayload : [state.upsertPayload];
        const pk = state.onConflict || "id";
        for (const item of list) {
          if (table !== "clients" && item.client_id && !tables.clients.has(String(item.client_id))) {
            return {
              data: null,
              error: { message: `FK violation ${table}.client_id=${item.client_id}` },
              status: 409,
            };
          }
          tables[table].set(String(item[pk]), { ...item });
        }
        return { data: list, error: null, status: 200 };
      }
      if (state.mode === "update") {
        for (const [k, row] of tables[table].entries()) {
          if (!state.eqFilter || String(row[state.eqFilter.col]) === String(state.eqFilter.val)) {
            tables[table].set(k, { ...row, ...state.updatePayload });
          }
        }
        return { data: [], error: null, status: 200 };
      }
      if (state.mode === "delete") {
        if (state.inFilter) {
          for (const [k, row] of tables[table].entries()) {
            if (state.inFilter.vals.includes(String(row[state.inFilter.col]))) {
              tables[table].delete(k);
            }
          }
        }
        return { data: [], error: null, status: 200 };
      }
      return { data: [], error: null, status: 200 };
    };

    const builder = {
      select(cols) {
        state.mode = "select";
        state.selectCols = cols;
        return builder;
      },
      range(from, to) {
        state.rangeFrom = from;
        state.rangeTo = to;
        return builder;
      },
      limit(n) {
        state.limitVal = n;
        return builder;
      },
      order(col, opts) {
        state.orderCol = col;
        state.orderAsc = Boolean(opts?.ascending);
        return builder;
      },
      eq(col, val) {
        state.eqFilter = { col, val };
        return builder;
      },
      in(col, vals) {
        state.inFilter = { col, vals: vals.map(String) };
        return builder;
      },
      upsert(payload, opts) {
        state.mode = "upsert";
        state.upsertPayload = payload;
        state.onConflict = opts?.onConflict || "id";
        return builder;
      },
      update(payload) {
        state.mode = "update";
        state.updatePayload = payload;
        return builder;
      },
      delete() {
        state.mode = "delete";
        return builder;
      },
      async maybeSingle() {
        const res = await exec();
        return { ...res, data: Array.isArray(res.data) ? res.data[0] ?? null : null };
      },
      then(resolve, reject) {
        return exec().then(resolve, reject);
      },
    };
    return builder;
  }

  return {
    tables,
    client: {
      from(table) {
        return makeQuery(table);
      },
    },
  };
}

test("1. Archivio Permanente in reconcileInboundGCalItems: eventi < timeMin (-4 anni) non spariscono mai", () => {
  const historicalOldEvent = {
    id: "gcal-old-2021",
    gcal_id: "old-2021",
    client_id: "cli-storico",
    summary: "Matrimonio Antico Rossi 333 1112233",
    start: "2021-06-18T12:30:00+02:00",
    end: "2021-06-18T19:00:00+02:00",
    event_kind: "evento",
    tipo_evento: "wedding",
    sotto_tipo_evento: "Matrimonio",
    location: "laterradegliaranci",
    is_verbal_confirmation: false,
    has_incomplete_data: false,
    imported_at: "2025-01-01T10:00:00Z",
  };
  const futureCancelledEvent = {
    id: "gcal-del-2027",
    gcal_id: "del-2027",
    client_id: "cli-storico",
    summary: "? Opzione da rimuovere",
    start: "2027-07-10T12:30:00+02:00",
    end: "2027-07-10T19:00:00+02:00",
    event_kind: "opzione",
    tipo_evento: "wedding",
    sotto_tipo_evento: "Matrimonio",
    location: "laterradegliaranci",
    is_verbal_confirmation: true,
    has_incomplete_data: false,
    imported_at: "2026-01-01T10:00:00Z",
  };

  const res = syncEngine.reconcileInboundGCalItems({
    items: [
      {
        id: "new-2026",
        summary: "Comunione Bianchi 333 9988776",
        start: { dateTime: "2026-05-10T12:30:00+02:00" },
        end: { dateTime: "2026-05-10T18:00:00+02:00" },
        calendarId: "primary",
      },
    ],
    currentState: {
      version: 1,
      updatedAt: "2026-12-01T00:00:00Z",
      events: [historicalOldEvent, futureCancelledEvent],
      clients: [
        {
          id: "cli-storico",
          nome: "Antico",
          cognome: "Rossi",
          telefono: "3331112233",
          crm_verified: true,
        },
      ],
      syncLinks: {},
      anomalies: [],
    },
    localClients: [],
    syncedCalendarIds: ["primary"],
    syncWindowMinIso: "2022-12-14T00:00:00Z",
    now: new Date("2026-12-14T10:00:00Z"),
  });

  const ids = new Set(res.nextState.events.map((e) => e.gcal_id));
  assert.ok(ids.has("old-2021"), "Evento storico 2021 precedente a timeMin DEVE restare archiviato per sempre");
  assert.ok(ids.has("new-2026"), "Nuovo evento dentro finestra deve entrare");
  assert.ok(!ids.has("del-2027"), "Evento futuro 2027 rimosso su GCal dentro la finestra non va trattenuto");
});

test("2. Archivio Permanente in syncGCalStateToSupabase: righe gcal_events < timeMin mai eliminate dal pruning", async () => {
  const mock = createSupabaseRetainMock();
  mock.tables.clients.set("cli-1", { id: "cli-1", nome: "Marco", cognome: "Verdi", telefono: "3330001112" });
  mock.tables.gcal_events.set("old-2021", {
    id: "gcal-old-2021",
    gcal_id: "old-2021",
    client_id: "cli-1",
    summary: "Matrimonio 2021",
    start_at: "2021-07-01T12:30:00+02:00",
  });
  mock.tables.gcal_events.set("cancelled-2026", {
    id: "gcal-cancelled-2026",
    gcal_id: "cancelled-2026",
    client_id: "cli-1",
    summary: "Evento 2026 cancellato",
    start_at: "2026-09-10T12:30:00+02:00",
  });

  sbDb.setSupabaseClientFactoryForTest(() => mock.client);
  try {
    const report = await sbDb.syncGCalStateToSupabase({
      version: 1,
      updatedAt: "2026-12-14T10:00:00Z",
      syncWindowMinIso: "2022-12-14T00:00:00Z",
      clients: [{ id: "cli-1", nome: "Marco", cognome: "Verdi", telefono: "3330001112" }],
      events: [
        {
          id: "gcal-live-2026",
          gcal_id: "live-2026",
          client_id: "cli-1",
          summary: "Matrimonio Marco Verdi",
          start: "2026-12-20T12:30:00+01:00",
          end: "2026-12-20T19:00:00+01:00",
          event_kind: "evento",
          tipo_evento: "wedding",
          sotto_tipo_evento: "Matrimonio",
          location: "laterradegliaranci",
          is_verbal_confirmation: false,
          has_incomplete_data: false,
          imported_at: "2026-12-14T10:00:00Z",
        },
      ],
      syncLinks: {},
      anomalies: [],
    });

    assert.equal(report.ok, true);
    assert.ok(mock.tables.gcal_events.has("old-2021"), "gcal_events storici < windowMinDate non vanno mai potati");
    assert.ok(!mock.tables.gcal_events.has("cancelled-2026"), "gcal_events cancellati dentro finestra vengono potati");
    assert.equal(report.staleGCalEventsRemoved, 1);
  } finally {
    sbDb.setSupabaseClientFactoryForTest(null);
  }
});

test("3. Caso Marco cambia numero: manual_event_overrides & crm_verified proteggono client_id e tipologia su sync ripetuti", async () => {
  const marcoOriginale = {
    id: "cli-marco-1",
    nome: "Marco",
    cognome: "Esposito",
    telefono: "3331110001",
    telefoni_secondari: ["3339998887"], // Nuovo numero salvato su Marco originale
    crm_verified: true,
    tags: ["Import GCal"],
  };
  const duplicatoNonVerificato = {
    id: "cli-marco-2",
    nome: "Marco",
    cognome: "",
    telefono: "3339998887",
    crm_verified: false,
    tags: ["Import GCal"],
  };

  const manualOverrides = {
    "gcal:ev-relinked": {
      entityId: "gcal-ev-ev-relinked",
      entityType: "quote",
      gcalId: "ev-relinked",
      clientId: "cli-marco-1",
      sottoTipoEvento: "Matrimonio",
      tipoEvento: "wedding",
      updatedAt: "2026-12-14T10:00:00Z",
    },
  };

  // GCal sync con:
  // A) l'evento storico "ev-relinked" che nel testo aveva titolo ambiguo e vecchio duplicato
  // B) un NUOVO evento futuro col nuovo numero 333 9998887 -> grazie a crm_verified deve agganciarsi a cli-marco-1!
  const res = syncEngine.reconcileInboundGCalItems({
    items: [
      {
        id: "ev-relinked",
        summary: "Esposito 333 9998887",
        start: { dateTime: "2026-08-20T12:30:00+02:00" },
        end: { dateTime: "2026-08-20T19:00:00+02:00" },
        calendarId: "primary",
      },
      {
        id: "ev-future-new",
        summary: "Anniversario Marco 333 9998887",
        start: { dateTime: "2027-08-20T19:30:00+02:00" },
        end: { dateTime: "2027-08-20T23:30:00+02:00" },
        calendarId: "primary",
      },
    ],
    currentState: {
      version: 1,
      updatedAt: "2026-12-14T10:00:00Z",
      events: [],
      clients: [duplicatoNonVerificato, marcoOriginale],
      syncLinks: {},
      anomalies: [],
      manualOverrides,
    },
    localClients: [duplicatoNonVerificato, marcoOriginale],
    syncedCalendarIds: ["primary"],
    now: new Date("2026-12-14T10:00:00Z"),
  });

  const relinked = res.nextState.events.find((e) => e.gcal_id === "ev-relinked");
  const futureNew = res.nextState.events.find((e) => e.gcal_id === "ev-future-new");
  assert.equal(relinked.client_id, "cli-marco-1");
  assert.equal(relinked.sotto_tipo_evento, "Matrimonio");
  assert.equal(relinked.tipo_evento, "wedding");
  assert.equal(futureNew.client_id, "cli-marco-1", "Profilo crm_verified con telefono secondario vince sul duplicato");

  // Verifica anche protezione dentro syncGCalStateToSupabase
  const mock = createSupabaseRetainMock();
  mock.tables.gcal_sync_meta.set(sbDb.MANUAL_OVERRIDES_META_KEY, {
    key: sbDb.MANUAL_OVERRIDES_META_KEY,
    payload: manualOverrides,
  });
  sbDb.setSupabaseClientFactoryForTest(() => mock.client);
  try {
    await sbDb.syncGCalStateToSupabase({
      ...res.nextState,
      // Simula che un'entità passata portasse ancora il vecchio client_id sporco
      events: res.nextState.events.map((e) =>
        e.gcal_id === "ev-relinked" ? { ...e, client_id: "cli-marco-2", sotto_tipo_evento: "Evento Privato", tipo_evento: "privato" } : e
      ),
    });

    const quoteSaved = mock.tables.quotes.get("gcal-ev-ev-relinked");
    const gcalSaved = mock.tables.gcal_events.get("ev-relinked");
    assert.equal(quoteSaved.client_id, "cli-marco-1", "quotes.client_id protetto da manualOverrides");
    assert.equal(quoteSaved.sotto_tipo_evento, "Matrimonio");
    assert.equal(quoteSaved.tipo_evento, "wedding");
    assert.equal(gcalSaved.client_id, "cli-marco-1");
  } finally {
    sbDb.setSupabaseClientFactoryForTest(null);
  }
});

test("4. computeExecutiveSummary & computeCategoryMix producono trend crescita/calo e prospettiva futura esatti", () => {
  const sampleQuotes = [
    { id: "q1", client_id: "c1", data_evento: "2025-06-10", turno: "cena", tipo_evento: "wedding", sotto_tipo_evento: "Matrimonio", status: "firmato", location: "laterradegliaranci" },
    { id: "q2", client_id: "c2", data_evento: "2025-09-12", turno: "pranzo", tipo_evento: "eventi", sotto_tipo_evento: "Evento Privato", status: "firmato", location: "laterradegliaranci" },
    { id: "q3", client_id: "c3", data_evento: "2026-06-14", turno: "cena", tipo_evento: "wedding", sotto_tipo_evento: "Matrimonio", status: "firmato", location: "laterradegliaranci" },
    { id: "q4", client_id: "c4", data_evento: "2026-07-05", turno: "pranzo", tipo_evento: "wedding", sotto_tipo_evento: "Matrimonio", status: "opzione", is_verbal_confirmation: true, location: "villa_pagodina" },
    { id: "q5", client_id: "c5", data_evento: "2027-06-20", turno: "cena", tipo_evento: "wedding", sotto_tipo_evento: "Matrimonio", status: "firmato", location: "laterradegliaranci" },
    { id: "q6", client_id: "c6", data_evento: "2028-05-15", turno: "cena", tipo_evento: "wedding", sotto_tipo_evento: "Matrimonio", status: "firmato", location: "laterradegliaranci" },
  ];

  const bundle = stats.computeRealStatistics({
    quotes: sampleQuotes,
    appointments: [],
    totalClientsCount: 25,
    referenceDateIso: "2026-12-14",
  });

  assert.equal(bundle.totaliGlobali.clientiCrmTotali, 25);

  const summary = stats.computeExecutiveSummary(bundle);
  assert.equal(summary.currentYear, 2026);
  assert.equal(summary.prevYear, 2025);
  assert.equal(summary.nextYear, 2027);
  assert.equal(summary.weddingsYoY.prev, 1);
  assert.equal(summary.weddingsYoY.current, 2);
  assert.equal(summary.weddingsYoY.delta, 1);
  assert.equal(summary.weddingsYoY.deltaPct, 100);
  assert.equal(summary.weddingsYoY.trend, "crescita");
  assert.equal(summary.futureOutlook.nextYearWeddings, 1);
  assert.equal(summary.futureOutlook.beyondNextYearWeddings, 1);
  assert.equal(summary.futureOutlook.totalFutureWeddings, 2);
  assert.equal(summary.futureOutlook.pctOfCurrentYearWeddings, 50);

  const mix2025 = stats.computeCategoryMix(bundle.events, 2025, "all");
  assert.equal(mix2025.total, 2);
  assert.equal(mix2025.genericPrivateTotal, 1);
  assert.equal(mix2025.classifiedTotal, 1);
});
