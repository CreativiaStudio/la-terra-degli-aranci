-- ==============================================================================
-- 02_supabase_relational_core.sql
-- Architettura Definitiva Ecosistema TDA — Supabase PostgreSQL (Source of Truth)
-- Cloudflare R2 riservato esclusivamente a media pesanti, PDF contratti,
-- token OAuth cifrati e backup cifrato GDPR.
--
-- Idempotente al 100%: può essere eseguito più volte senza perdere alcun dato.
-- ==============================================================================

-- Funzione trigger updated_at condivisa
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ------------------------------------------------------------------------------
-- 1. CLIENTS (Anagrafica unica CRM 360° — ID stabile CLI-...)
-- ------------------------------------------------------------------------------
ALTER TABLE public.clients
  ADD COLUMN IF NOT EXISTS codice_cliente TEXT,
  ADD COLUMN IF NOT EXISTS telefoni_secondari TEXT[] DEFAULT '{}'::text[],
  ADD COLUMN IF NOT EXISTS email_secondarie TEXT[] DEFAULT '{}'::text[],
  ADD COLUMN IF NOT EXISTS name_quality INT DEFAULT 0,
  ADD COLUMN IF NOT EXISTS needs_review BOOLEAN DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS crm_verified BOOLEAN DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS citta TEXT,
  ADD COLUMN IF NOT EXISTS professione TEXT,
  ADD COLUMN IF NOT EXISTS note_roberto TEXT,
  ADD COLUMN IF NOT EXISTS intolleranze TEXT,
  ADD COLUMN IF NOT EXISTS cibi_preferiti TEXT,
  ADD COLUMN IF NOT EXISTS vini_preferiti TEXT,
  ADD COLUMN IF NOT EXISTS spazi_del_cuore TEXT,
  ADD COLUMN IF NOT EXISTS anniversario TEXT,
  ADD COLUMN IF NOT EXISTS esperienze_location JSONB DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS diary_answers JSONB DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS diary_progress INT DEFAULT 0,
  ADD COLUMN IF NOT EXISTS data_sognata TEXT;

CREATE INDEX IF NOT EXISTS idx_clients_email_lower ON public.clients (LOWER(email)) WHERE email IS NOT NULL AND email <> '';
CREATE INDEX IF NOT EXISTS idx_clients_telefono ON public.clients (telefono) WHERE telefono IS NOT NULL AND telefono <> '';
CREATE INDEX IF NOT EXISTS idx_clients_codice ON public.clients (codice_cliente) WHERE codice_cliente IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_clients_created_at ON public.clients (created_at DESC);

DROP TRIGGER IF EXISTS trg_clients_updated_at ON public.clients;
CREATE TRIGGER trg_clients_updated_at
  BEFORE UPDATE ON public.clients
  FOR EACH ROW EXECUTE PROCEDURE public.set_updated_at();

-- ------------------------------------------------------------------------------
-- 2. QUOTES / EVENTI (Preventivi, Opzioni, Contratti & Eventi confermati — FK -> clients)
-- ------------------------------------------------------------------------------
ALTER TABLE public.quotes
  ADD COLUMN IF NOT EXISTS gcal_id TEXT,
  ADD COLUMN IF NOT EXISTS calendar_id TEXT,
  ADD COLUMN IF NOT EXISTS calendar_name TEXT,
  ADD COLUMN IF NOT EXISTS event_kind TEXT DEFAULT 'evento',
  ADD COLUMN IF NOT EXISTS sotto_tipo_evento TEXT,
  ADD COLUMN IF NOT EXISTS contract_code TEXT,
  ADD COLUMN IF NOT EXISTS codice_evento TEXT,
  ADD COLUMN IF NOT EXISTS is_verbal_confirmation BOOLEAN DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS is_option_deadline BOOLEAN DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS is_amici BOOLEAN DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS acconto_nota TEXT,
  ADD COLUMN IF NOT EXISTS rito_nota TEXT,
  ADD COLUMN IF NOT EXISTS note_pulite TEXT,
  ADD COLUMN IF NOT EXISTS note_visita_segreteria TEXT,
  ADD COLUMN IF NOT EXISTS gcal_raw_summary TEXT,
  ADD COLUMN IF NOT EXISTS gcal_raw_description TEXT,
  ADD COLUMN IF NOT EXISTS start_at TEXT,
  ADD COLUMN IF NOT EXISTS end_at TEXT,
  ADD COLUMN IF NOT EXISTS location TEXT DEFAULT 'laterradegliaranci',
  ADD COLUMN IF NOT EXISTS source TEXT DEFAULT 'gestionale',
  ADD COLUMN IF NOT EXISTS etag TEXT,
  ADD COLUMN IF NOT EXISTS gcal_updated_at TEXT;

-- Vincolo FK relazionale quotes.client_id -> clients.id (se non già presente)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.table_constraints
    WHERE constraint_schema = 'public'
      AND table_name = 'quotes'
      AND constraint_name = 'fk_quotes_client_id'
  ) THEN
    ALTER TABLE public.quotes
      ADD CONSTRAINT fk_quotes_client_id
      FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE SET NULL;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_quotes_gcal_id_unique ON public.quotes (gcal_id) WHERE gcal_id IS NOT NULL AND gcal_id <> '';
CREATE INDEX IF NOT EXISTS idx_quotes_client_id ON public.quotes (client_id);
CREATE INDEX IF NOT EXISTS idx_quotes_data_evento ON public.quotes (data_evento);
CREATE INDEX IF NOT EXISTS idx_quotes_status ON public.quotes (status);

DROP TRIGGER IF EXISTS trg_quotes_updated_at ON public.quotes;
CREATE TRIGGER trg_quotes_updated_at
  BEFORE UPDATE ON public.quotes
  FOR EACH ROW EXECUTE PROCEDURE public.set_updated_at();

-- ------------------------------------------------------------------------------
-- 3. APPOINTMENTS (Visite in villa, Call, Definizioni, Assaggi — FK -> clients)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.appointments (
  id TEXT PRIMARY KEY,
  client_id TEXT REFERENCES public.clients(id) ON DELETE SET NULL,
  gcal_id TEXT,
  tipo TEXT NOT NULL DEFAULT 'privato',
  sotto_tipo_evento TEXT,
  nome TEXT NOT NULL,
  cognome TEXT,
  partner_nome TEXT,
  partner_cognome TEXT,
  telefono TEXT DEFAULT '',
  email TEXT,
  data_ora TEXT,
  data_appuntamento TEXT,
  orario_appuntamento TEXT,
  data_evento_presunta TEXT,
  modalita TEXT,
  interesse TEXT DEFAULT 'da_definire',
  ospiti_previsti INT,
  canale TEXT DEFAULT 'telefono',
  stato TEXT DEFAULT 'confermato',
  note TEXT,
  preferenze JSONB,
  calendar_id TEXT,
  calendar_name TEXT,
  location TEXT DEFAULT 'laterradegliaranci',
  gcal_raw_summary TEXT,
  source TEXT DEFAULT 'gestionale',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_appointments_gcal_id_unique ON public.appointments (gcal_id) WHERE gcal_id IS NOT NULL AND gcal_id <> '';
CREATE INDEX IF NOT EXISTS idx_appointments_client_id ON public.appointments (client_id);
CREATE INDEX IF NOT EXISTS idx_appointments_data ON public.appointments (data_appuntamento);

DROP TRIGGER IF EXISTS trg_appointments_updated_at ON public.appointments;
CREATE TRIGGER trg_appointments_updated_at
  BEFORE UPDATE ON public.appointments
  FOR EACH ROW EXECUTE PROCEDURE public.set_updated_at();

-- ------------------------------------------------------------------------------
-- 4. GCAL_EVENTS (Specchio relazionale normalizzato di tutti gli eventi Google Calendar)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.gcal_events (
  id TEXT PRIMARY KEY,
  gcal_id TEXT NOT NULL UNIQUE,
  client_id TEXT REFERENCES public.clients(id) ON DELETE SET NULL,
  summary TEXT NOT NULL,
  description TEXT DEFAULT '',
  location TEXT DEFAULT 'laterradegliaranci',
  calendar_id TEXT,
  calendar_name TEXT,
  event_kind TEXT NOT NULL DEFAULT 'evento',
  tipo_evento TEXT DEFAULT 'privato',
  sotto_tipo_evento TEXT,
  start_at TEXT NOT NULL,
  end_at TEXT,
  is_verbal_confirmation BOOLEAN NOT NULL DEFAULT FALSE,
  is_option_deadline BOOLEAN NOT NULL DEFAULT FALSE,
  is_amici BOOLEAN NOT NULL DEFAULT FALSE,
  client_nome TEXT,
  client_cognome TEXT,
  client_partner TEXT,
  client_telefono TEXT,
  all_phones TEXT[] DEFAULT '{}'::text[],
  client_email TEXT,
  all_emails TEXT[] DEFAULT '{}'::text[],
  contract_code TEXT,
  ospiti_previsti INT,
  data_evento_presunta TEXT,
  modalita_appuntamento TEXT,
  acconto_nota TEXT,
  rito_nota TEXT,
  note_pulite TEXT,
  is_returning_client BOOLEAN DEFAULT FALSE,
  is_open_day_lead BOOLEAN DEFAULT FALSE,
  name_quality INT DEFAULT 0,
  has_incomplete_data BOOLEAN NOT NULL DEFAULT TRUE,
  tda_entity_type TEXT,
  tda_entity_id TEXT,
  etag TEXT,
  gcal_updated_at TEXT,
  imported_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_gcal_events_client_id ON public.gcal_events (client_id);
CREATE INDEX IF NOT EXISTS idx_gcal_events_start_at ON public.gcal_events (start_at);
CREATE INDEX IF NOT EXISTS idx_gcal_events_kind ON public.gcal_events (event_kind);

DROP TRIGGER IF EXISTS trg_gcal_events_updated_at ON public.gcal_events;
CREATE TRIGGER trg_gcal_events_updated_at
  BEFORE UPDATE ON public.gcal_events
  FOR EACH ROW EXECUTE PROCEDURE public.set_updated_at();

-- ------------------------------------------------------------------------------
-- 5. PAYMENTS (Cassa Ufficiale + Area Extra separata per natura — append-only)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.payments (
  id TEXT PRIMARY KEY,
  quote_id TEXT REFERENCES public.quotes(id) ON DELETE CASCADE,
  client_id TEXT REFERENCES public.clients(id) ON DELETE SET NULL,
  data_incasso TEXT NOT NULL,
  importo_cents INT NOT NULL,
  metodo TEXT NOT NULL,
  incassato_da TEXT NOT NULL,
  natura TEXT NOT NULL DEFAULT 'ufficiale' CHECK (natura IN ('ufficiale', 'extra')),
  riferimento TEXT,
  note TEXT,
  stato TEXT NOT NULL DEFAULT 'valido' CHECK (stato IN ('valido', 'annullato')),
  annullato_motivo TEXT,
  annullato_at TEXT,
  registrato_da TEXT NOT NULL DEFAULT 'direzione',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payments_quote_id ON public.payments (quote_id);
CREATE INDEX IF NOT EXISTS idx_payments_natura ON public.payments (natura);
CREATE INDEX IF NOT EXISTS idx_payments_data ON public.payments (data_incasso DESC);

-- ------------------------------------------------------------------------------
-- 6. SERVICE_TICKETS (Sistema Ticketing puro Area Clienti <-> Direzione)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.service_tickets (
  id TEXT PRIMARY KEY,
  quote_id TEXT REFERENCES public.quotes(id) ON DELETE CASCADE,
  client_id TEXT REFERENCES public.clients(id) ON DELETE SET NULL,
  client_name TEXT,
  client_email TEXT,
  client_phone TEXT,
  event_date TEXT,
  tipo_evento TEXT,
  servizi JSONB NOT NULL DEFAULT '[]'::jsonb,
  note_sposi TEXT,
  status TEXT NOT NULL DEFAULT 'nuovo',
  note_direzione TEXT,
  allegato_b_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_service_tickets_quote_id ON public.service_tickets (quote_id);
CREATE INDEX IF NOT EXISTS idx_service_tickets_status ON public.service_tickets (status);

DROP TRIGGER IF EXISTS trg_service_tickets_updated_at ON public.service_tickets;
CREATE TRIGGER trg_service_tickets_updated_at
  BEFORE UPDATE ON public.service_tickets
  FOR EACH ROW EXECUTE PROCEDURE public.set_updated_at();

-- ------------------------------------------------------------------------------
-- 7. EXTRA_QUOTES (Preventivi Paralleli Extra — Solo Admin con PIN)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.extra_quotes (
  id TEXT PRIMARY KEY,
  quote_id TEXT REFERENCES public.quotes(id) ON DELETE CASCADE,
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  totale NUMERIC NOT NULL DEFAULT 0,
  totale_santo_stefano NUMERIC NOT NULL DEFAULT 0,
  totale_iovino NUMERIC NOT NULL DEFAULT 0,
  note_interne TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_extra_quotes_quote_id ON public.extra_quotes (quote_id);

DROP TRIGGER IF EXISTS trg_extra_quotes_updated_at ON public.extra_quotes;
CREATE TRIGGER trg_extra_quotes_updated_at
  BEFORE UPDATE ON public.extra_quotes
  FOR EACH ROW EXECUTE PROCEDURE public.set_updated_at();

-- ------------------------------------------------------------------------------
-- 8. GCAL_SYNC_META (syncLinks, anomalie, metadati di sincronizzazione)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.gcal_sync_meta (
  key TEXT PRIMARY KEY,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_gcal_sync_meta_updated_at ON public.gcal_sync_meta;
CREATE TRIGGER trg_gcal_sync_meta_updated_at
  BEFORE UPDATE ON public.gcal_sync_meta
  FOR EACH ROW EXECUTE PROCEDURE public.set_updated_at();

-- ------------------------------------------------------------------------------
-- 9. SICUREZZA GDPR & ROW LEVEL SECURITY (RLS)
--    Accesso solo tramite backend Next.js autenticato (Service Role Key).
--    Zero esposizione pubblica anon su anagrafiche, incassi, extra o calendario.
-- ------------------------------------------------------------------------------
ALTER TABLE public.clients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quotes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.appointments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gcal_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.service_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.extra_quotes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gcal_sync_meta ENABLE ROW LEVEL SECURITY;

-- Rimuove eventuali vecchie policy troppo permissive su tabelle sensibili
DROP POLICY IF EXISTS "Permetti lettura anagrafiche legate al preventivo" ON public.clients;
DROP POLICY IF EXISTS "Permetti lettura preventivo tramite ID" ON public.quotes;
DROP POLICY IF EXISTS "Permetti aggiornamento status preventivo" ON public.quotes;

-- Policy restrittive: solo service_role (backend Next.js autenticato)
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'clients',
    'quotes',
    'appointments',
    'gcal_events',
    'payments',
    'service_tickets',
    'extra_quotes',
    'gcal_sync_meta'
  ]
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS "service_role_all_%s" ON public.%I;', tbl, tbl);
    EXECUTE format(
      'CREATE POLICY "service_role_all_%s" ON public.%I FOR ALL TO service_role USING (true) WITH CHECK (true);',
      tbl,
      tbl
    );
  END LOOP;
END $$;

-- Allineamento colonna sconto_fisso su public.quotes (idempotente)
ALTER TABLE public.quotes ADD COLUMN IF NOT EXISTS sconto_fisso NUMERIC DEFAULT 0;
