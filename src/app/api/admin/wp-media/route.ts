import { NextRequest, NextResponse } from "next/server";
import { uploadImageToR2 } from "@/lib/r2";
import { logActivity, logError } from "@/lib/blackbox";
import path from "path";

const MAX_IMAGE_BYTES = 15 * 1024 * 1024; // 15 MB
const ALLOWED_IMAGE_MIMES: Record<string, { ext: string; contentType: string }> = {
  "image/jpeg": { ext: ".jpg", contentType: "image/jpeg" },
  "image/jpg": { ext: ".jpg", contentType: "image/jpeg" },
  "image/pjpeg": { ext: ".jpg", contentType: "image/jpeg" },
  "image/png": { ext: ".png", contentType: "image/png" },
  "image/webp": { ext: ".webp", contentType: "image/webp" },
  "image/avif": { ext: ".avif", contentType: "image/avif" },
  "image/gif": { ext: ".gif", contentType: "image/gif" },
};
const EXT_TO_IMAGE_INFO: Record<string, { ext: string; contentType: string }> = {
  ".jpg": { ext: ".jpg", contentType: "image/jpeg" },
  ".jpeg": { ext: ".jpg", contentType: "image/jpeg" },
  ".png": { ext: ".png", contentType: "image/png" },
  ".webp": { ext: ".webp", contentType: "image/webp" },
  ".avif": { ext: ".avif", contentType: "image/avif" },
  ".gif": { ext: ".gif", contentType: "image/gif" },
};

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const page = searchParams.get("page") || "1";
  const search = searchParams.get("search") || "";

  try {
    let wpUrl = `https://www.laterradegliaranci.it/wp-json/wp/v2/media?media_type=image&per_page=50&page=${page}`;
    if (search) {
      wpUrl += `&search=${encodeURIComponent(search)}`;
    }

    const res = await fetch(wpUrl, {
      headers: {
        "User-Agent": "AntigravityEcosystemBridge/1.0"
      },
      next: { revalidate: 60 }
    });

    if (res.ok) {
      const data = await res.json();
      const formatted = data.map((m: any) => ({
        id: m.id,
        title: m.title?.rendered || `Media #${m.id}`,
        url: m.source_url,
        thumbnail: m.media_details?.sizes?.thumbnail?.source_url || m.source_url
      }));
      return NextResponse.json({ success: true, media: formatted });
    }
  } catch (e: any) {
    console.warn("WP Media fetch fallback:", e.message);
  }

  // Fallback curated media assets from La Terra degli Aranci
  const fallbackMedia = [
    {
      id: 101,
      title: "Menu Vegano Eco-Chic TDA",
      url: "https://laterradegliaranci.it/wp-content/uploads/2025/01/73dc0729e7c1e25df7e0fb1625acd89f.jpg",
      thumbnail: "https://laterradegliaranci.it/wp-content/uploads/2025/01/73dc0729e7c1e25df7e0fb1625acd89f.jpg"
    },
    {
      id: 102,
      title: "Piatto Gourmet Plant-Based",
      url: "https://laterradegliaranci.it/wp-content/uploads/2025/01/c42f8af69b00ef4678797b3b0241ac2e.jpg",
      thumbnail: "https://laterradegliaranci.it/wp-content/uploads/2025/01/c42f8af69b00ef4678797b3b0241ac2e.jpg"
    },
    {
      id: 103,
      title: "Sala Ricevimenti La Terra degli Aranci",
      url: "https://laterradegliaranci.it/wp-content/uploads/2024/07/sala-terradegliaranci.jpg",
      thumbnail: "https://laterradegliaranci.it/wp-content/uploads/2024/07/sala-terradegliaranci.jpg"
    },
    {
      id: 104,
      title: "Giardino delle Promesse Cerimonia",
      url: "/media/project-builder/giardino_promesse_hero.jpg",
      thumbnail: "/media/project-builder/giardino_promesse_hero.jpg"
    },
    {
      id: 105,
      title: "Agrumeto Storico e Parco 6000mq",
      url: "https://laterradegliaranci.it/wp-content/uploads/2024/07/parco-agrumeto.jpg",
      thumbnail: "https://laterradegliaranci.it/wp-content/uploads/2024/07/parco-agrumeto.jpg"
    }
  ];

  return NextResponse.json({ success: true, media: fallbackMedia });
}

export async function POST(request: NextRequest) {
  try {
    const formData = await request.formData();
    const file = formData.get("file") as File | null;

    if (!file) {
      return NextResponse.json({ error: "Nessun file caricato" }, { status: 400 });
    }

    if (file.size > MAX_IMAGE_BYTES) {
      return NextResponse.json(
        { error: "Immagine troppo grande (massimo 15 MB)" },
        { status: 413 }
      );
    }

    const rawMime = (file.type || "").toLowerCase().trim();
    const rawExt = path.extname(file.name || "").toLowerCase();

    if (rawMime === "image/heic" || rawMime === "image/heif" || rawExt === ".heic" || rawExt === ".heif") {
      return NextResponse.json(
        {
          error:
            "Formato HEIC/HEIF non supportato direttamente dal web: esporta la foto in JPG/PNG oppure ricaricala da browser aggiornato.",
        },
        { status: 400 }
      );
    }

    const resolvedFormat =
      ALLOWED_IMAGE_MIMES[rawMime] ||
      ((!rawMime || rawMime === "application/octet-stream") ? EXT_TO_IMAGE_INFO[rawExt] : undefined);

    if (!resolvedFormat) {
      return NextResponse.json(
        { error: "Formato immagine non supportato. Consentiti: JPEG, PNG, WebP, AVIF, GIF." },
        { status: 400 }
      );
    }

    const bytes = await file.arrayBuffer();
    const buffer = Buffer.from(bytes);
    if (buffer.byteLength === 0) {
      return NextResponse.json({ error: "Immagine vuota" }, { status: 400 });
    }

    const rawBase = path.basename(file.name || "upload", path.extname(file.name || ""));
    const cleanBase = rawBase.replace(/[^a-zA-Z0-9-_]/g, "_") || "image";
    const fileName = `media/blog/${Date.now()}_${cleanBase}${resolvedFormat.ext}`;

    try {
      const publicUrl = await uploadImageToR2(buffer, fileName, resolvedFormat.contentType);
      logActivity({
        category: "SISTEMA",
        actor: "Blog & Contenuti",
        action: "MEDIA_CARICATO",
        message: `Immagine caricata su R2: ${file.name || fileName}`,
        metadata: { fileName, sizeBytes: buffer.byteLength, contentType: resolvedFormat.contentType, url: publicUrl },
      });
      return NextResponse.json({
        success: true,
        url: publicUrl,
        title: file.name,
        source: "r2"
      });
    } catch (r2Err: unknown) {
      const msg = r2Err instanceof Error ? r2Err.message : String(r2Err);
      console.error("Errore upload Cloudflare R2:", msg);
      logError("SISTEMA", "Blog & Contenuti", "MEDIA_UPLOAD_ERRORE", r2Err, { fileName });
      return NextResponse.json(
        { success: false, error: "Errore upload su Cloudflare R2" },
        { status: 502 }
      );
    }
  } catch (error: any) {
    console.error("Errore upload immagine:", error);
    logError("SISTEMA", "Blog & Contenuti", "MEDIA_UPLOAD_ERRORE", error);
    return NextResponse.json({ error: error.message || "Errore durante il caricamento" }, { status: 500 });
  }
}
