export interface RecordActivityEntry {
  id: string;
  actor: string;
  at: string;
  text: string;
  kind: 'status' | 'change' | 'note' | 'event';
}

type AuditRow = { id: string; event_type: string; actor_display_name?: string | null; created_at: string;
  metadata?: unknown };
type NoteRow = { id: string; author_id: string; message: string; created_at: string };

const label = (value: unknown) => typeof value === 'string' ? value.replaceAll('_', ' ').replace(/^./, char => char.toUpperCase()) : '';

/** Formats already authorized, tenant-scoped history; it never invents a change that was not audited. */
export function recordActivity(audit: readonly AuditRow[], notes: readonly NoteRow[], names: Record<string, string> = {}): RecordActivityEntry[] {
  const events: RecordActivityEntry[] = audit.filter(row => !row.event_type.endsWith('.note_added')).map(row => {
    const metadata = row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata)
      ? row.metadata as Record<string, unknown> : {};
    const before = label(metadata.from_status);
    const after = label(metadata.to_status ?? metadata.status);
    let text = before && after ? `${before} → ${after} (Status)` : '';
    if (!text && typeof metadata.field_label === 'string' && typeof metadata.before === 'string' && typeof metadata.after === 'string')
      text = `${metadata.field_label}: ${metadata.before} → ${metadata.after}`;
    if (!text && row.event_type === 'submission.submitted') text = `Draft → ${after || 'Submitted'} (Status)`;
    if (!text && row.event_type === 'approval.approved') text = 'Approval recorded';
    if (!text && row.event_type === 'approval.rejected') text = 'Rejection recorded';
    if (!text && row.event_type === 'approval.returned') text = 'Returned for correction';
    if (!text) text = label(row.event_type.replaceAll('.', ' '));
    return { id: row.id, actor: row.actor_display_name?.trim() || 'Team member', at: row.created_at,
      text, kind: before || row.event_type === 'submission.submitted' ? 'status' : metadata.field_label ? 'change' : 'event' };
  });
  for (const note of notes) events.push({ id: note.id, actor: names[note.author_id] || 'Team member', at: note.created_at,
    text: note.message, kind: 'note' });
  return events.sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
}
