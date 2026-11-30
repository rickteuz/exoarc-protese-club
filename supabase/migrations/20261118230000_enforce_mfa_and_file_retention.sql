-- Require a verified Supabase MFA factor for every authenticated clinical-data operation.
-- Policies are restrictive so existing ownership policies remain in force and are ANDed.
DO $migration$
DECLARE
  table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'exo_profiles',
    'exo_clinics',
    'exo_patients',
    'exo_cases',
    'exo_case_assets',
    'exo_patient_clinical_records',
    'exo_case_events',
    'exo_follow_ups',
    'exo_appointments'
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

-- Case files are retained by default. File removal must be a separate, explicit workflow.
ALTER TABLE public.exo_case_assets
  ADD COLUMN IF NOT EXISTS storage_status text NOT NULL DEFAULT 'available';
ALTER TABLE public.exo_case_assets
  DROP CONSTRAINT IF EXISTS exo_case_assets_storage_status_check;
ALTER TABLE public.exo_case_assets
  ADD CONSTRAINT exo_case_assets_storage_status_check
  CHECK (storage_status IN ('pending', 'available'));

DROP POLICY IF EXISTS exo_case_assets_delete_clinic ON public.exo_case_assets;
REVOKE DELETE ON TABLE public.exo_case_assets FROM authenticated;

DROP POLICY IF EXISTS exo_case_files_delete ON storage.objects;
REVOKE DELETE ON TABLE storage.objects FROM authenticated;

DROP POLICY IF EXISTS exo_case_files_require_aal2 ON storage.objects;
CREATE POLICY exo_case_files_require_aal2
  ON storage.objects AS RESTRICTIVE FOR ALL TO authenticated
  USING (bucket_id <> 'exo-case-files' OR (SELECT auth.jwt() ->> 'aal') = 'aal2')
  WITH CHECK (bucket_id <> 'exo-case-files' OR (SELECT auth.jwt() ->> 'aal') = 'aal2');
