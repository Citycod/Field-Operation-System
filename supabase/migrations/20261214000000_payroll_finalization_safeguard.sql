-- Finalization is a separate, audited payment authorization after payroll approval.
-- No money is transferred by this migration. Apply to hosted only after owner approval.
BEGIN;

ALTER TABLE public.payroll_periods
  ADD COLUMN finalized_by uuid REFERENCES public.profiles(id),
  ADD COLUMN finalized_at timestamptz,
  ADD CONSTRAINT payroll_finalization_complete CHECK
    ((status = 'finalized') = (finalized_by IS NOT NULL AND finalized_at IS NOT NULL));

CREATE TABLE public.payroll_payment_authorizations (
  organization_id uuid NOT NULL,
  period_id uuid NOT NULL,
  approval_instance_id uuid NOT NULL REFERENCES public.approval_instances(id),
  snapshot_hash text NOT NULL CHECK (snapshot_hash ~ '^[a-f0-9]{64}$'),
  net_pay text NOT NULL CHECK (net_pay ~ '^[0-9]+(\.[0-9]+)?$'),
  approved_by uuid NOT NULL REFERENCES public.profiles(id),
  approved_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, period_id),
  FOREIGN KEY (organization_id, period_id)
    REFERENCES public.payroll_periods(organization_id, id) ON DELETE RESTRICT
);
ALTER TABLE public.payroll_payment_authorizations ENABLE ROW LEVEL SECURITY;
CREATE POLICY payroll_payment_authorizations_admin_read ON public.payroll_payment_authorizations
  FOR SELECT TO authenticated USING
  (public.get_organization_role(organization_id) IN ('business_admin','super_admin'));
REVOKE ALL ON public.payroll_payment_authorizations FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.payroll_payment_authorizations TO authenticated, service_role;

CREATE FUNCTION public.payroll_payment_authorization_immutable()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION 'PAYROLL_IMMUTABLE: Payment authorization history cannot change.';
END;
$$;
CREATE TRIGGER payroll_payment_authorization_immutable
  BEFORE UPDATE OR DELETE ON public.payroll_payment_authorizations
  FOR EACH ROW EXECUTE FUNCTION public.payroll_payment_authorization_immutable();

-- Preserve all Phase 2 history rules; allow only an audited, verified finalization transition.
CREATE OR REPLACE FUNCTION public.payroll_preserve_history()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE v_status text; v_auth public.payroll_payment_authorizations%ROWTYPE;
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
      SELECT * INTO v_auth FROM public.payroll_payment_authorizations
        WHERE organization_id=OLD.organization_id AND period_id=OLD.id;
      IF NOT FOUND OR v_auth.approval_instance_id IS DISTINCT FROM OLD.approval_instance_id
         OR v_auth.snapshot_hash IS DISTINCT FROM OLD.snapshot_hash
         OR v_auth.net_pay IS DISTINCT FROM OLD.totals->>'net_pay'
         OR NEW.finalized_by IS NULL OR NEW.finalized_by=v_auth.approved_by
         OR NEW.finalized_at IS NULL OR NEW.revision<>OLD.revision+1
         OR (to_jsonb(NEW)-ARRAY['status','revision','finalized_by','finalized_at']) IS DISTINCT FROM
            (to_jsonb(OLD)-ARRAY['status','revision','finalized_by','finalized_at']) THEN
        RAISE EXCEPTION 'PAYROLL_NOT_READY: Separate payment authorization for this approved snapshot is required.';
      END IF;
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

CREATE FUNCTION public.payroll_finalize_write(
  p_action text, p_organization_id uuid, p_actor_id uuid, p_payload jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := coalesce(auth.uid(), p_actor_id);
  v_role text;
  v_period public.payroll_periods%ROWTYPE;
  v_approval public.approval_instances%ROWTYPE;
  v_authorization public.payroll_payment_authorizations%ROWTYPE;
  v_count integer;
  v_bad integer;
  v_net numeric;
BEGIN
  IF p_action NOT IN ('authorize_payment','finalize') OR jsonb_typeof(p_payload) <> 'object' THEN
    RAISE EXCEPTION 'PAYROLL_INVALID: Unsupported finalization request.';
  END IF;
  IF p_actor_id IS NULL OR v_actor IS DISTINCT FROM p_actor_id THEN
    RAISE EXCEPTION 'PAYROLL_FORBIDDEN: Actor identity mismatch.';
  END IF;
  SELECT m.role_key INTO v_role FROM public.organization_memberships m
    JOIN public.organizations o ON o.id=m.organization_id
    WHERE m.organization_id=p_organization_id AND m.user_id=v_actor
      AND m.status='active' AND o.status='active';
  IF v_role NOT IN ('business_admin','super_admin') OR v_role IS NULL THEN
    RAISE EXCEPTION 'PAYROLL_FORBIDDEN: Active payroll administrator required.';
  END IF;
  SELECT * INTO v_period FROM public.payroll_periods
    WHERE organization_id=p_organization_id AND id=(p_payload->>'period_id')::uuid FOR UPDATE;
  IF NOT FOUND OR v_period.status<>'approved' OR v_period.statutory_status<>'calculated'
     OR v_period.calculation_definition->>'version' IS DISTINCT FROM 'payroll-statutory-monthly-v1'
     OR v_period.snapshot_hash IS NULL OR v_period.totals->>'net_pay' IS NULL THEN
    RAISE EXCEPTION 'PAYROLL_NOT_READY: An approved statutory payroll snapshot is required.';
  END IF;
  IF v_period.revision IS DISTINCT FROM (p_payload->>'expected_revision')::integer
     OR v_period.snapshot_hash IS DISTINCT FROM p_payload->>'snapshot_hash'
     OR v_period.totals->>'net_pay' IS DISTINCT FROM p_payload->>'confirmed_net_pay'
     OR p_payload->'confirmed' IS DISTINCT FROM 'true'::jsonb THEN
    RAISE EXCEPTION 'PAYROLL_CONFLICT: Confirm the current revision, snapshot and exact net amount.';
  END IF;
  SELECT * INTO v_approval FROM public.approval_instances
    WHERE organization_id=p_organization_id AND id=v_period.approval_instance_id
      AND subject_type='payroll_period' AND payroll_period_id=v_period.id AND status='approved';
  IF NOT FOUND OR NOT EXISTS (
    SELECT 1 FROM public.approval_stage_instances s JOIN public.approval_decisions d
      ON d.stage_instance_id=s.id AND d.organization_id=s.organization_id
    WHERE s.approval_instance_id=v_approval.id AND s.organization_id=p_organization_id
      AND d.decision='approved' AND d.approver_id<>v_period.created_by
  ) THEN RAISE EXCEPTION 'PAYROLL_NOT_READY: Independent payroll approval is required.'; END IF;
  SELECT count(*), count(*) FILTER (WHERE input_snapshot->'statutory'->>'status' IS DISTINCT FROM 'calculated'
    OR breakdown->>'net_pay' IS NULL), sum((breakdown->>'net_pay')::numeric)
    INTO v_count,v_bad,v_net FROM public.payroll_results
    WHERE organization_id=p_organization_id AND period_id=v_period.id;
  IF v_count<1 OR v_bad>0 OR v_net IS DISTINCT FROM (v_period.totals->>'net_pay')::numeric THEN
    RAISE EXCEPTION 'PAYROLL_NOT_READY: Employee results and net total do not reconcile.';
  END IF;
  IF jsonb_typeof(v_period.statutory_rule_versions)<>'array'
     OR jsonb_array_length(v_period.statutory_rule_versions)<2
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(v_period.statutory_rule_versions) rule_ref
       LEFT JOIN public.payroll_statutory_rule_versions rule
         ON rule.organization_id=p_organization_id AND rule.id::text=rule_ref->>'id'
         AND rule.version=(rule_ref->>'version')::integer
       WHERE rule.id IS NULL OR rule.approval_status<>'approved'
         OR rule.effective_from>v_period.starts_on
         OR (rule.effective_to IS NOT NULL AND rule.effective_to<v_period.ends_on)) THEN
    RAISE EXCEPTION 'PAYROLL_NOT_READY: Approved effective statutory rules are required.';
  END IF;
  IF p_action='authorize_payment' THEN
    IF v_actor=v_period.created_by THEN
      RAISE EXCEPTION 'PAYROLL_FORBIDDEN: Payroll creator cannot authorize payment.';
    END IF;
    IF EXISTS (SELECT 1 FROM public.payroll_payment_authorizations
      WHERE organization_id=p_organization_id AND period_id=v_period.id) THEN
      RAISE EXCEPTION 'PAYROLL_CONFLICT: Payment authorization already recorded.';
    END IF;
    INSERT INTO public.payroll_payment_authorizations
      (organization_id,period_id,approval_instance_id,snapshot_hash,net_pay,approved_by)
    VALUES (p_organization_id,v_period.id,v_approval.id,v_period.snapshot_hash,
      v_period.totals->>'net_pay',v_actor) RETURNING * INTO v_authorization;
    PERFORM public.server_record_audit_event(p_organization_id,v_actor,'authenticated_member',
      'payroll.payment_authorized','payroll_period',v_period.id,'authorize_payment',
      jsonb_build_object('approval_instance_id',v_approval.id,'snapshot_hash',v_period.snapshot_hash));
    RETURN to_jsonb(v_authorization);
  END IF;
  SELECT * INTO v_authorization FROM public.payroll_payment_authorizations
    WHERE organization_id=p_organization_id AND period_id=v_period.id FOR UPDATE;
  IF NOT FOUND OR v_authorization.approval_instance_id IS DISTINCT FROM v_approval.id
     OR v_authorization.snapshot_hash IS DISTINCT FROM v_period.snapshot_hash
     OR v_authorization.net_pay IS DISTINCT FROM v_period.totals->>'net_pay'
     OR v_authorization.approved_by=v_actor THEN
    RAISE EXCEPTION 'PAYROLL_NOT_READY: A different administrator must authorize this exact payment snapshot.';
  END IF;
  UPDATE public.payroll_periods SET status='finalized',revision=revision+1,
    finalized_by=v_actor,finalized_at=now()
    WHERE organization_id=p_organization_id AND id=v_period.id RETURNING * INTO v_period;
  PERFORM public.server_record_audit_event(p_organization_id,v_actor,'authenticated_member',
    'payroll.finalized','payroll_period',v_period.id,'finalize',
    jsonb_build_object('approval_instance_id',v_approval.id,'snapshot_hash',v_period.snapshot_hash,
      'payment_authorized_by',v_authorization.approved_by));
  RETURN to_jsonb(v_period);
END;
$$;
REVOKE ALL ON FUNCTION public.payroll_finalize_write(text,uuid,uuid,jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.payroll_finalize_write(text,uuid,uuid,jsonb) TO service_role;

COMMIT;
