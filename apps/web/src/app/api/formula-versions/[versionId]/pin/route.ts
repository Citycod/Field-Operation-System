import { NextRequest, NextResponse } from 'next/server';
import { authenticatedFormulaService } from '@/lib/services/server-formula-service';
import { formulaApiError } from '@/lib/forms/formula-api-response';

export async function GET(request: NextRequest, { params }: { params: Promise<{ versionId: string }> }) {
  try {
    const organizationId = request.nextUrl.searchParams.get('organizationId');
    if (!organizationId) return NextResponse.json({ error: 'Organization is required.' }, { status: 400 });
    const { versionId } = await params;
    const { service, userId } = await authenticatedFormulaService();
    return NextResponse.json({ pin: await service.pinForForm(userId, organizationId, versionId) });
  } catch (error) { return formulaApiError(error); }
}
