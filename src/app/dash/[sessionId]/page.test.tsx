import { describe, expect, it, vi } from 'vitest';
import { readTenancy } from '@/lib/supabase/tenancy';
import { DEMO_CREW_CAPABILITIES } from '@/lib/portal/demo';
import { DEMO_CONTACT_CAPABILITIES, DEMO_SESSION_ROW } from '@/test/fakeSupabase';

const { accessMock, serviceMock, controlServiceMock, dashboardProps } = vi.hoisted(() => ({
  accessMock: vi.fn(),
  serviceMock: vi.fn(),
  controlServiceMock: vi.fn(),
  dashboardProps: { value: null as Record<string, unknown> | null },
}));

const limits: number[] = [];
function query(data: unknown = [], count: number | null = 0) {
  const result = { data, count, error: null };
  const chain: Record<string, unknown> = {
    select: () => chain,
    eq: () => chain,
    order: () => chain,
    limit: (n: number) => { limits.push(n); return chain; },
    is: () => chain,
    gte: () => chain,
    maybeSingle: async () => result,
    single: async () => result,
    then: (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve),
  };
  return chain;
}

vi.mock('@/lib/portal/dash-gate', () => ({ requireDashAccess: accessMock }));
vi.mock('@/lib/supabase/service', () => {
  return { createServiceClient: serviceMock, createControlServiceClient: controlServiceMock };
});
vi.mock('@/components/dash/DashboardView', () => ({
  DashboardView: (props: Record<string, unknown>) => {
    dashboardProps.value = props;
    return null;
  },
}));
vi.mock('@/lib/metrics/revenue', () => ({
  fetchMetaSpend30dCents: vi.fn(async () => null),
  fetchRevenueBySource: vi.fn(async () => [{
    source: 'self_sourced', leads: 1, won: 1, lost: 0, job_value_cents: 100000,
    collected_cents: 50000, collected_in_window_cents: 50000, collected_30d_cents: 0,
    partner_collected_in_window_cents: 50000,
  }]),
  summarizeReturn: vi.fn(() => ({
    rows: [{ source: 'self_sourced', owner: 'partner', leads: 1, won: 1, lost: 0, job_value_cents: 100000,
      collected_cents: 50000, collected_in_window_cents: 50000, collected_30d_cents: 0,
      partner_collected_in_window_cents: 50000, winRate: 100 }],
    totals: { leads: 1, won: 1, lost: 0, jobValueCents: 100000, collectedCents: 50000 },
    hasOutcomes: true,
    partner: { collectedCents: 50000, shareBps: 1500, shareCents: 7500, sources: ['self_sourced'] },
    meta: { spend30dCents: null, collected30dCents: 0, collectedCents: 0, returnPerDollar: null },
  })),
}));
vi.mock('@/lib/metrics/money', () => ({ fetchMoneyTotals: vi.fn(async () => null) }));
vi.mock('@/lib/metrics/crew', () => ({ activeAgentCount: vi.fn(() => 0) }));
vi.mock('@/lib/metrics/ads', () => ({ adTotals: vi.fn(() => null) }));
vi.mock('@/lib/dash/locks', () => ({ zoneLocks: vi.fn(() => ({})) }));
vi.mock('@/lib/dash/gate', () => ({ gateLockedZoneData: vi.fn((data: unknown) => data) }));
vi.mock('@/lib/leads/liveScores', () => ({
  fetchLiveScores: vi.fn(async () => []),
  mergeLiveScores: vi.fn((leads: unknown[]) => leads),
}));
vi.mock('next/navigation', () => ({ notFound: vi.fn(() => { throw new Error('NEXT_NOT_FOUND'); }) }));

import DashPage from './page';

const session = {
  id: 'fake-session', mate_name: 'Practice Mate', contact_id: 'fake-contact', collected: {},
  agent_enabled: false, operator_phone: null, created_at: '2026-01-01T00:00:00Z',
};

const dataClient = {
  from: (table: string) => table === 'onboarding_sessions'
    ? query(session)
    : table === 'client_capabilities'
      ? query([])
      : query([]),
};

const controlClient = {
  from: (table: string) => table === 'contacts'
    ? query({ monthly_retainer: 2500 })
    : query([]),
};

serviceMock.mockReturnValue(dataClient);
controlServiceMock.mockReturnValue(controlClient);

async function renderPage(access: 'member' | 'demo' | 'internal', flow?: string) {
  accessMock.mockResolvedValue(access);
  dashboardProps.value = null;
  const element = await DashPage({
    params: Promise.resolve({ sessionId: 'fake-session' }),
    ...(flow === undefined ? {} : { searchParams: Promise.resolve({ flow }) }),
  }) as unknown as {
    props: Record<string, unknown>;
  };
  return element.props;
}

describe('dash page partner payload gate', () => {
  it.each(['member', 'demo'] as const)('strips partner row fields for %s access', async access => {
    const props = await renderPage(access);
    const returns = props.returns as { partner: unknown; rows: Array<Record<string, unknown>> };
    expect(returns.partner).toBeNull();
    expect(returns.rows[0]).not.toHaveProperty('owner');
    expect(returns.rows[0]).not.toHaveProperty('partner_collected_in_window_cents');
  });

  it('keeps the partner payload for internal access', async () => {
    const props = await renderPage('internal');
    const returns = props.returns as { partner: { shareCents: number }; rows: Array<Record<string, unknown>> };
    expect(returns.partner.shareCents).toBe(7500);
    expect(returns.rows[0]).toMatchObject({ owner: 'partner', partner_collected_in_window_cents: 50000 });
  });
});

describe('dash page opened from the sales demo (?flow=1)', () => {
  it.each(['member', 'internal'] as const)('changes nothing about a real client\'s dashboard for %s access', async access => {
    const plain = await renderPage(access);
    const withFlow = await renderPage(access, '1');
    expect(withFlow).toMatchObject({ isDemo: false, flowFocus: false });
    // `now` is the render clock.
    expect({ ...withFlow, now: 0 }).toEqual({ ...plain, now: 0 });
  });

  it('highlights the money view on the public demo only when asked', async () => {
    Object.assign(session, { is_demo: true });
    try {
      expect(await renderPage('demo', '1')).toMatchObject({ isDemo: true, flowFocus: true });
      expect(await renderPage('demo')).toMatchObject({ isDemo: true, flowFocus: false });
    } finally {
      Object.assign(session, { is_demo: false });
    }
  });
});

describe('the public demo, whose session row is linked to our own company in the CRM', () => {
  const load = async (sessionId: string, row: Record<string, unknown>) => {
    const read: string[] = [];
    serviceMock.mockReturnValueOnce({ from: (table: string) => {
      read.push(table);
      return query(table === 'onboarding_sessions' ? row : table === 'client_capabilities' ? DEMO_CONTACT_CAPABILITIES : []);
    } });
    accessMock.mockResolvedValue('demo');
    controlServiceMock.mockClear();
    const { props } = await DashPage({ params: Promise.resolve({ sessionId }) }) as unknown as {
      props: { data: { capabilities: { key: string; label: string; status: string }[] }; session: Record<string, unknown> };
    };
    return { props, read };
  };

  it.each(['demo', DEMO_SESSION_ROW.id])('has all five agents live at /dash/%s and never reads that contact', async id => {
    const { activeAgentCount } = await vi.importActual<typeof import('@/lib/metrics/crew')>('@/lib/metrics/crew');
    const { props, read } = await load(id, DEMO_SESSION_ROW);
    expect(props.data.capabilities).toEqual(DEMO_CREW_CAPABILITIES);
    expect(activeAgentCount(props.data.capabilities)).toBe(5);
    expect(props.session.monthlyRetainerCents).toBeNull();
    expect(read).not.toContain('client_capabilities');
    expect(controlServiceMock).not.toHaveBeenCalled();
  });

  it('loads a month of events for itself alone, not for any other demo session', async () => {
    for (const [id, most] of [[DEMO_SESSION_ROW.id, true], ['fake-session', false]] as const) {
      limits.length = 0;
      await load(id, { ...DEMO_SESSION_ROW, id });
      expect(limits.includes(700)).toBe(most);
    }
  });

  it('leaves a client\'s own capability rows and retainer in charge', async () => {
    const { props } = await load('fake-session', { ...DEMO_SESSION_ROW, id: 'fake-session', is_demo: false });
    expect(props.data.capabilities).toEqual(DEMO_CONTACT_CAPABILITIES.map(c => ({ key: c.capability_key, label: c.label, status: c.status })));
    expect(props.session.monthlyRetainerCents).toBe(250000);
  });
});

describe('dash page CRM reads', () => {
  it.each(['shared', 'dedicated'] as const)('reads monthly_retainer from the control project in %s mode', async mode => {
    // The page receives a data client and a control client separately. In
    // shared mode they point at the same Supabase project; in dedicated mode
    // only the data client moves. This test keeps the fakes distinct so a
    // contacts query accidentally sent to the J&C project cannot pass.
    const vars = ['NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_DATA_URL', 'SUPABASE_DATA_SECRET_KEY', 'MATE_DATA_SESSION_IDS'];
    const saved = Object.fromEntries(vars.map(name => [name, process.env[name]]));
    try {
      process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://control-project.supabase.co';
      const set = (name: string, value: string | undefined) => {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      };
      set('SUPABASE_DATA_URL', mode === 'dedicated' ? 'https://client-data-project.supabase.co' : undefined);
      set('SUPABASE_DATA_SECRET_KEY', mode === 'dedicated' ? 'data-secret-placeholder' : undefined);
      set('MATE_DATA_SESSION_IDS', mode === 'dedicated' ? '11111111-1111-4111-8111-111111111111' : undefined);

      expect(readTenancy().mode).toBe(mode);
      const props = await renderPage('member');
      expect(props.session).toMatchObject({ monthlyRetainerCents: 250000 });
    } finally {
      for (const name of vars) {
        if (saved[name] === undefined) delete process.env[name];
        else process.env[name] = saved[name];
      }
    }
  });
});
