import test from "node:test";
import assert from "node:assert/strict";
import {
  buildTrackedDestinationUrl,
  CONCERTO_FINE_ANNO_2026_EVENTBRITE_URL,
  CONCERTO_FINE_ANNO_2026_HERO_URL,
  CONCERTO_FINE_ANNO_2026_PRESET,
  renderEventCampaignEmailHtml,
  renderEventCampaignPlainText,
} from "../src/lib/emailCampaignTemplate.ts";

test("buildTrackedDestinationUrl preserves aff param and adds UTM tracking safely", () => {
  const tracked = buildTrackedDestinationUrl(
    CONCERTO_FINE_ANNO_2026_EVENTBRITE_URL,
    "gran-concerto-fine-anno-2026"
  );
  assert.ok(tracked.includes("aff=oddtdtcreator"));
  assert.ok(tracked.includes("utm_source=email"));
  assert.ok(tracked.includes("utm_medium=ses"));
  assert.ok(tracked.includes("utm_campaign=gran-concerto-fine-anno-2026"));

  // Blocks javascript: / non-http URLs (no open redirect)
  const bad = buildTrackedDestinationUrl("javascript:alert(1)", "test");
  assert.equal(bad, CONCERTO_FINE_ANNO_2026_EVENTBRITE_URL);
});

test("renderEventCampaignEmailHtml respects Brand Vault and injects first-party tracking + GDPR unsubscribe", () => {
  const html = renderEventCampaignEmailHtml({
    ...CONCERTO_FINE_ANNO_2026_PRESET,
    recipientName: "Mario",
    trackedCtaUrl: "https://ecosistema.laterradegliaranci.it/api/email/c/rcpt_abc123456789",
    openPixelUrl: "https://ecosistema.laterradegliaranci.it/api/email/o/rcpt_abc123456789.gif",
    unsubscribeUrl: "https://ecosistema.laterradegliaranci.it/api/email/unsubscribe/tok1234567890abcdef1234",
    isPreview: false,
  });

  // Foto ufficiale R2 presente
  assert.ok(html.includes(CONCERTO_FINE_ANNO_2026_HERO_URL));
  // CTA tracciata con ses:no-track (evita doppio redirect e doppio conteggio)
  assert.ok(html.includes('href="https://ecosistema.laterradegliaranci.it/api/email/c/rcpt_abc123456789" ses:no-track'));
  // Pixel first-party presente
  assert.ok(html.includes('src="https://ecosistema.laterradegliaranci.it/api/email/o/rcpt_abc123456789.gif"'));
  // Link disiscrizione presente con ses:no-track
  assert.ok(html.includes('href="https://ecosistema.laterradegliaranci.it/api/email/unsubscribe/tok1234567890abcdef1234" ses:no-track'));
  // Brand Vault DON'Ts: mai "Tenuta", mai "celiachia" / "senza glutine"
  assert.equal(/\btenuta\b/i.test(html), false);
  assert.equal(/celiach|senza glutine/i.test(html), false);
  // Testo completo di Roberto presente
  assert.ok(html.includes("Orchestra Quattroequaranta"));
  assert.ok(html.includes("ultima magia"));
});

test("renderEventCampaignPlainText includes event details, CTA and unsubscribe link", () => {
  const txt = renderEventCampaignPlainText({
    ...CONCERTO_FINE_ANNO_2026_PRESET,
    trackedCtaUrl: "https://ecosistema.laterradegliaranci.it/api/email/c/rcpt_test",
    unsubscribeUrl: "https://ecosistema.laterradegliaranci.it/api/email/unsubscribe/tok_test",
  });
  assert.ok(txt.includes("Gran Concerto di Fine Anno 2026"));
  assert.ok(txt.includes("https://ecosistema.laterradegliaranci.it/api/email/c/rcpt_test"));
  assert.ok(txt.includes("https://ecosistema.laterradegliaranci.it/api/email/unsubscribe/tok_test"));
});
