import { render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Lead } from '@/lib/metrics/leads';
import { LeadsTable } from '@/components/dash/leads/LeadsTable';
import { mergeLiveScores } from '@/lib/leads/liveScores';
import { createFakeDb, DEMO } from '@/test/fakeSupabase';
import { buildDemoContext, loadDemoLeads } from './demoContext';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

const lead = (name: string, created_at: string, o: Partial<Lead> = {}): Lead => ({
  id: name, name, created_at, city: 'Orem', service: 'Spider', phone: '+18015550101', source: 'call', referrer_name: null, score: null,
  status: 'open', quote_cents: 20_000, contacted: true, after_hours: false, first_reply_seconds: 20, ...o,
});
// Not in order, as the chat route's own read may return them. Tie A and Tie B share a score.
const leads = [
  lead('Tie A', '2026-12-25T18:00:00Z'), lead('Old O.', '2026-09-13T18:00:00Z', { quote_cents: 90_000 }), lead('Top T.', '2026-12-31T18:00:00Z'),
  lead('Tie B', '2026-12-29T18:00:00Z'), lead('Low L.', '2026-12-09T18:00:00Z', { quote_cents: 192_500 }), lead('Older O.', '2026-08-01T18:00:00Z'),
  lead('Booked B.', '2026-12-31T19:00:00Z', { status: 'booked', quote_cents: 30_000 }),
  lead('Lost L.', '2026-10-01T18:00:00Z', { status: 'quoted', quote_cents: 40_000, job_outcome: 'lost' }),
  lead('Done D.', '2026-10-02T18:00:00Z', { status: 'serviced', quote_cents: 50_000 }),
];
const scores: Record<string, number> = { 'Tie A': 37, 'Tie B': 37, 'Top T.': 56, 'Low L.': 31, 'Old O.': 58, 'Older O.': 35, 'Booked B.': 60 };
const row = (source: string, n: number, won: number, collected_cents: number) => ({
  source, leads: n, won, lost: 0, job_value_cents: 777_700, collected_cents, collected_in_window_cents: 0, collected_30d_cents: 0,
});
const rows = [row('meta', 30, 15, 634_900), row('call', 58, 25, 1_836_400), row('revived', 9, 9, 222_400)];

const prompt = async () => {
  const db = createFakeDb({
    client_lead_scores: Object.entries(scores).map(([lead_id, score]) => ({ lead_id, score, session_id: DEMO })),
    lead_messages: [{ lead_id: 'Top T.', session_id: DEMO, direction: 'inbound' }, { lead_id: 'Low L.', session_id: DEMO, direction: 'outbound' }],
  });
  return buildDemoContext(leads, 'Sample Pest', rows, await loadDemoLeads(db.client as unknown as Parameters<typeof loadDemoLeads>[0], DEMO, leads));
};
const listed = (text: string) => [...text.matchAll(/^\d+\. ([^,]+),/gm)].map(m => m[1]);

describe('the public demo\'s assistant prompt', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime('2027-01-01T18:00:00Z'); });
  afterEach(() => { vi.useRealTimers(); });

  it('has one call order, the one the Pipeline page opens with', async () => {
    const order = listed(await prompt());
    expect(order).toEqual(['Top T.', 'Tie B', 'Tie A', 'Low L.']);
    const newestFirst = [...leads].sort((a, b) => b.created_at.localeCompare(a.created_at));
    render(<LeadsTable leads={mergeLiveScores(newestFirst, { status: 'live', scores: new Map(Object.entries(scores)) })} sessionId={DEMO} spotlightId={null} />);
    const onPage = within(screen.getByRole('table')).getAllByRole('row').map(r => leads.find(l => r.textContent?.includes(l.name!))?.name).filter(Boolean);
    expect(onPage.slice(0, order.length)).toEqual(order);
  });

  it('gives a true reason for the first one', async () => {
    expect(await prompt()).toContain('Why Top T. is first: the highest lead score of the open leads (56), the newest open lead, has already texted back.');
  });

  it('works out the oldest and the biggest over every open lead, the ones under Show more included', async () => {
    const text = await prompt();
    expect(text).toContain('which lead is the oldest: Older O.,');
    expect(text).toContain('Biggest open quote: Low L., Spider, Orem, $1,925 quote');
  });

  it('ranks sources by the win rate the dashboard shows', async () => {
    const text = await prompt();
    expect(text).toContain('the weakest source: Call (43%). Most cash collected: Call ($18,364).');
    expect(text.indexOf('- Revived: 9 of 9 leads won (100%)')).toBeLessThan(text.indexOf('- Meta Ads: 15 of 30 leads won (50%)'));
  });

  it('has one revenue total, no sold total beside it, and counts the quotes that said no', async () => {
    const text = await prompt();
    expect(text).toContain('Revenue won so far: $500, from 1 finished jobs.');
    expect(text).not.toMatch(/\$7,777| sold/);
    expect(text).toContain('1 quoted (1 of them said no and are out of play)');
  });

  it('says the leads not won are mostly undecided only while that is so', () => {
    const none = { callOrder: [], older: [], replied: new Set<string>() };
    expect(buildDemoContext(leads, null, rows, none)).toContain('mostly undecided, not lost');
    expect(buildDemoContext(leads, null, [{ ...rows[0], lost: 9 }], none)).not.toContain('undecided');
  });

  it('carries no phone number', async () => { expect(await prompt()).not.toMatch(/555\d{4}/); });

  it('still answers without a score, a source or a lead', () => {
    const none = { callOrder: [], older: [], replied: new Set<string>() };
    expect(buildDemoContext([], null, null, none)).not.toMatch(/undefined|null|NaN/);
  });
});
