BEGIN;

CREATE TABLE public.payroll_statutory_inputs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  period_id uuid NOT NULL,
  membership_id uuid NOT NULL REFERENCES public.organization_memberships(id),
  version integer NOT NULL CHECK (version > 0),
  draft_snapshot_hash text NOT NULL CHECK (draft_snapshot_hash ~ '^[a-f0-9]{64}$'),
  input jsonb NOT NULL CHECK (jsonb_typeof(input) = 'object'),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','verified')),
  created_by uuid NOT NULL REFERENCES public.profiles(id),
  verified_by uuid REFERENCES public.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  verified_at timestamptz,
  FOREIGN KEY (organization_id, period_id) REFERENCES public.payroll_periods(organization_id, id),
  UNIQUE (organization_id, period_id, membership_id, version),
  CHECK (status <> 'verified' OR (verified_by IS NOT NULL AND verified_by <> created_by AND verified_at IS NOT NULL))
);
CREATE INDEX payroll_statutory_inputs_lookup ON public.payroll_statutory_inputs(organization_id, period_id, membership_id, version DESC);
ALTER TABLE public.payroll_statutory_inputs ENABLE ROW LEVEL SECURITY;
CREATE POLICY payroll_statutory_inputs_admin_read ON public.payroll_statutory_inputs FOR SELECT TO authenticated
  USING (public.get_organization_role(organization_id) IN ('business_admin','super_admin'));
REVOKE ALL ON public.payroll_statutory_inputs FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.payroll_statutory_inputs TO authenticated, service_role;

CREATE FUNCTION public.payroll_statutory_input_history() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'DELETE' OR OLD.status = 'verified' OR NEW.input IS DISTINCT FROM OLD.input OR
     NEW.organization_id <> OLD.organization_id OR NEW.period_id <> OLD.period_id OR
     NEW.membership_id <> OLD.membership_id OR NEW.version <> OLD.version OR NEW.created_by <> OLD.created_by OR
     NEW.draft_snapshot_hash <> OLD.draft_snapshot_hash OR
     NEW.status <> 'verified' OR NEW.verified_by IS NULL OR NEW.verified_by = OLD.created_by THEN
    RAISE EXCEPTION 'PAYROLL_IMMUTABLE: Statutory input versions are append-only and require a separate verifier.';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.payroll_statutory_input_history() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER payroll_statutory_input_history BEFORE UPDATE OR DELETE ON public.payroll_statutory_inputs
  FOR EACH ROW EXECUTE FUNCTION public.payroll_statutory_input_history();

-- Existing draft writes must clear any previous statutory assessment. Review also
-- verifies complete employee snapshots, rather than trusting only a period flag.
CREATE FUNCTION public.payroll_phase3_period_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE v_count integer; v_invalid integer; v_expected integer; v_net numeric;
BEGIN
  IF NEW.status = 'draft' OR (NEW.status = 'calculated' AND NEW.calculation_definition->>'version' = 'payroll-draft-v1') THEN
    NEW.statutory_status := 'not_assessed';
    NEW.statutory_rule_versions := '[]'::jsonb;
  END IF;
  IF NEW.status IN ('under_review','approved') AND OLD.status IS DISTINCT FROM NEW.status THEN
    IF NEW.statutory_status <> 'calculated' OR NEW.calculation_definition->>'version' <> 'payroll-statutory-monthly-v1'
       OR NEW.totals IS NULL OR jsonb_typeof(NEW.statutory_rule_versions) <> 'array'
       OR jsonb_array_length(NEW.statutory_rule_versions) < 2 THEN
      RAISE EXCEPTION 'PAYROLL_NOT_READY: Complete statutory assessment is required before review.';
    END IF;
    SELECT count(*), count(*) FILTER (WHERE input_snapshot->'statutory'->>'status' IS DISTINCT FROM 'calculated'
      OR breakdown->>'net_pay' IS NULL OR breakdown->>'paye' IS NULL OR breakdown->>'employee_pension' IS NULL
      OR breakdown->>'employer_pension' IS NULL) INTO v_count, v_invalid
      FROM public.payroll_results WHERE organization_id = NEW.organization_id AND period_id = NEW.id;
    SELECT count(*) INTO v_expected FROM (
      SELECT DISTINCT ON (membership_id) * FROM public.payroll_compensation_versions
      WHERE organization_id=NEW.organization_id AND effective_from <= NEW.starts_on ORDER BY membership_id,effective_from DESC,version DESC
    ) latest WHERE eligible AND employment_status <> 'terminated';
    SELECT sum((breakdown->>'net_pay')::numeric) INTO v_net FROM public.payroll_results WHERE organization_id=NEW.organization_id AND period_id=NEW.id;
    IF v_count < 1 OR v_count <> v_expected OR v_invalid > 0 OR v_net IS DISTINCT FROM (NEW.totals->>'net_pay')::numeric THEN
      RAISE EXCEPTION 'PAYROLL_NOT_READY: Employee statutory results or totals are incomplete.';
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(NEW.statutory_rule_versions) AS rule_ref
      LEFT JOIN public.payroll_statutory_rule_versions rule ON rule.organization_id = NEW.organization_id
        AND rule.id::text = rule_ref->>'id' AND rule.version = (rule_ref->>'version')::integer
      WHERE rule.id IS NULL OR rule.approval_status <> 'approved' OR rule.effective_from > NEW.starts_on
        OR (rule.effective_to IS NOT NULL AND rule.effective_to < NEW.ends_on)) THEN
      RAISE EXCEPTION 'PAYROLL_NOT_READY: A statutory rule is no longer approved or effective.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.payroll_phase3_period_guard() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER payroll_phase3_period_guard BEFORE UPDATE ON public.payroll_periods
  FOR EACH ROW EXECUTE FUNCTION public.payroll_phase3_period_guard();

CREATE FUNCTION public.payroll_phase3_write(p_action text,p_organization_id uuid,p_actor_id uuid,p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_period public.payroll_periods%ROWTYPE;
  v_input public.payroll_statutory_inputs%ROWTYPE;
  v_role text;
  v_member uuid;
  v_version integer;
  v_calculation jsonb;
  v_result jsonb;
  v_expected jsonb;
  v_actual jsonb;
  v_ids jsonb;
  v_key text;
  v_sum numeric;
  v_prior jsonb;
  v_event text;
  v_entity uuid;
BEGIN
  IF p_actor_id IS NULL OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR octet_length(p_payload::text) > 16777216 THEN
    RAISE EXCEPTION 'PAYROLL_INVALID: Invalid server request.';
  END IF;
  PERFORM 1 FROM public.organizations WHERE id=p_organization_id AND status='active' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PAYROLL_FORBIDDEN: Active organization required.'; END IF;
  SELECT role_key INTO v_role FROM public.organization_memberships WHERE organization_id=p_organization_id AND user_id=p_actor_id AND status='active' FOR SHARE;
  IF v_role NOT IN ('business_admin','super_admin') OR v_role IS NULL THEN RAISE EXCEPTION 'PAYROLL_FORBIDDEN: Payroll administrator required.'; END IF;
  IF p_action = 'save_input' THEN
    SELECT * INTO v_period FROM public.payroll_periods WHERE organization_id=p_organization_id AND id=(p_payload->>'period_id')::uuid FOR UPDATE;
    IF NOT FOUND OR v_period.status <> 'calculated' OR v_period.statutory_status <> 'not_assessed' THEN RAISE EXCEPTION 'PAYROLL_NOT_READY: Unassessed calculated period required.'; END IF;
    v_member := (p_payload->>'membership_id')::uuid;
    IF jsonb_typeof(p_payload->'input') <> 'object' OR NOT EXISTS (
      SELECT 1 FROM public.payroll_results WHERE organization_id=p_organization_id AND period_id=v_period.id AND membership_id=v_member
    ) THEN RAISE EXCEPTION 'PAYROLL_INVALID: Employee input is not part of this draft.'; END IF;
    SELECT coalesce(max(version),0)+1 INTO v_version FROM public.payroll_statutory_inputs
      WHERE organization_id=p_organization_id AND period_id=v_period.id AND membership_id=v_member;
    INSERT INTO public.payroll_statutory_inputs(organization_id,period_id,membership_id,version,draft_snapshot_hash,input,created_by)
      VALUES(p_organization_id,v_period.id,v_member,v_version,v_period.snapshot_hash,p_payload->'input',p_actor_id) RETURNING * INTO v_input;
    v_event := 'payroll.statutory_input_created'; v_entity := v_input.id; v_result := to_jsonb(v_input);
  ELSIF p_action = 'verify_input' THEN
    SELECT * INTO v_input FROM public.payroll_statutory_inputs WHERE organization_id=p_organization_id AND id=(p_payload->>'input_id')::uuid FOR UPDATE;
    IF NOT FOUND OR v_input.status <> 'draft' OR v_input.created_by=p_actor_id THEN RAISE EXCEPTION 'PAYROLL_FORBIDDEN: A different administrator must verify the latest draft input.'; END IF;
    SELECT * INTO v_period FROM public.payroll_periods WHERE organization_id=p_organization_id AND id=v_input.period_id FOR UPDATE;
    IF v_period.status <> 'calculated' OR v_period.statutory_status <> 'not_assessed' OR v_period.snapshot_hash IS DISTINCT FROM v_input.draft_snapshot_hash OR
       EXISTS (SELECT 1 FROM public.payroll_statutory_inputs WHERE organization_id=p_organization_id AND period_id=v_input.period_id AND membership_id=v_input.membership_id AND version > v_input.version) THEN
      RAISE EXCEPTION 'PAYROLL_CONFLICT: Input or period changed before verification.';
    END IF;
    UPDATE public.payroll_statutory_inputs SET status='verified',verified_by=p_actor_id,verified_at=now() WHERE id=v_input.id RETURNING * INTO v_input;
    v_event := 'payroll.statutory_input_verified'; v_entity := v_input.id; v_result := to_jsonb(v_input);
  ELSIF p_action = 'commit_statutory' THEN
    SELECT * INTO v_period FROM public.payroll_periods WHERE organization_id=p_organization_id AND id=(p_payload->>'period_id')::uuid FOR UPDATE;
    IF NOT FOUND OR v_period.status <> 'calculated' OR v_period.statutory_status <> 'not_assessed' THEN RAISE EXCEPTION 'PAYROLL_NOT_READY: An unassessed calculated draft is required.'; END IF;
    IF v_period.revision <> (p_payload->>'expected_revision')::integer OR v_period.snapshot_hash IS DISTINCT FROM p_payload->>'expected_draft_hash' THEN RAISE EXCEPTION 'PAYROLL_CONFLICT: Draft changed before statutory assessment.'; END IF;
    IF EXISTS (SELECT 1 FROM public.payroll_periods WHERE organization_id=p_organization_id AND starts_on > v_period.starts_on
      AND starts_on < (date_trunc('year',v_period.starts_on)::date + interval '1 year')::date AND status='approved') THEN
      RAISE EXCEPTION 'PAYROLL_CONFLICT: Later approved payroll blocks historical assessment.';
    END IF;
    SELECT coalesce(jsonb_agg(id::text ORDER BY id::text COLLATE "C"),'[]') INTO v_ids FROM public.payroll_compensation_versions WHERE organization_id=p_organization_id;
    IF v_ids IS DISTINCT FROM p_payload->'source_ids' THEN RAISE EXCEPTION 'PAYROLL_CONFLICT: Compensation source changed.'; END IF;
    v_calculation := p_payload->'calculation';
    IF jsonb_typeof(v_calculation->'results') <> 'array' OR jsonb_array_length(v_calculation->'results') NOT BETWEEN 1 AND 200
       OR v_calculation->'definition'->>'version' <> 'payroll-statutory-monthly-v1'
       OR jsonb_typeof(v_calculation->'totals') <> 'object'
       OR jsonb_typeof(v_calculation->'rule_versions') <> 'array'
       OR coalesce(v_calculation->>'snapshot_hash','') !~ '^[a-f0-9]{64}$' THEN
      RAISE EXCEPTION 'PAYROLL_INVALID: Invalid monthly statutory calculation manifest.';
    END IF;
    SELECT coalesce(jsonb_agg(id::text ORDER BY id::text COLLATE "C"),'[]') INTO v_expected FROM (
      SELECT DISTINCT ON (membership_id) * FROM public.payroll_compensation_versions
      WHERE organization_id=p_organization_id AND effective_from <= v_period.starts_on ORDER BY membership_id,effective_from DESC,version DESC
    ) latest WHERE eligible AND employment_status <> 'terminated';
    SELECT coalesce(jsonb_agg(r->>'compensation_id' ORDER BY (r->>'compensation_id') COLLATE "C"),'[]') INTO v_actual FROM jsonb_array_elements(v_calculation->'results') r;
    IF v_expected IS DISTINCT FROM v_actual THEN RAISE EXCEPTION 'PAYROLL_CONFLICT: Eligible employee set changed.'; END IF;
    SELECT coalesce(jsonb_agg(id::text ORDER BY id::text COLLATE "C"),'[]') INTO v_ids FROM (
      SELECT DISTINCT ON (membership_id) * FROM public.payroll_statutory_inputs WHERE organization_id=p_organization_id AND period_id=v_period.id
      ORDER BY membership_id,version DESC
    ) latest WHERE status='verified' AND verified_by IS NOT NULL AND verified_by<>created_by AND draft_snapshot_hash=v_period.snapshot_hash;
    IF v_ids IS DISTINCT FROM p_payload->'input_ids' OR jsonb_array_length(v_ids) <> jsonb_array_length(v_calculation->'results') THEN
      RAISE EXCEPTION 'PAYROLL_CONFLICT: Current verified employee inputs are incomplete or changed.';
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_calculation->'rule_versions') AS rule_ref
      LEFT JOIN public.payroll_statutory_rule_versions rule ON rule.organization_id=p_organization_id
        AND rule.id::text=rule_ref->>'id' AND rule.version=(rule_ref->>'version')::integer
      WHERE rule.id IS NULL OR rule.approval_status<>'approved' OR rule.effective_from>v_period.starts_on OR (rule.effective_to IS NOT NULL AND rule.effective_to<v_period.ends_on)) THEN
      RAISE EXCEPTION 'PAYROLL_CONFLICT: Statutory rule changed or is not effective.';
    END IF;
    FOR v_result IN SELECT * FROM jsonb_array_elements(v_calculation->'results') LOOP
      v_member := (v_result->>'membership_id')::uuid;
      SELECT * INTO v_input FROM public.payroll_statutory_inputs WHERE organization_id=p_organization_id AND period_id=v_period.id AND membership_id=v_member ORDER BY version DESC LIMIT 1;
      IF NOT FOUND OR v_input.status<>'verified' OR v_input.draft_snapshot_hash IS DISTINCT FROM v_period.snapshot_hash OR v_result->'input_snapshot'->'statutory'->>'status' <> 'calculated'
         OR v_result->'input_snapshot'->'statutory_inputs'->>'input_record_id' IS DISTINCT FROM v_input.id::text
         OR v_result->'input_snapshot'->'statutory_inputs'->>'input_record_version' IS DISTINCT FROM v_input.version::text
         OR v_result->'input_snapshot'->'statutory_inputs'->'policy'->>'employment_category' IS DISTINCT FROM v_input.input->>'employment_category'
         OR v_result->'input_snapshot'->'statutory_inputs'->'policy'->>'tax_jurisdiction' IS DISTINCT FROM v_input.input->>'tax_jurisdiction'
         OR v_result->'input_snapshot'->'statutory_inputs'->'policy'->'current_reliefs' IS DISTINCT FROM v_input.input->'current_reliefs'
         OR v_result->'input_snapshot'->'statutory_inputs'->'policy'->>'relief_evidence_reference' IS DISTINCT FROM v_input.input->>'relief_evidence_reference' THEN
        RAISE EXCEPTION 'PAYROLL_CONFLICT: Employee statutory snapshot differs from verified source.';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.organization_memberships WHERE organization_id=p_organization_id AND id=v_member AND status='active') THEN RAISE EXCEPTION 'PAYROLL_CONFLICT: Employee membership changed.'; END IF;
      IF NOT EXISTS (SELECT 1 FROM public.payroll_results WHERE organization_id=p_organization_id AND period_id=v_period.id AND membership_id=v_member AND compensation_id=(v_result->>'compensation_id')::uuid) THEN RAISE EXCEPTION 'PAYROLL_CONFLICT: Draft employee result changed.'; END IF;
      IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_calculation->'rule_versions') rule_ref WHERE rule_ref->>'id'=v_result->'input_snapshot'->'statutory'->'paye'->>'rule_id') OR
         NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_calculation->'rule_versions') rule_ref WHERE rule_ref->>'id'=v_result->'input_snapshot'->'statutory'->'pension'->>'rule_id') THEN
        RAISE EXCEPTION 'PAYROLL_INVALID: Employee statutory rule references are incomplete.';
      END IF;
      IF v_result->'input_snapshot'->'statutory'->'paye'->>'source_period_id' IS NOT NULL THEN
        SELECT r.input_snapshot->'statutory'->'paye' INTO v_prior FROM public.payroll_results r
          JOIN public.payroll_periods p ON p.organization_id=r.organization_id AND p.id=r.period_id
          WHERE r.organization_id=p_organization_id AND r.membership_id=v_member
            AND r.period_id=(v_result->'input_snapshot'->'statutory'->'paye'->>'source_period_id')::uuid
            AND p.status='approved' AND p.statutory_status='calculated'
            AND p.starts_on >= date_trunc('year',v_period.starts_on)::date AND p.starts_on < v_period.starts_on;
        IF v_prior IS NULL OR v_result->'input_snapshot'->'statutory_inputs'->'ytd'->>'gross_emoluments' IS DISTINCT FROM v_prior->>'cumulative_gross_emoluments' OR
           v_result->'input_snapshot'->'statutory_inputs'->'ytd'->>'paye_withheld' IS DISTINCT FROM v_prior->>'cumulative_paye_withheld' OR
           v_result->'input_snapshot'->'statutory_inputs'->'ytd'->'reliefs' IS DISTINCT FROM v_prior->'cumulative_relief_claims' THEN
          RAISE EXCEPTION 'PAYROLL_CONFLICT: Claimed approved YTD source is missing or changed.';
        END IF;
      ELSE
        IF v_input.input->'opening_ytd' IS NULL OR v_result->'input_snapshot'->'statutory_inputs'->'ytd' IS DISTINCT FROM v_input.input->'opening_ytd' OR
           EXISTS (SELECT 1 FROM public.payroll_results r JOIN public.payroll_periods p ON p.organization_id=r.organization_id AND p.id=r.period_id
             WHERE r.organization_id=p_organization_id AND r.membership_id=v_member AND p.status='approved'
               AND p.starts_on >= date_trunc('year',v_period.starts_on)::date AND p.starts_on < v_period.starts_on) THEN
          RAISE EXCEPTION 'PAYROLL_CONFLICT: Verified opening YTD is missing or approved history already exists.';
        END IF;
      END IF;
      IF (v_result->'breakdown'->>'gross')::numeric - (v_result->'breakdown'->>'statutory_deductions')::numeric <> (v_result->'breakdown'->>'net_pay')::numeric OR
         (v_result->'breakdown'->>'deductions')::numeric + (v_result->'breakdown'->>'employee_pension')::numeric + (v_result->'breakdown'->>'paye')::numeric <> (v_result->'breakdown'->>'statutory_deductions')::numeric OR
         (v_result->'breakdown'->>'employer_cost')::numeric <> (v_result->'breakdown'->>'gross')::numeric + (v_result->'breakdown'->>'employer_contributions')::numeric + (v_result->'breakdown'->>'employer_pension')::numeric THEN
        RAISE EXCEPTION 'PAYROLL_INVALID: Employee statutory amounts do not reconcile.';
      END IF;
    END LOOP;
    FOREACH v_key IN ARRAY ARRAY['gross','taxable_gross_current','paye','employee_pension','employer_pension','statutory_deductions','net_pay','employer_cost'] LOOP
      SELECT coalesce(sum((r->'breakdown'->>v_key)::numeric),0) INTO v_sum FROM jsonb_array_elements(v_calculation->'results') r;
      IF v_sum IS DISTINCT FROM (v_calculation->'totals'->>v_key)::numeric THEN RAISE EXCEPTION 'PAYROLL_INVALID: Statutory totals do not reconcile.'; END IF;
    END LOOP;
    DELETE FROM public.payroll_results WHERE organization_id=p_organization_id AND period_id=v_period.id;
    FOR v_result IN SELECT * FROM jsonb_array_elements(v_calculation->'results') LOOP
      INSERT INTO public.payroll_results(organization_id,period_id,membership_id,compensation_id,input_snapshot,breakdown)
      VALUES(p_organization_id,v_period.id,(v_result->>'membership_id')::uuid,(v_result->>'compensation_id')::uuid,v_result->'input_snapshot',v_result->'breakdown');
    END LOOP;
    UPDATE public.payroll_periods SET revision=revision+1,statutory_status='calculated',statutory_rule_versions=v_calculation->'rule_versions',
      calculation_definition=v_calculation->'definition',totals=v_calculation->'totals',snapshot_hash=v_calculation->>'snapshot_hash',calculated_at=now(),calculated_by=p_actor_id
      WHERE organization_id=p_organization_id AND id=v_period.id RETURNING * INTO v_period;
    v_event := 'payroll.statutory_calculated'; v_entity := v_period.id; v_result := to_jsonb(v_period);
  ELSE
    RAISE EXCEPTION 'PAYROLL_INVALID: Unsupported Phase 3 operation.';
  END IF;
  PERFORM public.server_record_audit_event(p_organization_id,p_actor_id,'authenticated_member',v_event,'payroll',v_entity,p_action,
    jsonb_build_object('phase','monthly_statutory','period_id',coalesce(v_period.id::text,'')));
  RETURN v_result;
END;
$$;
REVOKE ALL ON FUNCTION public.payroll_phase3_write(text,uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.payroll_phase3_write(text,uuid,uuid,jsonb) TO service_role;
COMMIT;
