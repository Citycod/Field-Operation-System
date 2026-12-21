import { NextRequest } from 'next/server';
import { authenticatedPayrollReadService } from '@/lib/services/server-payroll-service';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { recordActivity } from '@/lib/forms/record-activity';

export async function GET(request: NextRequest) {
  try {
    const organizationId = request.nextUrl.searchParams.get('organizationId') ?? '';
    const periodId = request.nextUrl.searchParams.get('periodId') ?? '';
    if (![organizationId, periodId].every(value => /^[0-9a-f-]{36}$/i.test(value)))
      return Response.json({ error: 'Valid organization and payroll period IDs are required.' }, { status: 400 });
    const { userId, service } = await authenticatedPayrollReadService();
    await service.details(userId, organizationId, periodId);
    const admin = createAdminClient();
    const [audit, notes] = await Promise.all([
      admin.from('audit_logs').select('id,event_type,actor_display_name,created_at,metadata')
        .eq('organization_id', organizationId).eq('entity_type', 'payroll').eq('entity_id', periodId)
        .order('created_at', { ascending: true }).limit(200),
      admin.from('payroll_activity_notes').select('id,author_id,message,created_at')
        .eq('organization_id', organizationId).eq('period_id', periodId).order('created_at', { ascending: true }).limit(200),
    ]);
    if (audit.error || notes.error) throw new Error('Payroll activity is unavailable.');
    const authors = [...new Set((notes.data ?? []).map(note => note.author_id))];
    const profiles = authors.length ? await admin.from('profiles').select('id,display_name').in('id', authors) : null;
    const names = Object.fromEntries((profiles?.data ?? []).map(row => [row.id, row.display_name ?? 'Team member']));
    return Response.json({ entries: recordActivity(audit.data ?? [], notes.data ?? [], names) }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'PAYROLL_ACTIVITY_UNAVAILABLE';
    const status = message.includes('AUTHENTICATION_REQUIRED') ? 401 : /FORBIDDEN|Unauthorized/.test(message) ? 403 : /NOT_FOUND/.test(message) ? 404 : 503;
    return Response.json({ error: message }, { status });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json() as { organizationId?: unknown; periodId?: unknown; message?: unknown };
    const organizationId = typeof body.organizationId === 'string' ? body.organizationId : '';
    const periodId = typeof body.periodId === 'string' ? body.periodId : '';
    if (![organizationId, periodId].every(value => /^[0-9a-f-]{36}$/i.test(value)) || typeof body.message !== 'string' || !body.message.trim() || body.message.length > 2000)
      return Response.json({ error: 'Enter a note of 1 to 2000 characters.' }, { status: 400 });
    const { userId, service } = await authenticatedPayrollReadService();
    await service.details(userId, organizationId, periodId);
    const session = await createClient();
    const { error } = await (session as any).rpc('add_payroll_activity_note', { p_organization_id: organizationId,
      p_period_id: periodId, p_message: body.message.trim() });
    if (error) throw new Error(error.message);
    return Response.json({ ok: true }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'PAYROLL_ACTIVITY_UNAVAILABLE';
    const status = message.includes('AUTHENTICATION_REQUIRED') ? 401 : /FORBIDDEN|Unauthorized/.test(message) ? 403 : 503;
    return Response.json({ error: message }, { status });
  }
}
