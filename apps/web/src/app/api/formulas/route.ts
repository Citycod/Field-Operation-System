import { NextRequest, NextResponse } from 'next/server';
import { authenticatedFormulaService } from '@/lib/services/server-formula-service';
import { formulaApiError } from '@/lib/forms/formula-api-response';
import type { FormulaDraftContent } from '@/lib/services/formula-library-service';

export async function GET(request: NextRequest) {
  try {
    const organizationId = request.nextUrl.searchParams.get('organizationId');
    if (!organizationId) return NextResponse.json({ error: 'Organization is required.' }, { status: 400 });
    const { service, userId } = await authenticatedFormulaService();
    if (request.nextUrl.searchParams.get('selectable') === '1') {
      return NextResponse.json({ formulas: await service.selectableVersions(userId, organizationId) });
    }
    return NextResponse.json({ formulas: await service.list(userId, organizationId) });
  } catch (error) { return formulaApiError(error); }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json() as { organizationId?: string; name?: string; description?: string; content?: FormulaDraftContent };
    if (!body.organizationId || !body.name || !body.content) return NextResponse.json({ error: 'Organization, name and expression contract are required.' }, { status: 400 });
    const { service, userId } = await authenticatedFormulaService();
    const created = await service.create(userId, body.organizationId, body.name, body.description ?? '', body.content);
    return NextResponse.json(created, { status: 201 });
  } catch (error) { return formulaApiError(error); }
}
