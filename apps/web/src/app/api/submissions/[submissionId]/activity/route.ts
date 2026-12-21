import { NextRequest } from 'next/server';
import { authenticatedSubmissionService } from '@/lib/services/server-form-service';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { recordActivity } from '@/lib/forms/record-activity';
import { submissionApiError } from '@/lib/forms/api-response';

export async function GET(request: NextRequest, { params }: { params: Promise<{ submissionId: string }> }) {
  try {
    const { submissionId } = await params;
    const organizationId = request.nextUrl.searchParams.get('organizationId') ?? '';
    if (![submissionId, organizationId].every(value => /^[0-9a-f-]{36}$/i.test(value)))
      return Response.json({ error: 'Valid organization and submission IDs are required.' }, { status: 400 });
    const { userId, service } = await authenticatedSubmissionService();
    await service.getAuthenticatedSubmissionDetail({ userId, organizationId, submissionId });
    const admin = createAdminClient();
    const [audit, notes] = await Promise.all([
      admin.from('audit_logs').select('id,event_type,actor_display_name,created_at,metadata')
        .eq('organization_id', organizationId).eq('entity_type', 'form_submission').eq('entity_id', submissionId)
        .order('created_at', { ascending: true }).limit(200),
      admin.from('submission_activity_notes').select('id,author_id,message,created_at')
        .eq('organization_id', organizationId).eq('submission_id', submissionId).order('created_at', { ascending: true }).limit(200),
    ]);
    if (audit.error || notes.error) throw new Error('Record activity is unavailable.');
    const noteRows = (notes.data ?? []) as unknown as Array<{ id: string; author_id: string; message: string; created_at: string }>;
    const authors = [...new Set(noteRows.map(note => note.author_id))];
    const profiles = authors.length ? await admin.from('profiles').select('id,display_name').in('id', authors) : null;
    const names = Object.fromEntries((profiles?.data ?? []).map(row => [row.id, row.display_name ?? 'Team member']));
    return Response.json({ entries: recordActivity(audit.data ?? [], noteRows, names) }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) { return submissionApiError(error); }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ submissionId: string }> }) {
  try {
    const { submissionId } = await params;
    const body = await request.json() as { organizationId?: unknown; message?: unknown };
    const organizationId = typeof body.organizationId === 'string' ? body.organizationId : '';
    if (![submissionId, organizationId].every(value => /^[0-9a-f-]{36}$/i.test(value)) || typeof body.message !== 'string' || !body.message.trim() || body.message.length > 2000)
      return Response.json({ error: 'Enter a note of 1 to 2000 characters.' }, { status: 400 });
    const { userId, service } = await authenticatedSubmissionService();
    await service.getAuthenticatedSubmissionDetail({ userId, organizationId, submissionId });
    const session = await createClient();
    const { error } = await (session as any).rpc('add_submission_activity_note', {
      p_organization_id: organizationId, p_submission_id: submissionId, p_message: body.message.trim(),
    });
    if (error) throw new Error(error.message);
    return Response.json({ ok: true }, { status: 201 });
  } catch (error) { return submissionApiError(error); }
}
