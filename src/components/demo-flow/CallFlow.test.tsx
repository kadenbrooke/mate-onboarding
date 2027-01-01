import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), prefetch: vi.fn() }), usePathname: () => '/demo' }));

import { POLL_MAX } from '@/lib/demo-flow/steps';
import { CallFlow } from './CallFlow';

const net = vi.fn();
const reply = (status: number, body: unknown = {}) => async () => new Response(JSON.stringify(body), { status });
const waiting = { status: 'ready', businessName: 'Smith Plumbing', color: null, sent: false, text: null };
const after = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => {
  vi.useFakeTimers();
  net.mockReset();
  vi.stubGlobal('fetch', net);
  sessionStorage.setItem('demo-flow', JSON.stringify({
    run: 'r1', sessionId: 's1', demoNumber: '+18015550100', businessName: 'Smith Plumbing', color: null, shownAt: Date.now(),
  }));
  window.history.replaceState({ demoRun: 'r1' }, '', '/demo'); // as after a refresh
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); sessionStorage.clear(); });

describe('waiting for the text', () => {
  it('backs off on 429, doubling each time, then picks up where it was', async () => {
    net.mockImplementation(reply(429));
    render(<CallFlow />);
    await after(0);
    expect(net).toHaveBeenCalledTimes(1);
    await after(5_900); expect(net).toHaveBeenCalledTimes(1);
    await after(200); expect(net).toHaveBeenCalledTimes(2);   // 6s
    await after(11_800); expect(net).toHaveBeenCalledTimes(2);
    // Coming back to the tab does not cut the wait short.
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(net).toHaveBeenCalledTimes(2);
    net.mockImplementation(reply(200, { ...waiting, sent: true, text: 'Sorry we missed you!' }));
    await after(400); expect(net).toHaveBeenCalledTimes(3);   // 12s
    expect(screen.getByText('Sorry we missed you!')).toBeInTheDocument();
    await after(600_000); expect(net).toHaveBeenCalledTimes(3);
  });

  it('stops for good at the poll limit, even if every answer is 429', async () => {
    net.mockImplementation(reply(429));
    render(<CallFlow />);
    await after(3 * 60 * 60_000);
    expect(net).toHaveBeenCalledTimes(POLL_MAX);
  });

  it('says "Check your phone" when the text is one it may not read', async () => {
    net.mockImplementation(reply(200, { ...waiting, sent: true }));
    render(<CallFlow />);
    await after(100);
    expect(screen.getByText('Check your phone')).toBeInTheDocument();
    expect(screen.getByText('Next')).toBeInTheDocument();
    await after(120_000);
    expect(screen.queryByText('Sample')).toBeNull();
  });

  it('returns to the form for an id that is unknown or expired', async () => {
    net.mockImplementation(reply(404));
    render(<CallFlow />);
    await after(100);
    expect(screen.getByLabelText('Website')).toBeInTheDocument();
  });

  it('never loads anything from the prospect\'s own site', async () => {
    net.mockImplementation(reply(200, { ...waiting, color: '#1f6feb', logoUrl: 'https://smith.example/logo.png' }));
    const { container } = render(<CallFlow />);
    await after(100);
    expect(container.innerHTML).not.toContain('smith.example');
    expect(screen.getAllByText('S')).toHaveLength(2);
  });
});
