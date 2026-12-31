'use client';
import { useEffect, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  CaretRight, CircleNotch, Lightning, Phone, Plant, Play, SquaresFour, Star, Storefront, ArrowsClockwise, WifiSlash, type Icon,
} from '@phosphor-icons/react';
import { FLOW_STEPS, type FlowStepKey } from '@/lib/demo-flow/steps';
import { FLOW_COMPANY_NAME, FLOW_PRODUCT_NAME, type FlowAgentKey } from '@/lib/demo-flow/names';
import { isLeftBehind, markEntry, runHere, type FlowBusiness } from '@/lib/demo-flow/store';
import s from './flow.module.css';

const STEP_ICONS: Record<FlowStepKey, Icon> = {
  call: Phone, story: Play, dashboard: SquaresFour, turn: Storefront,
};

/** Same glyphs as the dashboard's crew card, so an agent looks the same everywhere. */
export const AGENT_ICONS: Record<FlowAgentKey, Icon> = {
  first_responder: Lightning, cultivator: Plant, reputation_builder: Star,
  command_center: SquaresFour, reactivator: ArrowsClockwise,
};

/** The logo says the company's name. A product with its own name is set beside it. */
const NAME_BY_LOGO = FLOW_PRODUCT_NAME === FLOW_COMPANY_NAME ? null : FLOW_PRODUCT_NAME;

/** How long a name is, so its type can be sized to fit: all of it, and its longest word. */
export const nameSize = (name: string) =>
  ({ '--len': name.length, '--word': Math.max(...name.split(/\s+/).map(w => w.length)) }) as CSSProperties;

type Leaving = {
  /** Take over the marker's links, to check for a connection first. */
  onLeave?: (key: FlowStepKey) => void;
  /** They asked for another page and there is no connection: say so, quietly. */
  offline?: boolean;
};

/** Logo + the 4-step marker. State reads by shape: a pill with an icon is now, a
 *  solid dot is done, a hollow dot is still to come. */
export function FlowHeader({ step, onLeave, offline = false }: Leaving & { step: FlowStepKey }) {
  const now = FLOW_STEPS.findIndex(x => x.key === step);
  const path = usePathname();
  // A refresh here must still know the run. The call step does this for itself.
  useEffect(() => { if (step !== 'call' && runHere()) markEntry(); }, [step, path]);
  // Back can bring an old page back exactly as it was left, name and all.
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => { if (e.persisted && isLeftBehind()) window.location.reload(); };
    window.addEventListener('pageshow', onShow);
    return () => window.removeEventListener('pageshow', onShow);
  }, []);
  return (
    <header className={s.head}>
      <div className={s.brand}>
        {/* eslint-disable-next-line @next/next/no-img-element -- fixed local asset, needs no optimizer */}
        <img className={s.logo} src="/logo-automate-ai-solutions-white-orange-transparent.png" alt={FLOW_COMPANY_NAME} />
      </div>
      {NAME_BY_LOGO && <p className={s.product}>{NAME_BY_LOGO}</p>}
      <span className={s.offline} role="status">
        {offline && <><WifiSlash weight="bold" aria-hidden /><span className={s.sr}>No internet connection. This page stays open.</span></>}
      </span>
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
                  <span className={s.stepMark} aria-hidden>{state === 'on' && <StepIcon weight="bold" />}</span>
                </Link>
              </li>
            );
          })}
        </ol>
      </nav>
    </header>
  );
}

/** The way forward: the arrow turns into a spinner while the next page is checked. */
export function OnwardButton({ label, onClick, checking = false, quiet = false, children }: {
  label: string; onClick: () => void; checking?: boolean; quiet?: boolean; children: ReactNode;
}) {
  return (
    <button type="button" className={`${s.btn} ${quiet ? s.ghost : ''}`} onClick={onClick} aria-busy={checking} aria-label={label}>
      {children}{checking ? <CircleNotch className={s.spin} weight="bold" aria-hidden /> : <CaretRight weight="bold" aria-hidden />}
    </button>
  );
}

export function FlowFrame({ step, children, bar, onLeave, offline }: Leaving & {
  step: FlowStepKey; children: ReactNode; bar?: ReactNode;
}) {
  return (
    <div className={s.frame}>
      <FlowHeader step={step} onLeave={onLeave} offline={offline} />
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

/** Dark or white, whichever reads better on this #rrggbb. */
function inkOn(hex: string): string {
  const [r, g, b] = [1, 3, 5].map(i => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? '#141414' : '#fff';
}

/** The prospect's initial on their brand color, or a storefront when we have no
 *  name. Their logo is never loaded: it sits on a server that isn't ours. */
export function BizAvatar({ biz }: { biz: FlowBusiness | null }) {
  const initial = biz?.businessName?.match(/[\p{L}\p{N}]/u)?.[0].toUpperCase();
  const color = biz?.color;
  return (
    <span className={s.avatar} style={color ? { background: color, color: inkOn(color) } : undefined} aria-hidden>
      {initial ?? <Storefront weight="bold" />}
    </span>
  );
}
