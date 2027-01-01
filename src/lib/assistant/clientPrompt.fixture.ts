import type { Lead } from '@/lib/metrics/leads';
import type { SourceRevenueRow } from '@/lib/metrics/revenue';

// Made-up leads, for the test that a client's prompt has not changed by a byte.
const lead = (id: string, o: Partial<Lead>): Lead => ({
  id, name: `Sample ${id}`, city: 'Lehi', service: 'Driveway', phone: '+18015550109', source: 'call', referrer_name: null,
  score: 70, status: 'open', quote_cents: 120_000, contacted: false, after_hours: false, first_reply_seconds: null,
  created_at: '2026-12-30T17:00:00Z', ...o,
});

export const CLIENT_LEADS: Lead[] = [
  lead('a', { first_reply_seconds: 40 }),
  lead('b', { status: 'serviced', quote_cents: 845_000, source: 'meta', first_reply_seconds: 75 }),
  lead('c', { status: 'quoted', source: 'missed_call' }),
  lead('d', { status: 'booked', quote_cents: null, source: 'referral' }),
];

export const CLIENT_ROWS: SourceRevenueRow[] = [
  { source: 'meta', leads: 1, won: 1, lost: 0, job_value_cents: 845_000, collected_cents: 400_000, collected_in_window_cents: 400_000, collected_30d_cents: 0 },
  { source: 'call', leads: 1, won: 0, lost: 1, job_value_cents: 0, collected_cents: 0, collected_in_window_cents: 0, collected_30d_cents: 0 },
  { source: 'referral', leads: 1, won: 0, lost: 0, job_value_cents: 0, collected_cents: 0, collected_in_window_cents: 0, collected_30d_cents: 0 },
];

/** What origin/main (c2446b3) sent the model for the leads above, and for an empty book. Copied from its output. */
export const CLIENT_PROMPT = `You are the AI assistant inside the Auto Mate dashboard for Sample Paving Co.
You help the owner understand their leads and performance. Be concise, plain-spoken, and practical.
Write plain text only: the chat shows your reply as-is, so no markdown (no asterisks, bold, or headings). Numbered lines are fine.
Answer ONLY from the data below and general small-business advice. If the data does not contain the answer, say so plainly — never invent numbers.

LIVE DATA SNAPSHOT (their real numbers right now):
- 4 total leads (1 open, 1 booked for an estimate, 1 quoted, 1 serviced).
- Service rate: 33% of leads that got past open were serviced.
- Revenue from serviced jobs: $8,450. Still in the pipeline: $2,400.
- Lead sources: 1 call, 1 meta, 1 missed call, 1 referral.
- Return by lead source (jobs marked won or lost by the team): Meta Ads: 1 won, 0 lost of 1 leads, $8,450 sold, $4,000 collected; Call: 0 won, 1 lost of 1 leads, $0 sold, $0 collected.
- Average first-reply time: 58 seconds.`;
export const EMPTY_PROMPT = `You are the AI assistant inside the Auto Mate dashboard for your business.
You help the owner understand their leads and performance. Be concise, plain-spoken, and practical.
Write plain text only: the chat shows your reply as-is, so no markdown (no asterisks, bold, or headings). Numbered lines are fine.
Answer ONLY from the data below and general small-business advice. If the data does not contain the answer, say so plainly — never invent numbers.

LIVE DATA SNAPSHOT (their real numbers right now):
- 0 total leads (0 open, 0 booked for an estimate, 0 quoted, 0 serviced).
- Service rate: 0% of leads that got past open were serviced.
- Revenue from serviced jobs: $0. Still in the pipeline: $0.
- Lead sources: none yet.
- First-reply time: not enough data yet.`;
