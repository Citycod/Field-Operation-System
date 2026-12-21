-- Do not remove persisted drafts or numbered submissions. Review their use first.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.form_submissions WHERE status IN ('draft','superseded')) THEN
    RAISE EXCEPTION 'Rollback requires a reviewed migration for existing drafts';
  END IF;
END $$;
DROP FUNCTION public.save_form_submission_draft(uuid,uuid,uuid,uuid,jsonb,jsonb);
DROP FUNCTION public.create_numbered_authenticated_submission(uuid,uuid,uuid,text,text,jsonb,jsonb,text,text,text,integer,uuid,text,text,integer,uuid);
DROP INDEX public.form_submissions_org_reference_unique;
-- Keep profile.phone: dropping populated profile data requires a separate review.
DELETE FROM supabase_migrations.schema_migrations WHERE version = '20261221010000';
