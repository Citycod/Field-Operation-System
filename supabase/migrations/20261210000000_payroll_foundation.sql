-- Payroll foundation only. No statutory rates, employee directory or approval engine.
-- Review/apply in an approved development database; this file does not deploy itself.
BEGIN;

CREATE UNIQUE INDEX IF NOT EXISTS organization_memberships_org_id_unique
  ON public.organization_memberships (organization_id, id);

CREATE FUNCTION public.payroll_components_valid(value jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE WHEN jsonb_typeof(value) IS DISTINCT FROM 'array' THEN false ELSE
    jsonb_array_length(value) <= 32 AND
    NOT EXISTS (SELECT 1 FROM jsonb_array_elements(value) c WHERE
      jsonb_typeof(c) IS DISTINCT FROM 'object' OR
      jsonb_typeof(c->'amount') IS DISTINCT FROM 'string' OR
      coalesce(c->>'amount', '') !~ '^[0-9]+([.][0-9]+)?$' OR length(c->>'amount') > 80 OR
      coalesce(c->>'key', '') !~ '^[a-z][a-z0-9_]{0,39}$' OR
      coalesce(length(btrim(c->>'label')), 0) NOT BETWEEN 1 AND 120 OR
      coalesce(c->>'tax_treatment', '') NOT IN ('ordinary', 'exclude_from_draft_taxable')) AND
    (SELECT count(*) = count(DISTINCT c->>'key') FROM jsonb_array_elements(value) c)
  END;
$$;
REVOKE ALL ON FUNCTION public.payroll_components_valid(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.payroll_components_valid(jsonb) TO authenticated, service_role;

CREATE TABLE public.payroll_compensation_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  membership_id uuid NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  employee_reference text NOT NULL CHECK (length(btrim(employee_reference)) BETWEEN 1 AND 120),
  employment_status text NOT NULL CHECK (employment_status IN ('employed', 'on_leave', 'terminated')),
  department text CHECK (length(department) <= 120),
  designation text CHECK (length(designation) <= 120),
  salary_structure text NOT NULL CHECK (length(btrim(salary_structure)) BETWEEN 1 AND 120),
  frequency text NOT NULL DEFAULT 'monthly' CHECK (frequency = 'monthly'),
  effective_from date NOT NULL,
  eligible boolean NOT NULL,
  basic_salary text NOT NULL CHECK (basic_salary ~ '^[0-9]+([.][0-9]+)?$' AND length(basic_salary) <= 80),
  allowances jsonb NOT NULL DEFAULT '[]' CHECK (public.payroll_components_valid(allowances)),
  deductions jsonb NOT NULL DEFAULT '[]' CHECK (public.payroll_components_valid(deductions)),
  employer_contributions jsonb NOT NULL DEFAULT '[]' CHECK (public.payroll_components_valid(employer_contributions)),
  created_by uuid NOT NULL REFERENCES public.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (NOT eligible OR employment_status <> 'terminated'),
  FOREIGN KEY (organization_id, membership_id) REFERENCES public.organization_memberships(organization_id, id),
  UNIQUE (organization_id, membership_id, version),
  UNIQUE (organization_id, id, membership_id)
);
CREATE INDEX payroll_compensation_effective ON public.payroll_compensation_versions(organization_id, membership_id, effective_from DESC, version DESC);

CREATE TABLE public.payroll_periods (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  starts_on date NOT NULL,
  ends_on date NOT NULL,
  frequency text NOT NULL DEFAULT 'monthly' CHECK (frequency = 'monthly'),
  currency text NOT NULL DEFAULT 'NGN' CHECK (currency = 'NGN'),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'calculated', 'under_review', 'approved', 'finalized')),
  revision integer NOT NULL DEFAULT 0 CHECK (revision >= 0),
  decimal_policy jsonb CHECK (decimal_policy IS NULL OR jsonb_typeof(decimal_policy) = 'object'),
  calculation_definition jsonb,
  totals jsonb,
  snapshot_hash text CHECK (snapshot_hash IS NULL OR snapshot_hash ~ '^[a-f0-9]{64}$'),
  statutory_status text NOT NULL DEFAULT 'not_assessed' CHECK (statutory_status = 'not_assessed'),
  created_by uuid NOT NULL REFERENCES public.profiles(id),
  calculated_by uuid REFERENCES public.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  calculated_at timestamptz,
  CHECK (extract(day FROM starts_on) = 1 AND ends_on = (starts_on + interval '1 month - 1 day')::date),
  UNIQUE (organization_id, starts_on, ends_on),
  UNIQUE (organization_id, id)
);
CREATE TABLE public.payroll_results (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  period_id uuid NOT NULL,
  membership_id uuid NOT NULL,
  compensation_id uuid NOT NULL,
  input_snapshot jsonb NOT NULL CHECK (jsonb_typeof(input_snapshot) = 'object'),
  breakdown jsonb NOT NULL CHECK (jsonb_typeof(breakdown) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, period_id) REFERENCES public.payroll_periods(organization_id, id),
  FOREIGN KEY (organization_id, compensation_id, membership_id) REFERENCES public.payroll_compensation_versions(organization_id, id, membership_id),
  UNIQUE (organization_id, period_id, membership_id)
);

ALTER TABLE public.payroll_compensation_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payroll_periods ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payroll_results ENABLE ROW LEVEL SECURITY;
CREATE POLICY payroll_compensation_admin_read ON public.payroll_compensation_versions FOR SELECT TO authenticated
  USING (public.get_organization_role(organization_id) IN ('business_admin', 'super_admin'));
CREATE POLICY payroll_period_admin_read ON public.payroll_periods FOR SELECT TO authenticated
  USING (public.get_organization_role(organization_id) IN ('business_admin', 'super_admin'));
CREATE POLICY payroll_result_admin_read ON public.payroll_results FOR SELECT TO authenticated
  USING (public.get_organization_role(organization_id) IN ('business_admin', 'super_admin'));
REVOKE ALL ON public.payroll_compensation_versions, public.payroll_periods, public.payroll_results FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.payroll_compensation_versions, public.payroll_periods, public.payroll_results TO authenticated, service_role;

CREATE FUNCTION public.payroll_preserve_history()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE v_status text;
BEGIN
  IF TG_TABLE_NAME = 'payroll_compensation_versions' THEN
    RAISE EXCEPTION 'PAYROLL_IMMUTABLE: Compensation changes require a new effective-dated version.';
  ELSIF TG_TABLE_NAME = 'payroll_periods' THEN
    IF OLD.status NOT IN ('draft', 'calculated') THEN
      RAISE EXCEPTION 'PAYROLL_IMMUTABLE: Reviewed/finalized history is protected.';
    END IF;
  ELSE
    IF TG_OP <> 'INSERT' THEN
      SELECT status INTO v_status FROM public.payroll_periods WHERE organization_id = OLD.organization_id AND id = OLD.period_id;
      IF v_status NOT IN ('draft', 'calculated') THEN RAISE EXCEPTION 'PAYROLL_IMMUTABLE: Result history is protected.'; END IF;
    END IF;
    IF TG_OP <> 'DELETE' THEN
      SELECT status INTO v_status FROM public.payroll_periods WHERE organization_id = NEW.organization_id AND id = NEW.period_id;
      IF v_status NOT IN ('draft', 'calculated') THEN RAISE EXCEPTION 'PAYROLL_IMMUTABLE: Result history is protected.'; END IF;
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.payroll_preserve_history() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER payroll_compensation_history BEFORE UPDATE OR DELETE ON public.payroll_compensation_versions FOR EACH ROW EXECUTE FUNCTION public.payroll_preserve_history();
CREATE TRIGGER payroll_period_history BEFORE UPDATE OR DELETE ON public.payroll_periods FOR EACH ROW EXECUTE FUNCTION public.payroll_preserve_history();
CREATE TRIGGER payroll_result_history BEFORE INSERT OR UPDATE OR DELETE ON public.payroll_results FOR EACH ROW EXECUTE FUNCTION public.payroll_preserve_history();

-- Service-only writes: browsers cannot submit calculated totals directly through SQL/RPC.
-- Authenticated reads still use the session client and RLS. The server resolves p_actor_id.
CREATE FUNCTION public.payroll_foundation_write(p_action text, p_organization_id uuid, p_actor_id uuid, p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_period public.payroll_periods%ROWTYPE;
  v_profile public.payroll_compensation_versions%ROWTYPE;
  v_sources jsonb;
  v_expected jsonb;
  v_actual jsonb;
  v_result jsonb;
  v_member uuid;
  v_role text;
  v_calculation jsonb;
  v_event text;
  v_entity uuid;
  v_version integer;
BEGIN
  IF p_actor_id IS NULL OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR octet_length(p_payload::text) > 16777216 THEN
    RAISE EXCEPTION 'PAYROLL_INVALID: Invalid server request.';
  END IF;
  -- One tenant lock serializes profile changes, period creation and source validation/commit.
  PERFORM 1 FROM public.organizations WHERE id = p_organization_id AND status = 'active' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PAYROLL_FORBIDDEN: Active organization required.'; END IF;
  SELECT role_key INTO v_role FROM public.organization_memberships
    WHERE organization_id = p_organization_id AND user_id = p_actor_id AND status = 'active' FOR SHARE;
  IF v_role IS NULL OR v_role NOT IN ('business_admin', 'super_admin') THEN RAISE EXCEPTION 'PAYROLL_FORBIDDEN: Payroll administrator required.'; END IF;

  IF p_action = 'save_compensation' THEN
    v_member := (p_payload->>'membership_id')::uuid;
    PERFORM 1 FROM public.organization_memberships WHERE organization_id = p_organization_id AND id = v_member AND
      (status = 'active' OR (status = 'disabled' AND NOT (p_payload->>'eligible')::boolean AND p_payload->>'employment_status' = 'terminated')) FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'PAYROLL_FORBIDDEN: Active employee membership required.'; END IF;
    IF EXISTS (SELECT 1 FROM public.payroll_compensation_versions WHERE organization_id = p_organization_id AND
      ((employee_reference = p_payload->>'employee_reference' AND membership_id <> v_member) OR
       (membership_id = v_member AND employee_reference <> p_payload->>'employee_reference'))) THEN
      RAISE EXCEPTION 'PAYROLL_INVALID: Employee reference must be stable and unique within the organization.';
    END IF;
    IF EXISTS (SELECT 1 FROM public.payroll_compensation_versions c WHERE c.organization_id = p_organization_id AND c.membership_id = v_member AND
      (to_jsonb(c) - ARRAY['id','organization_id','version','created_by','created_at']) = p_payload) THEN
      RAISE EXCEPTION 'duplicate key: Identical compensation version already exists.' USING ERRCODE = '23505';
    END IF;
    SELECT coalesce(max(version),0) + 1 INTO v_version FROM public.payroll_compensation_versions WHERE organization_id = p_organization_id AND membership_id = v_member;
    INSERT INTO public.payroll_compensation_versions(organization_id, membership_id, version, employee_reference, employment_status, department, designation, salary_structure, frequency, effective_from, eligible, basic_salary, allowances, deductions, employer_contributions, created_by)
    VALUES(p_organization_id, v_member, v_version, p_payload->>'employee_reference', p_payload->>'employment_status', p_payload->>'department', p_payload->>'designation', p_payload->>'salary_structure', p_payload->>'frequency', (p_payload->>'effective_from')::date, (p_payload->>'eligible')::boolean, p_payload->>'basic_salary', p_payload->'allowances', p_payload->'deductions', p_payload->'employer_contributions', p_actor_id)
    RETURNING * INTO v_profile;
    DELETE FROM public.payroll_results r USING public.payroll_periods p
      WHERE r.organization_id = p_organization_id AND p.organization_id = r.organization_id AND p.id = r.period_id
        AND p.status = 'calculated' AND p.ends_on >= v_profile.effective_from;
    UPDATE public.payroll_periods SET status = 'draft', revision = revision + 1,
      calculation_definition = NULL, totals = NULL, snapshot_hash = NULL, calculated_at = NULL, calculated_by = NULL
      WHERE organization_id = p_organization_id AND status = 'calculated' AND ends_on >= v_profile.effective_from;
    v_event := 'payroll.compensation_created'; v_entity := v_profile.id;
    v_result := to_jsonb(v_profile);
  ELSIF p_action = 'create_period' THEN
    INSERT INTO public.payroll_periods(organization_id, starts_on, ends_on, decimal_policy, created_by)
    VALUES(p_organization_id, (p_payload->>'starts_on')::date, (p_payload->>'ends_on')::date, nullif(p_payload->'policy', 'null'::jsonb), p_actor_id)
    RETURNING * INTO v_period;
    v_event := 'payroll.period_created'; v_entity := v_period.id;
    v_result := to_jsonb(v_period);
  ELSIF p_action = 'configure_period' THEN
    SELECT * INTO v_period FROM public.payroll_periods WHERE organization_id = p_organization_id AND id = (p_payload->>'period_id')::uuid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'PAYROLL_NOT_FOUND: Period not found.'; END IF;
    IF v_period.status NOT IN ('draft', 'calculated') THEN RAISE EXCEPTION 'PAYROLL_IMMUTABLE: Payroll history is protected.'; END IF;
    IF v_period.revision <> (p_payload->>'expected_revision')::integer THEN RAISE EXCEPTION 'PAYROLL_CONFLICT: Stale period revision.'; END IF;
    DELETE FROM public.payroll_results WHERE organization_id = p_organization_id AND period_id = v_period.id;
    UPDATE public.payroll_periods SET status = 'draft', revision = revision + 1, decimal_policy = nullif(p_payload->'policy', 'null'::jsonb), calculation_definition = NULL, totals = NULL, snapshot_hash = NULL, calculated_at = NULL, calculated_by = NULL
      WHERE organization_id = p_organization_id AND id = v_period.id RETURNING * INTO v_period;
    v_event := 'payroll.policy_configured'; v_entity := v_period.id; v_result := to_jsonb(v_period);
  ELSIF p_action = 'commit_calculation' THEN
    SELECT * INTO v_period FROM public.payroll_periods WHERE organization_id = p_organization_id AND id = (p_payload->>'period_id')::uuid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'PAYROLL_NOT_FOUND: Period not found.'; END IF;
    IF v_period.status NOT IN ('draft', 'calculated') THEN RAISE EXCEPTION 'PAYROLL_IMMUTABLE: Payroll history is protected.'; END IF;
    IF v_period.revision <> (p_payload->>'expected_revision')::integer THEN RAISE EXCEPTION 'PAYROLL_CONFLICT: Stale period revision.'; END IF;
    SELECT coalesce(jsonb_agg(id::text ORDER BY id::text COLLATE "C"), '[]') INTO v_sources FROM public.payroll_compensation_versions WHERE organization_id = p_organization_id;
    IF v_sources IS DISTINCT FROM p_payload->'source_ids' THEN RAISE EXCEPTION 'PAYROLL_CONFLICT: Compensation changed during calculation.'; END IF;
    v_calculation := p_payload->'calculation';
    IF v_period.decimal_policy IS NULL OR v_period.decimal_policy IS DISTINCT FROM v_calculation->'policy' OR
      jsonb_typeof(v_calculation->'results') IS DISTINCT FROM 'array' OR
      jsonb_typeof(v_calculation->'definition') IS DISTINCT FROM 'object' OR
      jsonb_typeof(v_calculation->'totals') IS DISTINCT FROM 'object' OR
      coalesce(v_calculation->>'snapshot_hash', '') !~ '^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'PAYROLL_INVALID: Invalid calculation manifest.'; END IF;
    IF jsonb_array_length(v_calculation->'results') NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'PAYROLL_INVALID: Invalid employee count.'; END IF;
    SELECT coalesce(jsonb_agg(id::text ORDER BY id::text COLLATE "C"), '[]') INTO v_expected FROM (
      SELECT DISTINCT ON (membership_id) * FROM public.payroll_compensation_versions
      WHERE organization_id = p_organization_id AND effective_from <= v_period.starts_on ORDER BY membership_id, effective_from DESC, version DESC
    ) latest WHERE eligible AND employment_status <> 'terminated';
    SELECT coalesce(jsonb_agg(r->>'compensation_id' ORDER BY (r->>'compensation_id') COLLATE "C"), '[]') INTO v_actual FROM jsonb_array_elements(v_calculation->'results') r;
    IF v_expected IS DISTINCT FROM v_actual THEN RAISE EXCEPTION 'PAYROLL_CONFLICT: Eligible employee set changed or is incomplete.'; END IF;
    IF EXISTS (SELECT 1 FROM public.payroll_compensation_versions WHERE organization_id = p_organization_id AND effective_from > v_period.starts_on AND effective_from <= v_period.ends_on) THEN
      RAISE EXCEPTION 'PAYROLL_PRORATION_REQUIRED: Mid-period changes, including new starters, require a reviewed policy.';
    END IF;
    -- No partial write: all checks, replacement and audit run in this transaction.
    DELETE FROM public.payroll_results WHERE organization_id = p_organization_id AND period_id = v_period.id;
    FOR v_result IN SELECT * FROM jsonb_array_elements(v_calculation->'results') LOOP
      v_member := (v_result->>'membership_id')::uuid;
      PERFORM 1 FROM public.organization_memberships WHERE organization_id = p_organization_id AND id = v_member AND status = 'active' FOR SHARE;
      IF NOT FOUND THEN RAISE EXCEPTION 'PAYROLL_CONFLICT: Employee membership changed.'; END IF;
      IF EXISTS (SELECT 1 FROM public.payroll_compensation_versions WHERE organization_id = p_organization_id AND membership_id = v_member AND effective_from > v_period.starts_on AND effective_from <= v_period.ends_on) THEN
        RAISE EXCEPTION 'PAYROLL_PRORATION_REQUIRED: Mid-period changes require an approved policy.';
      END IF;
      INSERT INTO public.payroll_results(organization_id, period_id, membership_id, compensation_id, input_snapshot, breakdown)
      VALUES(p_organization_id, v_period.id, v_member, (v_result->>'compensation_id')::uuid, v_result->'input_snapshot', v_result->'breakdown');
    END LOOP;
    UPDATE public.payroll_periods SET status = 'calculated', revision = revision + 1, calculation_definition = v_calculation->'definition', totals = v_calculation->'totals', snapshot_hash = v_calculation->>'snapshot_hash', calculated_at = now(), calculated_by = p_actor_id
      WHERE organization_id = p_organization_id AND id = v_period.id RETURNING * INTO v_period;
    v_event := 'payroll.draft_calculated'; v_entity := v_period.id;
    v_result := to_jsonb(v_period);
  ELSE
    RAISE EXCEPTION 'PAYROLL_REVIEW_BLOCKED: Only compensation, period creation and draft calculation are enabled. Use the existing approval infrastructure after statutory policy approval.';
  END IF;
  -- Existing privileged audit writer performs actor checks/sanitization. Same transaction.
  PERFORM public.server_record_audit_event(p_organization_id, p_actor_id, 'authenticated_member', v_event, 'payroll', v_entity, p_action, jsonb_build_object('phase', 'foundation', 'statutory_status', 'not_assessed'));
  RETURN v_result;
END;
$$;
REVOKE ALL ON FUNCTION public.payroll_foundation_write(text, uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.payroll_foundation_write(text, uuid, uuid, jsonb) TO service_role;
COMMIT;
