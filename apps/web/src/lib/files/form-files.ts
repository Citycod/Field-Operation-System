import { randomUUID } from 'node:crypto';
import { createAdminClient } from '@/lib/supabase/admin';

export const FORM_FILE_BUCKET = 'form-submission-files';
export const MAX_FORM_FILE_BYTES = 5 * 1024 * 1024;

export function detectFormFileType(bytes: Uint8Array): { mime: string; extension: string } {
  if (bytes.length >= 5 && Buffer.from(bytes.subarray(0, 5)).toString() === '%PDF-') return { mime: 'application/pdf', extension: 'pdf' };
  if (bytes.length >= 8 && Buffer.from(bytes.subarray(0, 8)).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return { mime: 'image/png', extension: 'png' };
  if (bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return { mime: 'image/jpeg', extension: 'jpg' };
  throw new Error('FILE_INVALID_TYPE: Upload a PDF, PNG or JPEG file.');
}

export async function storeFormFile(params: { organizationId: string; formId: string; userId: string; bytes: Uint8Array }) {
  if (!params.bytes.length || params.bytes.length > MAX_FORM_FILE_BYTES) throw new Error('FILE_INVALID_SIZE: File must be between 1 byte and 5 MB.');
  const { mime, extension } = detectFormFileType(params.bytes);
  const id = randomUUID();
  const key = `${params.organizationId}/${params.formId}/pending/${id}.${extension}`;
  const admin = createAdminClient();
  const uploaded = await admin.storage.from(FORM_FILE_BUCKET).upload(key, params.bytes, { contentType: mime, upsert: false });
  if (uploaded.error) throw new Error(`FILE_STORAGE_FAILED: ${uploaded.error.message}`);
  const recorded = await (admin as any).from('form_file_uploads').insert({ id, organization_id: params.organizationId,
    form_id: params.formId, uploaded_by: params.userId, storage_key: key, mime_type: mime, size_bytes: params.bytes.length }).select('id').single();
  if (recorded.error) {
    await admin.storage.from(FORM_FILE_BUCKET).remove([key]);
    throw new Error(`FILE_STORAGE_FAILED: ${recorded.error.message}`);
  }
  return { uploadId: id, mimeType: mime, sizeBytes: params.bytes.length };
}

export async function verifyFormFileReferences(params: { organizationId: string; formId: string; userId: string; fields: Record<string, unknown>; fileKeys: string[]; maxPerKey?: Record<string, number>; allowedExtensions?: Record<string, string[]>; maxBytes?: Record<string, number> }) {
  if (!params.fileKeys.length) return;
  const seen = new Set<string>();
  for (const key of params.fileKeys) {
    const refs = params.fields[key];
    if (refs === undefined || refs === null || (Array.isArray(refs) && refs.length === 0)) continue;
    if (!Array.isArray(refs) || refs.length > (params.maxPerKey?.[key] ?? 1) || refs.some(ref => !ref || typeof ref !== 'object' ||
      !/^[0-9a-f-]{36}$/i.test((ref as { uploadId?: string }).uploadId ?? ''))) throw new Error(`FILE_REFERENCE_INVALID: ${key} needs stored upload references.`);
    const admin = createAdminClient();
    const cleanRefs: Array<{ uploadId: string; sizeBytes: number; mimeType: string }> = [];
    for (const ref of refs as Array<{ uploadId: string }>) {
    const id = ref.uploadId;
    if (seen.has(id)) throw new Error(`FILE_REFERENCE_INVALID: ${key} repeats an upload.`);
    seen.add(id);
    const { data, error } = await (admin as any).from('form_file_uploads').select('*').eq('id', id)
      .eq('organization_id', params.organizationId).eq('form_id', params.formId).eq('uploaded_by', params.userId).is('submission_id', null).maybeSingle();
    if (error || !data) throw new Error(`FILE_REFERENCE_INVALID: ${key} does not reference an upload owned by this submitter.`);
    const extension = data.mime_type === 'application/pdf' ? 'pdf' : data.mime_type === 'image/png' ? 'png' : 'jpg';
    if (params.allowedExtensions?.[key]?.length && !params.allowedExtensions[key].map(item => item.toLowerCase().replace(/^\./, '')).includes(extension)) throw new Error(`FILE_REFERENCE_INVALID: ${key} has an unsupported file type.`);
    if (params.maxBytes?.[key] && data.size_bytes > params.maxBytes[key]) throw new Error(`FILE_REFERENCE_INVALID: ${key} exceeds its size limit.`);
    const stored = await admin.storage.from(FORM_FILE_BUCKET).download(data.storage_key);
    if (stored.error || !stored.data || stored.data.size !== data.size_bytes) throw new Error(`FILE_REFERENCE_INVALID: Stored bytes for ${key} are unavailable.`);
    cleanRefs.push({ uploadId: id, sizeBytes: data.size_bytes, mimeType: data.mime_type });
    }
    params.fields[key] = cleanRefs;
  }
}

export async function bindFormFileReferences(params: { organizationId: string; formId: string; submissionId: string; fields: Record<string, unknown>; fileKeys: string[] }) {
  if (!params.fileKeys.length) return;
  const admin = createAdminClient();
  for (const key of params.fileKeys) {
    const refs = Array.isArray(params.fields[key]) ? params.fields[key] as Array<{ uploadId: string }> : [];
    for (const ref of refs) {
    if (!ref?.uploadId) continue;
    const { data: file, error: lookupError } = await (admin as any).from('form_file_uploads').select('*')
      .eq('id', ref.uploadId).eq('organization_id', params.organizationId).eq('form_id', params.formId).is('submission_id', null).single();
    if (lookupError || !file) throw new Error('FILE_BIND_FAILED: Pending upload disappeared.');
    const target = `${params.organizationId}/${params.formId}/${params.submissionId}/${ref.uploadId}.${file.mime_type === 'application/pdf' ? 'pdf' : file.mime_type === 'image/png' ? 'png' : 'jpg'}`;
    const moved = await admin.storage.from(FORM_FILE_BUCKET).move(file.storage_key, target);
    if (moved.error) throw new Error(`FILE_BIND_FAILED: ${moved.error.message}`);
    const update = await (admin as any).from('form_file_uploads').update({ submission_id: params.submissionId, storage_key: target })
      .eq('id', ref.uploadId).eq('organization_id', params.organizationId).eq('form_id', params.formId).is('submission_id', null);
    if (update.error) throw new Error(`FILE_BIND_FAILED: ${update.error.message}`);
    }
  }
}
