-- Use only before any withdrawal or internal note is recorded. Retain audit history.
BEGIN;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.submission_activity_notes LIMIT 1)
    OR EXISTS (SELECT 1 FROM public.payroll_activity_notes LIMIT 1)
    OR EXISTS (SELECT 1 FROM public.form_submissions WHERE status = 'withdrawn' LIMIT 1) THEN
    RAISE EXCEPTION 'Rollback blocked: activity notes or withdrawn submissions exist; prepare a reviewed corrective migration instead';
  END IF;
END $$;
DROP FUNCTION public.add_payroll_activity_note(uuid, uuid, text);
DROP FUNCTION public.add_submission_activity_note(uuid, uuid, text);
DROP FUNCTION public.withdraw_form_submission(uuid, uuid);
DROP TABLE public.payroll_activity_notes;
DROP TABLE public.submission_activity_notes;
DELETE FROM supabase_migrations.schema_migrations WHERE version = '20261220020000';
COMMIT;
