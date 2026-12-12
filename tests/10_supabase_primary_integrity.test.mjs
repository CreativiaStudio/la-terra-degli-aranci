/**
 * 10_supabase_primary_integrity.test.mjs
 *
 * Test deterministici sull'architettura Supabase PostgreSQL Primary:
 *  1. Paginazione > 500 righe (650 clients + 600 quotes senza troncamento silenzioso)
 *  2. Ordine FK-safe (clients sempre PRIMA di quotes / appointments / gcal_events)
 *  3. Protezione dati commerciali e `crm_verified`: un re-sync GCal NON sovrascrive mai
 *     un prezzo/contratto già lavorato o un cliente verificato manualmente da Roberto
 *  4. Schema-capability probing rigoroso (base schema vs full schema 02_supabase_relational_core.sql)
 *  5. Sanitizzazione rigorosa timestamp/array per PostgreSQL (`""` -> `null` su timestamptz)
 *  6. Zero duplicati nel merge `getMergedRealQuotes` tra Supabase `quotes` e proiezione GCal
 */
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createRequire } from "node:module";

const APP_DIR = path.resolve(process.cwd());
const require = createRequire(path.join(APP_DIR, "package.json"));
const { createJiti } = require("jiti");
const jiti = createJiti(import.meta.url, { alias: { "@": path.join(APP_DIR, "src") } });

const sbDb = await jiti.import(path.join(APP_DIR, "src/lib/supabaseDb.ts"));
const gcalProj = await jiti.import(path.join(APP_DIR, "src/lib/gcalProjection.ts"));
const gcalCloud = await jiti.import(path.join(APP_DIR, "src/lib/gcalCloudStore.ts"));

function createInMemorySupabaseMock(options = {}) {
  const { extendedSchema = false } = options;
  const tables = {
    clients: new Map(),
    quotes: new Map(),
    ...(extendedSchema
      ? {
          appointments: new Map(),
          gcal_events: new Map(),
          payments: new Map(),
          service_tickets: new Map(),
          extra_quotes: new Map(),
          gcal_sync_meta: new Map(),
        }
      : {}),
  };
  const upsertLog = [];

  const extendedCols = {
    clients: new Set(["crm_verified", "codice_cliente"]),
    quotes: new Set(["gcal_id", "sotto_tipo_evento"]),
  };

  function makeQuery(table) {
    const state = {
      selectCols: "*",
      rangeFrom: null,
      rangeTo: null,
      limitVal: null,
      eqFilter: null,
      inFilter: null,
      mode: "select",
      upsertPayload: null,
      onConflict: "id",
      orderCol: null,
      orderAsc: true,
    };

    const exec = async () => {
      if (!tables[table]) {
        return {
          data: null,
          error: { message: `Could not find the table 'public.${table}' in the schema cache` },
          status: 404,
        };
      }

      if (state.mode === "select") {
        if (!extendedSchema && extendedCols[table]) {
          const requested = String(state.selectCols || "")
            .split(",")
            .map((s) => s.trim());
          for (const col of requested) {
            if (extendedCols[table].has(col)) {
              return {
                data: null,
                error: { message: `column ${table}.${col} does not exist` },
                status: 400,
              };
            }
          }
        }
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
        upsertLog.push({ table, count: list.length });
        const pk = state.onConflict || "id";
        for (const item of list) {
          const key = String(item[pk]);
          // Verifica integrità FK: quotes/appointments/gcal_events con client_id non nullo devono referenziare un client esistente
          if (table !== "clients" && item.client_id && !tables.clients.has(String(item.client_id))) {
            return {
              data: null,
              error: { message: `FK violation on ${table}.client_id=${item.client_id}` },
              status: 409,
            };
          }
          tables[table].set(key, { ...item });
        }
        return { data: list, error: null, status: 200 };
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
    upsertLog,
    client: {
      from(table) {
        return makeQuery(table);
      },
    },
  };
}

test("1. Paginazione > 500 righe: legge tutti i 1250 clienti senza troncamento", async () => {
  const mock = createInMemorySupabaseMock({ extendedSchema: false });
  for (let i = 0; i < 1250; i++) {
    mock.tables.clients.set(`cli-${i}`, {
      id: `cli-${i}`,
      nome: `Cliente${i}`,
      cognome: "Test",
      email: `c${i}@example.com`,
      telefono: `333000${String(i).padStart(4, "0")}`,
      tags: ["TDA"],
      created_at: new Date(Date.now() - i * 1000).toISOString(),
    });
  }
  sbDb.setSupabaseClientFactoryForTest(() => mock.client);
  try {
    const caps = await sbDb.probeSupabaseRelationalSchema(true);
    assert.equal(caps.online, true);
    assert.equal(caps.hasClientsBase, true);
    assert.equal(caps.hasClientsExtended, false);
    assert.equal(caps.hasAppointmentsTable, false);

    const fetched = await sbDb.fetchAllClientsFromSupabase(true);
    assert.equal(fetched.length, 1250, "Deve leggere tutte le 1250 righe oltre il vecchio limite 500");
  } finally {
    sbDb.setSupabaseClientFactoryForTest(null);
  }
});

test("2. Ordine FK-safe + protezione dati commerciali e crm_verified durante sync GCal", async () => {
  const mock = createInMemorySupabaseMock({ extendedSchema: true });

  // Cliente verificato manualmente da Roberto + preventivo già prezzato e firmato
  mock.tables.clients.set("cli-ilaria", {
    id: "cli-ilaria",
    nome: "Ilaria",
    cognome: "Granata-Verificata",
    telefono: "3398403239",
    email: "ilaria@example.com",
    tags: ["VIP Club TDA"],
    crm_verified: true,
    codice_fiscale: "GRNLRI90A01F839X",
    created_at: "2026-01-10T10:00:00.000Z",
    updated_at: "2026-02-10T10:00:00.000Z",
  });
  mock.tables.quotes.set("gcal-ev-ev100", {
    id: "gcal-ev-ev100",
    client_id: "cli-ilaria",
    tipo_evento: "wedding",
    data_evento: "2027-06-12",
    turno: "pranzo",
    tipo_esclusiva: "esclusiva",
    formula_opzione: "esclusiva",
    spazi_riservati: ["Intera Location"],
    numero_ospiti: 140,
    prezzo: 18500,
    totale_calcolato: 18500,
    importo_caparra: 1500,
    importo_secondo_acconto: 3000,
    status: "firmato",
    data_firma: "2026-03-01T15:00:00.000Z",
    items: [{ id: "svc-1", descrizione: "Menu Wedding", totale: 18500 }],
    gcal_id: "ev100",
    created_at: "2026-01-10T10:00:00.000Z",
    updated_at: "2026-03-01T15:00:00.000Z",
  });

  sbDb.setSupabaseClientFactoryForTest(() => mock.client);
  try {
    const syncState = {
      version: 1,
      updatedAt: "2026-12-12T10:00:00.000Z",
      clients: [
        {
          id: "cli-ilaria",
          nome: "Ilaria GCal Grezzo",
          cognome: "",
          telefono: "3398403239",
          tags: ["Google Calendar"],
        },
        {
          id: "cli-lorena",
          nome: "Lorena",
          cognome: "",
          telefono: "3318264110",
          tags: ["Google Calendar", "Privato"],
        },
      ],
      events: [
        {
          id: "gcal-ev100",
          gcal_id: "ev100",
          client_id: "cli-ilaria",
          summary: "Matrimonio Ilaria 12/06/27",
          start: "2027-06-12T12:00:00+02:00",
          end: "2027-06-12T20:00:00+02:00",
          event_kind: "evento",
          tipo_evento: "wedding",
          sotto_tipo_evento: "Matrimonio",
          location: "laterradegliaranci",
          is_verbal_confirmation: false,
          has_incomplete_data: false,
          imported_at: "2026-12-12T10:00:00.000Z",
        },
        {
          id: "gcal-ev200",
          gcal_id: "ev200",
          client_id: "cli-lorena",
          summary: "12/12/26 sera battesimo Lorena 3318264110",
          start: "2026-12-12T19:00:00+01:00",
          end: "2026-12-12T23:30:00+01:00",
          event_kind: "evento",
          tipo_evento: "privato",
          sotto_tipo_evento: "Battesimo",
          location: "sala_bianca",
          is_verbal_confirmation: false,
          has_incomplete_data: false,
          imported_at: "2026-12-12T10:00:00.000Z",
        },
        {
          id: "gcal-ap300",
          gcal_id: "ap300",
          client_id: "cli-lorena",
          summary: "App. Lorena 3318264110",
          start: "2026-10-05T11:00:00+02:00",
          end: "2026-10-05T12:00:00+02:00",
          event_kind: "appuntamento",
          tipo_evento: "privato",
          sotto_tipo_evento: "Battesimo",
          location: "laterradegliaranci",
          is_verbal_confirmation: false,
          has_incomplete_data: false,
          imported_at: "2026-12-12T10:00:00.000Z",
        },
      ],
      syncLinks: {},
      anomalies: [],
    };

    const report = await sbDb.syncGCalStateToSupabase(syncState);
    assert.equal(report.ok, true, `Sync deve riuscire senza errori: ${JSON.stringify(report.errors)}`);
    assert.equal(report.clientsUpserted, 2);
    assert.equal(report.quotesUpserted, 2);
    assert.equal(report.appointmentsUpserted, 1);
    assert.equal(report.gcalEventsUpserted, 3);
    assert.equal(report.metaSaved, true);

    // Ordine FK: `clients` deve essere il PRIMO upsert eseguito!
    assert.equal(mock.upsertLog[0].table, "clients", "clients deve essere sempre upserted PRIMA delle tabelle figlie");

    // Verifica protezione crm_verified + codice_fiscale + merge tags
    const ilariaAfter = mock.tables.clients.get("cli-ilaria");
    assert.equal(ilariaAfter.cognome, "Granata-Verificata", "crm_verified non deve essere sovrascritto da GCal");
    assert.equal(ilariaAfter.codice_fiscale, "GRNLRI90A01F839X");
    assert.ok(ilariaAfter.tags.includes("VIP Club TDA") && ilariaAfter.tags.includes("Google Calendar"));

    // Verifica protezione dati commerciali (prezzo 18500, items, data_firma)
    const quoteAfter = mock.tables.quotes.get("gcal-ev-ev100");
    assert.equal(quoteAfter.prezzo, 18500, "Prezzo contrattuale non deve mai essere azzerato dal sync GCal");
    assert.equal(quoteAfter.totale_calcolato, 18500);
    assert.equal(quoteAfter.items.length, 1);
    assert.equal(quoteAfter.data_firma, "2026-03-01T15:00:00.000Z");

    // Verifica lettura inversa completa da Supabase `readGCalStateFromSupabase`
    const readBack = await sbDb.readGCalStateFromSupabase();
    assert.ok(readBack, "readGCalStateFromSupabase deve restituire lo stato completo quando gcal_events è attiva");
    assert.equal(readBack.events.length, 3);
    assert.equal(readBack.clients.length, 2);
  } finally {
    sbDb.setSupabaseClientFactoryForTest(null);
  }
});

test("3. Sanitizzazione rigorosa timestamp e array per PostgreSQL", () => {
  const row = sbDb.mapQuoteToSupabaseRow(
    {
      id: "q-test-1",
      client_id: "cli-1",
      tipo_evento: "wedding",
      data_evento: "2027-07-10",
      data_firma: "",
      created_at: "invalid-date",
      spazi_riservati: null,
      prezzo: "not-a-number",
    },
    false
  );
  assert.equal(row.data_firma, null, "Stringa vuota su timestamptz deve diventare null");
  assert.ok(!Number.isNaN(Date.parse(row.created_at)), "created_at invalido deve fallbackare a ISO valido");
  assert.deepEqual(row.spazi_riservati, []);
  assert.equal(row.prezzo, 0);
});

test("4. Zero duplicati in getMergedRealQuotes quando gli eventi GCal vivono già in Supabase public.quotes", async () => {
  process.env.TDA_GCAL_LOCAL_ONLY = "1";
  const prevState = await gcalCloud.getGCalSyncStateCloud();
  try {
    await gcalCloud.saveGCalSyncStateCloud({
      version: 1,
      updatedAt: "2026-12-12T10:00:00.000Z",
      clients: [{ id: "cli-1", nome: "Lorena", cognome: "", telefono: "3318264110" }],
      events: [
        {
          id: "gcal-abc",
          gcal_id: "abc",
          client_id: "cli-1",
          summary: "12/12/26 sera battesimo Lorena 3318264110 (acc Rob)",
          start: "2026-12-12T19:00:00+01:00",
          end: "2026-12-12T23:00:00+01:00",
          event_kind: "evento",
          tipo_evento: "privato",
          sotto_tipo_evento: "Battesimo",
          acconto_nota: "acc Rob",
          location: "sala_bianca",
          is_verbal_confirmation: false,
          has_incomplete_data: false,
          imported_at: "2026-12-12T10:00:00.000Z",
        },
      ],
      syncLinks: {},
      anomalies: [],
    });
    gcalProj.invalidateGCalProjectionCache();

    // Simula la riga base letta da Supabase `public.quotes` (senza colonne estese)
    const supabaseQuotes = [
      {
        id: "gcal-ev-abc",
        client_id: "cli-1",
        tipo_evento: "eventi",
        data_evento: "2026-12-12",
        turno: "cena",
        prezzo: 4500,
        totale_calcolato: 4500,
        status: "firmato",
        clients: { id: "cli-1", nome: "Lorena", cognome: "", telefono: "3318264110" },
      },
    ];

    const merged = await gcalProj.getMergedRealQuotes(supabaseQuotes);
    assert.equal(merged.length, 1, "Non deve mai duplicare una quote già presente su Supabase!");
    assert.equal(merged[0].prezzo, 4500, "Deve preservare il prezzo Supabase");
    assert.equal(merged[0].sotto_tipo_evento, "Battesimo", "Deve arricchire sotto_tipo_evento da GCal");
    assert.equal(merged[0].acconto_nota, "acc Rob", "Deve arricchire acconto_nota da GCal");
  } finally {
    await gcalCloud.saveGCalSyncStateCloud(prevState);
    gcalProj.invalidateGCalProjectionCache();
  }
});
