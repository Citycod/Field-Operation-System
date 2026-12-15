-- Run only after confirming no form_file_uploads rows or storage objects exist.
-- Existing submissions may refer to uploaded file IDs; retain those records if used.
BEGIN;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.form_file_uploads LIMIT 1) THEN
    RAISE EXCEPTION 'Rollback blocked: uploaded form files exist';
  END IF;
END $$;
DROP TABLE public.form_file_uploads;
DELETE FROM storage.buckets WHERE id = 'form-submission-files';
COMMIT;
