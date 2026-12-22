-- ==============================================================================
-- 05_rls_security_hardening.sql
-- Hardening integrale Row Level Security (RLS) e privilegi PostgreSQL
-- Progetto: La Terra degli Aranci (imzmpylgcihluyhyydia)
--
-- Obiettivo:
--   1. Abilitare RLS su TUTTE le tabelle dello schema `public`
--      (incluse `wedding_diaries` e `quote_changes`, che mancavano in 02).
--   2. Rimuovere qualsiasi policy legacy troppo permissiva (`USING (true)`).
--   3. Consentire accesso esclusivo a `service_role` (backend Next.js).
--   4. Revocare privilegi residui da `anon` e `authenticated` su tabelle,
--      sequenze e default privileges dello schema `public`.
--   5. Fissare `search_path = public` sulle funzioni custom esistenti.
--   6. Allineare la colonna `sconto_fisso` su `public.quotes` (idempotente).
--
-- Idempotente al 100%: sicura da rieseguire più volte senza perdere dati.
-- ==============================================================================

-- 1. Abilita RLS, rimuove tutte le policy esistenti e crea policy solo service_role
DO $$
DECLARE
  tbl_rec RECORD;
  pol_rec RECORD;
BEGIN
  FOR tbl_rec IN
    SELECT tablename
    FROM pg_tables
    WHERE schemaname = 'public'
    ORDER BY tablename
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', tbl_rec.tablename);

    FOR pol_rec IN
      SELECT policyname
      FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename = tbl_rec.tablename
    LOOP
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I;', pol_rec.policyname, tbl_rec.tablename);
    END LOOP;

    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR ALL TO service_role USING (true) WITH CHECK (true);',
      'service_role_all_' || tbl_rec.tablename,
      tbl_rec.tablename
    );
  END LOOP;
END $$;

-- 2. Doppia barriera privilegi PostgreSQL (zero accesso pubblico anon/authenticated)
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM anon, authenticated;

GRANT USAGE ON SCHEMA public TO service_role;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role;
GRANT ALL ON ALL FUNCTIONS IN SCHEMA public TO service_role;

ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO service_role;

-- 3. Hardening search_path sulle funzioni custom in public (solo se presenti)
DO $$
DECLARE
  fn_rec RECORD;
BEGIN
  FOR fn_rec IN
    SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN (
        'set_updated_at',
        'update_modified_column',
        'update_services_catalog_modtime',
        'acquire_gcal_sync_lock',
        'release_gcal_sync_lock'
      )
  LOOP
    EXECUTE format('ALTER FUNCTION public.%I(%s) SET search_path = public;', fn_rec.proname, fn_rec.args);
    EXECUTE format('REVOKE EXECUTE ON FUNCTION public.%I(%s) FROM PUBLIC, anon, authenticated;', fn_rec.proname, fn_rec.args);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO service_role;', fn_rec.proname, fn_rec.args);
  END LOOP;
END $$;

-- 4. Allineamento colonna sconto_fisso su public.quotes (idempotente)
ALTER TABLE public.quotes ADD COLUMN IF NOT EXISTS sconto_fisso NUMERIC DEFAULT 0;

-- 5. Verifica finale: tutte le tabelle public devono avere rowsecurity = true
SELECT tablename, rowsecurity
FROM pg_tables
WHERE schemaname = 'public'
ORDER BY tablename;
