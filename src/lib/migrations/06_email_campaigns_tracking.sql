-- ==============================================================================
-- 06_email_campaigns_tracking.sql
-- Modulo Campagne Email & Tracciamento Atomico End-to-End (Amazon SES + First-Party)
-- Zero race condition sui webhook SNS paralleli, zero limite 500 record,
-- disiscrizione GDPR one-click (RFC 8058) e RLS strict (solo service_role).
--
-- Idempotente al 100%.
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

-- ------------------------------------------------------------------------------
-- 1. EMAIL_CAMPAIGNS (Definizione campagne newsletter / inviti eventi)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.email_campaigns (
  id TEXT PRIMARY KEY,
  slug TEXT,
  name TEXT NOT NULL,
  subject TEXT NOT NULL,
  preview_text TEXT NOT NULL DEFAULT '',
  body_text TEXT NOT NULL,
  hero_image_url TEXT,
  event_date_label TEXT,
  event_location_label TEXT,
  event_highlight_label TEXT,
  cta_label TEXT NOT NULL DEFAULT 'Prenota il tuo posto',
  cta_url TEXT NOT NULL,
  template_style TEXT NOT NULL DEFAULT 'gala_dark_gold'
    CHECK (template_style IN ('gala_dark_gold', 'editorial_light')),
  from_email TEXT NOT NULL DEFAULT 'La Terra degli Aranci <info@laterradegliaranci.it>',
  reply_to TEXT NOT NULL DEFAULT 'info@laterradegliaranci.it',
  audience_filter JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'sending', 'sent', 'partial', 'failed')),
  total_recipients INT NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL DEFAULT 'Direzione Admin',
  sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_email_campaigns_created_at
  ON public.email_campaigns (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_email_campaigns_slug
  ON public.email_campaigns (slug) WHERE slug IS NOT NULL;

DROP TRIGGER IF EXISTS trg_email_campaigns_updated_at ON public.email_campaigns;
CREATE TRIGGER trg_email_campaigns_updated_at
  BEFORE UPDATE ON public.email_campaigns
  FOR EACH ROW EXECUTE PROCEDURE public.set_updated_at();

-- ------------------------------------------------------------------------------
-- 2. EMAIL_CAMPAIGN_RECIPIENTS (1 riga per persona/invio; is_test separa i test)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.email_campaign_recipients (
  id TEXT PRIMARY KEY,
  campaign_id TEXT NOT NULL REFERENCES public.email_campaigns(id) ON DELETE CASCADE,
  client_id TEXT REFERENCES public.clients(id) ON DELETE SET NULL,
  recipient_name TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL,
  is_test BOOLEAN NOT NULL DEFAULT FALSE,
  ses_message_id TEXT,
  unsubscribe_token TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN (
      'queued',
      'sent',
      'delivered',
      'opened',
      'clicked',
      'bounced',
      'complained',
      'rejected',
      'suppressed',
      'unsubscribed',
      'failed'
    )),
  sent_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  first_opened_at TIMESTAMPTZ,
  last_opened_at TIMESTAMPTZ,
  open_count INT NOT NULL DEFAULT 0,
  open_sources TEXT[] NOT NULL DEFAULT '{}'::text[],
  proxy_open_only BOOLEAN NOT NULL DEFAULT FALSE,
  first_clicked_at TIMESTAMPTZ,
  last_clicked_at TIMESTAMPTZ,
  click_count INT NOT NULL DEFAULT 0,
  cta_click_count INT NOT NULL DEFAULT 0,
  last_clicked_url TEXT,
  bounced_at TIMESTAMPTZ,
  bounce_type TEXT,
  bounce_reason TEXT,
  complained_at TIMESTAMPTZ,
  unsubscribed_at TIMESTAMPTZ,
  error_message TEXT,
  last_user_agent TEXT,
  last_event_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ecr_campaign_id
  ON public.email_campaign_recipients (campaign_id, is_test, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ecr_email_lower
  ON public.email_campaign_recipients (LOWER(email));
CREATE UNIQUE INDEX IF NOT EXISTS idx_ecr_ses_message_id_unique
  ON public.email_campaign_recipients (ses_message_id)
  WHERE ses_message_id IS NOT NULL AND ses_message_id <> '';
CREATE UNIQUE INDEX IF NOT EXISTS idx_ecr_unsubscribe_token_unique
  ON public.email_campaign_recipients (unsubscribe_token);

-- Consente il retry dei record 'failed' impedendo doppi invii riusciti sulla stessa campagna LIVE
DROP INDEX IF EXISTS public.idx_ecr_campaign_email_live_unique;
CREATE UNIQUE INDEX idx_ecr_campaign_email_live_unique
  ON public.email_campaign_recipients (campaign_id, LOWER(email))
  WHERE is_test = FALSE AND status <> 'failed';

DROP TRIGGER IF EXISTS trg_ecr_updated_at ON public.email_campaign_recipients;
CREATE TRIGGER trg_ecr_updated_at
  BEFORE UPDATE ON public.email_campaign_recipients
  FOR EACH ROW EXECUTE PROCEDURE public.set_updated_at();

-- ------------------------------------------------------------------------------
-- 3. EMAIL_CAMPAIGN_EVENTS (Audit log append-only di ogni evento tracciato)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.email_campaign_events (
  id BIGSERIAL PRIMARY KEY,
  campaign_id TEXT NOT NULL REFERENCES public.email_campaigns(id) ON DELETE CASCADE,
  recipient_id TEXT REFERENCES public.email_campaign_recipients(id) ON DELETE CASCADE,
  ses_message_id TEXT,
  email TEXT NOT NULL,
  event_type TEXT NOT NULL
    CHECK (event_type IN ('send', 'delivery', 'open', 'click', 'bounce', 'complaint', 'reject', 'unsubscribe')),
  source TEXT NOT NULL DEFAULT 'ses_sns'
    CHECK (source IN ('ses_sns', 'first_party_pixel', 'first_party_redirect', 'unsubscribe_link', 'unsubscribe_one_click')),
  is_cta BOOLEAN NOT NULL DEFAULT FALSE,
  is_proxy_prefetch BOOLEAN NOT NULL DEFAULT FALSE,
  target_url TEXT,
  user_agent TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ece_campaign_occurred
  ON public.email_campaign_events (campaign_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_ece_recipient
  ON public.email_campaign_events (recipient_id, occurred_at DESC);

-- ------------------------------------------------------------------------------
-- 4. EMAIL_UNSUBSCRIBES (Registro globale disiscrizioni marketing GDPR)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.email_unsubscribes (
  email TEXT PRIMARY KEY,
  client_id TEXT REFERENCES public.clients(id) ON DELETE SET NULL,
  campaign_id TEXT REFERENCES public.email_campaigns(id) ON DELETE SET NULL,
  reason TEXT NOT NULL DEFAULT 'user_unsubscribe'
    CHECK (reason IN ('user_unsubscribe', 'one_click_header', 'complaint', 'hard_bounce', 'admin_manual')),
  detail TEXT,
  unsubscribed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ------------------------------------------------------------------------------
-- 5. RPC ATOMICA: record_email_tracking_event
--    Elimina qualsiasi race condition su invio SES + webhook SNS + pixel + click.
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.record_email_tracking_event(
  p_recipient_id TEXT DEFAULT NULL,
  p_ses_message_id TEXT DEFAULT NULL,
  p_event_type TEXT DEFAULT 'open',
  p_source TEXT DEFAULT 'ses_sns',
  p_is_cta BOOLEAN DEFAULT FALSE,
  p_is_proxy_prefetch BOOLEAN DEFAULT FALSE,
  p_target_url TEXT DEFAULT NULL,
  p_user_agent TEXT DEFAULT NULL,
  p_bounce_type TEXT DEFAULT NULL,
  p_bounce_reason TEXT DEFAULT NULL,
  p_occurred_at TIMESTAMPTZ DEFAULT NOW(),
  p_metadata JSONB DEFAULT '{}'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rec public.email_campaign_recipients%ROWTYPE;
  v_ev TEXT := LOWER(TRIM(COALESCE(p_event_type, '')));
  v_src TEXT := LOWER(TRIM(COALESCE(p_source, 'ses_sns')));
  v_ts TIMESTAMPTZ := COALESCE(p_occurred_at, NOW());
  v_msg_id TEXT := NULLIF(TRIM(COALESCE(p_ses_message_id, '')), '');
  v_open_dedup BOOLEAN := FALSE;
  v_send_dedup BOOLEAN := FALSE;
  v_new_status TEXT;
  v_curr_rank INT := 0;
  v_should_suppress BOOLEAN := FALSE;
BEGIN
  IF p_recipient_id IS NOT NULL AND TRIM(p_recipient_id) <> '' THEN
    SELECT * INTO v_rec
    FROM public.email_campaign_recipients
    WHERE id = TRIM(p_recipient_id)
    FOR UPDATE;
  ELSIF v_msg_id IS NOT NULL THEN
    SELECT * INTO v_rec
    FROM public.email_campaign_recipients
    WHERE ses_message_id = v_msg_id
    FOR UPDATE;
  ELSE
    RETURN jsonb_build_object('matched', FALSE, 'reason', 'missing_identifier');
  END IF;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('matched', FALSE, 'reason', 'recipient_not_found');
  END IF;

  -- Deduplica evento 'send' tra risposta HTTP SES e notifica SNS Send
  IF v_ev = 'send' AND v_rec.sent_at IS NOT NULL THEN
    v_send_dedup := TRUE;
  END IF;

  IF NOT v_send_dedup THEN
    INSERT INTO public.email_campaign_events (
      campaign_id,
      recipient_id,
      ses_message_id,
      email,
      event_type,
      source,
      is_cta,
      is_proxy_prefetch,
      target_url,
      user_agent,
      metadata,
      occurred_at
    ) VALUES (
      v_rec.campaign_id,
      v_rec.id,
      COALESCE(v_msg_id, v_rec.ses_message_id),
      LOWER(v_rec.email),
      v_ev,
      v_src,
      COALESCE(p_is_cta, FALSE),
      COALESCE(p_is_proxy_prefetch, FALSE),
      LEFT(COALESCE(p_target_url, ''), 1000),
      LEFT(COALESCE(p_user_agent, ''), 400),
      COALESCE(p_metadata, '{}'::jsonb),
      v_ts
    );
  END IF;

  v_curr_rank := CASE v_rec.status
    WHEN 'queued' THEN 0
    WHEN 'sent' THEN 1
    WHEN 'delivered' THEN 2
    WHEN 'opened' THEN 3
    WHEN 'clicked' THEN 4
    ELSE -1
  END;

  v_new_status := v_rec.status;

  IF v_ev = 'send' THEN
    IF v_curr_rank >= 0 AND v_curr_rank < 1 THEN v_new_status := 'sent'; END IF;
    UPDATE public.email_campaign_recipients
    SET status = v_new_status,
        ses_message_id = COALESCE(ses_message_id, v_msg_id),
        sent_at = COALESCE(sent_at, v_ts),
        last_event_at = GREATEST(last_event_at, v_ts)
    WHERE id = v_rec.id;

  ELSIF v_ev = 'delivery' THEN
    IF v_curr_rank >= 0 AND v_curr_rank < 2 THEN v_new_status := 'delivered'; END IF;
    UPDATE public.email_campaign_recipients
    SET status = v_new_status,
        ses_message_id = COALESCE(ses_message_id, v_msg_id),
        sent_at = COALESCE(sent_at, v_ts),
        delivered_at = COALESCE(delivered_at, v_ts),
        last_event_at = GREATEST(last_event_at, v_ts)
    WHERE id = v_rec.id;

  ELSIF v_ev = 'open' THEN
    IF v_rec.last_opened_at IS NOT NULL
       AND ABS(EXTRACT(EPOCH FROM (v_ts - v_rec.last_opened_at))) < 45
       AND NOT (v_src = ANY(v_rec.open_sources)) THEN
      v_open_dedup := TRUE;
    END IF;

    IF v_curr_rank >= 0 AND v_curr_rank < 3 THEN v_new_status := 'opened'; END IF;

    UPDATE public.email_campaign_recipients
    SET status = v_new_status,
        ses_message_id = COALESCE(ses_message_id, v_msg_id),
        sent_at = COALESCE(sent_at, v_ts),
        delivered_at = COALESCE(delivered_at, v_ts),
        first_opened_at = COALESCE(first_opened_at, v_ts),
        last_opened_at = GREATEST(COALESCE(last_opened_at, v_ts), v_ts),
        open_count = CASE WHEN v_open_dedup THEN GREATEST(open_count, 1) ELSE open_count + 1 END,
        open_sources = CASE
          WHEN v_src = ANY(open_sources) THEN open_sources
          ELSE array_append(open_sources, v_src)
        END,
        proxy_open_only = CASE
          WHEN v_rec.open_count = 0 THEN COALESCE(p_is_proxy_prefetch, FALSE)
          ELSE (proxy_open_only AND COALESCE(p_is_proxy_prefetch, FALSE))
        END,
        last_user_agent = COALESCE(NULLIF(LEFT(COALESCE(p_user_agent, ''), 400), ''), last_user_agent),
        last_event_at = GREATEST(last_event_at, v_ts)
    WHERE id = v_rec.id;

  ELSIF v_ev = 'click' THEN
    IF v_curr_rank >= 0 THEN v_new_status := 'clicked'; END IF;
    UPDATE public.email_campaign_recipients
    SET status = v_new_status,
        ses_message_id = COALESCE(ses_message_id, v_msg_id),
        sent_at = COALESCE(sent_at, v_ts),
        delivered_at = COALESCE(delivered_at, v_ts),
        first_opened_at = COALESCE(first_opened_at, v_ts),
        last_opened_at = COALESCE(last_opened_at, v_ts),
        open_count = GREATEST(open_count, 1),
        proxy_open_only = FALSE,
        first_clicked_at = COALESCE(first_clicked_at, v_ts),
        last_clicked_at = GREATEST(COALESCE(last_clicked_at, v_ts), v_ts),
        click_count = click_count + 1,
        cta_click_count = cta_click_count + CASE WHEN COALESCE(p_is_cta, FALSE) THEN 1 ELSE 0 END,
        last_clicked_url = COALESCE(NULLIF(LEFT(COALESCE(p_target_url, ''), 1000), ''), last_clicked_url),
        last_user_agent = COALESCE(NULLIF(LEFT(COALESCE(p_user_agent, ''), 400), ''), last_user_agent),
        last_event_at = GREATEST(last_event_at, v_ts)
    WHERE id = v_rec.id;

  ELSIF v_ev = 'bounce' THEN
    UPDATE public.email_campaign_recipients
    SET status = 'bounced',
        ses_message_id = COALESCE(ses_message_id, v_msg_id),
        bounced_at = COALESCE(bounced_at, v_ts),
        bounce_type = COALESCE(NULLIF(p_bounce_type, ''), bounce_type),
        bounce_reason = COALESCE(NULLIF(p_bounce_reason, ''), bounce_reason),
        last_event_at = GREATEST(last_event_at, v_ts)
    WHERE id = v_rec.id;

    v_should_suppress := (COALESCE(p_bounce_type, '') = '' OR LOWER(p_bounce_type) = 'permanent');
    IF v_should_suppress AND NOT v_rec.is_test THEN
      INSERT INTO public.email_unsubscribes (email, client_id, campaign_id, reason, detail, unsubscribed_at)
      VALUES (LOWER(v_rec.email), v_rec.client_id, v_rec.campaign_id, 'hard_bounce', COALESCE(p_bounce_reason, 'Permanent Bounce'), v_ts)
      ON CONFLICT (email) DO NOTHING;
    END IF;

  ELSIF v_ev = 'complaint' THEN
    UPDATE public.email_campaign_recipients
    SET status = 'complained',
        ses_message_id = COALESCE(ses_message_id, v_msg_id),
        complained_at = COALESCE(complained_at, v_ts),
        bounce_reason = COALESCE(NULLIF(p_bounce_reason, ''), 'Complaint'),
        last_event_at = GREATEST(last_event_at, v_ts)
    WHERE id = v_rec.id;

    IF NOT v_rec.is_test THEN
      INSERT INTO public.email_unsubscribes (email, client_id, campaign_id, reason, detail, unsubscribed_at)
      VALUES (LOWER(v_rec.email), v_rec.client_id, v_rec.campaign_id, 'complaint', COALESCE(p_bounce_reason, 'Spam Complaint'), v_ts)
      ON CONFLICT (email) DO UPDATE
        SET reason = 'complaint',
            detail = EXCLUDED.detail,
            unsubscribed_at = EXCLUDED.unsubscribed_at;
    END IF;

  ELSIF v_ev = 'reject' THEN
    UPDATE public.email_campaign_recipients
    SET status = 'rejected',
        ses_message_id = COALESCE(ses_message_id, v_msg_id),
        bounce_reason = COALESCE(NULLIF(p_bounce_reason, ''), 'Rejected'),
        last_event_at = GREATEST(last_event_at, v_ts)
    WHERE id = v_rec.id;

  ELSIF v_ev = 'unsubscribe' THEN
    UPDATE public.email_campaign_recipients
    SET unsubscribed_at = COALESCE(unsubscribed_at, v_ts),
        status = CASE WHEN status IN ('bounced', 'complained', 'rejected') THEN status ELSE 'unsubscribed' END,
        last_event_at = GREATEST(last_event_at, v_ts)
    WHERE id = v_rec.id;

    IF NOT v_rec.is_test THEN
      INSERT INTO public.email_unsubscribes (email, client_id, campaign_id, reason, detail, unsubscribed_at)
      VALUES (
        LOWER(v_rec.email),
        v_rec.client_id,
        v_rec.campaign_id,
        CASE WHEN v_src = 'unsubscribe_one_click' THEN 'one_click_header' ELSE 'user_unsubscribe' END,
        'Disiscrizione dalla campagna email',
        v_ts
      )
      ON CONFLICT (email) DO UPDATE
        SET unsubscribed_at = EXCLUDED.unsubscribed_at,
            campaign_id = EXCLUDED.campaign_id;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'matched', TRUE,
    'recipient_id', v_rec.id,
    'campaign_id', v_rec.campaign_id,
    'event_type', v_ev,
    'open_deduplicated', v_open_dedup
  );
END;
$$;

REVOKE ALL ON FUNCTION public.record_email_tracking_event(
  TEXT, TEXT, TEXT, TEXT, BOOLEAN, BOOLEAN, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, JSONB
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_email_tracking_event(
  TEXT, TEXT, TEXT, TEXT, BOOLEAN, BOOLEAN, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, JSONB
) TO service_role;

-- ------------------------------------------------------------------------------
-- 6. ROW LEVEL SECURITY (RLS) & REVOKE ESPLICITI — ZERO ESPOSIZIONE ANON/AUTH
-- ------------------------------------------------------------------------------
ALTER TABLE public.email_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.email_campaign_recipients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.email_campaign_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.email_unsubscribes ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
  public.email_campaigns,
  public.email_campaign_recipients,
  public.email_campaign_events,
  public.email_unsubscribes
FROM PUBLIC, anon, authenticated;

REVOKE ALL ON SEQUENCE public.email_campaign_events_id_seq FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE
  public.email_campaigns,
  public.email_campaign_recipients,
  public.email_campaign_events,
  public.email_unsubscribes
TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.email_campaign_events_id_seq TO service_role;

DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'email_campaigns',
    'email_campaign_recipients',
    'email_campaign_events',
    'email_unsubscribes'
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
