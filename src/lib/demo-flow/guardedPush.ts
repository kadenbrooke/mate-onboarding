// Leave the story without ever dropping the presenter on a browser error page.
//
// When a page fails to load, Next's router gives up and sends the whole tab to
// that address, and with no internet that is the browser's own error page: the
// story is gone and a timer in it can't help. Checking the connection first
// leaves a gap between the check and the load. So the load itself is held here:
// the router gets the page only once all of it, and the scripts it names, are
// in. If that fails or takes too long it simply never gets an answer, the story
// stays on screen, and `onGiveUp` runs.
//
// Only requests for `path` are touched, and only until the push settles.

const ASSET = /\/_next\/static\/[^"'\\\s]+/g;

/** Returns a function that ends the watch; call it when the page goes away. */
export function guardedPush(
  { push, path, limitMs, onGiveUp }: { push: () => void; path: string; limitMs: number; onGiveUp: () => void },
): () => void {
  const real = window.fetch;
  const never = new Promise<never>(() => {});
  let over = false;

  const stop = () => {
    over = true;
    clearTimeout(timer);
    if (window.fetch === held) window.fetch = real;
  };
  const giveUp = () => { if (!over) { stop(); onGiveUp(); } };
  const timer = setTimeout(giveUp, limitMs);

  async function held(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const url = new URL(input instanceof Request ? input.url : String(input), window.location.href);
    if (url.origin !== window.location.origin || url.pathname !== path) return real(input, init);
    try {
      const res = await real(input, init);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const assets = new Set((await res.clone().text()).match(ASSET) ?? []);
      await Promise.all([...assets].map(async a => {
        const r = await real(a);
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        await r.arrayBuffer();
      }));
      return over ? never : res;
    } catch {
      giveUp();
      return never;
    }
  }
  window.fetch = held;
  push();
  return stop;
}
