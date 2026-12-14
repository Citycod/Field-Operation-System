import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
const mocks = vi.hoisted(() => ({ factory: vi.fn(), readFactory: vi.fn(), formFactory: vi.fn(), provision: vi.fn(), service: { overview: vi.fn(), details: vi.fn(), saveProfile: vi.fn(), createPeriod: vi.fn(), configurePeriod: vi.fn(), calculate: vi.fn(), transition: vi.fn(), authorizePayment: vi.fn(), finalize: vi.fn() } }));
vi.mock('@/lib/services/server-payroll-service', () => ({ authenticatedPayrollService: mocks.factory, authenticatedPayrollReadService: mocks.readFactory }));
vi.mock('@/lib/services/server-form-service', () => ({ authenticatedFormService: mocks.formFactory }));
vi.mock('@/lib/payroll/provision-payroll-form', () => ({ provisionPayrollInputForm: mocks.provision }));
import { GET, POST } from '../route';
beforeEach(() => { vi.clearAllMocks(); mocks.factory.mockResolvedValue({ userId: 'session-actor', service: mocks.service }); mocks.readFactory.mockResolvedValue({ userId: 'session-actor', service: mocks.service }); mocks.formFactory.mockResolvedValue({ userId: 'session-actor', service: {} }); });
describe('payroll API boundary', () => {
  it('ignores browser identity and calculated result tampering', async () => {
    mocks.service.calculate.mockResolvedValue({ id: 'period-a', status: 'calculated' });
    const response = await POST(new NextRequest('http://local.invalid/api/payroll', { method: 'POST', body: JSON.stringify({ action: 'calculate', organizationId: 'org-a', periodId: 'period-a', revision: 2, userId: 'victim', results: [{ draft_net: '999' }], totals: { gross: '0' } }) }));
    expect(response.status).toBe(200);
    expect(mocks.service.calculate).toHaveBeenCalledTimes(1);
    expect(mocks.service.calculate).toHaveBeenCalledWith('session-actor', 'org-a', 'period-a', 2);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  });
  it('requires an authenticated session before handling payroll', async () => {
    mocks.readFactory.mockRejectedValue(new Error('AUTHENTICATION_REQUIRED'));
    const response = await GET(new NextRequest('http://local.invalid/api/payroll?organizationId=org-a'));
    expect(response.status).toBe(401); expect(mocks.service.overview).not.toHaveBeenCalled();
  });
  it('returns no payroll data on tenant/role denial', async () => {
    mocks.service.overview.mockRejectedValue(new Error('PAYROLL_FORBIDDEN: denied'));
    const response = await GET(new NextRequest('http://local.invalid/api/payroll?organizationId=org-b'));
    expect(response.status).toBe(403); expect(await response.json()).toEqual({ code: 'PAYROLL_FORBIDDEN', error: 'PAYROLL_FORBIDDEN: denied' });
  });
  it('uses the authorized service for period details', async () => {
    mocks.service.details.mockResolvedValue({ period: { id: 'p' }, results: [] });
    const response = await GET(new NextRequest('http://local.invalid/api/payroll?organizationId=org-a&periodId=p'));
    expect(response.status).toBe(200); expect(mocks.service.details).toHaveBeenCalledWith('session-actor', 'org-a', 'p');
    expect(mocks.readFactory).toHaveBeenCalledTimes(1); expect(mocks.factory).not.toHaveBeenCalled();
  });
  it.each(['{', 'null', '[]', JSON.stringify({ action: 'unknown' }), ' '.repeat(65537)])('rejects malformed, unknown or oversized writes', async body => {
    const response = await POST(new NextRequest('http://local.invalid/api/payroll', { method: 'POST', body }));
    expect(response.status).toBe(422); expect(mocks.service.calculate).not.toHaveBeenCalled(); expect(mocks.service.saveProfile).not.toHaveBeenCalled();
  });
  it('reports the deployment prerequisite rather than pretending persistence succeeded', async () => {
    mocks.service.overview.mockRejectedValue(new Error('PAYROLL_STORAGE_UNAVAILABLE: Migration required.'));
    expect((await GET(new NextRequest('http://local.invalid/api/payroll?organizationId=org-a'))).status).toBe(503);
  });
  it('retains revision conflicts and blocked finalization as errors', async () => {
    mocks.service.configurePeriod.mockRejectedValue(new Error('PAYROLL_CONFLICT: stale'));
    const configure = await POST(new NextRequest('http://local.invalid/api/payroll', { method: 'POST', body: JSON.stringify({ action: 'configure_period', organizationId: 'org-a', periodId: 'p', revision: 0, policy: null }) }));
    expect(configure.status).toBe(409);
    mocks.service.transition.mockRejectedValue(new Error('PAYROLL_REVIEW_BLOCKED: statutory approval required'));
    const finalize = await POST(new NextRequest('http://local.invalid/api/payroll', { method: 'POST', body: JSON.stringify({ action: 'finalized', organizationId: 'org-a', periodId: 'p' }) }));
    expect(finalize.status).toBe(422);
  });
  it('routes payment authorization and finalization through the session actor and server service', async () => {
    mocks.service.authorizePayment.mockResolvedValue({ period_id: 'period-a', approved_by: 'session-actor' });
    mocks.service.finalize.mockResolvedValue({ id: 'period-a', status: 'finalized' });
    const body = { organizationId: 'org-a', periodId: 'period-a', revision: 4, confirmedNetPay: '100.00', results: [{ net_pay: '999' }], userId: 'spoofed' };
    const authorize = await POST(new NextRequest('http://local.invalid/api/payroll', { method: 'POST', body: JSON.stringify({ ...body, action: 'authorize_payment' }) }));
    const finalize = await POST(new NextRequest('http://local.invalid/api/payroll', { method: 'POST', body: JSON.stringify({ ...body, action: 'finalize' }) }));
    expect(authorize.status).toBe(200); expect(finalize.status).toBe(200);
    expect(mocks.service.authorizePayment).toHaveBeenCalledWith('session-actor', 'org-a', 'period-a', 4, '100.00');
    expect(mocks.service.finalize).toHaveBeenCalledWith('session-actor', 'org-a', 'period-a', 4, '100.00');
  });
  it('creates a form only when both authenticated service factories agree on the actor', async () => {
    mocks.provision.mockResolvedValue({ formId: 'form-1' });
    const body = { action: 'create_input_form', organizationId: 'org-1', policy: { id: 'x' } };
    const allowed = await POST(new NextRequest('http://local.invalid/api/payroll', { method: 'POST', body: JSON.stringify(body) }));
    expect(allowed.status).toBe(201);
    expect(mocks.provision).toHaveBeenCalledWith(expect.objectContaining({ actorId: 'session-actor', organizationId: 'org-1' }));
    mocks.formFactory.mockResolvedValue({ userId: 'different-actor', service: {} });
    const denied = await POST(new NextRequest('http://local.invalid/api/payroll', { method: 'POST', body: JSON.stringify(body) }));
    expect(denied.status).toBe(403);
    expect(mocks.provision).toHaveBeenCalledTimes(1);
  });
});
