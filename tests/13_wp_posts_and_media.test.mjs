/**
 * tests/13_wp_posts_and_media.test.mjs
 *
 * Verifica anti-regressione per la gestione articoli e foto (/admin/articoli):
 *  1. Fail-closed WordPress publishing: mai stato "pubblicato" o link 404 finto se WP fallisce o mancano credenziali
 *  2. Fallback automatico senza `meta` Rank Math se WP REST API rifiuta campi custom `meta` (400/403)
 *  3. Salvataggio corretto di wpResult.id e wpResult.link reale quando WP risponde 200/201
 *  4. DELETE (ripristino bozza) preserva integralmente titolo, foto e blocchi modificati dall'utente
 *  5. Upload media (/api/admin/wp-media): supporto image/jpg, image/pjpeg, type="" con estensione valida e blocco chiaro HEIC
 */

import { test, describe, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createJiti } from "jiti";
import { NextRequest } from "next/server.js";
import {
  mockR2,
  backupLocalDatabases,
  restoreLocalDatabases,
} from "./test-helper.mjs";

const ROOT = path.resolve(process.cwd());
const jiti = createJiti(import.meta.url, {
  alias: {
    "@": path.join(ROOT, "src"),
  },
});

const wpPostsRoute = await jiti.import("../src/app/api/admin/wp-posts/route.ts");
const wpMediaRoute = await jiti.import("../src/app/api/admin/wp-media/route.ts");
const { getBlogPostsLocal } = await jiti.import("../src/lib/localDb.ts");

function jsonRequest(url, method, body) {
  return new NextRequest(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("Test 13: WordPress Publishing Fail-Closed & Upload Foto", () => {
  const origFetch = globalThis.fetch;
  const origWpUrl = process.env.WP_URL;
  const origWpUser = process.env.WP_USERNAME;
  const origWpPass = process.env.WP_APPLICATION_PASSWORD;

  beforeEach(() => {
    backupLocalDatabases();
    mockR2.reset();
    delete process.env.WP_APPLICATION_PASSWORD;
    delete process.env.WP_APP_PASSWORD;
  });

  afterEach(() => {
    globalThis.fetch = origFetch;
    if (origWpUrl !== undefined) process.env.WP_URL = origWpUrl;
    else delete process.env.WP_URL;
    if (origWpUser !== undefined) process.env.WP_USERNAME = origWpUser;
    else delete process.env.WP_USERNAME;
    if (origWpPass !== undefined) process.env.WP_APPLICATION_PASSWORD = origWpPass;
    else delete process.env.WP_APPLICATION_PASSWORD;
    restoreLocalDatabases();
    mockR2.reset();
  });

  test("1. Credenziali WP mancanti: ritorna 503 fail-closed, salva bozza in_revisione senza fake wpLink 404", async () => {
    const req = jsonRequest("http://localhost/api/admin/wp-posts", "POST", {
      id: "bozza-test-missing-creds",
      titolo: "Articolo Test Piano B",
      slug: "articolo-test-piano-b",
      estratto: "Estratto di test",
      immagine: "https://example.com/hero.jpg",
      categoria: "Allestimenti e Decorazioni",
      focusKeyword: "piano b matrimonio",
      blocks: [{ id: "b1", type: "paragraph", text: "Testo modificato da Roberto" }],
    });

    const res = await wpPostsRoute.POST(req);
    const data = await res.json();

    assert.equal(res.status, 503);
    assert.equal(data.success, false);
    assert.equal(data.post.stato, "in_revisione");
    assert.equal(data.post.wpLink, undefined);
    assert.equal(data.post.wpPostId, undefined);
    assert.equal(data.post.blocks[0].text, "Testo modificato da Roberto");
  });

  test("2. WP REST API risponde 401 incorrect_password: ritorna 502 fail-closed e NON fabbrica link 404", async () => {
    process.env.WP_URL = "https://www.laterradegliaranci.it";
    process.env.WP_USERNAME = "Mario";
    process.env.WP_APPLICATION_PASSWORD = "wrong_password";

    globalThis.fetch = async (url) => {
      const s = String(url);
      if (s.includes("wp-json/wp/v2")) {
        return new Response(JSON.stringify({ code: "incorrect_password", message: "Password non valida" }), {
          status: 401,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("not found", { status: 404 });
    };

    const req = jsonRequest("http://localhost/api/admin/wp-posts", "POST", {
      id: "bozza-test-401",
      titolo: "Piano B Pioggia Test",
      slug: "piano-b-pioggia-test",
      estratto: "Estratto",
      immagine: "https://www.laterradegliaranci.it/wp-content/uploads/2025/10/giardino-2115-1.jpg",
      categoria: "Allestimenti e Decorazioni",
      focusKeyword: "piano b",
      blocks: [{ id: "b1", type: "paragraph", text: "Contenuto salvato" }],
    });

    const res = await wpPostsRoute.POST(req);
    const data = await res.json();

    assert.equal(res.status, 502);
    assert.equal(data.success, false);
    assert.equal(data.wpStatus, 401);
    assert.equal(data.post.stato, "in_revisione");
    assert.equal(data.post.wpLink, undefined);
  });

  test("3. WP pubblica con fallback automatico se `meta` Rank Math è rifiutato e salva il vero wpLink", async () => {
    process.env.WP_URL = "https://www.laterradegliaranci.it";
    process.env.WP_USERNAME = "Mario";
    process.env.WP_APPLICATION_PASSWORD = "valid_app_password";

    let postCalls = 0;
    globalThis.fetch = async (url, init) => {
      const s = String(url);
      if (s.includes("/wp/v2/media?search=")) {
        return new Response(JSON.stringify([{ id: 777, source_url: "https://www.laterradegliaranci.it/wp-content/uploads/2025/10/giardino-2115-1.jpg" }]), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (s.includes("/wp/v2/posts?slug=")) {
        return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (s.endsWith("/wp/v2/posts") && init?.method === "POST") {
        postCalls++;
        const payload = JSON.parse(init.body);
        if (payload.meta) {
          return new Response(JSON.stringify({ code: "rest_invalid_param", message: "Parametro meta non consentito" }), {
            status: 400,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response(
          JSON.stringify({
            id: 6999,
            link: "https://www.laterradegliaranci.it/allestimenti-e-decorazioni/piano-b-pioggia-test/",
          }),
          { status: 201, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response("{}", { status: 200 });
    };

    const req = jsonRequest("http://localhost/api/admin/wp-posts", "POST", {
      id: "bozza-test-ok",
      titolo: "Piano B Pioggia OK",
      slug: "piano-b-pioggia-test",
      estratto: "Estratto",
      immagine: "https://www.laterradegliaranci.it/wp-content/uploads/2025/10/giardino-2115-1.jpg",
      immagineCaption: "Didascalia copertina",
      immagineAlt: "Alt copertina",
      categoria: "Allestimenti e Decorazioni",
      focusKeyword: "piano b",
      blocks: [{ id: "b1", type: "image", url: "https://example.com/foto.jpg", caption: "Sottotitolo foto", alt: "Alt foto" }],
    });

    const res = await wpPostsRoute.POST(req);
    const data = await res.json();

    assert.equal(res.status, 200);
    assert.equal(data.success, true);
    assert.equal(postCalls, 2);
    assert.equal(data.mode, "wordpress_live");
    assert.equal(data.post.stato, "pubblicato");
    assert.equal(data.post.wpPostId, 6999);
    assert.equal(data.post.wpLink, "https://www.laterradegliaranci.it/allestimenti-e-decorazioni/piano-b-pioggia-test/");
  });

  test("4. DELETE (ripristino bozza) preserva integralmente titolo, blocchi e didascalie salvati", async () => {
    await wpPostsRoute.PATCH(
      jsonRequest("http://localhost/api/admin/wp-posts", "PATCH", {
        id: "bozza-keep-edits",
        titolo: "Titolo Modificato da Roberto",
        slug: "titolo-modificato-roberto",
        estratto: "Estratto custom",
        immagine: "https://example.com/new.jpg",
        immagineCaption: "Didascalia hero",
        stato: "pubblicato",
        wpLink: "https://www.laterradegliaranci.it/broken/",
        blocks: [{ id: "b1", type: "paragraph", text: "Paragrafo prezioso" }],
      })
    );

    const delReq = new NextRequest("http://localhost/api/admin/wp-posts?id=bozza-keep-edits", { method: "DELETE" });
    const delRes = await wpPostsRoute.DELETE(delReq);
    const delData = await delRes.json();
    assert.equal(delRes.status, 200);
    assert.equal(delData.success, true);

    const saved = getBlogPostsLocal().find((p) => p.id === "bozza-keep-edits");
    assert.equal(saved.stato, "in_revisione");
    assert.equal(saved.titolo, "Titolo Modificato da Roberto");
    assert.equal(saved.immagineCaption, "Didascalia hero");
    assert.equal(saved.blocks[0].text, "Paragrafo prezioso");
    assert.equal(saved.wpLink, undefined);
  });

  test("5. Upload media accetta image/jpg, type vuoto con .png fallback e rifiuta HEIC chiaramente", async () => {
    const pngBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 1]);

    // Case A: file.type === "" with .png extension
    const fd1 = new FormData();
    fd1.append("file", new File([pngBytes], "foto-whatsapp.png", { type: "" }));
    const res1 = await wpMediaRoute.POST(new NextRequest("http://localhost/api/admin/wp-media", { method: "POST", body: fd1 }));
    const d1 = await res1.json();
    assert.equal(res1.status, 200);
    assert.equal(d1.success, true);
    assert.ok(String(d1.url).endsWith(".png"));

    // Case B: image/jpg alias
    const fd2 = new FormData();
    fd2.append("file", new File([pngBytes], "scatto-camera.jpg", { type: "image/jpg" }));
    const res2 = await wpMediaRoute.POST(new NextRequest("http://localhost/api/admin/wp-media", { method: "POST", body: fd2 }));
    const d2 = await res2.json();
    assert.equal(res2.status, 200);
    assert.equal(d2.success, true);

    // Case C: HEIC clear Italian error
    const fd3 = new FormData();
    fd3.append("file", new File([pngBytes], "IMG_1234.HEIC", { type: "image/heic" }));
    const res3 = await wpMediaRoute.POST(new NextRequest("http://localhost/api/admin/wp-media", { method: "POST", body: fd3 }));
    const d3 = await res3.json();
    assert.equal(res3.status, 400);
    assert.match(d3.error, /HEIC/i);
  });

  test("6. GET wp-posts espone wpLink sui post WP e GET wp-media filtra solo media_type=image", async () => {
    const requestedUrls = [];
    globalThis.fetch = async (url) => {
      const s = String(url);
      requestedUrls.push(s);
      if (s.includes("/wp/v2/posts?_embed")) {
        return new Response(
          JSON.stringify([
            {
              id: 6850,
              slug: "menu-matrimonio-vegano",
              status: "publish",
              date: "2026-10-05T10:00:00",
              link: "https://www.laterradegliaranci.it/i-menu/menu-matrimonio-vegano/",
              title: { rendered: "Menu Matrimonio Vegano" },
              content: { rendered: "<p>Contenuto test</p>" },
              excerpt: { rendered: "<p>Estratto</p>" },
              _embedded: { "wp:featuredmedia": [{ source_url: "https://example.com/veg.jpg" }], "wp:term": [[{ name: "I Menu" }]] },
            },
          ]),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (s.includes("/wp/v2/media?")) {
        return new Response(
          JSON.stringify([
            { id: 101, title: { rendered: "Giardino" }, source_url: "https://example.com/giardino.jpg", media_details: { sizes: {} } },
          ]),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response("[]", { status: 200 });
    };

    const postsRes = await wpPostsRoute.GET();
    const postsData = await postsRes.json();
    const wpPost = postsData.posts.find((p) => p.wpPostId === 6850);
    assert.ok(wpPost, "Post WP storico presente");
    assert.equal(wpPost.wpLink, "https://www.laterradegliaranci.it/i-menu/menu-matrimonio-vegano/");
    assert.equal(wpPost.stato, "pubblicato");

    const mediaRes = await wpMediaRoute.GET(new NextRequest("http://localhost/api/admin/wp-media?page=1"));
    const mediaData = await mediaRes.json();
    assert.equal(mediaData.success, true);
    assert.ok(requestedUrls.some((u) => u.includes("media_type=image")), "GET /api/admin/wp-media deve filtrare media_type=image");
  });

  test("7. PATCH con stesso slug di una bozza eliminata (deleted: true) NON eredita tombstone deleted: true", async () => {
    const slug = "nuovo-articolo-riuso-slug";
    await wpPostsRoute.DELETE(
      new NextRequest(`http://localhost/api/admin/wp-posts?id=bozza-vecchia&slug=${slug}&permanent=1`, { method: "DELETE" })
    );

    const patchRes = await wpPostsRoute.PATCH(
      jsonRequest("http://localhost/api/admin/wp-posts", "PATCH", {
        id: "bozza-nuova",
        titolo: "Nuova Bozza Ricreata",
        slug,
        estratto: "Contenuto nuovo",
        blocks: [{ id: "b1", type: "paragraph", text: "Testo persistente" }],
      })
    );
    const patchData = await patchRes.json();
    assert.equal(patchData.success, true);
    assert.equal(patchData.post.deleted, undefined);

    globalThis.fetch = async () => new Response("[]", { status: 200 });
    const getRes = await wpPostsRoute.GET();
    const getData = await getRes.json();
    const found = getData.posts.find((p) => p.id === "bozza-nuova");
    assert.ok(found, "La nuova bozza salvata con lo stesso slug deve comparire in GET /api/admin/wp-posts");
    assert.equal(found.titolo, "Nuova Bozza Ricreata");
  });
});
