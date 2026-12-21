import { NextRequest } from 'next/server';
import { authenticatedSubmissionService } from '@/lib/services/server-form-service';
import { createClient } from '@/lib/supabase/server';
import { submissionApiError } from '@/lib/forms/api-response';

export async function POST(request: NextRequest, { params }: { params: Promise<{ submissionId: string }> }) {
  try {
    const { submissionId } = await params;
    const body = await request.json() as { organizationId?: unknown };
    const organizationId = typeof body.organizationId === 'string' ? body.organizationId : '';
    if (![submissionId, organizationId].every(value => /^[0-9a-f-]{36}$/i.test(value)))
      return Response.json({ error: 'Valid organization and submission IDs are required.' }, { status: 400 });
    const { userId, service } = await authenticatedSubmissionService();
    await service.getAuthenticatedSubmissionDetail({ userId, organizationId, submissionId });
    const session = await createClient();
    const { error } = await (session as any).rpc('withdraw_form_submission', {
      p_organization_id: organizationId, p_submission_id: submissionId,
    });
    if (error) throw new Error(error.message);
    return Response.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return submissionApiError(error); }
}
