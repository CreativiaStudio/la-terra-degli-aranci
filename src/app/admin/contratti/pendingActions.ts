'use server';

import { revalidatePath } from 'next/cache';
import { deletePendingContractLocal, getQuoteLocal, countersignContractLocal } from '@/lib/localDb';
import { logActivity, logError } from '@/lib/blackbox';
import { deleteEntityFromGCal, pushContractToGCal } from '@/lib/calendarSyncEngine';

/**
 * Revoca un contratto in attesa di firma (libera la data opzionata).
 * Dopo l'eliminazione rinfresca la cache delle pagine admin interessate.
 */
export async function deletePendingContractAction(quoteId: string) {
  try {
    // Snapshot pre-eliminazione: ci serve per un log leggibile (cliente/data).
    const quote = getQuoteLocal(quoteId);
    const cliente = quote?.clients
      ? `${String(quote.clients.nome || '').trim()} ${String(quote.clients.cognome || '').trim()}`.trim()
      : '';
    const preventivo = String(quoteId || '').slice(0, 8);

    const success = deletePendingContractLocal(quoteId);

    if (success) {
      await deleteEntityFromGCal('contract', quote?.id || quoteId).catch(() => undefined);
      await deleteEntityFromGCal('option', quote?.id || quoteId).catch(() => undefined);
    }

    // Prova eliminazione/aggiornamento su Supabase se configurato
    try {
      const { getServiceSupabase } = await import('@/lib/supabase');
      const supabase = getServiceSupabase();
      await supabase.from('quotes').delete().eq('id', quoteId);
    } catch {
      // ignore
    }

    if (success) {
      logActivity({
        category: 'CONTRATTI',
        actor: 'Direzione Roberto',
        action: 'OPZIONE_REVOCATA',
        message: `Opzione revocata per ${cliente || `preventivo ${preventivo}`}${
          quote?.data_evento ? ` (evento del ${quote.data_evento})` : ''
        }. La data è tornata disponibile.`,
        metadata: {
          quoteId,
          preventivo,
          cliente: cliente || null,
          data_evento: quote?.data_evento ?? null,
          tipo_evento: quote?.tipo_evento ?? null,
        },
      });
    } else {
      logError(
        'CONTRATTI',
        'Direzione Roberto',
        'OPZIONE_REVOCA_FALLITA',
        new Error('Contratto in attesa non trovato o già revocato'),
        { quoteId, preventivo }
      );
    }

    revalidatePath('/admin/contratti', 'page');
    revalidatePath('/admin/contratti', 'layout');
    revalidatePath('/admin/eventi', 'page');
    revalidatePath('/admin/calendario', 'page');
    revalidatePath('/admin', 'page');
    revalidatePath('/calendario', 'page');

    return { success };
  } catch (err: unknown) {
    console.error('Errore in deletePendingContractAction:', err);
    logError('CONTRATTI', 'Direzione Roberto', 'OPZIONE_REVOCA_ERRORE', err, { quoteId });
    return { success: false };
  }
}

/**
 * Appone la controfirma di Roberto Sola con eventuali modifiche anagrafiche in-place,
 * perfezionando definitivamente il contratto digitale.
 */
export async function countersignContractAction(quoteId: string, updatedData?: Record<string, any>) {
  try {
    const quote = getQuoteLocal(quoteId);
    const cliente = quote?.clients
      ? `${String(quote.clients.nome || '').trim()} ${String(quote.clients.cognome || '').trim()}`.trim()
      : '';
    const preventivo = String(quoteId || '').slice(0, 8);

    const success = countersignContractLocal(quoteId, updatedData);

    try {
      const { getServiceSupabase } = await import('@/lib/supabase');
      const supabase = getServiceSupabase();
      await supabase
        .from('quotes')
        .update({ status: 'firmato' })
        .ilike('id', `${preventivo}%`);
    } catch {
      // ignore
    }

    if (success) {
      const fullQuote = getQuoteLocal(quoteId) || quote;
      const clientObj = fullQuote?.clients || {};
      const finalNome = updatedData?.nome || clientObj?.nome || 'Cliente';
      const finalCognome = updatedData?.cognome || clientObj?.cognome || '';
      const finalDataEvento = fullQuote?.data_evento;
      if (finalDataEvento) {
        await pushContractToGCal({
          quoteId: fullQuote?.id || quoteId,
          nome: finalNome,
          cognome: finalCognome,
          telefono: updatedData?.telefono || clientObj?.telefono,
          email: updatedData?.email || clientObj?.email,
          tipoEvento: fullQuote?.tipo_evento || 'wedding',
          dataEvento: String(finalDataEvento),
          turno: fullQuote?.turno || 'pranzo',
          tipoEsclusiva: fullQuote?.tipo_esclusiva || 'esclusiva',
          spaziRiservati: fullQuote?.spazi_riservati,
          status: 'firmato',
        }).catch(() => undefined);
      }

      logActivity({
        category: 'CONTRATTI',
        actor: 'Direzione Roberto Sola',
        action: 'CONTRATTO_CONTROFIRMATO',
        message: `Contratto perfezionato e controfirmato per ${cliente || `preventivo ${preventivo}`}${
          quote?.data_evento ? ` (evento del ${quote.data_evento})` : ''
        }.`,
        metadata: {
          quoteId,
          preventivo,
          cliente: cliente || null,
          data_evento: quote?.data_evento ?? null,
          tipo_evento: quote?.tipo_evento ?? null,
          updatedData: updatedData || null,
        },
      });
    }

    revalidatePath('/admin/contratti', 'page');
    revalidatePath('/admin/contratti', 'layout');
    revalidatePath('/admin/eventi', 'page');
    revalidatePath('/admin/calendario', 'page');
    revalidatePath('/admin', 'page');

    return { success };
  } catch (err: unknown) {
    console.error('Errore in countersignContractAction:', err);
    logError('CONTRATTI', 'Direzione Roberto Sola', 'CONTROFIRMA_ERRORE', err, { quoteId });
    return { success: false, error: 'Errore durante la controfirma' };
  }
}
