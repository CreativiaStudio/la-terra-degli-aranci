/**
 * tests/23_email_ses_and_tracking.test.mjs
 *
 * Collaudo completo dell'infrastruttura email isolata Amazon SES (eu-south-1):
 *  1. Firma AWS SigV4 rigorosa, payload SES v2, HTML brandizzato senza parole bandite
 *  2. Guardia isolamento Demo (`is_demo`): zero chiamate HTTP verso SES, outbox solo locale
 *  3. Idempotenza su `dedupKey`
 *  4. Verifica crittografica reale webhook SNS (RSA-SHA256 / SHA1, TopicArn, SigningCertURL anti-SSRF)
 *  5. Tracking progression (`sent` -> `delivered` -> `opened` -> `clicked` senza regressioni) + auto-suppression su Bounce Permanent / Complaint
 *  6. Isolamento totale da Brevo/Sendinblue in `src/` (Brevo resta solo su WordPress)
 */

import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  backupLocalDatabases,
  restoreLocalDatabases,
  loadModule,
  projectRoot,
} from "./test-helper.mjs";

const emailSes = loadModule("src/lib/emailSes.ts");
const localDb = loadModule("src/lib/localDb.ts");

function walkTsFiles(dir) {
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walkTsFiles(full));
    else if (/\.(ts|tsx|js|jsx|mjs)$/.test(ent.name)) out.push(full);
  }
  return out;
}

test("Suite Email Amazon SES eu-south-1: SigV4, isolamento is_demo, idempotenza, SNS RSA e suppression", async (t) => {
  backupLocalDatabases();

  const prevEnv = {
    TDA_LOCAL_ONLY: process.env.TDA_LOCAL_ONLY,
    AWS_SES_ACCESS_KEY_ID: process.env.AWS_SES_ACCESS_KEY_ID,
    AWS_SES_SECRET_ACCESS_KEY: process.env.AWS_SES_SECRET_ACCESS_KEY,
    AWS_SES_REGION: process.env.AWS_SES_REGION,
    AWS_SES_CONFIGURATION_SET: process.env.AWS_SES_CONFIGURATION_SET,
    AWS_SES_SNS_TOPIC_ARN: process.env.AWS_SES_SNS_TOPIC_ARN,
    TDA_EMAIL_FROM: process.env.TDA_EMAIL_FROM,
    TDA_EMAIL_REPLY_TO: process.env.TDA_EMAIL_REPLY_TO,
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
  };

  process.env.TDA_LOCAL_ONLY = "1";
  process.env.AWS_SES_ACCESS_KEY_ID = "AKIA_TEST_TDA_00000001";
  process.env.AWS_SES_SECRET_ACCESS_KEY = "test_secret_key_tda_ses_0000000000000001";
  process.env.AWS_SES_REGION = "eu-south-1";
  process.env.AWS_SES_CONFIGURATION_SET = "tda-crm-tracking";
  process.env.AWS_SES_SNS_TOPIC_ARN = "arn:aws:sns:eu-south-1:072148779821:tda-crm-ses-events";
  process.env.TDA_EMAIL_FROM = "La Terra degli Aranci <info@laterradegliaranci.it>";
  process.env.TDA_EMAIL_REPLY_TO = "info@laterradegliaranci.it";
  delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;

  // Reset store outbox/suppressions pulito per questo test
  const cleanStore = localDb.getStore();
  cleanStore.email_outbox = [];
  cleanStore.email_suppressions = {};
  localDb.saveStore(cleanStore);

  try {
    await t.test("1. Firma SigV4, payload SES v2 completo e HTML brandizzato privo di parole bandite", async () => {
      const fixedNow = new Date("2026-12-17T12:00:00.000Z");
      const signed = emailSes.signAwsSesRequest({
        accessKeyId: process.env.AWS_SES_ACCESS_KEY_ID,
        secretAccessKey: process.env.AWS_SES_SECRET_ACCESS_KEY,
        region: "eu-south-1",
        service: "ses",
        method: "POST",
        path: "/v2/email/outbound-emails",
        contentType: "application/json",
        body: JSON.stringify({ hello: "world" }),
        now: fixedNow,
      });

      assert.equal(signed.url, "https://email.eu-south-1.amazonaws.com/v2/email/outbound-emails");
      assert.equal(signed.headers["x-amz-date"], "20261217T120000Z");
      assert.equal(signed.headers["content-type"], "application/json");
      assert.ok(
        signed.headers.Authorization.startsWith(
          "AWS4-HMAC-SHA256 Credential=AKIA_TEST_TDA_00000001/20261217/eu-south-1/ses/aws4_request, SignedHeaders=content-type;host;x-amz-date, Signature="
        )
      );

      const html = emailSes.renderBrandedTdaEmailHtml({
        subject: "Conferma Appuntamento — La Terra degli Aranci",
        bodyText:
          "Gentili Mario & Partner,\n\nvi aspettiamo nei nostri giardini: https://ecosistema.laterradegliaranci.it/cliente?id=123&mode=wedding.\n\nA presto!",
        recipientName: "Mario & Partner",
        ctaLabel: "Apri Area Riservata",
        ctaUrl: "https://ecosistema.laterradegliaranci.it/cliente?id=123",
      });
      assert.ok(html.includes("#e58c2c"), "Deve usare arancio ufficiale #e58c2c");
      assert.ok(html.includes("Mario &amp; Partner"), "Deve fare escape HTML su input dinamici");
      assert.ok(
        html.includes('href="https://ecosistema.laterradegliaranci.it/cliente?id=123&amp;mode=wedding"'),
        "Deve auto-linkificare URL nel corpo senza includere il punto finale"
      );
      assert.ok(
        html.includes('href="https://ecosistema.laterradegliaranci.it/cliente?id=123"'),
        "Deve includere il bottone CTA tracciabile"
      );
      assert.equal(
        (html.match(/Gentili Mario &amp; Partner,/g) || []).length,
        1,
        "Non deve duplicare il saluto iniziale se già presente nel testo"
      );
      assert.ok(!/\b(tenuta|banquetting|celiachia|revoca opzione)\b/i.test(html), "Zero parole bandite nell'HTML");

      const calls = [];
      const mockFetch = async (url, init) => {
        calls.push({ url, init, body: JSON.parse(init.body) });
        return new Response(JSON.stringify({ MessageId: "ses-msg-001" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      };

      const res = await emailSes.sendSesEmail({
        to: "marco.ferri@example.com",
        subject: "Promemoria Appuntamento TDA",
        text: "Vi aspettiamo domani alle 16:00.",
        recipientName: "Marco",
        templateKey: "coccola_conferma_visita",
        quoteId: "quote-real-001",
        clientId: "client-real-001",
        dedupKey: "visit:quote-real-001:2026-12-17",
        fetchImpl: mockFetch,
      });

      assert.equal(res.success, true);
      assert.equal(res.messageId, "ses-msg-001");
      assert.equal(calls.length, 1);
      assert.equal(calls[0].body.FromEmailAddress, "La Terra degli Aranci <info@laterradegliaranci.it>");
      assert.deepEqual(calls[0].body.ReplyToAddresses, ["info@laterradegliaranci.it"]);
      assert.equal(calls[0].body.ConfigurationSetName, "tda-crm-tracking");
      assert.ok(calls[0].body.EmailTags.some((tag) => tag.Name === "tenant" && tag.Value === "la_terra_degli_aranci"));

      // 2. Idempotenza su dedupKey: secondo invio non deve chiamare fetch
      const dupRes = await emailSes.sendSesEmail({
        to: "marco.ferri@example.com",
        subject: "Promemoria Appuntamento TDA",
        text: "Vi aspettiamo domani alle 16:00.",
        templateKey: "coccola_conferma_visita",
        quoteId: "quote-real-001",
        dedupKey: "visit:quote-real-001:2026-12-17",
        fetchImpl: mockFetch,
      });
      assert.equal(dupRes.success, true);
      assert.equal(dupRes.deduplicated, true);
      assert.equal(calls.length, 1, "Idempotenza: nessuna seconda chiamata HTTP SES");
    });

    await t.test("2. Guardia isolamento Demo (is_demo): zero chiamate SES reali e log simulato solo locale", async () => {
      let outboundCalls = 0;
      const failIfCalledFetch = async () => {
        outboundCalls += 1;
        throw new Error("Non deve mai chiamare AWS SES per record is_demo!");
      };

      const demoRes = await emailSes.sendSesEmail({
        to: "demo.sposi@laterradegliaranci.it",
        subject: "Benvenuti [DEMO]",
        text: "Messaggio di simulazione Role Play",
        templateKey: "coccola_conferma_visita",
        quoteId: "quote-demo-w-1",
        isDemo: true,
        fetchImpl: failIfCalledFetch,
      });

      assert.equal(demoRes.success, true);
      assert.equal(demoRes.simulatedDemo, true);
      assert.equal(outboundCalls, 0);
      assert.equal(demoRes.entry?.status, "simulated_demo");
      assert.equal(demoRes.entry?.is_demo, true);

      const nonDemoOnly = await emailSes.getEmailOutboxRecords({ includeDemo: false });
      assert.equal(nonDemoOnly.some((r) => r.quoteId === "quote-demo-w-1"), false);
    });

    await t.test("3. Verifica crittografica webhook SNS (RSA-SHA256 valid vs manomesso / TopicArn / SSRF CertURL)", async () => {
      const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", {
        modulusLength: 2048,
        publicKeyEncoding: { type: "spki", format: "pem" },
        privateKeyEncoding: { type: "pkcs8", format: "pem" },
      });

      const validCertUrl =
        "https://sns.eu-south-1.amazonaws.com/SimpleNotificationService-1234567890abcdef.pem";
      const topicArn = "arn:aws:sns:eu-south-1:072148779821:tda-crm-ses-events";

      const signNotification = (env) => {
        const keys = ["Message", "MessageId", "Subject", "Timestamp", "TopicArn", "Type"];
        let canon = "";
        for (const k of keys) {
          if (k === "Subject" && env.Subject === undefined) continue;
          canon += `${k}\n${String(env[k])}\n`;
        }
        const s = crypto.createSign("RSA-SHA256");
        s.update(canon, "utf8");
        s.end();
        return s.sign(privateKey, "base64");
      };

      const notifBase = {
        Type: "Notification",
        MessageId: "sns-id-1",
        TopicArn: topicArn,
        Message: JSON.stringify({ eventType: "Delivery", mail: { messageId: "ses-msg-001" } }),
        Timestamp: "2026-12-17T12:05:00.000Z",
        SignatureVersion: "2",
        SigningCertURL: validCertUrl,
      };
      notifBase.Signature = signNotification(notifBase);

      const certFetcher = async (url) => {
        assert.equal(url, validCertUrl);
        return publicKey;
      };

      const okRes = await emailSes.verifyAndParseSnsEnvelope(JSON.stringify(notifBase), {
        expectedTopicArn: topicArn,
        certFetcher,
      });
      assert.equal(okRes.valid, true);
      assert.equal(okRes.type, "Notification");

      // Firma valida su SubscriptionConfirmation
      const subEnv = {
        Type: "SubscriptionConfirmation",
        MessageId: "sns-sub-1",
        TopicArn: topicArn,
        Token: "tok-abc-123",
        SubscribeURL: "https://sns.eu-south-1.amazonaws.com/?Action=ConfirmSubscription&Token=tok-abc-123",
        Message: "You have chosen to subscribe to the topic.",
        Timestamp: "2026-12-17T12:01:00.000Z",
        SignatureVersion: "2",
        SigningCertURL: validCertUrl,
      };
      const subCanon = ["Message", "MessageId", "SubscribeURL", "Timestamp", "Token", "TopicArn", "Type"]
        .map((k) => `${k}\n${subEnv[k]}\n`)
        .join("");
      const subSigner = crypto.createSign("RSA-SHA256");
      subSigner.update(subCanon, "utf8");
      subSigner.end();
      subEnv.Signature = subSigner.sign(privateKey, "base64");

      const okSub = await emailSes.verifyAndParseSnsEnvelope(JSON.stringify(subEnv), {
        expectedTopicArn: topicArn,
        certFetcher,
      });
      assert.equal(okSub.valid, true);
      assert.equal(okSub.type, "SubscriptionConfirmation");

      // Adversarial 1: Message alterato -> rifiutato
      const tampered = { ...notifBase, Message: JSON.stringify({ eventType: "Bounce" }) };
      const resTampered = await emailSes.verifyAndParseSnsEnvelope(JSON.stringify(tampered), {
        expectedTopicArn: topicArn,
        certFetcher,
      });
      assert.equal(resTampered.valid, false);
      assert.equal(resTampered.reason, "signature_verification_failed");

      // Adversarial 2: TopicArn diverso -> rifiutato
      const wrongTopic = { ...notifBase, TopicArn: "arn:aws:sns:eu-south-1:999999999999:attacker" };
      const resTopic = await emailSes.verifyAndParseSnsEnvelope(JSON.stringify(wrongTopic), {
        expectedTopicArn: topicArn,
        certFetcher,
      });
      assert.equal(resTopic.valid, false);
      assert.equal(resTopic.reason, "topic_arn_mismatch");

      // Adversarial 3: SigningCertURL SSRF esterno -> rifiutato prima di fetch
      const ssrfEnv = { ...notifBase, SigningCertURL: "https://evil.attacker.com/sns.pem" };
      const resSsrf = await emailSes.verifyAndParseSnsEnvelope(JSON.stringify(ssrfEnv), {
        expectedTopicArn: topicArn,
        certFetcher: async () => {
          throw new Error("SSRF: non deve fare fetch su SigningCertURL non AWS!");
        },
      });
      assert.equal(resSsrf.valid, false);
      assert.equal(resSsrf.reason, "invalid_signing_cert_url");
    });

    await t.test("4. Avanzamento tracking (Delivery -> Open -> Click senza downgrade) e suppression automatica su Bounce", async () => {
      await emailSes.applySesTrackingEvent({
        eventType: "Delivery",
        mail: { messageId: "ses-msg-001", timestamp: "2026-12-17T12:01:00.000Z" },
        delivery: { timestamp: "2026-12-17T12:01:05.000Z" },
      });
      await emailSes.applySesTrackingEvent({
        eventType: "Open",
        mail: { messageId: "ses-msg-001" },
        open: { timestamp: "2026-12-17T12:02:00.000Z" },
      });
      await emailSes.applySesTrackingEvent({
        eventType: "Click",
        mail: { messageId: "ses-msg-001" },
        click: {
          timestamp: "2026-12-17T12:03:00.000Z",
          link: "https://ecosistema.laterradegliaranci.it/cliente?id=123",
        },
      });
      // Evento Delivery ritardato dopo Click: non deve retrocedere status da clicked a delivered!
      await emailSes.applySesTrackingEvent({
        eventType: "Delivery",
        mail: { messageId: "ses-msg-001" },
        delivery: { timestamp: "2026-12-17T12:03:10.000Z" },
      });

      const outbox = await emailSes.getEmailOutboxRecords({ includeDemo: true });
      const tracked = outbox.find((r) => r.messageId === "ses-msg-001");
      assert.ok(tracked);
      assert.equal(tracked.status, "clicked");
      assert.equal(tracked.openCount, 1);
      assert.equal(tracked.clickCount, 1);
      assert.equal(
        tracked.lastClickedUrl,
        "https://ecosistema.laterradegliaranci.it/cliente?id=123"
      );
      assert.ok(tracked.deliveredAt);

      const clientTracked = await emailSes.getEmailTrackingForClient({
        clientId: "client-real-001",
        quoteIds: ["quote-real-001"],
        emails: ["MARCO.FERRI@EXAMPLE.COM"],
      });
      assert.ok(clientTracked.some((r) => r.messageId === "ses-msg-001"));
      const otherClientTracked = await emailSes.getEmailTrackingForClient({
        clientId: "altro-cliente-999",
        quoteIds: ["altra-quote-999"],
        emails: ["nessuno@example.com"],
      });
      assert.equal(otherClientTracked.length, 0);

      // Bounce permanente su indirizzo reale -> suppression automatica
      const bounceRes = await emailSes.applySesTrackingEvent({
        eventType: "Bounce",
        mail: { messageId: "ses-msg-001", destination: ["rimbalzata@example.com"] },
        bounce: {
          bounceType: "Permanent",
          bounceSubType: "General",
          bouncedRecipients: [{ emailAddress: "rimbalzata@example.com" }],
          timestamp: "2026-12-17T12:04:00.000Z",
        },
      });
      assert.equal(bounceRes.suppressedAdded, true);

      let calledAfterBounce = 0;
      const blockedRes = await emailSes.sendSesEmail({
        to: "rimbalzata@example.com",
        subject: "Tentativo post-bounce",
        text: "Non deve partire",
        templateKey: "test",
        fetchImpl: async () => {
          calledAfterBounce += 1;
          return new Response("{}", { status: 200 });
        },
      });
      assert.equal(blockedRes.success, false);
      assert.equal(blockedRes.suppressed, true);
      assert.equal(calledAfterBounce, 0);
    });

    await t.test("5. Verifica statica isolamento totale da Brevo/Sendinblue in src/", () => {
      const files = walkTsFiles(path.join(projectRoot, "src"));
      for (const f of files) {
        const content = fs.readFileSync(f, "utf8");
        assert.ok(
          !/api\.brevo\.com|api\.sendinblue\.com|@getbrevo|sib-api-v3-sdk/i.test(content),
          `Nessuna chiamata Brevo/Sendinblue ammessa nel gestionale (${path.relative(projectRoot, f)})`
        );
      }

      const webhookSrc = fs.readFileSync(
        path.join(projectRoot, "src/app/api/webhooks/ses/route.ts"),
        "utf8"
      );
      assert.ok(webhookSrc.includes("verifyAndParseSnsEnvelope"));
      assert.ok(webhookSrc.includes("timingSafeEqual"));

      const regiaActionsSrc = fs.readFileSync(
        path.join(projectRoot, "src/app/admin/eventi/[id]/actions.ts"),
        "utf8"
      );
      assert.ok(regiaActionsSrc.includes("sendCoccolaEmailSesAction"));
      assert.ok(regiaActionsSrc.includes("assertAdminRole"));

      const previewPanelSrc = fs.readFileSync(
        path.join(projectRoot, "src/components/admin/EmailComposerPreviewPanel.tsx"),
        "utf8"
      );
      assert.ok(previewPanelSrc.includes("Desktop (600px)"));
      assert.ok(previewPanelSrc.includes("Mobile (360px)"));
      assert.ok(previewPanelSrc.includes('sandbox=""'));

      const clientePageSrc = fs.readFileSync(
        path.join(projectRoot, "src/app/admin/clienti/[id]/page.tsx"),
        "utf8"
      );
      assert.ok(clientePageSrc.includes("getEmailTrackingForClient"));
      assert.ok(clientePageSrc.includes("initialEmailRecords"));

      const clienteClientSrc = fs.readFileSync(
        path.join(projectRoot, "src/app/admin/clienti/[id]/ClienteDettaglioClient.tsx"),
        "utf8"
      );
      assert.ok(clienteClientSrc.includes("EmailComposerPreviewPanel"));
      assert.ok(clienteClientSrc.includes("Notifiche & Email"));

      const regiaClientSrc = fs.readFileSync(
        path.join(projectRoot, "src/app/admin/eventi/[id]/EventRegiaClient.tsx"),
        "utf8"
      );
      assert.ok(regiaClientSrc.includes("EmailComposerPreviewPanel"));
      assert.ok(regiaClientSrc.includes("initialEmailRecords"));
    });
  } finally {
    restoreLocalDatabases();
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});
