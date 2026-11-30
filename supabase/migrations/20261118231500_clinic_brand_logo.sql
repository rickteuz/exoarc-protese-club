ALTER TABLE public.exo_clinics
  ADD COLUMN IF NOT EXISTS logo_path text;

ALTER TABLE public.exo_clinics
  DROP CONSTRAINT IF EXISTS exo_clinics_logo_path_check;

ALTER TABLE public.exo_clinics
  ADD CONSTRAINT exo_clinics_logo_path_check
  CHECK (logo_path IS NULL OR logo_path = id::text || '/logo');

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'exo-clinic-logos',
  'exo-clinic-logos',
  false,
  2097152,
  ARRAY['image/png', 'image/jpeg', 'image/webp']::text[]
)
ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  public = false,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS exo_clinic_logos_require_aal2 ON storage.objects;
CREATE POLICY exo_clinic_logos_require_aal2
  ON storage.objects AS RESTRICTIVE
  FOR ALL TO authenticated
  USING (
    bucket_id <> 'exo-clinic-logos'
    OR (SELECT auth.jwt() ->> 'aal') = 'aal2'
  )
  WITH CHECK (
    bucket_id <> 'exo-clinic-logos'
    OR (SELECT auth.jwt() ->> 'aal') = 'aal2'
  );

DROP POLICY IF EXISTS exo_clinic_logos_select_owner ON storage.objects;
CREATE POLICY exo_clinic_logos_select_owner
  ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'exo-clinic-logos'
    AND EXISTS (
      SELECT 1
      FROM public.exo_clinics AS clinic
      WHERE clinic.id::text = (storage.foldername(name))[1]
        AND clinic.owner_id = (SELECT auth.uid())
    )
  );

DROP POLICY IF EXISTS exo_clinic_logos_insert_owner ON storage.objects;
CREATE POLICY exo_clinic_logos_insert_owner
  ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'exo-clinic-logos'
    AND name = (storage.foldername(name))[1] || '/logo'
    AND EXISTS (
      SELECT 1
      FROM public.exo_clinics AS clinic
      WHERE clinic.id::text = (storage.foldername(name))[1]
        AND clinic.owner_id = (SELECT auth.uid())
    )
  );

DROP POLICY IF EXISTS exo_clinic_logos_update_owner ON storage.objects;
CREATE POLICY exo_clinic_logos_update_owner
  ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'exo-clinic-logos'
    AND name = (storage.foldername(name))[1] || '/logo'
    AND EXISTS (
      SELECT 1
      FROM public.exo_clinics AS clinic
      WHERE clinic.id::text = (storage.foldername(name))[1]
        AND clinic.owner_id = (SELECT auth.uid())
    )
  )
  WITH CHECK (
    bucket_id = 'exo-clinic-logos'
    AND name = (storage.foldername(name))[1] || '/logo'
    AND EXISTS (
      SELECT 1
      FROM public.exo_clinics AS clinic
      WHERE clinic.id::text = (storage.foldername(name))[1]
        AND clinic.owner_id = (SELECT auth.uid())
    )
  );
