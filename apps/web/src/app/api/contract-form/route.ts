import { NextRequest } from 'next/server';
import { validatePublishableSchema } from '@field/form-engine';
import { authenticatedFormService } from '@/lib/services/server-form-service';
import { buildContractFormSchema } from '@/lib/forms/contract-form-schema';

export async function POST(request: NextRequest) {
  try {
    const body = await request.json() as { organizationId?: unknown };
    const organizationId = typeof body.organizationId === 'string' ? body.organizationId : '';
    if (!/^[0-9a-f-]{36}$/i.test(organizationId))
      return Response.json({ code: 'INVALID_REQUEST', error: 'Valid organization ID required.' }, { status: 400 });
    const { userId, service } = await authenticatedFormService();
    const key = `employment_contract_${crypto.randomUUID().slice(0, 12).replaceAll('-', '')}`;
    const schema = buildContractFormSchema(key);
    const validation = validatePublishableSchema(schema);
    if (!validation.valid) throw new Error(`Contract form is not publishable: ${JSON.stringify(validation.errors)}`);
    const created = await service.createForm({ userId, organizationId, key, title: schema.form.title, description: schema.form.description });
    await service.saveDraft({ userId, organizationId, formId: created.form.id, versionId: created.version.id, schema,
      changeNote: 'Configure versioned employment contract template' });
    await service.publishForm({ userId, organizationId, formId: created.form.id, versionId: created.version.id,
      changeNote: 'Publish employment contract form' });
    return Response.json({ formId: created.form.id, versionId: created.version.id }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Contract form could not be created.';
    const status = message === 'AUTHENTICATION_REQUIRED' ? 401 : /Unauthorized|permission|Forbidden/i.test(message) ? 403 : 422;
    return Response.json({ error: message }, { status });
  }
}
