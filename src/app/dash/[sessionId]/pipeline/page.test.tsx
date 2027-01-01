import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeQueryDb, type FakeQueryDb } from '@/test/fakeQueryDb';
import { DEMO_CONTACT_CAPABILITIES, DEMO_SESSION_ROW } from '@/test/fakeSupabase';

const h = vi.hoisted(() => ({ db: null as unknown as FakeQueryDb, access: 'demo' }));
vi.mock('@/lib/portal/dash-gate', () => ({ requireDashAccess: async () => h.access }));
vi.mock('@/lib/portal/practice', () => ({ practiceStatus: async () => ({ ok: true, isPractice: false }) }));
vi.mock('@/lib/leads/liveScores', () => ({ fetchLiveScores: async () => [], mergeLiveScores: (leads: unknown[]) => leads }));
vi.mock('@/lib/supabase/service', () => ({
  // The page also asks for one row with .single(), which the shared fake leaves out.
  createServiceClient: () => ({ from: (table: string) => ({ select: (columns: string) => {
    const q = h.db.client.from(table).select(columns) as { then: PromiseLike<{ data: unknown[] }>['then'] };
    return Object.assign(q, { single: () => q.then(r => ({ data: r.data[0] ?? null })) });
  } }) }),
}));

import PipelinePage from './page';

const CLIENT = 'aaaaaaaa-0000-4000-8000-000000000001';
const open = (sessionId: string) => PipelinePage({ params: Promise.resolve({ sessionId }), searchParams: Promise.resolve({}) });
const capabilityReads = () => h.db.reads.filter(r => r.table === 'client_capabilities').length;

describe('the pipeline page and the session\'s contact', () => {
  beforeEach(() => {
    h.db = createFakeQueryDb({
      onboarding_sessions: [DEMO_SESSION_ROW, { ...DEMO_SESSION_ROW, id: CLIENT, is_demo: false }],
      client_capabilities: DEMO_CONTACT_CAPABILITIES,
      client_leads: [],
    });
  });

  it.each(['demo', DEMO_SESSION_ROW.id])('are kept apart on the public demo (/dash/%s/pipeline)', async id => {
    h.access = 'demo';
    await open(id);
    expect(capabilityReads()).toBe(0);
  });

  it('work as before for a client', async () => {
    h.access = 'member';
    await open(CLIENT);
    expect(capabilityReads()).toBe(1);
  });
});
