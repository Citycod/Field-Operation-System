import { NextRequest, NextResponse } from 'next/server';
import { authenticatedFormulaService } from '@/lib/services/server-formula-service';
import { formulaApiError } from '@/lib/forms/formula-api-response';

export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  try {
    const body = await request.json() as { organizationId?: string; versionId?: string; draftVersionId?: string; language?: 'javascript' | 'typescript'; source?: string; inputs?: Record<string, unknown>; outputType?: 'decimal' | 'boolean' | 'string' };
    if (!body.organizationId || !body.inputs || typeof body.inputs !== 'object' || Array.isArray(body.inputs) || (!body.versionId && !body.draftVersionId && (!body.language || typeof body.source !== 'string' || !body.outputType))) {
      return NextResponse.json({ error: 'Organization, code, language, output type and JSON inputs are required.' }, { status: 400 });
    }
    const { service, userId } = await authenticatedFormulaService();
    const result = body.draftVersionId
      ? await service.testDraftCode(userId, body.organizationId, body.draftVersionId, body.inputs)
      : body.versionId
      ? await service.testPinnedCode(userId, body.organizationId, body.versionId, body.inputs)
      : await service.testCustomCode(userId, body.organizationId, body.source!, body.language!, body.inputs, body.outputType!);
    return NextResponse.json(result);
  } catch (error) { return formulaApiError(error); }
}
