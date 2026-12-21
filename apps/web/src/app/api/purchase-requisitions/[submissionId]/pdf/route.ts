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
    const presentation = await admin.from('organization_profiles').select('logo_path').eq('organization_id', organizationId).maybeSingle();
    if (presentation.error) throw new Error('Document information is unavailable.');
    let logoBytes: Uint8Array | undefined;
    let logoType: 'image/png' | 'image/jpeg' | undefined;
    const logoPath = presentation.data?.logo_path;
    if (logoPath) {
      const allowedOrigin = process.env.NEXT_PUBLIC_SUPABASE_URL ? new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).origin : '';
      const logoUrl = new URL(logoPath, allowedOrigin || request.nextUrl.origin);
      if (logoUrl.protocol === 'https:' && logoUrl.origin === allowedOrigin) {
        const response = await fetch(logoUrl, { signal: AbortSignal.timeout(3000) }).catch(() => null);
        const size = Number(response?.headers.get('content-length') ?? '0');
        const type = response?.headers.get('content-type')?.split(';')[0];
        if (response?.ok && size <= 1024 * 1024 && (type === 'image/png' || type === 'image/jpeg')) {
          const bytes = new Uint8Array(await response.arrayBuffer());
          if (bytes.length <= 1024 * 1024) { logoBytes = bytes; logoType = type; }
        }
      }
    }
    const pdf = await renderPurchaseRequisitionPdf({ schema: detail.formVersion.schema_jsonb, companyName: company.data.name,
      number: detail.submission.reference_number, status: detail.submission.status, createdAt: detail.submission.created_at,
      fields: detail.rendererValue.fields, rows: requisitionItemRows(detail.formVersion.schema_jsonb, detail.rendererValue.details),
      notes: (detail.rendererValue.notes as Array<{ text?: string }>),
      attachments: (Object.values(detail.rendererValue.documents).flat() as Array<{ name: string; size: number }>).map(file => ({ name: file.name, size: file.size })),
      logoBytes, logoType });
    return new Response(Buffer.from(pdf), { headers: { 'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="purchase-requisition-${submissionId}.pdf"`,
      'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'DOCUMENT_UNAVAILABLE';
    const status = /Unauthorized|permission|forbidden/i.test(message) ? 403 : /not found/i.test(message) ? 404 : /DOCUMENT_INVALID/.test(message) ? 422 : 503;
    return Response.json({ error: message }, { status });
  }
}
