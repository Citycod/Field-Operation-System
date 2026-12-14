-- Disposable synthetic PostgreSQL verification. All rows roll back.
BEGIN;
CREATE TEMP TABLE phase3_checks(label text NOT NULL);
GRANT INSERT ON phase3_checks TO authenticated;
CREATE FUNCTION pg_temp.phase3_assert(ok boolean,label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'PHASE3_ASSERT: %',label; END IF; INSERT INTO pg_temp.phase3_checks VALUES(label); END $$;
CREATE FUNCTION pg_temp.phase3_expect(statement text,pattern text,label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN EXECUTE statement; EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%'||pattern||'%' THEN PERFORM pg_temp.phase3_assert(true,label); RETURN; ELSE RAISE; END IF;
  END;
  RAISE EXCEPTION 'PHASE3_EXPECTED_FAILURE_MISSING: %',label;
END $$;

INSERT INTO public.organizations(id,name,status) VALUES('12000000-0000-4000-a000-000000000001','Synthetic Phase 3','active');
INSERT INTO auth.users(id,email) VALUES
 ('22000000-0000-4000-a000-000000000001','maker3@example.invalid'),
 ('22000000-0000-4000-a000-000000000002','reviewer3@example.invalid'),
 ('22000000-0000-4000-a000-000000000003','employee3@example.invalid');
INSERT INTO public.profiles(id,display_name) VALUES
 ('22000000-0000-4000-a000-000000000001','Maker 3'),
 ('22000000-0000-4000-a000-000000000002','Reviewer 3'),
 ('22000000-0000-4000-a000-000000000003','Employee 3');
INSERT INTO public.organization_memberships(id,organization_id,user_id,role_key,status) VALUES
 ('32000000-0000-4000-a000-000000000001','12000000-0000-4000-a000-000000000001','22000000-0000-4000-a000-000000000001','business_admin','active'),
 ('32000000-0000-4000-a000-000000000002','12000000-0000-4000-a000-000000000001','22000000-0000-4000-a000-000000000002','super_admin','active'),
 ('32000000-0000-4000-a000-000000000003','12000000-0000-4000-a000-000000000001','22000000-0000-4000-a000-000000000003','employee','active');
INSERT INTO public.payroll_compensation_versions(id,organization_id,membership_id,version,employee_reference,employment_status,salary_structure,effective_from,eligible,basic_salary,created_by)
 VALUES('42000000-0000-4000-a000-000000000001','12000000-0000-4000-a000-000000000001','32000000-0000-4000-a000-000000000003',1,'EMP-P3','employed','synthetic','2026-01-01',true,'100.00','22000000-0000-4000-a000-000000000001');
INSERT INTO public.payroll_periods(id,organization_id,starts_on,ends_on,status,revision,decimal_policy,calculation_definition,totals,snapshot_hash,created_by)
 VALUES('52000000-0000-4000-a000-000000000001','12000000-0000-4000-a000-000000000001','2026-01-01','2026-01-31','calculated',1,
 '{"id":"synthetic","scale":2,"significantDigits":40,"rounding":"half-even","roundingStage":"result"}',
 '{"version":"payroll-draft-v1"}','{"gross":"100.00","draft_net":"100.00"}',repeat('a',64),'22000000-0000-4000-a000-000000000001');
INSERT INTO public.payroll_results(organization_id,period_id,membership_id,compensation_id,input_snapshot,breakdown)
 VALUES('12000000-0000-4000-a000-000000000001','52000000-0000-4000-a000-000000000001','32000000-0000-4000-a000-000000000003','42000000-0000-4000-a000-000000000001',
 '{"statutory_status":"not_assessed"}','{"gross":"100.00","draft_net":"100.00"}');

SELECT pg_temp.phase3_expect($s$UPDATE public.payroll_periods SET status='under_review' WHERE id='52000000-0000-4000-a000-000000000001'$s$,'PAYROLL_NOT_READY','review blocked without assessment');
SELECT pg_temp.phase3_expect($s$SELECT public.payroll_phase3_write('save_input','12000000-0000-4000-a000-000000000001','22000000-0000-4000-a000-000000000003','{}')$s$,'PAYROLL_FORBIDDEN','employee cannot author statutory input');
SELECT set_config('payroll_phase3.input','{"employment_category":"synthetic","tax_jurisdiction":"NG-TEST","pension_jurisdiction":"NG-TEST","current_reliefs":{"pension_employee_actual":"0","nhf_actual":"0","nhis_actual":"0","owner_occupied_mortgage_interest_actual":"0","life_insurance_actual":"0","annual_rent_paid":"0","other_claims_evidence_verified":false,"rent_claim_evidence_verified":false},"relief_evidence_reference":"synthetic evidence","opening_ytd":{"gross_emoluments":"0","paye_withheld":"0","reliefs":{"pension_employee_actual":"0","nhf_actual":"0","nhis_actual":"0","owner_occupied_mortgage_interest_actual":"0","life_insurance_actual":"0","annual_rent_paid":"0","other_claims_evidence_verified":false,"rent_claim_evidence_verified":false},"source_period_id":null,"opening_evidence_reference":"synthetic opening evidence"}}',false);
SELECT set_config('payroll_phase3.input_id',(public.payroll_phase3_write('save_input','12000000-0000-4000-a000-000000000001','22000000-0000-4000-a000-000000000001',
  jsonb_build_object('period_id','52000000-0000-4000-a000-000000000001','membership_id','32000000-0000-4000-a000-000000000003','input',current_setting('payroll_phase3.input')::jsonb))->>'id'),false);
UPDATE public.payroll_periods SET snapshot_hash=repeat('c',64) WHERE id='52000000-0000-4000-a000-000000000001';
SELECT pg_temp.phase3_expect(format('SELECT public.payroll_phase3_write(%L,%L,%L,jsonb_build_object(''input_id'',%L))','verify_input','12000000-0000-4000-a000-000000000001','22000000-0000-4000-a000-000000000002',current_setting('payroll_phase3.input_id')),'PAYROLL_CONFLICT','stale draft input cannot be verified');
UPDATE public.payroll_periods SET snapshot_hash=repeat('a',64) WHERE id='52000000-0000-4000-a000-000000000001';
SELECT pg_temp.phase3_expect(format('SELECT public.payroll_phase3_write(%L,%L,%L,jsonb_build_object(''input_id'',%L))','verify_input','12000000-0000-4000-a000-000000000001','22000000-0000-4000-a000-000000000001',current_setting('payroll_phase3.input_id')),'PAYROLL_FORBIDDEN','maker cannot verify own input');
SELECT public.payroll_phase3_write('verify_input','12000000-0000-4000-a000-000000000001','22000000-0000-4000-a000-000000000002',jsonb_build_object('input_id',current_setting('payroll_phase3.input_id')));
SELECT pg_temp.phase3_assert((SELECT status='verified' AND verified_by='22000000-0000-4000-a000-000000000002' FROM public.payroll_statutory_inputs WHERE id=current_setting('payroll_phase3.input_id')::uuid),'separate input verification persisted');

-- Synthetic approved rules model the already-tested Phase 2 approval outcome.
INSERT INTO public.payroll_statutory_rule_versions(id,organization_id,rule_key,version,name,jurisdiction,category,effective_from,config,rounding_policy,source_references,created_by)
 VALUES
 ('62000000-0000-4000-a000-000000000001','12000000-0000-4000-a000-000000000001','paye_p3',1,'Synthetic PAYE','NG-TEST','paye','2026-01-01','{}','{}','[{"title":"Synthetic","url":"https://example.invalid","provision":"test"}]','22000000-0000-4000-a000-000000000001'),
 ('62000000-0000-4000-a000-000000000002','12000000-0000-4000-a000-000000000001','pension_p3',1,'Synthetic pension','NG-TEST','pension','2026-01-01','{}','{}','[{"title":"Synthetic","url":"https://example.invalid","provision":"test"}]','22000000-0000-4000-a000-000000000001');
INSERT INTO public.approval_instances(organization_id,subject_type,subject_id,payroll_statutory_rule_version_id,requested_by,workflow_snapshot,status)
 SELECT organization_id,'payroll_statutory_rule_version',id,id,'22000000-0000-4000-a000-000000000001','{}','completed'
 FROM public.payroll_statutory_rule_versions WHERE organization_id='12000000-0000-4000-a000-000000000001';
UPDATE public.payroll_statutory_rule_versions r SET approval_status='pending_approval',approval_instance_id=ai.id
 FROM public.approval_instances ai WHERE ai.payroll_statutory_rule_version_id=r.id AND r.organization_id='12000000-0000-4000-a000-000000000001';
UPDATE public.payroll_statutory_rule_versions r SET approval_status='approved',approved_by='22000000-0000-4000-a000-000000000002',approved_at=now(),approval_instance_id=ai.id
 FROM public.approval_instances ai WHERE ai.payroll_statutory_rule_version_id=r.id AND r.organization_id='12000000-0000-4000-a000-000000000001';

SELECT set_config('payroll_phase3.commit',jsonb_build_object(
 'period_id','52000000-0000-4000-a000-000000000001','expected_revision',1,'expected_draft_hash',repeat('a',64),
 'source_ids',jsonb_build_array('42000000-0000-4000-a000-000000000001'),'input_ids',jsonb_build_array(current_setting('payroll_phase3.input_id')),
 'calculation',jsonb_build_object('definition',jsonb_build_object('version','payroll-statutory-monthly-v1'),'snapshot_hash',repeat('b',64),
  'rule_versions',jsonb_build_array(jsonb_build_object('id','62000000-0000-4000-a000-000000000001','version',1),jsonb_build_object('id','62000000-0000-4000-a000-000000000002','version',1)),
  'totals',jsonb_build_object('gross','100.00','taxable_gross_current','100.00','paye','0.00','employee_pension','0.00','employer_pension','0.00','statutory_deductions','0.00','net_pay','100.00','employer_cost','100.00'),
  'results',jsonb_build_array(jsonb_build_object('membership_id','32000000-0000-4000-a000-000000000003','compensation_id','42000000-0000-4000-a000-000000000001',
   'input_snapshot',jsonb_build_object('statutory_inputs',jsonb_build_object('policy',current_setting('payroll_phase3.input')::jsonb,'ytd',current_setting('payroll_phase3.input')::jsonb->'opening_ytd','input_record_id',current_setting('payroll_phase3.input_id'),'input_record_version',1),'statutory',jsonb_build_object('status','calculated','paye',jsonb_build_object('rule_id','62000000-0000-4000-a000-000000000001'),'pension',jsonb_build_object('rule_id','62000000-0000-4000-a000-000000000002'))),
   'breakdown',jsonb_build_object('gross','100.00','deductions','0.00','employer_contributions','0.00','taxable_gross_current','100.00','paye','0.00','employee_pension','0.00','employer_pension','0.00','statutory_deductions','0.00','net_pay','100.00','employer_cost','100.00')))))::text,false);
SELECT pg_temp.phase3_expect($s$SELECT public.payroll_phase3_write('commit_statutory','12000000-0000-4000-a000-000000000001','22000000-0000-4000-a000-000000000001',jsonb_set(current_setting('payroll_phase3.commit')::jsonb,'{input_ids}','[]'::jsonb))$s$,'PAYROLL_CONFLICT','missing verified source blocks commit');
SELECT pg_temp.phase3_expect($s$SELECT public.payroll_phase3_write('commit_statutory','12000000-0000-4000-a000-000000000001','22000000-0000-4000-a000-000000000001',jsonb_set(current_setting('payroll_phase3.commit')::jsonb,'{calculation,results,0,input_snapshot,statutory_inputs,ytd,gross_emoluments}','"999"'::jsonb))$s$,'PAYROLL_CONFLICT','forged opening YTD is rejected');
SELECT pg_temp.phase3_expect($s$SELECT public.payroll_phase3_write('commit_statutory','12000000-0000-4000-a000-000000000001','22000000-0000-4000-a000-000000000001',jsonb_set(current_setting('payroll_phase3.commit')::jsonb,'{calculation,totals,net_pay}','"999"'::jsonb))$s$,'PAYROLL_INVALID','forged net total is rejected');
SELECT set_config('payroll_test.fail_audit','yes',false);
SELECT pg_temp.phase3_expect($s$SELECT public.payroll_phase3_write('commit_statutory','12000000-0000-4000-a000-000000000001','22000000-0000-4000-a000-000000000001',current_setting('payroll_phase3.commit')::jsonb)$s$,'synthetic audit failure','failed audit rolls back statutory commit');
SELECT set_config('payroll_test.fail_audit','no',false);
SELECT pg_temp.phase3_assert((SELECT statutory_status='not_assessed' FROM public.payroll_periods WHERE id='52000000-0000-4000-a000-000000000001'),'failed commit preserved period state');
SELECT pg_temp.phase3_assert((SELECT count(*)=1 AND max(input_snapshot->>'statutory_status')='not_assessed' FROM public.payroll_results WHERE period_id='52000000-0000-4000-a000-000000000001'),'failed commit preserved draft result');
SELECT public.payroll_phase3_write('commit_statutory','12000000-0000-4000-a000-000000000001','22000000-0000-4000-a000-000000000001',current_setting('payroll_phase3.commit')::jsonb);
SELECT pg_temp.phase3_assert((SELECT statutory_status='calculated' AND revision=2 AND totals->>'net_pay'='100.00' FROM public.payroll_periods WHERE id='52000000-0000-4000-a000-000000000001'),'statutory period committed atomically');
SELECT pg_temp.phase3_assert((SELECT count(*)=1 AND max(breakdown->>'net_pay')='100.00' FROM public.payroll_results WHERE period_id='52000000-0000-4000-a000-000000000001'),'employee statutory result persisted');
SELECT pg_temp.phase3_expect($s$SELECT public.payroll_phase3_write('commit_statutory','12000000-0000-4000-a000-000000000001','22000000-0000-4000-a000-000000000001',current_setting('payroll_phase3.commit')::jsonb)$s$,'PAYROLL_NOT_READY','repeated commit rejected');

-- Existing shared workflow moves only the fully assessed period into review.
SELECT public.payroll_phase2_write('submit_period_for_approval','12000000-0000-4000-a000-000000000001','22000000-0000-4000-a000-000000000001',
 jsonb_build_object('period_id','52000000-0000-4000-a000-000000000001','expected_revision',2,
  'workflow_snapshot',jsonb_build_object('id','synthetic_p3','steps',jsonb_build_array(jsonb_build_object('id','review','type','approval'))),
  'first_stage',jsonb_build_object('step_id','review','stage_name','Review','assigned_approver_id','22000000-0000-4000-a000-000000000002')));
SELECT pg_temp.phase3_assert((SELECT status='under_review' AND statutory_status='calculated' AND approval_instance_id IS NOT NULL FROM public.payroll_periods WHERE id='52000000-0000-4000-a000-000000000001'),'shared review workflow linked to assessed period');
SELECT pg_temp.phase3_expect($s$DELETE FROM public.payroll_results WHERE period_id='52000000-0000-4000-a000-000000000001'$s$,'PAYROLL_IMMUTABLE','review protects statutory result history');
-- Finalization requires an independent payroll approval and a distinct payment attestation.
SELECT pg_temp.phase3_expect($s$UPDATE public.payroll_periods SET status='finalized' WHERE id='52000000-0000-4000-a000-000000000001'$s$,'PAYROLL_IMMUTABLE','direct finalization before approval is denied');
SELECT set_config('request.jwt.claim.sub','22000000-0000-4000-a000-000000000002',false);
SELECT public.decide_approval_stage_for_payroll('12000000-0000-4000-a000-000000000001',
  (SELECT s.id FROM public.approval_stage_instances s JOIN public.approval_instances a ON a.id=s.approval_instance_id
   WHERE a.payroll_period_id='52000000-0000-4000-a000-000000000001' AND s.status='active'),
  'approved','Reviewed statutory payroll');
SELECT pg_temp.phase3_assert((SELECT status='approved' AND revision=4 FROM public.payroll_periods WHERE id='52000000-0000-4000-a000-000000000001'),'shared approval completed before finalization');
SELECT pg_temp.phase3_expect($s$SELECT public.payroll_finalize_write('finalize','12000000-0000-4000-a000-000000000001','22000000-0000-4000-a000-000000000002',
  '{"period_id":"52000000-0000-4000-a000-000000000001","expected_revision":4,"snapshot_hash":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","confirmed_net_pay":"100.00","confirmed":true}'::jsonb)$s$,'PAYROLL_NOT_READY','finalization without payment authorization is denied');
SELECT set_config('request.jwt.claim.sub','22000000-0000-4000-a000-000000000001',false);
SELECT pg_temp.phase3_expect($s$SELECT public.payroll_finalize_write('authorize_payment','12000000-0000-4000-a000-000000000001','22000000-0000-4000-a000-000000000001',
  '{"period_id":"52000000-0000-4000-a000-000000000001","expected_revision":4,"snapshot_hash":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","confirmed_net_pay":"100.00","confirmed":true}'::jsonb)$s$,'PAYROLL_FORBIDDEN','payroll creator cannot authorize payment');
SELECT set_config('request.jwt.claim.sub','22000000-0000-4000-a000-000000000002',false);
SELECT pg_temp.phase3_expect($s$SELECT public.payroll_finalize_write('authorize_payment','12000000-0000-4000-a000-000000000001','22000000-0000-4000-a000-000000000002',
  '{"period_id":"52000000-0000-4000-a000-000000000001","expected_revision":4,"snapshot_hash":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","confirmed_net_pay":"99.00","confirmed":true}'::jsonb)$s$,'PAYROLL_CONFLICT','forged net payment is denied');
SELECT public.payroll_finalize_write('authorize_payment','12000000-0000-4000-a000-000000000001','22000000-0000-4000-a000-000000000002',
  '{"period_id":"52000000-0000-4000-a000-000000000001","expected_revision":4,"snapshot_hash":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","confirmed_net_pay":"100.00","confirmed":true}'::jsonb);
SELECT pg_temp.phase3_assert((SELECT approved_by='22000000-0000-4000-a000-000000000002' FROM public.payroll_payment_authorizations WHERE period_id='52000000-0000-4000-a000-000000000001'),'separate payment authorization stored');
SELECT pg_temp.phase3_expect($s$SELECT public.payroll_finalize_write('finalize','12000000-0000-4000-a000-000000000001','22000000-0000-4000-a000-000000000002',
  '{"period_id":"52000000-0000-4000-a000-000000000001","expected_revision":4,"snapshot_hash":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","confirmed_net_pay":"100.00","confirmed":true}'::jsonb)$s$,'PAYROLL_NOT_READY','payment authorizer cannot also finalize');
SELECT set_config('request.jwt.claim.sub','22000000-0000-4000-a000-000000000001',false);
SELECT set_config('payroll_test.fail_audit','yes',false);
SELECT pg_temp.phase3_expect($s$SELECT public.payroll_finalize_write('finalize','12000000-0000-4000-a000-000000000001','22000000-0000-4000-a000-000000000001',
  '{"period_id":"52000000-0000-4000-a000-000000000001","expected_revision":4,"snapshot_hash":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","confirmed_net_pay":"100.00","confirmed":true}'::jsonb)$s$,'synthetic audit failure','failed finalization audit rolls back status');
SELECT set_config('payroll_test.fail_audit','no',false);
SELECT pg_temp.phase3_assert((SELECT status='approved' FROM public.payroll_periods WHERE id='52000000-0000-4000-a000-000000000001'),'failed finalization preserved approval');
SELECT public.payroll_finalize_write('finalize','12000000-0000-4000-a000-000000000001','22000000-0000-4000-a000-000000000001',
  '{"period_id":"52000000-0000-4000-a000-000000000001","expected_revision":4,"snapshot_hash":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","confirmed_net_pay":"100.00","confirmed":true}'::jsonb);
SELECT pg_temp.phase3_assert((SELECT status='finalized' AND finalized_by='22000000-0000-4000-a000-000000000001' AND revision=5 FROM public.payroll_periods WHERE id='52000000-0000-4000-a000-000000000001'),'approved payroll finalized and locked');
SELECT pg_temp.phase3_expect($s$UPDATE public.payroll_periods SET totals='{"net_pay":"999"}'::jsonb WHERE id='52000000-0000-4000-a000-000000000001'$s$,'PAYROLL_IMMUTABLE','finalized period cannot be changed');
SELECT pg_temp.phase3_expect($s$DELETE FROM public.payroll_results WHERE period_id='52000000-0000-4000-a000-000000000001'$s$,'PAYROLL_IMMUTABLE','finalized results cannot be deleted');
SELECT set_config('request.jwt.claim.sub','22000000-0000-4000-a000-000000000003',false);
SET LOCAL ROLE authenticated;
SELECT pg_temp.phase3_assert((SELECT count(*)=0 FROM public.payroll_statutory_inputs WHERE organization_id='12000000-0000-4000-a000-000000000001'),'employee RLS hides statutory inputs');
SELECT pg_temp.phase3_assert((SELECT count(*)=0 FROM public.payroll_payment_authorizations WHERE organization_id='12000000-0000-4000-a000-000000000001'),'employee RLS hides payment authorizations');
RESET ROLE;
INSERT INTO public.organizations(id,name,status) VALUES('12000000-0000-4000-a000-000000000002','Foreign synthetic tenant','active');
INSERT INTO auth.users(id,email) VALUES('22000000-0000-4000-a000-000000000004','foreign3@example.invalid');
INSERT INTO public.profiles(id,display_name) VALUES('22000000-0000-4000-a000-000000000004','Foreign administrator');
INSERT INTO public.organization_memberships(id,organization_id,user_id,role_key,status)
 VALUES('32000000-0000-4000-a000-000000000004','12000000-0000-4000-a000-000000000002','22000000-0000-4000-a000-000000000004','business_admin','active');
SELECT set_config('request.jwt.claim.sub','22000000-0000-4000-a000-000000000004',false);
SET LOCAL ROLE authenticated;
SELECT pg_temp.phase3_assert((SELECT count(*)=0 FROM public.payroll_statutory_inputs WHERE organization_id='12000000-0000-4000-a000-000000000001'),'cross-tenant RLS hides statutory inputs');
SELECT pg_temp.phase3_assert((SELECT count(*)=0 FROM public.payroll_payment_authorizations WHERE organization_id='12000000-0000-4000-a000-000000000001'),'cross-tenant RLS hides payment authorizations');
RESET ROLE;
SELECT 'PASS' AS result,count(*) AS checks FROM pg_temp.phase3_checks;
ROLLBACK;
