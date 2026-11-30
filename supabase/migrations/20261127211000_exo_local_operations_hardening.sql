-- The local bridge is the only public entry point and calls exo_ops_dispatch
-- with service_role from the Edge Function. Keep the SECURITY DEFINER helper
-- private so signed-in clinic users cannot invoke it through PostgREST.
REVOKE ALL ON FUNCTION public.exo_ops_local_dispatch(text, jsonb) FROM PUBLIC, anon, authenticated;
