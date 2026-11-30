CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

CREATE OR REPLACE FUNCTION public.exo_verify_stripe_webhook_signature(
  p_payload text,
  p_signature_header text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, vault, extensions
AS $$
DECLARE
  v_secret text;
  v_timestamp bigint;
  v_expected text;
  v_part text;
BEGIN
  SELECT decrypted_secret INTO v_secret
  FROM vault.decrypted_secrets
  WHERE name = 'exo_stripe_webhook_secret'
  LIMIT 1;
  IF v_secret IS NULL OR p_payload IS NULL OR p_signature_header IS NULL THEN
    RETURN false;
  END IF;

  SELECT split_part(btrim(part), '=', 2)::bigint INTO v_timestamp
  FROM unnest(string_to_array(p_signature_header, ',')) AS part
  WHERE btrim(part) ~ '^t=[0-9]+$'
  LIMIT 1;
  IF v_timestamp IS NULL OR abs(extract(epoch FROM clock_timestamp())::bigint - v_timestamp) > 300 THEN
    RETURN false;
  END IF;

  v_expected := encode(
    extensions.hmac(
      convert_to(v_timestamp::text || '.' || p_payload, 'UTF8'),
      convert_to(v_secret, 'UTF8'),
      'sha256'
    ),
    'hex'
  );
  FOREACH v_part IN ARRAY string_to_array(p_signature_header, ',') LOOP
    IF btrim(v_part) LIKE 'v1=%' AND split_part(btrim(v_part), '=', 2) = v_expected THEN
      RETURN true;
    END IF;
  END LOOP;
  RETURN false;
END;
$$;

REVOKE ALL ON FUNCTION public.exo_verify_stripe_webhook_signature(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.exo_verify_stripe_webhook_signature(text, text) TO service_role;

CREATE OR REPLACE FUNCTION public.exo_retention_purge_batch(p_secret text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, vault
AS $$
DECLARE
  v_secret text;
  v_batch jsonb;
BEGIN
  SELECT decrypted_secret INTO v_secret
  FROM vault.decrypted_secrets
  WHERE name = 'exo_r2_retention_secret'
  LIMIT 1;
  IF v_secret IS NULL OR p_secret IS DISTINCT FROM v_secret THEN
    RAISE EXCEPTION 'unauthorized';
  END IF;

  SELECT coalesce(jsonb_agg(to_jsonb(batch)), '[]'::jsonb) INTO v_batch
  FROM (
    SELECT p.id AS purchase_id,
           p.clinic_id,
           p.patient_id,
           greatest(p.expires_at, p.extended_until) AS expires_at,
           coalesce((
             SELECT jsonb_agg(DISTINCT a.object_path)
             FROM public.exo_cases c
             JOIN public.exo_case_assets a ON a.case_id = c.id AND a.clinic_id = c.clinic_id
             WHERE c.clinic_id = p.clinic_id
               AND c.patient_id = p.patient_id
               AND a.storage_provider = 'r2'
               AND a.object_path ~ ('^' || c.clinic_id::text || '/' || c.id::text || '/[A-Za-z0-9_.-]{1,120}$')
           ), '[]'::jsonb) AS object_paths
    FROM public.exo_on_demand_purchases p
    WHERE p.status = 'paid'
      AND p.retention_status <> 'active'
      AND coalesce(p.extended_until, p.expires_at) <= now()
      AND NOT EXISTS (
        SELECT 1 FROM public.exo_clinic_billing b
        WHERE b.clinic_id = p.clinic_id
          AND (b.status IN ('active', 'trialing') OR (b.status = 'past_due' AND b.current_period_end > now()))
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.exo_on_demand_purchases newer
        WHERE newer.clinic_id = p.clinic_id
          AND newer.patient_id = p.patient_id
          AND newer.id <> p.id
          AND (newer.retention_status = 'active' OR (newer.status = 'paid' AND coalesce(newer.extended_until, newer.expires_at) > now()))
      )
    ORDER BY coalesce(p.extended_until, p.expires_at), p.id
    LIMIT 100
  ) AS batch;
  RETURN v_batch;
END;
$$;

CREATE OR REPLACE FUNCTION public.exo_retention_finalize_purge(
  p_secret text,
  p_purchase_id uuid,
  p_deleted_paths text[]
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, vault
AS $$
DECLARE
  v_secret text;
  v_purchase public.exo_on_demand_purchases%ROWTYPE;
BEGIN
  SELECT decrypted_secret INTO v_secret
  FROM vault.decrypted_secrets
  WHERE name = 'exo_r2_retention_secret'
  LIMIT 1;
  IF v_secret IS NULL OR p_secret IS DISTINCT FROM v_secret THEN
    RAISE EXCEPTION 'unauthorized';
  END IF;

  SELECT * INTO v_purchase
  FROM public.exo_on_demand_purchases
  WHERE id = p_purchase_id
  FOR UPDATE;
  IF NOT FOUND OR v_purchase.status <> 'paid'
     OR v_purchase.retention_status = 'active'
     OR coalesce(v_purchase.extended_until, v_purchase.expires_at) > now()
     OR EXISTS (
       SELECT 1 FROM public.exo_clinic_billing b
       WHERE b.clinic_id = v_purchase.clinic_id
         AND (b.status IN ('active', 'trialing') OR (b.status = 'past_due' AND b.current_period_end > now()))
     )
     OR EXISTS (
       SELECT 1 FROM public.exo_on_demand_purchases newer
       WHERE newer.clinic_id = v_purchase.clinic_id
         AND newer.patient_id = v_purchase.patient_id
         AND newer.id <> v_purchase.id
         AND (newer.retention_status = 'active' OR (newer.status = 'paid' AND coalesce(newer.extended_until, newer.expires_at) > now()))
     ) THEN
    RETURN false;
  END IF;

  IF coalesce(array_length(p_deleted_paths, 1), 0) > 0 THEN
    DELETE FROM public.exo_case_assets a
    USING public.exo_cases c
    WHERE a.case_id = c.id
      AND a.clinic_id = c.clinic_id
      AND c.clinic_id = v_purchase.clinic_id
      AND c.patient_id = v_purchase.patient_id
      AND a.storage_provider = 'r2'
      AND a.object_path = ANY(p_deleted_paths)
      AND a.object_path ~ ('^' || c.clinic_id::text || '/' || c.id::text || '/[A-Za-z0-9_.-]{1,120}$');
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.exo_case_assets a
    JOIN public.exo_cases c ON c.id = a.case_id AND c.clinic_id = a.clinic_id
    WHERE c.clinic_id = v_purchase.clinic_id
      AND c.patient_id = v_purchase.patient_id
      AND a.storage_provider = 'r2'
  ) THEN
    RETURN false;
  END IF;

  UPDATE public.exo_cases
  SET exo_arc_state = '{}'::jsonb, exo_arc_saved_at = NULL, updated_at = now()
  WHERE clinic_id = v_purchase.clinic_id AND patient_id = v_purchase.patient_id;
  UPDATE public.exo_on_demand_purchases
  SET status = 'expired', updated_at = now()
  WHERE id = v_purchase.id AND status = 'paid';
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.exo_retention_purge_batch(text) FROM PUBLIC, authenticated;
REVOKE ALL ON FUNCTION public.exo_retention_finalize_purge(text, uuid, text[]) FROM PUBLIC, authenticated;
GRANT EXECUTE ON FUNCTION public.exo_retention_purge_batch(text) TO anon;
GRANT EXECUTE ON FUNCTION public.exo_retention_finalize_purge(text, uuid, text[]) TO anon;
