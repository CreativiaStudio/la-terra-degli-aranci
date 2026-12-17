'use server';

import { cookies, headers } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { checkBasicAuthAdminHeader, SESSION_COOKIE_NAME, verifySessionToken } from '@/lib/session';
import { sendSesEmail } from '@/lib/emailSes';
import type { EmailOutboxRecord } from '@/lib/localDb';
import {
  addClientExperienceLocal,
  createClientEventQuoteLocal,
  deleteClientExperienceLocal,
  getAllQuotesLocal,
  getStore,
  purgeAllDemoData,
  saveStore,
  updateClientLocal,
} from '@/lib/localDb';
import { checkVenueConflict } from '@/lib/eventStage';
import { SEMI_ESCLUSIVA_FORMULE } from '@/lib/contractMeta';
import { generateSignature } from '@/lib/crypto';
import { invalidateDataCache, getQuotesFast } from '@/lib/dataHelper';
import { getGCalClientsMap, invalidateGCalProjectionCache } from '@/lib/gcalProjection';
import { normalizePhoneNumber } from '@/lib/calendarSyncEngine';
import { mutateGCalSyncStateCloud, type ManualEventOverride } from '@/lib/gcalCloudStore';
import {
  fetchAllAppointmentsFromSupabase,
  getClientByIdFromSupabase,
  invalidateSupabaseDbCache,
  saveManualEventOverridesToSupabase,
  updateGCalEventFieldsInSupabase,
  upsertAppointmentsToSupabase,
  upsertClientsToSupabase,
  upsertQuotesToSupabase,
} from '@/lib/supabaseDb';
import { persistStoreToCloud } from '@/lib/cloudStoreSync';
import { logActivity, logError } from '@/lib/blackbox';
import { getSafeQuoteUrlRef, isDemoEntity } from '@/lib/demoRolePlay';

/**
 * Risolve un cliente dall'anagrafica primaria (Supabase EU -> store locale -> GCal)
 * e lo garantisce presente nello store locale in memoria per le operazioni CRM atomiche.
 */
async function ensureClientHydratedForMutation(clientId: string): Promise<any | null> {
  const id = String(clientId || '').trim();
  if (!id) return null;

  const store = getStore();
  let client = (store.clients || []).find((c: any) => c && String(c.id) === id) || null;

  const sbClient = await getClientByIdFromSupabase(id).catch(() => null);
  if (sbClient) {
    client = client ? { ...client, ...sbClient } : sbClient;
  }

  if (!client) {
    const gcalData = await getGCalClientsMap().catch(() => ({ clients: [], eventsByClient: new Map() }));
    client = (gcalData.clients || []).find((c: any) => c && String(c.id) === id) || null;
  }

  if (!client) return null;

  if (!Array.isArray(store.clients)) store.clients = [];
  const idx = store.clients.findIndex((c: any) => c && String(c.id) === id);
  if (idx === -1) {
    store.clients.push(client);
  } else {
    store.clients[idx] = { ...store.clients[idx], ...client };
  }
  saveStore(store);
  return client;
}

/** Formula di concessione selezionata dall'operatore nella Rubrica Clienti. */
export type ClientiFormula = 'esclusiva' | 'sala_bianca' | 'sala_tufo';

export interface CreateEventForClientInput {
  /** id esatto del cliente esistente in `store.clients`. */
  clientId: string;
  /** 'YYYY-MM-DD' */
  data_evento: string;
  turno: 'pranzo' | 'cena';
  formula: ClientiFormula;
  tipo_evento: 'wedding' | 'eventi';
}

export interface CreateEventForClientResult {
  success: boolean;
  error?: string;
  quoteId?: string;
  /** URL della pagina di firma/creazione del contratto per la nuova quote. */
  contractUrl?: string;
}

/** Verifica il formato di una data 'YYYY-MM-DD' realmente valida. */
function isValidDate(value: unknown): value is string {
  const raw = String(value ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return false;
  const parsed = new Date(`${raw}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return false;
  return parsed.toISOString().slice(0, 10) === raw;
}

/**
 * Crea una quote rapida ("Nuovo Evento") per un cliente ESISTENTE, riusando
 * nome/contatti del record originali e la data/turno/formula scelti.
 *
 * Prima di generare l'evento viene eseguito il controllo di disponibilità
 * (`checkVenueConflict`): pranzo e cena sono turni indipendenti e le regole di
 * esclusiva/semi-esclusiva sono quelle ufficiali dell'Art. 2-bis.
 */
export async function createEventForClientAction(
  input: CreateEventForClientInput
): Promise<CreateEventForClientResult> {
  try {
    const clientId = String(input?.clientId || '').trim();
    if (!clientId) return { success: false, error: 'Seleziona un cliente esistente.' };

    const client = await ensureClientHydratedForMutation(clientId);
    if (!client) return { success: false, error: 'Cliente non trovato nella rubrica.' };

    const dataEvento = String(input?.data_evento || '').trim();
    if (!isValidDate(dataEvento)) {
      return { success: false, error: 'Data evento non valida (formato YYYY-MM-DD).' };
    }

    const turno = input.turno === 'cena' ? 'cena' : 'pranzo';
    const formula: ClientiFormula =
      input.formula === 'esclusiva'
        ? 'esclusiva'
        : input.formula === 'sala_tufo'
          ? 'sala_tufo'
          : 'sala_bianca';

    const tipoEvento: 'wedding' | 'eventi' =
      input.tipo_evento === 'eventi' ? 'eventi' : 'wedding';

    // Controllo disponibilità sull'intero calendario Supabase + locale (escluso il nuovo record).
    const allQuotes = await getQuotesFast().catch(() => getAllQuotesLocal());
    const conflict = checkVenueConflict(dataEvento, turno, formula, allQuotes);
    if (conflict.hasConflict) {
      return { success: false, error: conflict.reason || 'Slot non disponibile nella data indicata.' };
    }

    const isEsclusiva = formula === 'esclusiva';
    const spazi = isEsclusiva ? [] : [...SEMI_ESCLUSIVA_FORMULE[formula].spazi];

    const saved = createClientEventQuoteLocal({
      client_id: clientId,
      tipo_evento: tipoEvento,
      data_evento: dataEvento,
      turno,
      tipo_esclusiva: isEsclusiva ? 'esclusiva' : 'semi_esclusiva',
      spazi_riservati: spazi,
      canale_contratto: 'accordo_diretto',
      source: 'admin_clienti',
      fase_contratto: 'accordo_diretto',
      prezzo: 0,
      items: [],
      note: 'Nuovo evento generato dalla Rubrica Clienti & Club TDA.',
    });

    if (!saved) {
      return { success: false, error: 'Cliente non trovato nella rubrica.' };
    }

    const isDemoTarget = isDemoEntity(client) || isDemoEntity({ id: saved.quoteId });

    // Scrittura primaria ACID su Supabase EU (mai su record demo)
    if (!isDemoTarget) {
      await upsertClientsToSupabase([client]).catch((e: any) =>
        console.warn('Avviso sync Supabase client padre:', e?.message || e)
      );
      await upsertQuotesToSupabase([
        {
          id: saved.quoteId,
          client_id: clientId,
          tipo_evento: tipoEvento,
          data_evento: dataEvento,
          turno,
          tipo_esclusiva: isEsclusiva ? 'esclusiva' : 'semi_esclusiva',
          formula_opzione: formula,
          spazi_riservati: spazi,
          prezzo: 0,
          totale_calcolato: 0,
          status: 'opzione',
          source: 'admin_clienti',
          items: [],
        },
      ]).catch((e: any) =>
        console.warn('Avviso sync Supabase nuova quote evento:', e?.message || e)
      );
    }

    await persistStoreToCloud(undefined, { skipSupabase: isDemoTarget }).catch(() => undefined);
    invalidateDataCache();
    invalidateGCalProjectionCache();

    revalidatePath('/admin/clienti');
    revalidatePath('/admin/clienti/' + clientId);
    revalidatePath('/admin/eventi');
    revalidatePath('/admin/calendario');
    revalidatePath('/admin/cassa');

    // Prezzo ancora da concordare: il contratto viene aperto in modalità firma,
    // così la Direzione completa gli importi nella scheda di creazione.
    const prezzo = '0';
    const preventivo = getSafeQuoteUrlRef(saved.quoteId);
    const sig = generateSignature(prezzo, preventivo);
    const tipoContratto = tipoEvento === 'eventi' ? 'eventi' : 'wedding';
    const contractUrl = `/contratti/${tipoContratto}?prezzo=${prezzo}&preventivo=${preventivo}&sig=${sig}`;

    logActivity({
      category: 'CLIENTI',
      actor: 'Direzione Roberto',
      action: 'EVENTO_CREATO_DA_CLIENTE',
      message: `Nuovo evento (${tipoEvento}) creato da scheda cliente ${client.nome || ''} ${client.cognome || ''}`.trim(),
      metadata: { clientId, quoteId: saved.quoteId, tipoEvento, dataEvento },
    });

    return { success: true, quoteId: saved.quoteId, contractUrl };
  } catch (err: unknown) {
    console.error('Errore in createEventForClientAction:', err);
    logError('CLIENTI', 'Direzione Roberto', 'EVENTO_DA_CLIENTE_ERRORE', err, { clientId: input?.clientId });
    const message = err instanceof Error && err.message ? err.message : 'Errore inatteso';
    return { success: false, error: message };
  }
}

/* ------------------------------------------------------------------ */
/* Scheda Cliente CRM — aggiornamenti relazione negli anni             */
/* ------------------------------------------------------------------ */

export interface ClientMutationResult {
  success: boolean;
  error?: string;
}

/** Invalida le due viste della scheda cliente (rubrica + dettaglio). */
function revalidateCliente(clientId: string): void {
  revalidatePath('/admin/clienti');
  revalidatePath('/admin/clienti/' + clientId);
}

/** Aggiorna i campi anagrafici/fiscali del cliente e gli snapshot collegati. */
export async function updateClientAction(
  clientId: string,
  patch: Record<string, any>
): Promise<ClientMutationResult> {
  try {
    const id = String(clientId || '').trim();
    if (!id) return { success: false, error: 'Cliente non valido.' };
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
      return { success: false, error: 'Dati da salvare non validi.' };
    }

    const existing = await ensureClientHydratedForMutation(id);
    if (!existing) return { success: false, error: 'Cliente non trovato in rubrica.' };

    // Imposta crm_verified = true quando Roberto modifica manualmente l'anagrafica,
    // così nessun sync Google Calendar futuro sovrascriverà mai i dati verificati.
    const verifiedPatch = { ...patch, crm_verified: true, updated_at: new Date().toISOString() };
    const updated = updateClientLocal(id, verifiedPatch);
    if (!updated) return { success: false, error: 'Cliente non trovato in rubrica.' };

    await upsertClientsToSupabase([{ ...existing, ...updated, crm_verified: true }]).catch((e: any) =>
      console.warn('Avviso sync Supabase client:', e?.message || e)
    );
    invalidateDataCache('clients');
    invalidateDataCache('quotes');
    invalidateGCalProjectionCache();

    revalidateCliente(id);
    logActivity({
      category: 'CLIENTI',
      actor: 'Direzione Roberto',
      action: 'CLIENTE_AGGIORNATO',
      message: `Anagrafica cliente aggiornata: ${updated.nome || existing.nome || id} ${updated.cognome || existing.cognome || ''}`.trim(),
      metadata: { clientId: id, fields: Object.keys(patch) },
    });
    return { success: true };
  } catch (err: unknown) {
    console.error('Errore in updateClientAction:', err);
    logError('CLIENTI', 'Direzione Roberto', 'CLIENTE_AGGIORNAMENTO_ERRORE', err, { clientId });
    const message = err instanceof Error && err.message ? err.message : 'Errore inatteso';
    return { success: false, error: message };
  }
}

/** Normalizza l'elenco etichette manuali: trim, dedup case-insensitive e limiti. */
function cleanClientTags(tags: unknown): string[] {
  if (!Array.isArray(tags)) return [];
  const seen = new Set<string>();
  const clean: string[] = [];
  for (const raw of tags) {
    const value = String(raw ?? '').trim().slice(0, 40);
    if (!value) continue;
    const key = value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    clean.push(value);
    if (clean.length >= 30) break;
  }
  return clean;
}

/**
 * Salva le etichette manuali del cliente (es. VIP Club TDA, Sposi, Aziendale),
 * sovrascrivendo l'elenco precedente. Se l'array è vuoto il cliente torna al
 * fallback automatico nella rubrica.
 */
export async function updateClientTagsAction(
  clientId: string,
  tags: string[]
): Promise<ClientMutationResult> {
  try {
    const id = String(clientId || '').trim();
    if (!id) return { success: false, error: 'Cliente non valido.' };

    const existing = await ensureClientHydratedForMutation(id);
    if (!existing) return { success: false, error: 'Cliente non trovato in rubrica.' };

    const cleanTags = cleanClientTags(tags);
    const updated = updateClientLocal(id, { tags: cleanTags });
    if (!updated) return { success: false, error: 'Cliente non trovato in rubrica.' };

    await upsertClientsToSupabase([{ ...existing, ...updated, tags: cleanTags }]).catch((e: any) =>
      console.warn('Avviso sync Supabase tags:', e?.message || e)
    );
    invalidateDataCache('clients');
    invalidateGCalProjectionCache();

    revalidateCliente(id);
    revalidatePath('/admin/clienti');
    logActivity({
      category: 'CLIENTI',
      actor: 'Direzione Roberto',
      action: 'CLIENTE_TAG_AGGIORNATI',
      message: `Etichette cliente aggiornate (${cleanTags.join(', ') || 'nessuna'})`,
      metadata: { clientId: id, tags: cleanTags },
    });
    return { success: true };
  } catch (err: unknown) {
    console.error('Errore in updateClientTagsAction:', err);
    logError('CLIENTI', 'Direzione Roberto', 'CLIENTE_TAG_ERRORE', err, { clientId });
    const message = err instanceof Error && err.message ? err.message : 'Errore inatteso';
    return { success: false, error: message };
  }
}

export interface ClientExperienceInput {
  titolo: string;
  data: string;
  coperti: number;
  totale_speso: number;
  note?: string;
}

/** Registra la partecipazione del cliente a un evento organizzato dalla location. */
export async function addClientExperienceAction(
  clientId: string,
  exp: ClientExperienceInput
): Promise<ClientMutationResult> {
  try {
    const id = String(clientId || '').trim();
    if (!id) return { success: false, error: 'Cliente non valido.' };

    const titolo = String(exp?.titolo || '').trim();
    if (!titolo) {
      return { success: false, error: "Indica il titolo dell'evento (es. San Valentino, Pasqua)." };
    }

    const data = String(exp?.data || '').trim();
    if (!isValidDate(data)) {
      return { success: false, error: 'Inserisci una data valida per l\'evento.' };
    }

    const coperti = Number(exp?.coperti);
    const totaleSpeso = Number(exp?.totale_speso);

    const existing = await ensureClientHydratedForMutation(id);
    if (!existing) return { success: false, error: 'Cliente non trovato in rubrica.' };

    const updated = addClientExperienceLocal(id, {
      titolo,
      data,
      coperti: Number.isFinite(coperti) ? coperti : 0,
      totale_speso: Number.isFinite(totaleSpeso) ? totaleSpeso : 0,
      note: exp?.note,
    });
    if (!updated) return { success: false, error: 'Cliente non trovato in rubrica.' };

    await upsertClientsToSupabase([{ ...existing, ...updated }]).catch((e: any) =>
      console.warn('Avviso sync Supabase esperienza cliente:', e?.message || e)
    );
    await persistStoreToCloud().catch(() => undefined);
    invalidateDataCache('clients');

    revalidateCliente(id);
    return { success: true };
  } catch (err: unknown) {
    console.error('Errore in addClientExperienceAction:', err);
    const message = err instanceof Error && err.message ? err.message : 'Errore inatteso';
    return { success: false, error: message };
  }
}

/** Elimina un'esperienza location dalla storia del cliente. */
export async function deleteClientExperienceAction(
  clientId: string,
  expId: string
): Promise<ClientMutationResult> {
  try {
    const id = String(clientId || '').trim();
    const experienceId = String(expId || '').trim();
    if (!id || !experienceId) return { success: false, error: 'Riferimenti non validi.' };

    const existing = await ensureClientHydratedForMutation(id);
    if (!existing) return { success: false, error: 'Cliente non trovato in rubrica.' };

    const updated = deleteClientExperienceLocal(id, experienceId);
    if (!updated) return { success: false, error: 'Cliente non trovato in rubrica.' };

    await upsertClientsToSupabase([{ ...existing, ...updated }]).catch((e: any) =>
      console.warn('Avviso sync Supabase rimozione esperienza:', e?.message || e)
    );
    await persistStoreToCloud().catch(() => undefined);
    invalidateDataCache('clients');

    revalidateCliente(id);
    return { success: true };
  } catch (err: unknown) {
    console.error('Errore in deleteClientExperienceAction:', err);
    const message = err instanceof Error && err.message ? err.message : 'Errore inatteso';
    return { success: false, error: message };
  }
}

export interface ClientPreferencesInput {
  note_roberto?: string;
  intolleranze?: string;
  cibi_preferiti?: string;
  vini_preferiti?: string;
  spazi_del_cuore?: string;
  anniversario?: string;
}

/** Campi ammessi sul record cliente per la "Memoria della Tenuta". */
const CLIENT_PREFERENCE_KEYS: Array<keyof ClientPreferencesInput> = [
  'note_roberto',
  'intolleranze',
  'cibi_preferiti',
  'vini_preferiti',
  'spazi_del_cuore',
  'anniversario',
];

/** Salva le preferenze permanenti e le note confidenziali della persona. */
export async function updateClientPreferencesAction(
  clientId: string,
  prefs: ClientPreferencesInput
): Promise<ClientMutationResult> {
  try {
    const id = String(clientId || '').trim();
    if (!id) return { success: false, error: 'Cliente non valido.' };

    const patch: Record<string, string> = {};
    for (const key of CLIENT_PREFERENCE_KEYS) {
      const value = prefs?.[key];
      if (value !== undefined) patch[key] = String(value ?? '').trim();
    }

    const existing = await ensureClientHydratedForMutation(id);
    if (!existing) return { success: false, error: 'Cliente non trovato in rubrica.' };

    const updated = updateClientLocal(id, patch);
    if (!updated) return { success: false, error: 'Cliente non trovato in rubrica.' };

    await upsertClientsToSupabase([{ ...existing, ...updated }]).catch((e: any) =>
      console.warn('Avviso sync Supabase preferenze cliente:', e?.message || e)
    );
    await persistStoreToCloud().catch(() => undefined);
    invalidateDataCache('clients');

    revalidateCliente(id);
    return { success: true };
  } catch (err: unknown) {
    console.error('Errore in updateClientPreferencesAction:', err);
    const message = err instanceof Error && err.message ? err.message : 'Errore inatteso';
    return { success: false, error: message };
  }
}

/**
 * Rimuove tutti i dati demo (clienti demo, preventivi demo, pagamenti demo ed extra demo)
 * senza intaccare in alcun modo i contatti reali (es. Open Day e clienti storici).
 */
export async function purgeDemoDataAction(): Promise<{
  success: boolean;
  error?: string;
  removed?: {
    removedClients: number;
    removedQuotes: number;
    removedPayments: number;
    removedExtraQuotes: number;
    removedContracts: number;
  };
}> {
  try {
    const res = purgeAllDemoData();
    await persistStoreToCloud(undefined, { skipSupabase: true, authoritativeDemoState: true }).catch(() => undefined);
    invalidateDataCache();
    revalidatePath('/admin/clienti');
    revalidatePath('/admin/cassa');
    revalidatePath('/admin/contratti');
    revalidatePath('/admin/preventivi');
    revalidatePath('/admin/dashboard');
    logActivity({
      level: 'WARN',
      category: 'SISTEMA',
      actor: 'Direzione Roberto',
      action: 'DATI_DEMO_PULITI',
      message: `Pulizia dati demo eseguita: rimossi ${res.removedClients} clienti, ${res.removedQuotes} preventivi, ${res.removedPayments} incassi`,
      metadata: res,
    });
    return { success: true, removed: res };
  } catch (err: unknown) {
    console.error('Errore in purgeDemoDataAction:', err);
    logError('SISTEMA', 'Direzione Roberto', 'DATI_DEMO_PULIZIA_ERRORE', err);
    const message = err instanceof Error && err.message ? err.message : 'Errore inatteso';
    return { success: false, error: message };
  }
}

/**
 * Unisce un profilo cliente duplicato (`sourceClientId`) dentro il profilo
 * principale (`targetClientId`), spostando tutti gli eventi, gli appuntamenti
 * e i numeri di telefono/email secondari (caso cambio numero del cliente) con
 * blocco permanente `manual_event_overrides` contro sovrascritture future.
 */
export async function mergeClientIntoTargetAction(input: {
  sourceClientId: string;
  targetClientId: string;
}): Promise<{
  success: boolean;
  error?: string;
  movedQuotesCount?: number;
  movedAppointmentsCount?: number;
}> {
  try {
    const sourceId = String(input?.sourceClientId || '').trim();
    const targetId = String(input?.targetClientId || '').trim();
    if (!sourceId || !targetId || sourceId === targetId) {
      return { success: false, error: 'Seleziona due profili diversi da unire.' };
    }

    const [sourceClient, targetClient] = await Promise.all([
      ensureClientHydratedForMutation(sourceId),
      ensureClientHydratedForMutation(targetId),
    ]);
    if (!sourceClient || !targetClient) {
      return { success: false, error: 'Uno dei due profili non è stato trovato in rubrica.' };
    }

    const nowIso = new Date().toISOString();
    const nextTarget: any = { ...targetClient, crm_verified: true, updated_at: nowIso };
    delete nextTarget.needs_review;

    // 1. Unisci telefoni ed email dal profilo duplicato al profilo principale
    const mainNormPhone = normalizePhoneNumber(nextTarget.telefono);
    const secPhones: string[] = Array.isArray(nextTarget.telefoni_secondari)
      ? [...nextTarget.telefoni_secondari]
      : [];
    const seenPhones = new Set<string>(
      [mainNormPhone, ...secPhones.map((p) => normalizePhoneNumber(p))].filter(Boolean)
    );
    const sourcePhoneCandidates = [
      sourceClient.telefono,
      ...(Array.isArray(sourceClient.telefoni_secondari) ? sourceClient.telefoni_secondari : []),
    ];
    for (const p of sourcePhoneCandidates) {
      const s = String(p || '').trim();
      const pn = normalizePhoneNumber(s);
      if (!pn || seenPhones.has(pn)) continue;
      if (!nextTarget.telefono) nextTarget.telefono = s;
      else secPhones.push(pn);
      seenPhones.add(pn);
    }
    if (secPhones.length > 0) nextTarget.telefoni_secondari = secPhones;

    const mainEmail = String(nextTarget.email || '').trim().toLowerCase();
    const secEmails: string[] = Array.isArray(nextTarget.email_secondarie)
      ? [...nextTarget.email_secondarie]
      : [];
    const seenEmails = new Set<string>(
      [mainEmail, ...secEmails.map((e) => String(e || '').trim().toLowerCase())].filter(Boolean)
    );
    const sourceEmailCandidates = [
      sourceClient.email,
      ...(Array.isArray(sourceClient.email_secondarie) ? sourceClient.email_secondarie : []),
    ];
    for (const e of sourceEmailCandidates) {
      const s = String(e || '').trim().toLowerCase();
      if (!s || !s.includes('@') || seenEmails.has(s)) continue;
      if (!nextTarget.email) nextTarget.email = s;
      else secEmails.push(s);
      seenEmails.add(s);
    }
    if (secEmails.length > 0) nextTarget.email_secondarie = secEmails;

    const mergedTags = Array.from(
      new Set([
        ...(Array.isArray(nextTarget.tags) ? nextTarget.tags.map(String) : []),
        ...(Array.isArray(sourceClient.tags) ? sourceClient.tags.map(String) : []),
      ])
    ).filter((t) => t !== 'Unito in altro profilo');
    nextTarget.tags = mergedTags;

    const sourceTags = Array.from(
      new Set([
        ...(Array.isArray(sourceClient.tags) ? sourceClient.tags.map(String) : []),
        'Unito in altro profilo',
      ])
    );
    const nextSource = {
      ...sourceClient,
      crm_verified: true,
      tags: sourceTags,
      note: [
        String(sourceClient.note || '').trim(),
        `[CRM] Unito in ${nextTarget.nome || ''} ${nextTarget.cognome || ''} (${targetId}) il ${nowIso.slice(0, 10)}.`,
      ]
        .filter(Boolean)
        .join('\n'),
      updated_at: nowIso,
    };

    const store = getStore();
    updateClientLocal(targetId, nextTarget);
    updateClientLocal(sourceId, nextSource);

    const [allQuotes, sbAppts] = await Promise.all([
      getQuotesFast().catch(() => getAllQuotesLocal()),
      fetchAllAppointmentsFromSupabase(true).catch(() => store.appointments || []),
    ]);
    const allAppts = Array.isArray(sbAppts) && sbAppts.length > 0 ? sbAppts : store.appointments || [];

    const quotesToMove = allQuotes
      .filter((q: any) => String(q?.client_id || '') === sourceId)
      .map((q: any) => ({ ...q, client_id: targetId, clients: nextTarget, updated_at: nowIso }));
    const apptsToMove = allAppts
      .filter((a: any) => String(a?.client_id || '') === sourceId)
      .map((a: any) => ({ ...a, client_id: targetId, updated_at: nowIso }));

    // Aggiorna anche copie locali se presenti
    for (const q of store.quotes || []) {
      if (q && String(q.client_id || '') === sourceId) {
        q.client_id = targetId;
        q.clients = nextTarget;
        q.updated_at = nowIso;
      }
    }
    for (const a of store.appointments || []) {
      if (a && String(a.client_id || '') === sourceId) {
        a.client_id = targetId;
        a.updated_at = nowIso;
      }
    }
    saveStore(store);

    await upsertClientsToSupabase([nextTarget, nextSource]).catch((e: any) =>
      console.warn('[mergeClient] avviso upsert clients:', e?.message || e)
    );
    if (quotesToMove.length > 0) {
      await upsertQuotesToSupabase(quotesToMove).catch((e: any) =>
        console.warn('[mergeClient] avviso upsert quotes:', e?.message || e)
      );
    }
    if (apptsToMove.length > 0) {
      await upsertAppointmentsToSupabase(apptsToMove).catch((e: any) =>
        console.warn('[mergeClient] avviso upsert appointments:', e?.message || e)
      );
    }

    const targetDisplayName =
      [nextTarget.nome, nextTarget.cognome].filter(Boolean).join(' ').trim() || 'Cliente';
    const targetPartner = String(nextTarget.partner || nextTarget.sposera_nome || '').trim();
    const overridePatch: Record<string, ManualEventOverride> = {};

    for (const q of quotesToMove) {
      const gid = String(
        q.gcal_id || (String(q.id || '').startsWith('gcal-ev-') ? String(q.id).slice(8) : '')
      ).trim();
      const ov: ManualEventOverride = {
        entityId: String(q.id),
        entityType: 'quote',
        ...(gid ? { gcalId: gid } : {}),
        clientId: targetId,
        updatedAt: nowIso,
        updatedBy: 'Direzione TDA (Unione CRM)',
      };
      overridePatch[String(q.id)] = ov;
      if (gid) {
        overridePatch[`gcal:${gid}`] = ov;
        overridePatch[`gcal-ev-${gid}`] = ov;
        await updateGCalEventFieldsInSupabase(gid, {
          client_id: targetId,
          client_nome: targetPartner ? `${targetDisplayName} & ${targetPartner}` : targetDisplayName,
          client_cognome: nextTarget.cognome || null,
          client_partner: targetPartner || null,
          client_telefono: nextTarget.telefono || null,
          client_email: nextTarget.email || null,
        }).catch(() => undefined);
      }
    }
    for (const a of apptsToMove) {
      const gid = String(
        (a as any).gcal_id ||
          (String(a.id || '').startsWith('gcal-appt-') ? String(a.id).slice(10) : '')
      ).trim();
      const ov: ManualEventOverride = {
        entityId: String(a.id),
        entityType: 'appointment',
        ...(gid ? { gcalId: gid } : {}),
        clientId: targetId,
        updatedAt: nowIso,
        updatedBy: 'Direzione TDA (Unione CRM)',
      };
      overridePatch[String(a.id)] = ov;
      if (gid) {
        overridePatch[`gcal:${gid}`] = ov;
        overridePatch[`gcal-appt-${gid}`] = ov;
        await updateGCalEventFieldsInSupabase(gid, {
          client_id: targetId,
          client_nome: targetPartner ? `${targetDisplayName} & ${targetPartner}` : targetDisplayName,
          client_cognome: nextTarget.cognome || null,
          client_partner: targetPartner || null,
          client_telefono: nextTarget.telefono || null,
          client_email: nextTarget.email || null,
        }).catch(() => undefined);
      }
    }

    if (Object.keys(overridePatch).length > 0) {
      await saveManualEventOverridesToSupabase(overridePatch).catch(() => undefined);
    }

    await mutateGCalSyncStateCloud((state) => {
      state.manualOverrides = { ...(state.manualOverrides || {}), ...overridePatch };
      for (let i = 0; i < (state.clients || []).length; i++) {
        if (String(state.clients[i]?.id || '') === targetId) state.clients[i] = nextTarget;
        if (String(state.clients[i]?.id || '') === sourceId) state.clients[i] = nextSource;
      }
      for (const ev of state.events || []) {
        if (String(ev?.client_id || '') === sourceId) {
          ev.client_id = targetId;
          ev.client_nome = targetPartner ? `${targetDisplayName} & ${targetPartner}` : targetDisplayName;
          ev.client_cognome = nextTarget.cognome || undefined;
          ev.client_partner = targetPartner || undefined;
          if (nextTarget.email) ev.client_email = nextTarget.email;
          if (nextTarget.telefono) ev.client_telefono = nextTarget.telefono;
          ev.has_incomplete_data = false;
        }
      }
    }).catch(() => undefined);

    await persistStoreToCloud().catch(() => undefined);
    invalidateDataCache();
    invalidateGCalProjectionCache();
    invalidateSupabaseDbCache();

    revalidateCliente(targetId);
    revalidateCliente(sourceId);
    revalidatePath('/admin/eventi');
    revalidatePath('/admin/statistiche');
    logActivity({
      category: 'CLIENTI',
      actor: 'Direzione Roberto',
      action: 'CLIENTI_UNITI',
      message: `Profilo duplicato ${sourceId.slice(0, 8)} unito in ${targetId.slice(0, 8)} (${quotesToMove.length} eventi, ${apptsToMove.length} visite)`,
      metadata: { sourceId, targetId, movedQuotesCount: quotesToMove.length, movedAppointmentsCount: apptsToMove.length },
    });

    return {
      success: true,
      movedQuotesCount: quotesToMove.length,
      movedAppointmentsCount: apptsToMove.length,
    };
  } catch (err: unknown) {
    console.error('Errore in mergeClientIntoTargetAction:', err);
    logError('CLIENTI', 'Direzione Roberto', 'CLIENTI_UNIONE_ERRORE', err, { input });
    return {
      success: false,
      error: err instanceof Error && err.message ? err.message : 'Errore durante unione profili.',
    };
  }
}

async function assertAdminRole(): Promise<{ ok: true } | { ok: false; error: string }> {
  const headerStore = await headers().catch(() => null);
  const basic = checkBasicAuthAdminHeader(headerStore?.get('authorization') || null);
  if (basic.validAdmin) return { ok: true };

  const cookieStore = await cookies().catch(() => null);
  const token = cookieStore?.get(SESSION_COOKIE_NAME)?.value;
  if (!token) {
    return { ok: false, error: 'Sessione non autenticata: accesso consentito solo alla Direzione.' };
  }
  const session = await verifySessionToken(token).catch(() => null);
  if (!session || session.role !== 'admin') {
    return { ok: false, error: 'Accesso negato: azione consentita solo alla Direzione Admin.' };
  }
  return { ok: true };
}

/** Invia una comunicazione dalla Scheda Cliente CRM tramite Amazon SES Milano (`info@laterradegliaranci.it`). */
export async function sendClientEmailSesAction(input: {
  clientId: string;
  toEmail: string;
  subject: string;
  bodyText: string;
  templateKey: string;
  recipientName?: string;
  quoteId?: string;
  ctaLabel?: string;
  ctaUrl?: string;
}): Promise<{
  success: boolean;
  messageId?: string;
  simulatedDemo?: boolean;
  outboxEntry?: EmailOutboxRecord;
  error?: string;
}> {
  try {
    const auth = await assertAdminRole();
    if (!auth.ok) return { success: false, error: auth.error };

    const clientId = String(input?.clientId || '').trim();
    const toEmail = String(input?.toEmail || '').trim();
    const subject = String(input?.subject || '').trim();
    const bodyText = String(input?.bodyText || '').trim();
    if (!clientId) return { success: false, error: 'Cliente non specificato.' };
    if (!toEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(toEmail)) {
      return { success: false, error: 'Indirizzo email destinatario non valido.' };
    }
    if (!subject || !bodyText) {
      return { success: false, error: 'Oggetto e testo dell’email sono obbligatori.' };
    }

    const sesRes = await sendSesEmail({
      to: toEmail,
      subject,
      text: bodyText,
      recipientName: input.recipientName,
      ctaLabel: input.ctaLabel,
      ctaUrl: input.ctaUrl,
      templateKey: `crm_${input.templateKey || 'custom'}`,
      clientId,
      quoteId: input.quoteId,
      isDemo: isDemoEntity({ id: clientId, email: toEmail }) || isDemoEntity({ id: input.quoteId }),
      actor: 'Direzione CRM',
    });

    if (!sesRes.success) {
      return {
        success: false,
        outboxEntry: sesRes.entry,
        error: sesRes.error || 'Invio email tramite Amazon SES non riuscito.',
      };
    }

    revalidateCliente(clientId);
    return {
      success: true,
      messageId: sesRes.messageId,
      simulatedDemo: Boolean(sesRes.simulatedDemo),
      outboxEntry: sesRes.entry,
    };
  } catch (err: any) {
    logError('CLIENTI', 'Direzione CRM', 'CRM_EMAIL_SES_ERRORE', err, {
      clientId: input?.clientId,
    });
    return {
      success: false,
      error: err?.message || 'Errore imprevisto durante invio email Amazon SES.',
    };
  }
}
