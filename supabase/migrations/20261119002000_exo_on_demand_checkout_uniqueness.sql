CREATE UNIQUE INDEX IF NOT EXISTS exo_on_demand_one_pending_per_patient
  ON public.exo_on_demand_purchases(clinic_id, patient_id)
  WHERE status = 'pending';
