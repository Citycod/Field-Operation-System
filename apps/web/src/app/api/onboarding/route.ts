import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';

const keys = new Set(['welcome', 'platform', 'formulas', 'forms', 'builder', 'code-editor']);

async function context(organizationId: string) {
  const session = await createClient();
  const { data: { user } } = await session.auth.getUser();
  if (!user || !organizationId) return null;
  const admin = createAdminClient();
  const { data: membership } = await admin.from('organization_memberships').select('role_key')
    .eq('organization_id', organizationId).eq('user_id', user.id).eq('status', 'active').maybeSingle();
  if (!membership) return null;
  return { session, admin, user, role: membership.role_key };
}

export async function GET(request: Request) {
  const organizationId = new URL(request.url).searchParams.get('organizationId') ?? '';
  const ctx = await context(organizationId);
  if (!ctx) return NextResponse.json({ error: 'Organization access required.' }, { status: 403 });
  const { data, error } = await (ctx.session as any).from('user_onboarding_progress').select('tour_key,state')
    .eq('organization_id', organizationId).eq('user_id', ctx.user.id);
  if (error) return NextResponse.json({ error: 'Could not load onboarding progress.' }, { status: 500 });
  const progress = Object.fromEntries(((data ?? []) as { tour_key: string; state: string }[]).map(row => [row.tour_key, row.state]));
  const canSetup = ctx.role === 'super_admin' || ctx.role === 'business_admin' || ctx.role === 'manager';
  if (!canSetup) return NextResponse.json({ progress });
  const [staff, formulas, forms, payroll] = await Promise.all([
    ctx.admin.from('organization_memberships').select('id', { count: 'exact', head: true }).eq('organization_id', organizationId).eq('status', 'active'),
    ctx.admin.from('formula_definitions').select('id', { count: 'exact', head: true }).eq('organization_id', organizationId),
    ctx.admin.from('forms').select('id', { count: 'exact', head: true }).eq('organization_id', organizationId),
    ctx.admin.from('payroll_periods').select('id', { count: 'exact', head: true }).eq('organization_id', organizationId).in('status', ['calculated', 'under_review', 'approved', 'finalized']),
  ]);
  if ([staff, formulas, forms, payroll].some(item => item.error))
    return NextResponse.json({ error: 'Could not load setup checklist.' }, { status: 500 });
  return NextResponse.json({ progress, checklist: {
    staff: (staff.count ?? 0) > 1,
    formula: (formulas.count ?? 0) > 0,
    form: (forms.count ?? 0) > 0,
    payroll: (payroll.count ?? 0) > 0,
  } });
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  if (!body || typeof body.organizationId !== 'string' || !keys.has(body.tourKey) || !['completed', 'skipped'].includes(body.state))
    return NextResponse.json({ error: 'Invalid tour progress.' }, { status: 400 });
  const ctx = await context(body.organizationId);
  if (!ctx) return NextResponse.json({ error: 'Organization access required.' }, { status: 403 });
  const { error } = await (ctx.session as any).from('user_onboarding_progress').upsert({
    user_id: ctx.user.id, organization_id: body.organizationId, tour_key: body.tourKey,
    state: body.state, updated_at: new Date().toISOString(),
  }, { onConflict: 'user_id,organization_id,tour_key' });
  if (error) return NextResponse.json({ error: 'Could not save tour progress.' }, { status: 500 });
  return NextResponse.json({ ok: true });
}
