import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  adminRpc,
  createAdminClientMock,
  ssrGetUser,
  ssrRpc,
  createSsrClientMock,
} = vi.hoisted(() => {
  const adminRpc = vi.fn();
  const ssrGetUser = vi.fn();
  const ssrRpc = vi.fn();
  return {
    adminRpc,
    createAdminClientMock: vi.fn(() => ({ rpc: adminRpc })),
    ssrGetUser,
    ssrRpc,
    createSsrClientMock: vi.fn(async () => ({
      auth: { getUser: ssrGetUser },
      rpc: ssrRpc,
    })),
  };
});

vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: createAdminClientMock,
}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: createSsrClientMock,
}));

import {
  authenticatedFormService,
  authenticatedSubmissionService,
  publicSubmissionService,
} from '../server-form-service';
import { authenticatedOrganizationService } from '../server-organization-service';
import { authenticatedDataSourceService } from '../server-data-source-service';
import type { AuditLogWriter } from '@/lib/repositories/audit-log-repository';

function listSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules') continue;
      out.push(...listSourceFiles(full));
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

describe('Server Audit Writer Client Configuration & Bundle Isolation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    adminRpc.mockResolvedValue({ data: 'audit-log-id-1', error: null });
    ssrGetUser.mockResolvedValue({
      data: { user: { id: 'auth-user-123' } },
      error: null,
    });
  });

  it('backs publicSubmissionService writer with createAdminClient() (service_role) and records public_anonymous with actor_id null', async () => {
    const service = publicSubmissionService();

    expect(createAdminClientMock).toHaveBeenCalledTimes(1);
    expect(createSsrClientMock).not.toHaveBeenCalled();

    const writer = (service as unknown as { auditLogWriter?: AuditLogWriter }).auditLogWriter;
    expect(writer).toBeDefined();

    const auditId = await writer!.recordEvent({
      organization_id: 'org-1',
      actor_id: null,
      actor_kind: 'public_anonymous',
      event_type: 'submission.public_submitted',
      entity_type: 'form_submission',
      entity_id: 'sub-public-1',
      action: 'submit_public_form',
      metadata: { form_id: 'form-1', status: 'submitted' },
    });

    expect(auditId).toBe('audit-log-id-1');
    expect(adminRpc).toHaveBeenCalledTimes(1);
    expect(adminRpc).toHaveBeenCalledWith('server_record_audit_event', {
      p_organization_id: 'org-1',
      p_actor_id: null,
      p_actor_kind: 'public_anonymous',
      p_event_type: 'submission.public_submitted',
      p_entity_type: 'form_submission',
      p_entity_id: 'sub-public-1',
      p_action: 'submit_public_form',
      p_metadata: { form_id: 'form-1', status: 'submitted' },
    });
    expect(ssrRpc).not.toHaveBeenCalled();
  });

  it('backs authenticated service writers with createAdminClient() while attributing authenticated_member to verified SSR userId', async () => {
    const formCtx = await authenticatedFormService();
    const subCtx = await authenticatedSubmissionService();
    const orgCtx = await authenticatedOrganizationService();
    const dsCtx = await authenticatedDataSourceService();

    expect(formCtx.userId).toBe('auth-user-123');
    expect(subCtx.userId).toBe('auth-user-123');
    expect(orgCtx.userId).toBe('auth-user-123');
    expect(dsCtx.userId).toBe('auth-user-123');
    expect(createSsrClientMock).toHaveBeenCalledTimes(4);

    const formWriter = (formCtx.service as unknown as { auditLogWriter?: AuditLogWriter }).auditLogWriter;
    expect(formWriter).toBeDefined();

    await formWriter!.recordEvent({
      organization_id: 'org-1',
      actor_id: formCtx.userId,
      actor_kind: 'authenticated_member',
      event_type: 'form.created',
      entity_type: 'form',
      entity_id: 'form-1',
      action: 'create_form',
      metadata: { form_key: 'inspection_form' },
    });

    // Audit RPC executes via admin client (service_role), never the user SSR anonKey client
    expect(createAdminClientMock).toHaveBeenCalled();
    expect(adminRpc).toHaveBeenCalledWith('server_record_audit_event', {
      p_organization_id: 'org-1',
      p_actor_id: 'auth-user-123',
      p_actor_kind: 'authenticated_member',
      p_event_type: 'form.created',
      p_entity_type: 'form',
      p_entity_id: 'form-1',
      p_action: 'create_form',
      p_metadata: { form_key: 'inspection_form' },
    });
    expect(ssrRpc).not.toHaveBeenCalled();
  });

  it('never imports service_role admin client or server audit writer inside browser or client components', () => {
    const webSrc = path.resolve(__dirname, '../../..');
    const files = listSourceFiles(webSrc);

    for (const filePath of files) {
      const content = fs.readFileSync(filePath, 'utf8');
      const isClientComponent = /^\s*(['"])use client\1;/m.test(content);
      const isBrowserSupabase = filePath.endsWith(path.join('lib', 'supabase', 'client.ts'));

      if (isClientComponent || isBrowserSupabase) {
        expect(content, `${filePath} must not reference admin client`).not.toContain('@/lib/supabase/admin');
        expect(content, `${filePath} must not reference SUPABASE_SERVICE_ROLE_KEY`).not.toContain('SUPABASE_SERVICE_ROLE_KEY');
        expect(content, `${filePath} must not import server audit writer`).not.toContain('supabase-server-audit-writer');
      }
    }
  });
});
