import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { adminRpc, createAdminClientMock } = vi.hoisted(() => ({
  adminRpc: vi.fn(),
  createAdminClientMock: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: createAdminClientMock,
}));

import {
  SupabaseServerAuditLogWriter,
  createServerAuditLogWriter,
  sanitizeAuditMetadata,
} from '../supabase-server-audit-writer';
import { SupabaseAuditLogRepository } from '../supabase-audit-log-repository';

describe('Stage 2 — Server-Only Audit Writer & Repository Integration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    createAdminClientMock.mockReturnValue({ rpc: adminRpc });
    adminRpc.mockResolvedValue({ data: 'audit-uuid-1', error: null });
  });

  describe('Client vs Server Separation', () => {
    it('guards supabase-server-audit-writer with server-only and keeps SupabaseAuditLogRepository read-only', () => {
      const writerPath = path.resolve(__dirname, '../supabase-server-audit-writer.ts');
      const writerSource = fs.readFileSync(writerPath, 'utf8');
      expect(writerSource.startsWith("import 'server-only';")).toBe(true);

      const readRepoPath = path.resolve(__dirname, '../supabase-audit-log-repository.ts');
      const readRepoSource = fs.readFileSync(readRepoPath, 'utf8');
      expect(readRepoSource).not.toContain('createAdminClient');
      expect(readRepoSource).not.toContain('server_record_audit_event');

      const readRepo = new SupabaseAuditLogRepository({} as any);
      expect((readRepo as any).recordEvent).toBeUndefined();
    });

    it('uses createAdminClient() by default when no admin client is injected', async () => {
      const writer = createServerAuditLogWriter();
      const id = await writer.recordEvent({
        organization_id: 'org-1',
        actor_id: 'user-1',
        actor_kind: 'authenticated_member',
        event_type: 'form.created',
        entity_type: 'form',
        entity_id: 'form-1',
        action: 'create_form',
        metadata: { form_key: 'safety_check' },
      });

      expect(id).toBe('audit-uuid-1');
      expect(createAdminClientMock).toHaveBeenCalledTimes(1);
      expect(adminRpc).toHaveBeenCalledWith('server_record_audit_event', {
        p_organization_id: 'org-1',
        p_actor_id: 'user-1',
        p_actor_kind: 'authenticated_member',
        p_event_type: 'form.created',
        p_entity_type: 'form',
        p_entity_id: 'form-1',
        p_action: 'create_form',
        p_metadata: { form_key: 'safety_check' },
      });
    });
  });

  describe('Actor Attribution & Organization Isolation', () => {
    it('requires actor_id for authenticated_member', async () => {
      const writer = new SupabaseServerAuditLogWriter({ rpc: adminRpc } as any);
      await expect(
        writer.recordEvent({
          organization_id: 'org-1',
          actor_id: null,
          actor_kind: 'authenticated_member',
          event_type: 'form.created',
          entity_type: 'form',
          entity_id: 'form-1',
          action: 'create_form',
        }),
      ).rejects.toThrow('INVALID_AUDIT_ACTOR');
      expect(adminRpc).not.toHaveBeenCalled();
    });

    it('enforces null actor_id and restricts allowed events for public_anonymous', async () => {
      const writer = new SupabaseServerAuditLogWriter({ rpc: adminRpc } as any);

      await expect(
        writer.recordEvent({
          organization_id: 'org-1',
          actor_id: 'user-spoof',
          actor_kind: 'public_anonymous',
          event_type: 'submission.public_submitted',
          entity_type: 'form_submission',
          entity_id: 'sub-1',
          action: 'submit_public_form',
        }),
      ).rejects.toThrow('actor_id must be null for public_anonymous');

      await expect(
        writer.recordEvent({
          organization_id: 'org-1',
          actor_id: null,
          actor_kind: 'public_anonymous',
          event_type: 'form.created',
          entity_type: 'form',
          entity_id: 'form-1',
          action: 'create_form',
        }),
      ).rejects.toThrow('not permitted for public_anonymous');

      await writer.recordEvent({
        organization_id: 'org-1',
        actor_id: null,
        actor_kind: 'public_anonymous',
        event_type: 'submission.public_submitted',
        entity_type: 'form_submission',
        entity_id: 'sub-1',
        action: 'submit_public_form',
        metadata: { form_id: 'form-1', approval_started: true },
      });

      expect(adminRpc).toHaveBeenCalledWith('server_record_audit_event', {
        p_organization_id: 'org-1',
        p_actor_id: null,
        p_actor_kind: 'public_anonymous',
        p_event_type: 'submission.public_submitted',
        p_entity_type: 'form_submission',
        p_entity_id: 'sub-1',
        p_action: 'submit_public_form',
        p_metadata: { form_id: 'form-1', approval_started: true },
      });
    });

    it('rejects missing organization_id, missing entity_id, or RPC-exclusive forged events', async () => {
      const writer = new SupabaseServerAuditLogWriter({ rpc: adminRpc } as any);

      await expect(
        writer.recordEvent({
          organization_id: '   ',
          actor_id: 'user-1',
          actor_kind: 'authenticated_member',
          event_type: 'form.created',
          entity_type: 'form',
          entity_id: 'form-1',
          action: 'create_form',
        }),
      ).rejects.toThrow('INVALID_AUDIT_EVENT');

      await expect(
        writer.recordEvent({
          organization_id: 'org-1',
          actor_id: 'user-1',
          actor_kind: 'authenticated_member',
          event_type: 'approval.approved',
          entity_type: 'form_submission',
          entity_id: 'sub-1',
          action: 'approve',
        }),
      ).rejects.toThrow('must be recorded atomically');

      await expect(
        writer.recordEvent({
          organization_id: 'org-1',
          actor_id: 'user-1',
          actor_kind: 'authenticated_member',
          event_type: 'workflow.started',
          entity_type: 'approval_instance',
          entity_id: 'inst-1',
          action: 'start_workflow',
        }),
      ).rejects.toThrow('must be recorded atomically');

      expect(adminRpc).not.toHaveBeenCalled();
    });
  });

  describe('Metadata Sanitization & Error Handling', () => {
    it('recursively strips sensitive keys across nested objects and arrays', async () => {
      const cleaned = sanitizeAuditMetadata({
        form_key: 'expense_v1',
        password: 'secret',
        nested: {
          token: 'tok-123',
          Email: 'user@example.com',
          fields: { amount: 500 },
          safe_count: 3,
        },
        items: [
          { id: '1', secret: 'xyz', comment: 'private', status: 'active' },
        ],
      });

      expect(cleaned).toEqual({
        form_key: 'expense_v1',
        nested: { safe_count: 3 },
        items: [{ id: '1', status: 'active' }],
      });

      const writer = new SupabaseServerAuditLogWriter({ rpc: adminRpc } as any);
      await writer.recordEvent({
        organization_id: 'org-1',
        actor_id: 'user-1',
        actor_kind: 'authenticated_member',
        event_type: 'form.draft_saved',
        entity_type: 'form_version',
        entity_id: 'ver-1',
        action: 'save_draft',
        metadata: {
          version_number: 2,
          change_note: 'raw editorial note',
          schema_jsonb: { secret: 'dump' },
        },
      });

      expect(adminRpc).toHaveBeenCalledWith(
        'server_record_audit_event',
        expect.objectContaining({
          p_metadata: { version_number: 2 },
        }),
      );
    });

    it('rejects non-plain-object metadata and truncates overly deep nesting', () => {
      expect(() => sanitizeAuditMetadata([] as any)).toThrow('plain JSON object');

      const deep = { a: { b: { c: { d: { e: { f: { g: 'too-deep' } } } } } } };
      expect(sanitizeAuditMetadata(deep)).toEqual({
        a: { b: { c: { d: { e: { f: '[TRUNCATED]' } } } } },
      });
    });

    it('propagates RPC errors cleanly without swallowing failures', async () => {
      adminRpc.mockResolvedValue({
        data: null,
        error: { message: 'UNAUTHORIZED: Actor is not an active member of organization' },
      });
      const writer = new SupabaseServerAuditLogWriter({ rpc: adminRpc } as any);

      await expect(
        writer.recordEvent({
          organization_id: 'org-b',
          actor_id: 'user-org-a',
          actor_kind: 'authenticated_member',
          event_type: 'form.created',
          entity_type: 'form',
          entity_id: 'form-1',
          action: 'create_form',
        }),
      ).rejects.toThrow('Failed to record audit event (form.created): UNAUTHORIZED');
    });
  });

  describe('Server Service Factory Wiring', () => {
    it('wires createServerAuditLogWriter into server-form-service, server-organization-service, and server-data-source-service', () => {
      const formFactory = fs.readFileSync(
        path.resolve(__dirname, '../../../services/server-form-service.ts'),
        'utf8',
      );
      expect(formFactory).toContain('createServerAuditLogWriter()');
      expect(formFactory).toContain('createServerAuditLogWriter(repositoryClient)');

      const orgFactory = fs.readFileSync(
        path.resolve(__dirname, '../../../services/server-organization-service.ts'),
        'utf8',
      );
      expect(orgFactory).toContain('createServerAuditLogWriter()');

      const dsFactory = fs.readFileSync(
        path.resolve(__dirname, '../../../services/server-data-source-service.ts'),
        'utf8',
      );
      expect(dsFactory).toContain('createServerAuditLogWriter()');
    });
  });
});
