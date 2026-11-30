ALTER FUNCTION public.exo_verify_stripe_webhook_signature(text, text)
  SET search_path = pg_catalog, vault, extensions;

ALTER FUNCTION public.exo_retention_purge_batch(text)
  SET search_path = pg_catalog, vault;

ALTER FUNCTION public.exo_retention_finalize_purge(text, uuid, text[])
  SET search_path = pg_catalog, vault;
