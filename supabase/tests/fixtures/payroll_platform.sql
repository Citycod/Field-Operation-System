-- Test-only minimal platform substrate for a new isolated PostgreSQL container.
-- The runner loads the REAL existing audit writer/sanitizer from its migration.
-- This fixture does not represent a complete Supabase installation.
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
GRANT USAGE ON SCHEMA auth, public TO anon, authenticated, service_role;
CREATE TABLE auth.users(id uuid PRIMARY KEY, email text);
CREATE TABLE public.organizations(id uuid PRIMARY KEY, name text, status text NOT NULL DEFAULT 'active');
CREATE TABLE public.profiles(id uuid PRIMARY KEY, display_name text, status text NOT NULL DEFAULT 'active');
CREATE TABLE public.organization_memberships(id uuid PRIMARY KEY, organization_id uuid REFERENCES public.organizations(id), user_id uuid REFERENCES public.profiles(id), role_key text, status text NOT NULL DEFAULT 'active', UNIQUE(organization_id,user_id));
CREATE FUNCTION public.is_organization_member(target_org_id uuid) RETURNS boolean LANGUAGE sql SECURITY DEFINER STABLE SET search_path='' AS $$ SELECT EXISTS (SELECT 1 FROM public.organization_memberships m JOIN public.organizations o ON o.id=m.organization_id WHERE m.organization_id=target_org_id AND m.user_id=auth.uid() AND m.status='active' AND o.status='active') $$;
-- Minimal pre-existing shared approval runtime shape for the Phase 2 migration test.
CREATE TABLE public.form_submissions(id uuid PRIMARY KEY, organization_id uuid NOT NULL, form_id uuid, form_version_id uuid, reference_number text, status text, submitted_by uuid, created_by uuid);
CREATE TABLE public.approval_instances(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL REFERENCES public.organizations(id),
  submission_id uuid NOT NULL REFERENCES public.form_submissions(id), form_version_id uuid NOT NULL,
  workflow_id text, status text NOT NULL DEFAULT 'active', current_stage_order integer, current_step_id text,
  cycle_number integer NOT NULL DEFAULT 1, started_at timestamptz NOT NULL DEFAULT now(), completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), CONSTRAINT uq_approval_instances_sub_cycle UNIQUE(submission_id,cycle_number)
);
CREATE TABLE public.approval_stage_instances(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL REFERENCES public.organizations(id),
  approval_instance_id uuid NOT NULL REFERENCES public.approval_instances(id), stage_definition_id text NOT NULL,
  stage_order integer NOT NULL, assignee_index integer NOT NULL DEFAULT 0, stage_name text NOT NULL,
  status text NOT NULL DEFAULT 'pending', assigned_approver_id uuid, assigned_role_id uuid, assigned_role_key text,
  started_at timestamptz, completed_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_approval_stage_instance_order UNIQUE(approval_instance_id,stage_order)
);
CREATE TABLE public.approval_decisions(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL REFERENCES public.organizations(id),
  stage_instance_id uuid NOT NULL REFERENCES public.approval_stage_instances(id), approver_id uuid NOT NULL,
  decision text NOT NULL, comment text, created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.approval_instances ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.approval_stage_instances ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.approval_decisions ENABLE ROW LEVEL SECURITY;
CREATE POLICY approval_instances_select_policy ON public.approval_instances FOR SELECT TO authenticated USING (true);
CREATE POLICY approval_stage_instances_select_policy ON public.approval_stage_instances FOR SELECT TO authenticated USING (true);
CREATE POLICY approval_decisions_select_policy ON public.approval_decisions FOR SELECT TO authenticated USING (true);
CREATE TABLE public.audit_logs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid, actor_id uuid, actor_email text, actor_role text, actor_display_name text, event_type text, entity_type text, entity_id uuid, action text, metadata jsonb, created_at timestamptz);
CREATE FUNCTION public.get_organization_role(target_org_id uuid) RETURNS text LANGUAGE sql SECURITY DEFINER STABLE SET search_path='' AS $$ SELECT m.role_key FROM public.organization_memberships m JOIN public.organizations o ON o.id=m.organization_id WHERE m.organization_id=target_org_id AND m.user_id=auth.uid() AND m.status='active' AND o.status='active' $$;
CREATE FUNCTION public.payroll_qa_fail_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF current_setting('payroll_test.fail_audit',true)='yes' THEN RAISE EXCEPTION 'synthetic audit failure'; END IF; RETURN NEW; END $$;
CREATE TRIGGER payroll_qa_fail_audit BEFORE INSERT ON public.audit_logs FOR EACH ROW EXECUTE FUNCTION public.payroll_qa_fail_audit();
