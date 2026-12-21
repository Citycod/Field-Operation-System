import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';

export async function GET(_request: Request, { params }: { params: Promise<{ organizationId: string }> }) {
  const { organizationId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(organizationId)) return Response.json({ error: 'Invalid company.' }, { status: 400 });
  const session = await createClient();
  const { data: { user } } = await session.auth.getUser();
  if (!user) return Response.json({ error: 'Sign in required.' }, { status: 401 });
  const admin = createAdminClient();
  const membership = await admin.from('organization_memberships').select('id').eq('organization_id', organizationId)
    .eq('user_id', user.id).eq('status', 'active').maybeSingle();
  if (membership.error || !membership.data) return Response.json({ error: 'Company access required.' }, { status: 403 });
  const [profile, payroll] = await Promise.all([
    admin.from('profiles').select('*').eq('id', user.id).maybeSingle(),
    admin.from('payroll_compensation_versions').select('department,employee_reference')
      .eq('organization_id', organizationId).eq('membership_id', membership.data.id)
      .order('effective_from', { ascending: false }).order('version', { ascending: false }).limit(1).maybeSingle(),
  ]);
  if (profile.error || payroll.error) return Response.json({ error: 'Your profile could not be loaded.' }, { status: 503 });
  return Response.json({ department: payroll.data?.department ?? '',
    employeeReference: payroll.data?.employee_reference ?? '', phone: (profile.data as { phone?: string } | null)?.phone ?? '' },
    { headers: { 'Cache-Control': 'private, no-store' } });
}
