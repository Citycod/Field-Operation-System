-- Generic, tenant-scoped withdrawal and append-only internal record notes.
CREATE TABLE public.submission_activity_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  submission_id uuid NOT NULL REFERENCES public.form_submissions(id) ON DELETE CASCADE,
  author_id uuid NOT NULL,
  message text NOT NULL CHECK (length(btrim(message)) BETWEEN 1 AND 2000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX submission_activity_notes_record_idx ON public.submission_activity_notes (organization_id, submission_id, created_at);
ALTER TABLE public.submission_activity_notes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.submission_activity_notes FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.withdraw_form_submission(p_organization_id uuid, p_submission_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_submission public.form_submissions%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_organization_member(p_organization_id) THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Active organization membership required';
  END IF;
  SELECT * INTO v_submission FROM public.form_submissions
    WHERE organization_id = p_organization_id AND id = p_submission_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'SUBMISSION_NOT_FOUND'; END IF;
  IF COALESCE(v_submission.submitted_by, v_submission.created_by) IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Only the requester can withdraw';
  END IF;
  IF v_submission.status NOT IN ('submitted', 'pending_approval') THEN
    RAISE EXCEPTION 'WITHDRAW_NOT_ALLOWED: Submission is no longer awaiting approval';
  END IF;
  IF EXISTS (SELECT 1 FROM public.approval_decisions d
    JOIN public.approval_stage_instances s ON s.id = d.stage_instance_id
    JOIN public.approval_instances i ON i.id = s.approval_instance_id
    WHERE i.organization_id = p_organization_id AND i.submission_id = p_submission_id) THEN
    RAISE EXCEPTION 'WITHDRAW_NOT_ALLOWED: An approval decision has already been recorded';
  END IF;
  UPDATE public.approval_stage_instances s SET status = 'cancelled', completed_at = now()
    FROM public.approval_instances i WHERE s.approval_instance_id = i.id
    AND i.organization_id = p_organization_id AND i.submission_id = p_submission_id AND s.status IN ('active', 'pending');
  UPDATE public.approval_instances SET status = 'cancelled', completed_at = now()
    WHERE organization_id = p_organization_id AND submission_id = p_submission_id AND status = 'active';
  UPDATE public.form_submissions SET status = 'withdrawn', updated_at = now(), completed_at = now()
    WHERE organization_id = p_organization_id AND id = p_submission_id;
  PERFORM public.internal_record_audit_event(p_organization_id, 'submission.withdrawn', 'form_submission',
    p_submission_id, 'withdraw_submission', jsonb_build_object('from_status', v_submission.status, 'to_status', 'withdrawn'));
END;
$$;
REVOKE ALL ON FUNCTION public.withdraw_form_submission(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.withdraw_form_submission(uuid, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.add_submission_activity_note(p_organization_id uuid, p_submission_id uuid, p_message text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_submission public.form_submissions%ROWTYPE; v_role text; v_note uuid;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_organization_member(p_organization_id) THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Active organization membership required';
  END IF;
  IF length(btrim(COALESCE(p_message, ''))) NOT BETWEEN 1 AND 2000 THEN RAISE EXCEPTION 'INVALID_NOTE: Use 1 to 2000 characters'; END IF;
  SELECT * INTO v_submission FROM public.form_submissions WHERE organization_id = p_organization_id AND id = p_submission_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'SUBMISSION_NOT_FOUND'; END IF;
  SELECT role_key INTO v_role FROM public.organization_memberships WHERE organization_id = p_organization_id AND user_id = auth.uid() AND status = 'active';
  IF COALESCE(v_submission.submitted_by, v_submission.created_by) IS DISTINCT FROM auth.uid()
    AND v_role NOT IN ('business_admin', 'super_admin', 'manager')
    AND NOT EXISTS (SELECT 1 FROM public.approval_stage_instances s JOIN public.approval_instances i ON i.id = s.approval_instance_id
      WHERE i.organization_id = p_organization_id AND i.submission_id = p_submission_id AND s.assigned_approver_id = auth.uid()) THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Record access required';
  END IF;
  INSERT INTO public.submission_activity_notes (organization_id, submission_id, author_id, message)
    VALUES (p_organization_id, p_submission_id, auth.uid(), btrim(p_message)) RETURNING id INTO v_note;
  PERFORM public.internal_record_audit_event(p_organization_id, 'submission.note_added', 'form_submission',
    p_submission_id, 'log_note', jsonb_build_object('note_id', v_note));
  RETURN v_note;
END;
$$;
REVOKE ALL ON FUNCTION public.add_submission_activity_note(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.add_submission_activity_note(uuid, uuid, text) TO authenticated;

CREATE TABLE public.payroll_activity_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  period_id uuid NOT NULL REFERENCES public.payroll_periods(id) ON DELETE CASCADE,
  author_id uuid NOT NULL,
  message text NOT NULL CHECK (length(btrim(message)) BETWEEN 1 AND 2000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX payroll_activity_notes_record_idx ON public.payroll_activity_notes (organization_id, period_id, created_at);
ALTER TABLE public.payroll_activity_notes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.payroll_activity_notes FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.add_payroll_activity_note(p_organization_id uuid, p_period_id uuid, p_message text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_note uuid;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_organization_member(p_organization_id)
    OR public.get_organization_role(p_organization_id) NOT IN ('business_admin', 'super_admin') THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Payroll administrator access required';
  END IF;
  IF length(btrim(COALESCE(p_message, ''))) NOT BETWEEN 1 AND 2000 THEN RAISE EXCEPTION 'INVALID_NOTE: Use 1 to 2000 characters'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.payroll_periods WHERE organization_id = p_organization_id AND id = p_period_id) THEN
    RAISE EXCEPTION 'PAYROLL_NOT_FOUND';
  END IF;
  INSERT INTO public.payroll_activity_notes (organization_id, period_id, author_id, message)
    VALUES (p_organization_id, p_period_id, auth.uid(), btrim(p_message)) RETURNING id INTO v_note;
  PERFORM public.internal_record_audit_event(p_organization_id, 'payroll.note_added', 'payroll',
    p_period_id, 'log_note', jsonb_build_object('note_id', v_note));
  RETURN v_note;
END;
$$;
REVOKE ALL ON FUNCTION public.add_payroll_activity_note(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.add_payroll_activity_note(uuid, uuid, text) TO authenticated;
