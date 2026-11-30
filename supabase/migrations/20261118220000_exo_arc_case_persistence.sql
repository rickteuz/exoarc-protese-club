ALTER TABLE public.exo_cases
  ADD COLUMN IF NOT EXISTS exo_arc_state jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS exo_arc_saved_at timestamptz;

ALTER TABLE public.exo_cases
  DROP CONSTRAINT IF EXISTS exo_cases_exo_arc_state_object_check;

ALTER TABLE public.exo_cases
  ADD CONSTRAINT exo_cases_exo_arc_state_object_check
    CHECK (jsonb_typeof(exo_arc_state) = 'object');

ALTER TABLE public.exo_case_assets
  ADD COLUMN IF NOT EXISTS storage_provider text NOT NULL DEFAULT 'supabase',
  ADD COLUMN IF NOT EXISTS file_name text;

ALTER TABLE public.exo_case_assets
  DROP CONSTRAINT IF EXISTS exo_case_assets_storage_provider_check;

ALTER TABLE public.exo_case_assets
  ADD CONSTRAINT exo_case_assets_storage_provider_check
    CHECK (storage_provider IN ('supabase', 'r2'));

CREATE INDEX IF NOT EXISTS exo_cases_exo_arc_saved_idx
  ON public.exo_cases (clinic_id, patient_id, exo_arc_saved_at DESC)
  WHERE exo_arc_saved_at IS NOT NULL;
