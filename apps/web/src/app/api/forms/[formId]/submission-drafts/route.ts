import { NextRequest } from 'next/server';
import { authenticatedSubmissionService } from '@/lib/services/server-form-service';
import { submissionApiError } from '@/lib/forms/api-response';

export async function POST(request: NextRequest, { params }: { params: Promise<{ formId: string }> }) {
  try {
    const { formId } = await params;
    const body = await request.json() as { organizationId?: unknown; draftId?: unknown;
      fields?: unknown; details?: unknown; notes?: unknown; documents?: unknown };
    if (typeof body.organizationId !== 'string' || !/^[0-9a-f-]{36}$/i.test(body.organizationId) ||
      !/^[0-9a-f-]{36}$/i.test(formId) || (body.draftId != null &&
        (typeof body.draftId !== 'string' || !/^[0-9a-f-]{36}$/i.test(body.draftId))) ||
      !body.fields || typeof body.fields !== 'object' || Array.isArray(body.fields))
      return Response.json({ error: 'Valid organization, form and draft fields are required.' }, { status: 400 });
    const { service, userId } = await authenticatedSubmissionService();
    const draft = await service.saveAuthenticatedDraft({ userId, organizationId: body.organizationId,
      formId, draftId: typeof body.draftId === 'string' ? body.draftId : null,
      payload: { fields: body.fields as Record<string, unknown>,
        details: body.details as never, notes: body.notes as never, documents: body.documents as never } });
    return Response.json({ draftId: draft.id, status: draft.status }, { status: 200,
      headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) { return submissionApiError(error); }
}
