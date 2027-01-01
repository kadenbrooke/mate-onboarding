import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const router = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));

import { LEAVE_LIMIT_MS } from '@/lib/demo-flow/steps';
import { useCheckedPush } from './useCheckedPush';

const net = vi.fn();
const instead = vi.fn();
const setup = () => renderHook(() => useCheckedPush());
// Never answers; rejects when aborted, like the real one.
const hang = (_: string, init: RequestInit) =>
  new Promise<Response>((_ok, no) => init.signal!.addEventListener('abort', () => no(new DOMException('', 'AbortError'))));
const settle = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal('fetch', net); net.mockReset(); instead.mockReset(); router.push.mockReset(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('useCheckedPush', () => {
  it('navigates once the page has loaded, and leaves fetch alone', async () => {
    net.mockResolvedValue(new Response('page'));
    const { result } = setup();
    act(() => { void result.current.push('/a'); });
    expect(result.current.checking).toBe(true);
    await settle();
    expect(router.push.mock.calls).toEqual([['/a']]);
    expect(result.current.checking).toBe(false);
    expect(window.fetch).toBe(net);
  });

  it.each([
    ['offline', () => net.mockRejectedValue(new TypeError('Failed to fetch')), 0],
    ['a server error', () => net.mockResolvedValue(new Response('', { status: 500 })), 0],
    ['no answer in time', () => net.mockImplementation(hang), LEAVE_LIMIT_MS],
  ])('on %s it does what that destination asked for, and a retry works', async (_name, arrange, ms) => {
    arrange();
    const { result } = setup();
    act(() => { void result.current.push('/a', instead); });
    await settle(ms);
    expect(instead).toHaveBeenCalledTimes(1);
    expect(result.current.offline).toBe(false);
    expect(router.push).not.toHaveBeenCalled();
    expect(result.current.checking).toBe(false);
    net.mockReset().mockResolvedValue(new Response('page'));
    act(() => { void result.current.push('/a'); });
    await settle();
    expect(router.push).toHaveBeenCalledTimes(1);
  });

  it('with nothing to do instead it stays and says so, until the connection is back', async () => {
    net.mockRejectedValue(new TypeError('Failed to fetch'));
    const { result } = setup();
    let left: boolean | undefined;
    act(() => { void result.current.push('/a').then(ok => { left = ok; }); });
    await settle();
    expect(left).toBe(false);
    expect(router.push).not.toHaveBeenCalled();
    expect(result.current.offline).toBe(true);
    act(() => { window.dispatchEvent(new Event('online')); });
    expect(result.current.offline).toBe(false);
  });

  it('runs one attempt at a time; another destination replaces it', async () => {
    net.mockImplementation(hang);
    const { result } = setup();
    act(() => { void result.current.push('/a'); void result.current.push('/a'); });
    expect(net).toHaveBeenCalledTimes(1);
    net.mockResolvedValue(new Response('page'));
    act(() => { void result.current.push('/b'); });
    await settle(LEAVE_LIMIT_MS);
    expect(router.push.mock.calls).toEqual([['/b']]);
    expect(result.current.offline).toBe(false);
  });

  it('does nothing more after cancel or unmount', async () => {
    net.mockImplementation(hang);
    const { result, unmount } = setup();
    act(() => { void result.current.push('/a'); });
    act(() => result.current.cancel());
    expect(result.current.checking).toBe(false);
    act(() => { void result.current.push('/a'); });
    unmount();
    await settle(LEAVE_LIMIT_MS);
    expect(net.mock.calls.every(([, init]) => init.signal.aborted)).toBe(true);
    expect(router.push).not.toHaveBeenCalled();
    expect(result.current.offline).toBe(false);
  });
});
