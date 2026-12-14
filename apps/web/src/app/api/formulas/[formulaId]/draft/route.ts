import { NextRequest, NextResponse } from 'next/server';
import { authenticatedFormulaService } from '@/lib/services/server-formula-service';
import { formulaApiError } from '@/lib/forms/formula-api-response';

export async function POST(request: NextRequest, { params }: { params: Promise<{ formulaId: string }> }) {
  try {
    const body = await request.json() as { organizationId?: string };
    if (!body.organizationId) return NextResponse.json({ error: 'Organization is required.' }, { status: 400 });
    const { formulaId } = await params;
    const { service, userId } = await authenticatedFormulaService();
    return NextResponse.json({ version: await service.createNextDraft(userId, body.organizationId, formulaId) }, { status: 201 });
  } catch (error) { return formulaApiError(error); }
}
