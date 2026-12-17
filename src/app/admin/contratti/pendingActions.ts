'use server';

import { revalidatePath } from 'next/cache';
import { deletePendingContractLocal, getQuoteLocal, countersignContractLocal } from '@/lib/localDb';
import { hydrateStoreFromCloud, persistStoreToCloud } from '@/lib/cloudStoreSync';
import { getQuotesFast, invalidateDataCache } from '@/lib/dataHelper';
import { logActivity, logError } from '@/lib/blackbox';
import { deleteEntityFromGCal, pushContractToGCal } from '@/lib/calendarSyncEngine';
import { isDemoEntity } from '@/lib/demoRolePlay';

/**
 * Annulla un contratto in attesa di firma (libera la data opzionata).
 * Dopo l'eliminazione rinfresca la cache delle pagine admin interessate.
 */
export async function deletePendingContractAction(quoteId: string) {
  try {
    await hydrateStoreFromCloud().catch(() => undefined);
    // Snapshot pre-eliminazione: ci serve per un log leggibile (cliente/data).
    const localQuote = getQuoteLocal(quoteId);
    const allQuotes = localQuote ? [] : await getQuotesFast().catch(() => []);
    const quote =
      localQuote ||
      allQuotes.find((q: any) => String(q?.id || '').toLowerCase() === String(quoteId || '').toLowerCase()) ||
      null;
    const cliente = quote?.clients
      ? `${String(quote.clients.nome || '').trim()} ${String(quote.clients.cognome || '').trim()}`.trim()
      : '';
    const preventivo = String(quoteId || '').slice(0, 8);

    const localSuccess = deletePendingContractLocal(quoteId);
    const isDemoTarget = isDemoEntity(quote) || isDemoEntity({ id: quoteId });
    let supabaseSuccess = false;

    // Eliminazione primaria su Supabase EU (mai su record demo)
    if (!isDemoTarget) {
      try {
        const { getServiceSupabase } = await import('@/lib/supabase');
        const supabase = getServiceSupabase();
        const { error } = await supabase.from('quotes').delete().eq('id', quote?.id || quoteId);
        if (!error) supabaseSuccess = true;
      } catch {
        // ignore
      }
    }

    const success = localSuccess || supabaseSuccess;

    if (success) {
      await deleteEntityFromGCal('contract', quote?.id || quoteId).catch(() => undefined);
      await deleteEntityFromGCal('option', quote?.id || quoteId).catch(() => undefined);
      await persistStoreToCloud().catch(() => undefined);
      invalidateDataCache();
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
    await hydrateStoreFromCloud().catch(() => undefined);
    const localQuote = getQuoteLocal(quoteId);
    const allQuotes = localQuote ? [] : await getQuotesFast().catch(() => []);
    const quote =
      localQuote ||
      allQuotes.find((q: any) => String(q?.id || '').toLowerCase() === String(quoteId || '').toLowerCase()) ||
      null;
    const targetQuoteId = String(quote?.id || quoteId);
    const cliente = quote?.clients
      ? `${String(quote.clients.nome || '').trim()} ${String(quote.clients.cognome || '').trim()}`.trim()
      : '';
    const preventivo = String(targetQuoteId).slice(0, 8);

    const localSuccess = countersignContractLocal(quoteId, updatedData);
    const isDemoTarget = isDemoEntity(quote) || isDemoEntity({ id: targetQuoteId });
    let supabaseSuccess = false;
    const nowIso = new Date().toISOString();

    if (!isDemoTarget) {
      try {
        const { getServiceSupabase } = await import('@/lib/supabase');
        const supabase = getServiceSupabase();
        const { error } = await supabase
          .from('quotes')
          .update({ status: 'firmato', data_firma: nowIso, updated_at: nowIso })
          .eq('id', targetQuoteId);
        if (!error) supabaseSuccess = true;

        const clientId = String(quote?.client_id || quote?.clients?.id || '').trim();
        if (clientId && updatedData && typeof updatedData === 'object') {
          const clientPatch: Record<string, any> = { updated_at: nowIso };
          if (updatedData.nome) clientPatch.nome = String(updatedData.nome).trim();
          if (updatedData.cognome) clientPatch.cognome = String(updatedData.cognome).trim();
          if (updatedData.telefono) clientPatch.telefono = String(updatedData.telefono).trim();
          if (updatedData.email) clientPatch.email = String(updatedData.email).trim();
          if (updatedData.partnerNome) {
            const fullPartner = [updatedData.partnerNome, updatedData.partnerCognome].filter(Boolean).join(' ').trim();
            clientPatch.partner = fullPartner;
            clientPatch.sposera_nome = fullPartner;
          }
          if (updatedData.codiceFiscale) clientPatch.codice_fiscale = String(updatedData.codiceFiscale).trim();
          if (updatedData.residenza) clientPatch.citta = String(updatedData.residenza).trim();
          await supabase.from('clients').update(clientPatch).eq('id', clientId);
        }
      } catch {
        // ignore
      }
    }

    const success = localSuccess || supabaseSuccess;

    if (success) {
      await persistStoreToCloud().catch(() => undefined);
      invalidateDataCache();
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
