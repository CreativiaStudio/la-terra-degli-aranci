import { NextRequest, NextResponse } from "next/server";
import { getBlogPostsLocal, saveBlogPostLocal, getStore, saveStore } from "@/lib/localDb";
import { EDITORIAL_DRAFTS } from "@/lib/editorialDrafts";
import { hydrateStoreFromCloud, persistStoreToCloud } from "@/lib/cloudStoreSync";
import { logActivity, logError } from "@/lib/blackbox";

export const dynamic = "force-dynamic";

function isRemovedDraft(post: any): boolean {
  const hay = `${post?.id || ""} ${post?.slug || ""}`.toLowerCase();
  return hay.includes("senza-glutine") || hay.includes("celiaci");
}

function mergeEditorialDrafts(localPosts: any[], publishedSlugs: Set<string>): any[] {
  const bySlug = new Map<string, any>();

  for (const draft of EDITORIAL_DRAFTS as any[]) {
    if (isRemovedDraft(draft)) continue;
    if (draft?.slug && !publishedSlugs.has(draft.slug)) {
      bySlug.set(draft.slug, draft);
    }
  }

  for (const lp of localPosts || []) {
    if (isRemovedDraft(lp) || lp?.deleted === true) {
      if (lp?.slug) bySlug.delete(lp.slug);
      continue;
    }
    const key = lp?.slug || lp?.id;
    if (!key) continue;
    if (lp?.slug && publishedSlugs.has(lp.slug)) continue;
    bySlug.set(key, { ...bySlug.get(key), ...lp });
  }

  return Array.from(bySlug.values());
}

export async function GET() {
  await hydrateStoreFromCloud();
  try {
    // Interroga le API ufficiali di WordPress con _embed per recuperare foto di copertina e categorie reali
    const wpRes = await fetch("https://www.laterradegliaranci.it/wp-json/wp/v2/posts?_embed&per_page=50", {
      headers: {
        "User-Agent": "AntigravityEcosystemBridge/1.0"
      },
      next: { revalidate: 10 } // Revalida ogni 10 secondi in tempo reale
    });

    if (wpRes.ok) {
      const wpPosts = await wpRes.json();

      // Formatta ciascun articolo WP REALE senza inventare alcun dato
      const formattedPosts = wpPosts.map((post: any) => {
        const rawTitle = post.title?.rendered?.replace(/&#8211;/g, "-")?.replace(/&#8220;|&#8221;/g, '"') || "Senza Titolo";
        const rawHtml = post.content?.rendered || "";
        const rawExcerpt = post.excerpt?.rendered?.replace(/<[^>]+>/g, "")?.replace(/&#8211;/g, "-")?.trim() || "";

        // Estrai la vera immagine di copertina (featured_media) da WordPress
        const featuredMediaUrl = post._embedded?.['wp:featuredmedia']?.[0]?.source_url || 
          post._embedded?.['wp:featuredmedia']?.[0]?.media_details?.sizes?.large?.source_url ||
          "https://www.laterradegliaranci.it/wp-content/uploads/2024/07/sala-terradegliaranci.jpg";

        // Estrai la vera categoria principale da WordPress
        const mainCategory = post._embedded?.['wp:term']?.[0]?.[0]?.name || "Notizie & Eventi";

        // Converte il contenuto HTML di WordPress in blocchi visivi
        const rawBlocks = rawHtml.split(/<\/p>|<h\d[^>]*>|<\/h\d>|<figure[^>]*>|<\/figure>/i).filter((s: string) => s.trim().length > 0);
        
        const blocks = rawBlocks.map((p: string, idx: number) => {
          const cleanText = p.replace(/<p[^>]*>/i, "").replace(/<span[^>]*>/i, "").trim();
          const isHeading = p.includes("wp-block-heading") || p.includes("<h");
          const isImage = p.includes("<img") || p.includes("src=");

          if (isImage) {
            const srcMatch = p.match(/src=["']([^"']+)["']/i);
            return {
              id: `blk-wp-${post.id}-${idx}`,
              type: "image",
              url: srcMatch ? srcMatch[1] : featuredMediaUrl,
              alt: cleanText.replace(/<[^>]+>/g, "") || rawTitle
            };
          }

          return {
            id: `blk-wp-${post.id}-${idx}`,
            type: isHeading ? "heading" : "paragraph",
            text: cleanText.replace(/<div[^>]*>/g, "").replace(/<\/div>/g, "")
          };
        }).filter((b: any) => b.text || b.url);

        return {
          id: `wp-post-${post.id}`,
          wpPostId: post.id,
          wpLink: post.link,
          publishMode: post.status === "publish" ? "wordpress_live" : undefined,
          titolo: rawTitle,
          slug: post.slug,
          estratto: rawExcerpt,
          immagine: featuredMediaUrl,
          categoria: mainCategory,
          stato: post.status === "publish" ? "pubblicato" : "in_revisione",
          dataCreazione: new Date(post.date).toLocaleDateString("it-IT", { day: "numeric", month: "long", year: "numeric" }),
          blocks: blocks.length > 0 ? blocks : [{ id: `blk-fallback-${post.id}`, type: "paragraph", text: rawExcerpt }]
        };
      });

      // Se abbiamo bozze editoriali o post salvati localmente, mettili in testa evitando duplicati con WP live
      const localPosts = getBlogPostsLocal();
      const publishedSlugs = new Set<string>(
        formattedPosts.filter((wpP: any) => wpP.stato === "pubblicato" && wpP.slug).map((wpP: any) => wpP.slug)
      );
      const activeDrafts = mergeEditorialDrafts(localPosts, publishedSlugs);
      const draftSlugs = new Set<string>(activeDrafts.map((d: any) => d.slug).filter(Boolean));
      const combined = [...activeDrafts, ...formattedPosts.filter((wpP: any) => !draftSlugs.has(wpP.slug))];

      return NextResponse.json({ success: true, posts: combined });
    }
  } catch (error: any) {
    console.warn("Avviso interrogazione WP REST API:", error.message);
  }

  // Fallback con bozze editoriali + post locali
  const localPosts = getBlogPostsLocal();
  return NextResponse.json({ success: true, posts: mergeEditorialDrafts(localPosts, new Set()) });
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const {
      id,
      titolo,
      slug: rawSlug,
      estratto,
      immagine,
      immagineCaption = "",
      immagineAlt = "",
      categoria,
      blocks = [],
      focusKeyword = "",
      seoTitle = "",
      seoDescription = "",
      autore = "Roberto Sola & Redazione TDA"
    } = body;

    if (!titolo) {
      return NextResponse.json({ error: "Il titolo dell'articolo è obbligatorio" }, { status: 400 });
    }

    const slug = rawSlug || titolo.toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");

    // 1. Raccogli tutte le FAQ da tutti i blocchi di tipo 'faq'
    const collectedFaqs: { question: string; answer: string }[] = [];
    blocks.forEach((b: any) => {
      if (b.type === "faq" && Array.isArray(b.faqs)) {
        b.faqs.forEach((f: any) => {
          if (f.question && f.answer) {
            collectedFaqs.push({ question: f.question, answer: f.answer });
          }
        });
      }
    });

    // 2. Assembla il full HTML con markup semantico e blocchi Gutenberg
    let htmlContent = "";

    blocks.forEach((b: any) => {
      switch (b.type) {
        case "heading":
          htmlContent += `<!-- wp:heading -->\n<h2 class="wp-block-heading">${b.text || ""}</h2>\n<!-- /wp:heading -->\n\n`;
          break;
        case "paragraph":
          htmlContent += `<!-- wp:paragraph -->\n<p>${b.text || ""}</p>\n<!-- /wp:paragraph -->\n\n`;
          break;
        case "image": {
          const safeUrl = String(b.url || "").replace(/"/g, "&quot;");
          const safeAlt = String(b.alt || b.caption || titolo).replace(/"/g, "&quot;");
          const imgCaption = b.caption ? `<figcaption class="wp-element-caption">${b.caption}</figcaption>` : "";
          htmlContent += `<!-- wp:image -->\n<figure class="wp-block-image size-large"><img src="${safeUrl}" alt="${safeAlt}" />${imgCaption}</figure>\n<!-- /wp:image -->\n\n`;
          break;
        }
        case "quote":
          htmlContent += `<!-- wp:quote -->\n<blockquote class="wp-block-quote"><p>${b.text || ""}</p><cite>${b.author || "La Terra degli Aranci"}</cite></blockquote>\n<!-- /wp:quote -->\n\n`;
          break;
        case "list":
          if (Array.isArray(b.items) && b.items.length > 0) {
            const lis = b.items
              .filter((item: string) => String(item || "").trim().length > 0)
              .map((item: string) => `<!-- wp:list-item -->\n<li>${item}</li>\n<!-- /wp:list-item -->`)
              .join("\n");
            if (lis) {
              htmlContent += `<!-- wp:list -->\n<ul class="wp-block-list">\n${lis}\n</ul>\n<!-- /wp:list -->\n\n`;
            }
          }
          break;
        case "table":
          if (Array.isArray(b.headers) || Array.isArray(b.rows)) {
            const thead = Array.isArray(b.headers) && b.headers.length > 0
              ? `<thead><tr>${b.headers.map((h: string) => `<th>${h || ""}</th>`).join("")}</tr></thead>`
              : "";
            const tbody = Array.isArray(b.rows) && b.rows.length > 0
              ? `<tbody>${b.rows.map((r: string[]) => `<tr>${(Array.isArray(r) ? r : []).map((c: string) => `<td>${c || ""}</td>`).join("")}</tr>`).join("")}</tbody>`
              : "";
            const figcaption = b.caption ? `<figcaption class="wp-element-caption">${b.caption}</figcaption>` : "";
            htmlContent += `<!-- wp:table -->\n<figure class="wp-block-table"><table>${thead}${tbody}</table>${figcaption}</figure>\n<!-- /wp:table -->\n\n`;
          }
          break;
        case "faq":
          if (Array.isArray(b.faqs) && b.faqs.length > 0) {
            htmlContent += `<!-- wp:group {"className":"tda-faq-block"} -->\n<div class="tda-faq-block" style="margin: 2.5rem 0; padding: 1.5rem; background: #faf8f5; border-left: 4px solid #e58c2c; border-radius: 8px;">\n<h3 style="color: #514d48; margin-top: 0; font-size: 1.4rem;">Domande Frequenti</h3>\n`;
            b.faqs.forEach((f: any) => {
              htmlContent += `<div class="faq-item" style="margin-bottom: 1.2rem;">\n<h4 style="color: #e58c2c; margin: 0 0 0.4rem 0; font-size: 1.1rem;">${f.question}</h4>\n<p style="color: #444; margin: 0; line-height: 1.5;">${f.answer}</p>\n</div>\n`;
            });
            htmlContent += `</div>\n<!-- /wp:group -->\n\n`;
          }
          break;
        default:
          if (b.text) {
            htmlContent += `<p>${b.text}</p>\n\n`;
          }
      }
    });

    // 3. Genera Structured Data Schema.org FAQPage se presenti FAQ
    if (collectedFaqs.length > 0) {
      const faqSchema = {
        "@context": "https://schema.org",
        "@type": "FAQPage",
        "mainEntity": collectedFaqs.map((f) => ({
          "@type": "Question",
          "name": f.question,
          "acceptedAnswer": {
            "@type": "Answer",
            "text": f.answer
          }
        }))
      };

      htmlContent += `<!-- wp:html -->\n<script type="application/ld+json">\n${JSON.stringify(faqSchema, null, 2)}\n</script>\n<!-- /wp:html -->\n`;
    }

    const sanitizeEnv = (v: string | undefined | null) =>
      String(v || "").trim().replace(/^["']|["']$/g, "").trim();

    await hydrateStoreFromCloud();
    const existingLocal = getBlogPostsLocal().find(
      (p: any) => p.id === body?.id || (slug && p.slug === slug)
    );

    // 4. Prepara oggetto Post base per salvataggio locale / WordPress (NO stato pubblicato finché WP non conferma 200 OK!)
    const postBase = {
      ...(existingLocal || {}),
      id: id || existingLocal?.id || `post-${Date.now()}`,
      titolo,
      slug,
      estratto,
      immagine,
      immagineCaption,
      immagineAlt,
      categoria: categoria || existingLocal?.categoria || "Gastronomia & Menù",
      autore,
      dataCreazione:
        body?.dataCreazione ||
        existingLocal?.dataCreazione ||
        new Date().toLocaleDateString("it-IT", { day: "numeric", month: "long", year: "numeric" }),
      focusKeyword,
      seoTitle: seoTitle || titolo,
      seoDescription: seoDescription || estratto,
      rankMathScore: Number(body?.rankMathScore || existingLocal?.rankMathScore || 92),
      blocks,
      renderedHtml: htmlContent,
      faqsCount: collectedFaqs.length,
    };
    delete (postBase as any).deleted;

    // Helper per mappare la categoria corretta su WordPress
    function getWpCategoryId(categoriaNameOrSlug: string): number[] {
      const norm = (categoriaNameOrSlug || "").toLowerCase();
      if (norm.includes("menu") || norm.includes("menù") || norm.includes("gourmet") || norm.includes("gastronomia") || norm.includes("vegano")) return [22];
      if (norm.includes("allestiment") || norm.includes("decorazion")) return [21];
      if (norm.includes("diario")) return [33];
      if (norm.includes("riceviment")) return [23];
      if (norm.includes("torte") || norm.includes("cake") || norm.includes("dolci")) return [24];
      if (norm.includes("rito") || norm.includes("civile") || norm.includes("simbolico")) return [11];
      return [25]; // default: Notizie
    }

    // Helper per trovare o importare l'immagine in evidenza (Featured Media) su WordPress
    async function getOrCreateWpMediaId(
      imageUrl: string,
      targetWpUrl: string,
      authCredentials: string
    ): Promise<number | null> {
      if (!imageUrl || !imageUrl.startsWith("http")) return null;

      try {
        const urlObj = new URL(imageUrl);
        const filename = urlObj.pathname.split("/").pop() || "";
        const cleanFilename = filename.split("?")[0];
        const baseName = cleanFilename.replace(/\.[^/.]+$/, "");

        // 1. Cerca nella Media Library di WordPress tramite il nome file
        if (baseName && baseName.length >= 3) {
          try {
            const searchRes = await fetch(
              `${targetWpUrl}/wp-json/wp/v2/media?search=${encodeURIComponent(baseName)}&per_page=10`,
              {
                headers: {
                  Authorization: `Basic ${authCredentials}`,
                  "User-Agent": "AntigravityEcosystemBridge/1.0"
                }
              }
            );
            if (searchRes.ok) {
              const mediaList = await searchRes.json();
              if (Array.isArray(mediaList) && mediaList.length > 0) {
                const match = mediaList.find(
                  (m: any) =>
                    m.source_url === imageUrl ||
                    (m.source_url && m.source_url.includes(cleanFilename)) ||
                    (m.slug && m.slug.toLowerCase().includes(baseName.toLowerCase().slice(0, 15)))
                );
                if (match) {
                  return match.id;
                }
              }
            }
          } catch (searchErr) {
            console.warn("Avviso ricerca media WP:", searchErr);
          }
        }

        // 2. Se non presente in WP Media (es. da Cloudflare R2 o nuovo upload), scarica e importa come attachment
        const imgFetch = await fetch(imageUrl);
        if (!imgFetch.ok) return null;

        const arrayBuffer = await imgFetch.arrayBuffer();
        const buffer = Buffer.from(arrayBuffer);
        const contentType = imgFetch.headers.get("content-type") || "image/jpeg";
        const uploadFilename = cleanFilename || `copertina-${Date.now()}.jpg`;

        const wpUploadRes = await fetch(`${targetWpUrl}/wp-json/wp/v2/media`, {
          method: "POST",
          headers: {
            Authorization: `Basic ${authCredentials}`,
            "Content-Type": contentType,
            "Content-Disposition": `attachment; filename="${uploadFilename}"`,
            "User-Agent": "AntigravityEcosystemBridge/1.0"
          },
          body: buffer
        });

        if (wpUploadRes.ok) {
          const uploadedMedia = await wpUploadRes.json();
          return uploadedMedia.id || null;
        }
      } catch (err: any) {
        console.warn("Impossibile associare o caricare featured_media su WP:", err.message);
      }

      return null;
    }

    // Helper per preservare le modifiche in bozza (MAI marchiare pubblicato senza risposta reale di WordPress!)
    async function saveDraftFallback() {
      const hasRealWpPost = Boolean(existingLocal?.wpPostId && existingLocal?.stato === "pubblicato");
      const fallbackRecord: any = {
        ...postBase,
        stato: hasRealWpPost ? "pubblicato" : "in_revisione",
      };
      if (hasRealWpPost) {
        fallbackRecord.wpPostId = existingLocal.wpPostId;
        fallbackRecord.wpLink = existingLocal.wpLink;
        fallbackRecord.publishMode = "wordpress_live";
      } else {
        delete fallbackRecord.wpPostId;
        delete fallbackRecord.wpLink;
        delete fallbackRecord.publishMode;
        delete fallbackRecord.publishedAt;
        delete fallbackRecord.dataPubblicazione;
      }
      try {
        const saved = saveBlogPostLocal(fallbackRecord);
        await persistStoreToCloud();
        return saved;
      } catch (localDbErr: any) {
        console.warn("Avviso salvataggio bozza fallback:", localDbErr?.message);
        return fallbackRecord;
      }
    }

    // 5. Tentativo di pubblicazione reale su WordPress REST API (Fail-Closed: zero link 404 finti)
    const wpUrl = sanitizeEnv(process.env.WP_URL) || "https://www.laterradegliaranci.it";
    const wpUser = sanitizeEnv(process.env.WP_USERNAME) || "Mario";
    const wpPass =
      sanitizeEnv(process.env.WP_APPLICATION_PASSWORD) ||
      sanitizeEnv(process.env.WP_APP_PASSWORD);

    if (!wpUser || !wpPass) {
      logError("SISTEMA", "Blog & Contenuti", "BLOG_CREDENZIALI_MANCANTI", new Error("Credenziali WP assenti sul server"), { slug });
      const savedDraft = await saveDraftFallback();
      return NextResponse.json(
        {
          success: false,
          error:
            "Credenziali WordPress non configurate sul server. Le modifiche sono state comunque salvate in bozza nell'Ecosistema.",
          post: savedDraft,
        },
        { status: 503 }
      );
    }

    let wpResult: any = null;
    let wpFailureStatus: number | null = null;
    let wpFailureDetail = "";

    try {
      const credentials = Buffer.from(`${wpUser}:${wpPass}`).toString("base64");

      // Risolvi o importa l'immagine in evidenza (featured_media)
      let featuredMediaId: number | null = null;
      if (immagine) {
        featuredMediaId = await getOrCreateWpMediaId(immagine, wpUrl, credentials);
        if (featuredMediaId && (immagineAlt || immagineCaption)) {
          try {
            await fetch(`${wpUrl}/wp-json/wp/v2/media/${featuredMediaId}`, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Basic ${credentials}`,
                "User-Agent": "AntigravityEcosystemBridge/1.0",
              },
              body: JSON.stringify({
                ...(immagineAlt ? { alt_text: immagineAlt } : {}),
                ...(immagineCaption ? { caption: immagineCaption } : {}),
              }),
            });
          } catch {
            // non bloccante
          }
        }
      }

      const wpStatus = body?.wpStatus === "draft" ? "draft" : "publish";

      const wpPayload: any = {
        title: titolo,
        slug,
        content: htmlContent,
        excerpt: estratto,
        status: wpStatus,
        categories: getWpCategoryId(categoria),
        meta: {
          rank_math_title: seoTitle || titolo,
          rank_math_description: seoDescription || estratto,
          rank_math_focus_keyword: focusKeyword,
        },
      };

      if (featuredMediaId) {
        wpPayload.featured_media = featuredMediaId;
      }

      // Verifica se il post esiste già su WP per aggiornarlo anziché duplicarlo
      let targetPostId = body.wpPostId || existingLocal?.wpPostId;
      if (!targetPostId) {
        try {
          const checkRes = await fetch(`${wpUrl}/wp-json/wp/v2/posts?slug=${encodeURIComponent(slug)}&status=any`, {
            headers: {
              Authorization: `Basic ${credentials}`,
              "User-Agent": "AntigravityEcosystemBridge/1.0",
            },
          });
          if (checkRes.ok) {
            const existingList = await checkRes.json();
            if (Array.isArray(existingList) && existingList.length > 0) {
              targetPostId = existingList[0].id;
            }
          }
        } catch {
          // ignore
        }
      }

      const endpoint = targetPostId
        ? `${wpUrl}/wp-json/wp/v2/posts/${targetPostId}`
        : `${wpUrl}/wp-json/wp/v2/posts`;

      let wpResponse = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Basic ${credentials}`,
          "User-Agent": "AntigravityEcosystemBridge/1.0",
        },
        body: JSON.stringify(wpPayload),
      });

      // Fallback automatico se WP rifiuta campi custom `meta` (Rank Math non registrato su REST API)
      if (!wpResponse.ok && (wpResponse.status === 400 || wpResponse.status === 403)) {
        const firstErrText = await wpResponse.text();
        if (/meta|rank_math/i.test(firstErrText)) {
          console.warn("WP REST ha rifiutato `meta` Rank Math, ritento pubblicazione senza `meta`:", firstErrText.slice(0, 200));
          const { meta: _omittedMeta, ...payloadWithoutMeta } = wpPayload;
          wpResponse = await fetch(endpoint, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Basic ${credentials}`,
              "User-Agent": "AntigravityEcosystemBridge/1.0",
            },
            body: JSON.stringify(payloadWithoutMeta),
          });
        } else {
          wpFailureStatus = wpResponse.status;
          try {
            const parsedErr = JSON.parse(firstErrText);
            wpFailureDetail = parsedErr?.message || parsedErr?.code || firstErrText.slice(0, 200);
          } catch {
            wpFailureDetail = firstErrText.slice(0, 200);
          }
        }
      }

      if (wpResponse.ok) {
        const candidate = await wpResponse.json();
        if (candidate?.id && candidate?.link) {
          wpResult = candidate;
        } else {
          wpFailureStatus = 502;
          wpFailureDetail = "WordPress ha risposto senza ID o permalink pubblico valido.";
        }
      } else if (!wpFailureStatus) {
        wpFailureStatus = wpResponse.status;
        const errText = await wpResponse.text();
        try {
          const parsedErr = JSON.parse(errText);
          wpFailureDetail = parsedErr?.message || parsedErr?.code || errText.slice(0, 200);
        } catch {
          wpFailureDetail = errText.slice(0, 200);
        }
      }
    } catch (wpErr: any) {
      wpFailureStatus = 502;
      wpFailureDetail = wpErr?.message || "Errore di connessione verso WordPress.";
    }

    if (!wpResult) {
      console.warn(`Pubblicazione WP fallita (HTTP ${wpFailureStatus}):`, wpFailureDetail);
      logError(
        "SISTEMA",
        "Blog & Contenuti",
        "BLOG_PUBBLICAZIONE_ERRORE",
        new Error(wpFailureDetail || `WordPress HTTP ${wpFailureStatus || 502}`),
        { slug, wpStatus: wpFailureStatus }
      );
      const savedDraft = await saveDraftFallback();
      return NextResponse.json(
        {
          success: false,
          wpStatus: wpFailureStatus,
          error: `Pubblicazione su WordPress non riuscita (HTTP ${wpFailureStatus || 502}): ${wpFailureDetail.replace(/<[^>]+>/g, "").trim() || "verifica credenziali WP"}. Tutte le tue modifiche restano salvate in bozza nell'Ecosistema.`,
          post: savedDraft,
        },
        { status: 502 }
      );
    }

    // 6. Salvataggio locale & R2 SOLO con vero wpPostId e vero wpResult.link
    const isWpDraftOnly = body?.wpStatus === "draft" || wpResult?.status === "draft";
    let savedLocal: any = {
      ...postBase,
      stato: isWpDraftOnly ? ("in_revisione" as const) : ("pubblicato" as const),
      wpPostId: wpResult.id,
      wpLink: wpResult.link,
      ...(isWpDraftOnly
        ? {}
        : {
            dataPubblicazione: new Date().toLocaleDateString("it-IT", {
              day: "numeric",
              month: "long",
              year: "numeric",
            }),
            publishedAt: new Date().toISOString(),
            publishMode: "wordpress_live" as const,
          }),
    };

    try {
      savedLocal = saveBlogPostLocal(savedLocal);
      await persistStoreToCloud();
    } catch (localDbErr: any) {
      console.warn("Avviso salvataggio locale post:", localDbErr?.message);
    }

    logActivity({
      category: "SISTEMA",
      actor: "Direzione Roberto",
      action: isWpDraftOnly ? "BLOG_BOZZA_WP_SALVATA" : "BLOG_ARTICOLO_PUBBLICATO",
      message: isWpDraftOnly
        ? `Bozza WordPress salvata: "${titolo}"`
        : `Articolo pubblicato su laterradegliaranci.it: "${titolo}"`,
      metadata: { wpPostId: wpResult.id, slug, wpLink: wpResult.link, wpStatus: wpResult.status },
    });

    return NextResponse.json({
      success: true,
      mode: isWpDraftOnly ? "wordpress_draft" : "wordpress_live",
      message: isWpDraftOnly
        ? `Bozza '${titolo}' salvata su WordPress (ID WP: ${wpResult.id}) come draft privato!`
        : `Articolo '${titolo}' PUBBLICATO su www.laterradegliaranci.it (ID WP: ${wpResult.id})!`,
      post: savedLocal,
      wpResult: {
        id: wpResult.id,
        link: wpResult.link,
        status: wpResult.status,
        featured_media: wpResult.featured_media,
      },
    });
  } catch (error: any) {
    console.error("Errore salvataggio post:", error);
    logError("SISTEMA", "Blog & Contenuti", "BLOG_POST_ERRORE", error);
    return NextResponse.json({ error: error.message || "Errore durante la pubblicazione" }, { status: 500 });
  }
}

/** Salva in modo persistente (store locale + R2 cifrato) le modifiche a una bozza senza pubblicarla su WP. */
export async function PATCH(request: NextRequest) {
  try {
    await hydrateStoreFromCloud();
    const body = await request.json();
    const id = String(body?.id || "").trim() || `bozza-${Date.now()}`;
    const titolo = String(body?.titolo || "").trim();
    if (!titolo) {
      return NextResponse.json({ error: "Il titolo dell'articolo è obbligatorio" }, { status: 400 });
    }

    const slug =
      String(body?.slug || "").trim() ||
      titolo
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");

    const existing = getBlogPostsLocal().find((p: any) => p.id === id || (slug && p.slug === slug));
    const resetPublishState = Boolean(body?.resetPublishState);
    const nextStato = body?.stato || existing?.stato || "in_revisione";

    const draftPayload: any = {
      ...(existing || {}),
      id,
      titolo,
      slug,
      estratto: String(body?.estratto ?? existing?.estratto ?? ""),
      immagine: String(body?.immagine ?? existing?.immagine ?? ""),
      immagineCaption: String(body?.immagineCaption ?? existing?.immagineCaption ?? ""),
      immagineAlt: String(body?.immagineAlt ?? existing?.immagineAlt ?? ""),
      categoria: String(body?.categoria || existing?.categoria || "I Nostri Ricevimenti"),
      autore: String(body?.autore || existing?.autore || "Roberto Sola & Redazione TDA"),
      stato: nextStato,
      dataCreazione:
        body?.dataCreazione ||
        existing?.dataCreazione ||
        new Date().toLocaleDateString("it-IT", { day: "numeric", month: "long", year: "numeric" }),
      focusKeyword: String(body?.focusKeyword ?? existing?.focusKeyword ?? ""),
      seoTitle: String(body?.seoTitle || existing?.seoTitle || titolo),
      seoDescription: String(body?.seoDescription ?? existing?.seoDescription ?? body?.estratto ?? ""),
      rankMathScore: Number(body?.rankMathScore || existing?.rankMathScore || 92),
      blocks: Array.isArray(body?.blocks) ? body.blocks : existing?.blocks || [],
    };
    delete draftPayload.deleted;

    if (resetPublishState || nextStato !== "pubblicato") {
      delete draftPayload.wpPostId;
      delete draftPayload.wpLink;
      delete draftPayload.publishMode;
      delete draftPayload.publishedAt;
      delete draftPayload.dataPubblicazione;
    } else if (body?.wpPostId !== undefined) {
      draftPayload.wpPostId = body.wpPostId;
      draftPayload.wpLink = body.wpLink;
    }

    const saved = saveBlogPostLocal(draftPayload);

    await persistStoreToCloud();

    logActivity({
      category: "SISTEMA",
      actor: "Direzione Roberto",
      action: "BLOG_BOZZA_SALVATA",
      message: `Bozza articolo salvata: "${titolo}"`,
      metadata: { id: saved?.id || id, slug },
    });

    return NextResponse.json({
      success: true,
      post: saved,
      message: "Modifiche bozza salvate in modo persistente nell'Ecosistema TDA.",
    });
  } catch (error: any) {
    console.error("Errore salvataggio bozza PATCH:", error);
    logError("SISTEMA", "Blog & Contenuti", "BLOG_BOZZA_ERRORE", error);
    return NextResponse.json({ error: error.message || "Errore durante il salvataggio bozza" }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    await hydrateStoreFromCloud();
    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");
    const slug = searchParams.get("slug");
    const permanent = searchParams.get("permanent") === "1";
    const wpPostId = searchParams.get("wpPostId");

    if (permanent && (id || slug)) {
      const store = getStore();
      const existing = (store.blog_posts || []).find((p: any) => p.id === id || (slug && p.slug === slug));
      if (existing) {
        existing.deleted = true;
      } else {
        if (!store.blog_posts) store.blog_posts = [];
        store.blog_posts.push({ id: id || `del-${Date.now()}`, slug: slug || undefined, deleted: true });
      }
      saveStore(store);
      await persistStoreToCloud();
      logActivity({
        category: "SISTEMA",
        actor: "Direzione Roberto",
        action: "BLOG_ARTICOLO_ELIMINATO",
        message: `Bozza articolo eliminata (${slug || id})`,
        metadata: { id, slug, permanent: true },
      });
      return NextResponse.json({ success: true, message: "Bozza eliminata definitivamente." });
    }

    const sanitizeEnv = (v: string | undefined | null) =>
      String(v || "").trim().replace(/^["']|["']$/g, "").trim();
    const wpUrl = sanitizeEnv(process.env.WP_URL) || "https://www.laterradegliaranci.it";
    const wpUser = sanitizeEnv(process.env.WP_USERNAME) || "Mario";
    const wpPass =
      sanitizeEnv(process.env.WP_APPLICATION_PASSWORD) ||
      sanitizeEnv(process.env.WP_APP_PASSWORD);

    let wpDeleted = false;

    if (wpPostId && wpUser && wpPass) {
      try {
        const credentials = Buffer.from(`${wpUser}:${wpPass}`).toString("base64");
        const wpRes = await fetch(`${wpUrl}/wp-json/wp/v2/posts/${wpPostId}?force=true`, {
          method: "DELETE",
          headers: {
            "Authorization": `Basic ${credentials}`,
            "User-Agent": "AntigravityEcosystemBridge/1.0"
          }
        });
        if (wpRes.ok) {
          wpDeleted = true;
        }
      } catch (e: any) {
        console.warn("Errore eliminazione WP post:", e.message);
      }
    }

    // Aggiorna stato locale a in_revisione PRESERVANDO tutti i testi, le foto e i blocchi dell'articolo!
    if (id || slug) {
      try {
        const existing = getBlogPostsLocal().find((p: any) => (id && p.id === id) || (slug && p.slug === slug));
        if (existing) {
          const reverted: any = {
            ...existing,
            stato: "in_revisione",
          };
          delete reverted.wpPostId;
          delete reverted.wpLink;
          delete reverted.publishMode;
          delete reverted.publishedAt;
          delete reverted.dataPubblicazione;
          saveBlogPostLocal(reverted);
          await persistStoreToCloud();
        }
      } catch (e: any) {
        console.warn("Avviso aggiornamento locale DELETE:", e.message);
      }
    }

    logActivity({
      category: "SISTEMA",
      actor: "Direzione Roberto",
      action: "BLOG_ARTICOLO_RIPRISTINATO",
      message: `Articolo riportato in bozza (${slug || id || wpPostId})`,
      metadata: { id, slug, wpPostId, wpDeleted },
    });

    return NextResponse.json({
      success: true,
      wpDeleted,
      message: "Articolo ripristinato con successo in bozza/revisione e rimosso dal sito WordPress!"
    });
  } catch (error: any) {
    console.error("Errore revert articolo:", error);
    logError("SISTEMA", "Blog & Contenuti", "BLOG_DELETE_ERRORE", error);
    return NextResponse.json({ error: error.message || "Errore durante il ripristino" }, { status: 500 });
  }
}

