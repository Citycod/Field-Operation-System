import { describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const testDraftCode = vi.fn(async () => ({ value: '2000.00', durationMs: 8, passed: true }));
vi.mock('@/lib/services/server-formula-service', () => ({ authenticatedFormulaService: async () => ({ service: { testDraftCode }, userId: 'user-1' }) }));
vi.mock('@/lib/forms/formula-api-response', () => ({ formulaApiError: (error: Error) => { throw error; } }));
import { POST } from '../test-code/route';

describe('code formula test route', () => {
  it('accepts a saved draft version without raw source fields', async () => {
    const request = new NextRequest('http://localhost/api/formulas/test-code', { method: 'POST', body: JSON.stringify({ organizationId: 'org-1', draftVersionId: 'draft-1', inputs: { income: '120000' } }) });
    const response = await POST(request);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ value: '2000.00', passed: true });
    expect(testDraftCode).toHaveBeenCalledWith('user-1', 'org-1', 'draft-1', { income: '120000' });
  });
});
