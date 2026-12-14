import { NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { SupabasePayrollRepository } from '@/lib/repositories/supabase/supabase-payroll-repository';
import { SupabaseMembershipRepository } from '@/lib/repositories/supabase/supabase-membership-repository';
import { PayslipService } from '@/lib/payroll/payslip-service';
import type { Database } from '@field/types';
import type { SupabaseClient } from '@supabase/supabase-js';

export async function GET(request: NextRequest) {
  try {
    const organizationId = request.nextUrl.searchParams.get('organizationId') ?? '';
    const periodId = request.nextUrl.searchParams.get('periodId') ?? '';
    const membershipId = request.nextUrl.searchParams.get('membershipId') ?? '';
    if (![organizationId, periodId, membershipId].every(value => /^[0-9a-f-]{36}$/i.test(value)))
      return Response.json({ code: 'PAYROLL_INVALID', error: 'Valid organization, period and employee identifiers are required.' }, { status: 400 });
    const session = await createClient();
    const { data: { user }, error } = await session.auth.getUser();
    if (error || !user) return Response.json({ code: 'AUTHENTICATION_REQUIRED' }, { status: 401 });
    const reader = session as unknown as SupabaseClient<Database>;
    const admin = createAdminClient();
    const service = new PayslipService(new SupabasePayrollRepository(admin, admin), new SupabaseMembershipRepository(reader));
    const pdf = await service.generate(user.id, organizationId, periodId, membershipId);
    return new Response(Buffer.from(pdf), { status: 200, headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="payslip-${periodId}-${membershipId}.pdf"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    } });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'PAYROLL_FAILED';
    const code = message.split(':')[0];
    const status = code === 'PAYROLL_FORBIDDEN' ? 403 : code === 'PAYROLL_NOT_FOUND' ? 404 : code === 'PAYROLL_NOT_READY' ? 409 : 503;
    return Response.json({ code, error: message }, { status, headers: { 'Cache-Control': 'no-store' } });
  }
}
