BEGIN;
INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
VALUES ('form-submission-files','form-submission-files',false,5242880,ARRAY['application/pdf','image/png','image/jpeg'])
ON CONFLICT (id) DO UPDATE SET public=false,file_size_limit=5242880,allowed_mime_types=EXCLUDED.allowed_mime_types;

CREATE TABLE public.form_file_uploads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  form_id uuid NOT NULL REFERENCES public.forms(id),
  submission_id uuid REFERENCES public.form_submissions(id),
  uploaded_by uuid NOT NULL REFERENCES auth.users(id),
  storage_key text NOT NULL UNIQUE,
  mime_type text NOT NULL CHECK (mime_type IN ('application/pdf','image/png','image/jpeg')),
  size_bytes integer NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 5242880),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT form_file_upload_path CHECK (storage_key LIKE organization_id::text || '/' || form_id::text || '/%')
);
CREATE INDEX form_file_upload_submission_idx ON public.form_file_uploads(organization_id,submission_id);
ALTER TABLE public.form_file_uploads ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.form_file_uploads FROM anon, authenticated;
GRANT SELECT,INSERT,UPDATE ON public.form_file_uploads TO service_role;

-- Existing storage policies name only platform-files, so this separate bucket
-- has no authenticated object policy. The server signs authorized downloads.
COMMIT;
