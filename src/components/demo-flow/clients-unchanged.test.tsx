import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CrewRoster } from '@/components/dash/ops/CrewRoster';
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
});
