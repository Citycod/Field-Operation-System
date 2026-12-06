import { AuditLogEntry, RecordAuditEventInput } from '@field/types';

export interface AuditLogQueryOptions {
  limit?: number;
  offset?: number;
}

export interface AuditLogWriter {
  /**
   * Records a tenant-scoped audit event through the server-only privileged writer.
   */
  recordEvent(input: RecordAuditEventInput): Promise<string>;
}

export interface AuditLogRepository {
  /**
   * Retrieves chronological audit logs for an organization.
   * RLS limits access to active organization administrators.
   */
  listByOrganization(
    organizationId: string,
    options?: AuditLogQueryOptions,
  ): Promise<AuditLogEntry[]>;

  /**
   * Optional server-only write capability; browser/SSR user repositories omit writes.
   */
  recordEvent?(input: RecordAuditEventInput): Promise<string>;
}
