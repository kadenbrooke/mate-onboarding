import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { LEAVE_LIMIT_MS } from '@/lib/demo-flow/steps';

/**
 * Go to another page only after one real load of it has worked. With no internet
 * the router would leave the tab on the browser's own error page; here this page
 * stays. What happens then depends on where they were going: `instead` runs if it
 * was given (the next part of the demo, already loaded with this page), and
 * otherwise `offline` turns true, for a small sign, until the next try or until
 * the connection is back.
 *
 * One attempt at a time: asking for the same page again changes nothing, asking
 * for another replaces it, and `cancel` or leaving the page ends it. `push`
 * answers whether the page was opened.
 *
 * Accepted risk: a connection that drops in the split second between this check
 * and the router's own load still ends on the browser's error page.
 */
export function useCheckedPush() {
  const router = useRouter();
  const attempt = useRef<{ href: string; abort: AbortController; done: Promise<boolean> } | null>(null);
  const [checking, setChecking] = useState(false);
  const [offline, setOffline] = useState(false);

  const end = useCallback(() => { attempt.current?.abort.abort(); attempt.current = null; }, []);
  const cancel = useCallback(() => { end(); setChecking(false); setOffline(false); }, [end]);
  useEffect(() => end, [end]);
  useEffect(() => {
    const back = () => setOffline(false);
    window.addEventListener('online', back);
    return () => window.removeEventListener('online', back);
  }, []);

  const push = useCallback((href: string, instead?: () => void): Promise<boolean> => {
    if (attempt.current?.href === href) return attempt.current.done;
    end();
    const abort = new AbortController();
    const check = async () => {
      const timer = setTimeout(() => abort.abort(), LEAVE_LIMIT_MS);
      let ok = false;
      try {
        const res = await fetch(href, { cache: 'no-store', signal: abort.signal });
        await res.text();
        ok = res.ok;
      } catch { /* offline, too slow, or cancelled */ }
      clearTimeout(timer);
      if (attempt.current?.abort !== abort) return false; // cancelled, or replaced by a newer one
      attempt.current = null;
      setChecking(false);
      if (ok) router.push(href); else if (instead) instead(); else setOffline(true);
      return ok;
    };
    setChecking(true);
    setOffline(false);
    attempt.current = { href, abort, done: Promise.resolve(false) };
    attempt.current.done = check();
    return attempt.current.done;
  }, [end, router]);

  return { push, cancel, checking, offline };
}
