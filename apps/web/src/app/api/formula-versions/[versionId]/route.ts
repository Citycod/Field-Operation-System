import { NextRequest, NextResponse } from 'next/server';
import { authenticatedFormulaService } from '@/lib/services/server-formula-service';
import { formulaApiError } from '@/lib/forms/formula-api-response';
import type { FormulaDraftContent } from '@/lib/services/formula-library-service';

type Context = { params: Promise<{ versionId: string }> };
export async function PATCH(request: NextRequest, context: Context) {
  try {
    const body = await request.json() as { organizationId?: string; action?: 'edit' | 'publish' | 'archive' | 'revoke'; content?: FormulaDraftContent; reason?: string };
    if (!body.organizationId || !body.action) return NextResponse.json({ error: 'Organization and action are required.' }, { status: 400 });
    const { versionId } = await context.params;
    const { service, userId } = await authenticatedFormulaService();
    const args = [userId, body.organizationId, versionId] as const;
    const version = body.action === 'edit' && body.content ? await service.editDraft(...args, body.content)
      : body.action === 'publish' ? await service.publish(...args)
      : body.action === 'archive' ? await service.archive(...args)
      : body.action === 'revoke' ? await service.revoke(...args, body.reason ?? '')
      : null;
    if (!version) return NextResponse.json({ error: 'Invalid formula action or missing content.' }, { status: 400 });
    return NextResponse.json({ version });
  } catch (error) { return formulaApiError(error); }
}
