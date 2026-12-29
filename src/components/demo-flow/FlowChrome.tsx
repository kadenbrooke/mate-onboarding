'use client';
import { useEffect, useState, type MouseEvent, type ReactNode } from 'react';
import Link from 'next/link';
import {
  Check, Lightning, Phone, Plant, Play, SquaresFour, Star, Storefront, ArrowsClockwise, type Icon,
} from '@phosphor-icons/react';
import { FLOW_STEPS, type FlowStepKey } from '@/lib/demo-flow/steps';
import { FLOW_PRODUCT_NAME, type FlowAgentKey } from '@/lib/demo-flow/names';
import type { FlowBusiness } from '@/lib/demo-flow/store';
import s from './flow.module.css';

const STEP_ICONS: Record<FlowStepKey, Icon> = {
  call: Phone, story: Play, dashboard: SquaresFour, turn: Storefront,
};

/** Same glyphs as the dashboard's crew card, so an agent looks the same everywhere. */
export const AGENT_ICONS: Record<FlowAgentKey, Icon> = {
  first_responder: Lightning, cultivator: Plant, reputation_builder: Star,
  command_center: SquaresFour, reactivator: ArrowsClockwise,
};

/** Logo + the 4-step marker. State reads by shape: a filled square is now, a
 *  solid ring with a check is done, a dashed ring is still to come. */
export function FlowHeader({ step, onLeave }: {
  step: FlowStepKey;
  /** Take over the marker's links (the story checks for a connection first). */
  onLeave?: (key: FlowStepKey) => void;
}) {
  const now = FLOW_STEPS.findIndex(x => x.key === step);
  return (
    <header className={s.head}>
      {/* eslint-disable-next-line @next/next/no-img-element -- fixed local asset, needs no optimizer */}
      <img className={s.logo} src="/logo-automate-ai-solutions-white-orange-transparent.png" alt={FLOW_PRODUCT_NAME} />
      <nav aria-label="Demo progress">
        <ol className={s.steps}>
          {FLOW_STEPS.map((x, i) => {
            const StepIcon = STEP_ICONS[x.key];
            const state = i === now ? 'on' : i < now ? 'done' : 'next';
            return (
              <li key={x.key}>
                <Link
                  href={x.href}
                  prefetch={false}
                  className={`${s.step} ${state === 'next' ? '' : s[state]}`}
                  aria-current={state === 'on' ? 'step' : undefined}
                  aria-label={`Step ${i + 1} of ${FLOW_STEPS.length}: ${x.label}${state === 'done' ? ', done' : ''}`}
                  onClick={(e: MouseEvent) => {
                    if (state === 'on') e.preventDefault();
                    else if (onLeave) { e.preventDefault(); onLeave(x.key); }
                  }}
                >
                  <StepIcon weight={state === 'on' ? 'fill' : 'bold'} aria-hidden />
                  {state === 'done' && <span className={s.tick} aria-hidden><Check weight="bold" /></span>}
                </Link>
              </li>
            );
          })}
        </ol>
      </nav>
    </header>
  );
}

export function FlowFrame({ step, children, bar, onLeave }: {
  step: FlowStepKey; children: ReactNode; bar?: ReactNode; onLeave?: (key: FlowStepKey) => void;
}) {
  return (
    <div className={s.frame}>
      <FlowHeader step={step} onLeave={onLeave} />
      {children}
      {bar && <footer className={s.bar}>{bar}</footer>}
    </div>
  );
}

/** Right / Left arrows move through the demo, except while the person is typing,
 *  choosing in a list, or holding a modifier. */
export function useFlowKeys(next: (() => void) | null, back: (() => void) | null, enabled = true) {
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const t = e.target;
      if (t instanceof Element && t.closest('input, textarea, select, [contenteditable="true"], [role="slider"], [role="dialog"]')) return;
      const go = e.key === 'ArrowRight' ? next : e.key === 'ArrowLeft' ? back : null;
      if (go) { e.preventDefault(); go(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [next, back, enabled]);
}

/** The prospect's logo, or a storefront when there is none or it won't load.
 *  The URL has already been through safeLogoUrl; no-referrer keeps the
 *  prospect's site from learning where it is being shown. */
export function BizAvatar({ biz }: { biz: FlowBusiness | null }) {
  const [failed, setFailed] = useState<string | null>(null);
  const url = biz?.logoUrl ?? null;
  return (
    <span className={s.avatar} style={biz?.color ? { borderColor: biz.color } : undefined} aria-hidden>
      {url && failed !== url ? (
        // eslint-disable-next-line @next/next/no-img-element -- third-party URL: must not pass through our image proxy
        <img src={url} alt="" referrerPolicy="no-referrer" decoding="async" onError={() => setFailed(url)} />
      ) : <Storefront weight="fill" />}
    </span>
  );
}
