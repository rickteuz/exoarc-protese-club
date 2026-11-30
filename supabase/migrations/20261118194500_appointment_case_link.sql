ALTER TABLE public.exo_cases
  ADD CONSTRAINT exo_cases_id_clinic_patient_unique UNIQUE (id, clinic_id, patient_id);

ALTER TABLE public.exo_appointments
  DROP CONSTRAINT exo_appointments_case_id_clinic_id_fkey;

ALTER TABLE public.exo_appointments
  ADD CONSTRAINT exo_appointments_case_patient_clinic_fkey
  FOREIGN KEY (case_id, clinic_id, patient_id)
  REFERENCES public.exo_cases(id, clinic_id, patient_id)
  ON DELETE RESTRICT;
