CREATE SCHEMA exo_ops_private;
REVOKE ALL ON SCHEMA exo_ops_private FROM PUBLIC, anon, authenticated;

CREATE TABLE exo_ops_private.staff (
  subject text PRIMARY KEY CHECK (length(subject) BETWEEN 1 AND 200),
  email text NOT NULL UNIQUE CHECK (email = lower(email) AND length(email) BETWEEN 3 AND 254),
  role text NOT NULL CHECK (role IN ('admin','finance','support','audit')),
  active boolean NOT NULL DEFAULT true
);

CREATE TABLE exo_ops_private.clinic_rules (
  clinic_id uuid PRIMARY KEY REFERENCES public.exo_clinics(id),
  suspended boolean NOT NULL DEFAULT false,
  patient_limit integer CHECK (patient_limit >= 0),
  storage_limit bigint CHECK (storage_limit >= 0)
);

CREATE TABLE exo_ops_private.benefits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES public.exo_clinics(id),
  kind text NOT NULL CHECK (kind IN ('trial','courtesy')),
  starts_at timestamptz NOT NULL DEFAULT now(),
  ends_at timestamptz,
  revoked_at timestamptz,
  patient_limit integer NOT NULL CHECK (patient_limit > 0),
  unique_patient_limit integer CHECK (unique_patient_limit IS NULL OR (kind = 'trial' AND unique_patient_limit >= patient_limit)),
  storage_limit bigint NOT NULL CHECK (storage_limit > 0),
  granted_by text NOT NULL REFERENCES exo_ops_private.staff(subject),
  reason text NOT NULL CHECK (length(reason) BETWEEN 5 AND 500),
  CHECK (ends_at > starts_at OR (ends_at IS NULL AND kind = 'courtesy'))
);
CREATE UNIQUE INDEX exo_one_open_benefit ON exo_ops_private.benefits(clinic_id)
  WHERE revoked_at IS NULL;

CREATE TABLE exo_ops_private.benefit_patients (
  benefit_id uuid NOT NULL REFERENCES exo_ops_private.benefits(id),
  patient_id uuid NOT NULL,
  PRIMARY KEY (benefit_id,patient_id)
);

CREATE TABLE exo_ops_private.user_suspensions (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  suspended_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE exo_ops_private.audit_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  actor text REFERENCES exo_ops_private.staff(subject),
  action text NOT NULL,
  target uuid,
  reason text,
  before_state jsonb,
  after_state jsonb
);
CREATE INDEX exo_ops_audit_target ON exo_ops_private.audit_log(target, id DESC);

CREATE TABLE exo_ops_private.purge_claims (
  clinic_id uuid PRIMARY KEY REFERENCES public.exo_clinics(id),
  purchase_id uuid NOT NULL REFERENCES public.exo_on_demand_purchases(id),
  claimed_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE exo_ops_private.stripe_mutations (
  clinic_id uuid PRIMARY KEY REFERENCES public.exo_clinics(id),
  request_id uuid NOT NULL,
  claimed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE exo_ops_private.storage_objects (
  clinic_id uuid NOT NULL REFERENCES public.exo_clinics(id),
  object_key text PRIMARY KEY,
  bytes bigint NOT NULL CHECK (bytes >= 0),
  etag text,
  verified_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX exo_ops_storage_clinic ON exo_ops_private.storage_objects(clinic_id);

CREATE TABLE exo_ops_private.storage_inventory (
  clinic_id uuid PRIMARY KEY REFERENCES public.exo_clinics(id),
  scanned_at timestamptz,
  scan_id uuid,
  started_at timestamptz,
  cursor text,
  object_count bigint,
  unlinked_count bigint,
  confirmed_bytes bigint
);

CREATE TABLE exo_ops_private.storage_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES public.exo_clinics(id),
  object_key text NOT NULL UNIQUE,
  bytes bigint NOT NULL CHECK (bytes > 0),
  upload_id text,
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '24 hours'),
  state text NOT NULL DEFAULT 'open' CHECK (state IN ('open','completing','aborting'))
);
CREATE INDEX exo_ops_storage_pending ON exo_ops_private.storage_reservations(clinic_id);

CREATE TABLE exo_ops_private.storage_history (
  clinic_id uuid NOT NULL REFERENCES public.exo_clinics(id),
  day date NOT NULL,
  bytes bigint NOT NULL CHECK (bytes >= 0),
  PRIMARY KEY (clinic_id,day)
);

CREATE TABLE exo_ops_private.requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('owner','staff','email')),
  target uuid,
  payload jsonb NOT NULL,
  reason text NOT NULL,
  requested_by text NOT NULL REFERENCES exo_ops_private.staff(subject),
  created_at timestamptz NOT NULL DEFAULT now(),
  approved_by text REFERENCES exo_ops_private.staff(subject),
  CHECK (approved_by <> requested_by)
);

CREATE TABLE exo_ops_private.plan_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_key text NOT NULL CHECK (plan_key IN ('consultorio','clinica','implantodontia')),
  label text NOT NULL CHECK (length(label) BETWEEN 2 AND 80),
  included integer NOT NULL CHECK (included BETWEEN 0 AND 100000),
  base_price text NOT NULL CHECK (base_price ~ '^price_[[:alnum:]]+$'),
  addon_price text NOT NULL CHECK (addon_price ~ '^price_[[:alnum:]]+$'),
  base_amount integer NOT NULL CHECK (base_amount > 0),
  addon_amount integer NOT NULL CHECK (addon_amount > 0),
  currency text NOT NULL CHECK (currency = 'brl'),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','superseded')),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by text NOT NULL REFERENCES exo_ops_private.staff(subject),
  published_at timestamptz,
  UNIQUE (base_price),
  CHECK (base_price <> addon_price)
);
CREATE UNIQUE INDEX exo_one_published_version ON exo_ops_private.plan_versions(plan_key) WHERE status = 'published';

ALTER TABLE public.exo_clinic_billing
  DROP CONSTRAINT exo_clinic_billing_plan_limits,
  ADD COLUMN base_price_id text,
  ADD COLUMN addon_price_id text,
  ADD CONSTRAINT exo_clinic_billing_plan_limits CHECK (
    (plan_key IN ('consultorio','clinica','implantodontia') AND billing_mode = 'subscription')
    OR (plan_key = 'on_demand' AND billing_mode = 'on_demand' AND included_active_patients = 0)
  );

DO $$
DECLARE table_name text;
BEGIN
  FOR table_name IN SELECT tablename FROM pg_catalog.pg_tables WHERE schemaname = 'exo_ops_private' LOOP
    EXECUTE format('ALTER TABLE exo_ops_private.%I ENABLE ROW LEVEL SECURITY', table_name);
  END LOOP;
END;
$$;

-- A revoked session must stop working with an already-issued access token too.
CREATE FUNCTION public.exo_active_session()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM auth.sessions s
    WHERE s.id::text = auth.jwt()->>'session_id' AND s.user_id = auth.uid()
      AND (s.not_after IS NULL OR s.not_after > now())
      AND NOT EXISTS (SELECT 1 FROM exo_ops_private.user_suspensions u WHERE u.user_id = s.user_id)
  );
$$;
REVOKE ALL ON FUNCTION public.exo_active_session() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.exo_active_session() TO authenticated;

CREATE FUNCTION public.exo_verified_session(p_user uuid,p_session uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM auth.sessions s WHERE s.id = p_session AND s.user_id = p_user
      AND (s.not_after IS NULL OR s.not_after > now())
      AND NOT EXISTS (SELECT 1 FROM exo_ops_private.user_suspensions u WHERE u.user_id = s.user_id)
  );
$$;
REVOKE ALL ON FUNCTION public.exo_verified_session(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.exo_verified_session(uuid,uuid) TO service_role;

DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'exo_profiles','exo_clinics','exo_patients','exo_cases','exo_case_assets',
    'exo_patient_clinical_records','exo_case_events','exo_follow_ups','exo_appointments',
    'exo_clinic_billing','exo_on_demand_purchases'
  ] LOOP
    EXECUTE format(
      'CREATE POLICY exo_session_current ON public.%I AS RESTRICTIVE FOR ALL TO authenticated USING ((SELECT public.exo_active_session())) WITH CHECK ((SELECT public.exo_active_session()))',
      table_name
    );
  END LOOP;
END;
$$;
CREATE POLICY exo_storage_session_current ON storage.objects AS RESTRICTIVE FOR ALL TO authenticated
  USING (bucket_id NOT IN ('exo-case-files','exo-clinic-logos') OR (SELECT public.exo_active_session()))
  WITH CHECK (bucket_id NOT IN ('exo-case-files','exo-clinic-logos') OR (SELECT public.exo_active_session()));

CREATE FUNCTION exo_ops_private.clinic_access(p_clinic uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'suspended', coalesce(r.suspended, false),
    'source', CASE
      WHEN coalesce(r.suspended, false) THEN 'suspended'
      WHEN b.status IN ('active','trialing') OR (b.status = 'past_due' AND b.current_period_end > now()) THEN 'subscription'
      WHEN g.id IS NOT NULL THEN g.kind
      ELSE 'on_demand_or_none' END,
    'patient_limit', least(r.patient_limit, g.patient_limit),
    'storage_limit', least(r.storage_limit, g.storage_limit),
    'valid_until', CASE WHEN b.status IN ('active','trialing') OR (b.status = 'past_due' AND b.current_period_end > now()) THEN b.current_period_end ELSE g.ends_at END,
    'benefit', CASE WHEN g.id IS NOT NULL THEN jsonb_build_object('id',g.id,'kind',g.kind,'starts_at',g.starts_at,'ends_at',g.ends_at,
      'patient_limit',g.patient_limit,'unique_patient_limit',g.unique_patient_limit,'storage_limit',g.storage_limit,
      'unique_patients', CASE WHEN g.unique_patient_limit IS NOT NULL THEN
        (SELECT count(*) FROM exo_ops_private.benefit_patients h WHERE h.benefit_id = g.id) END) END
  )
  FROM public.exo_clinics c
  LEFT JOIN exo_ops_private.clinic_rules r ON r.clinic_id = c.id
  LEFT JOIN public.exo_clinic_billing b ON b.clinic_id = c.id
  LEFT JOIN exo_ops_private.benefits g ON g.clinic_id = c.id AND g.revoked_at IS NULL
    AND g.starts_at <= now() AND (g.ends_at IS NULL OR g.ends_at > now())
    AND NOT (coalesce(b.status IN ('active','trialing'), false) OR coalesce(b.status = 'past_due' AND b.current_period_end > now(), false))
  WHERE c.id = p_clinic;
$$;

CREATE FUNCTION public.exo_clinic_access_summary(p_clinic uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT exo_ops_private.clinic_access(p_clinic)
  WHERE public.exo_active_session()
    AND auth.jwt()->>'aal' = 'aal2'
    AND EXISTS (SELECT 1 FROM public.exo_clinics c WHERE c.id = p_clinic AND c.owner_id = auth.uid());
$$;
REVOKE ALL ON FUNCTION public.exo_clinic_access_summary(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.exo_clinic_access_summary(uuid) TO authenticated;

CREATE FUNCTION exo_ops_private.patient_access(p_clinic_id uuid,p_patient_id uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM public.exo_patients p WHERE p.id = p_patient_id AND p.clinic_id = p_clinic_id)
    AND coalesce((
      SELECT CASE
        WHEN x->>'source' = 'suspended' THEN false
        WHEN x->>'source' = 'subscription' THEN true
        ELSE (x->>'source' IN ('trial','courtesy') AND EXISTS (
          SELECT 1 FROM public.exo_patients p WHERE p.id = p_patient_id AND p.clinic_id = p_clinic_id AND p.status = 'active'
            AND (x->'benefit'->>'unique_patient_limit' IS NULL OR EXISTS (
              SELECT 1 FROM exo_ops_private.benefit_patients h WHERE h.benefit_id = (x->'benefit'->>'id')::uuid AND h.patient_id = p_patient_id))))
        OR EXISTS (
          SELECT 1 FROM public.exo_on_demand_purchases p
          WHERE p.clinic_id = p_clinic_id AND p.patient_id = p_patient_id AND p.status = 'paid'
            AND (p.retention_status = 'active' OR coalesce(p.extended_until,p.expires_at) > now())
        ) END
      FROM (SELECT exo_ops_private.clinic_access(p_clinic_id) x) a
    ), false);
$$;

CREATE OR REPLACE FUNCTION public.exo_has_patient_billing_access(p_clinic_id uuid,p_patient_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT (
    auth.role() = 'service_role' OR (
      public.exo_active_session() AND auth.jwt()->>'aal' = 'aal2'
      AND EXISTS (SELECT 1 FROM public.exo_clinics c WHERE c.id = p_clinic_id AND c.owner_id = auth.uid())
    )
  ) AND exo_ops_private.patient_access(p_clinic_id,p_patient_id);
$$;

CREATE FUNCTION public.exo_clinic_write_allowed(p_clinic uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM public.exo_clinics c WHERE c.id = p_clinic AND c.owner_id = auth.uid())
    AND NOT EXISTS (SELECT 1 FROM exo_ops_private.clinic_rules r WHERE r.clinic_id = p_clinic AND r.suspended);
$$;
REVOKE ALL ON FUNCTION public.exo_clinic_write_allowed(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.exo_clinic_write_allowed(uuid) TO authenticated;

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY[
    'exo_patients','exo_cases','exo_case_assets','exo_patient_clinical_records','exo_case_events','exo_follow_ups','exo_appointments'
  ] LOOP
    EXECUTE format('CREATE POLICY exo_clinic_write_enabled_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (public.exo_clinic_write_allowed(clinic_id))',name);
    EXECUTE format('CREATE POLICY exo_clinic_write_enabled_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING (public.exo_clinic_write_allowed(clinic_id)) WITH CHECK (public.exo_clinic_write_allowed(clinic_id))',name);
  END LOOP;
END;
$$;

CREATE POLICY exo_legacy_storage_patient_access ON storage.objects AS RESTRICTIVE FOR ALL TO authenticated
  USING (bucket_id <> 'exo-case-files' OR EXISTS (
    SELECT 1 FROM public.exo_cases c WHERE c.clinic_id::text = (storage.foldername(name))[1]
      AND c.id::text = (storage.foldername(name))[2] AND public.exo_has_patient_billing_access(c.clinic_id,c.patient_id)))
  WITH CHECK (bucket_id <> 'exo-case-files' OR EXISTS (
    SELECT 1 FROM public.exo_cases c WHERE c.clinic_id::text = (storage.foldername(name))[1]
      AND c.id::text = (storage.foldername(name))[2] AND public.exo_has_patient_billing_access(c.clinic_id,c.patient_id)));

CREATE INDEX exo_ops_active_patients ON public.exo_patients(clinic_id) WHERE status = 'active';

CREATE FUNCTION exo_ops_private.enforce_patient_limit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE access jsonb;
DECLARE patient_limit integer;
DECLARE trial_id uuid;
DECLARE unique_limit integer;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.clinic_id <> NEW.clinic_id THEN RAISE EXCEPTION 'exo_patient_clinic_immutable'; END IF;
    IF OLD.status = NEW.status THEN RETURN NEW; END IF;
  END IF;
  -- The clinic row serializes activations, benefit changes and quota edits.
  PERFORM 1 FROM public.exo_clinics WHERE id = NEW.clinic_id FOR UPDATE;
  IF NEW.status <> 'active' THEN RETURN NEW; END IF;
  access := exo_ops_private.clinic_access(NEW.clinic_id);
  IF (access->>'suspended')::boolean THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'exo_clinic_suspended';
  END IF;
  patient_limit := (access->>'patient_limit')::integer;
  IF patient_limit IS NOT NULL AND
     (SELECT count(*) FROM public.exo_patients WHERE clinic_id = NEW.clinic_id AND status = 'active') >= patient_limit THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'exo_patient_limit';
  END IF;
  trial_id := (access->'benefit'->>'id')::uuid;
  unique_limit := (access->'benefit'->>'unique_patient_limit')::integer;
  IF access->>'source' = 'subscription' THEN
    SELECT g.id INTO trial_id FROM exo_ops_private.benefits g
    WHERE g.clinic_id = NEW.clinic_id AND g.kind = 'trial' AND g.revoked_at IS NULL AND g.ends_at > now();
  END IF;
  IF access->>'source' IN ('trial','subscription') AND trial_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM exo_ops_private.benefit_patients h WHERE h.benefit_id = trial_id AND h.patient_id = NEW.id
  ) THEN
    IF unique_limit IS NOT NULL AND
      (SELECT count(*) FROM exo_ops_private.benefit_patients h WHERE h.benefit_id = trial_id) >= unique_limit THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'exo_unique_patient_limit';
    END IF;
    INSERT INTO exo_ops_private.benefit_patients(benefit_id,patient_id) VALUES(trial_id,NEW.id);
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER exo_enforce_patient_limit BEFORE INSERT OR UPDATE OF status, clinic_id ON public.exo_patients
FOR EACH ROW EXECUTE FUNCTION exo_ops_private.enforce_patient_limit();

ALTER FUNCTION public.exo_retention_purge_batch(text) SET SCHEMA exo_ops_private;
ALTER FUNCTION public.exo_retention_finalize_purge(text,uuid,text[]) SET SCHEMA exo_ops_private;
REVOKE ALL ON FUNCTION exo_ops_private.exo_retention_purge_batch(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION exo_ops_private.exo_retention_finalize_purge(text,uuid,text[]) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.exo_retention_purge_batch(p_secret text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE candidate jsonb;
DECLARE candidates jsonb;
DECLARE result jsonb := '[]'::jsonb;
DECLARE clinic uuid;
DECLARE purchase uuid;
BEGIN
  candidates := exo_ops_private.exo_retention_purge_batch(p_secret);
  FOR candidate IN SELECT value FROM jsonb_array_elements(candidates)
    ORDER BY value->>'clinic_id', value->>'purchase_id' LOOP
    clinic := (candidate->>'clinic_id')::uuid;
    purchase := (candidate->>'purchase_id')::uuid;
    PERFORM 1 FROM public.exo_clinics WHERE id = clinic FOR UPDATE;
    IF EXISTS (SELECT 1 FROM exo_ops_private.benefits
      WHERE clinic_id = clinic AND revoked_at IS NULL AND (ends_at IS NULL OR ends_at > now())) THEN CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM exo_ops_private.storage_reservations WHERE clinic_id = clinic) THEN CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM exo_ops_private.stripe_mutations WHERE clinic_id = clinic AND claimed_at > now() - interval '5 minutes') THEN CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM public.exo_clinic_billing b WHERE b.clinic_id = clinic
      AND (b.status IN ('active','trialing') OR (b.status = 'past_due' AND b.current_period_end > now()))) THEN CONTINUE; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.exo_on_demand_purchases p WHERE p.id = purchase AND p.status = 'paid'
      AND p.retention_status <> 'active' AND coalesce(p.extended_until,p.expires_at) <= now())
      OR EXISTS (SELECT 1 FROM public.exo_on_demand_purchases p WHERE p.clinic_id = clinic
        AND p.patient_id = (candidate->>'patient_id')::uuid AND p.id <> purchase AND p.status = 'paid'
        AND (p.retention_status = 'active' OR coalesce(p.extended_until,p.expires_at) > now())) THEN CONTINUE; END IF;
    INSERT INTO exo_ops_private.purge_claims AS claim(clinic_id,purchase_id) VALUES (clinic,purchase)
    ON CONFLICT (clinic_id) DO UPDATE SET claimed_at = clock_timestamp()
      WHERE claim.purchase_id = excluded.purchase_id AND claim.claimed_at < now() - interval '1 hour';
    IF FOUND THEN
      result := result || jsonb_build_array(candidate);
    END IF;
  END LOOP;
  RETURN result;
END;
$$;

CREATE FUNCTION public.exo_retention_finalize_purge(p_secret text,p_purchase_id uuid,p_deleted_paths text[])
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE clinic uuid;
DECLARE done boolean;
BEGIN
  SELECT clinic_id INTO clinic FROM exo_ops_private.purge_claims WHERE purchase_id = p_purchase_id;
  IF clinic IS NULL THEN RETURN false; END IF;
  PERFORM 1 FROM public.exo_clinics WHERE id = clinic FOR UPDATE;
  done := exo_ops_private.exo_retention_finalize_purge(p_secret,p_purchase_id,p_deleted_paths);
  IF done THEN
    DELETE FROM exo_ops_private.storage_objects WHERE clinic_id = clinic AND object_key = ANY(p_deleted_paths);
    DELETE FROM exo_ops_private.purge_claims WHERE clinic_id = clinic AND purchase_id = p_purchase_id;
  END IF;
  RETURN done;
END;
$$;
REVOKE ALL ON FUNCTION public.exo_retention_purge_batch(text),public.exo_retention_finalize_purge(text,uuid,text[]) FROM PUBLIC, authenticated;
GRANT EXECUTE ON FUNCTION public.exo_retention_purge_batch(text),public.exo_retention_finalize_purge(text,uuid,text[]) TO anon;

CREATE FUNCTION exo_ops_private.fence_paid_access()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  PERFORM 1 FROM public.exo_clinics WHERE id = NEW.clinic_id FOR UPDATE;
  IF TG_TABLE_NAME = 'exo_on_demand_purchases' AND NEW.status = 'expired' THEN RETURN NEW; END IF;
  IF EXISTS (SELECT 1 FROM exo_ops_private.purge_claims WHERE clinic_id = NEW.clinic_id) THEN
    RAISE EXCEPTION 'exo_retention_in_progress';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER exo_ops_subscription_fence BEFORE INSERT OR UPDATE OF status,current_period_end ON public.exo_clinic_billing
FOR EACH ROW EXECUTE FUNCTION exo_ops_private.fence_paid_access();
CREATE TRIGGER exo_ops_purchase_fence BEFORE INSERT OR UPDATE OF status,retention_status,extended_until ON public.exo_on_demand_purchases
FOR EACH ROW EXECUTE FUNCTION exo_ops_private.fence_paid_access();

CREATE FUNCTION exo_ops_private.clinic_card(p_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'id', c.id, 'name', c.name, 'email', c.contact_email, 'phone', c.phone,
    'city', c.city, 'state', c.state, 'cnpj', c.cnpj, 'cro', c.cro_registration,
    'created_at', c.created_at, 'owner_id', c.owner_id, 'owner_email', u.email,
    'access', exo_ops_private.clinic_access(c.id), 'rules', to_jsonb(r),
    'billing', jsonb_build_object('plan',b.plan_key,'status',b.status,'period_end',b.current_period_end,
      'included',b.included_active_patients,'extra',b.extra_active_patient_quantity,'invoice',b.last_invoice_status,
      'cancel_at_period_end',b.cancel_at_period_end,
      'version_id',(SELECT v.id FROM exo_ops_private.plan_versions v WHERE v.base_price = b.base_price_id)),
    'active', (SELECT count(*) FROM public.exo_patients p WHERE p.clinic_id = c.id AND p.status = 'active'),
    'archived', (SELECT count(*) FROM public.exo_patients p WHERE p.clinic_id = c.id AND p.status = 'archived'),
    'cases', (SELECT count(*) FROM public.exo_cases x WHERE x.clinic_id = c.id),
    'storage', jsonb_build_object('bytes', CASE WHEN i.scanned_at IS NOT NULL THEN
      (SELECT coalesce(sum(o.bytes),0) FROM exo_ops_private.storage_objects o WHERE o.clinic_id = c.id)
      ELSE i.confirmed_bytes END,
      'reserved', (SELECT coalesce(sum(s.bytes),0) FROM exo_ops_private.storage_reservations s WHERE s.clinic_id = c.id),
      'objects', (SELECT count(*) FROM exo_ops_private.storage_objects o WHERE o.clinic_id = c.id),
      'unlinked', i.unlinked_count, 'scanned_at', i.scanned_at, 'scanning', i.scan_id IS NOT NULL)
  )
  FROM public.exo_clinics c
  JOIN auth.users u ON u.id = c.owner_id
  LEFT JOIN public.exo_clinic_billing b ON b.clinic_id = c.id
  LEFT JOIN exo_ops_private.clinic_rules r ON r.clinic_id = c.id
  LEFT JOIN exo_ops_private.storage_inventory i ON i.clinic_id = c.id
  WHERE c.id = p_id;
$$;

CREATE FUNCTION public.exo_ops_dispatch(p_subject text,p_email text,p_action text,p_data jsonb DEFAULT '{}')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE staff_role text;
DECLARE clinic uuid := nullif(p_data->>'clinic_id','')::uuid;
DECLARE target_user uuid := nullif(p_data->>'user_id','')::uuid;
DECLARE target_record uuid := coalesce(clinic,target_user);
DECLARE page integer := greatest(0,least(10000,coalesce((p_data->>'page')::integer,0)));
DECLARE q text := lower(coalesce(p_data->>'q',''));
DECLARE reason text := trim(coalesce(p_data->>'reason',''));
DECLARE operation text;
DECLARE before_state jsonb;
DECLARE after_state jsonb;
DECLARE output jsonb;
DECLARE change_request exo_ops_private.requests%ROWTYPE;
DECLARE current_benefit exo_ops_private.benefits%ROWTYPE;
DECLARE new_benefit uuid;
DECLARE duration integer;
BEGIN
  SELECT role INTO staff_role FROM exo_ops_private.staff
    WHERE subject = p_subject AND email = lower(p_email) AND active FOR SHARE;
  IF staff_role IS NULL THEN RETURN jsonb_build_object('denied',true); END IF;

  IF p_action = 'identity' THEN
    RETURN jsonb_build_object('email',lower(p_email),'role',staff_role);
  ELSIF p_action = 'dashboard' THEN
    RETURN jsonb_build_object(
      'clinics', (SELECT count(*) FROM public.exo_clinics),
      'users', (SELECT count(*) FROM auth.users),
      'new_users', (SELECT count(*) FROM auth.users WHERE created_at > now() - interval '7 days'),
      'onboarding', (SELECT count(*) FROM auth.users u WHERE NOT EXISTS (SELECT 1 FROM public.exo_clinics c WHERE c.owner_id = u.id)),
      'subscriptions', (SELECT count(*) FROM public.exo_clinic_billing WHERE status = 'active'),
      'payment_issues', (SELECT count(*) FROM public.exo_clinic_billing WHERE status IN ('past_due','unpaid')),
      'trials_ending', (SELECT count(*) FROM exo_ops_private.benefits WHERE kind = 'trial' AND revoked_at IS NULL AND ends_at BETWEEN now() AND now() + interval '7 days'),
      'courtesies', (SELECT count(*) FROM exo_ops_private.benefits WHERE kind = 'courtesy' AND revoked_at IS NULL AND (ends_at IS NULL OR ends_at > now())),
      'converted_trials', (SELECT count(DISTINCT g.clinic_id) FROM exo_ops_private.benefits g
        JOIN public.exo_clinic_billing b ON b.clinic_id = g.clinic_id
        WHERE g.kind = 'trial' AND b.status = 'active' AND b.last_invoice_status = 'paid' AND b.created_at >= g.starts_at),
      'near_storage_limit', (SELECT count(*) FROM exo_ops_private.storage_inventory i
        CROSS JOIN LATERAL (SELECT (exo_ops_private.clinic_access(i.clinic_id)->>'storage_limit')::bigint AS cap) access
        WHERE access.cap IS NOT NULL AND i.scanned_at IS NOT NULL
          AND (SELECT coalesce(sum(o.bytes),0) FROM exo_ops_private.storage_objects o WHERE o.clinic_id = i.clinic_id) >= access.cap * 0.85),
      'bytes', (SELECT coalesce(sum(bytes),0) FROM exo_ops_private.storage_objects),
      'scanned_clinics', (SELECT count(*) FROM exo_ops_private.storage_inventory WHERE scanned_at IS NOT NULL),
      'recent', (SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM (
        SELECT u.id,u.email,u.created_at FROM auth.users u ORDER BY u.created_at DESC LIMIT 8
      ) x)
    );
  ELSIF p_action IN ('clinics','storage') THEN
    RETURN (SELECT coalesce(jsonb_agg(exo_ops_private.clinic_card(x.id)),'[]') FROM (
      SELECT c.id
      FROM public.exo_clinics c JOIN auth.users u ON u.id = c.owner_id
      LEFT JOIN public.exo_clinic_billing b ON b.clinic_id = c.id
      WHERE (q = '' OR strpos(lower(concat_ws(' ',c.name,c.contact_email,u.email,c.id)),q) > 0)
        AND (coalesce(p_data->>'filter','') = ''
          OR (p_data->>'filter' = 'payment' AND b.status IN ('past_due','unpaid'))
          OR (p_data->>'filter' = 'courtesy' AND exo_ops_private.clinic_access(c.id)->'benefit'->>'kind' = 'courtesy')
          OR (p_data->>'filter' = 'trial' AND exo_ops_private.clinic_access(c.id)->'benefit'->>'kind' = 'trial')
          OR (p_data->>'filter' = 'ending' AND exo_ops_private.clinic_access(c.id)->'benefit'->>'kind' = 'trial'
            AND (exo_ops_private.clinic_access(c.id)->>'valid_until')::timestamptz <= now() + interval '7 days')
          OR (p_data->>'filter' = 'subscription' AND b.status = 'active'))
      ORDER BY CASE WHEN p_action = 'storage' THEN (
        SELECT sum(o.bytes) FROM exo_ops_private.storage_objects o WHERE o.clinic_id = c.id
      ) END DESC NULLS LAST, c.created_at DESC,c.id
      LIMIT 25 OFFSET page*25
    ) x);
  ELSIF p_action = 'clinic' THEN
    output := exo_ops_private.clinic_card(clinic);
    IF output IS NULL THEN RETURN jsonb_build_object('missing',true); END IF;
    RETURN output || jsonb_build_object(
      'benefits', (SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM (
        SELECT g.id,g.kind,g.starts_at,g.ends_at,g.revoked_at,g.patient_limit,g.unique_patient_limit,g.storage_limit,g.reason FROM exo_ops_private.benefits g
        WHERE g.clinic_id = clinic ORDER BY g.starts_at DESC LIMIT 25
      ) x),
      'purchases', CASE WHEN staff_role IN ('admin','finance','audit') THEN
        (SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM (
          SELECT status,retention_status,paid_at,expires_at,extended_until FROM public.exo_on_demand_purchases
          WHERE clinic_id = clinic ORDER BY created_at DESC LIMIT 25
        ) x) ELSE '[]'::jsonb END,
      'history', (SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM (
        SELECT a.created_at,a.action,a.reason,coalesce(s.email,'Rotina programada') AS actor FROM exo_ops_private.audit_log a
        LEFT JOIN exo_ops_private.staff s ON s.subject = a.actor WHERE a.target = clinic ORDER BY a.id DESC LIMIT 25
      ) x),
      'storage_history',(SELECT coalesce(jsonb_agg(to_jsonb(h) - 'clinic_id' ORDER BY h.day),'[]')
        FROM exo_ops_private.storage_history h WHERE h.clinic_id = clinic AND h.day > current_date - 30)
    );
  ELSIF p_action = 'users' THEN
    RETURN (SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM (
      SELECT u.id,u.email,p.full_name,u.created_at,u.email_confirmed_at,u.last_sign_in_at,
        s.user_id IS NOT NULL AS suspended,
        (SELECT coalesce(jsonb_agg(jsonb_build_object('id',c.id,'name',c.name)),'[]') FROM public.exo_clinics c WHERE c.owner_id = u.id) clinics
      FROM auth.users u LEFT JOIN public.exo_profiles p ON p.user_id = u.id
      LEFT JOIN exo_ops_private.user_suspensions s ON s.user_id = u.id
      WHERE (q = '' OR strpos(lower(concat_ws(' ',u.email,p.full_name,u.id)),q) > 0)
        AND (coalesce(p_data->>'filter','') <> 'unlinked' OR NOT EXISTS (SELECT 1 FROM public.exo_clinics c WHERE c.owner_id = u.id))
      ORDER BY u.created_at DESC,u.id LIMIT 25 OFFSET page*25
    ) x);
  ELSIF p_action = 'audit' AND staff_role IN ('admin','audit') THEN
    RETURN (SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM (
      SELECT a.id,a.created_at,coalesce(s.email,'Rotina programada') actor,a.action,a.target,a.reason,a.before_state,a.after_state
      FROM exo_ops_private.audit_log a LEFT JOIN exo_ops_private.staff s ON s.subject = a.actor ORDER BY a.id DESC LIMIT 25 OFFSET page*25
    ) x);
  ELSIF p_action = 'health' AND staff_role IN ('admin','finance','audit') THEN
    RETURN jsonb_build_object(
      'webhooks',(SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM (
        SELECT event_id,event_type,status,attempts,last_error_code,created_at FROM public.exo_stripe_webhook_events
        WHERE status <> 'processed' ORDER BY created_at DESC LIMIT 25
      ) x),
      'retention',(SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM (
        SELECT c.name,p.clinic_id,p.claimed_at FROM exo_ops_private.purge_claims p JOIN public.exo_clinics c ON c.id = p.clinic_id
        ORDER BY p.claimed_at LIMIT 25
      ) x),
      'expired_uploads',(SELECT count(*) FROM exo_ops_private.storage_reservations WHERE expires_at < now())
    );
  ELSIF p_action = 'staff' AND staff_role = 'admin' THEN
    RETURN jsonb_build_object(
      'members',(SELECT coalesce(jsonb_agg(to_jsonb(s) ORDER BY s.email),'[]') FROM exo_ops_private.staff s),
      'requests',(SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM (
        SELECT r.id,r.kind,r.target,r.payload,r.reason,r.requested_by,r.created_at FROM exo_ops_private.requests r
        WHERE r.approved_by IS NULL AND r.created_at > now() - interval '24 hours' ORDER BY r.created_at DESC LIMIT 25
      ) x)
    );
  ELSIF p_action = 'plan_versions' THEN
    RETURN (SELECT coalesce(jsonb_agg(to_jsonb(v) - 'created_by'),'[]') FROM (
      SELECT * FROM exo_ops_private.plan_versions ORDER BY (status = 'published') DESC,created_at DESC LIMIT 100
    ) v);
  ELSIF p_action = 'stripe_context' AND staff_role IN ('admin','finance','audit') THEN
    RETURN coalesce((SELECT jsonb_build_object('customer', stripe_customer_id,'subscription',stripe_subscription_id,'plan',plan_key)
      FROM public.exo_clinic_billing WHERE clinic_id = clinic),'{}');
  ELSIF p_action = 'stripe_change_context' AND staff_role IN ('admin','finance') THEN
    RETURN coalesce((SELECT jsonb_build_object('customer', stripe_customer_id,'subscription',stripe_subscription_id,
      'plan',plan_key,'base_item',base_subscription_item_id,'addon_item',addon_subscription_item_id,'base_price',base_price_id,'addon_price',addon_price_id,
      'active_patients',(SELECT count(*) FROM public.exo_patients WHERE clinic_id = clinic AND status = 'active'))
      FROM public.exo_clinic_billing WHERE clinic_id = clinic),'{}');
  END IF;

  IF reason = '' OR length(reason) NOT BETWEEN 5 AND 500 THEN RETURN jsonb_build_object('invalid',true); END IF;
  IF p_action IN ('plan_stage','plan_publish') THEN
    IF staff_role <> 'admin' THEN RETURN jsonb_build_object('denied',true); END IF;
    PERFORM pg_catalog.pg_advisory_xact_lock(1048871526);
    IF p_action = 'plan_stage' THEN
      IF EXISTS (SELECT 1 FROM exo_ops_private.plan_versions
        WHERE addon_price = p_data->>'base_price' OR base_price = p_data->>'addon_price') THEN
        RETURN jsonb_build_object('conflict','price_already_registered');
      END IF;
      INSERT INTO exo_ops_private.plan_versions(plan_key,label,included,base_price,addon_price,base_amount,addon_amount,currency,created_by)
      VALUES (p_data->>'plan',p_data->>'label',(p_data->>'included')::integer,p_data->>'base_price',p_data->>'addon_price',
        (p_data->>'base_amount')::integer,(p_data->>'addon_amount')::integer,p_data->>'currency',p_subject)
      ON CONFLICT (base_price) DO NOTHING
      RETURNING id,to_jsonb(plan_versions) - 'created_by' INTO target_record,after_state;
      IF NOT FOUND THEN RETURN jsonb_build_object('conflict','price_already_registered'); END IF;
    ELSE
      target_record := (p_data->>'version_id')::uuid;
      SELECT to_jsonb(v) - 'created_by' INTO before_state FROM exo_ops_private.plan_versions v
      WHERE v.id = target_record AND v.status = 'draft' FOR UPDATE;
      IF NOT FOUND THEN RETURN jsonb_build_object('missing',true); END IF;
      UPDATE exo_ops_private.plan_versions SET status = 'superseded'
      WHERE plan_key = before_state->>'plan_key' AND status = 'published';
      UPDATE exo_ops_private.plan_versions SET status = 'published',published_at = now()
      WHERE id = target_record RETURNING to_jsonb(plan_versions) - 'created_by' INTO after_state;
    END IF;
  ELSIF p_action IN ('benefit','benefit_expire','limits','clinic_status') THEN
    IF (p_action = 'clinic_status' AND staff_role <> 'admin') OR staff_role NOT IN ('admin','finance') THEN
      RETURN jsonb_build_object('denied',true);
    END IF;
    PERFORM 1 FROM public.exo_clinics WHERE id = clinic FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('missing',true); END IF;
    before_state := exo_ops_private.clinic_access(clinic);
    IF p_action IN ('benefit','benefit_expire') THEN
      IF EXISTS (SELECT 1 FROM exo_ops_private.purge_claims WHERE clinic_id = clinic) THEN
        RETURN jsonb_build_object('conflict','retention');
      END IF;
      SELECT * INTO current_benefit FROM exo_ops_private.benefits WHERE clinic_id = clinic AND revoked_at IS NULL;
      IF p_action = 'benefit' THEN
        duration := (p_data->>'days')::integer;
        IF p_data->>'kind' IS NULL OR p_data->>'kind' NOT IN ('trial','courtesy')
          OR (duration IS NULL AND (p_data->>'kind' <> 'courtesy' OR staff_role <> 'admin'))
          OR duration NOT BETWEEN 1 AND 3650
          OR coalesce((p_data->>'patient_limit')::integer,0) NOT BETWEEN 1 AND 100000
          OR (p_data->>'unique_patient_limit' IS NOT NULL AND (p_data->>'kind' <> 'trial' OR
            (p_data->>'unique_patient_limit')::integer NOT BETWEEN (p_data->>'patient_limit')::integer AND 100000))
          OR coalesce((p_data->>'storage_limit')::bigint,0) NOT BETWEEN 1 AND 100000000000000 THEN
          RETURN jsonb_build_object('invalid',true);
        END IF;
        IF current_benefit.id IS NOT NULL AND (current_benefit.ends_at IS NULL OR current_benefit.ends_at > now())
           AND coalesce(p_data->>'replace','false') <> 'true' THEN RETURN jsonb_build_object('conflict','active_benefit'); END IF;
        UPDATE exo_ops_private.benefits SET revoked_at = now() WHERE id = current_benefit.id;
        INSERT INTO exo_ops_private.benefits(clinic_id,kind,ends_at,patient_limit,unique_patient_limit,storage_limit,granted_by,reason)
        VALUES (clinic,p_data->>'kind',now() + make_interval(days=>duration),
          (p_data->>'patient_limit')::integer,(p_data->>'unique_patient_limit')::integer,(p_data->>'storage_limit')::bigint,p_subject,reason)
        RETURNING id INTO new_benefit;
        IF p_data->>'kind' = 'trial' THEN
          INSERT INTO exo_ops_private.benefit_patients(benefit_id,patient_id)
          SELECT new_benefit,p.id FROM public.exo_patients p WHERE p.clinic_id = clinic AND p.status = 'active';
          IF current_benefit.kind = 'trial' AND current_benefit.ends_at > now() THEN
            INSERT INTO exo_ops_private.benefit_patients(benefit_id,patient_id)
            SELECT new_benefit,h.patient_id FROM exo_ops_private.benefit_patients h WHERE h.benefit_id = current_benefit.id
            ON CONFLICT DO NOTHING;
          END IF;
        END IF;
      ELSE
        IF current_benefit.id IS NULL OR current_benefit.id IS DISTINCT FROM (p_data->>'benefit_id')::uuid THEN
          RETURN jsonb_build_object('conflict','benefit_changed');
        END IF;
        UPDATE exo_ops_private.benefits SET revoked_at = now() WHERE id = current_benefit.id;
      END IF;
    ELSIF p_action = 'limits' THEN
      INSERT INTO exo_ops_private.clinic_rules AS rule(clinic_id, patient_limit, storage_limit)
      VALUES (clinic,(p_data->>'patient_limit')::integer,(p_data->>'storage_limit')::bigint)
      ON CONFLICT (clinic_id) DO UPDATE SET patient_limit = excluded.patient_limit, storage_limit = excluded.storage_limit;
    ELSE
      IF NOT (p_data ? 'suspended') THEN RETURN jsonb_build_object('invalid',true); END IF;
      INSERT INTO exo_ops_private.clinic_rules(clinic_id,suspended) VALUES (clinic,(p_data->>'suspended')::boolean)
      ON CONFLICT (clinic_id) DO UPDATE SET suspended = excluded.suspended;
    END IF;
    after_state := exo_ops_private.clinic_access(clinic);
  ELSIF p_action IN ('recovery','revocation','user_status') THEN
    IF staff_role NOT IN ('admin','support') OR (p_action = 'user_status' AND staff_role <> 'admin') THEN
      RETURN jsonb_build_object('denied',true);
    END IF;
    SELECT jsonb_build_object('email',u.email,'confirmed',u.email_confirmed_at IS NOT NULL)
    INTO output FROM auth.users u WHERE u.id = target_user FOR UPDATE;
    IF output IS NULL THEN RETURN jsonb_build_object('missing',true); END IF;
    IF p_action = 'recovery' THEN
      IF EXISTS (SELECT 1 FROM exo_ops_private.audit_log a WHERE a.target = target_user AND a.action = 'recovery'
        AND a.created_at > now() - interval '60 seconds') THEN RETURN jsonb_build_object('conflict','recovery_wait'); END IF;
      after_state := jsonb_build_object('delivery','requested');
    ELSE
      IF p_action = 'user_status' THEN
        IF (p_data->>'suspended')::boolean THEN
          INSERT INTO exo_ops_private.user_suspensions(user_id) VALUES (target_user) ON CONFLICT DO NOTHING;
        ELSE DELETE FROM exo_ops_private.user_suspensions WHERE user_id = target_user;
        END IF;
      END IF;
      DELETE FROM auth.sessions WHERE user_id = target_user;
      after_state := jsonb_build_object('sessions','revoked','suspended',p_data->'suspended');
    END IF;
  ELSIF p_action IN ('export_clinics','email_result') AND staff_role = 'admin' THEN
    after_state := jsonb_build_object('result',p_data->>'result');
  ELSIF p_action IN ('stripe_requested','stripe_result','recovery_result') THEN
    IF (p_action = 'recovery_result' AND staff_role NOT IN ('admin','support')) OR
       (p_action <> 'recovery_result' AND staff_role NOT IN ('admin','finance')) THEN RETURN jsonb_build_object('denied',true); END IF;
    IF p_action = 'stripe_requested' THEN
      PERFORM 1 FROM public.exo_clinics WHERE id = clinic FOR UPDATE;
      IF NOT FOUND THEN RETURN jsonb_build_object('missing',true); END IF;
      IF EXISTS (SELECT 1 FROM exo_ops_private.purge_claims WHERE clinic_id = clinic) THEN
        RETURN jsonb_build_object('conflict','retention');
      END IF;
      INSERT INTO exo_ops_private.stripe_mutations AS claim(clinic_id,request_id) VALUES(clinic,(p_data->>'request_id')::uuid)
      ON CONFLICT(clinic_id) DO UPDATE SET request_id = excluded.request_id,claimed_at = excluded.claimed_at
      WHERE claim.request_id = excluded.request_id OR claim.claimed_at < now() - interval '5 minutes';
      IF NOT FOUND THEN RETURN jsonb_build_object('conflict','stripe_pending'); END IF;
    END IF;
    after_state := jsonb_build_object('result',p_data->>'result','plan',p_data->>'plan','request_id',p_data->>'request_id');
  ELSIF p_action IN ('request_change','approve_change') AND staff_role = 'admin' THEN
    -- Serialize staff approvals and prevent concurrent removal of the final operator.
    PERFORM pg_catalog.pg_advisory_xact_lock(1048871525);
    IF p_action = 'request_change' THEN
      operation := p_data->>'kind';
      IF operation IS NULL OR operation NOT IN ('owner','staff','email') THEN RETURN jsonb_build_object('invalid',true); END IF;
      IF operation = 'owner' AND (clinic IS NULL OR target_user IS NULL) THEN RETURN jsonb_build_object('invalid',true); END IF;
      IF operation = 'email' AND (target_user IS NULL OR coalesce(p_data->>'new_email','') !~ '^[^@[:space:]]+@[^@[:space:]]+$') THEN
        RETURN jsonb_build_object('invalid',true);
      END IF;
      IF operation = 'staff' AND (coalesce(p_data->>'subject','') = '' OR
        coalesce(p_data->>'email','') !~ '^[^@[:space:]]+@[^@[:space:]]+$' OR
        coalesce(p_data->>'role','') NOT IN ('admin','finance','support','audit')) THEN RETURN jsonb_build_object('invalid',true); END IF;
      INSERT INTO exo_ops_private.requests(kind,target,payload,reason,requested_by)
      VALUES (operation,target_record,p_data - 'reason',reason,p_subject) RETURNING * INTO change_request;
      after_state := jsonb_build_object('request_id',change_request.id,'kind',operation);
    ELSE
      SELECT * INTO change_request FROM exo_ops_private.requests
      WHERE id = (p_data->>'request_id')::uuid AND approved_by IS NULL AND created_at > now() - interval '24 hours' FOR UPDATE;
      IF NOT FOUND THEN RETURN jsonb_build_object('missing',true); END IF;
      IF change_request.requested_by = p_subject THEN RETURN jsonb_build_object('conflict','different_approver'); END IF;
      target_record := change_request.target;
      IF change_request.kind = 'staff' THEN
        IF change_request.payload->>'subject' IN (p_subject,change_request.requested_by) THEN
          RETURN jsonb_build_object('conflict','self_service_role');
        END IF;
        INSERT INTO exo_ops_private.staff(subject,email,role,active)
        VALUES (change_request.payload->>'subject',lower(change_request.payload->>'email'),change_request.payload->>'role',
          coalesce((change_request.payload->>'active')::boolean,true))
        ON CONFLICT (subject) DO UPDATE SET email = excluded.email,role = excluded.role,active = excluded.active;
        IF NOT EXISTS (SELECT 1 FROM exo_ops_private.staff WHERE role = 'admin' AND active) THEN
          RAISE EXCEPTION 'exo_last_admin';
        END IF;
      ELSIF change_request.kind = 'owner' THEN
        SELECT jsonb_build_object('owner_id',owner_id) INTO before_state FROM public.exo_clinics WHERE id = target_record FOR UPDATE;
        UPDATE public.exo_clinics SET owner_id = (change_request.payload->>'user_id')::uuid,updated_at = now()
        WHERE id = target_record
          AND EXISTS (SELECT 1 FROM auth.users
            WHERE id = (change_request.payload->>'user_id')::uuid AND email_confirmed_at IS NOT NULL);
        IF NOT FOUND THEN RETURN jsonb_build_object('invalid',true); END IF;
      ELSE
        -- Auth changes use the provider's Admin API. The API receives this approval only once.
        DELETE FROM auth.sessions WHERE user_id = target_record;
        output := jsonb_build_object('user_id',target_record,'new_email',lower(change_request.payload->>'new_email'));
      END IF;
      UPDATE exo_ops_private.requests SET approved_by = p_subject WHERE id = change_request.id;
      after_state := jsonb_build_object('request_id',change_request.id,'kind',change_request.kind,'payload',change_request.payload);
    END IF;
  ELSE
    RETURN jsonb_build_object('denied',true);
  END IF;

  INSERT INTO exo_ops_private.audit_log(actor,action,target,reason,before_state,after_state)
  VALUES(p_subject,p_action,target_record,reason,before_state,after_state);
  RETURN jsonb_build_object('ok',true,'data',output);
END;
$$;
REVOKE ALL ON FUNCTION public.exo_ops_dispatch(text,text,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.exo_ops_dispatch(text,text,text,jsonb) TO service_role;

CREATE FUNCTION public.exo_billing_plan_version(p_plan text,p_base_price text DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT to_jsonb(v) - 'created_by' FROM exo_ops_private.plan_versions v
  WHERE (p_base_price IS NOT NULL AND v.base_price = p_base_price AND v.status IN ('published','superseded'))
     OR (p_base_price IS NULL AND v.plan_key = p_plan AND v.status = 'published')
  LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.exo_billing_plan_version(text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.exo_billing_plan_version(text,text) TO service_role;

CREATE FUNCTION public.exo_billing_catalog()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('key',v.plan_key,'label',v.label,'included',v.included,
    'base_amount',v.base_amount,'addon_amount',v.addon_amount,'currency',v.currency)),'[]')
  FROM exo_ops_private.plan_versions v WHERE v.status = 'published';
$$;
REVOKE ALL ON FUNCTION public.exo_billing_catalog() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.exo_billing_catalog() TO authenticated;

CREATE FUNCTION public.exo_ops_inventory(p_subject text,p_email text,p_clinic uuid,p_action text,p_data jsonb DEFAULT '{}')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE scan exo_ops_private.storage_inventory%ROWTYPE;
DECLARE previous_cursor text := nullif(p_data->>'cursor','');
DECLARE next_cursor text := nullif(p_data->>'next_cursor','');
DECLARE item jsonb;
DECLARE finished_at timestamptz := clock_timestamp();
BEGIN
  IF p_subject IS NOT NULL AND NOT EXISTS (SELECT 1 FROM exo_ops_private.staff
    WHERE subject = p_subject AND email = lower(p_email) AND active AND role IN ('admin','finance')) THEN
    RETURN jsonb_build_object('denied',true);
  END IF;
  PERFORM 1 FROM public.exo_clinics WHERE id = p_clinic FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('missing',true); END IF;
  IF p_action = 'status' THEN
    INSERT INTO exo_ops_private.storage_inventory AS inventory(clinic_id,scan_id,started_at,cursor)
    VALUES (p_clinic,gen_random_uuid(),clock_timestamp(),NULL)
    ON CONFLICT (clinic_id) DO UPDATE SET scan_id = excluded.scan_id,started_at = excluded.started_at,cursor = NULL
    WHERE inventory.scan_id IS NULL OR inventory.started_at < now() - interval '1 day';
    SELECT * INTO scan FROM exo_ops_private.storage_inventory WHERE clinic_id = p_clinic;
    RETURN jsonb_build_object('scan_id',scan.scan_id,'cursor',scan.cursor,'read_at',clock_timestamp());
  END IF;
  IF p_action <> 'page' OR jsonb_typeof(p_data->'objects') IS DISTINCT FROM 'array'
    OR jsonb_array_length(p_data->'objects') > 500 THEN RETURN jsonb_build_object('invalid',true); END IF;
  SELECT * INTO scan FROM exo_ops_private.storage_inventory WHERE clinic_id = p_clinic;
  IF scan.scan_id IS NULL OR scan.scan_id IS DISTINCT FROM (p_data->>'scan_id')::uuid
    OR scan.cursor IS DISTINCT FROM previous_cursor THEN RETURN jsonb_build_object('conflict','inventory_changed'); END IF;
  IF (p_data->>'read_at')::timestamptz NOT BETWEEN scan.started_at AND finished_at THEN RETURN jsonb_build_object('invalid',true); END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(p_data->'objects') LOOP
    IF split_part(item->>'key','/',1) IS DISTINCT FROM p_clinic::text THEN
      RAISE EXCEPTION 'exo_inventory_wrong_clinic';
    END IF;
    INSERT INTO exo_ops_private.storage_objects AS o(clinic_id,object_key,bytes,etag,verified_at)
    VALUES (p_clinic,item->>'key',(item->>'size')::bigint,item->>'etag',(p_data->>'read_at')::timestamptz)
    ON CONFLICT(object_key) DO UPDATE SET bytes = excluded.bytes,etag = excluded.etag,verified_at = excluded.verified_at
    WHERE o.clinic_id = p_clinic AND o.verified_at <= excluded.verified_at;
  END LOOP;
  IF next_cursor IS NOT NULL THEN
    IF next_cursor = previous_cursor THEN RAISE EXCEPTION 'exo_inventory_cursor_stalled'; END IF;
    UPDATE exo_ops_private.storage_inventory SET cursor = next_cursor WHERE clinic_id = p_clinic;
    RETURN jsonb_build_object('done',false);
  END IF;
  DELETE FROM exo_ops_private.storage_objects WHERE clinic_id = p_clinic AND verified_at < scan.started_at;
  UPDATE exo_ops_private.storage_inventory SET scanned_at = finished_at,scan_id = NULL,started_at = NULL,cursor = NULL,
    confirmed_bytes = (SELECT coalesce(sum(o.bytes),0) FROM exo_ops_private.storage_objects o WHERE o.clinic_id = p_clinic),
    object_count = (SELECT count(*) FROM exo_ops_private.storage_objects o WHERE o.clinic_id = p_clinic),
    unlinked_count = (SELECT count(*) FROM exo_ops_private.storage_objects o WHERE o.clinic_id = p_clinic AND NOT EXISTS
      (SELECT 1 FROM public.exo_case_assets a WHERE a.clinic_id = p_clinic AND a.object_path = o.object_key AND a.storage_provider = 'r2'))
  WHERE clinic_id = p_clinic;
  INSERT INTO exo_ops_private.storage_history(clinic_id,day,bytes)
  SELECT p_clinic,(finished_at AT TIME ZONE 'America/Sao_Paulo')::date,confirmed_bytes
  FROM exo_ops_private.storage_inventory WHERE clinic_id = p_clinic
  ON CONFLICT (clinic_id,day) DO UPDATE SET bytes = excluded.bytes;
  INSERT INTO exo_ops_private.audit_log(actor,action,target,after_state)
  VALUES (p_subject,'storage_reconciled',p_clinic,jsonb_build_object('scan_id',scan.scan_id));
  RETURN jsonb_build_object('done',true,'scanned_at',finished_at);
END;
$$;
REVOKE ALL ON FUNCTION public.exo_ops_inventory(text,text,uuid,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.exo_ops_inventory(text,text,uuid,text,jsonb) TO service_role;

CREATE FUNCTION public.exo_ops_inventory_queue()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT coalesce(jsonb_agg(x.id),'[]') FROM (
    SELECT c.id FROM public.exo_clinics c LEFT JOIN exo_ops_private.storage_inventory i ON i.clinic_id = c.id
    WHERE i.scanned_at IS NULL OR i.scanned_at < now() - interval '24 hours' OR i.scan_id IS NOT NULL
    ORDER BY i.scanned_at ASC NULLS FIRST,(i.scan_id IS NULL),c.id LIMIT 8
  ) x;
$$;
REVOKE ALL ON FUNCTION public.exo_ops_inventory_queue() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.exo_ops_inventory_queue() TO service_role;

-- Only the authorized R2 Worker can change reservations and confirmed byte counts.
CREATE FUNCTION public.exo_r2_account(p_secret text,p_action text,p_clinic uuid,p_case uuid,p_key text,p_data jsonb DEFAULT '{}')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE expected text;
DECLARE reservation exo_ops_private.storage_reservations%ROWTYPE;
DECLARE capacity bigint;
DECLARE occupied bigint;
DECLARE requested bigint;
BEGIN
  SELECT decrypted_secret INTO expected FROM vault.decrypted_secrets WHERE name = 'exo_r2_accounting_secret' LIMIT 1;
  IF expected IS NULL OR p_secret IS DISTINCT FROM expected THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'exo_r2_unauthorized';
  END IF;
  IF p_action = 'expired' THEN
    RETURN (SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM (
      SELECT s.clinic_id, split_part(s.object_key,'/',2)::uuid AS case_id, s.object_key, s.id, s.upload_id, s.state
      FROM exo_ops_private.storage_reservations s WHERE s.expires_at < now() ORDER BY s.expires_at LIMIT 20
    ) x);
  END IF;
  IF NOT coalesce(p_key ~ ('^' || p_clinic::text || '/' || p_case::text || '/[A-Za-z0-9_.-]{1,120}$'),false) THEN
    RETURN jsonb_build_object('invalid',true);
  END IF;
  PERFORM 1 FROM public.exo_clinics WHERE id = p_clinic FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('missing',true); END IF;
  IF p_action IN ('reserve','part','complete') AND NOT EXISTS (
    SELECT 1 FROM public.exo_cases c WHERE c.id = p_case AND c.clinic_id = p_clinic
      AND exo_ops_private.patient_access(p_clinic,c.patient_id)
  ) THEN RETURN jsonb_build_object('conflict','access_expired'); END IF;
  IF p_action = 'reserve' THEN
    requested := (p_data->>'bytes')::bigint;
    IF requested IS NULL OR requested < 1 OR requested > 17179869184
      OR NOT EXISTS (SELECT 1 FROM public.exo_cases WHERE clinic_id = p_clinic AND id = p_case) THEN
      RETURN jsonb_build_object('invalid',true);
    END IF;
    IF EXISTS (SELECT 1 FROM exo_ops_private.purge_claims WHERE clinic_id = p_clinic) THEN
      RETURN jsonb_build_object('conflict','retention');
    END IF;
    capacity := (exo_ops_private.clinic_access(p_clinic)->>'storage_limit')::bigint;
    IF capacity IS NOT NULL THEN
      IF NOT EXISTS (SELECT 1 FROM exo_ops_private.storage_inventory WHERE clinic_id = p_clinic AND scanned_at IS NOT NULL) THEN
        RETURN jsonb_build_object('conflict','inventory_required');
      END IF;
      occupied := (SELECT coalesce(sum(bytes),0) FROM exo_ops_private.storage_objects WHERE clinic_id = p_clinic)
        + (SELECT coalesce(sum(bytes),0) FROM exo_ops_private.storage_reservations WHERE clinic_id = p_clinic);
      IF occupied + requested > capacity THEN RETURN jsonb_build_object('conflict','storage_limit'); END IF;
    END IF;
    INSERT INTO exo_ops_private.storage_reservations(clinic_id,object_key,bytes)
      VALUES(p_clinic,p_key,requested)
      ON CONFLICT(object_key) DO NOTHING RETURNING * INTO reservation;
    IF reservation.id IS NULL THEN RETURN jsonb_build_object('conflict','upload_in_progress'); END IF;
    RETURN jsonb_build_object('id',reservation.id,'bytes',reservation.bytes);
  END IF;
  SELECT * INTO reservation FROM exo_ops_private.storage_reservations WHERE clinic_id = p_clinic AND object_key = p_key;
  IF NOT FOUND OR (p_data ? 'id' AND reservation.id IS DISTINCT FROM (p_data->>'id')::uuid) THEN
    RETURN jsonb_build_object('missing',true);
  END IF;
  IF p_action IN ('part','complete','abort') AND (
    reservation.upload_id IS NULL OR reservation.upload_id IS DISTINCT FROM p_data->>'upload_id'
    OR reservation.state <> 'open' OR reservation.expires_at <= now()) THEN
    RETURN jsonb_build_object('conflict','upload_unavailable');
  END IF;
  IF p_action = 'bind' AND reservation.state = 'open' AND reservation.upload_id IS NULL
    AND length(coalesce(p_data->>'upload_id','')) BETWEEN 1 AND 1024 THEN
    UPDATE exo_ops_private.storage_reservations SET upload_id = p_data->>'upload_id' WHERE id = reservation.id;
  ELSIF p_action = 'complete' THEN
    UPDATE exo_ops_private.storage_reservations SET state = 'completing' WHERE id = reservation.id;
  ELSIF p_action = 'abort' THEN
    UPDATE exo_ops_private.storage_reservations SET state = 'aborting' WHERE id = reservation.id;
  ELSIF p_action = 'reopen' AND reservation.state IN ('completing','aborting') THEN
    UPDATE exo_ops_private.storage_reservations SET state = 'open' WHERE id = reservation.id;
  ELSIF p_action = 'confirm' AND reservation.state = 'completing' THEN
    requested := (p_data->>'bytes')::bigint;
    IF requested IS DISTINCT FROM reservation.bytes THEN RAISE EXCEPTION 'exo_storage_size_mismatch'; END IF;
    INSERT INTO exo_ops_private.storage_objects(clinic_id,object_key,bytes,etag,verified_at)
      VALUES(p_clinic,p_key,requested,p_data->>'etag',clock_timestamp())
      ON CONFLICT(object_key) DO UPDATE SET bytes = excluded.bytes,etag = excluded.etag,verified_at = excluded.verified_at;
    DELETE FROM exo_ops_private.storage_reservations WHERE id = reservation.id;
  ELSIF p_action = 'release' AND (reservation.state = 'aborting'
    OR (reservation.state = 'open' AND reservation.upload_id IS NULL) OR reservation.expires_at <= now()) THEN
    DELETE FROM exo_ops_private.storage_reservations WHERE id = reservation.id;
  ELSIF p_action <> 'part' THEN
    RETURN jsonb_build_object('conflict','upload_state');
  END IF;
  RETURN jsonb_build_object('id',reservation.id,'bytes',reservation.bytes);
END;
$$;
REVOKE ALL ON FUNCTION public.exo_r2_account(text,text,uuid,uuid,text,jsonb) FROM PUBLIC,authenticated;
GRANT EXECUTE ON FUNCTION public.exo_r2_account(text,text,uuid,uuid,text,jsonb) TO anon;
