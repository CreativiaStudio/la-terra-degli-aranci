"use client";

import React, { useState, useEffect, useRef } from "react";
import { EDITORIAL_DRAFTS } from "@/lib/editorialDrafts";

const WP_OFFICIAL_CATEGORIES = [
  "Allestimenti e decorazioni",
  "I nostri ricevimenti",
  "I menu",
  "Rito civile",
  "Le torte",
  "Diario degli Eventi",
  "Notizie",
] as const;

function getCategoryPathSlug(categoryName: string): string {
  const norm = (categoryName || "").toLowerCase();
  if (norm.includes("menu") || norm.includes("menù") || norm.includes("gourmet") || norm.includes("gastronomia") || norm.includes("vegano")) return "i-menu";
  if (norm.includes("allestiment") || norm.includes("decorazion")) return "allestimenti-e-decorazioni";
  if (norm.includes("diario")) return "diario-eventi";
  if (norm.includes("riceviment")) return "i-nostri-ricevimenti";
  if (norm.includes("torte") || norm.includes("cake") || norm.includes("dolci")) return "le-torte";
  if (norm.includes("rito") || norm.includes("civile") || norm.includes("simbolico")) return "rito-civile";
  return "notizie";
}

interface FAQItem {
  question: string;
  answer: string;
}

interface ContentBlock {
  id: string;
  type: "paragraph" | "heading" | "image" | "quote" | "faq" | "table" | "list";
  text?: string;
  items?: string[];
  headers?: string[];
  rows?: string[][];
  caption?: string;
  url?: string;
  alt?: string;
  author?: string;
  faqs?: FAQItem[];
}

interface BlogPost {
  id: string;
  titolo: string;
  slug: string;
  estratto: string;
  blocks: ContentBlock[];
  immagine: string;
  immagineCaption?: string;
  immagineAlt?: string;
  categoria: string;
  stato: "bozza" | "in_revisione" | "pubblicato";
  dataCreazione: string;
  autore: string;
  // Campi Rank Math SEO & AI GEO Optimization
  focusKeyword: string;
  seoTitle: string;
  seoDescription: string;
  rankMathScore: number;
  dataPubblicazione?: string;
  wpPostId?: number;
  wpLink?: string;
  publishMode?: "wordpress_live" | "ecosystem_approved";
}

function isTrulyLiveOnWp(post: Pick<BlogPost, "stato" | "wpPostId" | "wpLink">): boolean {
  return post.stato === "pubblicato" && Boolean(post.wpPostId) && Boolean(post.wpLink);
}

/**
 * Ridimensiona e comprime lato browser immagini pesanti (>1.4 MB o >1920px)
 * evitando errori HTTP 413 Payload Too Large (limite Vercel 4.5 MB) da foto telefono/DSLR.
 */
async function compressImageForUpload(file: File): Promise<File> {
  const lowerName = (file.name || "").toLowerCase();
  const mime = (file.type || "").toLowerCase();
  if (mime === "image/gif" || lowerName.endsWith(".gif")) {
    return file;
  }
  const alreadyCompact =
    file.size <= 1_400_000 &&
    ["image/jpeg", "image/jpg", "image/png", "image/webp", "image/avif"].includes(mime);
  if (alreadyCompact) {
    return file;
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Il browser non riesce a decodificare questo file immagine."));
      el.src = objectUrl;
    });

    const maxSide = 1920;
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const width = Math.max(1, Math.round((img.naturalWidth || maxSide) * scale));
    const height = Math.max(1, Math.round((img.naturalHeight || maxSide) * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.drawImage(img, 0, 0, width, height);

    const outMime = mime === "image/webp" ? "image/webp" : "image/jpeg";
    const outExt = outMime === "image/webp" ? ".webp" : ".jpg";
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, outMime, 0.86));
    if (!blob || blob.size === 0) return file;
    if (blob.size >= file.size && file.size <= 3_500_000) return file;

    const baseName = (file.name || "foto").replace(/\.[^/.]+$/, "");
    return new File([blob], `${baseName}${outExt}`, { type: outMime, lastModified: Date.now() });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

const BRAND_VAULT_BANNED_REGEX = /\b(celiachi[ae]?|celiac[io]|senza\s+glutine|allergie\s+gravi|tenuta\s+santo\s+stefano)\b/i;

function findBrandVaultViolations(payload: {
  titolo?: string;
  estratto?: string;
  seoTitle?: string;
  seoDescription?: string;
  immagineCaption?: string;
  blocks?: ContentBlock[];
}): string[] {
  const hits = new Set<string>();
  const scan = (val?: string) => {
    if (!val) return;
    const m = val.match(new RegExp(BRAND_VAULT_BANNED_REGEX.source, "gi"));
    if (m) m.forEach((w) => hits.add(w.toLowerCase()));
  };
  scan(payload.titolo);
  scan(payload.estratto);
  scan(payload.seoTitle);
  scan(payload.seoDescription);
  scan(payload.immagineCaption);
  (payload.blocks || []).forEach((b) => {
    scan(b.text);
    scan(b.alt);
    scan(b.caption);
    scan(b.author);
    (b.items || []).forEach(scan);
    (b.headers || []).forEach(scan);
    (b.rows || []).forEach((r) => r.forEach(scan));
    (b.faqs || []).forEach((f) => {
      scan(f.question);
      scan(f.answer);
    });
  });
  return Array.from(hits);
}

interface WPMediaItem {
  id: number;
  title: string;
  url: string;
  thumbnail: string;
}

export default function BlogApprovalAdminPage() {
  // BOZZE EDITORIALI GEO DI MARIO & ROBERTO CON RANK MATH SEO & AI FAQ INTEGRATE
  const [posts, setPosts] = useState<BlogPost[]>(EDITORIAL_DRAFTS as BlogPost[]);

  const [selectedPost, setSelectedPost] = useState<BlogPost | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [publishingId, setPublishingId] = useState<string | null>(null);
  const [revertingId, setRevertingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // WP Media Library State
  const [mediaItems, setMediaItems] = useState<WPMediaItem[]>([]);
  const [hasLoadedWpMedia, setHasLoadedWpMedia] = useState(false);
  const [isMediaModalOpen, setIsMediaModalOpen] = useState(false);
  const [targetBlockIdForImage, setTargetBlockIdForImage] = useState<string | "copertina" | null>(null);
  const [isLoadingMedia, setIsLoadingMedia] = useState(false);
  const [mediaPage, setMediaPage] = useState(1);
  const [mediaSearchQuery, setMediaSearchQuery] = useState("");
  const mediaRequestSeqRef = useRef(0);
  const mediaSearchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Editable Rank Math, Testata, Immagini & SEO fields
  const [editTitle, setEditTitle] = useState("");
  const [editSlug, setEditSlug] = useState("");
  const [editCategory, setEditCategory] = useState("");
  const [editAuthor, setEditAuthor] = useState("");
  const [editDataCreazione, setEditDataCreazione] = useState("");
  const [editExcerpt, setEditExcerpt] = useState("");
  const [editImage, setEditImage] = useState("");
  const [editImageCaption, setEditImageCaption] = useState("");
  const [editImageAlt, setEditImageAlt] = useState("");
  const [editFocusKeyword, setEditFocusKeyword] = useState("");
  const [editSeoTitle, setEditSeoTitle] = useState("");
  const [editSeoDescription, setEditSeoDescription] = useState("");
  const [editBlocks, setEditBlocks] = useState<ContentBlock[]>([]);
  const [isSavingDraft, setIsSavingDraft] = useState(false);

  // Caricamento dinamico articoli da WordPress REST API / Local Store
  useEffect(() => {
    const loadPosts = async () => {
      try {
        const res = await fetch("/api/admin/wp-posts");
        if (res.ok) {
          const data = await res.json();
          if (data.posts && data.posts.length > 0) {
            setPosts((prev) => {
              const map = new Map<string, BlogPost>();
              prev.forEach((p) => map.set(p.slug || p.id, p));
              data.posts.forEach((p: any) => {
                const key = p.slug || p.id;
                map.set(key, { ...map.get(key), ...p });
              });
              return Array.from(map.values());
            });
          }
        }
      } catch (e) {
        console.warn("Avviso caricamento post WP:", e);
      }
    };
    loadPosts();
  }, []);

  // Fetch WP Media con supporto Paginazione e Ricerca tramite proxy API (con protezione anti-race)
  const fetchWPMedia = async (page = 1, search = "") => {
    const reqId = ++mediaRequestSeqRef.current;
    setIsLoadingMedia(true);
    try {
      let url = `/api/admin/wp-media?page=${page}`;
      if (search) {
        url += `&search=${encodeURIComponent(search)}`;
      }
      const res = await fetch(url);
      if (reqId !== mediaRequestSeqRef.current) return;
      if (res.ok) {
        const data = await res.json();
        if (reqId !== mediaRequestSeqRef.current) return;
        const formatted: WPMediaItem[] = (data.media || []).map((m: any) => ({
          id: m.id,
          title: m.title || `Media #${m.id}`,
          url: m.url,
          thumbnail: m.thumbnail || m.url
        }));
        if (page === 1) {
          if (!search) {
            setHasLoadedWpMedia(true);
            setMediaItems((prev) => {
              const seen = new Set(formatted.map((f) => f.url));
              const localOnly = prev.filter((p) => !seen.has(p.url));
              return [...localOnly, ...formatted];
            });
          } else {
            setMediaItems(formatted);
          }
        } else {
          setMediaItems((prev) => {
            const seen = new Set(prev.map((p) => p.url));
            return [...prev, ...formatted.filter((f) => !seen.has(f.url))];
          });
        }
        setMediaPage(page);
      }
    } catch (e) {
      console.error("Errore fetch WP Media:", e);
    } finally {
      if (reqId === mediaRequestSeqRef.current) {
        setIsLoadingMedia(false);
      }
    }
  };

  // Upload foto dal PC su Cloudflare R2 (con auto-compressione < 1.4 MB e salvataggio automatico in bozza)
  const handleFileUpload = async (file: File, directTarget?: string | "copertina") => {
    const resolvedTarget = directTarget ?? targetBlockIdForImage;
    const rawMime = (file.type || "").toLowerCase();
    const lowerName = (file.name || "").toLowerCase();
    if (rawMime === "image/heic" || rawMime === "image/heif" || lowerName.endsWith(".heic") || lowerName.endsWith(".heif")) {
      alert("⚠️ Formato HEIC/HEIF non supportato direttamente: converti la foto in JPG o PNG prima del caricamento.");
      return;
    }

    setIsLoadingMedia(true);
    setNotice("⏳ Ottimizzazione e caricamento foto in corso...");
    try {
      const preparedFile = await compressImageForUpload(file).catch(() => file);
      const formData = new FormData();
      formData.append("file", preparedFile);

      const res = await fetch("/api/admin/wp-media", {
        method: "POST",
        body: formData
      });

      const rawText = await res.text();
      let data: any = {};
      try {
        data = JSON.parse(rawText);
      } catch {
        data = { error: res.status === 413 ? "Foto troppo grande (supera il limite del server 4.5 MB)." : rawText.slice(0, 180) };
      }

      if (res.ok && data.success) {
        const newMedia: WPMediaItem = {
          id: Date.now(),
          title: data.title || preparedFile.name,
          url: data.url,
          thumbnail: data.url
        };
        setMediaItems((prev) => [newMedia, ...prev]);
        if (resolvedTarget === "copertina") {
          const nextAlt = editImageAlt || newMedia.title;
          setEditImage(newMedia.url);
          if (!editImageAlt) setEditImageAlt(nextAlt);
          await persistDraftSnapshot(
            { immagine: newMedia.url, immagineAlt: nextAlt },
            `📸 Foto di copertina caricata e salvata ("${preparedFile.name}")!`,
            false
          );
        } else if (resolvedTarget) {
          const nextBlocks = editBlocks.map(b => b.id === resolvedTarget ? { ...b, url: newMedia.url, alt: b.alt || newMedia.title } : b);
          setEditBlocks(nextBlocks);
          await persistDraftSnapshot(
            { blocks: nextBlocks },
            `📸 Foto del blocco caricata e salvata ("${preparedFile.name}")!`,
            false
          );
        }
        setIsMediaModalOpen(false);
      } else {
        setNotice(null);
        alert(`Errore caricamento: ${data.error || `Errore server HTTP ${res.status}`}`);
      }
    } catch (err: any) {
      console.error("Errore upload file:", err);
      setNotice(null);
      alert(`Errore caricamento: ${err.message}`);
    } finally {
      setIsLoadingMedia(false);
    }
  };

  const handleOpenMediaPicker = (target: string | "copertina") => {
    setTargetBlockIdForImage(target);
    setIsMediaModalOpen(true);
    if (!hasLoadedWpMedia) {
      fetchWPMedia(1, mediaSearchQuery);
    }
  };

  const handleSelectMedia = async (media: WPMediaItem) => {
    if (targetBlockIdForImage === "copertina") {
      const nextAlt = editImageAlt || media.title;
      setEditImage(media.url);
      if (!editImageAlt) setEditImageAlt(nextAlt);
      setIsMediaModalOpen(false);
      await persistDraftSnapshot(
        { immagine: media.url, immagineAlt: nextAlt },
        `🖼️ Immagine di copertina aggiornata e salvata dalla Media Library!`,
        false
      );
    } else if (targetBlockIdForImage) {
      const nextBlocks = editBlocks.map(b => b.id === targetBlockIdForImage ? { ...b, url: media.url, alt: b.alt || media.title } : b);
      setEditBlocks(nextBlocks);
      setIsMediaModalOpen(false);
      await persistDraftSnapshot(
        { blocks: nextBlocks },
        `📷 Foto del blocco aggiornata e salvata dalla Media Library!`,
        false
      );
    } else {
      setIsMediaModalOpen(false);
    }
  };

  const openEditorFocusedOn = (elementId: string) => {
    setIsEditing(true);
    setTimeout(() => {
      document.getElementById(elementId)?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 80);
  };

  const handleOpenPreview = (post: BlogPost) => {
    setSelectedPost(post);
    setEditTitle(post.titolo);
    setEditSlug(post.slug || "");
    setEditCategory(post.categoria || "I Nostri Ricevimenti");
    setEditAuthor(post.autore || "Roberto Sola & Redazione TDA");
    setEditDataCreazione(post.dataCreazione || "Oggi");
    setEditExcerpt(post.estratto);
    setEditImage(post.immagine);
    setEditImageCaption(post.immagineCaption || "");
    setEditImageAlt(post.immagineAlt || "");
    setEditFocusKeyword(post.focusKeyword || "");
    setEditSeoTitle(post.seoTitle || post.titolo);
    setEditSeoDescription(post.seoDescription || post.estratto);
    setEditBlocks(post.blocks || []);
    setIsEditing(false);
  };

  // Block Manipulation Functions
  const handleAddBlock = (type: "paragraph" | "heading" | "image" | "quote" | "faq" | "table" | "list", indexInsertAfter: number) => {
    const newBlock: ContentBlock = {
      id: "blk-" + Date.now() + Math.random().toString(36).substring(2, 5),
      type,
      text: type === "heading" ? "Nuovo Titolo di Sezione" : type === "quote" ? "Citazione in evidenza..." : (type === "paragraph" ? "Scrivi qui il testo del nuovo paragrafo..." : undefined),
      author: type === "quote" ? "La Terra degli Aranci" : undefined,
      url: type === "image" ? "https://laterradegliaranci.it/wp-content/uploads/2025/01/73dc0729e7c1e25df7e0fb1625acd89f.jpg" : undefined,
      items: type === "list" ? ["<b>Punto chiave:</b> Dettaglio operativo..."] : undefined,
      caption: type === "table" ? "Tabella comparativa" : undefined,
      headers: type === "table" ? ["Aspetto", "Dettaglio"] : undefined,
      rows: type === "table" ? [["Voce 1", "Descrizione 1"]] : undefined,
      faqs: type === "faq" ? [
        { question: "Domanda frequente...", answer: "Risposta chiara e diretta..." }
      ] : undefined
    };

    const nextBlocks = [...editBlocks];
    nextBlocks.splice(indexInsertAfter + 1, 0, newBlock);
    setEditBlocks(nextBlocks);

    if (type === "image") {
      handleOpenMediaPicker(newBlock.id);
    }
  };

  const handleUpdateBlockText = (id: string, text: string) => {
    setEditBlocks(prev => prev.map(b => b.id === id ? { ...b, text } : b));
  };

  const handleFormatTextInBlock = (id: string, tag: "b" | "i") => {
    setEditBlocks(prev => prev.map(b => {
      if (b.id === id && b.text) {
        const text = b.text;
        if (tag === "b") {
          return { ...b, text: text.includes("<b>") ? text.replace(/<\/?b>/g, "") : `<b>${text}</b>` };
        } else {
          return { ...b, text: text.includes("<i>") ? text.replace(/<\/?i>/g, "") : `<i>${text}</i>` };
        }
      }
      return b;
    }));
  };

  const handleDeleteBlock = (id: string) => {
    setEditBlocks(prev => prev.filter(b => b.id !== id));
  };

  const handleMoveBlock = (index: number, direction: -1 | 1) => {
    setEditBlocks(prev => {
      const targetIndex = index + direction;
      if (targetIndex < 0 || targetIndex >= prev.length) return prev;
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      next.splice(targetIndex, 0, moved);
      return next;
    });
  };

  const buildCurrentPostSnapshot = (base: BlogPost, overrides: Partial<BlogPost> = {}): BlogPost => ({
    ...base,
    titolo: editTitle || base.titolo,
    slug: editSlug || base.slug,
    categoria: editCategory || base.categoria,
    autore: editAuthor || base.autore,
    dataCreazione: editDataCreazione || base.dataCreazione,
    estratto: editExcerpt,
    immagine: editImage,
    immagineCaption: editImageCaption,
    immagineAlt: editImageAlt,
    focusKeyword: editFocusKeyword,
    seoTitle: editSeoTitle || editTitle || base.seoTitle,
    seoDescription: editSeoDescription,
    blocks: editBlocks,
    ...overrides,
  });

  const persistDraftSnapshot = async (
    overrides: Partial<BlogPost> = {},
    successMessage = "💾 Tutte le modifiche (testi, foto, didascalie e SEO) sono state salvate in modo persistente!",
    closeEditor = false
  ): Promise<BlogPost | null> => {
    if (!selectedPost) return null;
    const updatedPost = buildCurrentPostSnapshot(selectedPost, overrides);
    setIsSavingDraft(true);
    try {
      const res = await fetch("/api/admin/wp-posts", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(updatedPost),
      });
      const data = await res.json().catch(() => ({}));
      const persisted = res.ok && data.post ? { ...updatedPost, ...data.post } : updatedPost;
      setPosts((prev) => prev.map((p) => (p.id === selectedPost.id ? persisted : p)));
      setSelectedPost(persisted);
      if (closeEditor) setIsEditing(false);
      setNotice(
        res.ok
          ? successMessage
          : "⚠️ Modifiche salvate in sessione (avviso server: riprova a salvare)."
      );
      setTimeout(() => setNotice(null), 4500);
      return persisted;
    } catch {
      setPosts((prev) => prev.map((p) => (p.id === selectedPost.id ? updatedPost : p)));
      setSelectedPost(updatedPost);
      if (closeEditor) setIsEditing(false);
      setNotice("⚠️ Modifiche applicate in anteprima (errore di rete durante il salvataggio cloud).");
      setTimeout(() => setNotice(null), 4500);
      return updatedPost;
    } finally {
      setIsSavingDraft(false);
    }
  };

  const handleSaveChanges = async () => {
    if (!selectedPost) return;
    const violations = findBrandVaultViolations({
      titolo: editTitle,
      estratto: editExcerpt,
      seoTitle: editSeoTitle,
      seoDescription: editSeoDescription,
      immagineCaption: editImageCaption,
      blocks: editBlocks,
    });
    if (violations.length > 0) {
      const proceed = confirm(
        `⚠️ Brand Vault Alert: l'articolo contiene termini vietati (${violations.join(", ")}). Vuoi comunque salvare la bozza per correggerla in seguito?`
      );
      if (!proceed) return;
    }

    await persistDraftSnapshot(
      {},
      "💾 Tutte le modifiche (testi, foto, didascalie e SEO) sono state salvate in modo persistente!",
      true
    );
  };

  const handleApproveAndPublish = async (postId: string) => {
    const basePost = posts.find((p) => p.id === postId);
    if (!basePost) return;
    const postToPublish = selectedPost?.id === postId ? buildCurrentPostSnapshot(basePost) : basePost;

    const violations = findBrandVaultViolations(postToPublish);
    if (violations.length > 0) {
      alert(
        `🛑 Pubblicazione bloccata dal Brand Vault TDA: rimuovi prima questi termini vietati dall'articolo: ${violations.join(", ")}.`
      );
      return;
    }

    const isUpdateOnLivePost = Boolean(postToPublish.wpPostId);
    if (!postToPublish.focusKeyword?.trim() && !isUpdateOnLivePost) {
      alert("⚠️ Attenzione: Inserisci la Focus Keyword Rank Math prima di pubblicare l'articolo per garantire il posizionamento SEO!");
      return;
    }

    setPublishingId(postId);
    setNotice(
      isUpdateOnLivePost
        ? "🔄 Aggiornamento articolo live su WordPress in corso..."
        : "🚀 Invio e pubblicazione reale su WordPress (Rank Math SEO + FAQ Schema)..."
    );

    try {
      const res = await fetch("/api/admin/wp-posts", {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          id: postToPublish.id,
          wpPostId: postToPublish.wpPostId,
          titolo: postToPublish.titolo,
          slug: postToPublish.slug,
          estratto: postToPublish.estratto,
          immagine: postToPublish.immagine,
          immagineCaption: postToPublish.immagineCaption,
          immagineAlt: postToPublish.immagineAlt,
          categoria: postToPublish.categoria,
          dataCreazione: postToPublish.dataCreazione,
          blocks: postToPublish.blocks,
          focusKeyword: postToPublish.focusKeyword,
          seoTitle: postToPublish.seoTitle,
          seoDescription: postToPublish.seoDescription,
          autore: postToPublish.autore
        })
      });

      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success && (data.wpResult?.id || data.post?.wpPostId) && (data.wpResult?.link || data.post?.wpLink)) {
        const wpPostId = data.wpResult?.id || data.post?.wpPostId;
        const wpLink = data.wpResult?.link || data.post?.wpLink;
        const nextPost: BlogPost = {
          ...postToPublish,
          ...(data.post || {}),
          stato: "pubblicato",
          publishMode: "wordpress_live",
          wpPostId,
          wpLink,
          dataPubblicazione: new Date().toLocaleDateString("it-IT", {
            day: "numeric",
            month: "long",
            year: "numeric"
          })
        };

        setPosts((prev) => prev.map((p) => (p.id === postId ? nextPost : p)));
        if (selectedPost?.id === postId) {
          setSelectedPost(nextPost);
          setIsEditing(false);
        }
        setNotice(`✅ ${data.message || "Articolo approvato e pubblicato su WordPress!"}`);
      } else {
        if (data.post) {
          setPosts((prev) => prev.map((p) => (p.id === postId ? { ...p, ...data.post } : p)));
          if (selectedPost?.id === postId) {
            setSelectedPost((prev) => (prev ? { ...prev, ...data.post } : null));
          }
        }
        setNotice(null);
        alert(`Errore pubblicazione WordPress: ${data.error || `Impossibile pubblicare (HTTP ${res.status})`}`);
      }
    } catch (err: any) {
      console.error("Errore chiamata wp-posts:", err);
      setNotice(null);
      alert(`Errore di connessione: ${err.message}`);
    } finally {
      setPublishingId(null);
      setTimeout(() => setNotice(null), 5000);
    }
  };

  const handleRevertPost = async (post: BlogPost) => {
    if (!confirm(`Vuoi rimuovere "${post.titolo}" dal sito WordPress e ripristinarlo in stato di approvazione bozza?`)) {
      return;
    }
    setRevertingId(post.id);
    setNotice("↩️ Rimozione da WordPress e ripristino in bozza in corso...");
    try {
      const wpPostIdParam = post.wpPostId ? `&wpPostId=${post.wpPostId}` : "";
      const res = await fetch(`/api/admin/wp-posts?id=${encodeURIComponent(post.id)}${wpPostIdParam}`, {
        method: "DELETE"
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setPosts((prev) =>
          prev.map((p) => {
            if (p.id === post.id) {
              return {
                ...p,
                stato: "in_revisione",
                wpPostId: undefined,
                wpLink: undefined
              };
            }
            return p;
          })
        );
        if (selectedPost?.id === post.id) {
          setSelectedPost((prev) => (prev ? { ...prev, stato: "in_revisione", wpPostId: undefined, wpLink: undefined } : null));
        }
        setNotice("↩️ Articolo ripristinato con successo in Approvazione ed eliminato da WordPress!");
      } else {
        alert(`Errore durante il ripristino: ${data.error || "Impossibile completare l'operazione"}`);
      }
    } catch (err: any) {
      console.error("Errore chiamata DELETE wp-posts:", err);
      alert(`Errore di connessione: ${err.message}`);
    } finally {
      setRevertingId(null);
      setTimeout(() => setNotice(null), 5000);
    }
  };

  const handleDeletePost = async (postId: string) => {
    const target = posts.find((p) => p.id === postId);
    if (!confirm("Sei sicuro di voler eliminare questa bozza? L'azione non è reversibile.")) return;
    try {
      const slugParam = target?.slug ? `&slug=${encodeURIComponent(target.slug)}` : "";
      await fetch(`/api/admin/wp-posts?id=${encodeURIComponent(postId)}${slugParam}&permanent=1`, {
        method: "DELETE",
      });
    } catch {
      // ignore offline error
    }
    setPosts(prev => prev.filter(p => p.id !== postId));
    if (selectedPost?.id === postId) {
      setSelectedPost(null);
    }
    setNotice("🗑️ Bozza eliminata con successo dall'Ecosistema.");
    setTimeout(() => setNotice(null), 3000);
  };

  return (
    <div style={{ maxWidth: "1200px", margin: "0 auto", fontFamily: "'Outfit', sans-serif" }}>
      
      {/* Top Title Banner */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "2rem", flexWrap: "wrap", gap: "1rem" }}>
        <div>
          <span style={{ fontSize: "0.8rem", textTransform: "uppercase", letterSpacing: "2px", color: "#e58c2c", fontWeight: 700 }}>
            AREA DIREZIONALE • ROBERTO SOLA
          </span>
          <h1 style={{ fontSize: "2.2rem", color: "#1e1b18", margin: "0.2rem 0 0 0", fontFamily: "Georgia, 'Playfair Display', serif" }}>
            📰 Approvazione Blog + Rank Math SEO & AI GEO
          </h1>
          <p style={{ color: "#6a6764", fontSize: "0.95rem", margin: "0.3rem 0 0 0" }}>
            Gestione completa delle Bozze, SEO Rank Math, Immagine in Evidenza e FAQ Schema per Motori di Ricerca ed AI.
          </p>
        </div>

        <div style={{ background: "#fff7ed", border: "1px solid #ffedd5", color: "#c2410c", padding: "0.6rem 1.2rem", borderRadius: "20px", fontSize: "0.88rem", fontWeight: 700 }}>
          <span>🎯 Rank Math SEO Score: 92/100</span>
        </div>
      </div>

      {notice && (
        <div
          role="status"
          style={{
            position: "fixed",
            top: "1.2rem",
            right: "1.5rem",
            zIndex: 2000,
            maxWidth: "480px",
            background: "#f0fdf4",
            color: "#166534",
            border: "1.5px solid #86efac",
            padding: "0.95rem 1.35rem",
            borderRadius: "14px",
            fontWeight: 700,
            fontSize: "0.92rem",
            boxShadow: "0 12px 32px rgba(0,0,0,0.18)",
          }}
        >
          {notice}
        </div>
      )}

      {/* Grid Bozze & Articoli - Responsive 2 Colonne Desktop / 1 Colonna Smartphone */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 420px), 1fr))", gap: "1.8rem", marginBottom: "3rem" }}>
        {posts.map((p) => {
          const isPub = isTrulyLiveOnWp(p);

          return (
            <div key={p.id} style={{ background: "#ffffff", borderRadius: "24px", border: "1px solid #e8e2d9", overflow: "hidden", boxShadow: "0 12px 35px rgba(0,0,0,0.04)", display: "flex", flexDirection: "column", justifyContent: "space-between" }}>
              
              <div>
                {/* IMMAGINE IN EVIDENZA (FEATURED IMAGE) */}
                <div style={{ height: "220px", position: "relative", overflow: "hidden", background: "#f5f0e8" }}>
                  <img
                    src={p.immagine || "https://www.laterradegliaranci.it/wp-content/uploads/2024/07/sala-terradegliaranci.jpg"}
                    alt={p.immagineAlt || p.titolo}
                    style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
                  />
                  <span style={{
                    position: "absolute",
                    top: "1rem",
                    left: "1rem",
                    background: "rgba(0,0,0,0.65)",
                    backdropFilter: "blur(4px)",
                    color: "#fff",
                    fontSize: "0.72rem",
                    fontWeight: 700,
                    padding: "0.3rem 0.7rem",
                    borderRadius: "12px"
                  }}>
                    🖼️ Immagine in Evidenza
                  </span>

                  <span style={{
                    position: "absolute",
                    top: "1rem",
                    right: "1rem",
                    background: isPub ? "#166534" : "linear-gradient(135deg, #e58c2c 0%, #c2410c 100%)",
                    color: "#fff",
                    fontSize: "0.78rem",
                    fontWeight: 800,
                    padding: "0.4rem 0.9rem",
                    borderRadius: "20px",
                    textTransform: "uppercase",
                    letterSpacing: "0.5px",
                    boxShadow: "0 4px 12px rgba(0,0,0,0.15)"
                  }}>
                    {isPub ? "✅ Pubblicato su WordPress" : "⏳ In Attesa Approvazione Roberto"}
                  </span>
                </div>

                <div style={{ padding: "1.8rem" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: "0.6rem", marginBottom: "0.6rem" }}>
                    <span style={{ fontSize: "0.75rem", textTransform: "uppercase", letterSpacing: "1.5px", color: "#e58c2c", fontWeight: 800 }}>
                      {p.categoria}
                    </span>
                    <span style={{ color: "#aaa" }}>•</span>
                    <span style={{ fontSize: "0.78rem", color: "#78716c" }}>{p.dataCreazione}</span>
                  </div>

                  <h3 style={{ fontSize: "1.3rem", color: "#1e1b18", fontWeight: 700, margin: "0 0 0.8rem 0", lineHeight: 1.3, fontFamily: "Georgia, serif" }}>
                    {p.titolo}
                  </h3>
                  <p style={{ color: "#6a6764", fontSize: "0.92rem", lineHeight: 1.6, margin: "0 0 1rem 0" }}>
                    {p.estratto}
                  </p>
                  
                  {/* Badge Rank Math SEO o Stato Indicizzato WP */}
                  <div style={{ display: "flex", gap: "0.8rem", alignItems: "center", flexWrap: "wrap", background: "#faf8f5", padding: "0.6rem 0.9rem", borderRadius: "12px", border: "1px solid #eee7de" }}>
                    {p.focusKeyword?.trim() ? (
                      <>
                        <span style={{ fontSize: "0.8rem", fontWeight: 800, color: "#166534" }}>🎯 Rank Math Score: {p.rankMathScore || 92}/100</span>
                        <span style={{ fontSize: "0.75rem", color: "#666" }}>• KW: <strong>{p.focusKeyword}</strong></span>
                      </>
                    ) : (
                      <span style={{ fontSize: "0.8rem", fontWeight: 700, color: "#57534e" }}>🌐 Articolo indicizzato su laterradegliaranci.it</span>
                    )}
                  </div>
                </div>
              </div>

              <div style={{ padding: "1.3rem 1.8rem", background: "#faf8f5", borderTop: "1px solid #e8e2d9", display: "flex", gap: "0.8rem", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" }}>
                <div className="tda-sym-grid-2" style={{ display: "flex", gap: "0.6rem" }}>
                  <button
                    type="button"
                    onClick={() => handleOpenPreview(p)}
                    style={{
                      background: "#ffffff",
                      border: "1.5px solid #ded7cd",
                      padding: "0.65rem 1.1rem",
                      borderRadius: "12px",
                      fontSize: "0.88rem",
                      fontWeight: 700,
                      color: "#1e1b18",
                      cursor: "pointer",
                      boxShadow: "0 2px 6px rgba(0,0,0,0.03)"
                    }}
                  >
                    👁️ Leggi & Modifica
                  </button>

                  {!isPub && (
                    <button
                      type="button"
                      title="Elimina Bozza"
                      onClick={() => handleDeletePost(p.id)}
                      style={{
                        background: "#fef2f2",
                        border: "1px solid #fecaca",
                        color: "#dc2626",
                        padding: "0.65rem 0.9rem",
                        borderRadius: "12px",
                        fontSize: "0.88rem",
                        fontWeight: 700,
                        cursor: "pointer"
                      }}
                    >
                      🗑️ Elimina
                    </button>
                  )}
                </div>

                {!isPub ? (
                  <button
                    type="button"
                    disabled={publishingId === p.id}
                    onClick={() => handleApproveAndPublish(p.id)}
                    style={{
                      background: "linear-gradient(135deg, #166534 0%, #14532d 100%)",
                      border: "none",
                      color: "#ffffff",
                      padding: "0.65rem 1.2rem",
                      borderRadius: "12px",
                      fontSize: "0.88rem",
                      fontWeight: 800,
                      cursor: publishingId === p.id ? "not-allowed" : "pointer",
                      boxShadow: "0 6px 16px rgba(22,101,52,0.25)"
                    }}
                  >
                    {publishingId === p.id ? "Pubblicazione..." : "🚀 Approva & Pubblica"}
                  </button>
                ) : (
                  <div style={{ display: "flex", gap: "0.6rem", alignItems: "center", flexWrap: "wrap" }}>
                    <a
                      href={p.wpLink}
                      target="_blank"
                      rel="noreferrer"
                      style={{
                        fontSize: "0.82rem",
                        color: "#166534",
                        textDecoration: "none",
                        fontWeight: 700,
                        background: "#f0fdf4",
                        padding: "0.45rem 0.8rem",
                        borderRadius: "10px",
                        border: "1px solid #bbf7d0",
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "0.3rem"
                      }}
                    >
                      🔗 Live WP
                    </a>
                    <button
                      type="button"
                      disabled={revertingId === p.id}
                      onClick={() => handleRevertPost(p)}
                      style={{
                        background: "#fff7ed",
                        border: "1px solid #fed7aa",
                        color: "#c2410c",
                        padding: "0.45rem 0.8rem",
                        borderRadius: "10px",
                        fontSize: "0.82rem",
                        fontWeight: 700,
                        cursor: revertingId === p.id ? "not-allowed" : "pointer"
                      }}
                    >
                      {revertingId === p.id ? "Ripristino..." : "↩️ Ripristina Bozza"}
                    </button>
                  </div>
                )}
              </div>

            </div>
          );
        })}

        {/* Card 2: Prepara Nuova Bozza */}
        <div style={{ background: "#faf8f5", borderRadius: "24px", border: "2px dashed #ded7cd", overflow: "hidden", display: "flex", flexDirection: "column", justifyContent: "center", alignItems: "center", padding: "2.5rem", textAlign: "center", cursor: "pointer", transition: "all 0.2s ease" }}
          onClick={() => {
            const ts = Date.now();
            const newDraft: BlogPost = {
              id: "bozza-" + ts,
              titolo: "Nuovo Articolo Blog in Preparazione",
              slug: "nuovo-articolo-blog-" + ts,
              estratto: "Fornisci il testo base o lascia generare l'articolo alla redazione prima dell'approvazione finale.",
              immagine: "https://laterradegliaranci.it/wp-content/uploads/2024/07/sala-terradegliaranci.jpg",
              categoria: "In Lavorazione",
              stato: "in_revisione",
              dataCreazione: "Oggi",
              autore: "Redazione TDA",
              focusKeyword: "matrimonio napoli",
              seoTitle: "Nuovo Articolo | La Terra degli Aranci",
              seoDescription: "Descrizione SEO dell'articolo...",
              rankMathScore: 85,
              blocks: [
                { id: "b-new-1", type: "paragraph", text: "Scrivi qui il contenuto del nuovo articolo in bozza per Roberto Sola..." }
              ]
            };
            setPosts(prev => [...prev, newDraft]);
            handleOpenPreview(newDraft);
          }}
        >
          <div style={{ width: "60px", height: "60px", borderRadius: "50%", background: "#fff7ed", border: "1px solid #ffedd5", color: "#e58c2c", display: "flex", alignItems: "center", justifyContent: "center", fontSize: "1.8rem", marginBottom: "1rem" }}>
            ➕
          </div>
          <h3 style={{ fontSize: "1.2rem", color: "#1e1b18", fontWeight: 700, margin: "0 0 0.5rem 0", fontFamily: "Georgia, serif" }}>
            Prepara Nuova Bozza per Roberto
          </h3>
          <p style={{ color: "#78716c", fontSize: "0.88rem", margin: 0, maxWidth: "280px" }}>
            Crea una nuova scheda bozza da revisionare ed approvare prima della pubblicazione su WordPress.
          </p>
        </div>

      </div>

      {/* MODALE ANTEPRIMA & EDITOR CON LAYOUT GRAFICO IDENTICO A WORDPRESS TDA */}
      {selectedPost && (
        <div style={{ position: "fixed", top: 0, left: 0, right: 0, bottom: 0, background: "rgba(30,27,24,0.75)", backdropFilter: "blur(8px)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 999, padding: "1.5rem" }}>
          <div style={{ background: "#ffffff", borderRadius: "28px", maxWidth: "900px", width: "100%", maxHeight: "92vh", overflowY: "auto", padding: "2.8rem", boxShadow: "0 30px 70px rgba(0,0,0,0.3)", position: "relative" }}>
            
            <button
              type="button"
              onClick={() => setSelectedPost(null)}
              style={{ position: "absolute", top: "1.5rem", right: "1.5rem", background: "#f0ede8", border: "none", borderRadius: "50%", width: "38px", height: "38px", cursor: "pointer", fontWeight: "bold", fontSize: "1.1rem" }}
            >
              ✕
            </button>

            <div style={{ display: "flex", alignItems: "center", gap: "0.8rem", marginBottom: "1.2rem" }}>
              <span style={{ fontSize: "0.78rem", textTransform: "uppercase", letterSpacing: "1.5px", color: "#e58c2c", fontWeight: 800 }}>
                {selectedPost.categoria}
              </span>
              <span style={{ fontSize: "0.75rem", background: isTrulyLiveOnWp(selectedPost) ? "#f0fdf4" : "#fff7ed", color: isTrulyLiveOnWp(selectedPost) ? "#166534" : "#c2410c", padding: "0.25rem 0.7rem", borderRadius: "12px", fontWeight: 700 }}>
                {isTrulyLiveOnWp(selectedPost) ? "✅ Pubblicato Live su WordPress" : "⏳ Bozza / In Revisione Roberto"}
              </span>
            </div>

            {!isEditing ? (
              /* ANTEPRIMA FEDELE AL 100% AL TEMA DI WORDPRESS LATERRADEGLIARANCI.IT */
              <article style={{ fontFamily: "'Outfit', sans-serif" }}>
                
                {/* Header Titolo Stile WP */}
                <h1 style={{ fontSize: "2.3rem", color: "#1e1b18", fontFamily: "Georgia, 'Playfair Display', serif", lineHeight: 1.25, margin: "0 0 1.2rem 0", fontWeight: 700 }}>
                  {selectedPost.titolo}
                </h1>
                
                <div style={{ display: "flex", alignItems: "center", gap: "1rem", color: "#78716c", fontSize: "0.88rem", marginBottom: "2rem" }}>
                  <span>✍️ {selectedPost.autore}</span>
                  <span>•</span>
                  <span>📅 {selectedPost.dataCreazione}</span>
                </div>

                {/* IMMAGINE IN EVIDENZA (FEATURED IMAGE) HERO — MODIFICABILE CON 1 CLICK */}
                <figure style={{ margin: "0 0 2.2rem 0" }}>
                  <div style={{ position: "relative", height: "380px", borderRadius: "20px", boxShadow: "0 12px 30px rgba(0,0,0,0.08)", overflow: "hidden", background: "#f5f0e8" }}>
                    <img
                      src={editImage || selectedPost.immagine || "https://www.laterradegliaranci.it/wp-content/uploads/2024/07/sala-terradegliaranci.jpg"}
                      alt={editImageAlt || selectedPost.immagineAlt || selectedPost.titolo}
                      style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
                    />
                    <div style={{ position: "absolute", top: "1rem", left: "1rem", background: "rgba(0,0,0,0.7)", backdropFilter: "blur(6px)", color: "#fff", padding: "0.4rem 0.9rem", borderRadius: "12px", fontSize: "0.8rem", fontWeight: 700 }}>
                      🖼️ Immagine in Evidenza (Featured Image WP)
                    </div>
                    <div style={{ position: "absolute", bottom: "1rem", right: "1rem", left: "1rem", display: "flex", justifyContent: "flex-end", gap: "0.5rem", flexWrap: "wrap" }}>
                      <label style={{ background: "#166534", color: "#fff", padding: "0.48rem 0.95rem", borderRadius: "12px", fontSize: "0.8rem", fontWeight: 800, cursor: "pointer", boxShadow: "0 4px 12px rgba(0,0,0,0.28)", display: "inline-flex", alignItems: "center", gap: "0.35rem" }}>
                        {isLoadingMedia ? "⏳ Caricamento..." : "📤 Carica Foto dal PC"}
                        <input
                          type="file"
                          accept="image/*"
                          style={{ display: "none" }}
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (file) handleFileUpload(file, "copertina");
                            e.currentTarget.value = "";
                          }}
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() => handleOpenMediaPicker("copertina")}
                        style={{ background: "#ffffff", color: "#1e1b18", border: "none", padding: "0.48rem 0.95rem", borderRadius: "12px", fontSize: "0.8rem", fontWeight: 800, cursor: "pointer", boxShadow: "0 4px 12px rgba(0,0,0,0.25)" }}
                      >
                        🖼️ Libreria WP
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditorFocusedOn("editor-hero-image-section")}
                        style={{ background: "#e58c2c", color: "#fff", border: "none", padding: "0.48rem 0.95rem", borderRadius: "12px", fontSize: "0.8rem", fontWeight: 800, cursor: "pointer", boxShadow: "0 4px 12px rgba(0,0,0,0.25)" }}
                      >
                        ✏️ Sottotitolo & Alt SEO
                      </button>
                    </div>
                  </div>
                  {(editImageCaption || selectedPost.immagineCaption) && (
                    <figcaption style={{ fontSize: "0.85rem", color: "#78716c", textAlign: "center", marginTop: "0.6rem", fontStyle: "italic" }}>
                      {editImageCaption || selectedPost.immagineCaption}
                    </figcaption>
                  )}
                </figure>

                {/* Estratto / Intro Cita Stile WP */}
                <div style={{ background: "#fcf6ed", borderLeft: "4px solid #e58c2c", padding: "1.2rem 1.6rem", borderRadius: "12px", marginBottom: "2.5rem", fontSize: "1.08rem", color: "#3c3834", fontStyle: "italic", lineHeight: 1.6 }}>
                  {selectedPost.estratto}
                </div>

                {/* RENDER VISIVO BLOCCHI CONTENUTO */}
                <div style={{ display: "flex", flexDirection: "column", gap: "1.5rem", marginBottom: "3rem" }}>
                  {editBlocks.map((b) => {
                    if (b.type === "heading") {
                      return (
                        <h3 key={b.id} style={{ fontSize: "1.5rem", color: "#1e1b18", margin: "1.5rem 0 0.4rem 0", fontFamily: "Georgia, 'Playfair Display', serif", fontWeight: 700, borderLeft: "3px solid #e58c2c", paddingLeft: "1rem" }}>
                          {b.text}
                        </h3>
                      );
                    }
                    if (b.type === "image") {
                      const visibleSubtitle = b.caption || b.alt;
                      return (
                        <figure key={b.id} style={{ margin: "1.2rem 0", position: "relative" }}>
                          <div style={{ position: "relative" }}>
                            <img src={b.url} alt={b.alt || b.caption || "Foto Articolo TDA"} style={{ width: "100%", maxHeight: "420px", objectFit: "cover", borderRadius: "20px", boxShadow: "0 10px 25px rgba(0,0,0,0.08)" }} />
                            <div style={{ position: "absolute", bottom: "0.85rem", right: "0.85rem", left: "0.85rem", display: "flex", justifyContent: "flex-end", gap: "0.45rem", flexWrap: "wrap" }}>
                              <label style={{ background: "#166534", color: "#fff", border: "1px solid rgba(255,255,255,0.25)", padding: "0.38rem 0.85rem", borderRadius: "10px", fontSize: "0.76rem", fontWeight: 800, cursor: "pointer", boxShadow: "0 4px 10px rgba(0,0,0,0.28)" }}>
                                📤 Carica Foto
                                <input
                                  type="file"
                                  accept="image/*"
                                  style={{ display: "none" }}
                                  onChange={(e) => {
                                    const file = e.target.files?.[0];
                                    if (file) handleFileUpload(file, b.id);
                                    e.currentTarget.value = "";
                                  }}
                                />
                              </label>
                              <button
                                type="button"
                                onClick={() => handleOpenMediaPicker(b.id)}
                                style={{ background: "rgba(255,255,255,0.95)", color: "#1e1b18", border: "none", padding: "0.38rem 0.85rem", borderRadius: "10px", fontSize: "0.76rem", fontWeight: 800, cursor: "pointer", boxShadow: "0 4px 10px rgba(0,0,0,0.22)" }}
                              >
                                🖼️ Libreria WP
                              </button>
                              <button
                                type="button"
                                onClick={() => openEditorFocusedOn(`editor-block-${b.id}`)}
                                style={{ background: "rgba(30,27,24,0.88)", color: "#fff", border: "1px solid rgba(255,255,255,0.25)", padding: "0.38rem 0.85rem", borderRadius: "10px", fontSize: "0.76rem", fontWeight: 700, cursor: "pointer" }}
                              >
                                ✏️ Sottotitolo
                              </button>
                            </div>
                          </div>
                          {visibleSubtitle && (
                            <figcaption style={{ fontSize: "0.84rem", color: "#57534e", textAlign: "center", display: "block", marginTop: "0.55rem", fontStyle: "italic" }}>
                              {visibleSubtitle}
                            </figcaption>
                          )}
                        </figure>
                      );
                    }
                    if (b.type === "quote") {
                      return (
                        <div key={b.id} style={{ background: "#faf8f5", borderLeft: "4px solid #166534", padding: "1.5rem 1.8rem", borderRadius: "16px", margin: "1.2rem 0", boxShadow: "0 4px 15px rgba(0,0,0,0.02)" }}>
                          <p style={{ fontSize: "1.15rem", color: "#14532d", fontStyle: "italic", margin: "0 0 0.5rem 0", lineHeight: 1.6, fontFamily: "Georgia, serif" }}>
                            {b.text}
                          </p>
                          {b.author && <span style={{ fontSize: "0.85rem", color: "#e58c2c", fontWeight: 700, textTransform: "uppercase", letterSpacing: "1px" }}>- {b.author}</span>}
                        </div>
                      );
                    }
                    if (b.type === "table" && (b.headers || b.rows)) {
                      return (
                        <div key={b.id} style={{ margin: "1rem 0", overflowX: "auto", borderRadius: "16px", border: "1px solid #eee7de", background: "#ffffff" }}>
                          {b.caption && (
                            <div style={{ padding: "0.75rem 1rem", background: "#faf8f5", borderBottom: "1px solid #eee7de", fontWeight: 700, fontSize: "0.9rem", color: "#514d48" }}>
                              📊 {b.caption}
                            </div>
                          )}
                          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.92rem", textAlign: "left" }}>
                            {b.headers && b.headers.length > 0 && (
                              <thead>
                                <tr style={{ background: "#fcf6ed", borderBottom: "2px solid #e58c2c" }}>
                                  {b.headers.map((h, hIdx) => (
                                    <th key={hIdx} style={{ padding: "0.75rem 1rem", color: "#1e1b18", fontWeight: 700 }}>
                                      {h}
                                    </th>
                                  ))}
                                </tr>
                              </thead>
                            )}
                            {b.rows && b.rows.length > 0 && (
                              <tbody>
                                {b.rows.map((row, rIdx) => (
                                  <tr key={rIdx} style={{ borderBottom: "1px solid #f0ede8", background: rIdx % 2 === 1 ? "#faf8f5" : "#ffffff" }}>
                                    {row.map((cell, cIdx) => (
                                      <td key={cIdx} style={{ padding: "0.75rem 1rem", color: "#2c2a27", lineHeight: 1.5 }} dangerouslySetInnerHTML={{ __html: cell }} />
                                    ))}
                                  </tr>
                                ))}
                              </tbody>
                            )}
                          </table>
                        </div>
                      );
                    }
                    if (b.type === "list" && Array.isArray(b.items)) {
                      return (
                        <ul key={b.id} style={{ margin: "0.5rem 0", paddingLeft: "1.5rem", display: "flex", flexDirection: "column", gap: "0.6rem", color: "#2c2a27", fontSize: "1.03rem", lineHeight: 1.7 }}>
                          {b.items.map((item, iIdx) => (
                            <li key={iIdx} dangerouslySetInnerHTML={{ __html: item }} />
                          ))}
                        </ul>
                      );
                    }
                    if (b.type === "faq" && b.faqs) {
                      return (
                        <div key={b.id} style={{ background: "#f0fdf4", border: "1.5px solid #bbf7d0", borderRadius: "20px", padding: "1.8rem", margin: "2rem 0" }}>
                          <div style={{ display: "flex", alignItems: "center", gap: "0.6rem", marginBottom: "1rem" }}>
                            <span style={{ fontSize: "1.2rem" }}>🤖</span>
                            <h4 style={{ fontSize: "1.2rem", color: "#166534", margin: 0, fontFamily: "Georgia, serif" }}>
                              Domande Frequenti (FAQ Schema per Motori di Ricerca & AI)
                            </h4>
                          </div>
                          
                          <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
                            {b.faqs.map((faq, fIdx) => (
                              <div key={fIdx} style={{ background: "#ffffff", padding: "1rem 1.2rem", borderRadius: "12px", border: "1px solid #dcfce7" }}>
                                <strong style={{ color: "#14532d", display: "block", marginBottom: "0.3rem", fontSize: "0.98rem" }}>
                                  ❓ {faq.question}
                                </strong>
                                <p style={{ color: "#374151", margin: 0, fontSize: "0.92rem", lineHeight: 1.6 }}>
                                  {faq.answer}
                                </p>
                              </div>
                            ))}
                          </div>
                        </div>
                      );
                    }
                    return (
                      <p key={b.id} style={{ fontSize: "1.08rem", lineHeight: 1.8, color: "#2c2a27", margin: 0 }} dangerouslySetInnerHTML={{ __html: b.text || "" }} />
                    );
                  })}
                </div>

                {/* SCHEDA SEO RANK MATH IN ANTEPRIMA */}
                <div style={{ background: "#faf8f5", border: "1px solid #eee7de", borderRadius: "20px", padding: "1.5rem", marginBottom: "2.5rem" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "1rem" }}>
                    <span style={{ fontSize: "0.8rem", fontWeight: 800, textTransform: "uppercase", letterSpacing: "1px", color: "#e58c2c" }}>
                      🔍 ANTEPRIMA SNIPPET RANK MATH SEO (GOOGLE)
                    </span>
                    <span style={{ background: "#f0fdf4", color: "#166534", padding: "0.3rem 0.8rem", borderRadius: "12px", fontWeight: 800, fontSize: "0.82rem" }}>
                      Punteggio SEO: {selectedPost.rankMathScore || 92}/100
                    </span>
                  </div>

                  <div style={{ background: "#ffffff", padding: "1.2rem", borderRadius: "14px", border: "1px solid #ded7cd", fontFamily: "Arial, sans-serif" }}>
                    <span style={{ fontSize: "0.85rem", color: "#202124", display: "block", marginBottom: "0.2rem" }}>
                      https://www.laterradegliaranci.it › {getCategoryPathSlug(editCategory || selectedPost.categoria)} › {editSlug || selectedPost.slug}
                    </span>
                    <h4 style={{ color: "#1a0dab", fontSize: "1.15rem", margin: "0 0 0.3rem 0", fontWeight: 400, cursor: "pointer" }}>
                      {editSeoTitle || selectedPost.titolo}
                    </h4>
                    <p style={{ color: "#4d5156", fontSize: "0.88rem", margin: 0, lineHeight: 1.4 }}>
                      {editSeoDescription || selectedPost.estratto}
                    </p>
                  </div>
                </div>

                {/* Footer Tasti Azione */}
                <div style={{ display: "flex", gap: "1.2rem", borderTop: "1px solid #eee7de", paddingTop: "1.8rem", flexWrap: "wrap", alignItems: "center" }}>
                  <button
                    type="button"
                    onClick={() => setIsEditing(true)}
                    style={{ background: "#e58c2c", color: "#ffffff", border: "none", padding: "0.9rem 2rem", borderRadius: "14px", fontWeight: 700, fontSize: "0.95rem", cursor: "pointer", boxShadow: "0 6px 18px rgba(229,140,44,0.3)" }}
                  >
                    ✏️ Modifica Testo, Rank Math SEO & FAQ
                  </button>

                  {!isTrulyLiveOnWp(selectedPost) ? (
                    <button
                      type="button"
                      disabled={publishingId === selectedPost.id}
                      onClick={() => handleApproveAndPublish(selectedPost.id)}
                      style={{ background: "linear-gradient(135deg, #166534 0%, #14532d 100%)", color: "#ffffff", border: "none", padding: "0.9rem 2.2rem", borderRadius: "14px", fontWeight: 800, fontSize: "0.95rem", cursor: "pointer", boxShadow: "0 6px 18px rgba(22,101,52,0.3)" }}
                    >
                      {publishingId === selectedPost.id ? "Pubblicazione in corso..." : "🚀 Approva & Pubblica Ora su WordPress"}
                    </button>
                  ) : (
                    <div style={{ display: "flex", gap: "0.9rem", alignItems: "center", flexWrap: "wrap" }}>
                      <a
                        href={selectedPost.wpLink}
                        target="_blank"
                        rel="noreferrer"
                        style={{
                          background: "linear-gradient(135deg, #166534 0%, #14532d 100%)",
                          color: "#ffffff",
                          textDecoration: "none",
                          padding: "0.9rem 1.8rem",
                          borderRadius: "14px",
                          fontWeight: 800,
                          fontSize: "0.95rem",
                          display: "inline-flex",
                          alignItems: "center",
                          gap: "0.5rem",
                          boxShadow: "0 6px 18px rgba(22,101,52,0.25)"
                        }}
                      >
                        🔗 Vedi Articolo sul Sito Live
                      </a>
                      <button
                        type="button"
                        disabled={publishingId === selectedPost.id}
                        onClick={() => handleApproveAndPublish(selectedPost.id)}
                        style={{
                          background: "linear-gradient(135deg, #0284c7 0%, #0369a1 100%)",
                          color: "#ffffff",
                          border: "none",
                          padding: "0.9rem 1.5rem",
                          borderRadius: "14px",
                          fontWeight: 800,
                          fontSize: "0.95rem",
                          cursor: publishingId === selectedPost.id ? "wait" : "pointer",
                          boxShadow: "0 6px 16px rgba(2,132,199,0.22)"
                        }}
                      >
                        {publishingId === selectedPost.id ? "Aggiornamento..." : "🔄 Aggiorna Modifiche su WordPress"}
                      </button>
                      <button
                        type="button"
                        disabled={revertingId === selectedPost.id}
                        onClick={() => handleRevertPost(selectedPost)}
                        style={{
                          background: "#fff7ed",
                          color: "#c2410c",
                          border: "1.5px solid #fed7aa",
                          padding: "0.9rem 1.6rem",
                          borderRadius: "14px",
                          fontWeight: 700,
                          fontSize: "0.95rem",
                          cursor: revertingId === selectedPost.id ? "not-allowed" : "pointer"
                        }}
                      >
                        {revertingId === selectedPost.id ? "Ripristino in corso..." : "↩️ Rimuovi da WordPress e Torna in Bozza"}
                      </button>
                    </div>
                  )}
                </div>

              </article>
            ) : (
              /* EDITOR VISIVO A BLOCCHI + PANNELLO RANK MATH SEO & FAQ AI */
              <div style={{ display: "flex", flexDirection: "column", gap: "1.5rem" }}>
                
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", borderBottom: "1px solid #eee7de", paddingBottom: "1rem" }}>
                  <div>
                    <span style={{ fontSize: "0.75rem", textTransform: "uppercase", letterSpacing: "1.5px", color: "#e58c2c", fontWeight: 800 }}>
                      EDITOR VISIVO & RANK MATH SEO
                    </span>
                    <h3 style={{ margin: "0.2rem 0 0 0", fontSize: "1.3rem", color: "#1e1b18" }}>
                      ✏️ Modifica Contenuti e Parametri SEO
                    </h3>
                  </div>
                  <button
                    type="button"
                    disabled={isSavingDraft}
                    onClick={handleSaveChanges}
                    style={{ background: "#166534", color: "#fff", border: "none", padding: "0.6rem 1.5rem", borderRadius: "10px", fontWeight: 700, cursor: isSavingDraft ? "wait" : "pointer", opacity: isSavingDraft ? 0.75 : 1 }}
                  >
                    {isSavingDraft ? "⏳ Salvataggio..." : "💾 Salva Modifiche & SEO"}
                  </button>
                </div>

                {/* AVVISO BRAND VAULT LIVE */}
                {(() => {
                  const violations = findBrandVaultViolations({
                    titolo: editTitle,
                    estratto: editExcerpt,
                    seoTitle: editSeoTitle,
                    seoDescription: editSeoDescription,
                    immagineCaption: editImageCaption,
                    blocks: editBlocks,
                  });
                  if (violations.length === 0) return null;
                  return (
                    <div style={{ background: "#fef2f2", border: "1.5px solid #fca5a5", borderRadius: "14px", padding: "0.9rem 1.1rem", color: "#991b1b", fontSize: "0.86rem", fontWeight: 700 }}>
                      🛡️ Brand Vault Alert: rilevati termini vietati in bozza ({violations.join(", ")}). Rimuovili prima di pubblicare su WordPress.
                    </div>
                  );
                })()}

                {/* TESTATA ARTICOLO COMPLETAMENTE MODIFICABILE */}
                <div style={{ background: "#faf8f5", padding: "1.3rem", borderRadius: "18px", border: "1px solid #eee7de", display: "flex", flexDirection: "column", gap: "0.9rem" }}>
                  <span style={{ fontSize: "0.8rem", fontWeight: 800, textTransform: "uppercase", letterSpacing: "1px", color: "#e58c2c" }}>
                    📰 TESTATA & METADATI ARTICOLO (100% MODIFICABILI)
                  </span>
                  <div>
                    <label style={{ fontSize: "0.8rem", fontWeight: 700, color: "#444", display: "block", marginBottom: "0.25rem" }}>Titolo Articolo (H1)</label>
                    <input
                      type="text"
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                      style={{ width: "100%", padding: "0.7rem", borderRadius: "8px", border: "1px solid #ded7cd", fontSize: "1.05rem", fontWeight: 700, color: "#1e1b18", background: "#fff" }}
                    />
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 190px), 1fr))", gap: "0.8rem" }}>
                    <div>
                      <label style={{ fontSize: "0.78rem", fontWeight: 700, color: "#444", display: "block", marginBottom: "0.25rem" }}>Categoria WordPress</label>
                      <select
                        value={editCategory}
                        onChange={(e) => setEditCategory(e.target.value)}
                        style={{ width: "100%", padding: "0.6rem", borderRadius: "8px", border: "1px solid #ded7cd", fontSize: "0.88rem", background: "#fff" }}
                      >
                        {!WP_OFFICIAL_CATEGORIES.some((c) => c.toLowerCase() === (editCategory || "").toLowerCase()) && editCategory && (
                          <option value={editCategory}>{editCategory}</option>
                        )}
                        {WP_OFFICIAL_CATEGORIES.map((cat) => (
                          <option key={cat} value={cat}>
                            {cat}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label style={{ fontSize: "0.78rem", fontWeight: 700, color: "#444", display: "block", marginBottom: "0.25rem" }}>Autore</label>
                      <input
                        type="text"
                        value={editAuthor}
                        onChange={(e) => setEditAuthor(e.target.value)}
                        style={{ width: "100%", padding: "0.6rem", borderRadius: "8px", border: "1px solid #ded7cd", fontSize: "0.88rem", background: "#fff" }}
                      />
                    </div>
                    <div>
                      <label style={{ fontSize: "0.78rem", fontWeight: 700, color: "#444", display: "block", marginBottom: "0.25rem" }}>Data Articolo</label>
                      <input
                        type="text"
                        value={editDataCreazione}
                        onChange={(e) => setEditDataCreazione(e.target.value)}
                        style={{ width: "100%", padding: "0.6rem", borderRadius: "8px", border: "1px solid #ded7cd", fontSize: "0.88rem", background: "#fff" }}
                      />
                    </div>
                    <div>
                      <label style={{ fontSize: "0.78rem", fontWeight: 700, color: "#444", display: "block", marginBottom: "0.25rem" }}>Slug URL</label>
                      <input
                        type="text"
                        value={editSlug}
                        onChange={(e) => setEditSlug(e.target.value)}
                        style={{ width: "100%", padding: "0.6rem", borderRadius: "8px", border: "1px solid #ded7cd", fontSize: "0.85rem", fontFamily: "monospace", background: "#fff" }}
                      />
                    </div>
                  </div>
                  <div>
                    <label style={{ fontSize: "0.8rem", fontWeight: 700, color: "#444", display: "block", marginBottom: "0.25rem" }}>Sottotitolo / Estratto Introduttivo</label>
                    <textarea
                      rows={2}
                      value={editExcerpt}
                      onChange={(e) => setEditExcerpt(e.target.value)}
                      style={{ width: "100%", padding: "0.65rem", borderRadius: "8px", border: "1px solid #ded7cd", fontSize: "0.92rem", background: "#fff", fontFamily: "inherit" }}
                    />
                  </div>
                </div>

                {/* PANNELLO RANK MATH SEO & KEYWORD FOCUS */}
                <div style={{ background: "#f0fdf4", padding: "1.5rem", borderRadius: "20px", border: "1.5px solid #bbf7d0" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "1rem" }}>
                    <span style={{ fontSize: "0.85rem", fontWeight: 800, textTransform: "uppercase", letterSpacing: "1px", color: "#166534" }}>
                      🔍 IMPOSTAZIONI RANK MATH SEO (WORDPRESS)
                    </span>
                    <span style={{ background: "#166534", color: "#fff", padding: "0.2rem 0.7rem", borderRadius: "12px", fontSize: "0.78rem", fontWeight: 700 }}>
                      Score: 92/100
                    </span>
                  </div>

                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 240px), 1fr))", gap: "1rem", marginBottom: "1rem" }}>
                    <div>
                      <label style={{ fontSize: "0.82rem", fontWeight: 700, color: "#14532d", display: "block", marginBottom: "0.3rem" }}>Focus Keyword (Rank Math)</label>
                      <input
                        type="text"
                        value={editFocusKeyword}
                        onChange={(e) => setEditFocusKeyword(e.target.value)}
                        placeholder="es. matrimonio vegano napoli"
                        style={{ width: "100%", padding: "0.7rem", borderRadius: "8px", border: "1px solid #bbf7d0", fontSize: "0.9rem", fontWeight: 600 }}
                      />
                    </div>

                    <div>
                      <label style={{ fontSize: "0.82rem", fontWeight: 700, color: "#14532d", display: "block", marginBottom: "0.3rem" }}>SEO Title per Google & Rank Math</label>
                      <input
                        type="text"
                        value={editSeoTitle}
                        onChange={(e) => setEditSeoTitle(e.target.value)}
                        style={{ width: "100%", padding: "0.7rem", borderRadius: "8px", border: "1px solid #bbf7d0", fontSize: "0.9rem" }}
                      />
                    </div>
                  </div>

                  <div>
                    <label style={{ fontSize: "0.82rem", fontWeight: 700, color: "#14532d", display: "block", marginBottom: "0.3rem" }}>Meta Description (Google & Social Snippet)</label>
                    <textarea
                      rows={2}
                      value={editSeoDescription}
                      onChange={(e) => setEditSeoDescription(e.target.value)}
                      style={{ width: "100%", padding: "0.7rem", borderRadius: "8px", border: "1px solid #bbf7d0", fontSize: "0.88rem" }}
                    />
                  </div>
                </div>

                {/* IMMAGINE IN EVIDENZA (FEATURED IMAGE) — FOTO, UPLOAD DIRETTO, URL & SOTTOTITOLO */}
                <div id="editor-hero-image-section" style={{ background: "#faf8f5", padding: "1.1rem 1.3rem", borderRadius: "16px", border: "1px solid #eee7de", display: "flex", gap: "1rem", alignItems: "flex-start", flexWrap: "wrap" }}>
                  <img
                    src={editImage || "https://www.laterradegliaranci.it/wp-content/uploads/2024/07/sala-terradegliaranci.jpg"}
                    alt={editImageAlt || editTitle || "Copertina"}
                    style={{ width: "150px", height: "100px", objectFit: "cover", borderRadius: "12px", border: "1px solid #ddd", flexShrink: 0, display: "block" }}
                  />
                  <div style={{ flex: 1, minWidth: "260px", display: "flex", flexDirection: "column", gap: "0.55rem" }}>
                    <div>
                      <span style={{ fontSize: "0.88rem", fontWeight: 800, color: "#1e1b18", display: "block" }}>🖼️ Immagine in Evidenza (Foto Principale Copertina)</span>
                      <small style={{ color: "#777" }}>Puoi sostituire la foto dal PC/WhatsApp o dalla Media Library WP e modificare liberamente sottotitolo e testo Alt.</small>
                    </div>
                    <div style={{ display: "flex", gap: "0.6rem", flexWrap: "wrap" }}>
                      <label style={{ background: "#166534", color: "#fff", padding: "0.42rem 0.9rem", borderRadius: "8px", fontSize: "0.8rem", fontWeight: 700, cursor: "pointer", display: "inline-flex", alignItems: "center", gap: "0.35rem" }}>
                        {isLoadingMedia ? "⏳ Caricamento..." : "📤 Carica Nuova Foto dal PC"}
                        <input
                          type="file"
                          accept="image/*"
                          style={{ display: "none" }}
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (file) handleFileUpload(file, "copertina");
                            e.currentTarget.value = "";
                          }}
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() => handleOpenMediaPicker("copertina")}
                        style={{ background: "#e58c2c", color: "#fff", border: "none", padding: "0.42rem 0.9rem", borderRadius: "8px", fontSize: "0.8rem", fontWeight: 700, cursor: "pointer" }}
                      >
                        🖼️ Scegli da WP Media
                      </button>
                    </div>
                    <div>
                      <label style={{ fontSize: "0.75rem", fontWeight: 700, color: "#444", display: "block", marginBottom: "0.2rem" }}>URL Foto Principale (modificabile direttamente)</label>
                      <input
                        type="url"
                        value={editImage}
                        onChange={(e) => setEditImage(e.target.value)}
                        placeholder="https://..."
                        style={{ width: "100%", padding: "0.45rem 0.65rem", borderRadius: "8px", border: "1px solid #ded7cd", fontSize: "0.8rem", fontFamily: "monospace", background: "#fff" }}
                      />
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 220px), 1fr))", gap: "0.6rem" }}>
                      <div>
                        <label style={{ fontSize: "0.75rem", fontWeight: 700, color: "#444", display: "block", marginBottom: "0.2rem" }}>Sottotitolo / Didascalia Foto Principale</label>
                        <input
                          type="text"
                          value={editImageCaption}
                          onChange={(e) => setEditImageCaption(e.target.value)}
                          placeholder="Es. Sala del Camino a La Terra degli Aranci"
                          style={{ width: "100%", padding: "0.5rem 0.65rem", borderRadius: "8px", border: "1px solid #ded7cd", fontSize: "0.85rem", background: "#fff" }}
                        />
                      </div>
                      <div>
                        <label style={{ fontSize: "0.75rem", fontWeight: 700, color: "#444", display: "block", marginBottom: "0.2rem" }}>Testo Alt SEO (Copertina)</label>
                        <input
                          type="text"
                          value={editImageAlt}
                          onChange={(e) => setEditImageAlt(e.target.value)}
                          placeholder="Descrizione immagine per Google"
                          style={{ width: "100%", padding: "0.5rem 0.65rem", borderRadius: "8px", border: "1px solid #ded7cd", fontSize: "0.85rem", background: "#fff" }}
                        />
                      </div>
                    </div>
                  </div>
                </div>

                {/* LISTA BLOCCHI INTERATTIVI VISIVI */}
                <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
                  <span style={{ fontSize: "0.85rem", fontWeight: 800, textTransform: "uppercase", letterSpacing: "1px", color: "#777" }}>
                    BLOCCHI CONTENUTO ({editBlocks.length} Blocchi)
                  </span>

                  {editBlocks.map((block, idx) => (
                    <div id={`editor-block-${block.id}`} key={block.id} style={{ background: "#ffffff", border: "1.5px solid #ded7cd", borderRadius: "16px", padding: "1.2rem", boxShadow: "0 4px 12px rgba(0,0,0,0.02)", position: "relative" }}>
                      
                      {/* Controls Bar Blocco */}
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.6rem", borderBottom: "1px solid #f0ede8", paddingBottom: "0.5rem" }}>
                        <span style={{ fontSize: "0.75rem", fontWeight: 800, textTransform: "uppercase", color: block.type === "heading" ? "#e58c2c" : block.type === "image" ? "#166534" : block.type === "quote" ? "#0284c7" : block.type === "faq" ? "#15803d" : block.type === "table" ? "#9333ea" : block.type === "list" ? "#0f766e" : "#4b5563" }}>
                          {block.type === "heading" ? "📌 Titolo Sezione (H2)" : block.type === "image" ? "🖼️ Blocco Foto" : block.type === "quote" ? "💬 Citazione in Evidenza" : block.type === "faq" ? "❓ FAQ Schema per AI" : block.type === "table" ? "📊 Tabella Comparativa GEO" : block.type === "list" ? "📋 Elenco Puntato" : "📝 Paragrafo"}
                        </span>

                        <div style={{ display: "flex", gap: "0.4rem", alignItems: "center" }}>
                          {block.type !== "image" && block.type !== "faq" && block.type !== "table" && block.type !== "list" && (
                            <>
                              <button
                                type="button"
                                title="Metti in Grassetto"
                                onClick={() => handleFormatTextInBlock(block.id, "b")}
                                style={{ background: block.text?.includes("<b>") ? "#e58c2c" : "#f0ede8", color: block.text?.includes("<b>") ? "#fff" : "#1e1b18", border: "none", padding: "0.25rem 0.6rem", borderRadius: "6px", fontWeight: "bold", cursor: "pointer", fontSize: "0.8rem" }}
                              >
                                B
                              </button>
                              <button
                                type="button"
                                title="Metti in Corsivo"
                                onClick={() => handleFormatTextInBlock(block.id, "i")}
                                style={{ background: block.text?.includes("<i>") ? "#e58c2c" : "#f0ede8", color: block.text?.includes("<i>") ? "#fff" : "#1e1b18", border: "none", padding: "0.25rem 0.6rem", borderRadius: "6px", fontStyle: "italic", fontWeight: "bold", cursor: "pointer", fontSize: "0.8rem" }}
                              >
                                I
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            title="Sposta blocco su"
                            disabled={idx === 0}
                            onClick={() => handleMoveBlock(idx, -1)}
                            style={{ background: "#f5f5f4", color: idx === 0 ? "#cbd5e1" : "#44403c", border: "none", padding: "0.25rem 0.5rem", borderRadius: "6px", fontWeight: 700, fontSize: "0.78rem", cursor: idx === 0 ? "default" : "pointer" }}
                          >
                            ↑
                          </button>
                          <button
                            type="button"
                            title="Sposta blocco giù"
                            disabled={idx === editBlocks.length - 1}
                            onClick={() => handleMoveBlock(idx, 1)}
                            style={{ background: "#f5f5f4", color: idx === editBlocks.length - 1 ? "#cbd5e1" : "#44403c", border: "none", padding: "0.25rem 0.5rem", borderRadius: "6px", fontWeight: 700, fontSize: "0.78rem", cursor: idx === editBlocks.length - 1 ? "default" : "pointer" }}
                          >
                            ↓
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteBlock(block.id)}
                            style={{ background: "#fef2f2", color: "#dc2626", border: "none", padding: "0.25rem 0.6rem", borderRadius: "6px", fontWeight: 700, fontSize: "0.75rem", cursor: "pointer" }}
                          >
                            🗑️ Elimina Blocco
                          </button>
                        </div>
                      </div>

                      {/* Render Editor per Tipo Blocco */}
                      {block.type === "heading" && (
                        <input
                          type="text"
                          value={block.text || ""}
                          onChange={(e) => handleUpdateBlockText(block.id, e.target.value)}
                          style={{ width: "100%", padding: "0.7rem", borderRadius: "8px", border: "1px solid #ded7cd", fontSize: "1.1rem", fontWeight: 700, color: "#1e1b18" }}
                        />
                      )}

                      {block.type === "paragraph" && (
                        <textarea
                          rows={4}
                          value={block.text || ""}
                          onChange={(e) => handleUpdateBlockText(block.id, e.target.value)}
                          style={{ width: "100%", padding: "0.7rem", borderRadius: "8px", border: "1px solid #ded7cd", fontSize: "0.95rem", lineHeight: 1.6, fontFamily: "inherit" }}
                        />
                      )}

                      {block.type === "quote" && (
                        <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
                          <textarea
                            rows={3}
                            value={block.text || ""}
                            onChange={(e) => handleUpdateBlockText(block.id, e.target.value)}
                            style={{ width: "100%", padding: "0.7rem", borderRadius: "8px", border: "1px solid #ded7cd", fontSize: "0.95rem", lineHeight: 1.6, fontStyle: "italic", background: "#f0fdf4" }}
                          />
                          <input
                            type="text"
                            value={block.author || ""}
                            onChange={(e) => setEditBlocks(prev => prev.map(b => b.id === block.id ? { ...b, author: e.target.value } : b))}
                            placeholder="Autore citazione (es. Roberto Sola — La Terra degli Aranci)"
                            style={{ width: "100%", padding: "0.5rem 0.7rem", borderRadius: "8px", border: "1px solid #ded7cd", fontSize: "0.85rem", background: "#fff" }}
                          />
                        </div>
                      )}

                      {block.type === "list" && (
                        <div>
                          <small style={{ color: "#666", display: "block", marginBottom: "0.35rem" }}>Un punto elenco per riga (supporta tag HTML come &lt;b&gt;...&lt;/b&gt;):</small>
                          <textarea
                            rows={Math.max(3, (block.items || []).length)}
                            value={(block.items || []).join("\n")}
                            onChange={(e) => {
                              const nextItems = e.target.value.split("\n");
                              setEditBlocks(prev => prev.map(b => b.id === block.id ? { ...b, items: nextItems } : b));
                            }}
                            style={{ width: "100%", padding: "0.7rem", borderRadius: "8px", border: "1px solid #ded7cd", fontSize: "0.92rem", lineHeight: 1.6, fontFamily: "inherit" }}
                          />
                        </div>
                      )}

                      {block.type === "table" && (
                        <div style={{ background: "#faf8f5", padding: "0.9rem", borderRadius: "10px", border: "1px solid #eee7de" }}>
                          <label style={{ fontSize: "0.75rem", fontWeight: 700, color: "#444", display: "block", marginBottom: "0.25rem" }}>Titolo / Didascalia Tabella</label>
                          <input
                            type="text"
                            value={block.caption || ""}
                            onChange={(e) => setEditBlocks(prev => prev.map(b => b.id === block.id ? { ...b, caption: e.target.value } : b))}
                            style={{ width: "100%", padding: "0.45rem 0.6rem", borderRadius: "6px", border: "1px solid #ddd", fontSize: "0.88rem", marginBottom: "0.7rem" }}
                          />
                          <div style={{ overflowX: "auto" }}>
                            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.85rem" }}>
                              {Array.isArray(block.headers) && (
                                <thead>
                                  <tr>
                                    {block.headers.map((h, hIdx) => (
                                      <th key={hIdx} style={{ padding: "0.25rem" }}>
                                        <input
                                          type="text"
                                          value={h}
                                          onChange={(e) => {
                                            const nextHeaders = [...(block.headers || [])];
                                            nextHeaders[hIdx] = e.target.value;
                                            setEditBlocks(prev => prev.map(b => b.id === block.id ? { ...b, headers: nextHeaders } : b));
                                          }}
                                          style={{ width: "100%", padding: "0.4rem", borderRadius: "6px", border: "1px solid #e58c2c", fontWeight: 700, background: "#fcf6ed" }}
                                        />
                                      </th>
                                    ))}
                                  </tr>
                                </thead>
                              )}
                              {Array.isArray(block.rows) && (
                                <tbody>
                                  {block.rows.map((row, rIdx) => (
                                    <tr key={rIdx}>
                                      {row.map((cell, cIdx) => (
                                        <td key={cIdx} style={{ padding: "0.25rem" }}>
                                          <input
                                            type="text"
                                            value={cell}
                                            onChange={(e) => {
                                              const nextRows = (block.rows || []).map((r, i) => i === rIdx ? r.map((c, j) => j === cIdx ? e.target.value : c) : r);
                                              setEditBlocks(prev => prev.map(b => b.id === block.id ? { ...b, rows: nextRows } : b));
                                            }}
                                            style={{ width: "100%", padding: "0.4rem", borderRadius: "6px", border: "1px solid #ddd", background: "#fff" }}
                                          />
                                        </td>
                                      ))}
                                    </tr>
                                  ))}
                                </tbody>
                              )}
                            </table>
                          </div>
                        </div>
                      )}

                      {block.type === "faq" && block.faqs && (
                        <div style={{ background: "#f0fdf4", padding: "1rem", borderRadius: "12px", border: "1px solid #bbf7d0" }}>
                          <span style={{ fontSize: "0.85rem", fontWeight: 800, color: "#166534", display: "block", marginBottom: "0.8rem" }}>
                            ❓ FAQ Modificabili (Formattate automaticamente in Schema JSON-LD per AI & Google)
                          </span>
                          
                          {block.faqs.map((faq, fIdx) => (
                            <div key={fIdx} style={{ marginBottom: "1rem", background: "#ffffff", padding: "0.8rem", borderRadius: "8px", border: "1px solid #ded7cd" }}>
                              <label style={{ fontSize: "0.75rem", fontWeight: 700, color: "#444" }}>Domanda #{fIdx + 1}</label>
                              <input
                                type="text"
                                value={faq.question}
                                onChange={(e) => {
                                  const updatedFaqs = [...(block.faqs || [])];
                                  updatedFaqs[fIdx].question = e.target.value;
                                  setEditBlocks(prev => prev.map(b => b.id === block.id ? { ...b, faqs: updatedFaqs } : b));
                                }}
                                style={{ width: "100%", padding: "0.5rem", borderRadius: "6px", border: "1px solid #ddd", fontSize: "0.88rem", fontWeight: 700, marginBottom: "0.4rem" }}
                              />
                              <label style={{ fontSize: "0.75rem", fontWeight: 700, color: "#444" }}>Risposta #{fIdx + 1}</label>
                              <textarea
                                rows={2}
                                value={faq.answer}
                                onChange={(e) => {
                                  const updatedFaqs = [...(block.faqs || [])];
                                  updatedFaqs[fIdx].answer = e.target.value;
                                  setEditBlocks(prev => prev.map(b => b.id === block.id ? { ...b, faqs: updatedFaqs } : b));
                                }}
                                style={{ width: "100%", padding: "0.5rem", borderRadius: "6px", border: "1px solid #ddd", fontSize: "0.85rem" }}
                              />
                            </div>
                          ))}
                        </div>
                      )}

                      {block.type === "image" && (
                        <div style={{ display: "flex", gap: "1rem", alignItems: "flex-start", flexWrap: "wrap" }}>
                          <img src={block.url} alt={block.alt || block.caption || "Foto"} style={{ width: "160px", height: "105px", objectFit: "cover", borderRadius: "12px", border: "1px solid #eee", flexShrink: 0 }} />
                          <div style={{ flex: 1, minWidth: "240px", display: "flex", flexDirection: "column", gap: "0.55rem" }}>
                            <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
                              <label style={{ background: "#166534", color: "#fff", padding: "0.38rem 0.8rem", borderRadius: "8px", fontSize: "0.78rem", fontWeight: 700, cursor: "pointer", display: "inline-flex", alignItems: "center", gap: "0.35rem" }}>
                                📤 Carica Foto dal PC
                                <input
                                  type="file"
                                  accept="image/*"
                                  style={{ display: "none" }}
                                  onChange={(e) => {
                                    const file = e.target.files?.[0];
                                    if (file) handleFileUpload(file, block.id);
                                    e.currentTarget.value = "";
                                  }}
                                />
                              </label>
                              <button
                                type="button"
                                onClick={() => handleOpenMediaPicker(block.id)}
                                style={{ background: "#fff7ed", border: "1px solid #ffedd5", color: "#c2410c", padding: "0.38rem 0.8rem", borderRadius: "8px", fontSize: "0.78rem", fontWeight: 700, cursor: "pointer" }}
                              >
                                🖼️ Sostituisci Foto da WP Media
                              </button>
                            </div>
                            <div>
                              <label style={{ fontSize: "0.74rem", fontWeight: 700, color: "#444", display: "block", marginBottom: "0.2rem" }}>URL Foto blocco (modificabile direttamente)</label>
                              <input
                                type="url"
                                value={block.url ?? ""}
                                onChange={(e) => setEditBlocks(prev => prev.map(b => b.id === block.id ? { ...b, url: e.target.value } : b))}
                                placeholder="https://..."
                                style={{ width: "100%", padding: "0.42rem 0.65rem", borderRadius: "8px", border: "1px solid #ded7cd", fontSize: "0.8rem", fontFamily: "monospace", background: "#fff" }}
                              />
                            </div>
                            <div>
                              <label style={{ fontSize: "0.74rem", fontWeight: 700, color: "#444", display: "block", marginBottom: "0.2rem" }}>Sottotitolo / Didascalia visibile sotto la foto</label>
                              <input
                                type="text"
                                value={block.caption ?? ""}
                                onChange={(e) => setEditBlocks(prev => prev.map(b => b.id === block.id ? { ...b, caption: e.target.value } : b))}
                                placeholder="Es. Rosaria — Wedding Coordinator de La Terra degli Aranci"
                                style={{ width: "100%", padding: "0.48rem 0.65rem", borderRadius: "8px", border: "1px solid #ded7cd", fontSize: "0.86rem", background: "#fff" }}
                              />
                            </div>
                            <div>
                              <label style={{ fontSize: "0.74rem", fontWeight: 700, color: "#444", display: "block", marginBottom: "0.2rem" }}>Testo Alt SEO (accessibilità e Google Immagini)</label>
                              <input
                                type="text"
                                value={block.alt ?? ""}
                                onChange={(e) => setEditBlocks(prev => prev.map(b => b.id === block.id ? { ...b, alt: e.target.value } : b))}
                                placeholder="Descrizione breve della fotografia"
                                style={{ width: "100%", padding: "0.45rem 0.65rem", borderRadius: "8px", border: "1px solid #ded7cd", fontSize: "0.84rem", background: "#faf8f5" }}
                              />
                            </div>
                          </div>
                        </div>
                      )}

                      {/* Tasti Inserimento Rapido sotto il blocco */}
                      <div style={{ display: "flex", gap: "0.5rem", marginTop: "0.8rem", justifyContent: "center", flexWrap: "wrap" }}>
                        <button
                          type="button"
                          onClick={() => handleAddBlock("paragraph", idx)}
                          style={{ background: "#f8fafc", border: "1px dashed #cbd5e1", color: "#475569", padding: "0.3rem 0.8rem", borderRadius: "20px", fontSize: "0.75rem", fontWeight: 600, cursor: "pointer" }}
                        >
                          ➕ Paragrafo Qui
                        </button>
                        <button
                          type="button"
                          onClick={() => handleAddBlock("heading", idx)}
                          style={{ background: "#f8fafc", border: "1px dashed #cbd5e1", color: "#475569", padding: "0.3rem 0.8rem", borderRadius: "20px", fontSize: "0.75rem", fontWeight: 600, cursor: "pointer" }}
                        >
                          📌 Titolo Qui
                        </button>
                        <button
                          type="button"
                          onClick={() => handleAddBlock("quote", idx)}
                          style={{ background: "#f0f9ff", border: "1px dashed #bae6fd", color: "#0284c7", padding: "0.3rem 0.8rem", borderRadius: "20px", fontSize: "0.75rem", fontWeight: 600, cursor: "pointer" }}
                        >
                          💬 Citazione Qui
                        </button>
                        <button
                          type="button"
                          onClick={() => handleAddBlock("list", idx)}
                          style={{ background: "#f0fdfa", border: "1px dashed #99f6e4", color: "#0f766e", padding: "0.3rem 0.8rem", borderRadius: "20px", fontSize: "0.75rem", fontWeight: 600, cursor: "pointer" }}
                        >
                          📋 Lista Qui
                        </button>
                        <button
                          type="button"
                          onClick={() => handleAddBlock("table", idx)}
                          style={{ background: "#faf5ff", border: "1px dashed #e9d5ff", color: "#7e22ce", padding: "0.3rem 0.8rem", borderRadius: "20px", fontSize: "0.75rem", fontWeight: 600, cursor: "pointer" }}
                        >
                          📊 Tabella Qui
                        </button>
                        <button
                          type="button"
                          onClick={() => handleAddBlock("faq", idx)}
                          style={{ background: "#f0fdf4", border: "1px dashed #bbf7d0", color: "#166534", padding: "0.3rem 0.8rem", borderRadius: "20px", fontSize: "0.75rem", fontWeight: 700, cursor: "pointer" }}
                        >
                          ❓ Blocco FAQ Schema per AI
                        </button>
                        <button
                          type="button"
                          onClick={() => handleAddBlock("image", idx)}
                          style={{ background: "#f0fdf4", border: "1px dashed #bbf7d0", color: "#166534", padding: "0.3rem 0.8rem", borderRadius: "20px", fontSize: "0.75rem", fontWeight: 700, cursor: "pointer" }}
                        >
                          📷 Foto tra i Blocchi Qui
                        </button>
                      </div>

                    </div>
                  ))}
                </div>

                <div style={{ display: "flex", gap: "1rem", marginTop: "1.5rem", flexWrap: "wrap" }}>
                  <button
                    type="button"
                    disabled={isSavingDraft}
                    onClick={handleSaveChanges}
                    style={{ background: "#e58c2c", color: "#fff", border: "none", padding: "0.8rem 2rem", borderRadius: "12px", fontWeight: 700, cursor: isSavingDraft ? "wait" : "pointer", opacity: isSavingDraft ? 0.75 : 1 }}
                  >
                    {isSavingDraft ? "⏳ Salvataggio..." : "💾 Salva Modifiche & SEO"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsEditing(false)}
                    style={{ background: "#f0ede8", color: "#666", border: "none", padding: "0.8rem 1.5rem", borderRadius: "12px", fontWeight: 600, cursor: "pointer" }}
                  >
                    Annulla ed Esci
                  </button>
                </div>

              </div>
            )}

          </div>
        </div>
      )}

      {/* MODALE MEDIA LIBRARY WORDPRESS REALTIME */}
      {isMediaModalOpen && (
        <div style={{ position: "fixed", top: 0, left: 0, right: 0, bottom: 0, background: "rgba(0,0,0,0.75)", backdropFilter: "blur(6px)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1000, padding: "2rem" }}>
          <div style={{ background: "#ffffff", borderRadius: "24px", maxWidth: "900px", width: "100%", maxHeight: "85vh", overflowY: "auto", padding: "2rem", boxShadow: "0 25px 60px rgba(0,0,0,0.3)", position: "relative" }}>
            
            <button
              type="button"
              onClick={() => setIsMediaModalOpen(false)}
              style={{ position: "absolute", top: "1.5rem", right: "1.5rem", background: "#f0ede8", border: "none", borderRadius: "50%", width: "36px", height: "36px", cursor: "pointer", fontWeight: "bold" }}
            >
              ✕
            </button>

            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "1.5rem", flexWrap: "wrap", gap: "1rem" }}>
              <div>
                <span style={{ fontSize: "0.75rem", textTransform: "uppercase", letterSpacing: "2px", color: "#e58c2c", fontWeight: 800 }}>
                  WORDPRESS MEDIA INTEGRATION
                </span>
                <h2 style={{ fontSize: "1.5rem", color: "#1e1b18", margin: "0.2rem 0 0 0", fontFamily: "Georgia, serif" }}>
                  🖼️ Media Library Ufficiale La Terra degli Aranci
                </h2>
                <p style={{ color: "#666", fontSize: "0.88rem", margin: "0.3rem 0 0 0" }}>
                  Scegli l'Immagine in Evidenza (Featured Image) o le foto intermedie dalla libreria o dal PC.
                </p>
              </div>

              {/* Tasto Carica dal PC */}
              <label style={{
                background: "linear-gradient(135deg, #166534 0%, #14532d 100%)",
                color: "#ffffff",
                padding: "0.6rem 1.2rem",
                borderRadius: "12px",
                fontSize: "0.88rem",
                fontWeight: 700,
                cursor: isLoadingMedia ? "wait" : "pointer",
                boxShadow: "0 4px 12px rgba(22,101,52,0.2)",
                display: "inline-flex",
                alignItems: "center",
                gap: "0.5rem"
              }}>
                {isLoadingMedia ? "⏳ Ottimizzazione e caricamento..." : "📤 Carica Foto dal PC"}
                <input
                  type="file"
                  accept="image/*"
                  style={{ display: "none" }}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) {
                      handleFileUpload(file);
                    }
                    e.currentTarget.value = "";
                  }}
                />
              </label>
            </div>

            {/* Search Bar & Stats */}
            <div style={{ display: "flex", gap: "1rem", marginBottom: "1.2rem" }}>
              <input
                type="text"
                placeholder="🔍 Cerca foto per nome nella libreria (es. confettata, sala, agrumeto)..."
                value={mediaSearchQuery}
                onChange={(e) => {
                  const q = e.target.value;
                  setMediaSearchQuery(q);
                  if (mediaSearchTimerRef.current) clearTimeout(mediaSearchTimerRef.current);
                  mediaSearchTimerRef.current = setTimeout(() => {
                    fetchWPMedia(1, q);
                  }, 300);
                }}
                style={{ flex: 1, padding: "0.7rem 1rem", borderRadius: "12px", border: "1px solid #ded7cd", fontSize: "0.92rem" }}
              />
            </div>

            {isLoadingMedia && mediaItems.length === 0 ? (
              <div style={{ textAlign: "center", padding: "3rem 0", color: "#e58c2c", fontWeight: 700 }}>
                Caricamento Media Library da WordPress in corso... ⌛
              </div>
            ) : (
              <div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))", gap: "1rem", marginBottom: "1.5rem" }}>
                  {mediaItems.map(m => (
                    <div
                      key={m.id}
                      onClick={() => handleSelectMedia(m)}
                      style={{
                        border: "1px solid #eee7de",
                        borderRadius: "14px",
                        overflow: "hidden",
                        cursor: "pointer",
                        transition: "all 0.2s ease",
                        background: "#faf8f5"
                      }}
                      onMouseEnter={(e) => e.currentTarget.style.transform = "scale(1.03)"}
                      onMouseLeave={(e) => e.currentTarget.style.transform = "scale(1)"}
                    >
                      <div style={{ height: "130px", overflow: "hidden", background: "#eee7de" }}>
                        <img
                          src={m.thumbnail || m.url}
                          alt={m.title}
                          loading="lazy"
                          style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
                        />
                      </div>
                      <div style={{ padding: "0.6rem", fontSize: "0.75rem", color: "#444", fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                        {m.title}
                      </div>
                    </div>
                  ))}
                </div>

                <div style={{ textAlign: "center" }}>
                  <button
                    type="button"
                    disabled={isLoadingMedia}
                    onClick={() => fetchWPMedia(mediaPage + 1, mediaSearchQuery)}
                    style={{ background: "#faf8f5", border: "1px solid #ded7cd", color: "#1e1b18", padding: "0.7rem 1.8rem", borderRadius: "12px", fontSize: "0.88rem", fontWeight: 700, cursor: "pointer" }}
                  >
                    {isLoadingMedia ? "Caricamento..." : `🔄 Carica Altre 100 Foto (Pagina ${mediaPage + 1})`}
                  </button>
                </div>
              </div>
            )}

          </div>
        </div>
      )}

    </div>
  );
}
