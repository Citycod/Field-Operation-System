import { NextRequest, NextResponse } from 'next/server';
import { authenticatedFormulaService } from '@/lib/services/server-formula-service';
import { formulaApiError } from '@/lib/forms/formula-api-response';
import type { FormulaAccessRow } from '@field/types';

export async function GET(request: NextRequest, { params }: { params: Promise<{ formulaId: string }> }) {
  try {
    const organizationId = request.nextUrl.searchParams.get('organizationId');
    if (!organizationId) return NextResponse.json({ error: 'Organization is required.' }, { status: 400 });
    const { formulaId } = await params;
    const { service, userId } = await authenticatedFormulaService();
    return NextResponse.json({ access: await service.roleAccess(userId, organizationId, formulaId) });
  } catch (error) { return formulaApiError(error); }
}

export async function PUT(request: NextRequest, { params }: { params: Promise<{ formulaId: string }> }) {
  try {
    const body = await request.json() as { organizationId?: string; role?: FormulaAccessRow['role_key']; enabled?: boolean };
    if (!body.organizationId || !body.role || typeof body.enabled !== 'boolean') return NextResponse.json({ error: 'Organization, role and access choice are required.' }, { status: 400 });
    const { formulaId } = await params;
    const { service, userId } = await authenticatedFormulaService();
    await service.setRoleAccess(userId, body.organizationId, formulaId, body.role, body.enabled);
    return NextResponse.json({ ok: true });
  } catch (error) { return formulaApiError(error); }
}
