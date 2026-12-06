import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, Json, RecordAuditEventInput } from '@field/types';
import { createAdminClient } from '@/lib/supabase/admin';
import type { AuditLogWriter } from '../audit-log-repository';

const ALLOWED_ACTOR_KINDS = new Set([
  'authenticated_member',
  'public_anonymous',
  'system',
]);

/**
 * Events exclusively emitted atomically inside database RPCs (plus public_anonymous-only events).
 * Must never be duplicated or forged from the authenticated_member / system application writer.
 */
const RPC_EXCLUSIVE_EVENTS = new Set([
  'form.version_published',
  'submission.submitted',
  'submission.public_submitted',
  'submission.resubmitted',
  'approval.approved',
  'approval.rejected',
  'approval.returned',
  'workflow.started',
  'workflow.stage_transitioned',
  'workflow.completed',
  'member.role_updated',
  'member.removed',
  'organization.created',
  'organization.status_changed',
  'organization.voluntarily_reactivated',
  'organization.onboarding_completed',
  'organization.legacy_profile_resolved',
  'invitation.created',
  'invitation.accepted',
  'invitation.revoked',
  'invitation.resent',
  'platform_admin.appointed',
  'platform_admin.revoked',
]);

const PUBLIC_ANONYMOUS_ALLOWED_EVENTS = new Set([
  'submission.public_submitted',
  'workflow.started',
]);

const SENSITIVE_METADATA_KEYS = new Set([
  'password',
  'token',
  'raw_token',
  'token_hash',
  'secret',
  'api_key',
  'apikey',
  'authorization',
  'cookie',
  'schema_jsonb',
  'data_jsonb',
  'fields',
  'detail_rows',
  'notes',
  'comment',
  'change_note',
  'settings_jsonb',
  'email',
  'target_email',
  'csv',
]);

const MAX_METADATA_DEPTH = 6;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function sanitizeValue(value: unknown, depth: number): Json {
  if (depth >= MAX_METADATA_DEPTH) {
    return '[TRUNCATED]';
  }
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === 'string' || typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeValue(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, Json> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (
        k === '__proto__' ||
        k === 'constructor' ||
        k === 'prototype' ||
        SENSITIVE_METADATA_KEYS.has(k.toLowerCase()) ||
        v === undefined
      ) {
        continue;
      }
      out[k] = sanitizeValue(v, depth + 1);
    }
    return out;
  }
  return String(value);
}

/**
 * Recursively strips sensitive keys and validates top-level metadata shape before sending to SQL.
 */
export function sanitizeAuditMetadata(
  metadata?: Record<string, unknown>,
): Record<string, Json> {
  if (metadata === undefined) {
    return {};
  }
  if (!isPlainObject(metadata)) {
    throw new Error('INVALID_AUDIT_EVENT: metadata must be a plain JSON object.');
  }
  return sanitizeValue(metadata, 0) as Record<string, Json>;
}

export class SupabaseServerAuditLogWriter implements AuditLogWriter {
  constructor(private readonly injectedAdminClient?: SupabaseClient<Database>) {}

  private adminClient(): SupabaseClient<Database> {
    return this.injectedAdminClient ?? createAdminClient();
  }

  async recordEvent(input: RecordAuditEventInput): Promise<string> {
    const organizationId = input.organization_id?.trim();
    const eventType = input.event_type?.trim();
    const entityType = input.entity_type?.trim();
    const entityId = input.entity_id?.trim();
    const action = input.action?.trim();
    const actorKind = input.actor_kind;
    const rawActorId = input.actor_id;

    if (!organizationId || !entityId || !eventType || !entityType || !action) {
      throw new Error(
        'INVALID_AUDIT_EVENT: organization_id, event_type, entity_type, entity_id, and action are required.',
      );
    }

    if (!ALLOWED_ACTOR_KINDS.has(actorKind)) {
      throw new Error(`INVALID_AUDIT_ACTOR: Unsupported actor_kind "${String(actorKind)}".`);
    }

    let actorId: string | null = null;
    if (actorKind === 'authenticated_member') {
      const cleanActorId = typeof rawActorId === 'string' ? rawActorId.trim() : '';
      if (!cleanActorId) {
        throw new Error('INVALID_AUDIT_ACTOR: actor_id is required for authenticated_member.');
      }
      if (RPC_EXCLUSIVE_EVENTS.has(eventType)) {
        throw new Error(
          `INVALID_AUDIT_EVENT: Event type "${eventType}" must be recorded atomically by its database RPC.`,
        );
      }
      actorId = cleanActorId;
    } else if (actorKind === 'public_anonymous') {
      if (rawActorId !== null && rawActorId !== undefined && String(rawActorId).trim() !== '') {
        throw new Error('INVALID_AUDIT_ACTOR: actor_id must be null for public_anonymous.');
      }
      if (!PUBLIC_ANONYMOUS_ALLOWED_EVENTS.has(eventType)) {
        throw new Error(
          `INVALID_AUDIT_EVENT: Event type "${eventType}" is not permitted for public_anonymous.`,
        );
      }
      actorId = null;
    } else {
      if (rawActorId !== null && rawActorId !== undefined && String(rawActorId).trim() !== '') {
        throw new Error('INVALID_AUDIT_ACTOR: actor_id must be null for system.');
      }
      if (RPC_EXCLUSIVE_EVENTS.has(eventType)) {
        throw new Error(
          `INVALID_AUDIT_EVENT: Event type "${eventType}" cannot be recorded as system via application writer.`,
        );
      }
      actorId = null;
    }

    const cleanMetadata = sanitizeAuditMetadata(input.metadata);
    const supabase = this.adminClient();

    const { data, error } = await supabase.rpc('server_record_audit_event', {
      p_organization_id: organizationId,
      p_actor_id: actorId,
      p_actor_kind: actorKind,
      p_event_type: eventType,
      p_entity_type: entityType,
      p_entity_id: entityId,
      p_action: action,
      p_metadata: cleanMetadata,
    });

    if (error || !data) {
      throw new Error(
        `Failed to record audit event (${eventType}): ${error?.message || 'Empty response'}`,
      );
    }

    return data;
  }
}

export function createServerAuditLogWriter(
  injectedAdminClient?: SupabaseClient<Database>,
): AuditLogWriter {
  return new SupabaseServerAuditLogWriter(injectedAdminClient);
}
