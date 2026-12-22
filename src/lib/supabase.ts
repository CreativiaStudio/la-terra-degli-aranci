import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://mock-tda.supabase.co';
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'mock-anon-key';

// Client legacy (solo per retrocompatibilità; il gestionale usa esclusivamente getServiceSupabase lato server)
export const supabase = createClient(supabaseUrl, supabaseAnonKey);

// Client con permessi di amministratore per bypassare la RLS (solo server-side; mai fallback silenzioso su anon key)
export const getServiceSupabase = () => {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://mock-tda.supabase.co',
    process.env.SUPABASE_SERVICE_ROLE_KEY || 'mock-service-key',
    {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    }
  );
};

