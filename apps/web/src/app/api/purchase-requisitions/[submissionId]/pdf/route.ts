import { NextRequest } from 'next/server';
import { authenticatedSubmissionService } from '@/lib/services/server-form-service';
import { createAdminClient } from '@/lib/supabase/admin';
import { renderPurchaseRequisitionPdf, requisitionItemRows } from '@/lib/documents/purchase-requisition-pdf';

export async function GET(request: NextRequest, { params }: { params: Promise<{ submissionId: string }> }) {
  try {
    const { submissionId } = await params;
    const organizationId = request.nextUrl.searchParams.get('organizationId') ?? '';
    if (![submissionId, organizationId].every(value => /^[0-9a-f-]{36}$/i.test(value)))
      return Response.json({ error: 'Valid organization and submission IDs are required.' }, { status: 400 });
    const { userId, service } = await authenticatedSubmissionService();
    const detail = await service.getAuthenticatedSubmissionDetail({ userId, organizationId, submissionId });
    const admin = createAdminClient();
    const company = await admin.from('organizations').select('name').eq('id', organizationId).single();
    if (company.error) throw new Error('Company information is unavailable.');
    const pdf = renderPurchaseRequisitionPdf({ schema: detail.formVersion.schema_jsonb, companyName: company.data.name,
      number: detail.submission.reference_number, status: detail.submission.status, createdAt: detail.submission.created_at,
      fields: detail.rendererValue.fields, rows: requisitionItemRows(detail.formVersion.schema_jsonb, detail.rendererValue.details) });
    return new Response(Buffer.from(pdf), { headers: { 'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="purchase-requisition-${submissionId}.pdf"`,
      'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'DOCUMENT_UNAVAILABLE';
    const status = /Unauthorized|permission|forbidden/i.test(message) ? 403 : /not found/i.test(message) ? 404 : /DOCUMENT_INVALID/.test(message) ? 422 : 503;
    return Response.json({ error: message }, { status });
  }
}
