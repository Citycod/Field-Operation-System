BEGIN;

CREATE TABLE public.payroll_statutory_rule_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  rule_key text NOT NULL CHECK (rule_key ~ '^[a-z][a-z0-9_]{0,63}$'),
  version integer NOT NULL CHECK (version > 0),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 160),
  jurisdiction text NOT NULL CHECK (length(btrim(jurisdiction)) BETWEEN 2 AND 80),
  category text NOT NULL CHECK (category IN ('paye','pension','employee_deduction','employer_contribution')),
  effective_from date NOT NULL,
  effective_to date,
  eligibility jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(eligibility) = 'object'),
  taxable_components text[] NOT NULL DEFAULT '{}',
  pensionable_components text[] NOT NULL DEFAULT '{}',
  excluded_components text[] NOT NULL DEFAULT '{}',
  config jsonb NOT NULL CHECK (jsonb_typeof(config) = 'object'),
  calculation_order integer NOT NULL DEFAULT 100,
  rounding_policy jsonb NOT NULL CHECK (jsonb_typeof(rounding_policy) = 'object'),
  source_references jsonb NOT NULL CHECK (jsonb_typeof(source_references) = 'array' AND jsonb_array_length(source_references) > 0),
  approval_status text NOT NULL DEFAULT 'draft' CHECK (approval_status IN ('draft','pending_approval','approved','rejected','retired')),
  created_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  approved_by uuid REFERENCES auth.users(id) ON DELETE RESTRICT,
  approval_instance_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  approved_at timestamptz,
  CHECK (effective_to IS NULL OR effective_to >= effective_from),
  CHECK (approval_status <> 'approved' OR (approved_by IS NOT NULL AND approved_by <> created_by AND approval_instance_id IS NOT NULL AND approved_at IS NOT NULL)),
  UNIQUE (organization_id, rule_key, version),
  UNIQUE (organization_id, id)
);
CREATE INDEX payroll_statutory_rule_lookup ON public.payroll_statutory_rule_versions
  (organization_id, category, jurisdiction, effective_from, effective_to, approval_status);
ALTER TABLE public.payroll_statutory_rule_versions ENABLE ROW LEVEL SECURITY;
CREATE POLICY payroll_statutory_rule_admin_read ON public.payroll_statutory_rule_versions FOR SELECT TO authenticated
  USING (public.get_organization_role(organization_id) IN ('business_admin','super_admin'));
REVOKE ALL ON public.payroll_statutory_rule_versions FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.payroll_statutory_rule_versions TO authenticated, service_role;

-- Reuse the established approval runtime tables with a typed payroll subject.
-- Existing form-submission rows are backfilled and keep their original shape/behavior.
ALTER TABLE public.approval_instances
  ALTER COLUMN submission_id DROP NOT NULL,
  ALTER COLUMN form_version_id DROP NOT NULL,
  ADD COLUMN subject_type text NOT NULL DEFAULT 'form_submission',
  ADD COLUMN subject_id uuid,
  ADD COLUMN payroll_period_id uuid REFERENCES public.payroll_periods(id) ON DELETE RESTRICT,
  ADD COLUMN payroll_statutory_rule_version_id uuid REFERENCES public.payroll_statutory_rule_versions(id) ON DELETE RESTRICT,
  ADD COLUMN requested_by uuid REFERENCES auth.users(id) ON DELETE RESTRICT,
  ADD COLUMN prevent_self_approval boolean NOT NULL DEFAULT false,
  ADD COLUMN workflow_snapshot jsonb;
UPDATE public.approval_instances ai SET subject_id = ai.submission_id,
  requested_by = coalesce(s.submitted_by,s.created_by)
FROM public.form_submissions s WHERE s.id = ai.submission_id;
ALTER TABLE public.approval_instances ALTER COLUMN subject_id SET NOT NULL;
ALTER TABLE public.approval_instances ADD CONSTRAINT approval_instance_subject_type_check
  CHECK (subject_type IN ('form_submission','payroll_period','payroll_statutory_rule_version'));
ALTER TABLE public.approval_instances ADD CONSTRAINT approval_instance_subject_link_check CHECK (
  (subject_type = 'form_submission' AND submission_id IS NOT NULL AND form_version_id IS NOT NULL AND payroll_period_id IS NULL AND payroll_statutory_rule_version_id IS NULL AND subject_id = submission_id)
  OR (subject_type = 'payroll_period' AND submission_id IS NULL AND form_version_id IS NULL AND payroll_period_id IS NOT NULL AND payroll_statutory_rule_version_id IS NULL AND subject_id = payroll_period_id AND workflow_snapshot IS NOT NULL)
  OR (subject_type = 'payroll_statutory_rule_version' AND submission_id IS NULL AND form_version_id IS NULL AND payroll_period_id IS NULL AND payroll_statutory_rule_version_id IS NOT NULL AND subject_id = payroll_statutory_rule_version_id AND workflow_snapshot IS NOT NULL)
);
CREATE UNIQUE INDEX approval_payroll_period_cycle_unique ON public.approval_instances(payroll_period_id,cycle_number) WHERE subject_type = 'payroll_period';
CREATE UNIQUE INDEX approval_payroll_rule_cycle_unique ON public.approval_instances(payroll_statutory_rule_version_id,cycle_number) WHERE subject_type = 'payroll_statutory_rule_version';
CREATE INDEX approval_subject_org_idx ON public.approval_instances(organization_id,subject_type,subject_id);
ALTER TABLE public.payroll_statutory_rule_versions ADD CONSTRAINT payroll_rule_approval_instance_fk
  FOREIGN KEY (approval_instance_id) REFERENCES public.approval_instances(id) ON DELETE RESTRICT;

ALTER TABLE public.payroll_periods
  ADD COLUMN statutory_rule_versions jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(statutory_rule_versions) = 'array'),
  ADD COLUMN approval_instance_id uuid REFERENCES public.approval_instances(id) ON DELETE RESTRICT;
ALTER TABLE public.payroll_periods DROP CONSTRAINT IF EXISTS payroll_periods_statutory_status_check;
ALTER TABLE public.payroll_periods DROP CONSTRAINT IF EXISTS payroll_periods_status_check;
ALTER TABLE public.payroll_periods ADD CONSTRAINT payroll_periods_statutory_status_check
  CHECK (statutory_status IN ('not_assessed','pending_rules','calculated','approved'));
ALTER TABLE public.payroll_periods ADD CONSTRAINT payroll_periods_status_check
  CHECK (status IN ('draft','calculated','under_review','approved','rejected','finalized'));

CREATE OR REPLACE FUNCTION public.payroll_preserve_history()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE v_status text;
BEGIN
  IF TG_TABLE_NAME='payroll_compensation_versions' THEN
    RAISE EXCEPTION 'PAYROLL_IMMUTABLE: Compensation changes require a new effective-dated version.';
  ELSIF TG_TABLE_NAME='payroll_periods' THEN
    IF TG_OP='DELETE' THEN RAISE EXCEPTION 'PAYROLL_IMMUTABLE: Payroll periods cannot be deleted.'; END IF;
    IF OLD.status IN ('draft','calculated') THEN
      IF OLD.status='calculated' AND NEW.status NOT IN ('draft','calculated','under_review') THEN RAISE EXCEPTION 'PAYROLL_STATE: Invalid period transition.'; END IF;
      IF OLD.status='draft' AND NEW.status NOT IN ('draft','calculated') THEN RAISE EXCEPTION 'PAYROLL_STATE: Invalid period transition.'; END IF;
    ELSIF OLD.status='under_review' AND NEW.status IN ('approved','calculated') THEN
      IF (to_jsonb(NEW)-ARRAY['status','revision']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['status','revision']) THEN
        RAISE EXCEPTION 'PAYROLL_IMMUTABLE: Results and policy cannot change while under review.';
      END IF;
    ELSIF OLD.status='approved' AND NEW.status='finalized' THEN
      RAISE EXCEPTION 'PAYROLL_IMMUTABLE: Finalization requires a separately approved payment safeguard.';
    ELSE
      RAISE EXCEPTION 'PAYROLL_IMMUTABLE: Reviewed payroll history is protected.';
    END IF;
  ELSE
    IF TG_OP<>'INSERT' THEN
      SELECT status INTO v_status FROM public.payroll_periods WHERE organization_id=OLD.organization_id AND id=OLD.period_id;
      IF v_status NOT IN ('draft','calculated') THEN RAISE EXCEPTION 'PAYROLL_IMMUTABLE: Result history is protected.'; END IF;
    END IF;
    IF TG_OP<>'DELETE' THEN
      SELECT status INTO v_status FROM public.payroll_periods WHERE organization_id=NEW.organization_id AND id=NEW.period_id;
      IF v_status NOT IN ('draft','calculated') THEN RAISE EXCEPTION 'PAYROLL_IMMUTABLE: Result history is protected.'; END IF;
    END IF;
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END;
$$;

-- Keep payroll approvals and their decisions visible only to payroll administrators.
DROP POLICY IF EXISTS approval_instances_select_policy ON public.approval_instances;
CREATE POLICY approval_instances_select_policy ON public.approval_instances FOR SELECT TO authenticated USING (
  public.is_organization_member(organization_id) AND
  (subject_type = 'form_submission' OR public.get_organization_role(organization_id) IN ('business_admin','super_admin'))
);
DROP POLICY IF EXISTS approval_stage_instances_select_policy ON public.approval_stage_instances;
CREATE POLICY approval_stage_instances_select_policy ON public.approval_stage_instances FOR SELECT TO authenticated USING (
  public.is_organization_member(organization_id) AND EXISTS (
    SELECT 1 FROM public.approval_instances ai WHERE ai.id = approval_stage_instances.approval_instance_id AND ai.organization_id = approval_stage_instances.organization_id
      AND (ai.subject_type = 'form_submission' OR public.get_organization_role(ai.organization_id) IN ('business_admin','super_admin'))
  )
);
DROP POLICY IF EXISTS approval_decisions_select_policy ON public.approval_decisions;
CREATE POLICY approval_decisions_select_policy ON public.approval_decisions FOR SELECT TO authenticated USING (
  public.is_organization_member(organization_id) AND EXISTS (
    SELECT 1 FROM public.approval_stage_instances st JOIN public.approval_instances ai ON ai.id = st.approval_instance_id
    WHERE st.id = approval_decisions.stage_instance_id AND st.organization_id = approval_decisions.organization_id AND
      (ai.subject_type = 'form_submission' OR public.get_organization_role(ai.organization_id) IN ('business_admin','super_admin'))
  )
);

CREATE FUNCTION public.payroll_preserve_statutory_rule_version()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'PAYROLL_RULE_IMMUTABLE: Statutory rules are versioned and cannot be deleted.'; END IF;
  IF (to_jsonb(NEW) - ARRAY['approval_status','approved_by','approval_instance_id','approved_at']) IS DISTINCT FROM
     (to_jsonb(OLD) - ARRAY['approval_status','approved_by','approval_instance_id','approved_at']) THEN
    RAISE EXCEPTION 'PAYROLL_RULE_IMMUTABLE: Create a new version to change statutory rule content.';
  END IF;
  IF NOT ((OLD.approval_status='draft' AND NEW.approval_status='pending_approval') OR
          (OLD.approval_status='rejected' AND NEW.approval_status='pending_approval') OR
          (OLD.approval_status='pending_approval' AND NEW.approval_status IN ('approved','rejected','retired')) OR
          (OLD.approval_status='approved' AND NEW.approval_status='retired')) THEN
    RAISE EXCEPTION 'PAYROLL_RULE_STATE: Invalid statutory rule status transition.';
  END IF;
  IF NEW.approval_status='approved' AND (NEW.approved_by IS NULL OR NEW.approved_by=NEW.created_by OR NEW.approval_instance_id IS NULL OR NEW.approved_at IS NULL) THEN
    RAISE EXCEPTION 'PAYROLL_RULE_APPROVAL: Approved rule requires a distinct reviewer and approval history.';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.payroll_preserve_statutory_rule_version() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER payroll_statutory_rule_history BEFORE UPDATE OR DELETE ON public.payroll_statutory_rule_versions
  FOR EACH ROW EXECUTE FUNCTION public.payroll_preserve_statutory_rule_version();

CREATE FUNCTION public.payroll_phase2_write(p_action text,p_organization_id uuid,p_actor_id uuid,p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_role text;
  v_rule public.payroll_statutory_rule_versions%ROWTYPE;
  v_period public.payroll_periods%ROWTYPE;
  v_workflow jsonb;
  v_stage jsonb;
  v_cycle integer;
  v_instance uuid;
  v_stage_id uuid;
  v_event text;
  v_entity uuid;
BEGIN
  IF p_actor_id IS NULL OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR octet_length(p_payload::text) > 1048576 THEN
    RAISE EXCEPTION 'PAYROLL_INVALID: Invalid Phase 2 request.';
  END IF;
  PERFORM 1 FROM public.organizations WHERE id = p_organization_id AND status = 'active' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PAYROLL_FORBIDDEN: Active organization required.'; END IF;
  SELECT m.role_key INTO v_role FROM public.organization_memberships m WHERE m.organization_id=p_organization_id AND m.user_id=p_actor_id AND m.status='active' FOR SHARE;
  IF v_role NOT IN ('business_admin','super_admin') THEN RAISE EXCEPTION 'PAYROLL_FORBIDDEN: Payroll administrator required.'; END IF;

  IF p_action = 'save_statutory_rule' THEN
    IF p_payload->>'approval_status' IS NOT NULL OR p_payload->>'approved_by' IS NOT NULL OR p_payload->>'approval_instance_id' IS NOT NULL THEN
      RAISE EXCEPTION 'PAYROLL_INVALID: Rule approval fields are server managed.';
    END IF;
    SELECT coalesce(max(version),0)+1 INTO v_cycle FROM public.payroll_statutory_rule_versions
      WHERE organization_id=p_organization_id AND rule_key=p_payload->>'rule_key';
    IF EXISTS (SELECT 1 FROM public.payroll_statutory_rule_versions r WHERE r.organization_id=p_organization_id
      AND r.rule_key=p_payload->>'rule_key' AND r.approval_status='approved'
      AND daterange(r.effective_from,coalesce(r.effective_to,'infinity'::date),'[]') &&
          daterange((p_payload->>'effective_from')::date,coalesce((p_payload->>'effective_to')::date,'infinity'::date),'[]')) THEN
      RAISE EXCEPTION 'PAYROLL_RULE_OVERLAP: An approved rule version already covers that effective date.';
    END IF;
    INSERT INTO public.payroll_statutory_rule_versions(organization_id,rule_key,version,name,jurisdiction,category,effective_from,effective_to,
      eligibility,taxable_components,pensionable_components,excluded_components,config,calculation_order,rounding_policy,source_references,created_by)
    VALUES(p_organization_id,p_payload->>'rule_key',v_cycle,p_payload->>'name',p_payload->>'jurisdiction',p_payload->>'category',
      (p_payload->>'effective_from')::date,(p_payload->>'effective_to')::date,coalesce(p_payload->'eligibility','{}'::jsonb),
      ARRAY(SELECT jsonb_array_elements_text(coalesce(p_payload->'taxable_components','[]'::jsonb))),
      ARRAY(SELECT jsonb_array_elements_text(coalesce(p_payload->'pensionable_components','[]'::jsonb))),
      ARRAY(SELECT jsonb_array_elements_text(coalesce(p_payload->'excluded_components','[]'::jsonb))),p_payload->'config',
      coalesce((p_payload->>'calculation_order')::integer,100),p_payload->'rounding_policy',p_payload->'source_references',p_actor_id)
    RETURNING * INTO v_rule;
    v_event:='payroll.statutory_rule_drafted'; v_entity:=v_rule.id;
  ELSIF p_action IN ('submit_rule_for_approval','submit_period_for_approval') THEN
    v_workflow:=p_payload->'workflow_snapshot'; v_stage:=p_payload->'first_stage';
    IF jsonb_typeof(v_workflow) IS DISTINCT FROM 'object' OR jsonb_typeof(v_stage) IS DISTINCT FROM 'object' OR
       coalesce(v_stage->>'step_id','')='' OR coalesce(v_stage->>'stage_name','')='' OR
       (v_stage->>'assigned_approver_id' IS NULL AND coalesce(v_stage->>'assigned_role_key','')='') THEN
      RAISE EXCEPTION 'PAYROLL_INVALID: A validated workflow and assigned first approval stage are required.';
    END IF;
    IF v_stage->>'assigned_approver_id'=p_actor_id::text THEN RAISE EXCEPTION 'APPROVAL_SELF_APPROVAL: Requester cannot be their own approver.'; END IF;
    IF v_stage->>'assigned_role_key' IS NOT NULL AND v_stage->>'assigned_role_key' NOT IN ('business_admin','super_admin') THEN
      RAISE EXCEPTION 'PAYROLL_FORBIDDEN: Initial reviewer role must be a payroll administrator.';
    END IF;
    IF v_stage->>'assigned_approver_id' IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.organization_memberships m WHERE m.organization_id=p_organization_id
        AND m.user_id=(v_stage->>'assigned_approver_id')::uuid AND m.status='active'
        AND m.role_key IN ('business_admin','super_admin') AND m.user_id<>p_actor_id
    ) THEN RAISE EXCEPTION 'PAYROLL_FORBIDDEN: Initial reviewer must be a different active payroll administrator.'; END IF;
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(v_workflow->'steps','[]'::jsonb)) s
      WHERE s->>'id'=v_stage->>'step_id' AND s->>'type'='approval') THEN
      RAISE EXCEPTION 'PAYROLL_WORKFLOW_INVALID: Initial stage must exist in the workflow snapshot.';
    END IF;
    IF p_action='submit_rule_for_approval' THEN
      SELECT * INTO v_rule FROM public.payroll_statutory_rule_versions WHERE organization_id=p_organization_id AND id=(p_payload->>'rule_id')::uuid FOR UPDATE;
      IF NOT FOUND OR v_rule.approval_status NOT IN ('draft','rejected') THEN RAISE EXCEPTION 'PAYROLL_RULE_IMMUTABLE: Only a draft or rejected statutory rule can be submitted.'; END IF;
      v_cycle:=coalesce((SELECT max(cycle_number)+1 FROM public.approval_instances WHERE payroll_statutory_rule_version_id=v_rule.id),1);
      INSERT INTO public.approval_instances(organization_id,subject_type,subject_id,payroll_statutory_rule_version_id,requested_by,prevent_self_approval,
        workflow_snapshot,workflow_id,status,current_stage_order,current_step_id,cycle_number,started_at,created_at)
      VALUES(p_organization_id,'payroll_statutory_rule_version',v_rule.id,v_rule.id,p_actor_id,true,v_workflow,v_workflow->>'id','active',0,v_stage->>'step_id',v_cycle,now(),now())
      RETURNING id INTO v_instance;
      INSERT INTO public.approval_stage_instances(organization_id,approval_instance_id,stage_definition_id,stage_order,assignee_index,stage_name,status,
        assigned_approver_id,assigned_role_key,started_at,created_at)
      VALUES(p_organization_id,v_instance,v_stage->>'step_id',0,coalesce((v_stage->>'assignee_index')::integer,0),v_stage->>'stage_name','active',
        nullif(v_stage->>'assigned_approver_id','')::uuid,nullif(v_stage->>'assigned_role_key',''),now(),now()) RETURNING id INTO v_stage_id;
      UPDATE public.payroll_statutory_rule_versions SET approval_status='pending_approval',approval_instance_id=v_instance WHERE id=v_rule.id RETURNING * INTO v_rule;
      v_event:='payroll.statutory_rule_submitted'; v_entity:=v_rule.id;
      PERFORM public.server_record_audit_event(p_organization_id,p_actor_id,'authenticated_member',v_event,'payroll_statutory_rule_version',v_rule.id,'submit_for_approval',
        jsonb_build_object('rule_key',v_rule.rule_key,'rule_version',v_rule.version,'approval_instance_id',v_instance,'stage_instance_id',v_stage_id));
      RETURN jsonb_build_object('rule',to_jsonb(v_rule),'approval_instance_id',v_instance,'stage_instance_id',v_stage_id);
    ELSE
      SELECT * INTO v_period FROM public.payroll_periods WHERE organization_id=p_organization_id AND id=(p_payload->>'period_id')::uuid FOR UPDATE;
      IF NOT FOUND OR v_period.status<>'calculated' OR v_period.statutory_status<>'calculated' THEN RAISE EXCEPTION 'PAYROLL_NOT_READY: Period must have approved statutory calculations before submission.'; END IF;
      IF v_period.revision<>(p_payload->>'expected_revision')::integer THEN RAISE EXCEPTION 'PAYROLL_CONFLICT: Stale payroll period revision.'; END IF;
      v_cycle:=coalesce((SELECT max(cycle_number)+1 FROM public.approval_instances WHERE payroll_period_id=v_period.id),1);
      INSERT INTO public.approval_instances(organization_id,subject_type,subject_id,payroll_period_id,requested_by,prevent_self_approval,
        workflow_snapshot,workflow_id,status,current_stage_order,current_step_id,cycle_number,started_at,created_at)
      VALUES(p_organization_id,'payroll_period',v_period.id,v_period.id,p_actor_id,true,v_workflow,v_workflow->>'id','active',0,v_stage->>'step_id',v_cycle,now(),now())
      RETURNING id INTO v_instance;
      INSERT INTO public.approval_stage_instances(organization_id,approval_instance_id,stage_definition_id,stage_order,assignee_index,stage_name,status,
        assigned_approver_id,assigned_role_key,started_at,created_at)
      VALUES(p_organization_id,v_instance,v_stage->>'step_id',0,coalesce((v_stage->>'assignee_index')::integer,0),v_stage->>'stage_name','active',
        nullif(v_stage->>'assigned_approver_id','')::uuid,nullif(v_stage->>'assigned_role_key',''),now(),now()) RETURNING id INTO v_stage_id;
      UPDATE public.payroll_periods SET status='under_review',approval_instance_id=v_instance,revision=revision+1 WHERE id=v_period.id RETURNING * INTO v_period;
      v_event:='payroll.submitted_for_review'; v_entity:=v_period.id;
      PERFORM public.server_record_audit_event(p_organization_id,p_actor_id,'authenticated_member',v_event,'payroll_period',v_period.id,'submit_for_review',
        jsonb_build_object('period_id',v_period.id,'revision',v_period.revision,'approval_instance_id',v_instance,'stage_instance_id',v_stage_id));
      RETURN jsonb_build_object('period',to_jsonb(v_period),'approval_instance_id',v_instance,'stage_instance_id',v_stage_id);
    END IF;
  ELSE
    RAISE EXCEPTION 'PAYROLL_INVALID: Unsupported Phase 2 operation.';
  END IF;
  PERFORM public.server_record_audit_event(p_organization_id,p_actor_id,'authenticated_member',v_event,'payroll_statutory_rule_version',v_entity,p_action,
    jsonb_build_object('approval_status','draft'));
  RETURN to_jsonb(v_rule);
END;
$$;
REVOKE ALL ON FUNCTION public.payroll_phase2_write(text,uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.payroll_phase2_write(text,uuid,uuid,jsonb) TO service_role;

-- The shared approval service calls this typed subject branch for payroll. It writes to the
-- same approval_instances/stages/decisions tables and retains immutable decision history.
CREATE FUNCTION public.decide_approval_stage_for_payroll(
  p_organization_id uuid,
  p_stage_instance_id uuid,
  p_decision text,
  p_comment text DEFAULT NULL,
  p_next_step_id text DEFAULT NULL,
  p_next_stage_name text DEFAULT NULL,
  p_next_assignee_index integer DEFAULT 0,
  p_next_assigned_approver_id uuid DEFAULT NULL,
  p_next_assigned_role_key text DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_role text;
  v_stage public.approval_stage_instances%ROWTYPE;
  v_instance public.approval_instances%ROWTYPE;
  v_period public.payroll_periods%ROWTYPE;
  v_rule public.payroll_statutory_rule_versions%ROWTYPE;
  v_next uuid;
  v_decision uuid;
  v_instance_status text;
  v_status text;
  v_event text;
  v_entity uuid;
BEGIN
  IF v_actor IS NULL THEN RAISE EXCEPTION 'AUTHENTICATION_REQUIRED: Sign in is required.'; END IF;
  IF p_decision NOT IN ('approved','rejected','returned') THEN RAISE EXCEPTION 'INVALID_DECISION: Unsupported decision.'; END IF;
  IF p_decision='rejected' AND nullif(btrim(coalesce(p_comment,'')),'') IS NULL THEN RAISE EXCEPTION 'COMMENT_REQUIRED: A rejection reason is required.'; END IF;
  SELECT m.role_key INTO v_role FROM public.organization_memberships m JOIN public.organizations o ON o.id=m.organization_id
    WHERE m.organization_id=p_organization_id AND m.user_id=v_actor AND m.status='active' AND o.status='active';
  IF v_role NOT IN ('business_admin','super_admin') THEN RAISE EXCEPTION 'PAYROLL_FORBIDDEN: Payroll reviewer role required.'; END IF;
  SELECT * INTO v_stage FROM public.approval_stage_instances WHERE id=p_stage_instance_id AND organization_id=p_organization_id FOR UPDATE;
  IF NOT FOUND OR v_stage.status<>'active' THEN RAISE EXCEPTION 'APPROVAL_STAGE_NOT_ACTIVE: Active stage is required.'; END IF;
  SELECT * INTO v_instance FROM public.approval_instances WHERE id=v_stage.approval_instance_id AND organization_id=p_organization_id FOR UPDATE;
  IF NOT FOUND OR v_instance.status<>'active' OR v_instance.subject_type NOT IN ('payroll_period','payroll_statutory_rule_version') THEN
    RAISE EXCEPTION 'APPROVAL_SUBJECT_INVALID: Active payroll approval subject is required.';
  END IF;
  IF v_instance.prevent_self_approval AND v_instance.requested_by=v_actor THEN RAISE EXCEPTION 'APPROVAL_SELF_APPROVAL: Requester cannot approve their own payroll item.'; END IF;
  IF v_stage.assigned_approver_id IS NOT NULL AND v_stage.assigned_approver_id<>v_actor THEN RAISE EXCEPTION 'UNAUTHORIZED: User is not the assigned payroll reviewer.';
  ELSIF v_stage.assigned_role_key IS NOT NULL AND v_stage.assigned_role_key<>v_role THEN RAISE EXCEPTION 'UNAUTHORIZED: Role is not assigned to this payroll review.';
  ELSIF v_stage.assigned_approver_id IS NULL AND v_stage.assigned_role_key IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED: Payroll stage has no assignee.'; END IF;
  IF p_next_step_id IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(v_instance.workflow_snapshot->'steps','[]'::jsonb)) s
      WHERE s->>'id'=p_next_step_id AND s->>'type'='approval') THEN RAISE EXCEPTION 'APPROVAL_WORKFLOW_INVALID: Next stage is not in the saved workflow.'; END IF;
    IF p_next_assigned_role_key IS NOT NULL AND p_next_assigned_role_key NOT IN ('business_admin','super_admin') THEN RAISE EXCEPTION 'PAYROLL_FORBIDDEN: Payroll approvals can only be assigned to payroll administrators.'; END IF;
    IF p_next_assigned_approver_id IS NOT NULL THEN
      IF p_next_assigned_approver_id=v_instance.requested_by THEN RAISE EXCEPTION 'APPROVAL_SELF_APPROVAL: Requester cannot be assigned to their own approval.'; END IF;
      IF NOT EXISTS (SELECT 1 FROM public.organization_memberships m WHERE m.organization_id=p_organization_id AND m.user_id=p_next_assigned_approver_id AND m.status='active' AND m.role_key IN ('business_admin','super_admin')) THEN
        RAISE EXCEPTION 'PAYROLL_FORBIDDEN: Next reviewer must be an active payroll administrator.';
      END IF;
    END IF;
  END IF;
  IF v_instance.subject_type='payroll_period' THEN
    SELECT * INTO v_period FROM public.payroll_periods WHERE id=v_instance.payroll_period_id AND organization_id=p_organization_id FOR UPDATE;
    IF NOT FOUND OR v_period.status<>'under_review' OR v_period.approval_instance_id<>v_instance.id THEN RAISE EXCEPTION 'PAYROLL_REVIEW_STALE: Period is not linked to this active review.'; END IF;
    v_entity:=v_period.id;
  ELSE
    SELECT * INTO v_rule FROM public.payroll_statutory_rule_versions WHERE id=v_instance.payroll_statutory_rule_version_id AND organization_id=p_organization_id FOR UPDATE;
    IF NOT FOUND OR v_rule.approval_status<>'pending_approval' OR v_rule.approval_instance_id<>v_instance.id THEN RAISE EXCEPTION 'PAYROLL_RULE_REVIEW_STALE: Rule is not linked to this active review.'; END IF;
    v_entity:=v_rule.id;
  END IF;
  INSERT INTO public.approval_decisions(organization_id,stage_instance_id,approver_id,decision,comment)
    VALUES(p_organization_id,v_stage.id,v_actor,p_decision,nullif(btrim(coalesce(p_comment,'')),'')) RETURNING id INTO v_decision;
  UPDATE public.approval_stage_instances SET status=p_decision,completed_at=now() WHERE id=v_stage.id;
  IF p_next_step_id IS NOT NULL THEN
    INSERT INTO public.approval_stage_instances(organization_id,approval_instance_id,stage_definition_id,stage_order,assignee_index,stage_name,status,
      assigned_approver_id,assigned_role_key,started_at,created_at)
    VALUES(p_organization_id,v_instance.id,p_next_step_id,v_stage.stage_order+1,coalesce(p_next_assignee_index,0),
      coalesce(nullif(btrim(coalesce(p_next_stage_name,'')),''),'Approval Stage'),'active',p_next_assigned_approver_id,p_next_assigned_role_key,now(),now()) RETURNING id INTO v_next;
    UPDATE public.approval_instances SET current_stage_order=v_stage.stage_order+1,current_step_id=p_next_step_id WHERE id=v_instance.id;
    v_instance_status:='active'; v_status:='under_review';
  ELSE
    v_instance_status:=CASE WHEN p_decision='approved' THEN 'approved' WHEN p_decision='rejected' THEN 'rejected' ELSE 'returned' END;
    UPDATE public.approval_instances SET status=v_instance_status,completed_at=now() WHERE id=v_instance.id;
    IF v_instance.subject_type='payroll_period' THEN
      v_status:=CASE WHEN p_decision='approved' THEN 'approved' ELSE 'calculated' END;
      UPDATE public.payroll_periods SET status=v_status,revision=revision+1 WHERE id=v_period.id;
    ELSE
      v_status:=CASE WHEN p_decision='approved' THEN 'approved' ELSE 'rejected' END;
      UPDATE public.payroll_statutory_rule_versions SET approval_status=v_status,
        approved_by=CASE WHEN p_decision='approved' THEN v_actor ELSE NULL END,
        approved_at=CASE WHEN p_decision='approved' THEN now() ELSE NULL END
        WHERE id=v_rule.id;
    END IF;
  END IF;
  v_event:='approval.'||p_decision;
  PERFORM public.internal_record_audit_event(p_organization_id,v_event,v_instance.subject_type,v_entity,
    'approval_stage_'||p_decision,jsonb_build_object('approval_instance_id',v_instance.id,'cycle_number',v_instance.cycle_number,
      'stage_instance_id',v_stage.id,'stage_definition_id',v_stage.stage_definition_id,'stage_order',v_stage.stage_order,
      'decision_id',v_decision,'has_comment',(nullif(btrim(coalesce(p_comment,'')),'') IS NOT NULL),
      'next_stage_instance_id',v_next,'status',v_status));
  IF v_next IS NOT NULL THEN
    PERFORM public.internal_record_audit_event(p_organization_id,'workflow.stage_transitioned','approval_instance',v_instance.id,'transition_stage',
      jsonb_build_object('subject_type',v_instance.subject_type,'subject_id',v_entity,'decision_id',v_decision,
        'from_stage_instance_id',v_stage.id,'to_stage_instance_id',v_next,'to_step_id',p_next_step_id,'status',v_status));
  ELSE
    PERFORM public.internal_record_audit_event(p_organization_id,'workflow.completed','approval_instance',v_instance.id,'workflow_'||v_instance_status,
      jsonb_build_object('subject_type',v_instance.subject_type,'subject_id',v_entity,'decision_id',v_decision,'status',v_status));
  END IF;
  RETURN jsonb_build_object('decision_id',v_decision,'stage_instance_id',v_stage.id,'approval_instance_id',v_instance.id,
    'subject_type',v_instance.subject_type,'subject_id',v_instance.subject_id,'status',v_status,
    'instance_status',v_instance_status,'next_stage_instance_id',v_next);
END;
$$;
REVOKE ALL ON FUNCTION public.decide_approval_stage_for_payroll(uuid,uuid,text,text,text,text,integer,uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.decide_approval_stage_for_payroll(uuid,uuid,text,text,text,text,integer,uuid,text) TO authenticated;

COMMIT;
