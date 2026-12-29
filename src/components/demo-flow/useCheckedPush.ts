import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { LEAVE_LIMIT_MS } from '@/lib/demo-flow/steps';

/**
 * Go to another page only after one real load of it has worked. With no internet
 * the router would leave the tab on the browser's own error page; here `onFail`
 * runs instead and this page stays.
 *
 * One attempt at a time: asking for the same page again changes nothing, asking
 * for another replaces it, and `cancel` or leaving the page ends it.
 *
 * Accepted risk: a connection that drops in the split second between this check
 * and the router's own load still ends on the browser's error page.
 */
export function useCheckedPush(onFail: () => void) {
  const router = useRouter();
  const attempt = useRef<{ href: string; abort: AbortController } | null>(null);
  const [checking, setChecking] = useState(false);

  const end = useCallback(() => { attempt.current?.abort.abort(); attempt.current = null; }, []);
  const cancel = useCallback(() => { end(); setChecking(false); }, [end]);
  useEffect(() => end, [end]);

  const push = useCallback(async (href: string) => {
    if (attempt.current?.href === href) return;
    end();
    const mine = { href, abort: new AbortController() };
    attempt.current = mine;
    setChecking(true);
    const timer = setTimeout(() => mine.abort.abort(), LEAVE_LIMIT_MS);
    let ok = false;
    try {
      const res = await fetch(href, { cache: 'no-store', signal: mine.abort.signal });
      await res.text();
      ok = res.ok;
    } catch { /* offline, too slow, or cancelled */ }
    clearTimeout(timer);
    if (attempt.current !== mine) return; // cancelled, or replaced by a newer one
    attempt.current = null;
    setChecking(false);
    if (ok) router.push(href); else onFail();
  }, [end, onFail, router]);

  return { push, cancel, checking };
}
