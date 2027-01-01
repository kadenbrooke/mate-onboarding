// The pipeline a lead walks, in order. Replaced won/lost (2026-08-11): the old
// pair recorded an outcome, these record WHERE the job is.
//   open     -- came in, nothing scheduled yet
//   booked   -- free on-site estimate is scheduled
//   quoted   -- estimate finished, price is out
//   serviced -- job done and paid
// There is no terminal "lost": a lead that never buys simply rests at 'quoted'.
export const PIPELINE_STATUSES = ['open', 'booked', 'quoted', 'serviced'] as const;
export type LeadStatus = (typeof PIPELINE_STATUSES)[number];

/** The three stages an operator can set from the pipeline table (open is the
 *  neutral un-set state, reached by de-selecting whichever stage is active). */
export const STAGE_STATUSES = ['booked', 'quoted', 'serviced'] as const;
export type StageStatus = (typeof STAGE_STATUSES)[number];

export type Lead = {
  id: string; name: string | null; city: string | null; service: string | null;
  phone: string | null;
  // Contact info the First Responder extracts from the text thread (synced into
  // client_leads by a DB trigger, migration 0010). Nullable: most rows have a
  // phone and nothing else until the conversation gets going.
  email?: string | null; address?: string | null;
  // Closed taxonomy going forward: meta | call | text | referral | google | self_sourced (2026-08-05).
  // Legacy values (missed_call, meta_ads, unknown) were renamed/removed table-wide;
  // texted_in/web_form/revived are kept only because live demo-session rows still use
  // them (out of scope to migrate -- see reference_mate_jc_data_exposure_incident).
  source: 'meta' | 'call' | 'text' | 'referral' | 'google' | 'missed_call' | 'texted_in' | 'web_form' | 'revived' | 'lead_snapshot' | 'typed' | 'self_sourced' | 'unknown';
  referrer_name: string | null;
  referral_code?: string | null;
  score: number | null;
  status: LeadStatus; quote_cents: number | null;
  // Who is driving the conversation: Mate's agent ('agent') or the client ('human').
  // Optional + nullable because legacy/demo rows may predate the column or omit it;
  // the UI treats null/absent as 'agent' (see normalizeHandler).
  handler?: 'agent' | 'human' | null;
  // When `handler` last flipped (stamped by setHandler). Optional + nullable:
  // rows that were never handed over have none.
  handler_changed_at?: string | null;
  contacted: boolean; after_hours: boolean; first_reply_seconds: number | null;
  created_at: string;
  // When `status` last changed, stamped by trg_client_leads_status_ts. For a
  // serviced lead this is when the job COMPLETED, which is the date the money
  // belongs to. Optional + nullable: rows whose status predates the trigger
  // have none, and those fall back to created_at (see revenueAt).
  status_updated_at?: string | null;
  // Job outcome, entered by hand (migration 0021). Separate from `status` on
  // purpose: status is where the job is, these are what it was worth. All
  // optional + nullable: absent until 0021 is applied, null until entered.
  job_outcome?: 'won' | 'lost' | null;
  outcome_at?: string | null;
  job_value_cents?: number | null;
  lost_reason?: string | null;
  // Cash collected is NOT on the lead: it is the client_lead_payments ledger
  // (one row per payment), so every window can sum the payments inside it.
};

/** Money is real once the job is serviced. This is the successor to the old
 *  `status === 'won'` test, and the single definition of "revenue realized"
 *  used by the hero stats, the recovered-$ chart, and the month banner. */
export function isServiced(l: Lead): boolean {
  return l.status === 'serviced';
}

/**
 * The date a serviced lead's money belongs to: when it reached 'serviced', not
 * when the lead arrived. Bucketing revenue by created_at booked a June lead
 * serviced in August as June revenue, which back-dated every win into the month
 * its lead happened to come in. Falls back to created_at for rows with no
 * status stamp so pre-trigger history still lands somewhere real.
 *
 * The SINGLE definition of "when did this revenue happen", shared by the hero
 * series, the recovered-$ chart, and the month overview.
 */
export function revenueAt(l: Lead): string {
  return l.status_updated_at ?? l.created_at;
}

/** Anything past 'open': the lead has moved somewhere in the pipeline. */
export function isEngaged(l: Lead): boolean {
  return l.status !== 'open';
}

const FREE_SOURCES = new Set(['referral', 'revived']);
// 'lead_snapshot' (a lead photographed off a note, DEL-38) is deliberately NOT
// in FREE_SOURCES. It cost no ad spend, but it is not inbound either: someone
// went and got it. Counting it as free would flatter the free-lead rate the
// client reads as "leads that came to me". Listed here so it is a decision,
// not a fall-through. Same call in journey.ts and LeadsTable.tsx.
export const SNAPSHOT_SOURCE = 'lead_snapshot';
// 'typed' (keyed in by hand on the dash) follows the same reasoning: not free.
export const TYPED_SOURCE = 'typed';

/** The visible period tabs on the Leads card. Calendar-to-date, not trailing. */
export type Range = 'WEEK' | 'MONTH' | 'YEAR';

function startOfWeek(now = new Date()): Date {
  // Sunday start: getDay() returns 0 for Sunday, so subtracting it lands on
  // this week's Sunday.
  const sunday = new Date(now); sunday.setHours(0, 0, 0, 0);
  sunday.setDate(now.getDate() - now.getDay());
  return sunday;
}

function localDayKey(d: Date): number {
  return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
}

export function weekBars(leads: Lead[], now = new Date()) {
  // Static calendar week, Sunday -> Saturday. NOT a trailing window: the bars
  // always span this week's Sunday through Saturday regardless of the weekday.
  // Runs in the browser so "week" means the client's local week; server
  // prerender may briefly show UTC buckets (charts mount-gate to avoid a
  // hydration mismatch).
  const sunday = startOfWeek(now);
  const dayKeys: number[] = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(sunday); d.setDate(sunday.getDate() + i);
    dayKeys.push(localDayKey(d));
  }
  const bars = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map(day => ({ day, count: 0 }));
  for (const l of leads) {
    const idx = dayKeys.indexOf(localDayKey(new Date(l.created_at)));
    if (idx !== -1) bars[idx].count++;
  }
  return bars;
}

export function sourceBreakdown(leads: Lead[]) {
  const bySource = new Map<string, number>();
  for (const l of leads) bySource.set(l.source, (bySource.get(l.source) ?? 0) + 1);
  const segments = [...bySource.entries()].map(([source, count]) => ({
    source, count, free: FREE_SOURCES.has(source),
  })).sort((a, b) => b.count - a.count);
  return { segments, freeCount: leads.filter(l => FREE_SOURCES.has(l.source)).length, total: leads.length };
}

/** Count + quote value at every pipeline stage.
 *  `serviceRate` is the share of engaged leads (booked/quoted/serviced) that
 *  made it all the way to serviced -- the successor to the old win rate, which
 *  divided won by won+lost. */
export function pipelineTotals(leads: Lead[]) {
  const counts: Record<LeadStatus, number> = { open: 0, booked: 0, quoted: 0, serviced: 0 };
  const cents: Record<LeadStatus, number> = { open: 0, booked: 0, quoted: 0, serviced: 0 };
  for (const l of leads) {
    counts[l.status]++;
    cents[l.status] += l.quote_cents ?? 0;
  }
  const engaged = counts.booked + counts.quoted + counts.serviced;
  return {
    counts,
    cents,
    totalCents: cents.open + cents.booked + cents.quoted + cents.serviced,
    serviceRate: engaged === 0 ? 0 : Math.round((counts.serviced / engaged) * 100),
  };
}

export function valueWheel(leads: Lead[]) {
  const byService = new Map<string, Lead[]>();
  for (const l of leads) {
    const key = l.service ?? 'Other';
    const existing = byService.get(key);
    if (existing) existing.push(l); else byService.set(key, [l]);
  }
  const total = leads.length || 1;
  return [...byService.entries()].map(([service, group]) => {
    const quoted = group.filter(g => g.quote_cents != null);
    return {
      service, count: group.length, share: group.length / total,
      avgCents: quoted.length ? Math.round(quoted.reduce((a, g) => a + g.quote_cents!, 0) / quoted.length) : 0,
    };
  }).sort((a, b) => b.count - a.count);
}

export function areaRanking(leads: Lead[]) {
  const byCity = new Map<string, number>();
  for (const l of leads) if (l.city) byCity.set(l.city, (byCity.get(l.city) ?? 0) + 1);
  return [...byCity.entries()].map(([city, count]) => ({ city, count }))
    .sort((a, b) => b.count - a.count);
}

export function monthBuckets(leads: Lead[], now = new Date()): number[] {
  // Calendar month to date: one bucket per day from the 1st of this month
  // through today (index 0 = the 1st, last index = today). NOT a trailing 30.
  const y = now.getFullYear();
  const m = now.getMonth();
  const days = now.getDate();
  const buckets = Array(days).fill(0);
  for (const l of leads) {
    const d = new Date(l.created_at);
    if (d.getFullYear() === y && d.getMonth() === m) {
      const day = d.getDate();
      if (day >= 1 && day <= days) buckets[day - 1]++;
    }
  }
  return buckets;
}

export function yearBuckets(leads: Lead[], now = new Date()): number[] {
  // Calendar year to date: one bucket per month from January through the
  // current month (index 0 = January, last index = this month). NOT a
  // trailing 52 weeks.
  const y = now.getFullYear();
  const months = now.getMonth() + 1;
  const buckets = Array(months).fill(0);
  for (const l of leads) {
    const d = new Date(l.created_at);
    if (d.getFullYear() === y) {
      const mo = d.getMonth();
      if (mo >= 0 && mo < months) buckets[mo]++;
    }
  }
  return buckets;
}

/** Start of the calendar period a range tab represents. */
export function periodStart(range: Range, now = new Date()): Date {
  if (range === 'WEEK') return startOfWeek(now);
  if (range === 'MONTH') return new Date(now.getFullYear(), now.getMonth(), 1);
  return new Date(now.getFullYear(), 0, 1);
}

/** Leads created within the current calendar period (inclusive of both ends).
 *  WEEK = this Sun..Sat week, MONTH = this calendar month, YEAR = this
 *  calendar year. Used by the headline count and the outcome strip so both
 *  match the chart. */
export function leadsInPeriod(leads: Lead[], range: Range, now = new Date()): Lead[] {
  const start = periodStart(range, now).getTime();
  const end = now.getTime();
  return leads.filter(l => {
    const t = new Date(l.created_at).getTime();
    return t >= start && t <= end;
  });
}

/** Leads created within an explicit [start, end] range, inclusive of both
 *  endpoints (endpoints are day-anchored, so `end` covers its whole day). */
export function leadsInRange(leads: Lead[], startISO: string, endISO: string): Lead[] {
  const start = new Date(startISO); start.setHours(0, 0, 0, 0);
  const end = new Date(endISO); end.setHours(23, 59, 59, 999);
  const s = start.getTime();
  const e = end.getTime();
  if (Number.isNaN(s) || Number.isNaN(e) || e < s) return [];
  return leads.filter(l => {
    const t = new Date(l.created_at).getTime();
    return t >= s && t <= e;
  });
}

/** Adaptive buckets for a custom [start, end] range so the chart stays
 *  readable at any span: daily for <= 31 days, weekly for <= 366 days,
 *  monthly beyond that. Returns aligned counts + short labels. */
export function customBuckets(leads: Lead[], startISO: string, endISO: string):
  { counts: number[]; labels: string[] } {
  const start = new Date(startISO); start.setHours(0, 0, 0, 0);
  const end = new Date(endISO); end.setHours(0, 0, 0, 0);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) {
    return { counts: [], labels: [] };
  }
  const spanDays = Math.floor((end.getTime() - start.getTime()) / 86400000) + 1;
  const inRange = leadsInRange(leads, startISO, endISO);

  const dayLabel = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  const monthLabel = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', year: '2-digit' });

  if (spanDays <= 31) {
    const counts = Array(spanDays).fill(0);
    const labels: string[] = [];
    for (let i = 0; i < spanDays; i++) {
      const d = new Date(start); d.setDate(start.getDate() + i);
      labels.push(dayLabel(d));
    }
    for (const l of inRange) {
      const d = new Date(l.created_at); d.setHours(0, 0, 0, 0);
      const idx = Math.floor((d.getTime() - start.getTime()) / 86400000);
      if (idx >= 0 && idx < spanDays) counts[idx]++;
    }
    return { counts, labels };
  }

  if (spanDays <= 366) {
    const weeks = Math.ceil(spanDays / 7);
    const counts = Array(weeks).fill(0);
    const labels: string[] = [];
    for (let i = 0; i < weeks; i++) {
      const d = new Date(start); d.setDate(start.getDate() + i * 7);
      labels.push(dayLabel(d));
    }
    for (const l of inRange) {
      const d = new Date(l.created_at); d.setHours(0, 0, 0, 0);
      const idx = Math.floor((d.getTime() - start.getTime()) / (7 * 86400000));
      if (idx >= 0 && idx < weeks) counts[idx]++;
    }
    return { counts, labels };
  }

  // Monthly buckets across the span.
  const months: { y: number; m: number }[] = [];
  const cursor = new Date(start.getFullYear(), start.getMonth(), 1);
  const last = new Date(end.getFullYear(), end.getMonth(), 1);
  while (cursor <= last) {
    months.push({ y: cursor.getFullYear(), m: cursor.getMonth() });
    cursor.setMonth(cursor.getMonth() + 1);
  }
  const counts = Array(months.length).fill(0);
  const labels = months.map(({ y, m }) => monthLabel(new Date(y, m, 1)));
  for (const l of inRange) {
    const d = new Date(l.created_at);
    const idx = months.findIndex(({ y, m }) => d.getFullYear() === y && d.getMonth() === m);
    if (idx !== -1) counts[idx]++;
  }
  return { counts, labels };
}

/** Buckets for the last `days` calendar days, today included: daily up to 31, weekly
 *  beyond. Counts days, not 24-hour spans, so a clock change moves nothing. */
export function trailingBuckets(leads: Lead[], days: number, now = new Date()):
  { counts: number[]; labels: string[] } {
  const dayNumber = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000;
  const first = dayNumber(now) - days + 1;
  const step = days <= 31 ? 1 : 7;
  const counts = Array<number>(Math.ceil(days / step)).fill(0);
  for (const l of leads) {
    const day = dayNumber(new Date(l.created_at)) - first;
    if (day >= 0 && day < days) counts[Math.floor(day / step)]++;
  }
  const labels = counts.map((_, i) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - days + 1 + i * step)
    .toLocaleDateString('en-US', { month: 'short', day: 'numeric' }));
  return { counts, labels };
}

function tallyOutcomes(rows: Lead[]) {
  return {
    open: rows.filter(l => l.status === 'open').length,
    booked: rows.filter(l => l.status === 'booked').length,
    quoted: rows.filter(l => l.status === 'quoted').length,
    serviced: rows.filter(l => l.status === 'serviced').length,
    total: rows.length,
  };
}

/** Per-stage counts among leads created within the selected calendar period,
 *  so the outcome strip matches the headline count and the chart. */
export function outcomesInPeriod(leads: Lead[], range: Range, now = new Date()) {
  return tallyOutcomes(leadsInPeriod(leads, range, now));
}

/** Per-stage counts among leads created within an explicit [start, end]. */
export function outcomesInRange(leads: Lead[], startISO: string, endISO: string) {
  return tallyOutcomes(leadsInRange(leads, startISO, endISO));
}

/**
 * Lead-quality stats. `avg` is null and `hot` is empty when NOTHING is scored:
 * an unscored book of leads is not a book of zero-quality leads, and an empty
 * hot list means "no scores exist" rather than "nothing is hot". `scoredCount`
 * is what lets the card tell those two apart and say so.
 *
 * `hot` is the top 5 by score among leads that are not 'serviced'. It used to
 * also require !contacted, but the AI texts every lead the moment it arrives,
 * so that gate hid exactly the live conversations the owner should be calling.
 * `score` here is the LIVE score (client_lead_scores, migration 0020) once the
 * page has merged it in, so a lead that just texted back climbs this list.
 * Ties go to the newer lead, so the order is stable across renders.
 */
export function scoreStats(leads: Lead[]): {
  avg: number | null; hot: Lead[]; scoredCount: number;
} {
  const scored = leads.filter(l => l.score != null);
  // avg spans ALL scored leads (portfolio quality); hot is the action queue.
  const avg = scored.length ? Math.round(scored.reduce((a, l) => a + l.score!, 0) / scored.length) : null;
  const hot = scored.filter(l => l.status !== 'serviced')
    .sort((a, b) => b.score! - a.score! || b.created_at.localeCompare(a.created_at))
    .slice(0, 5);
  return { avg, hot, scoredCount: scored.length };
}
