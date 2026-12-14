import { NextRequest } from 'next/server';
import type { Database } from '@field/types';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { SupabaseFormRepository } from '@/lib/repositories/supabase/supabase-form-repository';
import { SupabaseSubmissionRepository } from '@/lib/repositories/supabase/supabase-submission-repository';
import { SupabaseMembershipRepository } from '@/lib/repositories/supabase/supabase-membership-repository';
import { ContractDocumentService } from '@/lib/documents/contract-document-service';

export async function GET(request: NextRequest, { params }: { params: Promise<{ submissionId: string }> }) {
  try {
    const organizationId = request.nextUrl.searchParams.get('organizationId') ?? '';
    const { submissionId } = await params;
    if (![organizationId, submissionId].every(value => /^[0-9a-f-]{36}$/i.test(value)))
      return Response.json({ code: 'DOCUMENT_INVALID', error: 'Valid organization and submission identifiers are required.' }, { status: 400 });
    const session = await createClient();
    const { data: { user }, error } = await session.auth.getUser();
    if (error || !user) return Response.json({ code: 'AUTHENTICATION_REQUIRED' }, { status: 401 });
    const reader = session as unknown as SupabaseClient<Database>;
    const admin = createAdminClient();
    const service = new ContractDocumentService(new SupabaseSubmissionRepository(admin), new SupabaseFormRepository(admin), new SupabaseMembershipRepository(reader));
    const pdf = await service.generate(user.id, organizationId, submissionId);
    return new Response(Buffer.from(pdf), { status: 200, headers: {
      'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="employment-contract-${submissionId}.pdf"`,
      'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
    } });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'DOCUMENT_UNAVAILABLE';
    const code = message.split(':')[0];
    const status = code === 'DOCUMENT_FORBIDDEN' ? 403 : code === 'DOCUMENT_NOT_FOUND' ? 404 : code === 'DOCUMENT_INVALID' ? 422 : 503;
    return Response.json({ code, error: message }, { status, headers: { 'Cache-Control': 'no-store' } });
  }
}
