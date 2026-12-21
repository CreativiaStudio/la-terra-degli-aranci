import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { loadModule } from "./test-helper.mjs";

const { buildOptionExpiryNotifications } = loadModule("src/lib/optionExpiryAlerts.ts");
const {
  buildGoogleCalendarEid,
  buildGoogleCalendarEventUrl,
  buildGoogleCalendarDayUrl,
} = loadModule("src/lib/gcalUrl.ts");
const { deriveEventStage } = loadModule("src/lib/eventStage.ts");
const {
  EVENT_TYPE_LEGEND,
  resolveEventCategoryStyle,
} = loadModule("src/lib/calendarEventStyle.ts");
const {
  isOptionDeadlineRecord,
  extractTargetDateFromDeadlineSummary,
  classifyClientOptionQuote,
  isConfirmedRealEvent,
} = loadModule("src/lib/clientJourneyHelper.ts");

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
  assert.doesNotMatch(calendarioSrc, /📅 Apri Google Calendar/);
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
  assert.match(regiaSrc, /EmailComposerPreviewPanel/);
  assert.match(regiaSrc, /saveCoccolaCustomTextAction/);

  const emailPanelSrc = fs.readFileSync(
    path.join(process.cwd(), "src/components/admin/EmailComposerPreviewPanel.tsx"),
    "utf8"
  );
  assert.match(emailPanelSrc, /rows=\{(?:8|9)\}/);
  assert.match(emailPanelSrc, /minHeight:\s*"200px"/);
});

test("clientJourneyHelper: Carmine Preziosi option deadlines stay in Storia Cliente while keeping 1 confirmed event", () => {
  const confirmed = {
    id: "gcal-ev-2or086mj34klv8uj0le41a9b4r",
    status: "firmato",
    data_evento: "2027-10-09",
    is_option_deadline: false,
    gcal_raw_summary: "Ricevimento prenotato Carmine Preziosi 3895050485",
  };
  const deadline1 = {
    id: "gcal-ev-6hj3edj6ccs3cb9mc5ijeb9k71gjcbb2cli68bb4cgsm2phhccpjecr3ck",
    status: "opzione",
    data_evento: "2026-09-18",
    is_verbal_confirmation: true,
    is_option_deadline: true,
    gcal_raw_summary: "Scadenza opzione 9.10.27 +39 389 505 0485 Carmine Preziosi",
  };
  const deadline2 = {
    id: "gcal-ev-6phj8o9mchhm6b9g6ti62b9k64o32b9o6orjab9jc8q3ce346pij0cho6k",
    status: "opzione",
    data_evento: "2026-09-26",
    is_verbal_confirmation: true,
    is_option_deadline: true,
    gcal_raw_summary: "Scadenza opzione 9.10.27 +39 389 505 0485 Carmine Preziosi",
  };

  assert.equal(isOptionDeadlineRecord(deadline1), true);
  assert.equal(isOptionDeadlineRecord(confirmed), false);
  assert.equal(isConfirmedRealEvent(confirmed, true), true);
  assert.equal(isConfirmedRealEvent(deadline1, true), false);
  assert.equal(extractTargetDateFromDeadlineSummary(deadline1.gcal_raw_summary), "2027-10-09");

  const c1 = classifyClientOptionQuote(deadline1, [confirmed], "2026-12-14");
  const c2 = classifyClientOptionQuote(deadline2, [confirmed], "2026-12-14");
  assert.equal(c1.role, "timeline_only");
  assert.equal(c1.outcome, "confirmed");
  assert.equal(c1.linkedEventDate, "2027-10-09");
  assert.equal(c2.role, "timeline_only");
  assert.equal(c2.outcome, "confirmed");
  assert.equal(c2.linkedEventDate, "2027-10-09");
});

test("clientJourneyHelper distinguishes expired past options vs active future options AND keeps '?' as confirmed event", () => {
  const pastUnconfirmedOption = {
    id: "gcal-ev-past-opt",
    status: "opzione",
    data_evento: "2025-05-27",
    is_option_deadline: false,
    is_verbal_confirmation: false,
    fase_contratto: "opzione_rapida",
    gcal_raw_summary: "Opzione Comunione sala bianca Daniele",
  };
  const futureActiveOption = {
    id: "gcal-ev-fut-opt",
    status: "opzione",
    data_evento: "2027-05-22",
    is_option_deadline: false,
    is_verbal_confirmation: false,
    fase_contratto: "opzione_rapida",
    gcal_raw_summary: "Opzione Comunione Alessandro",
  };
  const pastQuestionMark = {
    id: "gcal-ev-past-qmark",
    status: "opzione",
    data_evento: "2025-05-27",
    is_verbal_confirmation: true,
    is_option_deadline: false,
    gcal_raw_summary: "? Comunione sala bianca Daniele",
  };

  const cPast = classifyClientOptionQuote(pastUnconfirmedOption, [], "2026-12-14");
  const cFut = classifyClientOptionQuote(futureActiveOption, [], "2026-12-14");
  const cQMark = classifyClientOptionQuote(pastQuestionMark, [], "2026-12-14");
  assert.equal(cPast.role, "timeline_only");
  assert.equal(cPast.outcome, "expired");
  assert.equal(cFut.role, "active_event");
  assert.equal(cFut.outcome, "active_option");
  assert.equal(cQMark.role, "active_event");
  assert.equal(cQMark.outcome, "confirmed");
});

test("ClientiClient paginates 50 rows with prefetch=false and supabaseDb supports MAX_PAGES = 50", () => {
  const clientiSrc = fs.readFileSync(
    path.join(process.cwd(), "src/app/admin/clienti/ClientiClient.tsx"),
    "utf8"
  );
  const sbSrc = fs.readFileSync(
    path.join(process.cwd(), "src/lib/supabaseDb.ts"),
    "utf8"
  );
  assert.match(clientiSrc, /CLIENTS_PAGE_SIZE\s*=\s*50/);
  assert.match(clientiSrc, /prefetch=\{false\}/);
  assert.match(clientiSrc, /paginatedClients\.map/);
  assert.match(sbSrc, /MAX_PAGES\s*=\s*50/);
});

test("Maria Antonietta Ferraioli Scad opzione variants stay timeline_only + AdminLayout provides instant nav banner", () => {
  const confirmedFerraioli = [
    {
      id: "gcal-ev-45pgmhfa9tgvk6jmtgqqbu2j5n",
      status: "firmato",
      data_evento: "2027-05-23",
      contract_code: "19.27",
    },
  ];
  const scadAbbrev = {
    id: "gcal-ev-60sm",
    status: "opzione",
    data_evento: "2026-10-11",
    is_option_deadline: false,
    gcal_raw_summary: "Scad opzione 23.05.27 +39 333 918 0139",
  };
  assert.equal(isOptionDeadlineRecord(scadAbbrev), true);
  const cls = classifyClientOptionQuote(scadAbbrev, confirmedFerraioli, "2026-12-14");
  assert.equal(cls.role, "timeline_only");
  assert.equal(cls.outcome, "confirmed");
  assert.equal(cls.linkedEventDate, "2027-05-23");

  const layoutSrc = fs.readFileSync(
    path.join(process.cwd(), "src/app/admin/layout.tsx"),
    "utf8"
  );
  assert.match(layoutSrc, /navigatingHref/);
  assert.match(layoutSrc, /pendingNavItem/);
  assert.doesNotMatch(layoutSrc, /Regia Appuntamenti/);
  const authSrc = fs.readFileSync(path.join(process.cwd(), "src/lib/auth.ts"), "utf8");
  assert.match(authSrc, /defaultRedirect:\s*"\/admin\/calendario"/);
  const notifSrc = fs.readFileSync(
    path.join(process.cwd(), "src/app/admin/notificationsAction.ts"),
    "utf8"
  );
  assert.match(notifSrc, /\/admin\/calendario\?view=giorno/);
});

test("CalendarioClient shows all events without + altri truncation, 2-tab Mese/Giorno switcher, split Pranzo/Cena/Visite & distinct colors", () => {
  const calSrc = fs.readFileSync(
    path.join(process.cwd(), "src/app/admin/calendario/CalendarioClient.tsx"),
    "utf8"
  );
  // Colori netti richiesti (arancio brand logo TDA #e58c2c)
  assert.match(calSrc, /TDA_CONFIRMED_BG\s*=\s*"#e58c2c"/);
  assert.match(calSrc, /PAGODINA_BG\s*=\s*"#15803d"/);
  assert.match(calSrc, /OPTION_LIGHT_BG\s*=\s*"#f3e8ff"/);
  assert.match(calSrc, /VISIT_BG\s*=\s*"#dbeafe"/);
  // Nessun troncamento "+ altri N eventi"
  assert.doesNotMatch(calSrc, /dayEventsFiltered\.slice\(/);
  assert.doesNotMatch(calSrc, /\+ altri \{dayEventsFiltered\.length/);
  // Vista Giorno Specifico divisa per Pranzo / Cena / Visite con stato separato TDA & Pagodina
  assert.match(calSrc, /aria-label="Dettaglio giornata per turno"/);
  assert.match(calSrc, /☀️ Pranzo/);
  assert.match(calSrc, /🌙 Cena/);
  assert.match(calSrc, /🔵 Visite &amp; Appuntamenti/);
  assert.match(calSrc, /pagodinaSummary/);
  assert.match(calSrc, /tdaFullDayExclusive/);
  assert.match(calSrc, /localAppointments/);
  // Soglia 16:00 per turno Cena + esclusione promemoria amministrativi
  assert.match(calSrc, /hourNum >= 16/);
  assert.match(calSrc, /ADMIN_MEMO_NOISE_RE/);
  // Switcher a 2 tab (Mese / Giorno) senza Matrice Spazi, Dettaglio Giorno drawer nè Verifica Data
  assert.match(calSrc, /📅 Mese/);
  assert.match(calSrc, /📆 Giorno/);
  assert.match(calSrc, /viewMode === "giorno"/);
  assert.doesNotMatch(calSrc, /Matrice Spazi/);
  assert.doesNotMatch(calSrc, /viewMode === "matrice"/);
  assert.doesNotMatch(calSrc, /kpiPanelOpen/);
  assert.doesNotMatch(calSrc, /📊 Totali/);
  assert.doesNotMatch(calSrc, /dayDrawerOpen/);
  assert.doesNotMatch(calSrc, /Dettaglio Giorno/);
  assert.doesNotMatch(calSrc, /Verifica Data/);
  assert.doesNotMatch(calSrc, /tda-cal-split/);
  // Pallino rotondo arancione (TDA) vs verde (Villa Pagodina) davanti alle visite blu
  assert.match(calSrc, /data-visit-location=\{isVP \? "villa_pagodina" : "laterradegliaranci"\}/);
  assert.match(calSrc, /background:\s*isVP \? PAGODINA_BG : TDA_CONFIRMED_BG/);
  // Zero violazioni Brand Vault
  assert.doesNotMatch(calSrc, /Revoca opzione|Revoca Contratto|Banquetting|celiachia/i);
});

test("optionExpiryAlerts generates 7-day bell notifications for real options, ignores '?' events, & skips confirmed clients", () => {
  const alerts = buildOptionExpiryNotifications({
    todayIso: "2026-12-14",
    gcalOptions: [
      {
        id: "dead-paduano",
        client_id: "cli-paduano",
        summary: "Scadenza optione 12 giugno 2027 - Paduano, (3381062667)",
        start_at: "2026-12-02",
        is_option_deadline: true,
        client_nome: "Paduano",
        client_telefono: "3381062667",
      },
      {
        id: "dead-soon",
        client_id: "cli-rossi-opt",
        summary: "Scadenza opzione 20 maggio 2027 - Rossi Marco",
        start_at: "2026-12-16",
        is_option_deadline: true,
        client_nome: "Rossi Marco",
        client_telefono: "3330001122",
      },
      {
        id: "dead-ferraioli",
        client_id: "cli-ferraioli",
        summary: "Scadenza opzione 23.05.27 Maria Antonietta",
        start_at: "2026-10-06",
        is_option_deadline: true,
        client_nome: "Maria",
        client_telefono: "3339180139",
      },
      {
        id: "verb-old",
        client_id: "cli-maria-giulia",
        summary: "?Battesimo sala bianca Maria Giulia 3468225364",
        start_at: "2026-12-28",
        is_verbal_confirmation: true,
        client_nome: "Maria Giulia",
        client_telefono: "3468225364",
        gcal_updated_at: "2026-12-05T10:00:00Z", // data certa senza acconto: NON deve generare alert opzione
      },
      {
        id: "verb-soon",
        client_id: "cli-cioffi",
        summary: "? Evento sala Tufo Cioffi",
        start_at: "2026-12-22",
        is_verbal_confirmation: true,
        client_nome: "Cioffi",
        gcal_updated_at: "2026-12-09T10:00:00Z",
      },
    ],
    confirmedQuotes: [
      {
        client_id: "cli-ferraioli",
        data_evento: "2027-05-23",
        status: "firmato",
        is_option_deadline: false,
      },
    ],
  });

  // Paduano scaduta, Rossi in scadenza; Ferraioli esclusa (confermata); Maria Giulia e Cioffi ('?') ignorati (sono date certe senza acconto)
  assert.equal(alerts.length, 2);
  const pad = alerts.find((a) => a.id === "option-deadline:dead-paduano");
  assert.ok(pad);
  assert.equal(pad.priorita, "alta");
  assert.equal(pad.badgeLabel, "Opzione scaduta");
  assert.match(pad.whatsappUrl || "", /^https:\/\/wa\.me\/393381062667\?text=/);
  assert.equal(pad.link, "/admin/clienti/cli-paduano");

  const ferr = alerts.find((a) => a.id.includes("ferraioli"));
  assert.equal(ferr, undefined);

  const rossi = alerts.find((a) => a.id === "option-deadline:dead-soon");
  assert.ok(rossi);
  assert.equal(rossi.badgeLabel, "In scadenza");

  assert.equal(alerts.find((a) => a.id.includes("verb-old")), undefined);
  assert.equal(alerts.find((a) => a.id.includes("verb-soon")), undefined);

  // Brand Vault audit
  const alertsSrc = fs.readFileSync(
    path.join(process.cwd(), "src/lib/optionExpiryAlerts.ts"),
    "utf8"
  );
  const notifCenterSrc = fs.readFileSync(
    path.join(process.cwd(), "src/components/AdminNotificationCenter.tsx"),
    "utf8"
  );
  assert.doesNotMatch(alertsSrc, /Revoca opzione|Tenuta|Banquetting|celiachia/i);
  assert.doesNotMatch(notifCenterSrc, /Revoca opzione|Tenuta|Banquetting|celiachia/i);
  assert.match(notifCenterSrc, /scadenza_opzione/);
  assert.match(notifCenterSrc, /Contatta su WhatsApp/);
});

test("calendarEventStyle distinguishes Wedding, Battesimo, Comunione, Laurea, 18 Anni, Aziendale borders & exposes Legenda Eventi", () => {
  assert.equal(resolveEventCategoryStyle({ sottoTipo: "Matrimonio", tipo: "wedding" }).borderColor, "#facc15");
  assert.equal(resolveEventCategoryStyle({ sottoTipo: "Battesimo", tipo: "privato" }).borderColor, "#38bdf8");
  assert.equal(resolveEventCategoryStyle({ sottoTipo: "Comunione", tipo: "privato" }).borderColor, "#ec4899");
  assert.equal(resolveEventCategoryStyle({ sottoTipo: "Laurea", title: "Festa di laurea Giulia", tipo: "privato" }).borderColor, "#22c55e");
  assert.equal(resolveEventCategoryStyle({ sottoTipo: "18 Anni", tipo: "privato" }).borderColor, "#7e22ce");
  assert.equal(resolveEventCategoryStyle({ title: "Cena Aziendale Rossi Srl", tipo: "privato" }).borderColor, "#0f172a");
  assert.equal(resolveEventCategoryStyle({ title: "Cena privata familiari", tipo: "privato" }).borderColor, "#9a3412");
  assert.equal(EVENT_TYPE_LEGEND.length, 7);

  const calSrc = fs.readFileSync(
    path.join(process.cwd(), "src/app/admin/calendario/CalendarioClient.tsx"),
    "utf8"
  );
  assert.match(calSrc, /resolveEventCategoryStyle/);
  assert.match(calSrc, /data-event-category/);
  assert.match(calSrc, /aria-label="Legenda Eventi"/);
  assert.match(calSrc, /Legenda Eventi/);
  assert.match(calSrc, /tda-cal-mobile-month/);
  assert.match(calSrc, /tda-cal-desktop-grid/);
  assert.match(calSrc, /minmax\(min\(100%/);

  const layoutSrc = fs.readFileSync(
    path.join(process.cwd(), "src/app/admin/layout.tsx"),
    "utf8"
  );
  assert.match(layoutSrc, /mobileMenuOpen/);
  assert.match(layoutSrc, /tda-admin-topbar/);
  assert.match(layoutSrc, /tda-admin-sidebar/);
  assert.match(layoutSrc, /tda-admin-main/);

  const cssSrc = fs.readFileSync(
    path.join(process.cwd(), "src/app/globals.css"),
    "utf8"
  );
  assert.match(cssSrc, /max-width:\s*1023px/);
  assert.match(cssSrc, /max-width:\s*767px/);
  assert.match(cssSrc, /\.tda-cal-mobile-month/);
  assert.match(cssSrc, /\.tda-cal-desktop-grid/);
  assert.match(cssSrc, /\.tda-sym-tabs/);
  assert.match(cssSrc, /\.tda-sym-grid-2/);

  const rootLayoutSrc = fs.readFileSync(
    path.join(process.cwd(), "src/app/layout.tsx"),
    "utf8"
  );
  assert.match(rootLayoutSrc, /export const viewport:\s*Viewport/);

  const clientiSrc = fs.readFileSync(
    path.join(process.cwd(), "src/app/admin/clienti/ClientiClient.tsx"),
    "utf8"
  );
  assert.match(clientiSrc, /expandedClientId/);
  assert.match(clientiSrc, /tda-mobile-only/);

  const eventRegiaSrc = fs.readFileSync(
    path.join(process.cwd(), "src/app/admin/eventi/[id]/EventRegiaClient.tsx"),
    "utf8"
  );
  assert.doesNotMatch(eventRegiaSrc, /<main[\s>]/);
  assert.match(eventRegiaSrc, /tda-sym-tabs/);

  const clientPortalSrc = fs.readFileSync(
    path.join(process.cwd(), "src/app/cliente/ClientPortalWrapper.tsx"),
    "utf8"
  );
  assert.match(clientPortalSrc, /tda-portal-header/);
  assert.match(clientPortalSrc, /tda-sym-tabs/);

  const segreteriaSrc = fs.readFileSync(
    path.join(process.cwd(), "src/app/segreteria/SegreteriaClient.tsx"),
    "utf8"
  );
  assert.match(segreteriaSrc, /tda-segreteria-card/);
  assert.match(segreteriaSrc, /tda-sym-tabs/);
});
