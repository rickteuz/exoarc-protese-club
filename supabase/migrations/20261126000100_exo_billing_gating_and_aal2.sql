-- Enforce AAL2 MFA on billing tables and enforce billing access on clinical writes.
DO $migration$
DECLARE
  table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'exo_clinic_billing',
    'exo_on_demand_purchases'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('DROP POLICY IF EXISTS exo_require_aal2 ON public.%I', table_name);
    EXECUTE format(
      'CREATE POLICY exo_require_aal2 ON public.%I AS RESTRICTIVE FOR ALL TO authenticated USING ((SELECT auth.jwt() ->> ''aal'') = ''aal2'') WITH CHECK ((SELECT auth.jwt() ->> ''aal'') = ''aal2'')',
      table_name
    );
    EXECUTE format('REVOKE DELETE ON TABLE public.%I FROM authenticated', table_name);
  END LOOP;
END;
$migration$;

CREATE OR REPLACE FUNCTION public.exo_has_patient_billing_access(
  p_clinic_id uuid,
  p_patient_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT (
    auth.role() = 'service_role'
    OR EXISTS (
      SELECT 1
      FROM public.exo_clinics c
      WHERE c.id = p_clinic_id
        AND c.owner_id = (SELECT auth.uid())
    )
  )
  AND (
    EXISTS (
      SELECT 1
      FROM public.exo_clinic_billing b
      WHERE b.clinic_id = p_clinic_id
        AND (
          b.status IN ('active', 'trialing')
          OR (b.status = 'past_due' AND b.current_period_end > now())
        )
    )
    OR EXISTS (
      SELECT 1
      FROM public.exo_on_demand_purchases p
      WHERE p.clinic_id = p_clinic_id
        AND p.patient_id = p_patient_id
        AND p.status = 'paid'
        AND (
          p.retention_status = 'active'
          OR coalesce(p.extended_until, p.expires_at) > now()
        )
    )
  );
$$;

REVOKE ALL ON FUNCTION public.exo_has_patient_billing_access(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.exo_has_patient_billing_access(uuid, uuid) TO authenticated, service_role;

DROP POLICY IF EXISTS exo_cases_require_billing_insert ON public.exo_cases;
CREATE POLICY exo_cases_require_billing_insert
  ON public.exo_cases
  AS RESTRICTIVE
  FOR INSERT
  TO authenticated
  WITH CHECK (public.exo_has_patient_billing_access(clinic_id, patient_id));

DROP POLICY IF EXISTS exo_cases_require_billing_update ON public.exo_cases;
CREATE POLICY exo_cases_require_billing_update
  ON public.exo_cases
  AS RESTRICTIVE
  FOR UPDATE
  TO authenticated
  USING (public.exo_has_patient_billing_access(clinic_id, patient_id))
  WITH CHECK (public.exo_has_patient_billing_access(clinic_id, patient_id));

DROP POLICY IF EXISTS exo_case_assets_require_billing_insert ON public.exo_case_assets;
CREATE POLICY exo_case_assets_require_billing_insert
  ON public.exo_case_assets
  AS RESTRICTIVE
  FOR INSERT
  TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.exo_cases c
      WHERE c.id = case_id
        AND c.clinic_id = clinic_id
        AND public.exo_has_patient_billing_access(c.clinic_id, c.patient_id)
    )
  );

DROP POLICY IF EXISTS exo_case_assets_require_billing_update ON public.exo_case_assets;
CREATE POLICY exo_case_assets_require_billing_update
  ON public.exo_case_assets
  AS RESTRICTIVE
  FOR UPDATE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.exo_cases c
      WHERE c.id = case_id
        AND c.clinic_id = clinic_id
        AND public.exo_has_patient_billing_access(c.clinic_id, c.patient_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.exo_cases c
      WHERE c.id = case_id
        AND c.clinic_id = clinic_id
        AND public.exo_has_patient_billing_access(c.clinic_id, c.patient_id)
    )
  );
