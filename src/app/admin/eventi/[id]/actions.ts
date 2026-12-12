'use server';

import { revalidatePath } from 'next/cache';
import {
  getAllQuotesLocal,
  getQuoteLocal,
  updateQuoteScheduleLocal,
  updateServiceTicketStatusLocal,
} from '@/lib/localDb';
import { SEMI_ESCLUSIVA_FORMULE } from '@/lib/contractMeta';
import { checkVenueConflict } from '@/lib/eventStage';
import { hydrateStoreFromCloud, persistStoreToCloud } from '@/lib/cloudStoreSync';
import { invalidateDataCache } from '@/lib/dataHelper';
import {
  readMetaPayloadFromSupabase,
  writeMetaPayloadToSupabase,
} from '@/lib/supabaseDb';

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

    const quote = getQuoteLocal(quoteId);
    if (!quote) return { success: false, error: 'Evento non trovato' };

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
      getAllQuotesLocal(),
      quote.id
    );
    if (conflict.hasConflict) {
      return { success: false, error: conflict.reason || 'Conflitto di disponibilità sulla data scelta' };
    }

    const updated = updateQuoteScheduleLocal(quoteId, {
      data_evento: dataEvento,
      turno,
      tipo_esclusiva: tipoEsclusiva,
      formula_opzione: formula,
      spazi_riservati: spazi,
    });
    if (!updated) return { success: false, error: 'Aggiornamento non riuscito' };
    await persistStoreToCloud();
    invalidateDataCache();

    revalidatePath('/admin/eventi');
    revalidatePath(`/admin/eventi/${quote.id}`);
    revalidatePath('/admin/calendario');
    return { success: true };
  } catch (err: unknown) {
    console.error('Errore in rescheduleEventAction:', err);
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

    if (input.quoteId) {
      revalidatePath('/admin/eventi/');
      revalidatePath('/admin/eventi');
    }

    return { success: true, ticket };
  } catch (err: unknown) {
    console.error('Errore in updateServiceTicketStatusAction:', err);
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

/** Legge lo storico invii delle Automazioni Coccola per un evento da Supabase EU. */
export async function getCoccolaLogsForQuoteServer(quoteId: string): Promise<CoccolaLogEntry[]> {
  const id = String(quoteId || '').trim();
  if (!id) return [];
  const sbMap = await readMetaPayloadFromSupabase<CoccolaLogsMap>('coccola_logs').catch(() => null);
  return Array.isArray(sbMap?.[id]) ? sbMap![id] : [];
}

/** Registra su Supabase EU l'invio di un'automazione "Coccola Cliente" (WhatsApp / Email). */
export async function logCoccolaSentAction(input: {
  quoteId: string;
  templateKey: CoccolaTemplateKey;
  channel: 'whatsapp' | 'email' | 'copiato';
}): Promise<{ success: boolean; entry?: CoccolaLogEntry; error?: string }> {
  try {
    const quoteId = String(input?.quoteId || '').trim();
    if (!quoteId) return { success: false, error: 'Evento non specificato.' };

    const currentMap = (await readMetaPayloadFromSupabase<CoccolaLogsMap>('coccola_logs').catch(() => null)) || {};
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

    const res = await writeMetaPayloadToSupabase('coccola_logs', nextMap);
    if (!res.ok) {
      console.warn('[eventi/actions] Avviso salvataggio coccola_logs su Supabase:', res.error);
    }

    revalidatePath(`/admin/eventi/${quoteId}`);
    return { success: true, entry };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Errore tracciamento coccola.' };
  }
}
