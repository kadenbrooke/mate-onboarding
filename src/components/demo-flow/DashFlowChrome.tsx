'use client';
import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { CaretLeft, CaretRight } from '@phosphor-icons/react';
import { useDashEditing } from '@/lib/dashEditing';
import { MQ_DASH_MOBILE } from '@/lib/theme';
import { flowHref, STORY_END_HREF } from '@/lib/demo-flow/steps';
import { inDashFlow, markDashFlow } from '@/lib/demo-flow/store';
import { FlowHeader, useFlowKeys } from './FlowChrome';
import s from './flow.module.css';

const never = () => () => {};

// The demo's header and Back / Next on top of the public demo dashboard. The
// dash layout mounts this for the demo session only, and it draws nothing
// unless the dashboard was opened from the demo (?flow=1, then remembered for
// this tab so the pipeline and assistant pages keep the way out).
export function DashFlowChrome() {
  const router = useRouter();
  const path = usePathname() ?? '';
  const opened = useSearchParams().get('flow') === '1';
  const remembered = useSyncExternalStore(never, inDashFlow, () => false);
  const { editing } = useDashEditing();
  const active = opened || remembered;
  const home = /^\/dash\/[^/]+\/?$/.test(path);

  useEffect(() => { if (opened) markDashFlow(); }, [opened]);
  // Fetched ahead, so Next still works if the connection drops while he looks around.
  useEffect(() => { if (active) router.prefetch(flowHref('turn')); }, [active, router]);

  const next = useCallback(() => router.push(flowHref('turn')), [router]);
  const back = useCallback(() => router.push(home ? STORY_END_HREF : flowHref('dashboard')), [router, home]);
  // Customize mode moves cards with the arrow keys.
  useFlowKeys(next, back, active && !editing);

  if (!active) return null;
  return (
    <>
      {/* One logo on screen, not two. The buttons get a floor of their own: the
          dashboard, and its tab bar on a phone, end above it. Drawn only here, so
          no client's dashboard ever has these rules. */}
      <style>{`
        .dash-topbar img { visibility: hidden; }
        .dash-topbar { padding-top: 20px !important; }
        .dash-shell { padding-bottom: calc(env(safe-area-inset-bottom, 0px) + 112px) !important; }
        ${MQ_DASH_MOBILE} {
          .dash-nav { bottom: calc(env(safe-area-inset-bottom, 0px) + 80px) !important; padding-bottom: 0 !important; }
          .dash-shell { padding-bottom: calc(env(safe-area-inset-bottom, 0px) + 192px) !important; }
        }
      `}</style>
      <div className={s.dashHead}><FlowHeader step="dashboard" /></div>
      <div className={s.dashBar}>
        <div className={s.bar}>
          <button type="button" className={`${s.btn} ${s.ghost} ${s.round}`} onClick={back} aria-label={home ? 'Back to the story' : 'Back to the dashboard'}><CaretLeft weight="bold" aria-hidden /></button>
          <button type="button" className={s.btn} onClick={next} aria-label="Next: your turn">Next<CaretRight weight="bold" aria-hidden /></button>
        </div>
      </div>
    </>
  );
}
