import { NextRequest } from 'next/server';
import { authenticatedFormService } from '@/lib/services/server-form-service';
import { storeFormFile, MAX_FORM_FILE_BYTES } from '@/lib/files/form-files';

export const runtime = 'nodejs';

export async function POST(request: NextRequest, context: { params: Promise<{ formId: string }> }) {
  try {
    const { formId } = await context.params;
    const length = Number(request.headers.get('content-length'));
    if (length && length > MAX_FORM_FILE_BYTES + 16384) return Response.json({ error: 'File exceeds 5 MB.' }, { status: 413 });
    const body = await request.formData();
    const organizationId = body.get('organizationId');
    const fieldKey = body.get('fieldKey');
    const file = body.get('file');
    if (typeof organizationId !== 'string' || typeof fieldKey !== 'string' || !(file instanceof File))
      return Response.json({ error: 'Organization, file field and file are required.' }, { status: 400 });
    if (file.size < 1 || file.size > MAX_FORM_FILE_BYTES) return Response.json({ error: 'File must be between 1 byte and 5 MB.' }, { status: 413 });
    const { service, userId } = await authenticatedFormService();
    const published = await service.getPublishedForm({ userId, organizationId, formId, action: 'create_submission' });
    const schema = published.publishedVersion.schema_jsonb;
    const fields = [...schema.header.sections.flatMap(section => section.fields),
      ...schema.tabs.flatMap(tab => tab.type === 'form' ? tab.sections.flatMap(section => section.fields) : [])];
    if (!fields.some(field => field.key === fieldKey && field.type === 'file') &&
      !schema.tabs.some(tab => tab.type === 'documents' && tab.key === fieldKey))
      return Response.json({ error: 'File field or Documents tab is not present in the published form.' }, { status: 422 });
    const saved = await storeFormFile({ organizationId, formId, userId, bytes: new Uint8Array(await file.arrayBuffer()) });
    return Response.json(saved, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Upload failed.';
    return Response.json({ error: message }, { status: /AUTHENTICATION/.test(message) ? 401 : /Unauthorized/.test(message) ? 403 : 422 });
  }
}
