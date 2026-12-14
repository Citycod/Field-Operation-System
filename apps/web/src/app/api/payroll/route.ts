import { NextRequest, NextResponse } from 'next/server';
import { authenticatedPayrollReadService, authenticatedPayrollService } from '@/lib/services/server-payroll-service';
import { authenticatedFormService } from '@/lib/services/server-form-service';
import { provisionPayrollInputForm } from '@/lib/payroll/provision-payroll-form';

function response(value: unknown, status = 200) { return NextResponse.json(value, { status, headers: { 'Cache-Control': 'no-store' } }); }
function failure(error: unknown) {
  const message = error instanceof Error ? error.message : 'PAYROLL_FAILED';
  const code = message.split(':')[0];
  const status = code === 'AUTHENTICATION_REQUIRED' ? 401 : code === 'PAYROLL_FORBIDDEN' ? 403 : code === 'PAYROLL_NOT_FOUND' ? 404 : ['PAYROLL_DUPLICATE', 'PAYROLL_CONFLICT', 'PAYROLL_IMMUTABLE'].includes(code) ? 409 : code === 'PAYROLL_STORAGE_UNAVAILABLE' ? 503 : 422;
  return response({ error: message, code }, status);
}
async function readBody(request: NextRequest): Promise<Record<string, unknown>> {
  if (!request.body) throw new Error('PAYROLL_INVALID: Missing request.');
  const reader = request.body.getReader(); const chunks: Uint8Array[] = []; let length = 0;
  while (true) {
    const { done, value } = await reader.read(); if (done) break;
    length += value.byteLength;
    if (length > 65536) { await reader.cancel(); throw new Error('PAYROLL_INVALID: Request exceeds 64 KiB.'); }
    chunks.push(value);
  }
  const bytes = new Uint8Array(length); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  let body: unknown; try { body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch { throw new Error('PAYROLL_INVALID: Invalid JSON.'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('PAYROLL_INVALID: Expected an object.');
  return body as Record<string, unknown>;
}
export async function GET(request: NextRequest) {
  try {
    const { service, userId } = await authenticatedPayrollReadService();
    const org = request.nextUrl.searchParams.get('organizationId') || '';
    const period = request.nextUrl.searchParams.get('periodId');
    if (request.nextUrl.searchParams.get('statutoryRules') === '1') return response({ rules: await service.statutoryRules(userId, org) });
    if (period && request.nextUrl.searchParams.get('statutoryInputs') === '1') return response({ inputs: await service.statutoryInputs(userId, org, period) });
    return response(period ? await service.details(userId, org, period) : await service.overview(userId, org));
  } catch (error) { return failure(error); }
}
export async function POST(request: NextRequest) {
  try {
    const { service, userId, approvals } = await authenticatedPayrollService();
    const body = await readBody(request);
    const org = typeof body.organizationId === 'string' ? body.organizationId : '';
    if (body.action === 'create_input_form') {
      const { service: forms, userId: formActor } = await authenticatedFormService();
      if (formActor !== userId) throw new Error('PAYROLL_FORBIDDEN: Session changed while creating the form.');
      return response(await provisionPayrollInputForm({ actorId: userId, organizationId: org,
        policy: body.policy as never, payroll: service, forms }), 201);
    }
    if (body.action === 'profile') return response(await service.saveProfile(userId, org, body.profile), 201);
    if (body.action === 'period') return response(await service.createPeriod(userId, org, body.month, body.policy), 201);
    if (body.action === 'calculate' && typeof body.periodId === 'string') return response(await service.calculate(userId, org, body.periodId, body.revision));
    if (body.action === 'configure_period' && typeof body.periodId === 'string') return response(await service.configurePeriod(userId, org, body.periodId, body.revision, body.policy));
    if (body.action === 'statutory_rule') return response(await service.saveStatutoryRule(userId, org, body.rule), 201);
    if (body.action === 'statutory_input' && typeof body.periodId === 'string' && typeof body.membershipId === 'string') return response(await service.saveStatutoryInput(userId, org, body.periodId, body.membershipId, body.input), 201);
    if (body.action === 'verify_statutory_input' && typeof body.periodId === 'string' && typeof body.inputId === 'string') return response(await service.verifyStatutoryInput(userId, org, body.periodId, body.inputId));
    if (body.action === 'assess_statutory' && typeof body.periodId === 'string') return response(await service.assessStatutory(userId, org, body.periodId, body.revision));
    if (body.action === 'authorize_payment' && typeof body.periodId === 'string') return response(await service.authorizePayment(userId, org, body.periodId, body.revision, body.confirmedNetPay));
    if (body.action === 'finalize' && typeof body.periodId === 'string') return response(await service.finalize(userId, org, body.periodId, body.revision, body.confirmedNetPay));
    if (body.action === 'submit_rule_for_approval' && typeof body.ruleId === 'string') {
      const rules = await service.statutoryRules(userId, org);
      const rule = rules.find((row) => row.id === body.ruleId);
      if (!rule) throw new Error('PAYROLL_NOT_FOUND: Statutory rule not found.');
      return response(await approvals.startWorkflowForPayroll({ organizationId: org, actorUserId: userId, subjectType: 'payroll_statutory_rule_version', subject: rule, workflow: body.workflow as never }));
    }
    if (body.action === 'submit_period_for_approval' && typeof body.periodId === 'string') {
      const details = await service.details(userId, org, body.periodId);
      return response(await approvals.startWorkflowForPayroll({ organizationId: org, actorUserId: userId, subjectType: 'payroll_period', subject: details.period, workflow: body.workflow as never }));
    }
    if (['under_review', 'approved', 'finalized'].includes(String(body.action)) && typeof body.periodId === 'string') return response(await service.transition(userId, org, body.periodId, body.action as 'under_review' | 'approved' | 'finalized'));
    throw new Error('PAYROLL_INVALID: Unknown action.');
  } catch (error) { return failure(error); }
}
