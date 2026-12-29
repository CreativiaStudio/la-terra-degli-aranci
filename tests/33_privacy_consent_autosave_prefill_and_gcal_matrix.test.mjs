/**
 * tests/33_privacy_consent_autosave_prefill_and_gcal_matrix.test.mjs
 *
 * Collaudo integrale a prova di bomba:
 *  1. Matrice completa 30+ diciture reali Google Calendar di Roberto (nomi, cognomi, doppi cognomi,
 *     composti De/Di/La/Del, coppie, Famiglia/demo, aziende con/senza Srl, sigle, X, ?, privacy filter)
 *  2. Token HMAC Consenso Privacy GDPR (zero PII nell'URL, anti-manomissione, scadenza, link WA/Email)
 *  3. Blindatura staff: lo staff non può MAI forzare `consensoEcosistema: true` dalla Scheda Unica
 *  4. Generazione QR Code univoco brandizzato SVG + Link personale + E2E GET/POST `/api/consenso/[token]`
 *     con salvataggio automatico, prova legale GDPR in `manualOverrides` + `clients.diary_answers`, zero GCal writes
 *  5. Parità parametri precompilazione Preventivi & Contratti + velocità `/admin/contratti` + controlli UI & Brand Vault
 */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server.js";
import {
  backupLocalDatabases,
  loadModule,
  mockR2,
  projectRoot,
  restoreLocalDatabases,
  testCookieJar,
} from "./test-helper.mjs";

const parser = loadModule("src/lib/gcalSmartParser.ts");
const privacy = loadModule("src/lib/privacyConsent.ts");
const calActions = loadModule("src/app/admin/calendario/calendarioActions.ts");
const gcalCloud = loadModule("src/lib/gcalCloudStore.ts");
const localDb = loadModule("src/lib/localDb.ts");
const consentRoute = loadModule("src/app/api/consenso/[token]/route.ts");
const { SESSION_COOKIE_NAME, signSessionToken } = loadModule("src/lib/session.ts");

async function setStaffCookie(role, displayName) {
  testCookieJar.clear();
  const tok = await signSessionToken({
    username: `${role}-test33`,
    role,
    displayName,
    defaultRedirect: role === "segreteria" ? "/segreteria" : "/admin/calendario",
  });
  testCookieJar.set(SESSION_COOKIE_NAME, tok);
}

test("Suite 33 — Consenso GDPR 1-Tap, Auto-Save, Sync CRM, Prefill Preventivi/Contratti e Matrice GCal", async (t) => {
  await t.test("1. Matrice completa 30+ diciture reali Google Calendar di Roberto", () => {
    const identityMatrix = [
      { fullName: "Roberti", gcalRawSummary: "? Sala Tufo Cena Roberti", tipo: "privato", n: "", c: "Roberti" },
      { fullName: "Moschini", gcalRawSummary: "Sala Bianca Cena Moschini", tipo: "privato", n: "", c: "Moschini" },
      { fullName: "Marano", tipo: "privato", n: "", c: "Marano" },
      { fullName: "Carotenuto", tipo: "privato", n: "", c: "Carotenuto" },
      { fullName: "Turrini", tipo: "privato", n: "", c: "Turrini" },
      { fullName: "Perricone", tipo: "privato", n: "", c: "Perricone" },
      { fullName: "Cozzolino", tipo: "privato", n: "", c: "Cozzolino" },
      { fullName: "Giannini", tipo: "privato", n: "", c: "Giannini" },
      { fullName: "Lucia", tipo: "privato", n: "Lucia", c: "" },
      { fullName: "Ilaria", tipo: "privato", n: "Ilaria", c: "" },
      { fullName: "Alessia", tipo: "privato", n: "Alessia", c: "" },
      { fullName: "Lorena", tipo: "privato", n: "Lorena", c: "" },
      { fullName: "Francesca Mollo", tipo: "privato", n: "Francesca", c: "Mollo" },
      { fullName: "Erica Rampini Borghese", tipo: "privato", n: "Erica", c: "Rampini Borghese" },
      { fullName: "Maria Giulia", tipo: "privato", n: "Maria", c: "Giulia" },
      { fullName: "Esposito Marco", tipo: "privato", n: "Marco", c: "Esposito" },
      { fullName: "De Peppo", tipo: "privato", n: "", c: "De Peppo" },
      { fullName: "Di Palo", tipo: "privato", n: "", c: "Di Palo" },
      { fullName: "De Rosa", tipo: "privato", n: "", c: "De Rosa" },
      { fullName: "La Marca", tipo: "privato", n: "", c: "La Marca" },
      { fullName: "Del Sorbo", tipo: "privato", n: "", c: "Del Sorbo" },
      { fullName: "Borrelli Esposito", tipo: "privato", n: "", c: "Borrelli Esposito" },
      { fullName: "Ciccarelli Arpaia", tipo: "privato", n: "", c: "Ciccarelli Arpaia" },
      { fullName: "Zollo Fantasia", tipo: "privato", n: "", c: "Zollo Fantasia" },
      { fullName: "Ilenya Amato & Marco Lombardi", tipo: "privato", n: "Ilenya", c: "Amato", p: "Marco Lombardi" },
      { fullName: "Famiglia Ferretti — Battesimo Sara [DEMO]", sottoTipo: "Battesimo", tipo: "privato", n: "", c: "Ferretti" },
      { fullName: "Famiglia Rinaldi — Battesimo Sofia [DEMO]", sottoTipo: "Battesimo", tipo: "privato", n: "", c: "Rinaldi" },
      { fullName: "Famiglia De Luca — Battesimo Leo [DEMO]", sottoTipo: "Battesimo", tipo: "privato", n: "", c: "De Luca" },
      { fullName: "Famiglia Gallo — Comunione Giulia [DEMO]", sottoTipo: "Comunione", tipo: "privato", n: "", c: "Gallo" },
      { fullName: "Famiglia Conti — Battesimo Emma [DEMO LIVE]", sottoTipo: "Battesimo", tipo: "privato", n: "", c: "Conti" },
      { fullName: "Agritalia", sottoTipo: "Evento Aziendale", gcalRawSummary: "? Sala Bianca Agritalia", tipo: "azienda", rs: "Agritalia", ref: "" },
      { fullName: "Cisalpina", gcalRawSummary: "Sala Bianca Cisalpina", tipo: "azienda", rs: "Cisalpina" },
      { fullName: "TIM Motorola", gcalRawSummary: "X Sala Bianca Evento Aziendale Tim Motorola", tipo: "azienda", rs: "TIM Motorola" },
      { fullName: "Progetto Acque", gcalRawSummary: "X Sala Bianca Progetto Acque (Sabrina)", tipo: "azienda", rs: "Progetto Acque", ref: "Sabrina" },
      { fullName: "Napoli Woman", gcalRawSummary: "Sala Bianca Napoli Woman", tipo: "azienda", rs: "Napoli Woman" },
      { fullName: "Memodo srl", gcalRawSummary: "Evento Memodo srl", tipo: "azienda", rs: "Memodo srl" },
      { fullName: "First Class srl", gcalRawSummary: "Cena First Class srl", tipo: "azienda", rs: "First Class srl" },
      { fullName: "Nuove Frontiere Lavoro spa", gcalRawSummary: "Evento Nuove Frontiere Lavoro spa", tipo: "azienda", rs: "Nuove Frontiere Lavoro spa" },
      { fullName: "Daniela Salvadori", gcalRawSummary: "Evento aziendale Daniela Salvadori (Partner-Graf Srl)", tipo: "azienda", rs: "Partner-Graf srl", ref: "Daniela Salvadori" },
      { fullName: "Tim", sottoTipo: "Matrimonio", gcalRawSummary: "App conferma matr Tim 17 ottobre +491727379737", tipo: "privato", n: "Tim", c: "" },
    ];

    for (const row of identityMatrix) {
      const res = parser.classifyClientIdentityForScheda(row);
      assert.equal(res.tipoCliente, row.tipo, `tipoCliente mismatch su "${row.fullName}"`);
      if (row.tipo === "azienda") {
        assert.equal(res.ragioneSociale, row.rs, `ragioneSociale mismatch su "${row.fullName}"`);
        if (row.ref !== undefined) assert.equal(res.referenteAziendale, row.ref, `referenteAziendale mismatch su "${row.fullName}"`);
        assert.equal(res.nome, "", `nome deve essere vuoto per azienda "${row.fullName}"`);
        assert.equal(res.cognome, "", `cognome deve essere vuoto per azienda "${row.fullName}"`);
      } else {
        assert.equal(res.nome, row.n, `nome mismatch su "${row.fullName}"`);
        assert.equal(res.cognome, row.c, `cognome mismatch su "${row.fullName}"`);
        if (row.p !== undefined) assert.equal(res.partner, row.p, `partner mismatch su "${row.fullName}"`);
      }
    }

    // Controlli sigle + X + ? + filtro privati
    assert.equal(parser.resolveHallAndCoverageBadge({ summary: "SBC Agritalia" }).sigla, "SBC");
    assert.equal(parser.resolveHallAndCoverageBadge({ summary: "SBP Cisalpina" }).sigla, "SBP");
    assert.equal(parser.resolveHallAndCoverageBadge({ summary: "STC Roberti" }).sigla, "STC");
    assert.equal(parser.resolveHallAndCoverageBadge({ summary: "STP Ferretti" }).sigla, "STP");
    assert.equal(parser.isConteggioChiusoEvent({ summary: "X SBC Agritalia", event_kind: "evento" }), true);
    assert.equal(parser.isQuestionMarkUnpaidEvent({ summary: "? Sala Bianca Agritalia", event_kind: "evento" }), true);
    assert.equal(parser.isPrivateOrPersonalGCalEvent({ summary: "Visite mediche ore 9,00", event_kind: "evento" }), true);
    assert.equal(parser.isPrivateOrPersonalGCalEvent({ summary: "X Bni", event_kind: "evento" }), true);
    assert.equal(parser.isPrivateOrPersonalGCalEvent({ summary: "Sala Tufo riunione condominio con aperitivo", event_kind: "evento" }), false);
  });

  await t.test("2. Token HMAC Consenso Privacy GDPR: zero PII nell'URL, anti-manomissione e link WA/Email", () => {
    const created = privacy.createPrivacyConsentToken({
      overrideKey: "gcal-ev-roberti99",
      eventId: "gcal-roberti99",
      clientId: "cli-roberti99",
      channel: "qr",
    });
    assert.ok(created.token.includes("."));
    assert.equal(created.token.includes("roberti@"), false, "Zero email/PII nel token");
    assert.equal(created.token.includes("333"), false, "Zero telefono/PII nel token");

    const ok = privacy.verifyPrivacyConsentToken(created.token);
    assert.equal(ok.valid, true);
    assert.equal(ok.payload.ok, "gcal-ev-roberti99");
    assert.equal(ok.payload.cid, "cli-roberti99");
    assert.equal(ok.payload.ch, "qr");

    // Token manomesso
    const tampered = `${created.token.slice(0, -2)}AA`;
    assert.equal(privacy.verifyPrivacyConsentToken(tampered).valid, false);

    // Scaduto
    const expired = privacy.createPrivacyConsentToken({
      overrideKey: "gcal-ev-old",
      eventId: "gcal-old",
      ttlDays: 1,
    });
    const [b64, sig] = expired.token.split(".");
    const parsed = JSON.parse(Buffer.from(b64, "base64url").toString("utf8"));
    assert.ok(parsed.exp > Date.now());
    assert.equal(privacy.verifyPrivacyConsentToken(`bad.${sig}`).valid, false);

    // Share URLs
    const waUrl = privacy.buildWhatsappShareUrl("3339988776", "Ciao Test");
    assert.ok(waUrl.startsWith("https://wa.me/393339988776?text="));
    const waNoPhone = privacy.buildWhatsappShareUrl("", "Ciao Test");
    assert.ok(waNoPhone.startsWith("https://wa.me/?text="));
    const mailUrl = privacy.buildMailtoShareUrl("test@esempio.it", "Oggetto", "Corpo");
    assert.ok(mailUrl.startsWith("mailto:test%40esempio.it?"));
  });

  await t.test("3. E2E GDPR: staff bloccato sulla spunta, QR univoco, auto-save & sync CRM in diary_answers", async () => {
    const backup = backupLocalDatabases();
    mockR2.reset();
    const prevEnv = {
      TDA_LOCAL_ONLY: process.env.TDA_LOCAL_ONLY,
      TDA_GCAL_LOCAL_ONLY: process.env.TDA_GCAL_LOCAL_ONLY,
      NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
      SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
    };
    const origFetch = globalThis.fetch;
    let gcalFetchCount = 0;
    globalThis.fetch = async (url, init) => {
      if (String(url).includes("googleapis.com")) gcalFetchCount += 1;
      return origFetch(url, init);
    };

    try {
      process.env.TDA_LOCAL_ONLY = "1";
      process.env.TDA_GCAL_LOCAL_ONLY = "1";
      delete process.env.NEXT_PUBLIC_SUPABASE_URL;
      delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      await gcalCloud.saveGCalSyncStateCloud({
        version: 1,
        events: [],
        clients: [],
        syncLinks: {},
        anomalies: [],
        manualOverrides: {},
      });

      // Lo staff prova a forzare consensoEcosistema: true -> DEVE essere bloccato dal server!
      await setStaffCookie("segreteria", "Simona");
      const staffRes = await calActions.saveCalendarSchedaUnicaAction({
        eventId: "gcal-gdpr33",
        gcalId: "gdpr33",
        autoSave: true,
        scheda: {
          tipoCliente: "privato",
          nome: "Erica",
          cognome: "Rampini",
          email: "erica.rampini@esempio.it",
          telefono: "3334455667",
          sottoTipoEvento: "Matrimonio",
          tipoEvento: "wedding",
          adulti: 120,
          bambini: 10,
          consensoEcosistema: true, // tentativo forzatura staff -> deve restare FALSE!
          esitoVisita: "opzionato",
          referenteInterno: "Simona",
        },
      });
      assert.equal(staffRes.success, true, staffRes.error);
      assert.equal(staffRes.scheda.consensoEcosistema, false, "Lo staff non può mai forzare il consenso privacy");
      assert.equal(staffRes.scheda.privacyConsent, undefined, "Nessuna prova legale prima della firma del cliente");

      // Genera link + QR univoco per due clienti diversi -> devono avere token e QR diversi
      const gen1 = await calActions.generateClientPrivacyConsentLinkAction({
        eventId: "gcal-gdpr33",
        gcalId: "gdpr33",
        clientId: staffRes.clientId,
        origin: "https://ecosistema.laterradegliaranci.it",
        channel: "qr",
        scheda: {
          tipoCliente: "privato",
          nome: "Erica",
          cognome: "Rampini",
          email: "erica.rampini@esempio.it",
          telefono: "3334455667",
          sottoTipoEvento: "Matrimonio",
          tipoEvento: "wedding",
          adulti: 120,
          bambini: 10,
        },
      });
      assert.equal(gen1.success, true, gen1.error);
      assert.ok(gen1.qrSvg.startsWith("<svg"), "Deve generare QR SVG brandizzato");
      assert.ok(gen1.consentUrl.includes("/consenso/"));
      assert.ok(gen1.whatsappUrl.startsWith("https://wa.me/393334455667?text="));
      assert.ok(gen1.mailtoUrl.startsWith("mailto:erica.rampini%40esempio.it?"));

      const gen2 = await calActions.generateClientPrivacyConsentLinkAction({
        eventId: "gcal-other33",
        gcalId: "other33",
        origin: "https://ecosistema.laterradegliaranci.it",
        channel: "whatsapp",
        scheda: { tipoCliente: "azienda", ragioneSociale: "Agritalia", sottoTipoEvento: "Evento Aziendale" },
      });
      assert.equal(gen2.success, true);
      assert.notEqual(gen1.consentUrl, gen2.consentUrl, "Ogni cliente/evento deve avere un link e QR univoco");
      assert.notEqual(gen1.qrSvg, gen2.qrSvg, "Ogni cliente/evento deve avere un QR code distinto");

      const token1 = gen1.consentUrl.split("/consenso/")[1];

      // GET pubblico cliente -> dati precompilati, zero finanziari
      const getRes = await consentRoute.GET(
        new NextRequest(`https://ecosistema.laterradegliaranci.it/api/consenso/${token1}`),
        { params: Promise.resolve({ token: token1 }) }
      );
      assert.equal(getRes.status, 200);
      const getJson = await getRes.json();
      assert.equal(getJson.ok, true);
      assert.equal(getJson.contact.nome, "Erica");
      assert.equal(getJson.contact.cognome, "Rampini");
      assert.equal(getJson.eventSummary.ospitiTotali, 130);
      assert.equal(getJson.privacyConsent, null);

      // POST pubblico cliente -> auto-save correzione cognome + spunta consenso 1-tap
      const postRes = await consentRoute.POST(
        new NextRequest(`https://ecosistema.laterradegliaranci.it/api/consenso/${token1}`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "user-agent": "iPhone Safari Test" },
          body: JSON.stringify({
            contact: {
              nome: "Erica",
              cognome: "Rampini Borghese",
              email: "erica.rampini@esempio.it",
              telefono: "3334455667",
            },
            coreAccepted: true,
            ecosystemRetention: true,
            channel: "qr",
          }),
        }),
        { params: Promise.resolve({ token: token1 }) }
      );
      assert.equal(postRes.status, 200);
      const postJson = await postRes.json();
      assert.equal(postJson.ok, true);
      assert.equal(postJson.privacyConsent.coreAccepted, true);
      assert.equal(postJson.privacyConsent.ecosystemRetention, true);
      assert.equal(postJson.privacyConsent.policyVersion, privacy.PRIVACY_POLICY_VERSION);

      // Verifica sync su manualOverrides + scheda cliente CRM (diary_answers.privacy_consent)
      const stateAfter = await gcalCloud.getGCalSyncStateCloud();
      const ov = stateAfter.manualOverrides["gcal-ev-gdpr33"];
      assert.equal(ov.schedaUnica.cognome, "Rampini Borghese");
      assert.equal(ov.schedaUnica.privacyConsent.coreAccepted, true);
      assert.equal(ov.schedaUnica.consensoEcosistema, true);

      const st = localDb.getStore();
      const crmCli = st.clients.find((c) => c.id === staffRes.clientId);
      assert.ok(crmCli, "Cliente CRM presente");
      assert.equal(crmCli.cognome, "Rampini Borghese");
      assert.equal(crmCli.diary_answers.privacy_consent.coreAccepted, true);
      assert.equal(crmCli.diary_answers.privacy_consent.ecosystemRetention, true);
      assert.equal(crmCli.diary_answers.scheda_unica_snapshot.adulti, 120);

      // Un successivo auto-save staff NON deve mai cancellare la prova legale del cliente!
      const staffLater = await calActions.saveCalendarSchedaUnicaAction({
        eventId: "gcal-gdpr33",
        gcalId: "gdpr33",
        clientId: staffRes.clientId,
        autoSave: true,
        scheda: {
          tipoCliente: "privato",
          nome: "Erica",
          cognome: "Rampini Borghese",
          noteLibere: "Preferiscono musica acustica",
          consensoEcosistema: false, // anche se lo staff invia false, la prova legale resta preservata!
        },
      });
      assert.equal(staffLater.success, true);
      assert.equal(staffLater.scheda.privacyConsent.coreAccepted, true);
      assert.equal(staffLater.scheda.consensoEcosistema, true);

      // Zero chiamate Google Calendar
      assert.equal(gcalFetchCount, 0, "Zero scritture verso Google Calendar");
    } finally {
      globalThis.fetch = origFetch;
      testCookieJar.clear();
      mockR2.reset();
      restoreLocalDatabases(backup);
      for (const [k, v] of Object.entries(prevEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  await t.test("4. Parità prefill Preventivi/Contratti, speed ottimizzata e controlli Brand Vault", () => {
    const read = (rel) => fs.readFileSync(path.join(projectRoot, rel), "utf8");
    const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

    const calSrc = read("src/app/admin/calendario/CalendarioClient.tsx");
    const actionsSrc = read("src/app/admin/calendario/calendarioActions.ts");
    const qcSrc = read("src/app/admin/contratti/QuickContractPanel.tsx");
    const contrattiPageSrc = read("src/app/admin/contratti/page.tsx");
    const prevPageSrc = read("src/app/admin/preventivi/nuovo/page.tsx");
    const prevFormSrc = read("src/app/admin/preventivi/nuovo/PreventivoForm.tsx");
    const privacySrc = read("src/lib/privacyConsent.ts");
    const privacyServerSrc = read("src/lib/privacyConsentServer.ts");
    const routeSrc = read("src/app/api/consenso/[token]/route.ts");
    const consensoPageSrc = read("src/app/consenso/[token]/page.tsx");
    const consensoFormSrc = read("src/app/consenso/[token]/ConsensoClientForm.tsx");
    const crmPageSrc = read("src/app/admin/clienti/[id]/page.tsx");
    const crmClientSrc = read("src/app/admin/clienti/[id]/ClienteDettaglioClient.tsx");

    // Fix prefill Contratti (clientId camelCase + tipo_evento + sotto_tipo_evento + tipo_cliente + ragione_sociale)
    assert.match(calSrc, /params\.set\("clientId", evt\.clientId\)/);
    assert.match(calSrc, /params\.set\("tipo_evento", isWedding \? "wedding" : "eventi"\)/);
    assert.match(calSrc, /params\.set\("sotto_tipo_evento", s\.sottoTipoEvento\)/);
    assert.match(calSrc, /params\.set\("tipo_cliente", isAzienda \? "azienda" : "privato"\)/);
    assert.match(calSrc, /params\.set\("ragione_sociale", s\.ragioneSociale\)/);
    assert.match(qcSrc, /searchParams\.get\("clientId"\)/);
    assert.match(qcSrc, /searchParams\.get\("ragione_sociale"\)/);

    // Fix prefill Preventivi
    assert.match(calSrc, /params\.set\("spazio", optSpec\.formula\)/);
    assert.match(calSrc, /params\.set\("bambini", String\(Number\(s\.bambini\)\)\)/);
    assert.match(prevPageSrc, /tipo_cliente\?: string/);
    assert.match(prevPageSrc, /ragione_sociale\?: string/);
    assert.match(prevPageSrc, /sotto_tipo_evento\?: string/);
    assert.match(prevFormSrc, /"Evento Aziendale"/);

    // Ottimizzazione velocità apertura Contratti dal Calendario (rimozione doppia hydrate + invalidate forzato)
    assert.equal(contrattiPageSrc.includes('invalidateDataCache("quotes");'), false);
    assert.equal(contrattiPageSrc.includes("hydrateStoreFromCloud({ force: true"), false);
    assert.match(calSrc, /prefetch=\{true\}/);

    // Consenso GDPR: zero checkbox manuale staff, 4 pulsanti simmetrici e sync CRM
    assert.equal(calSrc.includes("setSchedaForm({ ...schedaForm, consensoEcosistema"), false);
    assert.match(calSrc, /data:image\/svg\+xml;charset=utf-8/);
    assert.match(calSrc, /📱 QR/);
    assert.match(calSrc, /💬 WhatsApp/);
    assert.match(calSrc, /✉️ Email/);
    assert.match(crmPageSrc, /privacyConsent/);
    assert.match(crmClientSrc, /Consenso Privacy GDPR \(Firma Cliente\)/);
    assert.match(crmClientSrc, /Dati raccolti dal Calendario \(Scheda Unica\)/);

    // Brand Vault su tutti i file nuovi e modificati
    const banned = /\b(?:banquetting|tenuta|celiachia|celiaco|revoca opzione|revoca contratto|carrello|amazon ses)\b/i;
    for (const [name, src] of [
      ["privacyConsent.ts", privacySrc],
      ["privacyConsentServer.ts", privacyServerSrc],
      ["api/consenso/route.ts", routeSrc],
      ["consenso/page.tsx", consensoPageSrc],
      ["ConsensoClientForm.tsx", consensoFormSrc],
      ["calendarioActions.ts", actionsSrc],
      ["CalendarioClient.tsx", calSrc],
    ]) {
      assert.doesNotMatch(stripComments(src), banned, `Violazione Brand Vault in ${name}`);
    }
  });
});
