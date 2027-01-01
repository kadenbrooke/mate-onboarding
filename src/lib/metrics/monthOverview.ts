import { isServiced, revenueAt, type Lead } from './leads';
import type { ClientEvent } from './events';
import { moneyPeriodLabel, type MoneyTotals } from './money';

// ---------------------------------------------------------------------------
// Month Overview banner -- pure math layer. Calendar-month-to-date vs the
// same span of the prior calendar month (not a trailing 30-day window), so
// "this month" reads the way a business owner expects it to.
//
// This is the "CEO glance" zone: the handful of numbers that answer, in the
// time it takes to unlock a phone, "is this thing making me money and
// keeping customers happy." Money in, activity, speed, conversion.
// ---------------------------------------------------------------------------

export type MonthStat = { value: number; pct: number };

export type MonthOverview = {
  monthLabel: string;
  revenueEarned: MonthStat;
  quotedThisMonthCents: number;
  /** Share of engaged leads (booked/quoted/serviced) that reached serviced. */
  serviceRatePct: number;
  jobsCompleted: MonthStat;
  leadsAcquired: MonthStat;
  callsHandled: MonthStat;
  avgResponseSeconds: MonthStat;
};

/** Where the month-revenue tile's number came from, so the card can say. */
export type MonthRevenue = {
  cents: number;
  source: 'quickbooks' | 'pipeline';
  /** Sub-label spelling the source out under the number. */
  sourceLabel: string;
};

/**
 * The client's BUSINESS revenue for the month.
 *
 * QuickBooks is the source of truth when it is connected: it books every job,
 * including the ones that never touched a lead row. The serviced-lead sum is a
 * fallback, and it is labelled as pipeline-derived so nobody reads an
 * agent-attributed subtotal as whole-business revenue.
 *
 * NOT the same number as the hero Recovered card, which stays agent-attributed
 * (serviced leads only) because it divides by the monthly retainer to show ROI.
 * The QBO figure carries its own period label rather than being asserted as
 * "this month", so a stale snapshot reads as stale instead of as current.
 */
export function monthRevenue(overview: MonthOverview, money: MoneyTotals | null): MonthRevenue {
  if (money) {
    return {
      cents: money.revenue_cents,
      source: 'quickbooks',
      sourceLabel: `from QuickBooks · ${moneyPeriodLabel(money)}`,
    };
  }
  return {
    cents: overview.revenueEarned.value,
    source: 'pipeline',
    sourceLabel: 'from jobs marked serviced · connect QuickBooks for full revenue',
  };
}

function monthBounds(now: Date) {
  const start = new Date(now.getFullYear(), now.getMonth(), 1);
  const prevStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  // Same elapsed span of the prior month, not the whole month: comparing
  // 12 days of August against all 31 days of July made every early-month
  // trend pill read deeply negative regardless of how the month was going.
  const prevEnd = new Date(prevStart.getTime() + (now.getTime() - start.getTime()));
  return { start, prevStart, prevEnd };
}

/** The last `days` calendar days, today included (as the Leads card counts them), and
 *  the same span just before. */
function trailingBounds(now: Date, days: number) {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - days + 1);
  return { start, prevStart: new Date(2 * start.getTime() - now.getTime()), prevEnd: start };
}

function inRange(iso: string, start: Date, end: Date): boolean {
  const t = new Date(iso).getTime();
  return t >= start.getTime() && t < end.getTime();
}

/** Month-over-month % change. No activity either month reads 0, not NaN. */
function pctChange(cur: number, prev: number): number {
  if (prev === 0) return cur > 0 ? 100 : 0;
  return Math.round(((cur - prev) / prev) * 100);
}

function avgReplySeconds(leads: Lead[]): number {
  const replied = leads.filter(l => l.first_reply_seconds != null);
  return replied.length
    ? Math.round(replied.reduce((a, l) => a + l.first_reply_seconds!, 0) / replied.length)
    : 0;
}

/** How many of these rows fall in the last `days` days. */
export function countTrailing(rows: { created_at: string }[], days: number, now = new Date()): number {
  const { start } = trailingBounds(now, days);
  return rows.filter(r => inRange(r.created_at, start, now)).length;
}

/** `trailingDays` (the public demo only) looks at the last so many days instead of the
 *  calendar month, which starts over near zero on every 1st, and is labelled so. */
export function monthOverview(
  leads: Lead[], events: ClientEvent[], now = new Date(), trailingDays?: number,
): MonthOverview {
  const { start, prevStart, prevEnd } = trailingDays ? trailingBounds(now, trailingDays) : monthBounds(now);
  // Two different clocks, on purpose:
  //   ARRIVAL cohort (created_at)  -- leads acquired, response time, quoted $,
  //                                   service rate: all questions about the
  //                                   leads that came in this month.
  //   REVENUE date (revenueAt)     -- revenue earned, jobs completed: questions
  //                                   about work FINISHED this month, whenever
  //                                   its lead happened to arrive.
  const thisMonth = leads.filter(l => inRange(l.created_at, start, now));
  const prevMonth = leads.filter(l => inRange(l.created_at, prevStart, prevEnd));

  const serviced = leads.filter(isServiced);
  const servicedThisMonth = serviced.filter(l => inRange(revenueAt(l), start, now));
  const servicedPrevMonth = serviced.filter(l => inRange(revenueAt(l), prevStart, prevEnd));
  const revenueEarnedCents = servicedThisMonth.reduce((a, l) => a + (l.quote_cents ?? 0), 0);
  const revenueEarnedPrevCents = servicedPrevMonth.reduce((a, l) => a + (l.quote_cents ?? 0), 0);

  const quotedThisMonthCents = thisMonth.reduce((a, l) => a + (l.quote_cents ?? 0), 0);

  // Cohort conversion: of the leads that ARRIVED this month and got somewhere,
  // how many closed. Both sides must come from the same cohort, so this counts
  // serviced-within-the-arrival-cohort, not the revenue-dated set above.
  // Denominator is every lead that got somewhere (booked/quoted/serviced), not
  // won+lost: 'open' leads have not had their shot yet, so counting them would
  // punish a healthy month with lots of fresh leads.
  const engagedThisMonth = thisMonth.filter(l => l.status !== 'open');
  const serviceRatePct = engagedThisMonth.length
    ? Math.round((thisMonth.filter(isServiced).length / engagedThisMonth.length) * 100)
    : 0;

  const callsThisMonth = events.filter(e => inRange(e.created_at, start, now)).length;
  const callsPrevMonth = events.filter(e => inRange(e.created_at, prevStart, prevEnd)).length;

  const respThisMonth = avgReplySeconds(thisMonth);
  const respPrevMonth = avgReplySeconds(prevMonth);

  return {
    monthLabel: trailingDays ? `Last ${trailingDays} days` : now.toLocaleDateString('en-US', { month: 'long' }),
    revenueEarned: { value: revenueEarnedCents, pct: pctChange(revenueEarnedCents, revenueEarnedPrevCents) },
    quotedThisMonthCents,
    serviceRatePct,
    jobsCompleted: { value: servicedThisMonth.length, pct: pctChange(servicedThisMonth.length, servicedPrevMonth.length) },
    leadsAcquired: { value: thisMonth.length, pct: pctChange(thisMonth.length, prevMonth.length) },
    callsHandled: { value: callsThisMonth, pct: pctChange(callsThisMonth, callsPrevMonth) },
    avgResponseSeconds: { value: respThisMonth, pct: pctChange(respThisMonth, respPrevMonth) },
  };
}
