CREATE TABLE public.exo_clinic_billing (
  clinic_id uuid PRIMARY KEY REFERENCES public.exo_clinics(id) ON DELETE RESTRICT,
  stripe_customer_id text UNIQUE,
  stripe_subscription_id text UNIQUE,
  base_subscription_item_id text,
  addon_subscription_item_id text,
  plan_key text NOT NULL CHECK (plan_key IN ('consultorio', 'clinica', 'implantodontia', 'on_demand')),
  billing_mode text NOT NULL CHECK (billing_mode IN ('subscription', 'on_demand')),
  status text NOT NULL CHECK (status IN ('incomplete', 'incomplete_expired', 'trialing', 'active', 'past_due', 'canceled', 'unpaid', 'paused')),
  included_active_patients integer NOT NULL CHECK (included_active_patients >= 0),
  extra_active_patient_quantity integer NOT NULL DEFAULT 0 CHECK (extra_active_patient_quantity >= 0),
  current_period_end timestamptz,
  cancel_at_period_end boolean NOT NULL DEFAULT false,
  last_invoice_status text CHECK (last_invoice_status IS NULL OR last_invoice_status IN ('draft', 'open', 'paid', 'uncollectible', 'void')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT exo_clinic_billing_plan_limits CHECK (
    (plan_key = 'consultorio' AND billing_mode = 'subscription' AND included_active_patients = 10) OR
    (plan_key = 'clinica' AND billing_mode = 'subscription' AND included_active_patients = 25) OR
    (plan_key = 'implantodontia' AND billing_mode = 'subscription' AND included_active_patients = 50) OR
    (plan_key = 'on_demand' AND billing_mode = 'on_demand' AND included_active_patients = 0)
  )
);

CREATE INDEX exo_clinic_billing_status_idx ON public.exo_clinic_billing(status, current_period_end);

CREATE TABLE public.exo_on_demand_purchases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES public.exo_clinics(id) ON DELETE RESTRICT,
  patient_id uuid NOT NULL,
  stripe_checkout_session_id text NOT NULL UNIQUE,
  stripe_payment_intent_id text UNIQUE,
  stripe_retention_subscription_id text UNIQUE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'refunded', 'disputed', 'expired')),
  retention_status text NOT NULL DEFAULT 'not_started' CHECK (retention_status IN ('not_started', 'active', 'past_due', 'canceled')),
  paid_at timestamptz,
  expires_at timestamptz,
  extended_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (patient_id, clinic_id)
    REFERENCES public.exo_patients(id, clinic_id) ON DELETE RESTRICT
);

CREATE INDEX exo_on_demand_purchases_patient_idx
  ON public.exo_on_demand_purchases(clinic_id, patient_id, created_at DESC);
CREATE INDEX exo_on_demand_purchases_expiry_idx
  ON public.exo_on_demand_purchases(expires_at) WHERE status = 'paid' AND retention_status <> 'active';

CREATE TABLE public.exo_stripe_webhook_events (
  event_id text PRIMARY KEY,
  event_type text NOT NULL,
  status text NOT NULL DEFAULT 'received' CHECK (status IN ('received', 'processed', 'failed')),
  attempts integer NOT NULL DEFAULT 1 CHECK (attempts > 0),
  processed_at timestamptz,
  last_error_code text,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.exo_clinic_billing ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exo_on_demand_purchases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exo_stripe_webhook_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY exo_clinic_billing_select_owner
  ON public.exo_clinic_billing FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.exo_clinics c
    WHERE c.id = clinic_id AND c.owner_id = (SELECT auth.uid())
  ));

CREATE POLICY exo_on_demand_purchases_select_owner
  ON public.exo_on_demand_purchases FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.exo_clinics c
    WHERE c.id = clinic_id AND c.owner_id = (SELECT auth.uid())
  ));

GRANT SELECT ON public.exo_clinic_billing, public.exo_on_demand_purchases TO authenticated;
REVOKE ALL ON public.exo_clinic_billing, public.exo_on_demand_purchases, public.exo_stripe_webhook_events FROM anon;
REVOKE ALL ON public.exo_stripe_webhook_events FROM authenticated;
