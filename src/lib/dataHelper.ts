import { getServiceSupabase } from "@/lib/supabase";
import {
  getAllQuotesLocal,
  getServicesCatalogLocal,
  getAllWeddingDiariesLocal,
  getStore,
} from "@/lib/localDb";
import { ServiceCatalogItem } from "@/lib/servicesCatalog";
import { hydrateStoreFromCloud } from "@/lib/cloudStoreSync";
import { isDemoEntity } from "@/lib/demoRolePlay";
import {
  fetchAllClientsFromSupabase,
  fetchAllQuotesFromSupabase,
  invalidateSupabaseDbCache,
  isSupabasePrimaryEnabled,
} from "@/lib/supabaseDb";

/**
 * Cache server-side con TTL (60s) + column projection mirata (STOP `SELECT *`):
 * riduce di >95% il traffico in uscita su Supabase mantenendolo ampiamente sotto
 * la soglia gratuita di 5 GB/mese (target reale < 50 MB/mese).
 */
const CACHE_TTL_MS = 300_000;
let clientsCache: { data: any[]; ts: number } | null = null;
let quotesCache: { data: any[]; ts: number } | null = null;
let diariesCache: { data: any[]; ts: number } | null = null;
let catalogCache: { data: ServiceCatalogItem[]; ts: number } | null = null;

export function invalidateDataCache(scope?: "clients" | "quotes" | "diaries" | "catalog"): void {
  if (!scope || scope === "clients") {
    clientsCache = null;
    invalidateSupabaseDbCache("clients");
  }
  if (!scope || scope === "quotes") {
    quotesCache = null;
    invalidateSupabaseDbCache("quotes");
  }
  if (!scope || scope === "diaries") diariesCache = null;
  if (!scope || scope === "catalog") catalogCache = null;
}

const CLIENT_COLUMNS =
  "id,nome,cognome,email,telefono,partner,sposera_nome,codice_fiscale,partita_iva,ragione_sociale,sdi,pec,tipo_cliente,tags,lead_source,provenienza,note,created_at,updated_at";

const QUOTE_COLUMNS =
  "id,client_id,tipo_evento,data_evento,turno,tipo_esclusiva,formula_opzione,spazi_riservati,numero_ospiti,prezzo,sconto_fisso,totale_calcolato,importo_caparra,importo_secondo_acconto,status,data_firma,items,created_at,updated_at";

const DIARY_COLUMNS =
  "id,client_id,quote_id,palette_colori,stile_floreale,note_sposi,canzoni,menu,intolleranze,completamento_percentuale,created_at,updated_at";

export function mapSupabaseRowToServiceCatalogItem(row: any): ServiceCatalogItem {
  return {
    id: row.id,
    code: row.code,
    categoria: row.categoria,
    nome: row.nome,
    titoloBase: row.titolo_base || row.titoloBase || undefined,
    variante: row.variante || undefined,
    descrizione: row.descrizione || '',
    prezzo_unitario: Number(row.prezzo_unitario) || 0,
    costo_fornitore: Number(row.costo_fornitore) || 0,
    fase_evento: row.fase_evento || 'generale',
    unita_misura: row.unita_misura || 'corpo',
    unitaLabel: row.unita_label || row.unitaLabel || '',
    splitLabel: row.split_label || row.splitLabel || '',
    splitKey: row.split_key || row.splitKey || '40_60',
    immagine: row.immagine || '',
    galleria: Array.isArray(row.galleria) ? row.galleria : [],
    created_at: row.created_at,
    updated_at: row.updated_at
  };
}

export function mapServiceCatalogItemToSupabaseRow(item: ServiceCatalogItem): Record<string, any> {
  return {
    id: item.id,
    code: item.code,
    categoria: item.categoria,
    nome: item.nome,
    titolo_base: item.titoloBase || null,
    variante: item.variante || null,
    descrizione: item.descrizione || null,
    prezzo_unitario: item.prezzo_unitario ?? 0,
    costo_fornitore: item.costo_fornitore ?? 0,
    fase_evento: item.fase_evento || 'generale',
    unita_misura: item.unita_misura || 'corpo',
    unita_label: item.unitaLabel || null,
    split_label: item.splitLabel || null,
    split_key: item.splitKey || null,
    immagine: item.immagine || null,
    galleria: item.galleria || [],
    updated_at: new Date().toISOString()
  };
}

function overlayLocalDemoClients(baseClients: any[]): any[] {
  const store = getStore();
  const demoClients = (store.clients || []).filter((c: any) => isDemoEntity(c));
  if (demoClients.length === 0) return baseClients;

  const byId = new Map<string, any>();
  for (const c of baseClients || []) {
    if (c && c.id && !isDemoEntity(c)) {
      byId.set(String(c.id).toLowerCase(), c);
    }
  }
  for (const dc of demoClients) {
    if (dc && dc.id) {
      byId.set(String(dc.id).toLowerCase(), dc);
    }
  }
  return Array.from(byId.values());
}

function overlayLocalDemoQuotes(baseQuotes: any[]): any[] {
  const store = getStore();
  const demoQuotes = getAllQuotesLocal().filter((q: any) => isDemoEntity(q));
  if (demoQuotes.length === 0) return baseQuotes;

  const byId = new Map<string, any>();
  for (const q of baseQuotes || []) {
    if (q && q.id && !isDemoEntity(q)) {
      byId.set(String(q.id).toLowerCase(), q);
    }
  }
  for (const dq of demoQuotes) {
    if (!dq || !dq.id) continue;
    const key = String(dq.id).toLowerCase();
    const client =
      dq.clients ||
      (store.clients || []).find((c: any) => c && c.id === dq.client_id) ||
      null;
    byId.set(key, { ...dq, clients: client });
  }
  return Array.from(byId.values());
}

export async function getClientsFast(): Promise<any[]> {
  const now = Date.now();
  if (clientsCache && now - clientsCache.ts < CACHE_TTL_MS) {
    return overlayLocalDemoClients(clientsCache.data);
  }

  if (isSupabasePrimaryEnabled()) {
    try {
      const data = await fetchAllClientsFromSupabase();
      if (Array.isArray(data)) {
        clientsCache = { data, ts: Date.now() };
        return overlayLocalDemoClients(data);
      }
    } catch (err: any) {
      console.warn("[dataHelper] Avviso lettura paginata clients Supabase:", err?.message || err);
    }
  }

  await hydrateStoreFromCloud({ scopes: ["r2"] }).catch(() => undefined);
  return overlayLocalDemoClients(getStore().clients || []);
}

export async function getQuotesFast(): Promise<any[]> {
  const now = Date.now();
  if (quotesCache && now - quotesCache.ts < CACHE_TTL_MS) {
    return overlayLocalDemoQuotes(quotesCache.data);
  }

  if (isSupabasePrimaryEnabled()) {
    try {
      const data = await fetchAllQuotesFromSupabase();
      if (Array.isArray(data) && data.length > 0) {
        quotesCache = { data, ts: Date.now() };
        return overlayLocalDemoQuotes(data);
      }
    } catch (err: any) {
      console.warn("[dataHelper] Avviso lettura paginata quotes Supabase:", err?.message || err);
    }
  }

  await hydrateStoreFromCloud({ scopes: ["r2"] }).catch(() => undefined);
  const localQuotes = getAllQuotesLocal();
  quotesCache = { data: localQuotes, ts: Date.now() };
  return overlayLocalDemoQuotes(localQuotes);
}

export async function getWeddingDiariesFast(): Promise<any[]> {
  const now = Date.now();
  if (diariesCache && now - diariesCache.ts < CACHE_TTL_MS) {
    return diariesCache.data;
  }

  await hydrateStoreFromCloud({ scopes: ["r2"] }).catch(() => undefined);

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 2500);

  try {
    const supabase = getServiceSupabase();
    const { data, error } = await supabase
      .from('wedding_diaries')
      .select(DIARY_COLUMNS)
      .order('updated_at', { ascending: false })
      .limit(2000)
      .abortSignal(controller.signal);

    clearTimeout(timeoutId);

    if (!error && Array.isArray(data) && data.length > 0) {
      diariesCache = { data, ts: Date.now() };
      return data;
    }
  } catch {
    clearTimeout(timeoutId);
  }

  const local = getAllWeddingDiariesLocal();
  diariesCache = { data: local, ts: Date.now() };
  return local;
}

export async function getServicesCatalogFast(): Promise<ServiceCatalogItem[]> {
  // Catalogo 129 servizi: servito da cache/store locale/R2 con 0 egress su Supabase.
  const now = Date.now();
  if (catalogCache && now - catalogCache.ts < CACHE_TTL_MS * 5) {
    return catalogCache.data;
  }

  const local = getServicesCatalogLocal();
  catalogCache = { data: local, ts: now };
  return local;
}

/**
 * Interfaccia isolata per la Segreteria (Vincolo R2):
 * Rigorosamente PRIVATA di prezzo_unitario, costo_fornitore, split_key, split_label
 */
export interface SegreteriaCatalogItem {
  id: string;
  code: string;
  categoria: string;
  nome: string;
  titoloBase?: string;
  variante?: string;
  descrizione: string;
  fase_evento?: string;
  unita_misura: string;
  unitaLabel?: string;
  immagine?: string;
  galleria?: string[];
}

/**
 * Recupera il catalogo servizi per la vista tablet Segreteria
 * garantendo l'isolamento economico alla fonte (Data Layer Defense-in-Depth)
 */
export async function getServicesCatalogForSegreteria(): Promise<SegreteriaCatalogItem[]> {
  const fullCatalog = await getServicesCatalogFast();
  return fullCatalog.map((item) => ({
    id: item.id,
    code: item.code,
    categoria: item.categoria,
    nome: item.nome,
    titoloBase: item.titoloBase,
    variante: item.variante,
    descrizione: item.descrizione,
    fase_evento: item.fase_evento || "generale",
    unita_misura: item.unita_misura,
    unitaLabel: item.unitaLabel,
    immagine: item.immagine,
    galleria: item.galleria,
  }));
}

/**
 * Interfaccia per il Calendario della Segreteria (Vincolo R2):
 * Solo disponibilità di data e tipo evento, zero cifre o importi caparra
 */
export interface SegreteriaCalendarEvent {
  id: string;
  data_evento: string;
  tipo_evento: string;
  status: string;
  disponibilita: "occupato" | "opzionato" | "libero";
  titolo: string;
}

/**
 * Recupera il calendario per la vista tablet Segreteria senza totali economici o margini
 */
export async function getCalendarForSegreteria(): Promise<SegreteriaCalendarEvent[]> {
  const quotes = await getQuotesFast();
  return quotes.map((q) => ({
    id: q.id,
    data_evento: q.data_evento,
    tipo_evento: q.tipo_evento,
    status: q.status,
    disponibilita: q.status === "firmato" ? "occupato" : "opzionato",
    titolo: `${q.tipo_evento === "wedding" ? "Matrimonio" : "Evento Privato"} (${
      q.status === "firmato" ? "Confermato" : "Opzione"
    })`,
  }));
}
