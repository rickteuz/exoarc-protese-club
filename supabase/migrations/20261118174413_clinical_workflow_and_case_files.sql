ALTER TABLE public.exo_case_assets
  DROP CONSTRAINT IF EXISTS exo_case_assets_asset_type_check;

ALTER TABLE public.exo_case_assets
  ADD CONSTRAINT exo_case_assets_asset_type_check
  CHECK (asset_type IN ('stl', 'dicom', 'report', 'other'));

CREATE TABLE public.exo_patient_clinical_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES public.exo_clinics(id) ON DELETE RESTRICT,
  patient_id uuid NOT NULL,
  medical_history text NOT NULL DEFAULT '' CHECK (length(medical_history) <= 8000),
  allergies text NOT NULL DEFAULT '' CHECK (length(allergies) <= 4000),
  medications text NOT NULL DEFAULT '' CHECK (length(medications) <= 4000),
  clinical_notes text NOT NULL DEFAULT '' CHECK (length(clinical_notes) <= 8000),
  consent_status text NOT NULL DEFAULT 'pending'
    CHECK (consent_status IN ('pending', 'recorded', 'declined', 'withdrawn')),
  consent_recorded_at timestamptz,
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (patient_id),
  FOREIGN KEY (patient_id, clinic_id)
    REFERENCES public.exo_patients(id, clinic_id) ON DELETE RESTRICT,
  CHECK (consent_status <> 'recorded' OR consent_recorded_at IS NOT NULL)
);

CREATE INDEX exo_patient_clinical_records_clinic_idx
  ON public.exo_patient_clinical_records(clinic_id, patient_id);

ALTER TABLE public.exo_patient_clinical_records ENABLE ROW LEVEL SECURITY;

CREATE POLICY exo_patient_clinical_records_select_owner
  ON public.exo_patient_clinical_records FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.exo_clinics c
    WHERE c.id = clinic_id AND c.owner_id = (SELECT auth.uid())
  ));
CREATE POLICY exo_patient_clinical_records_insert_owner
  ON public.exo_patient_clinical_records FOR INSERT TO authenticated
  WITH CHECK (
    updated_by = (SELECT auth.uid()) AND EXISTS (
      SELECT 1 FROM public.exo_clinics c
      WHERE c.id = clinic_id AND c.owner_id = (SELECT auth.uid())
    )
  );
CREATE POLICY exo_patient_clinical_records_update_owner
  ON public.exo_patient_clinical_records FOR UPDATE TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.exo_clinics c
    WHERE c.id = clinic_id AND c.owner_id = (SELECT auth.uid())
  ))
  WITH CHECK (
    updated_by = (SELECT auth.uid()) AND EXISTS (
      SELECT 1 FROM public.exo_clinics c
      WHERE c.id = clinic_id AND c.owner_id = (SELECT auth.uid())
    )
  );
GRANT SELECT, INSERT, UPDATE ON public.exo_patient_clinical_records TO authenticated;
REVOKE ALL ON public.exo_patient_clinical_records FROM anon;

CREATE TABLE public.exo_case_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES public.exo_clinics(id) ON DELETE RESTRICT,
  case_id uuid NOT NULL,
  event_type text NOT NULL CHECK (event_type IN ('case_created', 'status_changed', 'note')),
  title text NOT NULL CHECK (length(trim(title)) BETWEEN 2 AND 120),
  details text NOT NULL DEFAULT '' CHECK (length(details) <= 2000),
  from_status text CHECK (from_status IS NULL OR from_status IN ('draft', 'planning', 'review', 'completed', 'archived')),
  to_status text CHECK (to_status IS NULL OR to_status IN ('draft', 'planning', 'review', 'completed', 'archived')),
  actor_id uuid REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (case_id, clinic_id)
    REFERENCES public.exo_cases(id, clinic_id) ON DELETE CASCADE
);

CREATE INDEX exo_case_events_case_created_idx
  ON public.exo_case_events(case_id, created_at DESC);

ALTER TABLE public.exo_case_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY exo_case_events_select_owner
  ON public.exo_case_events FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.exo_clinics c
    WHERE c.id = clinic_id AND c.owner_id = (SELECT auth.uid())
  ));
CREATE POLICY exo_case_events_insert_owner
  ON public.exo_case_events FOR INSERT TO authenticated
  WITH CHECK (
    actor_id = (SELECT auth.uid()) AND event_type = 'note' AND EXISTS (
      SELECT 1 FROM public.exo_clinics c
      WHERE c.id = clinic_id AND c.owner_id = (SELECT auth.uid())
    )
  );
GRANT SELECT, INSERT ON public.exo_case_events TO authenticated;
REVOKE ALL ON public.exo_case_events FROM anon;

CREATE OR REPLACE FUNCTION public.exo_record_case_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.exo_case_events
      (clinic_id, case_id, event_type, title, to_status, actor_id)
    VALUES
      (NEW.clinic_id, NEW.id, 'case_created', 'Caso criado', NEW.status, auth.uid());
  ELSIF OLD.status IS DISTINCT FROM NEW.status THEN
    INSERT INTO public.exo_case_events
      (clinic_id, case_id, event_type, title, from_status, to_status, actor_id)
    VALUES
      (NEW.clinic_id, NEW.id, 'status_changed', 'Etapa atualizada', OLD.status, NEW.status, auth.uid());
  END IF;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.exo_record_case_event() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER exo_cases_log_created
  AFTER INSERT ON public.exo_cases
  FOR EACH ROW EXECUTE FUNCTION public.exo_record_case_event();
CREATE TRIGGER exo_cases_log_status
  AFTER UPDATE OF status ON public.exo_cases
  FOR EACH ROW EXECUTE FUNCTION public.exo_record_case_event();

CREATE TABLE public.exo_follow_ups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES public.exo_clinics(id) ON DELETE RESTRICT,
  patient_id uuid NOT NULL,
  title text NOT NULL CHECK (length(trim(title)) BETWEEN 2 AND 160),
  due_at timestamptz NOT NULL,
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 2000),
  status text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'completed', 'canceled')),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (patient_id, clinic_id)
    REFERENCES public.exo_patients(id, clinic_id) ON DELETE RESTRICT
);

CREATE INDEX exo_follow_ups_clinic_due_idx
  ON public.exo_follow_ups(clinic_id, due_at) WHERE status = 'planned';
CREATE INDEX exo_follow_ups_patient_due_idx
  ON public.exo_follow_ups(patient_id, due_at DESC);

ALTER TABLE public.exo_follow_ups ENABLE ROW LEVEL SECURITY;
CREATE POLICY exo_follow_ups_select_owner
  ON public.exo_follow_ups FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.exo_clinics c
    WHERE c.id = clinic_id AND c.owner_id = (SELECT auth.uid())
  ));
CREATE POLICY exo_follow_ups_insert_owner
  ON public.exo_follow_ups FOR INSERT TO authenticated
  WITH CHECK (
    created_by = (SELECT auth.uid()) AND EXISTS (
      SELECT 1 FROM public.exo_clinics c
      WHERE c.id = clinic_id AND c.owner_id = (SELECT auth.uid())
    )
  );
CREATE POLICY exo_follow_ups_update_owner
  ON public.exo_follow_ups FOR UPDATE TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.exo_clinics c
    WHERE c.id = clinic_id AND c.owner_id = (SELECT auth.uid())
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.exo_clinics c
    WHERE c.id = clinic_id AND c.owner_id = (SELECT auth.uid())
  ));
GRANT SELECT, INSERT, UPDATE ON public.exo_follow_ups TO authenticated;
REVOKE ALL ON public.exo_follow_ups FROM anon;

UPDATE storage.buckets
SET file_size_limit = 52428800,
    allowed_mime_types = ARRAY[
      'application/dicom', 'application/octet-stream', 'application/pdf',
      'application/sla', 'image/jpeg', 'image/png', 'image/webp', 'model/stl'
    ]
WHERE id = 'exo-case-files';

DROP POLICY IF EXISTS exo_case_files_select ON storage.objects;
DROP POLICY IF EXISTS exo_case_files_insert ON storage.objects;
DROP POLICY IF EXISTS exo_case_files_delete ON storage.objects;

CREATE POLICY exo_case_files_select
  ON storage.objects FOR SELECT TO authenticated
  USING (
    storage.objects.bucket_id = 'exo-case-files'
    AND EXISTS (
      SELECT 1 FROM public.exo_cases c
      JOIN public.exo_clinics cl ON cl.id = c.clinic_id
      WHERE c.id::text = (storage.foldername(storage.objects.name))[2]
        AND cl.id::text = (storage.foldername(storage.objects.name))[1]
        AND cl.owner_id = (SELECT auth.uid())
    )
  );
CREATE POLICY exo_case_files_insert
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    storage.objects.bucket_id = 'exo-case-files'
    AND lower(storage.objects.name) !~ '\.r3d$'
    AND EXISTS (
      SELECT 1 FROM public.exo_cases c
      JOIN public.exo_clinics cl ON cl.id = c.clinic_id
      WHERE c.id::text = (storage.foldername(storage.objects.name))[2]
        AND cl.id::text = (storage.foldername(storage.objects.name))[1]
        AND cl.owner_id = (SELECT auth.uid())
    )
  );
CREATE POLICY exo_case_files_delete
  ON storage.objects FOR DELETE TO authenticated
  USING (
    storage.objects.bucket_id = 'exo-case-files'
    AND EXISTS (
      SELECT 1 FROM public.exo_cases c
      JOIN public.exo_clinics cl ON cl.id = c.clinic_id
      WHERE c.id::text = (storage.foldername(storage.objects.name))[2]
        AND cl.id::text = (storage.foldername(storage.objects.name))[1]
        AND cl.owner_id = (SELECT auth.uid())
    )
  );
