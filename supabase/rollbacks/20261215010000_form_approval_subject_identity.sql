-- Revert only after all form approval writers explicitly provide subject_id.
BEGIN;
DROP TRIGGER IF EXISTS fill_form_approval_subject_identity ON public.approval_instances;
DROP FUNCTION IF EXISTS public.fill_form_approval_subject_identity();
COMMIT;
