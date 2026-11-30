ALTER TABLE public.exo_case_events
  DROP CONSTRAINT IF EXISTS exo_case_events_event_type_check;

ALTER TABLE public.exo_case_events
  ADD CONSTRAINT exo_case_events_event_type_check
  CHECK (event_type IN ('case_created', 'status_changed', 'note', 'production_stage_changed'));

CREATE OR REPLACE FUNCTION public.exo_record_production_stage_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
BEGIN
  IF OLD.production_stage IS DISTINCT FROM NEW.production_stage THEN
    INSERT INTO public.exo_case_events
      (clinic_id, case_id, event_type, title, details, actor_id)
    VALUES
      (NEW.clinic_id, NEW.id, 'production_stage_changed', 'Etapa de produção atualizada',
       OLD.production_stage || ' → ' || NEW.production_stage, auth.uid());
  END IF;
  IF OLD.approval_status IS DISTINCT FROM NEW.approval_status THEN
    INSERT INTO public.exo_case_events
      (clinic_id, case_id, event_type, title, details, actor_id)
    VALUES
      (NEW.clinic_id, NEW.id, 'production_stage_changed', 'Aprovação atualizada',
       OLD.approval_status || ' → ' || NEW.approval_status, auth.uid());
  END IF;
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.exo_record_production_stage_event() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER exo_cases_log_production_stage
  AFTER UPDATE OF production_stage, approval_status ON public.exo_cases
  FOR EACH ROW EXECUTE FUNCTION public.exo_record_production_stage_event();
