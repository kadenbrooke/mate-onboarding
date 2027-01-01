// Two prospects in one tab: what the call step and the closing screen may show.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const router = vi.hoisted(() => ({ push: vi.fn(), prefetch: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => window.location.pathname }));

import { loadSession, markEntry } from '@/lib/demo-flow/store';
import { CallFlow } from './CallFlow';
import { Story } from './Story';
import { YourTurn } from './YourTurn';

type Answer = (r: Response) => void;
let builds: Answer[]; let polls: Answer[];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const built = (name: string) => json({ sessionId: `id-${name}`, demoNumber: '+18015550100', businessName: name });
const settle = (f: () => void = () => {}) => act(async () => { f(); await new Promise(r => setTimeout(r, 0)); });

/** A page load or in-app move. `state` is what the browser has on that entry. */
async function open(page: 'call' | 'story' | 'turn', state: unknown = null) {
  cleanup();
  window.history.replaceState(state, '', { call: '/demo', story: '/demo/story', turn: '/demo/your-turn' }[page]);
  render(page === 'call' ? <CallFlow /> : page === 'story' ? <Story /> : <YourTurn />);
  await settle();
}
async function submit(site: string) {
  fireEvent.change(screen.getByLabelText('Website'), { target: { value: site } });
  fireEvent.change(screen.getByLabelText('Mobile'), { target: { value: '8015550111' } });
  await settle(() => fireEvent.click(screen.getByText('Build')));
}
async function run(name: string) { await open('call'); await submit(`${name}.com`); await settle(() => builds.at(-1)!(built(name))); }
const expectBlankForm = () => {
  expect(screen.getByLabelText('Website')).toHaveValue('');
  expect(screen.getByLabelText('Mobile')).toHaveValue('');
  expect(document.body.textContent).not.toMatch(/Alpha/);
};

beforeEach(() => {
  builds = []; polls = []; router.push.mockReset(); sessionStorage.clear();
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('fetch', vi.fn((url: string) => new Promise<Response>(done => {
    if (url === '/api/demo/start') builds.push(done);
    else if (url.startsWith('/api/demo/session/')) polls.push(done);
    else done(new Response('page')); // the story's check before it leaves
  })));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('arriving at /demo', () => {
  it('fresh, in a tab that has seen a prospect, shows a blank form and forgets them', async () => {
    await run('Alpha');
    expect(screen.getAllByText('Alpha').length).toBeGreaterThan(0);
    await open('call');
    expectBlankForm();
    expect(sessionStorage.getItem('demo-flow')).not.toContain('Alpha');
  });

  it('shows a blank form when the entry belongs to an older run', async () => {
    await run('Alpha');
    const old = window.history.state;
    await run('Beta');
    await open('call', old);
    expectBlankForm();
    expect(document.body.textContent).not.toMatch(/Beta/);
  });

  it('after a refresh carries on, under an address that differs from plain /demo', async () => {
    await run('Alpha');
    expect(window.location.hash).toBe('#call');
    await open('call', window.history.state);
    expect(screen.getAllByText('Alpha').length).toBeGreaterThan(0);
  });

  it("with the story's Back carries on; with its step marker starts over", async () => {
    await run('Alpha');
    await open('story');
    await settle(() => fireEvent.click(screen.getByLabelText('Back to your call')));
    expect(router.push).toHaveBeenCalledWith('/demo');
    await open('call');
    expect(screen.getAllByText('Alpha').length).toBeGreaterThan(0);

    await open('story');
    await settle(() => fireEvent.click(screen.getByLabelText(/Step 1 of 4/)));
    await open('call');
    expectBlankForm();
  });

  it("with the closing screen's start-again shows a blank form", async () => {
    await run('Alpha');
    await open('turn');
    await settle(() => fireEvent.click(screen.getByLabelText('Start a new demo')));
    await open('call');
    expectBlankForm();
  });
});

describe('late answers', () => {
  it('a build that ends after Restart is neither saved nor shown', async () => {
    await open('call');
    await submit('alpha.com');
    await open('turn'); // skipped ahead while it was building
    await settle(() => fireEvent.click(screen.getByLabelText('Start a new demo')));
    await open('call');
    await settle(() => builds[0](built('Alpha')));
    expectBlankForm();
    expect(loadSession()).toBeNull();
  });

  it('a build that ends, or fails, during the next one does not touch it', async () => {
    for (const late of [built('Alpha'), json({ error: 'x' }, 500)]) {
      builds = [];
      await open('call'); await submit('alpha.com');
      await open('call'); await submit('beta.com');
      await settle(() => builds[0](late));
      expect(screen.getByRole('heading')).toHaveTextContent('beta.com');
      await settle(() => builds[1](built('Beta')));
      expect(loadSession()?.businessName).toBe('Beta');
      expect(document.body.textContent).not.toMatch(/Alpha/);
    }
  });

  it('a build that ends after a skip, in the same run, still names the closing screen', async () => {
    await open('call'); await submit('alpha.com');
    await open('turn');
    await settle(() => builds[0](built('Alpha')));
    await open('turn');
    expect(screen.getByRole('heading')).toHaveTextContent('Now Alpha');
  });

  it('a poll that ends after a new run began is neither saved nor shown', async () => {
    await run('Alpha');
    await settle(() => fireEvent.click(screen.getByLabelText('Start again with another business')));
    expectBlankForm();
    await settle(() => polls[0](json({ status: 'texted', businessName: 'Alpha', color: null, sent: true, text: 'Alpha here' })));
    expectBlankForm();
    expect(loadSession()).toBeNull();
  });
});

describe('the closing screen', () => {
  it("names this run's business, and never an earlier one's", async () => {
    await run('Alpha');
    await open('turn');
    expect(screen.getByRole('heading')).toHaveTextContent('Now Alpha');
    await open('call'); // next prospect, who skips the call
    await open('turn');
    expect(screen.getByRole('heading')).toHaveTextContent('Now yours');
    await run('Beta');
    await open('turn');
    expect(screen.getByRole('heading')).toHaveTextContent('Now Beta');
  });

  it('knows the run in a new document only from its own history entry', async () => {
    await run('Alpha');
    markEntry('/demo/your-turn');
    const mine = window.history.state;
    cleanup();
    vi.resetModules();
    const fresh = await import('@/lib/demo-flow/store');
    window.history.replaceState(null, '', '/demo/your-turn');
    expect(fresh.loadSession()).toBeNull(); // typed address
    window.history.replaceState(mine, '', '/demo/your-turn');
    expect(fresh.loadSession()?.businessName).toBe('Alpha'); // refresh
  });
});
