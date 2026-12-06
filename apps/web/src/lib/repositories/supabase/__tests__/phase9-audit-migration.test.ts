import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = path.resolve(__dirname, '../../../../../../..');
const MIGRATIONS_DIR = path.join(REPO_ROOT, 'supabase', 'migrations');

function readMigration(fileName: string): string {
  return fs.readFileSync(path.join(MIGRATIONS_DIR, fileName), 'utf8');
}

function extractFunctionBody(sql: string, fnName: string): string {
  const startPattern = new RegExp(
    `CREATE\\s+OR\\s+REPLACE\\s+FUNCTION\\s+public\\.${fnName}\\s*\\(`,
    'i',
  );
  const match = startPattern.exec(sql);
  if (!match) {
    throw new Error(`Function public.${fnName} not found in SQL.`);
  }
  const slice = sql.slice(match.index);
  const endIdx = slice.indexOf('$$;');
  if (endIdx === -1) {
    throw new Error(`Function body terminator $$; not found for public.${fnName}.`);
  }
  return slice.slice(0, endIdx + 3);
}

describe('Phase 9.1 — Audit Log Coverage Migration & DB Security Verification', () => {
  const stage5Migration = readMigration('20261112000000_stage5_tenant_management.sql');
  const stage5SecurityMigration = readMigration('20261112010000_stage5_security_corrections.sql');
  const phase9AuditMigration = readMigration('20261128000000_phase9_audit_log_coverage.sql');

  describe('Table Immutability, Grants & RLS Baseline (Preserved)', () => {
    it('keeps audit_logs RLS enabled and read-only SELECT grants for authenticated only', () => {
      expect(stage5Migration).toMatch(/ALTER\s+TABLE\s+public\.audit_logs\s+ENABLE\s+ROW\s+LEVEL\s+SECURITY/i);
      expect(stage5Migration).toMatch(
        /REVOKE\s+ALL\s+ON\s+TABLE\s+public\.audit_logs\s+FROM\s+PUBLIC,\s*anon,\s*authenticated/i,
      );
      expect(stage5Migration).toMatch(
        /GRANT\s+SELECT\s+ON\s+TABLE\s+public\.audit_logs\s+TO\s+authenticated/i,
      );
      expect(stage5Migration).not.toMatch(/GRANT\s+(INSERT|UPDATE|DELETE).*ON\s+TABLE\s+public\.audit_logs/i);
      expect(phase9AuditMigration).not.toMatch(/GRANT\s+.*ON\s+TABLE\s+public\.audit_logs/i);
    });

    it('enforces append-only UPDATE/DELETE/TRUNCATE immutability triggers on audit_logs', () => {
      expect(stage5Migration).toMatch(/CREATE\s+TRIGGER\s+trg_audit_logs_immutable[\s\S]*BEFORE\s+UPDATE\s+OR\s+DELETE\s+ON\s+public\.audit_logs/i);
      expect(stage5SecurityMigration).toMatch(
        /REVOKE\s+TRUNCATE\s+ON\s+TABLE\s+public\.audit_logs\s+FROM\s+PUBLIC,\s*anon,\s*authenticated,\s*service_role/i,
      );
      expect(stage5SecurityMigration).toMatch(/CREATE\s+TRIGGER\s+trg_audit_logs_truncate[\s\S]*BEFORE\s+TRUNCATE\s+ON\s+public\.audit_logs/i);
    });

    it('enforces tenant admin + active org/membership RLS on audit_logs SELECT', () => {
      expect(stage5Migration).toMatch(
        /CREATE\s+POLICY\s+"Tenant admins can view own org audit logs"[\s\S]*ON\s+public\.audit_logs\s+FOR\s+SELECT\s+TO\s+authenticated[\s\S]*organization_id\s+IS\s+NOT\s+NULL[\s\S]*public\.is_organization_member\(organization_id\)[\s\S]*public\.get_organization_role\(organization_id\)\s+IN\s*\('super_admin',\s*'business_admin'\)/i,
      );
      expect(stage5Migration).toMatch(
        /CREATE\s+POLICY\s+"Platform admins can view all audit logs"[\s\S]*ON\s+public\.audit_logs\s+FOR\s+SELECT\s+TO\s+authenticated[\s\S]*public\.is_platform_admin\(\)/i,
      );
      expect(phase9AuditMigration).not.toMatch(/CREATE\s+POLICY.*ON\s+public\.audit_logs/i);
    });

    it('adds tenant-scoped entity lookup index on audit_logs', () => {
      expect(phase9AuditMigration).toMatch(
        /CREATE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+idx_audit_logs_org_entity_created[\s\S]*ON\s+public\.audit_logs\s*\(organization_id,\s*entity_type,\s*entity_id,\s*created_at\s+DESC\)[\s\S]*WHERE\s+organization_id\s+IS\s+NOT\s+NULL/i,
      );
    });
  });

  describe('Function Execution Privileges', () => {
    it('keeps internal_record_audit_event private and restricts server_record_audit_event and sanitizer strictly to service_role', () => {
      expect(stage5Migration).toMatch(
        /REVOKE\s+ALL\s+ON\s+FUNCTION\s+public\.internal_record_audit_event\(UUID,\s*TEXT,\s*TEXT,\s*UUID,\s*TEXT,\s*JSONB\)\s+FROM\s+PUBLIC,\s*anon,\s*authenticated/i,
      );
      expect(phase9AuditMigration).toMatch(
        /REVOKE\s+ALL\s+ON\s+FUNCTION\s+public\.internal_sanitize_audit_metadata\(jsonb,\s*integer\)\s+FROM\s+PUBLIC,\s*anon,\s*authenticated/i,
      );
      expect(phase9AuditMigration).toMatch(
        /GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+public\.internal_sanitize_audit_metadata\(jsonb,\s*integer\)\s+TO\s+service_role/i,
      );
      expect(phase9AuditMigration).toMatch(
        /REVOKE\s+ALL\s+ON\s+FUNCTION\s+public\.server_record_audit_event\([\s\S]*?\)\s+FROM\s+PUBLIC,\s*anon,\s*authenticated/i,
      );
      expect(phase9AuditMigration).toMatch(
        /GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+public\.server_record_audit_event\([\s\S]*?\)\s+TO\s+service_role/i,
      );
    });

    it('grants publish_form_version strictly to authenticated and revokes PUBLIC, anon, service_role', () => {
      expect(phase9AuditMigration).toMatch(
        /REVOKE\s+ALL\s+ON\s+FUNCTION\s+public\.publish_form_version\(uuid,\s*uuid,\s*text\)\s+FROM\s+PUBLIC,\s*anon,\s*service_role/i,
      );
      expect(phase9AuditMigration).toMatch(
        /GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+public\.publish_form_version\(uuid,\s*uuid,\s*text\)\s+TO\s+authenticated/i,
      );
    });

    it('revokes PUBLIC and anon execute grants on all updated Stage 4/6 RPCs', () => {
      const authenticatedOnlyRpcs = [
        'create_business_workspace(TEXT, TEXT, JSONB)',
        'resolve_legacy_organization_profile(UUID)',
        'resend_organization_invitation(UUID, UUID, TEXT, TIMESTAMPTZ)',
      ];
      for (const sig of authenticatedOnlyRpcs) {
        const escapedSig = sig.replace(/[()]/g, '\\$&').replace(/\s+/g, '\\s+');
        expect(phase9AuditMigration).toMatch(
          new RegExp(`REVOKE\\s+ALL\\s+ON\\s+FUNCTION\\s+public\\.${escapedSig}\\s+FROM\\s+PUBLIC,\\s*anon`, 'i'),
        );
        expect(phase9AuditMigration).toMatch(
          new RegExp(`GRANT\\s+EXECUTE\\s+ON\\s+FUNCTION\\s+public\\.${escapedSig}\\s+TO\\s+authenticated`, 'i'),
        );
      }

      for (const fn of ['decide_approval_stage', 'create_authenticated_submission', 'resubmit_returned_submission']) {
        expect(phase9AuditMigration).toMatch(
          new RegExp(`REVOKE\\s+ALL\\s+ON\\s+FUNCTION\\s+public\\.${fn}\\([\\s\\S]*?\\)\\s+FROM\\s+PUBLIC,\\s*anon`, 'i'),
        );
        expect(phase9AuditMigration).toMatch(
          new RegExp(`GRANT\\s+EXECUTE\\s+ON\\s+FUNCTION\\s+public\\.${fn}\\([\\s\\S]*?\\)\\s+TO\\s+authenticated`, 'i'),
        );
      }
    });
  });

  describe('Atomic RPC Audit Coverage & Cross-Tenant Guards', () => {
    it('instruments publish_form_version atomically without storing raw change_note', () => {
      const fn = extractFunctionBody(phase9AuditMigration, 'publish_form_version');
      expect(fn).toMatch(/SECURITY\s+DEFINER/i);
      expect(fn).toMatch(/SET\s+search_path\s*=\s*public,\s*pg_temp/i);
      expect(fn).toMatch(/v_user_id\s+IS\s+NULL/i);
      expect(fn).toMatch(/archived_at\s+IS\s+NULL/i);
      expect(fn).toMatch(/public\.is_organization_member\(organization_id\)/i);
      expect(fn).toMatch(/public\.get_organization_role\(organization_id\)\s+IN\s*\('super_admin',\s*'business_admin'\)/i);
      expect(fn).toMatch(/AND\s+organization_id\s*=\s*v_org_id/i);
      expect(fn).toMatch(/RETURNING[\s\S]*version_number[\s\S]*change_note[\s\S]*INTO\s+v_version_number,\s*v_has_change_note/i);
      expect(fn).toContain("'form.version_published'");
      expect(fn).toContain("'has_change_note'");
      expect(fn).not.toMatch(/jsonb_build_object\([^)]*'change_note'\s*,\s*p_change_note/i);
    });

    it('instruments create_business_workspace atomically without storing profile PII', () => {
      const fn = extractFunctionBody(phase9AuditMigration, 'create_business_workspace');
      expect(fn).toContain("public.internal_record_audit_event(");
      expect(fn).toContain("'organization.created'");
      expect(fn).toContain("'create_workspace'");
      expect(fn).not.toMatch(/internal_record_audit_event[\s\S]*v_profile/i);
    });

    it('instruments resolve_legacy_organization_profile only on actual status transition', () => {
      const fn = extractFunctionBody(phase9AuditMigration, 'resolve_legacy_organization_profile');
      const earlyReturnIdx = fn.indexOf("'already_resolved'");
      const auditCallIdx = fn.indexOf("'organization.legacy_profile_resolved'");
      expect(earlyReturnIdx).toBeGreaterThan(-1);
      expect(auditCallIdx).toBeGreaterThan(earlyReturnIdx);
    });

    it('instruments resend_organization_invitation without storing email or token_hash', () => {
      const fn = extractFunctionBody(phase9AuditMigration, 'resend_organization_invitation');
      expect(fn).toContain("'invitation.resent'");
      expect(fn).toContain("'resend_invitation'");
      expect(fn).toContain("'previous_status'");
      expect(fn).not.toMatch(/internal_record_audit_event[\s\S]*(p_new_token_hash|email)/i);
    });
  });

  describe('Workflow Metadata Enrichment & Minimized Payloads', () => {
    it('emits workflow.started in create_authenticated_submission and resubmit_returned_submission without data_jsonb', () => {
      const createSub = extractFunctionBody(phase9AuditMigration, 'create_authenticated_submission');
      expect(createSub).toContain("'submission.submitted'");
      expect(createSub).toContain("'workflow.started'");
      expect(createSub).toContain("'detail_row_count'");
      expect(createSub).not.toMatch(/internal_record_audit_event[\s\S]*(p_data_jsonb|p_detail_rows)/i);

      const resubmit = extractFunctionBody(phase9AuditMigration, 'resubmit_returned_submission');
      expect(resubmit).toContain("'submission.resubmitted'");
      expect(resubmit).toContain("'workflow.started'");
      expect(resubmit).toContain("'restart_workflow'");
      expect(resubmit).not.toMatch(/internal_record_audit_event[\s\S]*(p_data_jsonb|p_detail_rows)/i);
    });

    it('enriches decide_approval_stage with stage transition and completion events without raw comments or field values', () => {
      const decide = extractFunctionBody(phase9AuditMigration, 'decide_approval_stage');
      expect(decide).toContain("'approval.' || p_decision");
      expect(decide).toContain("'stage_definition_id'");
      expect(decide).toContain("'stage_order'");
      expect(decide).toContain("'cycle_number'");
      expect(decide).toContain("'has_comment'");
      expect(decide).toContain("'updated_field_keys'");
      expect(decide).toContain("'workflow.stage_transitioned'");
      expect(decide).toContain("'workflow.completed'");
      expect(decide).not.toMatch(/internal_record_audit_event[\s\S]*(p_comment|p_updated_fields_jsonb|v_next_data_jsonb)/i);
    });
  });

  describe('Hardened server_record_audit_event Actor Attribution & Isolation', () => {
    it('enforces organization active status, actor membership lookup, and JWT/caller matching', () => {
      const fn = extractFunctionBody(phase9AuditMigration, 'server_record_audit_event');
      expect(fn).toMatch(/SECURITY\s+DEFINER/i);
      expect(fn).toMatch(/SET\s+search_path\s*=\s*public,\s*pg_temp/i);
      expect(fn).toMatch(/FROM\s+public\.organizations[\s\S]*v_org_status\s*<>\s*'active'/i);
      expect(fn).toMatch(/v_caller_uid\s+IS\s+NOT\s+NULL\s+AND\s+v_caller_uid\s*<>\s*p_actor_id/i);
      expect(fn).toMatch(
        /FROM\s+public\.organization_memberships\s+m[\s\S]*m\.organization_id\s*=\s*p_organization_id[\s\S]*m\.user_id\s*=\s*p_actor_id[\s\S]*m\.status\s*=\s*'active'/i,
      );
      expect(fn).toMatch(/FROM\s+auth\.users\s+WHERE\s+id\s*=\s*p_actor_id/i);
    });

    it('distinguishes public_anonymous from system and validates referenced public submission entities', () => {
      const fn = extractFunctionBody(phase9AuditMigration, 'server_record_audit_event');
      expect(fn).toContain("v_actor_email := 'anonymous@public'");
      expect(fn).toContain("v_actor_role := 'public_anonymous'");
      expect(fn).toContain("v_actor_email := 'system@internal'");
      expect(fn).toContain("v_actor_role := 'system'");
      expect(fn).toMatch(/p_event_type[\s\S]*NOT IN \('submission\.public_submitted', 'workflow\.started'\)/i);
      expect(fn).toMatch(/fs\.created_by\s+IS\s+NULL[\s\S]*fs\.submitted_by\s+IS\s+NULL[\s\S]*f\.is_public\s*=\s*true/i);
    });

    it('blocks RPC-exclusive event forgery (including workflow.started for authenticated_member/system) and recursively sanitizes nested metadata', () => {
      const fn = extractFunctionBody(phase9AuditMigration, 'server_record_audit_event');
      const authMemberSection = fn.slice(
        fn.indexOf("IF p_actor_kind = 'authenticated_member' THEN"),
        fn.indexOf("ELSIF p_actor_kind = 'public_anonymous' THEN"),
      );
      const systemSection = fn.slice(fn.indexOf("ELSE -- p_actor_kind = 'system'"));

      for (const protectedEvent of [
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
        'organization.created',
        'invitation.resent',
      ]) {
        expect(authMemberSection).toContain(`'${protectedEvent}'`);
        expect(systemSection).toContain(`'${protectedEvent}'`);
      }

      expect(fn).toContain('public.internal_sanitize_audit_metadata(v_clean_metadata, 0)');

      const sanitizerFn = extractFunctionBody(phase9AuditMigration, 'internal_sanitize_audit_metadata');
      expect(sanitizerFn).toMatch(/FROM\s+jsonb_each\(p_value\)/i);
      expect(sanitizerFn).toMatch(/FROM\s+jsonb_array_elements\(p_value\)/i);
      expect(sanitizerFn).toMatch(/p_depth\s*>=\s*6/i);
      expect(sanitizerFn).toMatch(/WHERE\s+lower\(k\)\s+NOT\s+IN/i);
      for (const strippedKey of [
        'password',
        'token_hash',
        'schema_jsonb',
        'data_jsonb',
        'fields',
        'detail_rows',
        'comment',
        'change_note',
        'settings_jsonb',
        'email',
        'csv',
      ]) {
        expect(sanitizerFn).toContain(`'${strippedKey}'`);
      }
    });
  });

  describe('Stage 4 Remediation — Atomic create_public_submission RPC Security & Atomicity', () => {
    const publicSubmissionRpcMigration = readMigration('20261202000000_phase9_public_submission_atomic_rpc.sql');

    it('configures SECURITY DEFINER with safe search_path and restricts execution strictly to service_role', () => {
      const fn = extractFunctionBody(publicSubmissionRpcMigration, 'create_public_submission');
      expect(fn).toMatch(/SECURITY\s+DEFINER/i);
      expect(fn).toMatch(/SET\s+search_path\s*=\s*public,\s*pg_temp/i);
      expect(fn).toMatch(/v_caller_uid\s+IS\s+NOT\s+NULL/i);
      expect(fn).toMatch(/Authenticated user context cannot execute public anonymous submission RPC/i);

      expect(publicSubmissionRpcMigration).toMatch(
        /REVOKE\s+ALL\s+ON\s+FUNCTION\s+public\.create_public_submission\([\s\S]*?\)\s+FROM\s+PUBLIC,\s*anon,\s*authenticated/i,
      );
      expect(publicSubmissionRpcMigration).toMatch(
        /GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+public\.create_public_submission\([\s\S]*?\)\s+TO\s+service_role/i,
      );
    });

    it('derives organization_id strictly from DB and independently validates form, public flag, active org, version, anonymous flag, and expiry', () => {
      const fn = extractFunctionBody(publicSubmissionRpcMigration, 'create_public_submission');

      // Must NOT accept caller-supplied p_organization_id
      expect(fn).not.toMatch(/p_organization_id/i);

      // Verifies form, archival, status, is_public, org status, published version, and expiry
      expect(fn).toMatch(/FROM\s+public\.forms\s+f[\s\S]*FOR\s+SHARE/i);
      expect(fn).toMatch(/v_form\.archived_at\s+IS\s+NOT\s+NULL/i);
      expect(fn).toMatch(/v_form\.status\s*<>\s*'active'/i);
      expect(fn).toMatch(/v_form\.is_public\s+IS\s+DISTINCT\s+FROM\s+true/i);
      expect(fn).toMatch(/FROM\s+public\.organizations\s+o[\s\S]*WHERE\s+o\.id\s*=\s*v_form\.organization_id/i);
      expect(fn).toMatch(/v_org_status\s*<>\s*'active'/i);
      expect(fn).toMatch(/fv\.form_id\s*=\s*v_form\.id[\s\S]*fv\.organization_id\s*=\s*v_form\.organization_id[\s\S]*fv\.status\s*=\s*'published'[\s\S]*v_form\.current_published_version_id\s*=\s*fv\.id/i);
      expect(fn).toMatch(/allowAnonymousSubmissions/i);
      expect(fn).toMatch(/expiryDate/i);
      expect(fn).toMatch(/PUBLIC_FORM_EXPIRED/i);

      // Validates workflow enablement and active org membership for assigned approvers
      expect(fn).toMatch(/INVALID_WORKFLOW/i);
      expect(fn).toMatch(/m\.organization_id\s*=\s*v_form\.organization_id[\s\S]*m\.user_id\s*=\s*p_first_assigned_approver_id[\s\S]*m\.status\s*=\s*'active'/i);
    });

    it('inserts submission, detail rows, approval instance/stage, and public_anonymous audit events atomically with actor_id = NULL', () => {
      const fn = extractFunctionBody(publicSubmissionRpcMigration, 'create_public_submission');

      expect(fn).toMatch(/INSERT\s+INTO\s+public\.form_submissions/i);
      expect(fn).toMatch(/INSERT\s+INTO\s+public\.submission_detail_rows/i);
      expect(fn).toMatch(/INSERT\s+INTO\s+public\.approval_instances/i);
      expect(fn).toMatch(/INSERT\s+INTO\s+public\.approval_stage_instances/i);
      expect(fn).toMatch(/INSERT\s+INTO\s+public\.audit_logs/i);

      // Enforces public_anonymous actor attribution distinguishable from system
      expect(fn).toContain("'anonymous@public'");
      expect(fn).toContain("'public_anonymous'");
      expect(fn).toContain("'Public Submitter'");
      expect(fn).not.toContain("'system@internal'");
      expect(fn).toContain("'submission.public_submitted'");
      expect(fn).toContain("'workflow.started'");
      expect(fn).toContain('public.internal_sanitize_audit_metadata(');

      // Does not log raw submission payloads
      expect(fn).not.toMatch(/internal_sanitize_audit_metadata[\s\S]*(p_data_jsonb|p_detail_rows)/i);
    });

    it('enforces organization/form scoped DB idempotency, concurrency conflict handling, and clean rollback without reserving keys', () => {
      const fn = extractFunctionBody(publicSubmissionRpcMigration, 'create_public_submission');

      expect(publicSubmissionRpcMigration).toMatch(
        /ALTER\s+TABLE\s+public\.form_submissions[\s\S]*ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+idempotency_key\s+text/i,
      );
      expect(publicSubmissionRpcMigration).toMatch(
        /CREATE\s+UNIQUE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+idx_form_submissions_public_idempotency[\s\S]*ON\s+public\.form_submissions\s*\(organization_id,\s*form_id,\s*idempotency_key\)[\s\S]*WHERE\s+idempotency_key\s+IS\s+NOT\s+NULL/i,
      );
      expect(publicSubmissionRpcMigration).toMatch(
        /DROP\s+FUNCTION\s+IF\s+EXISTS\s+public\.create_public_submission\(/i,
      );

      expect(fn).toContain('p_idempotency_key text DEFAULT NULL');
      expect(fn).toMatch(/INVALID_IDEMPOTENCY_KEY/i);
      expect(fn).toMatch(
        /ON\s+CONFLICT\s*\(organization_id,\s*form_id,\s*idempotency_key\)[\s\S]*WHERE\s+idempotency_key\s+IS\s+NOT\s+NULL[\s\S]*DO\s+NOTHING[\s\S]*RETURNING\s+id\s+INTO\s+v_inserted_submission_id/i,
      );
      expect(fn).toContain("'idempotent_replay', true");
      expect(fn).toContain("'idempotent_replay', false");
    });
  });
});
