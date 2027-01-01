import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DashboardView } from './DashboardView';
import { DashEditingProvider } from '@/lib/dashEditing';
import { zoneLocks } from '@/lib/dash/locks';
import { DEMO_SESSION_ID } from '@/lib/portal/demo';
import { trailingBuckets, type Lead } from '@/lib/metrics/leads';
import { recoveredDailySeries } from '@/lib/metrics/recovered';
import type { MoneyTotals } from '@/lib/metrics/money';

vi.hoisted(() => { process.env.TZ = 'America/Denver'; }); // where the sample business is

// The demo's sample data is rebuilt around "now": one lead a day, and the newest ten days
// are not finished jobs yet. Viewed just after midnight on New Year's Day.
const NOW = new Date(2027, 0, 1, 0, 30);
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000 - 3_600_000).toISOString();
const leads = Array.from({ length: 70 }, (_, d) => ({
  id: `lead-${d}`, name: 'Sample Person', source: 'call', status: d < 10 ? 'booked' : 'serviced',
  quote_cents: 10_000, created_at: daysAgo(d), status_updated_at: daysAgo(d),
}) as unknown as Lead);
const reviews = [3, 20, 50].map(d => ({ id: `r${d}`, rating: 5, author: null, created_at: daysAgo(d) }));

const appointments = [-30, -12, -1, 0, 3, 40].map(d => ({
  id: `a${d}`, customer_name: 'Sample Person', service: 'Ants', price_cents: 10_000, starts_at: new Date(2027, 0, 1 + d, 9).toISOString(),
}));
const events = Array.from({ length: 60 }, (_, i) => ({ id: `e${i}`, agent: 'reactivator' as const, kind: 'outreach', message: `Texted ${i}`, created_at: daysAgo(i / 3) }));
const money = { revenue_cents: 500_00, expenses_cents: 200_00, profit_cents: 300_00, collected_cents: 0, ar_cents: 0, invoices_outstanding: 0, period: '2026-12', period_start: '2026-12-01', period_end: '2026-12-31', date_pulled: '2027-01-01' } as unknown as MoneyTotals;

const ads = { spend_cents: 100, leads: 1, cpl_cents: 100, impressions: 1, clicks: 1, platforms: [],
  campaigns: [{ platform: 'meta' as const, campaign_id: 'c1', campaign_name: 'Sample campaign', spend_cents: 100, leads: 1, cpl_cents: 100, impressions: 1, clicks: 1, date_pulled: '2027-01-01' }], date_pulled: '2027-01-01' };

const show = (isDemo: boolean, id = isDemo ? DEMO_SESSION_ID : 's1') => render(
  <DashEditingProvider>
    <DashboardView
      session={{ id, mate_name: 'Bramblecrest' }} leads={leads} isDemo={isDemo} glance={{ activeAgents: 5, reviewsCollected: 3 }}
      locks={zoneLocks({ sessionId: 's1', collected: { google_connected: true }, agentEnabled: true, operatorPhone: '+18015550100', adsPresent: true, moneyPresent: true })}
      data={{ events, appointments, wins: [], reactivation: null, reputation: null, reviews, capabilities: [], incidents: [], weekActionCount: 0, missedCallCount: 0, ads, money }}
    />
  </DashEditingProvider>,
);
const tile = (label: string) => screen.getAllByText(label)[0].parentElement!.parentElement!.textContent;

describe('the first minutes of a month', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    vi.stubGlobal('requestAnimationFrame', undefined); // count-ups land at once
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('show the demo\'s last 30 days, and say so', () => {
    show(true);
    expect(screen.getAllByText('Last 30 days').length).toBeGreaterThan(0);
    expect(screen.queryByText('January')).toBeNull();
    expect(tile('NEW LEADS')).toBe('NEW LEADS29-3%');
    expect(tile('JOBS COMPLETED')).toBe('JOBS COMPLETED19-37%');
    expect(tile('REVIEWS COLLECTED')).toBe('REVIEWS COLLECTED2');
  });

  it('show on the demo\'s Recovered card what those 30 days brought in, not a falling week', () => {
    show(true);
    for (const chip of screen.getAllByTestId('recovered-delta')) expect(chip).toHaveTextContent(/^\$1,900 in 30 days$/);
  });

  // Half an hour into the day, today has no lead yet.
  it('leave no chip of the demo\'s Leads card at zero', () => {
    show(true);
    for (const [chip, n, caption] of [['WEEK', 6, 'last 7 days'], ['MONTH', 29, 'last 30 days'], ['YEAR', 70, 'last 12 months']] as const) {
      fireEvent.click(screen.getAllByRole('button', { name: chip })[0]);
      expect(screen.getAllByText(caption)[0].previousElementSibling).toHaveTextContent(new RegExp(`^${n}$`));
    }
  });

  it('show on the demo\'s calendar the weeks around today', () => {
    show(true);
    // Nov 30 to Jan 10: the visits of Dec 2, 20, 31, Jan 1 and 4, not the one in February.
    expect(screen.getAllByText('NOV 30 TO JAN 10 · 5 booked').length).toBeGreaterThan(0);
    expect(screen.getAllByTestId('day-cell-1-1')[0]).toHaveTextContent('Jan 1');
    expect(screen.getAllByTestId('appt-dot-12-31-0').length).toBeGreaterThan(0);
  });

  it('name the month on the demo\'s revenue card, and count all its activity but the strip\'s 50', () => {
    show(true);
    expect(screen.getAllByText(/^REVENUE · DECEMBER 2026$/).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('img', { name: /^Collected in December 2026 / }).length).toBeGreaterThan(0);
    expect(screen.queryByText(/REVENUE · THIS MONTH/)).toBeNull();
    expect(screen.getAllByTestId('agent-bar-reactivator')[0].lastElementChild).toHaveTextContent(/^60$/);
    expect(screen.queryByText('Texted 55')).toBeNull();
  });

  it.each([['a client', false], ['any other demo session', true]])('change nothing for %s: this month so far, and this week against the last', (_who, isDemo) => {
    show(isDemo, 's1');
    expect(screen.getAllByText('January').length).toBeGreaterThan(0);
    expect(screen.queryByText('Last 30 days')).toBeNull();
    expect(tile('NEW LEADS')).toMatch(/^NEW LEADS0/);
    expect(tile('REVIEWS COLLECTED')).toBe('REVIEWS COLLECTED3');
    expect(screen.getAllByText('JANUARY 2027 · 2 booked').length).toBeGreaterThan(0);
    expect(screen.getAllByText('this week').length).toBeGreaterThan(0);
    expect(screen.getAllByText(/^REVENUE · THIS MONTH$/).length).toBeGreaterThan(0);
    for (const chip of screen.getAllByTestId('recovered-delta')) expect(chip).toHaveTextContent(/^\$400$/);
  });
});

// 7:30 pm on December 31 in Utah. The sample data is stamped with the UTC day, January 1.
describe('New Year\'s Eve in the evening', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime('2027-01-01T02:30:00Z'); });
  afterEach(() => { vi.useRealTimers(); });

  it('is not "updated" tomorrow on the demo\'s revenue and ad cards', () => {
    show(true);
    expect(screen.queryByText(/updated 2027-01-01/)).toBeNull();
    expect(screen.getAllByText(/QuickBooks · updated 2026-12-31$/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/^Last 30 days · updated 2026-12-31$/).length).toBeGreaterThan(0);
  });

  it.each([['a client', false], ['any other demo session', true]])('leaves the dates of %s alone', (_who, isDemo) => {
    show(isDemo, 's1');
    expect(screen.getAllByText(/updated 2027-01-01$/).length).toBeGreaterThan(1);
    expect(screen.queryByText(/updated 2026-12-31/)).toBeNull();
  });
});

describe('the calendar on a phone', () => {
  // Real Chrome measures the width; here, the rule that decides it.
  const columns = (day: string) => screen.getAllByTestId(day).map(c => c.parentElement!.style.gridTemplateColumns);

  it('may shrink its columns to fit on the demo', () => {
    show(true);
    const today = new Date();
    for (const c of columns(`day-cell-${today.getMonth() + 1}-${today.getDate()}`)) expect(c).toBe('repeat(7, minmax(0, 1fr))');
  });

  it('is laid out as before for a client', () => {
    show(false);
    for (const c of columns(`day-cell-${new Date().getDate()}`)) expect(c).toBe('repeat(7, 1fr)');
  });
});

describe('the Pipeline tab on a phone', () => {
  const open = (isDemo: boolean) => {
    show(isDemo);
    fireEvent.click(within(document.querySelector('.dash-nav') as HTMLElement).getByText('Pipeline'));
    const tab = screen.getByTestId('view-leads');
    return { columns: (tab.firstElementChild as HTMLElement).style.gridTemplateColumns, chip: within(tab).getByRole('button', { name: 'WEEK' }).getAttribute('style') };
  };

  it('holds its cards to the screen on the demo', () => {
    expect(open(true).columns).toBe('minmax(0, 1fr)');
  });

  it('is laid out as before for a client', () => {
    const { columns, chip } = open(false);
    expect(columns).toBe('');
    expect(chip).toContain('padding: 5px 10px');
  });
});

// Clocks went forward on Sunday March 14, so the day before this Monday had 23 hours.
describe('the demo the day after a clock change', () => {
  const zone = process.env.TZ;
  beforeEach(() => {
    process.env.TZ = 'America/Denver';
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime('2027-03-15T18:00:00Z');
  });
  afterEach(() => {
    vi.useRealTimers();
    if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone;
  });
  const at = (day: number) => ({ status: 'serviced', quote_cents: 100, created_at: new Date(2027, 2, day, 12).toISOString() }) as unknown as Lead;

  it('draws all seven days of the Leads card, each lead on its own', () => {
    expect(new Date().getTimezoneOffset()).toBe(360); // the zone took
    const { counts, labels } = trailingBuckets([at(8), at(9), at(13), at(14), at(14), at(15)], 7);
    expect(labels).toEqual(['Mar 9', 'Mar 10', 'Mar 11', 'Mar 12', 'Mar 13', 'Mar 14', 'Mar 15']);
    expect(counts).toEqual([1, 0, 0, 0, 1, 2, 1]);
  });

  it('draws them on the card itself', () => {
    show(true);
    const bars = screen.getAllByTestId('trend-bars')[0];
    expect([...bars.querySelectorAll('[data-testid^="trend-bar-"]')].map(b => b.getAttribute('data-testid')))
      .toEqual([9, 10, 11, 12, 13, 14, 15].map(d => `trend-bar-Mar ${d}`));
  });

  it('dates every point of the Recovered chart once, March 14 included', () => {
    const points = recoveredDailySeries([at(13), at(14), at(14), at(15)], 30, new Date(), true);
    const days = points.map(p => new Date(p.date).toDateString());
    expect(new Set(days).size).toBe(30);
    expect(days.slice(-3)).toEqual(['Sat Mar 13 2027', 'Sun Mar 14 2027', 'Mon Mar 15 2027']);
    expect(points.slice(-4).map(p => p.cents)).toEqual([0, 100, 300, 400]);
  });
});
