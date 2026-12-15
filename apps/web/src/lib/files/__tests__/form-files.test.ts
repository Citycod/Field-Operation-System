import { beforeEach, describe, expect, it, vi } from 'vitest';

const uploaded = vi.fn();
const removed = vi.fn();
const downloaded = vi.fn();
const insert = vi.fn();
const maybeSingle = vi.fn();
const query: any = { select: vi.fn(), eq: vi.fn(), is: vi.fn(), maybeSingle };
query.select.mockReturnValue(query); query.eq.mockReturnValue(query); query.is.mockReturnValue(query);
const admin = { storage: { from: () => ({ upload: uploaded, remove: removed, download: downloaded }) },
  from: () => ({ insert, select: () => query }) };
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => admin }));
import { detectFormFileType, storeFormFile, verifyFormFileReferences, MAX_FORM_FILE_BYTES } from '../form-files';

const pdf = new TextEncoder().encode('%PDF-1.7\nreceipt');
describe('private form uploads', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    uploaded.mockResolvedValue({ error: null });
    insert.mockReturnValue({ select: () => ({ single: async () => ({ data: { id: 'saved' }, error: null }) }) });
    downloaded.mockResolvedValue({ data: new Blob([pdf]), error: null });
  });
  it('stores actual PDF bytes under a generated tenant/form key', async () => {
    const result = await storeFormFile({ organizationId: 'tenant', formId: 'form', userId: 'owner', bytes: pdf });
    expect(result.mimeType).toBe('application/pdf');
    expect(uploaded).toHaveBeenCalledWith(expect.stringMatching(/^tenant\/form\/pending\/.*\.pdf$/), pdf,
      { contentType: 'application/pdf', upsert: false });
    expect(detectFormFileType(pdf).mime).toBe('application/pdf');
  });
  it('rejects unsupported bytes and oversize files before storage', async () => {
    await expect(storeFormFile({ organizationId: 'tenant', formId: 'form', userId: 'owner', bytes: new Uint8Array([1,2,3]) })).rejects.toThrow('FILE_INVALID_TYPE');
    await expect(storeFormFile({ organizationId: 'tenant', formId: 'form', userId: 'owner', bytes: new Uint8Array(MAX_FORM_FILE_BYTES + 1) })).rejects.toThrow('FILE_INVALID_SIZE');
    expect(uploaded).not.toHaveBeenCalled();
  });
  it('rejects metadata-only and another employee or tenant reference', async () => {
    await expect(verifyFormFileReferences({ organizationId: 'tenant', formId: 'form', userId: 'owner',
      fields: { receipt: [{ name: 'receipt.pdf', size: 123, type: 'application/pdf' }] }, fileKeys: ['receipt'] })).rejects.toThrow('FILE_REFERENCE_INVALID');
    maybeSingle.mockResolvedValue({ data: null, error: null });
    for (const [organizationId, userId] of [['tenant', 'other'], ['other-tenant', 'owner']]) {
      await expect(verifyFormFileReferences({ organizationId, formId: 'form', userId,
        fields: { receipt: [{ uploadId: '00000000-0000-4000-8000-000000000001' }] }, fileKeys: ['receipt'] })).rejects.toThrow('FILE_REFERENCE_INVALID');
    }
  });
});
