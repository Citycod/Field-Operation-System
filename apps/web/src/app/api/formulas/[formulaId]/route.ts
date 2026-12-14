import { NextRequest, NextResponse } from 'next/server';
import { authenticatedFormulaService } from '@/lib/services/server-formula-service';
import { formulaApiError } from '@/lib/forms/formula-api-response';

type Context = { params: Promise<{ formulaId: string }> };
export async function GET(request: NextRequest, context: Context) {
  try {
    const organizationId = request.nextUrl.searchParams.get('organizationId');
    if (!organizationId) return NextResponse.json({ error: 'Organization is required.' }, { status: 400 });
    const { formulaId } = await context.params;
    const { service, userId } = await authenticatedFormulaService();
    return NextResponse.json(await service.detail(userId, organizationId, formulaId));
  } catch (error) { return formulaApiError(error); }
}
export async function PATCH(request: NextRequest, context: Context) {
  try {
    const body = await request.json() as { organizationId?: string; name?: string; description?: string };
    if (!body.organizationId || !body.name) return NextResponse.json({ error: 'Organization and name are required.' }, { status: 400 });
    const { formulaId } = await context.params;
    const { service, userId } = await authenticatedFormulaService();
    return NextResponse.json({ formula: await service.editMetadata(userId, body.organizationId, formulaId, body.name, body.description ?? '') });
  } catch (error) { return formulaApiError(error); }
}
