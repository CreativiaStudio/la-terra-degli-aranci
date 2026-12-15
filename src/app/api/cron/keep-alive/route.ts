import { NextResponse } from 'next/server';
import { getServiceSupabase } from '@/lib/supabase';
import { drainPendingR2Outbox } from '@/lib/documentVault';
import { runSystemConnectionsHealthCheck } from '@/lib/systemHealthMonitor';
import { logError } from '@/lib/blackbox';

export const dynamic = 'force-dynamic';

/**
 * Route di Keep-Alive Anti-Pausa per Supabase.
 *
 * Richiamata in automatico da Vercel Cron ogni 3 giorni (schedule: "0 8 * /3 * *").
 * Invia una query reale a Supabase mantenendo il progetto costantemente attivo
 * ed evitando l'auto-pausa programmata di Supabase sui piani gratuiti/dormienti.
 */
export async function GET(request: Request) {
  try {
    const supabase = getServiceSupabase();
    const start = Date.now();
    
    // Esegue una query reale e leggera sulla tabella clients
    const { data, error } = await supabase.from('clients').select('id').limit(1);
    const latencyMs = Date.now() - start;
    const outboxDrain = await drainPendingR2Outbox().catch(() => null);
    const health = await runSystemConnectionsHealthCheck({ logToBlackbox: true }).catch(() => null);

    if (error) {
      console.error('[CRON KEEP-ALIVE] Errore ping Supabase:', error.message);
      logError('SISTEMA', 'Cron Keep-Alive', 'CONNESSIONE_SUPABASE_KO', new Error(error.message), {
        latencyMs,
      });
      return NextResponse.json(
        {
          success: false,
          error: error.message,
          outboxDrain,
          health,
          timestamp: new Date().toISOString(),
        },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      message: 'Supabase Keep-Alive OK: database attivo e operativo.',
      recordsFound: data ? data.length : 0,
      latencyMs,
      outboxDrain,
      health,
      timestamp: new Date().toISOString(),
    });
  } catch (err: any) {
    console.error('[CRON KEEP-ALIVE] Errore inatteso:', err);
    logError('SISTEMA', 'Cron Keep-Alive', 'CONNESSIONE_SUPABASE_KO', err);
    return NextResponse.json(
      { success: false, error: err.message || 'Errore keep-alive' },
      { status: 500 }
    );
  }
}
