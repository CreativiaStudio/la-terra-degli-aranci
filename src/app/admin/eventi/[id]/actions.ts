'use server';

import { cookies, headers } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { checkBasicAuthAdminHeader, SESSION_COOKIE_NAME, verifySessionToken } from '@/lib/session';
import { sendSesEmail } from '@/lib/emailSes';
import {
  getAllQuotesLocal,
  getQuoteLocal,
  getStore,
  saveStore,
  updateClientLocal,
  updateQuoteScheduleLocal,
  updateServiceTicketStatusLocal,
  type EmailOutboxRecord,
} from '@/lib/localDb';
import { SEMI_ESCLUSIVA_FORMULE } from '@/lib/contractMeta';
import { checkVenueConflict } from '@/lib/eventStage';
import { hydrateStoreFromCloud, persistStoreToCloud } from '@/lib/cloudStoreSync';
import { getClientsFast, getQuotesFast, invalidateDataCache } from '@/lib/dataHelper';
import { isGCalWriteEnabled, normalizePhoneNumber } from '@/lib/calendarSyncEngine';
import { mutateGCalSyncStateCloud, type ManualEventOverride } from '@/lib/gcalCloudStore';
import {
  findProjectedGCalQuoteById,
  getGCalClientsMap,
  invalidateGCalProjectionCache,
} from '@/lib/gcalProjection';
import { EVENT_CATEGORY_OPTIONS } from '@/lib/statisticheEngine';
import {
  getClientByIdFromSupabase,
  invalidateSupabaseDbCache,
  readManualEventOverridesFromSupabase,
  readMetaPayloadFromSupabase,
  saveManualEventOverridesToSupabase,
  updateGCalEventFieldsInSupabase,
  upsertClientsToSupabase,
  upsertQuotesToSupabase,
  writeMetaPayloadToSupabase,
} from '@/lib/supabaseDb';
import { isDemoEntity } from '@/lib/demoRolePlay';
import { logActivity, logError } from '@/lib/blackbox';

export interface RescheduleEventInput {
  quoteId: string;
  /** 'YYYY-MM-DD' */
  data_evento: string;
  turno: string;
  formula: 'esclusiva' | 'sala_bianca' | 'sala_tufo' | string;
}

export interface RescheduleEventResult {
  success: boolean;
  error?: string;
}

/**
 * Sposta data/turno/formula di un evento dopo la verifica server-side dei conflitti
 * (pranzo e cena indipendenti, esclusiva sul turno, capienze sala Bianca/Tufo).
 */
export async function rescheduleEventAction(
  input: RescheduleEventInput
): Promise<RescheduleEventResult> {
  try {
    await hydrateStoreFromCloud();
    const quoteId = String(input?.quoteId || '').trim();
    if (!quoteId) return { success: false, error: 'Evento non specificato' };

    const allQuotes = await getQuotesFast().catch(() => getAllQuotesLocal());
    const quote =
      getQuoteLocal(quoteId) ||
      allQuotes.find((q: any) => String(q?.id || '').toLowerCase() === quoteId.toLowerCase()) ||
      null;
    if (!quote) return { success: false, error: 'Evento non trovato' };

    const isGCalSourced =
      quoteId.startsWith('gcal-ev-') ||
      Boolean((quote as any).gcal_id) ||
      (quote as any).source === 'google_calendar';
    if (isGCalSourced && !isGCalWriteEnabled()) {
      return {
        success: false,
        error:
          'Modalità Sola Lettura Google Calendar attiva: sposta data o orario direttamente su Google Calendar.',
      };
    }

    const dataEvento = String(input?.data_evento || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dataEvento)) {
      return { success: false, error: 'Data non valida (formato YYYY-MM-DD)' };
    }

    const turno = input?.turno === 'cena' ? 'cena' : 'pranzo';
    const formula = String(input?.formula || 'esclusiva');
    const tipoEsclusiva = formula === 'esclusiva' ? 'esclusiva' : 'semi_esclusiva';

    const spazi =
      formula === 'esclusiva'
        ? []
        : [...SEMI_ESCLUSIVA_FORMULE[formula === 'sala_tufo' ? 'sala_tufo' : 'sala_bianca'].spazi];

    const conflict = checkVenueConflict(
      dataEvento,
      turno,
      formula,
      allQuotes,
      quote.id
    );
    if (conflict.hasConflict) {
      return { success: false, error: conflict.reason || 'Conflitto di disponibilità sulla data scelta' };
    }

    const updatedLocal = updateQuoteScheduleLocal(quoteId, {
      data_evento: dataEvento,
      turno,
      tipo_esclusiva: tipoEsclusiva,
      formula_opzione: formula,
      spazi_riservati: spazi,
    });
    const mergedUpdated = {
      ...(updatedLocal || quote),
      data_evento: dataEvento,
      turno,
      tipo_esclusiva: tipoEsclusiva,
      formula_opzione: formula,
      spazi_riservati: spazi,
      updated_at: new Date().toISOString(),
    };
    const sbUpd = await upsertQuotesToSupabase([mergedUpdated]).catch(() => ({ ok: false }));
    if (!updatedLocal && !sbUpd.ok) {
      return { success: false, error: 'Aggiornamento non riuscito' };
    }
    await persistStoreToCloud();
    invalidateDataCache();

    revalidatePath('/admin/eventi');
    revalidatePath(`/admin/eventi/${quote.id}`);
    revalidatePath('/admin/calendario');
    logActivity({
      category: 'EVENTI',
      actor: 'Direzione Roberto',
      action: 'EVENTO_RIPROGRAMMATO',
      message: `Evento ${quote.id} riprogrammato al ${dataEvento} (${turno}, ${formula})`,
      metadata: { quoteId: quote.id, dataEvento, turno, formula },
    });
    return { success: true };
  } catch (err: unknown) {
    console.error('Errore in rescheduleEventAction:', err);
    logError('EVENTI', 'Direzione Roberto', 'EVENTO_RIPROGRAMMAZIONE_ERRORE', err, { input });
    return { success: false, error: err instanceof Error ? err.message : 'Errore inatteso' };
  }
}

export interface UpdateServiceTicketStatusInput {
  ticketId: string;
  status: 'nuovo' | 'in_valutazione' | 'approvato' | 'rifiutato';
  noteDirezione?: string;
  allegatoBId?: string;
  quoteId?: string;
}

export type UpdateServiceTicketStatusResult =
  | { success: true; ticket: NonNullable<ReturnType<typeof updateServiceTicketStatusLocal>> }
  | { success: false; error: string };

/** Aggiorna lo stato di valutazione di un Ticket Richiesta Servizi. */
export async function updateServiceTicketStatusAction(
  input: UpdateServiceTicketStatusInput
): Promise<UpdateServiceTicketStatusResult> {
  try {
    await hydrateStoreFromCloud();
    const ticketId = String(input?.ticketId || '').trim();
    if (!ticketId) return { success: false, error: 'Ticket non specificato' };

    const ticket = updateServiceTicketStatusLocal(
      ticketId,
      input.status,
      input.noteDirezione,
      input.allegatoBId
    );
    if (!ticket) return { success: false, error: 'Ticket non trovato' };
    await persistStoreToCloud();
    invalidateDataCache();

    if (input.quoteId) {
      revalidatePath(`/admin/eventi/${input.quoteId}`);
      revalidatePath('/admin/eventi');
      revalidatePath('/cliente');
    }

    logActivity({
      category: 'EVENTI',
      actor: 'Direzione Roberto',
      action: 'TICKET_STATO_AGGIORNATO',
      message: `Ticket ${ticketId} aggiornato a "${input.status}"`,
      metadata: { ticketId, status: input.status, quoteId: input.quoteId },
    });

    return { success: true, ticket };
  } catch (err: unknown) {
    console.error('Errore in updateServiceTicketStatusAction:', err);
    logError('EVENTI', 'Direzione Roberto', 'TICKET_STATO_ERRORE', err, { input });
    return { success: false, error: err instanceof Error ? err.message : 'Errore inatteso' };
  }
}

export type CoccolaTemplateKey =
  | 'conferma_visita'
  | 'promemoria_30gg'
  | 'promemoria_10gg'
  | 'ringraziamento_post';

export interface CoccolaLogEntry {
  id: string;
  quoteId: string;
  templateKey: CoccolaTemplateKey;
  channel: 'whatsapp' | 'email' | 'copiato';
  sentAt: string;
  sentBy: string;
}

export type CoccolaLogsMap = Record<string, CoccolaLogEntry[]>;
export type CoccolaCustomTexts = Partial<Record<CoccolaTemplateKey, string>>;
export type CoccolaCustomTextsMap = Record<string, CoccolaCustomTexts>;

/** Legge i testi "Coccola Cliente" personalizzati per un singolo evento/cliente da Supabase EU. */
export async function getCoccolaCustomTextsForQuoteServer(
  quoteId: string
): Promise<CoccolaCustomTexts> {
  const id = String(quoteId || '').trim();
  if (!id) return {};
  if (isDemoEntity({ id })) {
    const store = getStore() as any;
    const entry = store?.coccola_custom_texts?.[id];
    return entry && typeof entry === 'object' ? entry : {};
  }
  const sbMap = await readMetaPayloadFromSupabase<CoccolaCustomTextsMap>('coccola_custom_texts').catch(
    () => null
  );
  const entry = sbMap?.[id];
  return entry && typeof entry === 'object' ? entry : {};
}

/**
 * Salva (o ripristina allo standard se `text` è vuoto/null) il testo personalizzato
 * di una tab "Coccola Cliente" per questo specifico cliente/evento su Supabase EU (o solo R2/locale per demo).
 */
export async function saveCoccolaCustomTextAction(input: {
  quoteId: string;
  templateKey: CoccolaTemplateKey;
  text: string | null;
}): Promise<{ success: boolean; customTexts?: CoccolaCustomTexts; error?: string }> {
  try {
    const quoteId = String(input?.quoteId || '').trim();
    if (!quoteId) return { success: false, error: 'Evento non specificato.' };
    const isDemoTarget = isDemoEntity({ id: quoteId });
    if (isDemoTarget) {
      await hydrateStoreFromCloud({ scopes: ['r2'] }).catch(() => undefined);
    }

    const currentMap = isDemoTarget
      ? (((getStore() as any)?.coccola_custom_texts as CoccolaCustomTextsMap) || {})
      : (await readMetaPayloadFromSupabase<CoccolaCustomTextsMap>('coccola_custom_texts').catch(
          () => null
        )) || {};
    const prevEntry: CoccolaCustomTexts = { ...(currentMap[quoteId] || {}) };
    const cleanText = input.text == null ? '' : String(input.text).trim();

    if (cleanText) {
      prevEntry[input.templateKey] = cleanText;
    } else {
      delete prevEntry[input.templateKey];
    }

    const nextMap: CoccolaCustomTextsMap = { ...currentMap };
    if (Object.keys(prevEntry).length > 0) {
      nextMap[quoteId] = prevEntry;
    } else {
      delete nextMap[quoteId];
    }

    if (isDemoTarget) {
      const store = getStore() as any;
      store.coccola_custom_texts = nextMap;
      saveStore(store);
      await persistStoreToCloud(undefined, { skipSupabase: true }).catch(() => undefined);
    } else {
      const sbSafeMap: CoccolaCustomTextsMap = Object.fromEntries(
        Object.entries(nextMap).filter(([k]) => !isDemoEntity({ id: k }))
      );
      const res = await writeMetaPayloadToSupabase('coccola_custom_texts', sbSafeMap);
      if (!res.ok) {
        return { success: false, error: res.error || 'Impossibile salvare il testo personalizzato.' };
      }
    }

    revalidatePath(`/admin/eventi/${quoteId}`);
    return { success: true, customTexts: prevEntry };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Errore salvataggio testo personalizzato.' };
  }
}

/** Legge lo storico invii delle Automazioni Coccola per un evento da Supabase EU (o solo R2/locale per demo). */
export async function getCoccolaLogsForQuoteServer(quoteId: string): Promise<CoccolaLogEntry[]> {
  const id = String(quoteId || '').trim();
  if (!id) return [];
  if (isDemoEntity({ id })) {
    const store = getStore() as any;
    const list = store?.coccola_logs?.[id];
    return Array.isArray(list) ? list : [];
  }
  const sbMap = await readMetaPayloadFromSupabase<CoccolaLogsMap>('coccola_logs').catch(() => null);
  return Array.isArray(sbMap?.[id]) ? sbMap![id] : [];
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

async function recordCoccolaLogEntry(input: {
  quoteId: string;
  templateKey: CoccolaTemplateKey;
  channel: 'whatsapp' | 'email' | 'copiato';
}): Promise<CoccolaLogEntry> {
  const quoteId = input.quoteId;
  const isDemoTarget = isDemoEntity({ id: quoteId });
  if (isDemoTarget) {
    await hydrateStoreFromCloud({ scopes: ['r2'] }).catch(() => undefined);
  }
  const currentMap = isDemoTarget
    ? (((getStore() as any)?.coccola_logs as CoccolaLogsMap) || {})
    : (await readMetaPayloadFromSupabase<CoccolaLogsMap>('coccola_logs').catch(() => null)) || {};
  const entry: CoccolaLogEntry = {
    id: `coc-${Date.now()}`,
    quoteId,
    templateKey: input.templateKey,
    channel: input.channel,
    sentAt: new Date().toISOString(),
    sentBy: 'Direzione TDA',
  };
  const prevList = Array.isArray(currentMap[quoteId]) ? currentMap[quoteId] : [];
  const nextMap: CoccolaLogsMap = {
    ...currentMap,
    [quoteId]: [entry, ...prevList].slice(0, 30),
  };

  if (isDemoTarget) {
    const store = getStore() as any;
    store.coccola_logs = nextMap;
    saveStore(store);
    await persistStoreToCloud(undefined, { skipSupabase: true }).catch(() => undefined);
  } else {
    const sbSafeMap: CoccolaLogsMap = Object.fromEntries(
      Object.entries(nextMap).filter(([k]) => !isDemoEntity({ id: k }))
    );
    const res = await writeMetaPayloadToSupabase('coccola_logs', sbSafeMap);
    if (!res.ok) {
      console.warn('[eventi/actions] Avviso salvataggio coccola_logs su Supabase:', res.error);
    }
  }

  revalidatePath(`/admin/eventi/${quoteId}`);
  return entry;
}

/** Registra su Supabase EU (o locale/R2 per demo) l'invio di un'automazione "Coccola Cliente" (WhatsApp / Email). */
export async function logCoccolaSentAction(input: {
  quoteId: string;
  templateKey: CoccolaTemplateKey;
  channel: 'whatsapp' | 'email' | 'copiato';
}): Promise<{ success: boolean; entry?: CoccolaLogEntry; error?: string }> {
  try {
    const quoteId = String(input?.quoteId || '').trim();
    if (!quoteId) return { success: false, error: 'Evento non specificato.' };
    const entry = await recordCoccolaLogEntry({
      quoteId,
      templateKey: input.templateKey,
      channel: input.channel,
    });
    logActivity({
      category: 'EVENTI',
      actor: 'Direzione Roberto',
      action: 'COCCOLA_INVIATA',
      message: `Coccola "${input.templateKey}" registrata per evento ${quoteId.slice(0, 8)}`,
      metadata: { quoteId, templateKey: input.templateKey, channel: input.channel },
    });
    return { success: true, entry };
  } catch (err: any) {
    logError('EVENTI', 'Direzione Roberto', 'COCCOLA_ERRORE', err, { quoteId: input?.quoteId });
    return { success: false, error: err?.message || 'Errore tracciamento coccola.' };
  }
}

/** Invia direttamente un'email "Coccola Cliente" dal gestionale via Amazon SES Milano (`info@laterradegliaranci.it`). */
export async function sendCoccolaEmailSesAction(input: {
  quoteId: string;
  clientId?: string;
  templateKey: CoccolaTemplateKey;
  toEmail: string;
  subject: string;
  bodyText: string;
  recipientName?: string;
  ctaLabel?: string;
  ctaUrl?: string;
}): Promise<{
  success: boolean;
  entry?: CoccolaLogEntry;
  outboxEntry?: EmailOutboxRecord;
  messageId?: string;
  simulatedDemo?: boolean;
  error?: string;
}> {
  try {
    const auth = await assertAdminRole();
    if (!auth.ok) return { success: false, error: auth.error };

    const quoteId = String(input?.quoteId || '').trim();
    const toEmail = String(input?.toEmail || '').trim();
    const subject = String(input?.subject || '').trim();
    const bodyText = String(input?.bodyText || '').trim();
    if (!quoteId) return { success: false, error: 'Evento non specificato.' };
    if (!toEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(toEmail)) {
      return { success: false, error: 'Indirizzo email cliente non valido o mancante.' };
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
      templateKey: `coccola_${input.templateKey}`,
      quoteId,
      clientId: input.clientId,
      isDemo: isDemoEntity({ id: quoteId, email: toEmail }) || isDemoEntity({ id: input.clientId }),
      actor: 'Direzione TDA',
    });

    if (!sesRes.success) {
      return {
        success: false,
        outboxEntry: sesRes.entry,
        error: sesRes.error || 'Invio email non riuscito.',
      };
    }

    const entry = await recordCoccolaLogEntry({
      quoteId,
      templateKey: input.templateKey,
      channel: 'email',
    });

    return {
      success: true,
      entry,
      outboxEntry: sesRes.entry,
      messageId: sesRes.messageId,
      simulatedDemo: Boolean(sesRes.simulatedDemo),
    };
  } catch (err: any) {
    logError('EVENTI', 'Direzione TDA', 'COCCOLA_SES_ERRORE', err, { quoteId: input?.quoteId });
    return {
      success: false,
      error: err?.message || "Errore imprevisto durante l'invio email.",
    };
  }
}

export interface ReassignEventClientResult {
  success: boolean;
  error?: string;
  newClientId?: string;
  newClientName?: string;
}

/**
 * Riassocia manualmente un evento a un diverso profilo Cliente CRM
 * (es. cliente che ha cambiato numero di telefono creando un duplicato),
 * trasferisce opzionalmente i contatti secondari e blocca la modifica in
 * `manual_event_overrides` così i futuri sync GCal non la sovrascrivono mai.
 */
export async function reassignEventClientAction(input: {
  quoteId: string;
  newClientId: string;
  transferContacts?: boolean;
}): Promise<ReassignEventClientResult> {
  try {
    await hydrateStoreFromCloud().catch(() => undefined);
    const quoteId = String(input?.quoteId || '').trim();
    const newClientId = String(input?.newClientId || '').trim();
    const transferContacts = input?.transferContacts !== false;

    if (!quoteId || !newClientId) {
      return { success: false, error: 'Evento o cliente di destinazione non specificato.' };
    }

    const allQuotes = await getQuotesFast().catch(() => getAllQuotesLocal());
    let quote: any =
      getQuoteLocal(quoteId) ||
      allQuotes.find((q: any) => String(q?.id || '').toLowerCase() === quoteId.toLowerCase()) ||
      null;
    if (!quote) {
      quote = await findProjectedGCalQuoteById(quoteId).catch(() => null);
    }
    if (!quote) {
      return { success: false, error: 'Evento non trovato.' };
    }

    const oldClientId = String(quote.client_id || quote.clients?.id || '').trim();
    if (oldClientId && oldClientId === newClientId) {
      return { success: false, error: 'Questo evento è già collegato al cliente selezionato.' };
    }

    // Risolvi il cliente target (Supabase -> store locale -> mappa GCal)
    const store = getStore();
    let targetClient: any =
      (await getClientByIdFromSupabase(newClientId).catch(() => null)) ||
      (store.clients || []).find((c: any) => String(c?.id || '') === newClientId) ||
      null;
    if (!targetClient) {
      const fastClients = await getClientsFast().catch(() => []);
      targetClient = fastClients.find((c: any) => String(c?.id || '') === newClientId) || null;
    }
    if (!targetClient) {
      const gcalMap = await getGCalClientsMap().catch(() => ({ clients: [] as any[] }));
      targetClient = gcalMap.clients.find((c: any) => String(c?.id || '') === newClientId) || null;
    }
    if (!targetClient) {
      return { success: false, error: 'Cliente selezionato non trovato nel CRM.' };
    }

    const gcalId = String(
      quote.gcal_id ||
        (String(quote.id || '').startsWith('gcal-ev-')
          ? String(quote.id).slice('gcal-ev-'.length)
          : '')
    ).trim();

    // Trasferisci eventuali recapiti dell'evento nei recapiti secondari del cliente target
    // così ogni futuro evento GCal col nuovo telefono si aggancia automaticamente a lui!
    let nextTargetClient = { ...targetClient, crm_verified: true, updated_at: new Date().toISOString() };
    if (transferContacts) {
      const candidatePhones = new Set<string>();
      const pushPhone = (raw: unknown) => {
        const s = String(raw || '').trim();
        if (normalizePhoneNumber(s)) candidatePhones.add(s);
      };
      pushPhone(quote.telefono);
      pushPhone(quote.clients?.telefono);
      if (Array.isArray(quote.clients?.telefoni_secondari)) {
        for (const p of quote.clients.telefoni_secondari) pushPhone(p);
      }

      const candidateEmails = new Set<string>();
      const pushEmail = (raw: unknown) => {
        const s = String(raw || '').trim().toLowerCase();
        if (s && s.includes('@')) candidateEmails.add(s);
      };
      pushEmail(quote.email);
      pushEmail(quote.clients?.email);
      if (Array.isArray(quote.clients?.email_secondarie)) {
        for (const em of quote.clients.email_secondarie) pushEmail(em);
      }

      const mainNormPhone = normalizePhoneNumber(nextTargetClient.telefono);
      const secPhones: string[] = Array.isArray(nextTargetClient.telefoni_secondari)
        ? [...nextTargetClient.telefoni_secondari]
        : [];
      const seenNormPhones = new Set<string>(
        [mainNormPhone, ...secPhones.map((p) => normalizePhoneNumber(p))].filter(Boolean)
      );
      for (const p of candidatePhones) {
        const pn = normalizePhoneNumber(p);
        if (!pn || seenNormPhones.has(pn)) continue;
        if (!nextTargetClient.telefono) {
          nextTargetClient.telefono = p;
        } else {
          secPhones.push(pn);
        }
        seenNormPhones.add(pn);
      }
      if (secPhones.length > 0) nextTargetClient.telefoni_secondari = secPhones;

      const mainEmailLower = String(nextTargetClient.email || '').trim().toLowerCase();
      const secEmails: string[] = Array.isArray(nextTargetClient.email_secondarie)
        ? [...nextTargetClient.email_secondarie]
        : [];
      const seenEmails = new Set<string>(
        [mainEmailLower, ...secEmails.map((e) => String(e || '').trim().toLowerCase())].filter(Boolean)
      );
      for (const em of candidateEmails) {
        if (seenEmails.has(em)) continue;
        if (!nextTargetClient.email) {
          nextTargetClient.email = em;
        } else {
          secEmails.push(em);
        }
        seenEmails.add(em);
      }
      if (secEmails.length > 0) nextTargetClient.email_secondarie = secEmails;
    }

    // Aggiorna cliente in store locale & Supabase `clients`
    if (!Array.isArray(store.clients)) store.clients = [];
    const cIdx = store.clients.findIndex((c: any) => String(c?.id || '') === newClientId);
    if (cIdx >= 0) {
      store.clients[cIdx] = nextTargetClient;
    } else {
      store.clients.push(nextTargetClient);
    }
    updateClientLocal(newClientId, nextTargetClient);

    // Aggiorna quote in store locale
    const nowIso = new Date().toISOString();
    const updatedQuote = {
      ...quote,
      client_id: newClientId,
      clients: nextTargetClient,
      updated_at: nowIso,
    };
    const qIdx = (store.quotes || []).findIndex(
      (q: any) => String(q?.id || '').toLowerCase() === String(quote.id || '').toLowerCase()
    );
    if (qIdx >= 0) {
      store.quotes[qIdx] = updatedQuote;
    }
    saveStore(store);

    // Scrittura ACID su Supabase EU (prima clients, poi quotes, poi gcal_events, poi manual_event_overrides)
    await upsertClientsToSupabase([nextTargetClient]).catch((e: any) =>
      console.warn('[reassignEventClient] avviso upsert client:', e?.message || e)
    );
    const newClientName =
      [nextTargetClient.nome, nextTargetClient.cognome].filter(Boolean).join(' ').trim() ||
      'Cliente';
    const newPartner = String(nextTargetClient.partner || nextTargetClient.sposera_nome || '').trim();
    const isDemoTarget = isDemoEntity(quote) || isDemoEntity({ id: newClientId });
    if (!isDemoTarget) {
      await upsertQuotesToSupabase([updatedQuote]).catch((e: any) =>
        console.warn('[reassignEventClient] avviso upsert quote:', e?.message || e)
      );

      if (gcalId) {
        await updateGCalEventFieldsInSupabase(gcalId, {
          client_id: newClientId,
          client_nome: newPartner ? `${newClientName} & ${newPartner}` : newClientName,
          client_cognome: nextTargetClient.cognome || null,
          client_partner: newPartner || null,
          client_telefono: nextTargetClient.telefono || null,
          client_email: nextTargetClient.email || null,
        }).catch(() => undefined);
      }

      const existingOverrides: Record<string, ManualEventOverride> =
        await readManualEventOverridesFromSupabase().catch(() => ({}));
      const prevOv =
        existingOverrides[String(quote.id)] ||
        (gcalId ? existingOverrides[`gcal:${gcalId}`] || existingOverrides[`gcal-ev-${gcalId}`] : undefined);

      const overrideRecord: ManualEventOverride = {
        entityId: String(quote.id),
        entityType: 'quote',
        ...(gcalId ? { gcalId } : {}),
        clientId: newClientId,
        ...(prevOv?.sottoTipoEvento ? { sottoTipoEvento: prevOv.sottoTipoEvento } : {}),
        ...(prevOv?.tipoEvento ? { tipoEvento: prevOv.tipoEvento } : {}),
        updatedAt: nowIso,
        updatedBy: 'Direzione TDA',
      };

      const overridePatch: Record<string, ManualEventOverride> = {
        [String(quote.id)]: overrideRecord,
        ...(gcalId ? { [`gcal:${gcalId}`]: overrideRecord, [`gcal-ev-${gcalId}`]: overrideRecord } : {}),
      };

      await saveManualEventOverridesToSupabase(overridePatch).catch(() => undefined);

      await mutateGCalSyncStateCloud((state) => {
        state.manualOverrides = { ...(state.manualOverrides || {}), ...overridePatch };
        const scIdx = (state.clients || []).findIndex((c: any) => String(c?.id || '') === newClientId);
        if (scIdx >= 0) state.clients[scIdx] = nextTargetClient;
        else state.clients.push(nextTargetClient);

        for (const ev of state.events || []) {
          const matchesGcal = Boolean(gcalId && (ev.gcal_id === gcalId || ev.id === `gcal-${gcalId}`));
          const matchesEntity = ev.tda_entity_id === String(quote.id);
          if (matchesGcal || matchesEntity) {
            ev.client_id = newClientId;
            ev.client_nome = newPartner ? `${newClientName} & ${newPartner}` : newClientName;
            ev.client_cognome = nextTargetClient.cognome || undefined;
            ev.client_partner = newPartner || undefined;
            if (nextTargetClient.email) ev.client_email = nextTargetClient.email;
            if (nextTargetClient.telefono) ev.client_telefono = nextTargetClient.telefono;
            ev.has_incomplete_data = false;
          }
        }
      }).catch(() => undefined);
    }

    await persistStoreToCloud(undefined, { skipSupabase: isDemoTarget }).catch(() => undefined);
    invalidateDataCache();
    invalidateGCalProjectionCache();
    invalidateSupabaseDbCache();

    revalidatePath('/admin/eventi');
    revalidatePath(`/admin/eventi/${quote.id}`);
    revalidatePath('/admin/clienti');
    revalidatePath(`/admin/clienti/${newClientId}`);
    if (oldClientId) revalidatePath(`/admin/clienti/${oldClientId}`);
    revalidatePath('/admin/statistiche');
    revalidatePath('/admin/calendario');

    const displayAssigned = newPartner ? `${newClientName} & ${newPartner}` : newClientName;
    logActivity({
      category: 'EVENTI',
      actor: 'Direzione Roberto',
      action: 'EVENTO_RIASSEGNATO_CLIENTE',
      message: `Evento ${quote.id} riassegnato a ${displayAssigned}`,
      metadata: { quoteId: quote.id, oldClientId, newClientId },
    });

    return {
      success: true,
      newClientId,
      newClientName: displayAssigned,
    };
  } catch (err: any) {
    console.error('Errore in reassignEventClientAction:', err);
    logError('EVENTI', 'Direzione Roberto', 'EVENTO_RIASSEGNAZIONE_ERRORE', err, { input });
    return { success: false, error: err?.message || 'Errore durante la riassociazione del cliente.' };
  }
}

/**
 * Aggiorna manualmente la tipologia/sotto-tipologia dell'evento (es. da "Evento Privato"
 * a "Matrimonio" o "Battesimo") bloccandola contro futuri sync di Google Calendar.
 */
export async function updateEventCategoryAction(input: {
  quoteId: string;
  sottoTipoEvento: string;
}): Promise<{ success: boolean; error?: string; sottoTipoEvento?: string }> {
  try {
    await hydrateStoreFromCloud().catch(() => undefined);
    const quoteId = String(input?.quoteId || '').trim();
    const sottoTipo = String(input?.sottoTipoEvento || '').trim();
    const allowedSet = new Set<string>(EVENT_CATEGORY_OPTIONS);

    if (!quoteId || !allowedSet.has(sottoTipo)) {
      return { success: false, error: 'Tipologia evento non valida.' };
    }

    const allQuotes = await getQuotesFast().catch(() => getAllQuotesLocal());
    let quote: any =
      getQuoteLocal(quoteId) ||
      allQuotes.find((q: any) => String(q?.id || '').toLowerCase() === quoteId.toLowerCase()) ||
      null;
    if (!quote) {
      quote = await findProjectedGCalQuoteById(quoteId).catch(() => null);
    }
    if (!quote) {
      return { success: false, error: 'Evento non trovato.' };
    }

    const isWedding = sottoTipo === 'Matrimonio';
    const nextTipoEvento = isWedding ? 'wedding' : 'eventi';
    const nowIso = new Date().toISOString();
    const gcalId = String(
      quote.gcal_id ||
        (String(quote.id || '').startsWith('gcal-ev-')
          ? String(quote.id).slice('gcal-ev-'.length)
          : '')
    ).trim();

    const updatedQuote = {
      ...quote,
      tipo_evento: nextTipoEvento,
      sotto_tipo_evento: sottoTipo,
      updated_at: nowIso,
    };

    const store = getStore();
    const qIdx = (store.quotes || []).findIndex(
      (q: any) => String(q?.id || '').toLowerCase() === String(quote.id || '').toLowerCase()
    );
    if (qIdx >= 0) {
      store.quotes[qIdx] = updatedQuote;
      saveStore(store);
    }

    const isDemoTarget = isDemoEntity(quote);
    if (!isDemoTarget) {
      await upsertQuotesToSupabase([updatedQuote]).catch((e: any) =>
        console.warn('[updateEventCategory] avviso upsert quote:', e?.message || e)
      );

      if (gcalId) {
        await updateGCalEventFieldsInSupabase(gcalId, {
          sotto_tipo_evento: sottoTipo,
          tipo_evento: isWedding ? 'wedding' : quote.location === 'villa_pagodina' ? 'villa_pagodina' : 'privato',
        }).catch(() => undefined);
      }

      const existingOverrides: Record<string, ManualEventOverride> =
        await readManualEventOverridesFromSupabase().catch(() => ({}));
      const prevOv =
        existingOverrides[String(quote.id)] ||
        (gcalId ? existingOverrides[`gcal:${gcalId}`] || existingOverrides[`gcal-ev-${gcalId}`] : undefined);

      const overrideRecord: ManualEventOverride = {
        entityId: String(quote.id),
        entityType: 'quote',
        ...(gcalId ? { gcalId } : {}),
        ...(prevOv?.clientId ? { clientId: prevOv.clientId } : {}),
        sottoTipoEvento: sottoTipo,
        tipoEvento: nextTipoEvento,
        updatedAt: nowIso,
        updatedBy: 'Direzione TDA',
      };
      const overridePatch: Record<string, ManualEventOverride> = {
        [String(quote.id)]: overrideRecord,
        ...(gcalId ? { [`gcal:${gcalId}`]: overrideRecord, [`gcal-ev-${gcalId}`]: overrideRecord } : {}),
      };

      await saveManualEventOverridesToSupabase(overridePatch).catch(() => undefined);

      await mutateGCalSyncStateCloud((state) => {
        state.manualOverrides = { ...(state.manualOverrides || {}), ...overridePatch };
        for (const ev of state.events || []) {
          const matchesGcal = Boolean(gcalId && (ev.gcal_id === gcalId || ev.id === `gcal-${gcalId}`));
          const matchesEntity = ev.tda_entity_id === String(quote.id);
          if (matchesGcal || matchesEntity) {
            ev.sotto_tipo_evento = sottoTipo;
            ev.tipo_evento = isWedding
              ? 'wedding'
              : ev.location === 'villa_pagodina'
                ? 'villa_pagodina'
                : 'privato';
          }
        }
      }).catch(() => undefined);
    }

    await persistStoreToCloud(undefined, { skipSupabase: isDemoTarget }).catch(() => undefined);
    invalidateDataCache();
    invalidateGCalProjectionCache();
    invalidateSupabaseDbCache();

    revalidatePath('/admin/eventi');
    revalidatePath(`/admin/eventi/${quote.id}`);
    revalidatePath('/admin/statistiche');
    revalidatePath('/admin/clienti');
    revalidatePath('/admin/calendario');
    logActivity({
      category: 'EVENTI',
      actor: 'Direzione Roberto',
      action: 'EVENTO_TIPOLOGIA_AGGIORNATA',
      message: `Tipologia evento ${quote.id} impostata su "${sottoTipo}"`,
      metadata: { quoteId: quote.id, sottoTipoEvento: sottoTipo },
    });

    return { success: true, sottoTipoEvento: sottoTipo };
  } catch (err: any) {
    console.error('Errore in updateEventCategoryAction:', err);
    logError('EVENTI', 'Direzione Roberto', 'EVENTO_TIPOLOGIA_ERRORE', err, { input });
    return { success: false, error: err?.message || 'Errore aggiornamento tipologia evento.' };
  }
}
