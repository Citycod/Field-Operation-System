-- Activity routes authorize the record first, then read its audit and note history
-- through the server-only service role. The service role needs SQL SELECT grants;
-- BYPASSRLS alone does not grant table access.
GRANT SELECT ON public.audit_logs TO service_role;
GRANT SELECT ON public.profiles TO service_role;
GRANT SELECT ON public.submission_activity_notes TO service_role;
GRANT SELECT ON public.payroll_activity_notes TO service_role;
