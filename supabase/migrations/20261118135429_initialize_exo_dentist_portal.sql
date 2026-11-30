CREATE TABLE public.exo_profiles (
 user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
 full_name text NOT NULL CHECK (length(trim(full_name)) BETWEEN 2 AND 160),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.exo_clinics (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
 name text NOT NULL CHECK (length(trim(name)) BETWEEN 2 AND 160),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX exo_clinics_owner_idx ON public.exo_clinics(owner_id);
CREATE TABLE public.exo_patients (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 clinic_id uuid NOT NULL REFERENCES public.exo_clinics(id) ON DELETE RESTRICT,
 record_code text, full_name text NOT NULL CHECK (length(trim(full_name)) BETWEEN 2 AND 200),
 birth_date date, phone text,
 status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived')),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE (clinic_id, record_code), UNIQUE (id, clinic_id)
);
CREATE INDEX exo_patients_clinic_name_idx ON public.exo_patients(clinic_id, full_name);
CREATE TABLE public.exo_cases (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 clinic_id uuid NOT NULL REFERENCES public.exo_clinics(id) ON DELETE RESTRICT,
 patient_id uuid NOT NULL, title text NOT NULL CHECK (length(trim(title)) BETWEEN 2 AND 160),
 arch text NOT NULL CHECK (arch IN ('upper','lower','both')),
 status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','planning','review','completed','archived')),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE (id, clinic_id),
 FOREIGN KEY (patient_id, clinic_id) REFERENCES public.exo_patients(id, clinic_id) ON DELETE RESTRICT
);
CREATE INDEX exo_cases_clinic_updated_idx ON public.exo_cases(clinic_id, updated_at DESC);
CREATE INDEX exo_cases_patient_idx ON public.exo_cases(patient_id);
CREATE TABLE public.exo_case_assets (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 clinic_id uuid NOT NULL REFERENCES public.exo_clinics(id) ON DELETE RESTRICT,
 case_id uuid NOT NULL, asset_type text NOT NULL CHECK (asset_type IN ('stl','dicom','r3d','report','other')),
 object_path text NOT NULL UNIQUE, mime_type text, byte_size bigint CHECK (byte_size IS NULL OR byte_size >= 0),
 sha256 text CHECK (sha256 IS NULL OR sha256 ~ '^[a-f0-9]{64}$'),
 uploaded_by uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE RESTRICT,
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY (case_id, clinic_id) REFERENCES public.exo_cases(id, clinic_id) ON DELETE RESTRICT
);
CREATE INDEX exo_case_assets_case_idx ON public.exo_case_assets(case_id);

ALTER TABLE public.exo_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exo_clinics ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exo_patients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exo_cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exo_case_assets ENABLE ROW LEVEL SECURITY;

CREATE POLICY exo_profiles_select_own ON public.exo_profiles FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));
CREATE POLICY exo_profiles_insert_own ON public.exo_profiles FOR INSERT TO authenticated WITH CHECK (user_id = (SELECT auth.uid()));
CREATE POLICY exo_profiles_update_own ON public.exo_profiles FOR UPDATE TO authenticated USING (user_id = (SELECT auth.uid())) WITH CHECK (user_id = (SELECT auth.uid()));
CREATE POLICY exo_clinics_select_owner ON public.exo_clinics FOR SELECT TO authenticated USING (owner_id = (SELECT auth.uid()));
CREATE POLICY exo_clinics_insert_owner ON public.exo_clinics FOR INSERT TO authenticated WITH CHECK (owner_id = (SELECT auth.uid()));
CREATE POLICY exo_clinics_update_owner ON public.exo_clinics FOR UPDATE TO authenticated USING (owner_id = (SELECT auth.uid())) WITH CHECK (owner_id = (SELECT auth.uid()));

CREATE POLICY exo_patients_select_clinic ON public.exo_patients FOR SELECT TO authenticated USING (EXISTS (SELECT 1 FROM public.exo_clinics c WHERE c.id = clinic_id AND c.owner_id = (SELECT auth.uid())));
CREATE POLICY exo_patients_insert_clinic ON public.exo_patients FOR INSERT TO authenticated WITH CHECK (EXISTS (SELECT 1 FROM public.exo_clinics c WHERE c.id = clinic_id AND c.owner_id = (SELECT auth.uid())));
CREATE POLICY exo_patients_update_clinic ON public.exo_patients FOR UPDATE TO authenticated USING (EXISTS (SELECT 1 FROM public.exo_clinics c WHERE c.id = clinic_id AND c.owner_id = (SELECT auth.uid()))) WITH CHECK (EXISTS (SELECT 1 FROM public.exo_clinics c WHERE c.id = clinic_id AND c.owner_id = (SELECT auth.uid())));
CREATE POLICY exo_cases_select_clinic ON public.exo_cases FOR SELECT TO authenticated USING (EXISTS (SELECT 1 FROM public.exo_clinics c WHERE c.id = clinic_id AND c.owner_id = (SELECT auth.uid())));
CREATE POLICY exo_cases_insert_clinic ON public.exo_cases FOR INSERT TO authenticated WITH CHECK (EXISTS (SELECT 1 FROM public.exo_clinics c WHERE c.id = clinic_id AND c.owner_id = (SELECT auth.uid())));
CREATE POLICY exo_cases_update_clinic ON public.exo_cases FOR UPDATE TO authenticated USING (EXISTS (SELECT 1 FROM public.exo_clinics c WHERE c.id = clinic_id AND c.owner_id = (SELECT auth.uid()))) WITH CHECK (EXISTS (SELECT 1 FROM public.exo_clinics c WHERE c.id = clinic_id AND c.owner_id = (SELECT auth.uid())));
CREATE POLICY exo_case_assets_select_clinic ON public.exo_case_assets FOR SELECT TO authenticated USING (EXISTS (SELECT 1 FROM public.exo_clinics c WHERE c.id = clinic_id AND c.owner_id = (SELECT auth.uid())));
CREATE POLICY exo_case_assets_insert_clinic ON public.exo_case_assets FOR INSERT TO authenticated WITH CHECK (uploaded_by = (SELECT auth.uid()) AND EXISTS (SELECT 1 FROM public.exo_clinics c WHERE c.id = clinic_id AND c.owner_id = (SELECT auth.uid())));
CREATE POLICY exo_case_assets_update_clinic ON public.exo_case_assets FOR UPDATE TO authenticated USING (EXISTS (SELECT 1 FROM public.exo_clinics c WHERE c.id = clinic_id AND c.owner_id = (SELECT auth.uid()))) WITH CHECK (uploaded_by = (SELECT auth.uid()) AND EXISTS (SELECT 1 FROM public.exo_clinics c WHERE c.id = clinic_id AND c.owner_id = (SELECT auth.uid())));
CREATE POLICY exo_case_assets_delete_clinic ON public.exo_case_assets FOR DELETE TO authenticated USING (EXISTS (SELECT 1 FROM public.exo_clinics c WHERE c.id = clinic_id AND c.owner_id = (SELECT auth.uid())));

GRANT SELECT, INSERT, UPDATE ON public.exo_profiles, public.exo_clinics, public.exo_patients, public.exo_cases TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.exo_case_assets TO authenticated;
REVOKE ALL ON public.exo_profiles, public.exo_clinics, public.exo_patients, public.exo_cases, public.exo_case_assets FROM anon;

INSERT INTO storage.buckets (id, name, public) VALUES ('exo-case-files', 'exo-case-files', false);
CREATE POLICY exo_case_files_select ON storage.objects FOR SELECT TO authenticated USING (bucket_id = 'exo-case-files' AND EXISTS (SELECT 1 FROM public.exo_cases c JOIN public.exo_clinics cl ON cl.id = c.clinic_id WHERE c.id::text = (storage.foldername(name))[2] AND cl.id::text = (storage.foldername(name))[1] AND cl.owner_id = (SELECT auth.uid())));
CREATE POLICY exo_case_files_insert ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id = 'exo-case-files' AND EXISTS (SELECT 1 FROM public.exo_cases c JOIN public.exo_clinics cl ON cl.id = c.clinic_id WHERE c.id::text = (storage.foldername(name))[2] AND cl.id::text = (storage.foldername(name))[1] AND cl.owner_id = (SELECT auth.uid())));
CREATE POLICY exo_case_files_delete ON storage.objects FOR DELETE TO authenticated USING (bucket_id = 'exo-case-files' AND EXISTS (SELECT 1 FROM public.exo_cases c JOIN public.exo_clinics cl ON cl.id = c.clinic_id WHERE c.id::text = (storage.foldername(name))[2] AND cl.id::text = (storage.foldername(name))[1] AND cl.owner_id = (SELECT auth.uid())));
