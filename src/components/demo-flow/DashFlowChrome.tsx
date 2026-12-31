'use client';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { CaretLeft } from '@phosphor-icons/react';
import { useDashEditing } from '@/lib/dashEditing';
import { MQ_DASH_MOBILE } from '@/lib/theme';
import { flowHref, STORY_END_HREF, type FlowStepKey } from '@/lib/demo-flow/steps';
import { inDashFlow, markDashFlow } from '@/lib/demo-flow/store';
import { DASH_DARK_CSS } from './dashDark';
import { FlowHeader, OnwardButton, useFlowKeys } from './FlowChrome';
import { useCheckedPush } from './useCheckedPush';
import { YourTurn } from './YourTurn';
import s from './flow.module.css';

const never = () => () => {};

// A refresh on a page without ?flow=1 (the pipeline, the assistant): the server cannot
// know it belongs to the demo, only this history entry does. So it sends the browser the
// question, and the browser answers it before it paints anything. The same question as
// inDashFlow, on an entry the demo itself has marked: the dashboard opened by itself, or
// any client's, has no such mark.
const FIRST_PAINT = 'demo-first-paint';
const firstPaint = `if (history.state && history.state.demoDash === true) { const s = document.createElement('style'); s.id = '${FIRST_PAINT}'; s.textContent = ${JSON.stringify(DASH_DARK_CSS).replaceAll('<', '\\u003c')}; document.head.append(s); }`;

// The demo's header and Back / Next on top of the public demo dashboard. The
// dash layout mounts this for the demo session only, and it draws nothing
// unless the dashboard was opened from the demo (?flow=1, then remembered while
// moving on to the pipeline and assistant pages, so they keep the way out).
export function DashFlowChrome() {
  const router = useRouter();
  const path = usePathname() ?? '';
  const opened = useSearchParams().get('flow') === '1';
  const remembered = useSyncExternalStore(never, inDashFlow, () => false);
  const fromServer = useSyncExternalStore(never, () => false, () => true);
  const { editing } = useDashEditing();
  const active = opened || remembered;
  const home = /^\/dash\/[^/]+\/?$/.test(path);

  useEffect(() => { if (active) markDashFlow(); }, [active, path]);
  useEffect(() => { if (active) router.prefetch(flowHref('turn')); }, [active, router]);

  // From here on the rules are drawn below, or not at all.
  useEffect(() => { document.getElementById(FIRST_PAINT)?.remove(); }, []);

  // The closing screen is loaded with this page, so Next works without a connection too.
  const [closing, setClosing] = useState(false);
  const { push, checking, offline } = useCheckedPush();
  const go = useCallback((key: FlowStepKey) => { void push(flowHref(key), key === 'turn' ? () => setClosing(true) : undefined); }, [push]);
  const next = useCallback(() => go('turn'), [go]);
  const back = useCallback(() => { void push(home ? STORY_END_HREF : flowHref('dashboard')); }, [push, home]);
  // Customize mode moves cards with the arrow keys.
  useFlowKeys(next, back, active && !editing && !closing);

  if (!active) return fromServer ? <script dangerouslySetInnerHTML={{ __html: firstPaint }} /> : null;
  if (closing) return <div className={s.over} data-flow-over><YourTurn onBack={() => setClosing(false)} /></div>;
  return (
    <>
      {/* One logo on screen, not two. The buttons get a floor of their own: the
          dashboard, and its tab bar on a phone, end above it. Both sets of rules are
          drawn only here, so no client's dashboard ever has them. */}
      <style>{DASH_DARK_CSS}</style>
      <style>{`
        .dash-topbar img { visibility: hidden; }
        .dash-topbar { padding-top: 20px !important; }
        .dash-shell { padding-bottom: calc(env(safe-area-inset-bottom, 0px) + 112px) !important; }
        ${MQ_DASH_MOBILE} {
          .dash-nav { bottom: calc(env(safe-area-inset-bottom, 0px) + 80px) !important; padding-bottom: 0 !important; }
          .dash-shell { padding-bottom: calc(env(safe-area-inset-bottom, 0px) + 192px) !important; }
        }
        @media (max-width: 899px) and (max-height: 500px) {
          .dash-nav { bottom: calc(env(safe-area-inset-bottom, 0px) + 60px) !important; }
          .dash-shell { padding-bottom: calc(env(safe-area-inset-bottom, 0px) + 170px) !important; }
        }
      `}</style>
      <div className={s.dashHead} data-flow-chrome><FlowHeader step="dashboard" onLeave={go} offline={offline} /></div>
      <div className={s.dashBar} data-flow-chrome>
        <div className={s.bar}>
          <button type="button" className={`${s.btn} ${s.ghost} ${s.round}`} onClick={back} aria-label={home ? 'Back to the story' : 'Back to the dashboard'}><CaretLeft weight="bold" aria-hidden /></button>
          <OnwardButton label="Next: your turn" onClick={next} checking={checking}>Next</OnwardButton>
        </div>
      </div>
    </>
  );
}
