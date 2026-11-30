ALTER TABLE public.exo_patients
  ADD COLUMN IF NOT EXISTS preferred_name text,
  ADD COLUMN IF NOT EXISTS sex_at_birth text,
  ADD COLUMN IF NOT EXISTS email text,
  ADD COLUMN IF NOT EXISTS emergency_contact_name text,
  ADD COLUMN IF NOT EXISTS emergency_contact_phone text;

ALTER TABLE public.exo_patients
  ADD CONSTRAINT exo_patients_sex_at_birth_check
    CHECK (sex_at_birth IS NULL OR sex_at_birth IN ('female', 'male', 'intersex', 'not_informed')),
  ADD CONSTRAINT exo_patients_preferred_name_length_check
    CHECK (preferred_name IS NULL OR length(preferred_name) <= 160),
  ADD CONSTRAINT exo_patients_email_length_check
    CHECK (email IS NULL OR length(email) <= 254),
  ADD CONSTRAINT exo_patients_emergency_name_length_check
    CHECK (emergency_contact_name IS NULL OR length(emergency_contact_name) <= 160),
  ADD CONSTRAINT exo_patients_emergency_phone_length_check
    CHECK (emergency_contact_phone IS NULL OR length(emergency_contact_phone) <= 40);

ALTER TABLE public.exo_cases
  ADD COLUMN IF NOT EXISTS prosthesis_type text,
  ADD COLUMN IF NOT EXISTS tooth_positions text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS implant_system text,
  ADD COLUMN IF NOT EXISTS implant_connection text,
  ADD COLUMN IF NOT EXISTS material text,
  ADD COLUMN IF NOT EXISTS shade text,
  ADD COLUMN IF NOT EXISTS component_specifications jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS due_at timestamptz,
  ADD COLUMN IF NOT EXISTS production_stage text NOT NULL DEFAULT 'intake',
  ADD COLUMN IF NOT EXISTS approval_status text NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS approved_at timestamptz,
  ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 1;

ALTER TABLE public.exo_cases
  ADD CONSTRAINT exo_cases_prosthesis_type_length_check
    CHECK (prosthesis_type IS NULL OR length(prosthesis_type) <= 120),
  ADD CONSTRAINT exo_cases_implant_system_length_check
    CHECK (implant_system IS NULL OR length(implant_system) <= 120),
  ADD CONSTRAINT exo_cases_implant_connection_length_check
    CHECK (implant_connection IS NULL OR length(implant_connection) <= 120),
  ADD CONSTRAINT exo_cases_material_length_check
    CHECK (material IS NULL OR length(material) <= 120),
  ADD CONSTRAINT exo_cases_shade_length_check
    CHECK (shade IS NULL OR length(shade) <= 40),
  ADD CONSTRAINT exo_cases_tooth_positions_count_check
    CHECK (cardinality(tooth_positions) <= 32),
  ADD CONSTRAINT exo_cases_component_specifications_object_check
    CHECK (jsonb_typeof(component_specifications) = 'object'),
  ADD CONSTRAINT exo_cases_production_stage_check
    CHECK (production_stage IN ('intake', 'information_needed', 'scan_review', 'planning', 'design', 'approval', 'manufacturing', 'quality_check', 'ready', 'delivered', 'rework', 'closed')),
  ADD CONSTRAINT exo_cases_approval_status_check
    CHECK (approval_status IN ('pending', 'approved', 'changes_requested')),
  ADD CONSTRAINT exo_cases_revision_check CHECK (revision >= 1);

CREATE INDEX IF NOT EXISTS exo_cases_clinic_production_idx
  ON public.exo_cases(clinic_id, production_stage, due_at)
  WHERE status <> 'archived';

CREATE TABLE public.exo_appointments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES public.exo_clinics(id) ON DELETE RESTRICT,
  patient_id uuid,
  case_id uuid,
  title text NOT NULL CHECK (length(trim(title)) BETWEEN 2 AND 160),
  appointment_type text NOT NULL DEFAULT 'consultation'
    CHECK (appointment_type IN ('consultation', 'surgery', 'prosthesis', 'follow_up', 'evaluation', 'other')),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'scheduled'
    CHECK (status IN ('scheduled', 'confirmed', 'arrived', 'completed', 'no_show', 'canceled')),
  notes text NOT NULL DEFAULT '' CHECK (length(notes) <= 2000),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (patient_id, clinic_id)
    REFERENCES public.exo_patients(id, clinic_id) ON DELETE RESTRICT,
  FOREIGN KEY (case_id, clinic_id)
    REFERENCES public.exo_cases(id, clinic_id) ON DELETE RESTRICT,
  CHECK (ends_at > starts_at),
  CHECK (ends_at - starts_at <= interval '12 hours'),
  CHECK (case_id IS NULL OR patient_id IS NOT NULL)
);

CREATE INDEX exo_appointments_clinic_starts_idx
  ON public.exo_appointments(clinic_id, starts_at)
  WHERE status <> 'canceled';
CREATE INDEX exo_appointments_patient_starts_idx
  ON public.exo_appointments(patient_id, starts_at DESC);

ALTER TABLE public.exo_appointments ENABLE ROW LEVEL SECURITY;
CREATE POLICY exo_appointments_select_owner
  ON public.exo_appointments FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.exo_clinics c
    WHERE c.id = clinic_id AND c.owner_id = (SELECT auth.uid())
  ));
CREATE POLICY exo_appointments_insert_owner
  ON public.exo_appointments FOR INSERT TO authenticated
  WITH CHECK (
    created_by = (SELECT auth.uid()) AND EXISTS (
      SELECT 1 FROM public.exo_clinics c
      WHERE c.id = clinic_id AND c.owner_id = (SELECT auth.uid())
    )
  );
CREATE POLICY exo_appointments_update_owner
  ON public.exo_appointments FOR UPDATE TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.exo_clinics c
    WHERE c.id = clinic_id AND c.owner_id = (SELECT auth.uid())
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.exo_clinics c
    WHERE c.id = clinic_id AND c.owner_id = (SELECT auth.uid())
  ));
GRANT SELECT, INSERT, UPDATE ON public.exo_appointments TO authenticated;
REVOKE ALL ON public.exo_appointments FROM anon;
