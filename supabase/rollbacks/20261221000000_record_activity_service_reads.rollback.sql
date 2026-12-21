-- Restore the privileges recorded before this migration (all four were absent).
REVOKE SELECT ON public.audit_logs FROM service_role;
REVOKE SELECT ON public.profiles FROM service_role;
REVOKE SELECT ON public.submission_activity_notes FROM service_role;
REVOKE SELECT ON public.payroll_activity_notes FROM service_role;
