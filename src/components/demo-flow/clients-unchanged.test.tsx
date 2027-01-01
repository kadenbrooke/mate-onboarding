import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CrewRoster } from '@/components/dash/ops/CrewRoster';
import { AgentActivity } from '@/components/dash/ops/AgentActivity';
import { FollowUpZone } from '@/components/dash/followup/FollowUpZone';
import { DashboardView } from '@/components/dash/DashboardView';
import { DashEditingProvider } from '@/lib/dashEditing';
import { FLOW_AGENTS, FLOW_AGENT_NAMES } from '@/lib/demo-flow/names';
import { zoneLocks } from '@/lib/dash/locks';
import { CREW_AGENTS } from '@/lib/metrics/crew';

describe('demo agent names', () => {
  it('leave a real client\'s crew card on its own labels', () => {
    render(<CrewRoster capabilities={[]} />);
    for (const a of CREW_AGENTS) expect(screen.getByText(a.label)).toBeInTheDocument();
  });

  it('replace the labels only where the demo passes them', () => {
    render(<CrewRoster capabilities={[]} names={{ [CREW_AGENTS[0].key]: 'Renamed Agent' }} />);
    expect(screen.getByText('Renamed Agent')).toBeInTheDocument();
    expect(screen.queryByText(CREW_AGENTS[0].label)).toBeNull();
    expect(screen.getByText(CREW_AGENTS[1].label)).toBeInTheDocument();
  });

  it('and the line under the name stay the client\'s own; the demo\'s says both halves of the job', () => {
    const live = [{ key: 'reputation_builder', label: 'x', status: 'live' }] as never;
    const { unmount } = render(<CrewRoster capabilities={live} />);
    expect(screen.getByText('turns happy jobs into reviews')).toBeInTheDocument();
    unmount();
    dashboard(true);
    expect(FLOW_AGENT_NAMES.reputation_builder).toBe('Ask For Reviews And Referrals');
    expect(screen.getAllByText('turns happy jobs into reviews and referrals').length).toBeGreaterThan(0);
  });

  const events = (['first_responder', 'cultivator', 'reactivator', 'reputation'] as const)
    .map((agent, i) => ({ id: String(i), agent, kind: 'x', message: '', created_at: new Date().toISOString() }));
  const labels = () => screen.getAllByTestId(/^agent-bar-/).map(row => row.firstElementChild as HTMLElement);

  it('leave a real client\'s activity card as it was, words and widths', () => {
    render(<AgentActivity events={events} />);
    expect(labels().map(x => x.textContent)).toEqual(['Lead Response', 'Follow-Up', 'Win-Back', 'Reviews']);
    for (const x of labels()) expect(x.style.width).toBe('92px');
  });

  it('leave a real client\'s follow-up card as it was', () => {
    render(<FollowUpZone reactivation={null} wins={[]} />);
    expect(screen.getByText('FOLLOW-UP ENGINE')).toBeInTheDocument();
    expect(screen.getByText('Follow-up engine')).toBeInTheDocument();
  });

  const dashboard = (isDemo?: boolean) => render(
    <DashEditingProvider>
      <DashboardView
        session={{ id: 's1', mate_name: 'Bramblecrest' }} leads={[]} isDemo={isDemo} glance={{ activeAgents: 1, reviewsCollected: 0 }}
        locks={zoneLocks({ sessionId: 's1', collected: { google_connected: true }, agentEnabled: true, operatorPhone: '+18015550100', adsPresent: true, moneyPresent: true })}
        data={{
          events, appointments: [], wins: [], reputation: null, reviews: [], capabilities: [], incidents: [], weekActionCount: 0, missedCallCount: 0, ads: null, money: null,
          reactivation: { pool_size: 9, contacted: 8, replied: 3, rebooked: 1, recovered_cents: 100, dormancy_3_6mo: 1, dormancy_6_12mo: 1, dormancy_1_2yr: 1, dormancy_2yr_plus: 1 },
        }}
      />
    </DashEditingProvider>,
  ).container;

  it('are nowhere on a real client\'s dashboard', () => {
    const page = dashboard().textContent!;
    for (const a of FLOW_AGENTS) expect(page).not.toContain(a.name);
    expect(page).not.toMatch(/reviews and referrals/i);
    expect(page).toContain('Follow-up engine');
    expect(page).toContain('Lead Response');
  });

  it('are on the demo\'s activity and follow-up cards, with room to be read', () => {
    dashboard(true);
    expect(new Set(labels().map(x => x.textContent))).toEqual(new Set([FLOW_AGENT_NAMES.first_responder, FLOW_AGENT_NAMES.cultivator, FLOW_AGENT_NAMES.reactivator, FLOW_AGENT_NAMES.reputation_builder]));
    for (const x of labels()) expect(parseInt(x.style.width)).toBeGreaterThan(92);
    expect(screen.getByRole('heading', { name: FLOW_AGENT_NAMES.reactivator })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Follow-up engine' })).toBeNull();
  });
});
