'use client';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import type { Reactivation } from '@/components/dash/types';
import { FLOW_AGENT_NAMES } from '@/lib/demo-flow/names';
import { arrive, canMove, EASE, onto, takeHandOff, useLanded, useSettle } from './motion';
import { Stairs } from './Stairs';
import s from './flow.module.css';

/** The phone layout's wrapper around the follow-up card (desktop has #zone-followup). */
export const MONEY_CARD_ID = 'flow-money-card';

/** The closing screen can stand in front of the dashboard when there is no connection. */
const covered = () => document.querySelector('[data-flow-over]') !== null;

const realCard = () => ['zone-followup', MONEY_CARD_ID].map(id => document.getElementById(id)).find(el => el?.offsetParent) ?? null;

// Where the demo lands on the dashboard: the four numbers of its last agent,
// read from the same row the real card draws, over the dimmed dashboard. It is
// the story's board, carried over: it comes from where that stood, still showing the
// story's ten jobs. Then the one that wasn't a win-back leaves, and once it is gone
// what is left is that agent's own nine. "Explore" sets it down on the real
// card, left outlined, with the rest of the dashboard free to use.
/** When Jordan's job has left the card, in seconds. */
const GONE = 1.9;

export function MoneySpotlight({ reactivation }: { reactivation: Reactivation }) {
  const [open, setOpen] = useState(true);
  /** What the story's board said, when this grows out of it. */
  const [carried, setCarried] = useState<ReturnType<typeof takeHandOff>>(null);
  const [settled, setSettled] = useState(false);
  const dim = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLElement>(null);
  const arriving = useRef<Animation[]>([]);
  const leaving = useRef<Animation[] | null>(null);

  useLayoutEffect(() => {
    const from = takeHandOff();
    if (!from || !card.current || !dim.current || !canMove()) return;
    // One read, before the first paint.
    setCarried(from);
    const moves = arriving.current = [
      arrive(card.current, from.box, 550),
      // The room is still dark when the page changes; then the lights come up on the dashboard.
      dim.current.animate([{ opacity: 1 }, { opacity: 1, offset: 0.35 }, {}], { duration: 1500, easing: 'ease-out' }),
    ];
    return () => moves.forEach(m => m.cancel());
  }, []);

  /** Down to the real card, and so does the focus. Once: nothing calls it again after. */
  const close = useCallback(() => {
    leaving.current?.forEach(a => { a.onfinish = null; });
    leaving.current = null;
    setOpen(false);
    const target = realCard();
    if (target && !covered()) { target.tabIndex = -1; target.focus({ preventScroll: true }); }
  }, []);
  const explore = useCallback(() => {
    if (leaving.current) return;
    leaving.current = [];
    const target = realCard();
    target?.scrollIntoView({ block: 'center' });
    if (!target || !card.current || !dim.current || !canMove()) { close(); return; }
    const opts: KeyframeAnimationOptions = { duration: 480, easing: EASE, fill: 'forwards' };
    const down = card.current.animate([{ transform: onto(card.current, target.getBoundingClientRect()), opacity: 0 }], opts);
    down.onfinish = close;
    leaving.current = [down, dim.current.animate([{ opacity: 0 }], opts)];
  }, [close]);
  useSettle(useCallback(() => {
    arriving.current.forEach(a => a.cancel());
    setSettled(true);
    if (leaving.current) close();
  }, [close]));
  // Next can take the page away while the card is still on its way down.
  useEffect(() => () => { leaving.current?.forEach(a => a.cancel()); }, []);
  useEffect(() => {
    if (!open) return;
    // The dashboard behind can't be used yet, so Tab goes round the card's button and
    // the demo's own (Back, Next, the steps).
    card.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (covered()) return;
      if (e.key === 'Escape') explore();
      if (e.key !== 'Tab') return;
      const stops = [...card.current?.querySelectorAll('button') ?? [], ...document.querySelectorAll<HTMLElement>('[data-flow-chrome] :is(a, button)')];
      const at = stops.indexOf(document.activeElement as HTMLElement);
      stops[at < 0 ? (e.shiftKey ? stops.length - 1 : 0) : (at + (e.shiftKey ? stops.length - 1 : 1)) % stops.length]?.focus();
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, explore]);

  const { contacted, replied, rebooked, recovered_cents } = reactivation;
  const dollars = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
  const total = dollars(recovered_cents / 100);
  /** Jordan's job from the story: not a win-back, so it isn't in this total. */
  const other = carried && !settled && carried.revenue - carried.lead === recovered_cents / 100 ? carried.lead : 0;
  const tiers = [
    { label: 'Texted', n: contacted }, { label: 'Replied', n: replied }, { label: 'Booked', n: rebooked, was: other > 0 ? rebooked + 1 : null },
  ];
  // Read out when it is seen: not while the card still shows the story's total.
  // It always starts empty and is then filled, which is what makes it an announcement.
  const landed = useLanded('total', other > 0 ? GONE : 0, true);

  return (
    <>
      <style>{`#zone-followup, #${MONEY_CARD_ID} { outline: 3px solid #e14d1a; outline-offset: 3px; border-radius: 24px; }`}</style>
      {open && (
        <div className={`${s.spot} ${carried ? s.carried : ''} ${other > 0 ? s.parting : ''}`} style={{ '--gone': `${GONE}s` } as CSSProperties} data-testid="money-spotlight">
          <div ref={dim} className={s.dim} onClick={explore} />
          <section ref={card} className={s.money} tabIndex={-1} aria-labelledby="flow-money-title">
            <p className={s.sr} role="status">{landed ? `${total} recovered. ${contacted} texted, ${replied} replied, ${rebooked} booked.` : ''}</p>
            <div className={s.sum} aria-hidden={!landed}>
              <h2 id="flow-money-title">{FLOW_AGENT_NAMES.reactivator}</h2>
              <strong aria-label={`${total} recovered`}>{total}</strong>
              {other > 0 && <span className={s.before} aria-hidden><span>Revenue</span><b>{dollars(recovered_cents / 100 + other)}</b><Stairs slots={rebooked + 1} filled={rebooked + 1} /></span>}
              <Stairs slots={Math.min(rebooked, 24)} filled={Math.min(rebooked, 24)} />
              {other > 0 && <span className={s.dropped} aria-hidden><span className={s.token}>J</span>{dollars(other)}</span>}
            </div>
            <dl className={s.tiers} aria-hidden={!landed}>
              {tiers.map(t => (
                <div key={t.label}>
                  <dt>{t.label}</dt><dd><span>{t.n.toLocaleString('en-US')}</span>{t.was && <b aria-hidden>{t.was}</b>}</dd>
                  <span className={s.share} aria-hidden><i style={{ width: `${(t.n / Math.max(1, contacted)) * 100}%` }} /></span>
                </div>
              ))}
            </dl>
            <button type="button" className={`${s.btn} ${s.ghost}`} onClick={explore} aria-label="Explore the full dashboard">Explore</button>
          </section>
        </div>
      )}
    </>
  );
}
