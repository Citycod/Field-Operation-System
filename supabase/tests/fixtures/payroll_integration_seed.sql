-- Synthetic identities for the disposable PostgREST service integration test.
-- The minimal platform substrate omits normal Supabase service-role table grants.
GRANT SELECT ON public.organizations,public.organization_memberships TO service_role;
-- PostgREST v12 exposes the signed JWT in request.jwt.claims; the SQL-only fixture
-- uses request.jwt.claim.sub. Support both representations in this disposable DB.
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
 SELECT nullif(coalesce(nullif(current_setting('request.jwt.claim.sub',true),''),
  current_setting('request.jwt.claims',true)::jsonb->>'sub'),'')::uuid
$$;
INSERT INTO public.organizations(id,name,status) VALUES('13000000-0000-4000-a000-000000000001','Synthetic Integration Employer','active');
INSERT INTO auth.users(id,email) VALUES
 ('23000000-0000-4000-a000-000000000001','payroll-maker@example.invalid'),
 ('23000000-0000-4000-a000-000000000002','payroll-reviewer@example.invalid'),
 ('23000000-0000-4000-a000-000000000003','payroll-employee@example.invalid');
INSERT INTO public.profiles(id,display_name) VALUES
 ('23000000-0000-4000-a000-000000000001','Synthetic Maker'),
 ('23000000-0000-4000-a000-000000000002','Synthetic Reviewer'),
 ('23000000-0000-4000-a000-000000000003','Synthetic Employee');
INSERT INTO public.organization_memberships(id,organization_id,user_id,role_key,status) VALUES
 ('33000000-0000-4000-a000-000000000001','13000000-0000-4000-a000-000000000001','23000000-0000-4000-a000-000000000001','business_admin','active'),
 ('33000000-0000-4000-a000-000000000002','13000000-0000-4000-a000-000000000001','23000000-0000-4000-a000-000000000002','super_admin','active'),
 ('33000000-0000-4000-a000-000000000003','13000000-0000-4000-a000-000000000001','23000000-0000-4000-a000-000000000003','employee','active');
CREATE FUNCTION public.get_organization_members_roster(p_organization_id uuid)
RETURNS TABLE(membership_id uuid,organization_id uuid,user_id uuid,role_key text,status text,email text,
 first_name text,last_name text,display_name text,avatar_url text,created_at timestamptz,updated_at timestamptz)
LANGUAGE sql SECURITY DEFINER STABLE SET search_path='' AS $$
 SELECT m.id,m.organization_id,m.user_id,m.role_key,m.status,u.email,p.display_name,''::text,p.display_name,NULL::text,now(),now()
 FROM public.organization_memberships m JOIN auth.users u ON u.id=m.user_id JOIN public.profiles p ON p.id=m.user_id
 WHERE m.organization_id=p_organization_id AND public.get_organization_role(p_organization_id) IN ('business_admin','super_admin')
$$;
GRANT EXECUTE ON FUNCTION public.get_organization_members_roster(uuid) TO authenticated,service_role;

-- Synthetic approved rule outcomes; Phase 2 SQL tests separately exercise the approval transitions.
INSERT INTO public.payroll_statutory_rule_versions
 (id,organization_id,rule_key,version,name,jurisdiction,category,effective_from,
  taxable_components,pensionable_components,excluded_components,config,rounding_policy,source_references,created_by)
VALUES
 ('63000000-0000-4000-a000-000000000001','13000000-0000-4000-a000-000000000001','paye_integration',1,'Synthetic PAYE','NG-TEST','paye','2026-01-01',
  ARRAY['basic_salary'],ARRAY[]::text[],ARRAY[]::text[],
  '{"bands":[{"from":"0","to":null,"rate_percent":"0"}],"minimum_wage_exemption_annual":"0","rent_relief_rate_percent":"0","rent_relief_maximum_annual":"0","withholding_method":"cumulative_annual_liability"}',
  '{"id":"synthetic","scale":2,"significantDigits":40,"rounding":"half-even","roundingStage":"result"}',
  '[{"title":"Synthetic test rule","url":"https://example.invalid/test","provision":"test only"}]','23000000-0000-4000-a000-000000000001'),
 ('63000000-0000-4000-a000-000000000002','13000000-0000-4000-a000-000000000001','pension_integration',1,'Synthetic pension','NG-TEST','pension','2026-01-01',
  ARRAY[]::text[],ARRAY['basic_salary'],ARRAY[]::text[],
  '{"employee_rate_percent":"0","employer_rate_percent":"0","pensionable_component_keys":["basic_salary"],"eligible_employment_categories":["synthetic"],"excluded_employment_categories":[],"employer_funds_employee":false,"employer_full_contribution_rate_percent":null,"employer_full_minimum_rate_percent":null}',
  '{"id":"synthetic","scale":2,"significantDigits":40,"rounding":"half-even","roundingStage":"result"}',
  '[{"title":"Synthetic test rule","url":"https://example.invalid/test","provision":"test only"}]','23000000-0000-4000-a000-000000000001');
INSERT INTO public.approval_instances(organization_id,subject_type,subject_id,payroll_statutory_rule_version_id,requested_by,workflow_snapshot,status)
 SELECT organization_id,'payroll_statutory_rule_version',id,id,'23000000-0000-4000-a000-000000000001','{}','completed'
 FROM public.payroll_statutory_rule_versions WHERE organization_id='13000000-0000-4000-a000-000000000001';
UPDATE public.payroll_statutory_rule_versions r SET approval_status='pending_approval',approval_instance_id=ai.id
 FROM public.approval_instances ai WHERE ai.payroll_statutory_rule_version_id=r.id AND r.organization_id='13000000-0000-4000-a000-000000000001';
UPDATE public.payroll_statutory_rule_versions r SET approval_status='approved',approved_by='23000000-0000-4000-a000-000000000002',approved_at=now()
 WHERE r.organization_id='13000000-0000-4000-a000-000000000001';
