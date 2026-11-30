-- Read-only administrative snapshot of ExoHG. Excludes patient records and
-- document/object names, Auth credentials and payment provider secrets.
WITH clinic_cards AS (
  SELECT c.id, c.created_at, (exo_ops_private.clinic_card(c.id) - 'rules') ||
    jsonb_build_object(
      'benefits', (SELECT coalesce(jsonb_agg(to_jsonb(x)), '[]') FROM (
        SELECT g.id, g.kind, g.starts_at, g.ends_at, g.revoked_at, g.patient_limit, g.unique_patient_limit, g.storage_limit, g.reason
        FROM exo_ops_private.benefits g WHERE g.clinic_id = c.id ORDER BY g.starts_at DESC LIMIT 25
      ) x),
      'purchases', (SELECT coalesce(jsonb_agg(to_jsonb(x)), '[]') FROM (
        SELECT p.status, p.retention_status, p.paid_at, p.expires_at, p.extended_until
        FROM public.exo_on_demand_purchases p WHERE p.clinic_id = c.id ORDER BY p.created_at DESC LIMIT 25
      ) x),
      'history', (SELECT coalesce(jsonb_agg(to_jsonb(x)), '[]') FROM (
        SELECT a.created_at, a.action, a.reason, coalesce(s.email, 'Rotina programada') AS actor
        FROM exo_ops_private.audit_log a LEFT JOIN exo_ops_private.staff s ON s.subject = a.actor
        WHERE a.target = c.id ORDER BY a.id DESC LIMIT 25
      ) x),
      'storage_history', (SELECT coalesce(jsonb_agg(to_jsonb(h) - 'clinic_id' ORDER BY h.day), '[]')
        FROM exo_ops_private.storage_history h WHERE h.clinic_id = c.id AND h.day > current_date - 30)
    ) AS card
  FROM public.exo_clinics c
), accounts AS (
  SELECT u.id, u.email, p.full_name, u.created_at, u.email_confirmed_at, u.last_sign_in_at,
    s.user_id IS NOT NULL AS suspended,
    (SELECT coalesce(jsonb_agg(jsonb_build_object('id',c.id,'name',c.name)), '[]')
      FROM public.exo_clinics c WHERE c.owner_id = u.id) AS clinics
  FROM auth.users u LEFT JOIN public.exo_profiles p ON p.user_id = u.id
  LEFT JOIN exo_ops_private.user_suspensions s ON s.user_id = u.id
), versions AS (
  SELECT v.id, v.plan_key, v.label, v.included, v.base_amount, v.addon_amount, v.currency, v.status, v.created_at
  FROM exo_ops_private.plan_versions v ORDER BY (v.status = 'published') DESC, v.created_at DESC LIMIT 100
)
SELECT jsonb_build_object(
  'project_ref', 'jzzlsvmypvdzodfuyxcp',
  'captured_at', now(),
  'dashboard', jsonb_build_object(
    'clinics', (SELECT count(*) FROM public.exo_clinics),
    'users', (SELECT count(*) FROM accounts),
    'active_patients', (SELECT count(*) FROM public.exo_patients WHERE status = 'active'),
    'subscriptions', (SELECT count(*) FROM public.exo_clinic_billing WHERE status = 'active'),
    'trials', (SELECT count(*) FROM exo_ops_private.benefits WHERE kind = 'trial' AND revoked_at IS NULL
      AND starts_at <= now() AND (ends_at IS NULL OR ends_at > now())),
    'courtesies', (SELECT count(*) FROM exo_ops_private.benefits WHERE kind = 'courtesy' AND revoked_at IS NULL
      AND starts_at <= now() AND (ends_at IS NULL OR ends_at > now())),
    'scanned_clinics', (SELECT count(*) FROM exo_ops_private.storage_inventory WHERE scanned_at IS NOT NULL),
    'last_scan_at', (SELECT max(scanned_at) FROM exo_ops_private.storage_inventory),
    'confirmed_bytes', (SELECT sum(o.bytes) FROM exo_ops_private.storage_objects o
      JOIN exo_ops_private.storage_inventory i ON i.clinic_id = o.clinic_id WHERE i.scanned_at IS NOT NULL)
  ),
  'clinics', (SELECT coalesce(jsonb_agg(card ORDER BY created_at DESC, id), '[]') FROM clinic_cards WHERE card IS NOT NULL),
  'users', (SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY a.created_at DESC, a.id), '[]') FROM accounts a),
  'plan_versions', (SELECT coalesce(jsonb_agg(to_jsonb(v) ORDER BY (v.status = 'published') DESC, v.created_at DESC), '[]') FROM versions v),
  'audit', (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.id DESC), '[]') FROM (
    SELECT a.id, a.created_at, coalesce(s.email, 'Rotina programada') AS actor, a.action, a.target, a.reason
    FROM exo_ops_private.audit_log a LEFT JOIN exo_ops_private.staff s ON s.subject = a.actor ORDER BY a.id DESC LIMIT 250
  ) x),
  'health', jsonb_build_object(
    'webhooks', (SELECT coalesce(jsonb_agg(to_jsonb(x)), '[]') FROM (
      SELECT event_type, status, attempts, last_error_code, created_at FROM public.exo_stripe_webhook_events
      WHERE status <> 'processed' ORDER BY created_at DESC LIMIT 25
    ) x),
    'retention', (SELECT coalesce(jsonb_agg(to_jsonb(x)), '[]') FROM (
      SELECT c.name, p.clinic_id, p.claimed_at FROM exo_ops_private.purge_claims p JOIN public.exo_clinics c ON c.id = p.clinic_id
      ORDER BY p.claimed_at LIMIT 25
    ) x),
    'expired_uploads', (SELECT count(*) FROM exo_ops_private.storage_reservations WHERE expires_at < now())
  ),
  'staff', jsonb_build_object(
    'members', (SELECT coalesce(jsonb_agg(jsonb_build_object('email',email,'role',role,'active',active) ORDER BY email), '[]') FROM exo_ops_private.staff),
    'requests', (SELECT coalesce(jsonb_agg(to_jsonb(x)), '[]') FROM (
      SELECT r.kind, (SELECT jsonb_object_agg(k, r.payload->k) FROM unnest(ARRAY['email','new_email','user_id']) k WHERE r.payload ? k) AS payload,
        r.reason, r.created_at FROM exo_ops_private.requests r
      WHERE r.approved_by IS NULL AND r.created_at > now() - interval '24 hours' ORDER BY r.created_at DESC LIMIT 25
    ) x)
  )
) AS snapshot;
