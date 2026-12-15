import { NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { FORM_FILE_BUCKET } from '@/lib/files/form-files';

export async function GET(_request: NextRequest, context: { params: Promise<{ uploadId: string }> }) {
  const { uploadId } = await context.params;
  if (!/^[0-9a-f-]{36}$/i.test(uploadId)) return Response.json({ error: 'Invalid upload ID.' }, { status: 400 });
  const session = await createClient();
  const { data: { user } } = await session.auth.getUser();
  if (!user) return Response.json({ error: 'Authentication required.' }, { status: 401 });
  const admin = createAdminClient();
  const { data: file } = await (admin as any).from('form_file_uploads').select('*').eq('id', uploadId).maybeSingle();
  if (!file?.submission_id) return Response.json({ error: 'File unavailable.' }, { status: 404 });
  const { data: membership } = await (admin as any).from('organization_memberships').select('role_key,status')
    .eq('organization_id', file.organization_id).eq('user_id', user.id).eq('status', 'active').maybeSingle();
  if (!membership) return Response.json({ error: 'File access denied.' }, { status: 403 });
  let allowed = user.id === file.uploaded_by || ['super_admin', 'business_admin'].includes(membership.role_key);
  if (!allowed) {
    const { data: instances } = await (admin as any).from('approval_instances').select('id')
      .eq('organization_id', file.organization_id).eq('submission_id', file.submission_id);
    const ids = (instances ?? []).map((item: { id: string }) => item.id);
    if (ids.length) {
      const { data: stages } = await (admin as any).from('approval_stage_instances').select('assigned_approver_id,assigned_role_key')
        .eq('organization_id', file.organization_id).in('approval_instance_id', ids);
      allowed = (stages ?? []).some((stage: { assigned_approver_id: string | null; assigned_role_key: string | null }) =>
        stage.assigned_approver_id === user.id || stage.assigned_role_key === membership.role_key);
    }
  }
  if (!allowed) return Response.json({ error: 'File access denied.' }, { status: 403 });
  const signed = await admin.storage.from(FORM_FILE_BUCKET).createSignedUrl(file.storage_key, 60);
  if (signed.error || !signed.data?.signedUrl) return Response.json({ error: 'Stored file unavailable.' }, { status: 503 });
  return Response.json({ url: signed.data.signedUrl, expiresInSeconds: 60 }, { headers: { 'Cache-Control': 'private, no-store' } });
}
