import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@field/types';
import { createClient } from '../supabase/server';
import { createAdminClient } from '../supabase/admin';
import { SupabaseMembershipRepository } from '../repositories/supabase/supabase-membership-repository';
import { SupabaseOrganizationRepository } from '../repositories/supabase/supabase-organization-repository';
import { SupabasePayrollRepository } from '../repositories/supabase/supabase-payroll-repository';
import { SupabaseFormRepository } from '../repositories/supabase/supabase-form-repository';
import { SupabaseApprovalRepository } from '../repositories/supabase/supabase-approval-repository';
import { ApprovalService } from './approval-service';
import { PayrollService } from './payroll-service';

async function authenticatedReader() {
  const session = await createClient();
  const { data: { user }, error } = await session.auth.getUser();
  if (error || !user) throw new Error('AUTHENTICATION_REQUIRED');
  const reader = session as unknown as SupabaseClient<Database>;
  return { userId: user.id, reader };
}

export async function authenticatedPayrollReadService() {
  const { userId, reader } = await authenticatedReader();
  return {
    userId,
    // Read endpoints never need a privileged writer. Tenant RLS still applies.
    service: new PayrollService(new SupabasePayrollRepository(reader, reader), new SupabaseMembershipRepository(reader), new SupabaseOrganizationRepository(reader)),
  };
}

export async function authenticatedPayrollService() {
  const { userId, reader } = await authenticatedReader();
  const admin = createAdminClient();
  return {
    userId,
    service: new PayrollService(new SupabasePayrollRepository(reader, admin), new SupabaseMembershipRepository(reader), new SupabaseOrganizationRepository(reader)),
    approvals: new ApprovalService(new SupabaseFormRepository(reader), new SupabaseApprovalRepository(reader, admin), new SupabaseMembershipRepository(reader)),
  };
}
