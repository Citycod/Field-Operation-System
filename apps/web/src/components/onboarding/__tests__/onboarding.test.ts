import { beforeEach, describe, expect, it, vi } from 'vitest';
import { shouldShowWelcome } from '../onboarding-state';

const rows = new Map<string, string>();
const session = {
  auth: { getUser: vi.fn(async () => ({ data: { user: { id: 'user-1' } } })) },
  from: vi.fn(() => ({
    select: () => ({ eq: () => ({ eq: async () => ({ data: [...rows].map(([tour_key, state]) => ({ tour_key, state })), error: null }) }) }),
    upsert: async (row: { tour_key: string; state: string }) => { rows.set(row.tour_key, row.state); return { error: null }; },
  })),
};
const membership = { select: () => ({ eq: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { role_key: 'employee' } }) }) }) }) }) };
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => session }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ from: () => membership }) }));

import { GET, POST } from '@/app/api/onboarding/route';

describe('new user onboarding', () => {
  beforeEach(() => rows.clear());
  it('starts for a new user and stays complete across requests', async () => {
    const url = 'http://localhost/api/onboarding?organizationId=org-1';
    const first = await (await GET(new Request(url))).json();
    expect(shouldShowWelcome(first.progress)).toBe(true);

    const saved = await POST(new Request(url, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ organizationId: 'org-1', tourKey: 'welcome', state: 'completed' }) }));
    expect(saved.status).toBe(200);

    const second = await (await GET(new Request(url))).json();
    expect(second.progress.welcome).toBe('completed');
    expect(shouldShowWelcome(second.progress)).toBe(false);
  });
});
