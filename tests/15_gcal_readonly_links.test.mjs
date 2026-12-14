import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { loadModule } from "./test-helper.mjs";

const {
  buildGoogleCalendarEid,
  buildGoogleCalendarEventUrl,
  buildGoogleCalendarDayUrl,
} = loadModule("src/lib/gcalUrl.ts");
const { deriveEventStage } = loadModule("src/lib/eventStage.ts");

function decodeEid(eid) {
  const b64 = eid.replace(/-/g, "+").replace(/_/g, "/");
  return Buffer.from(b64, "base64").toString("utf8");
}

test("buildGoogleCalendarEid encodes eventId + calendarId cleanly without padding", () => {
  const eid = buildGoogleCalendarEid("abc123def", "segreteriatda@gmail.com");
  assert.ok(eid);
  assert.equal(eid.includes("="), false);
  assert.equal(decodeEid(eid), "abc123def segreteriatda@gmail.com");
});

test("buildGoogleCalendarEid strips internal gcal-ev- prefix and resolves primary to accountEmail", () => {
  const eid = buildGoogleCalendarEid("gcal-ev-xyz789_20261217T123000Z", "primary", "segreteriatda@gmail.com");
  assert.ok(eid);
  assert.equal(decodeEid(eid), "xyz789_20261217T123000Z segreteriatda@gmail.com");
});

test("buildGoogleCalendarEid supports secondary group calendar IDs (Villa Pagodina)", () => {
  const eid = buildGoogleCalendarEid("ev_pag_999", "villa123@group.calendar.google.com", "segreteriatda@gmail.com");
  assert.ok(eid);
  assert.equal(decodeEid(eid), "ev_pag_999 villa123@group.calendar.google.com");
});

test("buildGoogleCalendarEventUrl builds deep-link URL to exact single event with authuser", () => {
  const url = buildGoogleCalendarEventUrl({
    gcalId: "3viofsdd99",
    calendarId: "segreteriatda@gmail.com",
    accountEmail: "segreteriatda@gmail.com",
    date: "2026-12-17",
  });
  const parsed = new URL(url);
  assert.equal(parsed.origin, "https://calendar.google.com");
  assert.equal(parsed.pathname, "/calendar/event");
  assert.equal(parsed.searchParams.get("authuser"), "segreteriatda@gmail.com");
  const eid = parsed.searchParams.get("eid");
  assert.ok(eid);
  assert.equal(decodeEid(eid), "3viofsdd99 segreteriatda@gmail.com");
});

test("buildGoogleCalendarDayUrl points to exact YYYY/M/D day view on Google Calendar", () => {
  const url = buildGoogleCalendarDayUrl({
    date: "2026-12-05",
    accountEmail: "segreteriatda@gmail.com",
  });
  assert.equal(
    url,
    "https://calendar.google.com/calendar/r/day/2026/12/5?authuser=segreteriatda%40gmail.com"
  );
});

test("CalendarioClient & EventRegiaClient enforce read-only lock and Brand Vault clean copy", () => {
  const calendarioSrc = fs.readFileSync(
    path.join(process.cwd(), "src/app/admin/calendario/CalendarioClient.tsx"),
    "utf8"
  );
  const regiaSrc = fs.readFileSync(
    path.join(process.cwd(), "src/app/admin/eventi/[id]/EventRegiaClient.tsx"),
    "utf8"
  );

  assert.match(calendarioSrc, /isReadOnlyGCalEvent/);
  assert.match(calendarioSrc, /disabled=\{isReadOnlyGCalEvent\}/);
  assert.match(calendarioSrc, /Apri Evento su Google Calendar/);
  assert.match(calendarioSrc, /Blocca Data \/ Fissa Opzione/);
  assert.match(regiaSrc, /isReadOnlyGCalSchedule/);
  assert.match(regiaSrc, /Sposta \/ Modifica su GCal/);

  // Brand Vault forbidden words check on modified UI text sections
  for (const forbidden of [/\bBanquetting\b/i, /\bTenuta\b/i, /celiachi/i, /senza glutine/i]) {
    const newMatchesCal = calendarioSrc.match(new RegExp(`Fonte Unica Google Calendar[^\\n]{0,180}`, "g")) || [];
    for (const m of newMatchesCal) {
      assert.equal(forbidden.test(m), false, `Forbidden term ${forbidden} found in: ${m}`);
    }
  }
});

test("deriveEventStage exposes 'Evento Attivo' for confirmed events <= 180 days", () => {
  const stage = deriveEventStage(
    { status: "firmato", data_evento: "2026-12-17" },
    { today: "2026-12-14", isSigned: true }
  );
  assert.equal(stage.stage, "in_regia");
  assert.equal(stage.label, "Evento Attivo");
});

test("EventRegiaClient removes fake 1500 caparra fallback, Ilaria Pellegrino, and widens Coccola editor", () => {
  const regiaSrc = fs.readFileSync(
    path.join(process.cwd(), "src/app/admin/eventi/[id]/EventRegiaClient.tsx"),
    "utf8"
  );
  assert.equal(/\|\|\s*150000/.test(regiaSrc), false);
  assert.equal(regiaSrc.includes("Ilaria Pellegrino"), false);
  assert.match(regiaSrc, /Note Condivise Event \/ Wedding Planner/);
  assert.match(regiaSrc, /Richieste Cliente/);
  assert.match(regiaSrc, /WhatsApp Cliente/);
  assert.match(regiaSrc, /rows=\{8\}/);
  assert.match(regiaSrc, /minHeight:\s*"200px"/);
  assert.match(regiaSrc, /saveCoccolaCustomTextAction/);
});
