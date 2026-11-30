CREATE TABLE exo_ops_private.admin_enrollments (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email text NOT NULL UNIQUE CHECK (email = lower(email)),
  created_at timestamptz NOT NULL DEFAULT now(),
  claimed_at timestamptz
);
ALTER TABLE exo_ops_private.admin_enrollments ENABLE ROW LEVEL SECURITY;

-- Only the Worker can call this after checking both the Access assertion and
-- the Supabase Auth session. The first administrator enrollment is one-use.
CREATE FUNCTION public.exo_ops_claim_admin(p_subject text,p_email text,p_user uuid,p_session uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE address text := lower(p_email);
BEGIN
  IF p_subject IS NULL OR length(p_subject) NOT BETWEEN 1 AND 200 OR
    NOT public.exo_verified_session(p_user,p_session) OR
    NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = p_user AND lower(u.email) = address AND u.email_confirmed_at IS NOT NULL) THEN
    RETURN false;
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(1048871525);
  IF EXISTS (SELECT 1 FROM exo_ops_private.staff WHERE subject = p_subject AND email = address AND active) THEN
    RETURN true;
  END IF;
  IF EXISTS (SELECT 1 FROM exo_ops_private.staff WHERE role = 'admin')
    OR NOT EXISTS (SELECT 1 FROM exo_ops_private.admin_enrollments e WHERE e.user_id = p_user
      AND e.email = address AND e.claimed_at IS NULL) THEN
    RETURN false;
  END IF;
  INSERT INTO exo_ops_private.staff(subject,email,role) VALUES (p_subject,address,'admin');
  UPDATE exo_ops_private.admin_enrollments SET claimed_at = now() WHERE user_id = p_user;
  INSERT INTO exo_ops_private.audit_log(actor,action,target,after_state)
  VALUES (p_subject,'admin_bootstrapped',p_user,jsonb_build_object('role','admin'));
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.exo_ops_claim_admin(text,text,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.exo_ops_claim_admin(text,text,uuid,uuid) TO service_role;
