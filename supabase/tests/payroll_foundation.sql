-- Synthetic PostgreSQL acceptance checks. Run only in the disposable, empty QA
-- database with the minimal platform fixture described in the payroll report.
-- No hosted records. All fixture changes roll back.
BEGIN;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM public.organizations) THEN RAISE EXCEPTION 'QA requires an empty isolated database'; END IF; END $$;
CREATE TEMP TABLE payroll_qa_checks(label text NOT NULL);
CREATE FUNCTION pg_temp.assert_payroll(ok boolean, label text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAIL: %', label; END IF; INSERT INTO pg_temp.payroll_qa_checks VALUES(label); END $$;
CREATE FUNCTION pg_temp.expect_payroll_failure(statement text, pattern text, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN EXECUTE statement; EXCEPTION WHEN OTHERS THEN
    IF SQLERRM ~ pattern THEN PERFORM pg_temp.assert_payroll(true,label); RETURN; ELSE RAISE; END IF;
  END;
  RAISE EXCEPTION 'FAIL: expected rejection: %', label;
END $$;

INSERT INTO public.organizations(id,name) VALUES('10000000-0000-4000-a000-000000000001','Synthetic A'),('10000000-0000-4000-a000-000000000002','Synthetic B');
INSERT INTO public.profiles(id,display_name) VALUES('20000000-0000-4000-a000-000000000001','Admin A'),('20000000-0000-4000-a000-000000000002','Employee A'),('20000000-0000-4000-a000-000000000003','Admin B');
INSERT INTO public.organization_memberships(id,organization_id,user_id,role_key) VALUES
('30000000-0000-4000-a000-000000000001','10000000-0000-4000-a000-000000000001','20000000-0000-4000-a000-000000000001','business_admin'),
('30000000-0000-4000-a000-000000000002','10000000-0000-4000-a000-000000000001','20000000-0000-4000-a000-000000000002','employee'),
('30000000-0000-4000-a000-000000000003','10000000-0000-4000-a000-000000000002','20000000-0000-4000-a000-000000000003','business_admin');
SELECT set_config('payroll_test.profile','{"membership_id":"30000000-0000-4000-a000-000000000002","employee_reference":"EMP-001","employment_status":"employed","department":"Ops","designation":"Engineer","salary_structure":"synthetic","frequency":"monthly","effective_from":"2026-01-01","eligible":true,"basic_salary":"0.10","allowances":[],"deductions":[],"employer_contributions":[]}',false);
SELECT set_config('payroll_test.period','{"starts_on":"2026-01-01","ends_on":"2026-01-31","policy":{"id":"synthetic","scale":2,"significantDigits":40,"rounding":"half-even","roundingStage":"result"}}',false);
SELECT set_config('request.jwt.claim.sub','',false);
SET LOCAL ROLE service_role;
SELECT public.payroll_foundation_write('save_compensation','10000000-0000-4000-a000-000000000001','20000000-0000-4000-a000-000000000001',current_setting('payroll_test.profile')::jsonb);
SELECT pg_temp.expect_payroll_failure($s$SELECT public.payroll_foundation_write('save_compensation','10000000-0000-4000-a000-000000000001','20000000-0000-4000-a000-000000000001',current_setting('payroll_test.profile')::jsonb)$s$,'duplicate key','identical duplicate compensation version');
SELECT pg_temp.expect_payroll_failure($s$SELECT public.payroll_foundation_write('save_compensation','10000000-0000-4000-a000-000000000001','20000000-0000-4000-a000-000000000001',jsonb_set(current_setting('payroll_test.profile')::jsonb,'{membership_id}','"30000000-0000-4000-a000-000000000003"'))$s$,'PAYROLL_FORBIDDEN','foreign employee rejected');
SELECT public.payroll_foundation_write('save_compensation','10000000-0000-4000-a000-000000000001','20000000-0000-4000-a000-000000000001',jsonb_set(current_setting('payroll_test.profile')::jsonb,'{salary_structure}','"corrected-synthetic"'));
SELECT public.payroll_foundation_write('create_period','10000000-0000-4000-a000-000000000001','20000000-0000-4000-a000-000000000001',current_setting('payroll_test.period')::jsonb);
SELECT pg_temp.expect_payroll_failure($s$SELECT public.payroll_foundation_write('create_period','10000000-0000-4000-a000-000000000001','20000000-0000-4000-a000-000000000001',current_setting('payroll_test.period')::jsonb)$s$,'duplicate key','duplicate monthly period');
SELECT pg_temp.expect_payroll_failure($s$SELECT public.payroll_foundation_write('create_period','10000000-0000-4000-a000-000000000001','20000000-0000-4000-a000-000000000002',current_setting('payroll_test.period')::jsonb)$s$,'PAYROLL_FORBIDDEN','employee cannot create payroll period');
SELECT pg_temp.expect_payroll_failure($s$SELECT public.payroll_foundation_write('create_period','10000000-0000-4000-a000-000000000001','20000000-0000-4000-a000-000000000003',current_setting('payroll_test.period')::jsonb)$s$,'PAYROLL_FORBIDDEN','foreign administrator denied');
RESET ROLE;
SELECT pg_temp.assert_payroll((SELECT count(*) FROM public.audit_logs)=3,'profile versions and period audited atomically');
SELECT pg_temp.assert_payroll(NOT EXISTS(SELECT 1 FROM public.audit_logs WHERE metadata::text LIKE '%0.10%'),'audit excludes salary');
SELECT pg_temp.assert_payroll((SELECT salary_structure FROM public.payroll_compensation_versions WHERE version=1)='synthetic','same-date correction preserves original version');
SELECT pg_temp.assert_payroll((SELECT salary_structure FROM public.payroll_compensation_versions ORDER BY effective_from DESC, version DESC LIMIT 1)='corrected-synthetic','same-date correction selects latest version');

SELECT set_config('request.jwt.claim.sub','20000000-0000-4000-a000-000000000001',false);
SET LOCAL ROLE authenticated;
SELECT pg_temp.assert_payroll((SELECT count(*) FROM public.payroll_compensation_versions)=2,'own administrator reads compensation');
SELECT pg_temp.expect_payroll_failure($s$SELECT public.payroll_foundation_write('create_period','10000000-0000-4000-a000-000000000001','20000000-0000-4000-a000-000000000001',current_setting('payroll_test.period')::jsonb)$s$,'permission denied','browser cannot invoke privileged write RPC');
SELECT pg_temp.expect_payroll_failure($s$DELETE FROM public.payroll_compensation_versions$s$,'permission denied','browser cannot delete history');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub','20000000-0000-4000-a000-000000000002',false);
SET LOCAL ROLE authenticated;
SELECT pg_temp.assert_payroll((SELECT count(*) FROM public.payroll_compensation_versions)=0,'employee cannot read compensation');
SELECT pg_temp.assert_payroll((SELECT count(*) FROM public.payroll_periods)=0,'employee cannot read payroll periods');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub','20000000-0000-4000-a000-000000000003',false);
SET LOCAL ROLE authenticated;
SELECT pg_temp.assert_payroll((SELECT count(*) FROM public.payroll_compensation_versions)=0,'cross-tenant compensation RLS');
SELECT pg_temp.assert_payroll((SELECT count(*) FROM public.payroll_periods)=0,'cross-tenant period RLS');
RESET ROLE;

SELECT set_config('payroll_test.commit',jsonb_build_object('period_id',p.id,'expected_revision',0,'source_ids',(SELECT jsonb_agg(id::text ORDER BY id::text COLLATE "C") FROM public.payroll_compensation_versions),'calculation',jsonb_build_object('policy',p.decimal_policy,'definition',jsonb_build_object('version','synthetic-only'),'snapshot_hash',repeat('a',64),'totals',jsonb_build_object('gross','0.10','draft_net','0.10'),'results',jsonb_build_array(jsonb_build_object('membership_id',c.membership_id,'compensation_id',c.id,'input_snapshot',jsonb_build_object('statutory_status','not_assessed'),'breakdown',jsonb_build_object('gross','0.10','draft_net','0.10')))))::text,false)
FROM public.payroll_periods p CROSS JOIN public.payroll_compensation_versions c WHERE c.version=2;
SELECT set_config('request.jwt.claim.sub','',false);
SET LOCAL ROLE service_role;
SELECT pg_temp.expect_payroll_failure($s$SELECT public.payroll_foundation_write('commit_calculation','10000000-0000-4000-a000-000000000001','20000000-0000-4000-a000-000000000001',jsonb_set(current_setting('payroll_test.commit')::jsonb,'{calculation,results,0,compensation_id}',(SELECT to_jsonb(id) FROM public.payroll_compensation_versions WHERE version=1)))$s$,'Eligible employee set','superseded same-date compensation cannot be selected');
SELECT public.payroll_foundation_write('commit_calculation','10000000-0000-4000-a000-000000000001','20000000-0000-4000-a000-000000000001',current_setting('payroll_test.commit')::jsonb);
SELECT pg_temp.expect_payroll_failure($s$SELECT public.payroll_foundation_write('commit_calculation','10000000-0000-4000-a000-000000000001','20000000-0000-4000-a000-000000000001',current_setting('payroll_test.commit')::jsonb)$s$,'PAYROLL_CONFLICT','stale duplicate calculation rejected');
SELECT pg_temp.expect_payroll_failure($s$SELECT public.payroll_foundation_write('finalized','10000000-0000-4000-a000-000000000001','20000000-0000-4000-a000-000000000001','{}')$s$,'PAYROLL_REVIEW_BLOCKED','unapproved finalization is blocked');
RESET ROLE;
SELECT pg_temp.assert_payroll((SELECT count(*) FROM public.payroll_results)=1,'one result per employee period');
SELECT pg_temp.assert_payroll((SELECT revision FROM public.payroll_periods)=1,'calculation revision incremented');
SELECT set_config('payroll_test.result_id',(SELECT id::text FROM public.payroll_results),false);
SELECT set_config('payroll_test.fail_audit','yes',false);
SELECT set_config('request.jwt.claim.sub','',false);
SET LOCAL ROLE service_role;
SELECT pg_temp.expect_payroll_failure($s$SELECT public.payroll_foundation_write('commit_calculation','10000000-0000-4000-a000-000000000001','20000000-0000-4000-a000-000000000001',jsonb_set(current_setting('payroll_test.commit')::jsonb,'{expected_revision}','1'))$s$,'synthetic audit failure','failed result audit rolls back calculation');
RESET ROLE;
SELECT set_config('payroll_test.fail_audit','no',false);
SELECT pg_temp.assert_payroll((SELECT id::text FROM public.payroll_results)=current_setting('payroll_test.result_id'),'failed calculation retains original result identity');
SELECT pg_temp.assert_payroll((SELECT revision FROM public.payroll_periods)=1,'failed calculation retains period revision');
SELECT set_config('request.jwt.claim.sub','',false);
SET LOCAL ROLE service_role;
SELECT public.payroll_foundation_write('configure_period','10000000-0000-4000-a000-000000000001','20000000-0000-4000-a000-000000000001',jsonb_build_object('period_id',current_setting('payroll_test.commit')::jsonb->>'period_id','expected_revision',1,'policy',current_setting('payroll_test.period')::jsonb->'policy'));
RESET ROLE;
SELECT pg_temp.assert_payroll((SELECT status='draft' AND totals IS NULL AND snapshot_hash IS NULL FROM public.payroll_periods),'policy configuration invalidates calculated state');
SELECT pg_temp.assert_payroll((SELECT count(*) FROM public.payroll_results)=0,'policy configuration removes obsolete results');
SELECT pg_temp.assert_payroll((SELECT revision FROM public.payroll_periods)=2,'policy configuration increments revision');
SELECT set_config('request.jwt.claim.sub','',false);
SET LOCAL ROLE service_role;
SELECT public.payroll_foundation_write('commit_calculation','10000000-0000-4000-a000-000000000001','20000000-0000-4000-a000-000000000001',jsonb_set(current_setting('payroll_test.commit')::jsonb,'{expected_revision}','2'));
RESET ROLE;
SELECT pg_temp.assert_payroll((SELECT count(*) FROM public.payroll_results)=1 AND (SELECT revision FROM public.payroll_periods)=3,'recalculation after configuration writes one result');
SELECT pg_temp.expect_payroll_failure($s$INSERT INTO public.payroll_results(organization_id,period_id,membership_id,compensation_id,input_snapshot,breakdown) SELECT organization_id,period_id,membership_id,compensation_id,input_snapshot,breakdown FROM public.payroll_results$s$,'duplicate key','database rejects duplicate employee period');
SELECT set_config('request.jwt.claim.sub','20000000-0000-4000-a000-000000000003',false);
SET LOCAL ROLE authenticated;
SELECT pg_temp.assert_payroll((SELECT count(*) FROM public.payroll_results)=0,'cross-tenant result RLS');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub','20000000-0000-4000-a000-000000000002',false);
SET LOCAL ROLE authenticated;
SELECT pg_temp.assert_payroll((SELECT count(*) FROM public.payroll_results)=0,'employee cannot read other payroll results');
RESET ROLE;

SELECT set_config('payroll_test.fail_audit','yes',false);
SELECT set_config('request.jwt.claim.sub','',false);
SET LOCAL ROLE service_role;
SELECT pg_temp.expect_payroll_failure($s$SELECT public.payroll_foundation_write('create_period','10000000-0000-4000-a000-000000000001','20000000-0000-4000-a000-000000000001','{"starts_on":"2026-02-01","ends_on":"2026-02-28"}')$s$,'synthetic audit failure','audit failure rejects transaction');
RESET ROLE;
SELECT set_config('payroll_test.fail_audit','no',false);
SELECT pg_temp.assert_payroll((SELECT count(*) FROM public.payroll_periods)=1,'audit failure leaves no extra period');
SELECT pg_temp.expect_payroll_failure($s$UPDATE public.payroll_compensation_versions SET basic_salary='999'$s$,'PAYROLL_IMMUTABLE','compensation versions are append-only');

-- A newly appended retroactive-effective version invalidates existing editable results.
SELECT set_config('request.jwt.claim.sub','',false);
SET LOCAL ROLE service_role;
SELECT public.payroll_foundation_write('save_compensation','10000000-0000-4000-a000-000000000001','20000000-0000-4000-a000-000000000001',jsonb_set(current_setting('payroll_test.profile')::jsonb,'{effective_from}','"2026-01-02"'));
RESET ROLE;
SELECT pg_temp.assert_payroll((SELECT status FROM public.payroll_periods)='draft','compensation change invalidates calculated status');
SELECT pg_temp.assert_payroll((SELECT count(*) FROM public.payroll_results)=0,'compensation change clears obsolete draft results');
SELECT pg_temp.assert_payroll((SELECT totals IS NULL AND snapshot_hash IS NULL FROM public.payroll_periods),'invalidated totals and hash are cleared');
SELECT set_config('request.jwt.claim.sub','',false);
SET LOCAL ROLE service_role;
SELECT pg_temp.expect_payroll_failure($s$SELECT public.payroll_foundation_write('commit_calculation','10000000-0000-4000-a000-000000000001','20000000-0000-4000-a000-000000000001',jsonb_set(current_setting('payroll_test.commit')::jsonb,'{expected_revision}',(SELECT to_jsonb(revision) FROM public.payroll_periods)))$s$,'Compensation changed','source version change rejects obsolete manifest');
RESET ROLE;

-- Future lifecycle values are reserved, not enabled by an RPC. Prove defensive immutability.
INSERT INTO public.payroll_results(organization_id,period_id,membership_id,compensation_id,input_snapshot,breakdown)
SELECT p.organization_id,p.id,c.membership_id,c.id,'{}','{"draft_net":"0.10"}' FROM public.payroll_periods p CROSS JOIN public.payroll_compensation_versions c WHERE c.effective_from='2026-01-01' ORDER BY c.version DESC LIMIT 1;
-- This Phase 1 fixture establishes a protected historical row directly. The state transition is
-- deliberately reserved by the application RPC; bypass only this test-row setup trigger locally.
ALTER TABLE public.payroll_periods DISABLE TRIGGER payroll_period_history;
UPDATE public.payroll_periods SET status='finalized';
ALTER TABLE public.payroll_periods ENABLE TRIGGER payroll_period_history;
SELECT pg_temp.expect_payroll_failure($s$UPDATE public.payroll_results SET breakdown='{}'$s$,'PAYROLL_IMMUTABLE','finalized result cannot be updated');
SELECT pg_temp.expect_payroll_failure($s$DELETE FROM public.payroll_results$s$,'PAYROLL_IMMUTABLE','finalized result cannot be deleted');
SELECT pg_temp.assert_payroll((SELECT breakdown->>'draft_net' FROM public.payroll_results)='0.10','finalized result remains unchanged');
SELECT pg_temp.expect_payroll_failure($s$UPDATE public.payroll_periods SET totals='{}'$s$,'PAYROLL_IMMUTABLE','finalized period is immutable');
SELECT pg_temp.expect_payroll_failure($s$DELETE FROM public.payroll_periods$s$,'PAYROLL_IMMUTABLE','finalized period cannot be deleted');
SELECT pg_temp.expect_payroll_failure($s$INSERT INTO public.payroll_results(organization_id,period_id,membership_id,compensation_id,input_snapshot,breakdown) SELECT p.organization_id,p.id,c.membership_id,c.id,'{}','{}' FROM public.payroll_periods p CROSS JOIN public.payroll_compensation_versions c LIMIT 1$s$,'PAYROLL_IMMUTABLE','cannot insert into finalized results');
UPDATE public.organizations SET status='suspended' WHERE id='10000000-0000-4000-a000-000000000001';
SELECT set_config('request.jwt.claim.sub','20000000-0000-4000-a000-000000000001',false);
SET LOCAL ROLE authenticated;
SELECT pg_temp.assert_payroll((SELECT count(*) FROM public.payroll_periods)=0,'suspended organization RLS');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub','',false);
SET LOCAL ROLE service_role;
SELECT pg_temp.expect_payroll_failure($s$SELECT public.payroll_foundation_write('create_period','10000000-0000-4000-a000-000000000001','20000000-0000-4000-a000-000000000001',current_setting('payroll_test.period')::jsonb)$s$,'PAYROLL_FORBIDDEN','suspended organization cannot write');
RESET ROLE;
SELECT 'PASS' AS result, count(*) AS checks FROM pg_temp.payroll_qa_checks;
ROLLBACK;
