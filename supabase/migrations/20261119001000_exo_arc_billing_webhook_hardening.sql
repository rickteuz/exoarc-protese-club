ALTER TABLE public.exo_on_demand_purchases
  ADD COLUMN IF NOT EXISTS stripe_customer_id text;

ALTER TABLE public.exo_stripe_webhook_events
  ADD COLUMN IF NOT EXISTS processing_started_at timestamptz;

ALTER TABLE public.exo_stripe_webhook_events
  DROP CONSTRAINT IF EXISTS exo_stripe_webhook_events_status_check;

ALTER TABLE public.exo_stripe_webhook_events
  ADD CONSTRAINT exo_stripe_webhook_events_status_check
  CHECK (status IN ('received', 'processing', 'processed', 'failed'));

CREATE UNIQUE INDEX IF NOT EXISTS exo_on_demand_one_pending_per_patient
  ON public.exo_on_demand_purchases(clinic_id, patient_id)
  WHERE status = 'pending';
