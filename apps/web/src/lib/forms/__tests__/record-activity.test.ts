import { describe, expect, it } from 'vitest';
import { recordActivity } from '../record-activity';

describe('record activity', () => {
  it('shows the audited status change with actor and time', () => {
    const entries = recordActivity([{ id: 'audit-1', event_type: 'submission.withdrawn', actor_display_name: 'Ada Okafor',
      created_at: '2026-12-20T10:00:00Z', metadata: { from_status: 'pending_approval', to_status: 'withdrawn' } }], []);
    expect(entries).toEqual([{ id: 'audit-1', actor: 'Ada Okafor', at: '2026-12-20T10:00:00Z',
      text: 'Pending approval → Withdrawn (Status)', kind: 'status' }]);
  });
});
