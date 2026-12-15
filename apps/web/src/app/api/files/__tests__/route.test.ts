import { beforeEach, describe, expect, it, vi } from 'vitest';

let userId = 'owner';
let membership: any = { role_key: 'employee', status: 'active' };
const signed = vi.fn(async () => ({ data: { signedUrl: 'https://signed.example/file' }, error: null }));
const queries: Record<string, any> = {};
for (const table of ['form_file_uploads', 'organization_memberships', 'approval_instances', 'approval_stage_instances']) {
  const q: any = { select: vi.fn(), eq: vi.fn(), in: vi.fn(), maybeSingle: vi.fn() };
  q.select.mockReturnValue(q); q.eq.mockReturnValue(q); q.in.mockReturnValue(q);
  queries[table] = q;
}
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: userId } } }) } }) }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ from: (table: string) => queries[table],
  storage: { from: () => ({ createSignedUrl: signed }) } }) }));
import { GET } from '../[uploadId]/route';

const context = { params: Promise.resolve({ uploadId: '00000000-0000-4000-8000-000000000001' }) };
describe('private file signed URL', () => {
  beforeEach(() => {
    userId = 'owner'; membership = { role_key: 'employee', status: 'active' };
    signed.mockClear();
    queries.form_file_uploads.maybeSingle.mockResolvedValue({ data: { organization_id: 'tenant', uploaded_by: 'owner',
      submission_id: 'submission', storage_key: 'tenant/form/submission/file.pdf' } });
    queries.organization_memberships.maybeSingle.mockImplementation(async () => ({ data: membership }));
    queries.approval_instances.select.mockReturnValue(queries.approval_instances);
    queries.approval_instances.eq.mockReturnValueOnce(queries.approval_instances).mockResolvedValueOnce({ data: [] });
  });
  it('opens an owned stored receipt with a short-lived signed URL', async () => {
    const response = await GET({} as any, context);
    expect(response.status).toBe(200);
    expect((await response.json()).url).toBe('https://signed.example/file');
    expect(signed).toHaveBeenCalledWith('tenant/form/submission/file.pdf', 60);
  });
  it('denies another employee and a user outside the tenant', async () => {
    userId = 'other-employee';
    expect((await GET({} as any, context)).status).toBe(403);
    membership = null;
    expect((await GET({} as any, context)).status).toBe(403);
    expect(signed).not.toHaveBeenCalled();
  });
});
