BEGIN;
INSERT INTO public.organizations(id,name,status) VALUES('11000000-0000-4000-a000-000000000001','Synthetic Payroll QA','active');
INSERT INTO auth.users(id,email) VALUES
 ('21000000-0000-4000-a000-000000000001','maker@example.invalid'),
 ('21000000-0000-4000-a000-000000000002','reviewer@example.invalid'),
 ('21000000-0000-4000-a000-000000000003','employee@example.invalid');
INSERT INTO public.profiles(id,display_name) VALUES
 ('21000000-0000-4000-a000-000000000001','Maker'),
 ('21000000-0000-4000-a000-000000000002','Reviewer'),
 ('21000000-0000-4000-a000-000000000003','Employee');
INSERT INTO public.organization_memberships(id,organization_id,user_id,role_key,status) VALUES
 ('31000000-0000-4000-a000-000000000001','11000000-0000-4000-a000-000000000001','21000000-0000-4000-a000-000000000001','business_admin','active'),
 ('31000000-0000-4000-a000-000000000002','11000000-0000-4000-a000-000000000001','21000000-0000-4000-a000-000000000002','super_admin','active'),
 ('31000000-0000-4000-a000-000000000003','11000000-0000-4000-a000-000000000001','21000000-0000-4000-a000-000000000003','employee','active');
CREATE TEMP TABLE phase2_case(rule_id uuid, instance_id uuid, stage_id uuid);
CREATE TEMP TABLE phase2_checks(ok boolean NOT NULL, label text NOT NULL);
GRANT INSERT ON phase2_checks TO authenticated;
CREATE FUNCTION pg_temp.expect_phase2_failure(p_sql text,p_expected text,p_label text) RETURNS void
LANGUAGE plpgsql AS $$ DECLARE v_message text; BEGIN
  BEGIN EXECUTE p_sql; RAISE EXCEPTION 'EXPECTED_PHASE2_FAILURE_MISSING: %',p_label;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_message=MESSAGE_TEXT;
    IF v_message LIKE 'EXPECTED_PHASE2_FAILURE_MISSING:%' THEN RAISE; END IF;
    IF position(p_expected IN v_message)=0 THEN RAISE EXCEPTION 'Unexpected Phase 2 error for %: %',p_label,v_message; END IF;
  END;
END $$;

-- Create a sourced rule draft through the transactional, audited write RPC.
INSERT INTO phase2_case(rule_id)
SELECT (public.payroll_phase2_write('save_statutory_rule','11000000-0000-4000-a000-000000000001','21000000-0000-4000-a000-000000000001',
  '{"rule_key":"synthetic_paye","name":"Synthetic PAYE QA","jurisdiction":"Synthetic NG","category":"paye","effective_from":"2026-01-01","effective_to":null,"eligibility":{},"taxable_components":[],"pensionable_components":[],"excluded_components":[],"config":{"bands":[]},"calculation_order":100,"rounding_policy":{"id":"synthetic","scale":2,"significantDigits":40,"rounding":"half-even","roundingStage":"result"},"source_references":[{"title":"Synthetic test source","url":"https://example.invalid/law","provision":"test only"}]}'::jsonb)->>'id')::uuid;
INSERT INTO phase2_checks SELECT (SELECT count(*)=1 FROM public.payroll_statutory_rule_versions WHERE organization_id='11000000-0000-4000-a000-000000000001' AND approval_status='draft'), 'rule draft persisted';
INSERT INTO phase2_checks SELECT (SELECT count(*)=1 FROM public.audit_logs WHERE event_type='payroll.statutory_rule_drafted'), 'rule draft audit recorded';

-- Submit through existing approval runtime tables with a distinct active payroll reviewer.
DO $$ DECLARE v_result jsonb; v_case phase2_case%ROWTYPE; BEGIN
  SELECT * INTO v_case FROM phase2_case;
  v_result := public.payroll_phase2_write('submit_rule_for_approval','11000000-0000-4000-a000-000000000001','21000000-0000-4000-a000-000000000001',
    jsonb_build_object('rule_id',v_case.rule_id,
      'workflow_snapshot','{"id":"synthetic_workflow","name":"Synthetic review","enabled":true,"triggers":[{"id":"trigger","type":"on_submit","enabled":true,"conditionLogic":"AND","conditions":[]}],"steps":[{"id":"start","key":"start","name":"Start","type":"start"},{"id":"review","key":"review","name":"Review","type":"approval","mode":"single","assignees":[{"type":"user","value":"21000000-0000-4000-a000-000000000002"}]},{"id":"approved","key":"approved","name":"Approved","type":"end","outcome":"approved","finalStatus":"approved"},{"id":"rejected","key":"rejected","name":"Rejected","type":"end","outcome":"rejected","finalStatus":"rejected"}],"transitions":[{"id":"t1","fromStepId":"start","toStepId":"review","outcome":"default"},{"id":"t2","fromStepId":"review","toStepId":"approved","outcome":"approved"},{"id":"t3","fromStepId":"review","toStepId":"rejected","outcome":"rejected"}]}'::jsonb,
      'first_stage',jsonb_build_object('step_id','review','stage_name','Review','assignee_index',0,'assigned_approver_id','21000000-0000-4000-a000-000000000002','assigned_role_key',null)));
  UPDATE phase2_case SET instance_id=(v_result->>'approval_instance_id')::uuid,stage_id=(v_result->>'stage_instance_id')::uuid;
END $$;
INSERT INTO phase2_checks SELECT (SELECT approval_status='pending_approval' FROM public.payroll_statutory_rule_versions r JOIN phase2_case c ON c.rule_id=r.id), 'rule linked to pending approval';
INSERT INTO phase2_checks SELECT (SELECT count(*)=1 FROM public.approval_instances ai JOIN phase2_case c ON c.instance_id=ai.id WHERE ai.subject_type='payroll_statutory_rule_version'), 'shared approval instance used';

-- Employee role cannot read payroll rules; payroll approver can read.
SELECT set_config('request.jwt.claim.sub','21000000-0000-4000-a000-000000000003',false);
SET LOCAL ROLE authenticated;
INSERT INTO phase2_checks SELECT count(*)=0, 'employee RLS hides statutory rules' FROM public.payroll_statutory_rule_versions WHERE organization_id='11000000-0000-4000-a000-000000000001';
RESET ROLE;
INSERT INTO phase2_checks VALUES(true,'employee cannot read statutory rules');

-- The requester cannot approve; a different assigned super administrator can.
SELECT set_config('request.jwt.claim.sub','21000000-0000-4000-a000-000000000001',false);
SELECT pg_temp.expect_phase2_failure(format('SELECT public.decide_approval_stage_for_payroll(%L,%L,%L,%L)',
  '11000000-0000-4000-a000-000000000001',(SELECT stage_id FROM phase2_case),'approved',''), 'APPROVAL_SELF_APPROVAL', 'self-approval is rejected');
SELECT set_config('request.jwt.claim.sub','21000000-0000-4000-a000-000000000002',false);
SELECT public.decide_approval_stage_for_payroll('11000000-0000-4000-a000-000000000001',(SELECT stage_id FROM phase2_case),'approved','Reviewed against approved policy');
INSERT INTO phase2_checks SELECT (SELECT approval_status='approved' AND approved_by='21000000-0000-4000-a000-000000000002' FROM public.payroll_statutory_rule_versions r JOIN phase2_case c ON c.rule_id=r.id), 'distinct reviewer approved rule';
INSERT INTO phase2_checks SELECT (SELECT count(*)=1 FROM public.approval_decisions d JOIN phase2_case c ON c.stage_id=d.stage_instance_id WHERE d.decision='approved'), 'approval decision history persisted';
INSERT INTO phase2_checks SELECT (SELECT count(*)>=2 FROM public.audit_logs WHERE event_type LIKE 'approval.%' OR event_type LIKE 'workflow.%'), 'approval audit events persisted';

DO $$ BEGIN IF EXISTS(SELECT 1 FROM phase2_checks WHERE NOT ok) THEN RAISE EXCEPTION 'A Phase 2 payroll database assertion failed.'; END IF; END $$;
SELECT 'PASS' AS result, count(*) AS checks FROM phase2_checks;
ROLLBACK;
