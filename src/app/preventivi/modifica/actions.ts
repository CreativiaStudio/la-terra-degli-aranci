"use server";

import { revalidatePath } from "next/cache";
import { getServiceSupabase } from "@/lib/supabase";
import {
  getQuoteLocal,
  createQuoteChangeLocal,
  getQuoteChangeLocal,
  getQuoteChangesForQuoteLocal,
  confirmQuoteChangeLocal,
  updateQuoteChangePdfUrlLocal,
  updateQuoteItemsAndTotalLocal
} from "@/lib/localDb";
import { generateSignature } from "@/lib/crypto";
import { isWithinEditableWindow } from "@/lib/eventWindow";
import { generateAddendumPdf } from "@/lib/pdf/generateAddendumPdf";
import { getQuoteByIdFromSupabase, invalidateSupabaseDbCache, isSupabasePrimaryEnabled } from "@/lib/supabaseDb";
import { invalidateDataCache } from "@/lib/dataHelper";
import { findProjectedGCalQuoteById, invalidateGCalProjectionCache } from "@/lib/gcalProjection";
import { isQuestionMarkUnpaidEvent } from "@/lib/gcalSmartParser";
import { hydrateStoreFromCloud, persistStoreToCloud } from "@/lib/cloudStoreSync";
import { isDemoEntity } from "@/lib/demoRolePlay";

interface ItemInput {
  id: string | number;
  descrizione: string;
  quantita: number;
  prezzo_unitario: number;
  totale?: number;
  splitKey?: string;
  splitLabel?: string;
}

function computeLineItemTotalEuro(item: Partial<ItemInput> | null | undefined): number {
  if (!item) return 0;
  const direct = Number(item.totale);
  if (Number.isFinite(direct) && direct !== 0) return direct;
  const unit = Number(item.prezzo_unitario ?? 0) || 0;
  const qtyRaw = Number(item.quantita ?? 1);
  const qty = Number.isFinite(qtyRaw) ? qtyRaw : 1;
  return unit * qty;
}

async function loadQuote(quoteId: string): Promise<any | null> {
  const cleanId = String(quoteId || "").trim();
  if (!cleanId) return null;

  if (isSupabasePrimaryEnabled() && !isDemoEntity({ id: cleanId })) {
    try {
      const sbQuote = await getQuoteByIdFromSupabase(cleanId);
      if (sbQuote) {
        const localOverride = getQuoteLocal(String(sbQuote.id || cleanId));
        if (localOverride) {
          return {
            ...sbQuote,
            canone: sbQuote.canone ?? localOverride.canone,
            canone_cents: sbQuote.canone_cents ?? localOverride.canone_cents,
            sconto_cents: sbQuote.sconto_cents ?? localOverride.sconto_cents,
          };
        }
        return sbQuote;
      }
    } catch (e) {
      console.warn("Supabase non raggiungibile, uso fallback locale:", e);
    }
  }
  const local = getQuoteLocal(cleanId);
  if (local) return local;

  const projected = await findProjectedGCalQuoteById(cleanId).catch(() => null);
  if (projected) return projected;

  return null;
}

async function loadQuoteChange(changeId: string): Promise<any | null> {
  const localFirst = getQuoteChangeLocal(changeId);
  if (localFirst && isDemoEntity(localFirst)) {
    return localFirst;
  }
  if (isSupabasePrimaryEnabled() && !isDemoEntity({ id: changeId })) {
    try {
      const supabase = getServiceSupabase();
      const { data, error } = await supabase
        .from('quote_changes')
        .select('*')
        .eq('id', changeId)
        .single();
      if (!error && data) return data;
    } catch (e) {
      console.warn("Supabase non raggiungibile, uso fallback locale:", e);
    }
  }
  return getQuoteChangeLocal(changeId);
}

function signChange(changeId: string, quoteId: string, totaleAfter: number): string {
  return generateSignature(`${changeId}:${totaleAfter}`, quoteId);
}

export async function createQuoteChange(
  quoteId: string,
  newItems: ItemInput[],
  initiatedBy: 'cliente' | 'admin'
): Promise<
  | { success: true; changeId: string; sig: string; totaleAfter: number }
  | { success: false; error: string }
> {
  await hydrateStoreFromCloud({ scopes: ["r2"] }).catch(() => undefined);
  const quote = await loadQuote(quoteId);
  if (!quote) return { success: false, error: "Preventivo non trovato." };

  const canonicalQuoteId = String(quote.id || quoteId);
  const isFirmato = quote.status === 'firmato' || isQuestionMarkUnpaidEvent(quote);
  if (!isFirmato) return { success: false, error: "Il contratto non è ancora firmato." };
  if (!isWithinEditableWindow(quote.data_evento)) {
    return {
      success: false,
      error: "L'estratto conto è definitivo e congelato a meno di 10 giorni dall'evento: non è più possibile modificare i servizi.",
    };
  }
  if (!newItems || newItems.length === 0) {
    return { success: false, error: "L'elenco servizi non può essere vuoto." };
  }

  const canoneExtra =
    quote.canone_cents != null
      ? Number(quote.canone_cents) / 100
      : quote.canone != null
        ? Number(quote.canone)
        : 0;
  const scontoEuro =
    quote.sconto_cents != null
      ? Number(quote.sconto_cents) / 100
      : Number(quote.sconto_fisso) || 0;
  const totaleServizi = newItems.reduce((acc, item) => acc + computeLineItemTotalEuro(item), 0);
  const totaleAfter = Math.max(0, Math.round((canoneExtra + totaleServizi - scontoEuro) * 100) / 100);
  const totaleBefore = Number(quote.totale_calcolato ?? quote.prezzo ?? 0) || 0;
  const itemsBefore =
    Array.isArray(quote.items) && quote.items.length > 0
      ? quote.items
      : totaleBefore > 0 && canoneExtra === 0
        ? [
            {
              id: "base-location",
              descrizione: "Concessione Location — La Terra degli Aranci",
              quantita: 1,
              prezzo_unitario: totaleBefore,
              totale: totaleBefore,
              splitKey: "ss100",
            },
          ]
        : [];

  const isDemoQuote = isDemoEntity(quote) || isDemoEntity({ id: canonicalQuoteId });
  let changeId = "";
  let savedToSupabase = false;
  if (isSupabasePrimaryEnabled() && !isDemoQuote) {
    try {
      const supabase = getServiceSupabase();
      const { data, error } = await supabase
        .from('quote_changes')
        .insert({
          quote_id: canonicalQuoteId,
          initiated_by: initiatedBy,
          items_before: itemsBefore,
          items_after: newItems,
          totale_before: totaleBefore,
          totale_after: totaleAfter,
          status: 'pending'
        })
        .select()
        .single();
      if (error) throw error;
      changeId = data.id;
      savedToSupabase = true;
    } catch (e) {
      console.warn("Supabase non raggiungibile, salvataggio locale della richiesta di modifica:", e);
    }
  }
  if (!savedToSupabase) {
    const entry = createQuoteChangeLocal({
      quote_id: canonicalQuoteId,
      initiated_by: initiatedBy,
      items_before: itemsBefore,
      items_after: newItems,
      totale_before: totaleBefore,
      totale_after: totaleAfter,
      ...(isDemoQuote ? { is_demo: true } : {}),
    } as any);
    changeId = entry.id;
  }

  invalidateDataCache('quotes');
  await persistStoreToCloud().catch(() => undefined);
  revalidatePath(`/admin/eventi/${canonicalQuoteId}`);
  revalidatePath('/cliente');

  const sig = signChange(changeId, canonicalQuoteId, totaleAfter);

  return { success: true, changeId, sig, totaleAfter };
}

export async function getQuoteForAdmin(quoteId: string) {
  return loadQuote(quoteId);
}

export async function getQuoteChangesHistory(quoteId: string): Promise<any[]> {
  const localChanges = getQuoteChangesForQuoteLocal(quoteId);
  let sbData: any[] = [];

  if (isSupabasePrimaryEnabled() && !isDemoEntity({ id: quoteId })) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 350);
    try {
      const supabase = getServiceSupabase();
      const { data, error } = await supabase
        .from('quote_changes')
        .select('*')
        .eq('quote_id', quoteId)
        .order('created_at', { ascending: false })
        .abortSignal(controller.signal);

      clearTimeout(timeoutId);
      if (!error && Array.isArray(data)) sbData = data;
    } catch (e) {
      clearTimeout(timeoutId);
      console.warn("Supabase non raggiungibile, uso fallback locale:", e);
    }
  }

  const byId = new Map<string, any>();
  for (const row of sbData) {
    if (row?.id) byId.set(String(row.id), row);
  }
  for (const row of localChanges) {
    if (row?.id && !byId.has(String(row.id))) byId.set(String(row.id), row);
  }
  const merged = Array.from(byId.values()).sort((a, b) =>
    String(b.created_at || "").localeCompare(String(a.created_at || ""))
  );

  return merged.map((change: any) => {
    const sig = signChange(change.id, change.quote_id, Number(change.totale_after));
    return {
      ...change,
      sig,
      signing_url: `/preventivi/modifica/${change.id}?sig=${sig}`
    };
  });
}

export async function getQuoteChangeForConfirmation(changeId: string) {
  const change = await loadQuoteChange(changeId);
  if (!change) return null;
  const quote = await loadQuote(change.quote_id);
  if (!quote) return null;
  return { change, quote };
}

export async function confirmQuoteChange(
  changeId: string,
  sig: string,
  firmaDisegnata: string
): Promise<{ success: true; pdfUrl: string } | { success: false; error: string }> {
  await hydrateStoreFromCloud({ scopes: ["r2"] }).catch(() => undefined);
  const change = await loadQuoteChange(changeId);
  if (!change) return { success: false, error: "Richiesta di modifica non trovata." };
  if (change.status !== 'pending') return { success: false, error: "Questa modifica è già stata gestita." };

  const expectedSig = signChange(changeId, change.quote_id, Number(change.totale_after));
  if (sig !== expectedSig) return { success: false, error: "Link non valido o alterato." };

  if (!firmaDisegnata) return { success: false, error: "Firma mancante." };

  const quote = await loadQuote(change.quote_id);
  if (!quote) return { success: false, error: "Preventivo non trovato." };
  const canonicalQuoteId = String(quote.id || change.quote_id);
  if (!isWithinEditableWindow(quote.data_evento)) {
    return { success: false, error: "Non è più possibile confermare modifiche a meno di 10 giorni dall'evento." };
  }

  const isDemoQuote = isDemoEntity(quote) || isDemoEntity({ id: canonicalQuoteId }) || isDemoEntity(change);
  // Applica la transizione pending -> confermato in modo idempotente (anti doppio-submit)
  let flippedSupabase = false;
  if (isSupabasePrimaryEnabled() && !isDemoQuote) {
    try {
      const supabase = getServiceSupabase();
      const { data, error } = await supabase
        .from('quote_changes')
        .update({ status: 'confermato', firma_disegnata: 'archived_in_r2', confirmed_at: new Date().toISOString() })
        .eq('id', changeId)
        .eq('status', 'pending')
        .select();
      if (error) throw error;
      flippedSupabase = Boolean(data && data.length > 0);
    } catch (e) {
      console.warn("Supabase non raggiungibile per la conferma, provo fallback locale:", e);
    }
  }
  const flippedLocal = confirmQuoteChangeLocal(changeId, firmaDisegnata, "");
  const flipped = isSupabasePrimaryEnabled() && !isDemoQuote ? flippedSupabase || flippedLocal : flippedLocal;
  if (!flipped) {
    return { success: false, error: "Questa modifica è già stata gestita." };
  }

  const clientName = `${quote.clients?.nome || ''} ${quote.clients?.cognome || ''}`.trim();
  let pdfUrl = "";
  try {
    pdfUrl = await generateAddendumPdf({
      changeId,
      quoteId: canonicalQuoteId,
      tipoContratto: quote.tipo_evento === 'eventi' ? 'eventi' : 'wedding',
      quoteRef: canonicalQuoteId.slice(0, 8).toUpperCase(),
      clientName,
      itemsBefore: change.items_before,
      itemsAfter: change.items_after,
      totaleBefore: Number(change.totale_before),
      totaleAfter: Number(change.totale_after),
      firmaDisegnata
    });
  } catch (e) {
    console.error("Errore generazione PDF addendum:", e);
  }

  if (isSupabasePrimaryEnabled() && !isDemoQuote) {
    try {
      const supabase = getServiceSupabase();
      await supabase.from('quote_changes').update({ pdf_url: pdfUrl }).eq('id', changeId);
      await supabase
        .from('quotes')
        .update({
          items: change.items_after,
          totale_calcolato: change.totale_after,
          prezzo: change.totale_after,
          updated_at: new Date().toISOString(),
        })
        .eq('id', canonicalQuoteId);
    } catch (e) {
      console.warn("Supabase non raggiungibile, aggiorno solo il fallback locale:", e);
    }
  }

  // Aggiorna sempre anche il fallback locale, cloud backup e cache applicative
  updateQuoteChangePdfUrlLocal(changeId, pdfUrl);
  updateQuoteItemsAndTotalLocal(canonicalQuoteId, change.items_after, Number(change.totale_after));
  await persistStoreToCloud().catch(() => undefined);
  invalidateSupabaseDbCache('quotes');
  invalidateDataCache();
  invalidateGCalProjectionCache();

  revalidatePath('/cliente');
  revalidatePath('/admin');
  revalidatePath('/admin/acconti');
  revalidatePath('/admin/cassa');
  revalidatePath('/admin/calendario');
  revalidatePath('/admin/eventi');
  revalidatePath(`/admin/eventi/${canonicalQuoteId}`);
  revalidatePath(`/admin/preventivi/${canonicalQuoteId}/modifica-servizi`);

  return { success: true, pdfUrl };
}
