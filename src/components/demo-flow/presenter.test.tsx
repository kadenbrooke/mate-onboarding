// What the presenter can run into in the room: no signal, jumping about, turning
// the phone, the next prospect. It must never strand him or show a wrong number.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const router = vi.hoisted(() => ({ push: vi.fn(), prefetch: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => router, usePathname: () => window.location.pathname, useSearchParams: () => new URLSearchParams(window.location.search),
}));

import { DashEditingProvider } from '@/lib/dashEditing';
import { FLOW_AGENT_NAMES as NAME } from '@/lib/demo-flow/names';
import { CallFlow } from './CallFlow';
import { DashFlowChrome } from './DashFlowChrome';
import { MONEY_CARD_ID, MoneySpotlight } from './MoneySpotlight';
import { handOff } from './motion';
import { Story } from './Story';
import { YourTurn } from './YourTurn';

const net = vi.fn();
const offline = async () => { throw new TypeError('Failed to fetch'); };
const tick = (f: () => void = () => {}, ms = 0) => act(async () => { f(); await vi.advanceTimersByTimeAsync(ms); });
const at = (url: string, state: unknown = null) => { cleanup(); window.history.replaceState(state, '', url); };
const story = async (scene: number) => { at(`/demo/story#${scene}`); render(<Story />); await tick(); };
const press = (name: string | RegExp) => tick(() => { fireEvent.click(screen.getByRole('button', { name })); });
const scene = () => screen.getByRole('main').dataset.scene;
const held = () => [...document.querySelectorAll('[data-was]')].map(e => e.textContent);
/** jsdom has no animations; with this the scenes play, on the test's clock. */
const withMotion = () => { Element.prototype.animate = vi.fn(() => ({ cancel() {}, finish() {}, onfinish: null }) as unknown as Animation); };

beforeEach(() => {
  vi.useFakeTimers();
  sessionStorage.clear();
  router.push.mockReset();
  net.mockReset().mockImplementation(async () => new Response('page'));
  vi.stubGlobal('fetch', net);
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
});
afterEach(() => {
  cleanup(); handOff(null); vi.useRealTimers(); vi.unstubAllGlobals();
  delete (Element.prototype as Partial<Element>).animate; document.body.innerHTML = '';
});

const SESSION = { run: 'r1', sessionId: 's1', demoNumber: '+18015550100', businessName: 'Smith Plumbing', color: null };
/** The call step after a refresh, for a prospect whose number is on screen. */
const call = async (more: object = {}, state: object = { demoRun: 'r1' }) => {
  sessionStorage.setItem('demo-flow', JSON.stringify({ ...SESSION, shownAt: Date.now(), ...more }));
  at('/demo', state);
  render(<CallFlow />);
  await tick();
};

describe('browser Back and Forward', () => {
  it("leaves the router's own notes on the history entry", async () => {
    at('/demo', { __NA: true, tree: 'x' });
    render(<CallFlow />);
    await tick();
    expect(window.history.state).toMatchObject({ __NA: true, tree: 'x', demoRun: expect.any(String) });
    await call({}, { demoRun: 'r1', __NA: true });
    expect(window.location.hash).toBe('#call');
    expect(window.history.state).toMatchObject({ __NA: true, demoRun: 'r1' });
  });

  it("an older prospect's entry is a blank form, and the current one is still there on Forward", async () => {
    await call({}, { demoRun: 'older' });
    expect(screen.getByLabelText('Website')).toHaveValue('');
    expect(document.body.textContent).not.toMatch(/Smith/);
    expect(sessionStorage.getItem('demo-flow')).toMatch(/Smith Plumbing/);
    at('/demo/your-turn', { demoRun: 'r1' });
    render(<YourTurn />);
    await tick();
    expect(screen.getByRole('heading')).toHaveTextContent('Now Smith Plumbing');
  });
});

describe('no connection', () => {
  beforeEach(() => { net.mockImplementation(offline); });
  const staysPut = () => { expect(router.push).not.toHaveBeenCalled(); expect(screen.queryByText('Start with')).toBeNull(); expect(screen.getByText(/No internet/)).toBeInTheDocument(); };

  it("the story's Back stays in the story and says why", async () => {
    await story(1);
    await press('Back to your call');
    staysPut();
    expect(scene()).toBe('1');
  });

  it('Skip on the call step opens the story in place, and its Back is the call again', async () => {
    await call();
    await press(/Skip the call/);
    expect(router.push).not.toHaveBeenCalled();
    expect(scene()).toBe('1');
    await press('Back to your call');
    expect(screen.getAllByText('Smith Plumbing').length).toBeGreaterThan(0);
  });

  it("the dashboard's Next opens the closing screen in place, and its Back stays", async () => {
    at('/dash/demo?flow=1');
    render(<DashEditingProvider><DashFlowChrome /></DashEditingProvider>);
    await press('Back to the story');
    staysPut();
    await press('Next: your turn');
    expect(router.push).not.toHaveBeenCalled();
    expect(screen.getByText('Start with')).toBeInTheDocument();
    await press('Back');
    expect(screen.getByRole('button', { name: 'Next: your turn' })).toBeInTheDocument();
  });
});

describe('the board', () => {
  it.each([
    ['End', () => fireEvent.keyDown(window, { key: 'End' })],
    ['a scene dot', () => fireEvent.click(screen.getByLabelText(/^Scene 8 of 8/))],
  ])("reaching the last scene with %s starts from the scene before it, not from where he was", async (_name, jump) => {
    await story(2);
    await tick(jump);
    expect(held().sort()).toEqual(['$349', '1']);
  });

  it('already says $3,490 when Next takes it to the dashboard early', async () => {
    withMotion();
    await story(7);
    await press('Next scene');
    expect(held()).toContain('$349');
    net.mockImplementation(() => new Promise(() => {})); // still leaving
    await press('Next: the dashboard');
    expect(held()).toEqual([]);
    expect(screen.getByRole('group', { name: 'Revenue booked: $3,490' })).toBeInTheDocument();
  });

  it('turning the phone in the middle of a scene shows how it ends', async () => {
    withMotion();
    await story(7);
    await press('Next scene');
    await tick(() => { fireEvent(window, new Event('resize')); });
    expect(held()).toEqual([]);
    expect(screen.getByRole('main')).toHaveAttribute('data-still');
  });
});

describe('Replay', () => {
  it('without a connection comes back to the closing screen, choice kept', async () => {
    net.mockImplementation(offline);
    await story(8);
    await press('Next: the dashboard');
    await tick(() => { fireEvent.click(screen.getByLabelText(NAME.cultivator)); });
    await press(/^Replay/);
    expect(scene()).toBe('3');
    await press('Back to your turn');
    expect(screen.getByLabelText(NAME.cultivator)).toBeChecked();
  });

  it('with one, the agent\'s last scene leads back to it too', async () => {
    at('/demo/your-turn');
    render(<YourTurn />);
    await tick(() => { fireEvent.click(screen.getByLabelText(NAME.cultivator)); });
    await press(/^Replay/);
    expect(router.push).toHaveBeenCalledWith('/demo/story#3');
    await story(3);
    await press('Next scene');
    await press('Next: your turn');
    expect(screen.getByLabelText(NAME.cultivator)).toBeChecked();
  });
});

describe('a Replay he walks out of', () => {
  const replaying = async (scene: number, agent: string) => {
    at('/demo/your-turn');
    render(<YourTurn />);
    await tick(() => { fireEvent.click(screen.getByLabelText(agent)); });
    await press(/^Replay/);
    await story(scene);
  };

  it.each([
    ['Home', () => fireEvent.keyDown(window, { key: 'Home' })],
    ['a scene dot', () => fireEvent.click(screen.getByLabelText(/^Scene 1 of 8/))],
  ])('with %s is over: Next goes through the whole story again', async (_name, away) => {
    await replaying(2, NAME.first_responder);
    await tick(away);
    for (const n of ['2', '3', '4', '5', '6', '7', '8']) {
      await press('Next scene');
      expect(scene()).toBe(n);
    }
    expect(screen.getByRole('button', { name: 'Next: the dashboard' })).toBeInTheDocument();
  });

  it('is still on between the scenes of the same agent', async () => {
    await replaying(3, NAME.cultivator);
    await press('Next scene');
    await press('Back to your turn');
    expect(screen.getByLabelText(NAME.cultivator)).toBeChecked();
  });
});

it('the booking scene is not found by its words: an agent may be called the same', async () => {
  vi.resetModules();
  vi.doMock('@/lib/demo-flow/names', async original => {
    const real = await original<typeof import('@/lib/demo-flow/names')>();
    return { ...real, FLOW_AGENT_NAMES: { ...real.FLOW_AGENT_NAMES, cultivator: 'Booked' } };
  });
  const { Story: Renamed } = await import('./Story');
  at('/demo/story#2');
  render(<Renamed />);
  await tick();
  await press('Next scene');
  expect(screen.getByRole('heading').textContent).toBe('Booked');
  vi.doUnmock('@/lib/demo-flow/names');
});

it("the dashboard's plain address, opened after the demo in the same tab, has no demo buttons", async () => {
  at('/dash/demo?flow=1');
  render(<DashEditingProvider><DashFlowChrome /></DashEditingProvider>);
  await tick();
  expect(screen.getByRole('button', { name: 'Next: your turn' })).toBeInTheDocument();
  // A typed address is a new document, on a history entry of its own.
  vi.resetModules();
  const fresh = await import('./DashFlowChrome');
  const { DashEditingProvider: Provider } = await import('@/lib/dashEditing');
  at('/dash/demo');
  const { container } = render(<Provider><fresh.DashFlowChrome /></Provider>);
  await tick();
  expect(container).toBeEmptyDOMElement();
});

describe('his real text', () => {
  const sent = { status: 'texted', businessName: 'Smith Plumbing', color: null, sent: true, text: 'Sorry we missed you!' };

  it('is still there when he comes back without a connection, even a minute later', async () => {
    net.mockImplementation(async () => new Response(JSON.stringify(sent)));
    await call();
    expect(screen.getByText('Sorry we missed you!')).toBeInTheDocument();
    net.mockImplementation(offline);
    const state = window.history.state;
    at('/demo', state);
    render(<CallFlow />);
    await tick(undefined, 61_000);
    expect(screen.getByText('Sorry we missed you!')).toBeInTheDocument();
    expect(screen.queryByText('Sample')).toBeNull();
  });

  it('gets through when the request before it never answered', async () => {
    net.mockImplementationOnce((_url: string, o: RequestInit) => new Promise((_done, fail) => { o.signal?.addEventListener('abort', () => fail(new Error('aborted'))); }))
      .mockImplementation(async () => new Response(JSON.stringify(sent)));
    await call();
    await tick(undefined, 12_000);
    expect(screen.getByText('Sorry we missed you!')).toBeInTheDocument();
  });
});

describe('a screen reader', () => {
  const heard = () => [...document.querySelectorAll('[aria-label], [aria-live], [role=status]')]
    .filter(e => !e.closest('[aria-hidden=true]')).map(e => `${e.getAttribute('aria-label') ?? ''} ${e.matches('[aria-live], [role=status]') ? e.textContent : ''}`).join(' ');

  it('hears a result when it is seen, not before', async () => {
    withMotion();
    await story(7);
    await press('Next scene');
    expect(heard()).toMatch(/Revenue booked: \$349/);
    expect(heard()).not.toMatch(/3,490|31 replied/);
    await tick(undefined, 6_000);
    expect(heard()).toMatch(/Revenue booked: \$3,490/);
    expect(heard()).toMatch(/31 replied and 9 booked/);
  });

  it('hears of the review first and the referral after it', async () => {
    withMotion();
    await story(4);
    await press('Next scene');
    await tick(undefined, 6_000);
    expect(heard()).toMatch(/Reviews: 1, 5 stars/);
    expect(heard()).toMatch(/Referrals: 0/);
    expect(heard()).not.toMatch(/Jordan refers a neighbor/);
    expect(screen.getByText(/My neighbor Riley/).closest('[aria-hidden=true]')).not.toBeNull();
    await tick(undefined, 5_000);
    expect(heard()).toMatch(/Referrals: 1/);
    expect(heard()).toMatch(/Jordan refers a neighbor, Riley/);
    expect(screen.getByText(/My neighbor Riley/).closest('[aria-hidden=true]')).toBeNull();
  });

  it('hears about the 240 only when their count is up', async () => {
    withMotion();
    await story(6);
    await press('Next scene');
    await tick(undefined, 1_300);
    expect(heard()).not.toMatch(/240 past customers who/);
    await tick(undefined, 200);
    expect(heard()).toMatch(/240 past customers who/);
  });

  it('hears it at once when nothing moves', async () => {
    await story(7);
    await press('Next scene');
    expect(heard()).toMatch(/Revenue booked: \$3,490/);
  });
});

describe('the money card', () => {
  const reactivation = { contacted: 240, replied: 31, rebooked: 9, recovered_cents: 314100 } as never;
  const open = async () => {
    withMotion();
    handOff(document.body, 3490, 349);
    render(<MoneySpotlight reactivation={reactivation} />);
    await tick();
    return screen.getByTestId('money-spotlight');
  };

  it('shows ten jobs with $3,490, then nine with $3,141, and says only the second', async () => {
    const card = await open();
    expect(within(card).getByRole('heading', { hidden: true })).toHaveTextContent(NAME.reactivator);
    const before = within(card).getByText('$3,490').parentElement!;
    expect(before.querySelectorAll('u')).toHaveLength(10);
    expect(within(card).getByText('10').parentElement).toHaveTextContent('910'); // one over the other
    expect(screen.getByRole('status', { hidden: true })).toBeEmptyDOMElement();
    await tick(undefined, 2_500);
    expect(screen.getByRole('status')).toHaveTextContent('$3,141 recovered');
  });

  it('is announced at once when nothing moves', async () => {
    handOff(document.body, 3490, 349);
    render(<MoneySpotlight reactivation={reactivation} />);
    await tick();
    expect(screen.getByRole('status')).toHaveTextContent('$3,141 recovered');
  });

  const realCard = () => {
    const real = document.body.appendChild(document.createElement('div'));
    real.id = MONEY_CARD_ID;
    Object.defineProperty(real, 'offsetParent', { value: document.body });
    real.scrollIntoView = vi.fn();
    return real;
  };

  it('closes once: a later resize leaves the focus where he put it', async () => {
    const real = realCard();
    const elsewhere = document.body.appendChild(document.createElement('button'));
    await open();
    const focus = vi.spyOn(real, 'focus');
    await tick(() => { fireEvent.click(screen.getByText('Explore')); });
    await tick(() => { fireEvent(window, new Event('resize')); }); // on its way down
    expect(screen.queryByTestId('money-spotlight')).toBeNull();
    expect(focus).toHaveBeenCalledTimes(1);
    // The browser can still report the end of the animation it was in.
    vi.mocked(Element.prototype.animate).mock.results.forEach(m => act(() => m.value.onfinish?.()));
    elsewhere.focus();
    await tick(() => { fireEvent(window, new Event('resize')); });
    expect(focus).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(elsewhere);
  });

  it('lets go of the keys while the closing screen covers it, and takes them back after', async () => {
    net.mockImplementation(offline);
    const real = realCard();
    at('/dash/demo?flow=1');
    render(<DashEditingProvider><MoneySpotlight reactivation={reactivation} /><DashFlowChrome /></DashEditingProvider>);
    await tick();
    await press('Next: your turn');
    const choice = screen.getByLabelText(NAME.cultivator);
    choice.focus();
    expect(fireEvent.keyDown(choice, { key: 'Tab' })).toBe(true); // the browser's own Tab
    expect(document.activeElement).toBe(choice);
    await tick(() => { fireEvent.keyDown(choice, { key: 'Escape' }); });
    expect(screen.getByTestId('money-spotlight')).toBeInTheDocument();
    expect(real.scrollIntoView).not.toHaveBeenCalled();
    await press('Back');
    expect(fireEvent.keyDown(document.body, { key: 'Tab' })).toBe(false);
    expect(screen.getByTestId('money-spotlight')).toContainElement(document.activeElement as HTMLElement);
    await tick(() => { fireEvent.keyDown(document.body, { key: 'Escape' }); });
    expect(screen.queryByTestId('money-spotlight')).toBeNull();
  });

  it('keeps the focus while it is open, and hands it to the real card', async () => {
    const real = realCard();
    const behind = document.body.appendChild(document.createElement('button'));
    render(<MoneySpotlight reactivation={reactivation} />);
    await tick();
    const card = screen.getByTestId('money-spotlight');
    expect(card).toContainElement(document.activeElement as HTMLElement);
    fireEvent.keyDown(document.activeElement!, { key: 'Tab' });
    expect(card).toContainElement(document.activeElement as HTMLElement);
    expect(document.activeElement).not.toBe(behind);
    await tick(() => { fireEvent.click(screen.getByText('Explore')); });
    expect(document.activeElement).toBe(real);
  });
});
