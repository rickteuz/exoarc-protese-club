-- Local Operations bridge for the explicitly provisioned ExoArc administrator.
-- The function is callable only with a verified Supabase session for the
-- allowlisted administrator. It delegates every read/write to the audited
-- exo_ops_dispatch function; no table is exposed directly.

DO $$
DECLARE
  v_user auth.users%ROWTYPE;
BEGIN
  SELECT * INTO v_user
  FROM auth.users
  WHERE lower(email) = 'mhenriq247@gmail.com'
  LIMIT 1;

  IF v_user.id IS NOT NULL THEN
    INSERT INTO exo_ops_private.staff(subject, email, role, active)
    VALUES ('local:' || v_user.id::text, lower(v_user.email), 'admin', true)
    ON CONFLICT (subject) DO UPDATE
      SET email = excluded.email, role = 'admin', active = true;
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION public.exo_ops_local_dispatch(
  p_action text,
  p_data jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_email text;
  v_subject text;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('denied', true);
  END IF;

  SELECT lower(u.email)
    INTO v_email
  FROM auth.users u
  WHERE u.id = v_uid
    AND u.email_confirmed_at IS NOT NULL
    AND lower(u.email) = 'mhenriq247@gmail.com';

  IF v_email IS NULL THEN
    RETURN jsonb_build_object('denied', true);
  END IF;

  v_subject := 'local:' || v_uid::text;

  IF NOT EXISTS (
    SELECT 1
    FROM exo_ops_private.staff s
    WHERE s.subject = v_subject
      AND s.email = v_email
      AND s.role = 'admin'
      AND s.active
  ) THEN
    RETURN jsonb_build_object('denied', true);
  END IF;

  RETURN public.exo_ops_dispatch(v_subject, v_email, p_action, p_data);
END
$$;

REVOKE ALL ON FUNCTION public.exo_ops_local_dispatch(text, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.exo_ops_local_dispatch(text, jsonb) FROM anon;
GRANT EXECUTE ON FUNCTION public.exo_ops_local_dispatch(text, jsonb) TO authenticated;

COMMENT ON FUNCTION public.exo_ops_local_dispatch(text, jsonb)
IS 'Restricted local ExoArc admin bridge. Delegates to audited exo_ops_dispatch.';
