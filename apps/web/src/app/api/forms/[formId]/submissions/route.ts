import { NextRequest, NextResponse } from "next/server";
import { authenticatedSubmissionService } from "@/lib/services/server-form-service";
import { authenticatedFormService } from "@/lib/services/server-form-service";
import { authenticatedPayrollService } from "@/lib/services/server-payroll-service";
import { submitPayrollProfileForm } from "@/lib/payroll/submit-payroll-form";
import { submissionApiError } from "@/lib/forms/api-response";
import type {
  SubmissionSortField,
  SubmissionSortOrder,
} from "@/lib/repositories/submission-repository";

const VALID_SORT_FIELDS: SubmissionSortField[] = [
  "created_at",
  "submitted_at",
  "reference_number",
  "status",
];

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ formId: string }> },
) {
  try {
    const { formId } = await context.params;
    if (!formId?.trim()) {
      return NextResponse.json(
        { error: "Form ID is required.", code: "INVALID_REQUEST" },
        { status: 400 },
      );
    }

    const { searchParams } = request.nextUrl;
    const organizationId = searchParams.get("organizationId")?.trim();
    if (!organizationId) {
      return NextResponse.json(
        { error: "Organization ID is required.", code: "INVALID_REQUEST" },
        { status: 400 },
      );
    }

    const status = searchParams.get("status")?.trim() || undefined;
    const referenceNumber =
      searchParams.get("referenceNumber")?.trim() || undefined;
    const dateFrom = searchParams.get("dateFrom")?.trim() || undefined;
    const dateTo = searchParams.get("dateTo")?.trim() || undefined;

    const rawPage = searchParams.get("page");
    const page =
      rawPage && !Number.isNaN(Number(rawPage))
        ? Math.max(1, parseInt(rawPage, 10))
        : undefined;

    const rawPageSize = searchParams.get("pageSize");
    const pageSize =
      rawPageSize && !Number.isNaN(Number(rawPageSize))
        ? Math.max(1, Math.min(100, parseInt(rawPageSize, 10)))
        : undefined;

    const rawSortBy = searchParams.get("sortBy")?.trim();
    const sortBy =
      rawSortBy && (VALID_SORT_FIELDS as string[]).includes(rawSortBy)
        ? (rawSortBy as SubmissionSortField)
        : undefined;

    const rawSortOrder = searchParams.get("sortOrder")?.trim()?.toLowerCase();
    const sortOrder: SubmissionSortOrder | undefined =
      rawSortOrder === "asc" || rawSortOrder === "desc"
        ? rawSortOrder
        : undefined;

    const { userId, service } = await authenticatedSubmissionService();
    const result = await service.listAuthenticatedSubmissions({
      userId,
      organizationId,
      formId: formId.trim(),
      status,
      referenceNumber,
      dateFrom,
      dateTo,
      page,
      pageSize,
      sortBy,
      sortOrder,
    });

    return NextResponse.json(result, { status: 200 });
  } catch (error) {
    return submissionApiError(error);
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ formId: string }> },
) {
  try {
    const { formId } = await context.params;
    if (!formId?.trim()) {
      return NextResponse.json(
        { error: "Form ID is required.", code: "INVALID_REQUEST" },
        { status: 400 },
      );
    }

    let body: {
      organizationId?: unknown;
      fields?: Record<string, unknown>;
      details?: Record<string, Array<{ id: string; values: Record<string, unknown> }>>;
      notes?: unknown[];
      documents?: unknown[];
      draftId?: unknown;
    } | null = null;

    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON submission payload.", code: "INVALID_REQUEST" },
        { status: 400 },
      );
    }

    const queryOrgId = request.nextUrl.searchParams.get("organizationId")?.trim();
    const bodyOrgId =
      body && typeof body.organizationId === "string"
        ? body.organizationId.trim()
        : "";
    const organizationId = bodyOrgId || queryOrgId || "";

    if (!organizationId) {
      return NextResponse.json(
        { error: "Organization ID is required.", code: "INVALID_REQUEST" },
        { status: 400 },
      );
    }

    const { userId, service } = await authenticatedSubmissionService();
    const { userId: formUserId, service: forms } = await authenticatedFormService();
    if (formUserId !== userId) throw new Error('AUTHENTICATION_REQUIRED');
    const authorized = await forms.authorizeFormAction({ userId, organizationId, formId: formId.trim(), action: 'create_submission' });
    const payrollForm = authorized.form.key.startsWith('payroll_profile_');
    let payroll: Awaited<ReturnType<typeof authenticatedPayrollService>> | null = null;
    if (payrollForm) {
      payroll = await authenticatedPayrollService();
      if (payroll.userId !== userId) throw new Error('AUTHENTICATION_REQUIRED');
      return NextResponse.json(await submitPayrollProfileForm({ userId, organizationId, formId: formId.trim(),
        fields: body?.fields && typeof body.fields === 'object' ? body.fields : {},
        forms, submissions: service, payroll: payroll.service }), { status: 201 });
    }
    const result = await service.submitAuthenticatedForm({
      userId,
      organizationId,
      formId: formId.trim(),
      draftId: typeof body?.draftId === 'string' ? body.draftId : null,
      payload: {
        fields: body?.fields && typeof body.fields === "object" ? body.fields : {},
        details: body?.details,
        notes: body?.notes,
        documents: body?.documents,
      },
    });

    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    return submissionApiError(error);
  }
}

