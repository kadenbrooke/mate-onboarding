import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { guardedPush } from './guardedPush';

const real = window.fetch;
let net: ReturnType<typeof vi.fn>;
let got: string | null;
const onGiveUp = vi.fn();
const PAGE = 'x "/_next/static/chunks/dash.js" y';
/** Stands in for the router: asks for the page, and would leave on an error. */
const push = () => { window.fetch('/dash/demo?flow=1&_rsc=1').then(async r => { got = await r.text(); }, () => { got = 'LEFT THE PAGE'; }); };
const start = () => guardedPush({ push, path: '/dash/demo', limitMs: 8_000, onGiveUp });
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
  got = null;
  onGiveUp.mockReset();
  net = vi.fn(async (u: string) => new Response(String(u).includes('_next') ? 'js' : PAGE));
  window.fetch = net as unknown as typeof fetch;
});
afterEach(() => { vi.useRealTimers(); window.fetch = real; });

describe('guardedPush', () => {
  it('hands the page over once it and its scripts are in', async () => {
    const stop = start();
    await settle();
    expect(got).toBe(PAGE);
    expect(net.mock.calls.map(c => c[0])).toContain('/_next/static/chunks/dash.js');
    stop();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(onGiveUp).not.toHaveBeenCalled();
    expect(window.fetch).toBe(net);
  });

  it.each([
    ['the page fails', async () => { throw new TypeError('offline'); }],
    ['the server errors', async () => new Response('', { status: 502 })],
    ['a script fails', async (u: string) => { if (u.includes('_next')) throw new TypeError('offline'); return new Response(PAGE); }],
    ['the page breaks off half way', async () => new Response(new ReadableStream({
      start(c) { c.enqueue(new TextEncoder().encode('half')); c.error(new TypeError('offline')); },
    }))],
  ])('gives up, without the router hearing of it, when %s', async (_n, reply) => {
    net.mockImplementation(reply as never);
    start();
    await settle();
    expect(onGiveUp).toHaveBeenCalledTimes(1);
    expect(got).toBeNull();
    expect(window.fetch).toBe(net);
  });

  it('gives up at the limit, and a page that arrives later is ignored', async () => {
    let arrive: (r: Response) => void = () => {};
    net.mockImplementation(() => new Promise<Response>(r => { arrive = r; }));
    start();
    await vi.advanceTimersByTimeAsync(7_999);
    expect(onGiveUp).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(onGiveUp).toHaveBeenCalledTimes(1);
    arrive(new Response(PAGE));
    await settle();
    expect(got).toBeNull();
  });

  it('leaves other requests alone', async () => {
    net.mockImplementation(async () => { throw new TypeError('offline'); });
    const stop = guardedPush({ push: () => {}, path: '/dash/demo', limitMs: 8_000, onGiveUp });
    await expect(window.fetch('/api/other')).rejects.toThrow('offline');
    expect(onGiveUp).not.toHaveBeenCalled();
    stop();
  });
});
