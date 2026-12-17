-- ==============================================================================
-- 04_gcal_atomic_lock_rpc.sql
-- Lock distribuito atomico anti-TOCTOU per sincronizzazione Google Calendar
-- e flag `sync_dirty` in gcal_sync_meta. Idempotente al 100%.
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.acquire_gcal_sync_lock(
  p_owner_id TEXT,
  p_ttl_ms BIGINT DEFAULT 45000
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_now_ms BIGINT := FLOOR(EXTRACT(EPOCH FROM clock_timestamp()) * 1000);
  v_expires_ms BIGINT := v_now_ms + GREATEST(COALESCE(p_ttl_ms, 45000), 1000);
  v_acquired TEXT;
BEGIN
  INSERT INTO public.gcal_sync_meta (key, payload, updated_at)
  VALUES (
    'sync_lock',
    jsonb_build_object(
      'ownerId', p_owner_id,
      'expiresAt', v_expires_ms,
      'acquiredAt', to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    ),
    clock_timestamp()
  )
  ON CONFLICT (key) DO UPDATE
  SET
    payload = jsonb_build_object(
      'ownerId', p_owner_id,
      'expiresAt', v_expires_ms,
      'acquiredAt', to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    ),
    updated_at = clock_timestamp()
  WHERE
    COALESCE(public.gcal_sync_meta.payload->>'ownerId', '') = ''
    OR public.gcal_sync_meta.payload->>'ownerId' = p_owner_id
    OR COALESCE((public.gcal_sync_meta.payload->>'expiresAt')::bigint, 0) <= v_now_ms
  RETURNING payload->>'ownerId' INTO v_acquired;

  RETURN COALESCE(v_acquired = p_owner_id, FALSE);
END;
$$;

CREATE OR REPLACE FUNCTION public.release_gcal_sync_lock(
  p_owner_id TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_released TEXT;
BEGIN
  UPDATE public.gcal_sync_meta
  SET
    payload = jsonb_build_object(
      'ownerId', '',
      'expiresAt', 0,
      'releasedAt', to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    ),
    updated_at = clock_timestamp()
  WHERE
    key = 'sync_lock'
    AND (
      COALESCE(payload->>'ownerId', '') = ''
      OR payload->>'ownerId' = p_owner_id
    )
  RETURNING key INTO v_released;

  RETURN v_released IS NOT NULL;
END;
$$;
