-- Preserve legacy form approval writers after subject_id became mandatory.
BEGIN;
CREATE FUNCTION public.fill_form_approval_subject_identity()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.subject_type = 'form_submission' AND NEW.subject_id IS NULL THEN
    NEW.subject_id := NEW.submission_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER fill_form_approval_subject_identity
BEFORE INSERT ON public.approval_instances
FOR EACH ROW EXECUTE FUNCTION public.fill_form_approval_subject_identity();
COMMIT;
