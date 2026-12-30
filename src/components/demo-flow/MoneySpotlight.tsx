'use client';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Reactivation } from '@/components/dash/types';
import { canMove, EASE, morph, onto, takeHandOff } from './motion';
import { Stairs } from './Stairs';
import s from './flow.module.css';

/** The phone layout's wrapper around the follow-up card (desktop has #zone-followup). */
export const MONEY_CARD_ID = 'flow-money-card';

const realCard = () => ['zone-followup', MONEY_CARD_ID].map(id => document.getElementById(id)).find(el => el?.offsetParent) ?? null;

// Where the demo lands on the dashboard: the Follow-Up Engine's four numbers,
// read from the same row the real card draws, over the dimmed dashboard. It is
// the story's board, carried over: it grows out of where that stood, still showing
// the story's total. Then the one job that wasn't a win-back leaves, and what is
// left is the follow-up engine's own total. "Explore" sets it down on the real
// card, left outlined, with the rest of the dashboard free to use.
export function MoneySpotlight({ reactivation }: { reactivation: Reactivation }) {
  const [open, setOpen] = useState(true);
  /** What the story's board said, when this grows out of it. */
  const [carried, setCarried] = useState<ReturnType<typeof takeHandOff>>(null);
  const dim = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLElement>(null);
  const leaving = useRef<Animation[] | null>(null);

  useLayoutEffect(() => {
    const from = takeHandOff();
    if (!from || !card.current || !dim.current || !canMove()) return;
    // One read, before the first paint.
    setCarried(from);
    const [sheet, ...contents] = card.current.children;
    const moves = [
      ...morph(sheet, contents, from.box, 550),
      // The room is still dark when the page changes; then the lights come up on the dashboard.
      dim.current.animate([{ opacity: 1 }, { opacity: 1, offset: 0.35 }, {}], { duration: 1500, easing: 'ease-out' }),
    ];
    return () => moves.forEach(m => m.cancel());
  }, []);

  const explore = useCallback(() => {
    if (leaving.current) return;
    leaving.current = [];
    const target = realCard();
    target?.scrollIntoView({ block: 'center' });
    if (!target || !card.current || !dim.current || !canMove()) { setOpen(false); return; }
    const opts: KeyframeAnimationOptions = { duration: 480, easing: EASE, fill: 'forwards' };
    const down = card.current.animate([{ transform: onto(card.current, target.getBoundingClientRect()), opacity: 0 }], opts);
    down.onfinish = () => setOpen(false);
    leaving.current = [down, dim.current.animate([{ opacity: 0 }], opts)];
  }, []);
  // Next can take the page away while the card is still on its way down.
  useEffect(() => () => { leaving.current?.forEach(a => a.cancel()); }, []);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') explore(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, explore]);

  const { contacted, replied, rebooked, recovered_cents } = reactivation;
  const dollars = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
  const total = dollars(recovered_cents / 100);
  /** Jordan's job from the story: not a win-back, so it isn't in this total. */
  const other = carried && carried.revenue - carried.lead === recovered_cents / 100 ? carried.lead : 0;
  const tiers = [
    { label: 'Texted', n: contacted }, { label: 'Replied', n: replied }, { label: 'Booked', n: rebooked },
  ];

  return (
    <>
      <style>{`#zone-followup, #${MONEY_CARD_ID} { outline: 3px solid #e14d1a; outline-offset: 3px; border-radius: 24px; }`}</style>
      {open && (
        <div className={`${s.spot} ${carried ? s.carried : ''} ${other > 0 ? s.parting : ''}`} data-testid="money-spotlight">
          <div ref={dim} className={s.dim} onClick={explore} />
          <section ref={card} className={s.money} aria-labelledby="flow-money-title">
            <span className={s.moneySheet} aria-hidden />
            <div className={s.sum}>
              <h2 id="flow-money-title">Follow-up engine</h2>
              <strong aria-label={`${total} recovered`}>{total}</strong>
              {other > 0 && <span className={s.before} aria-hidden><span>Revenue</span><b>{dollars(recovered_cents / 100 + other)}</b></span>}
              <Stairs slots={Math.min(rebooked, 24)} filled={Math.min(rebooked, 24)} />
              {other > 0 && <span className={s.dropped} aria-hidden><span className={s.token}>J</span>{dollars(other)}</span>}
            </div>
            <dl className={s.tiers}>
              {tiers.map(t => (
                <div key={t.label}>
                  <dt>{t.label}</dt><dd>{t.n.toLocaleString('en-US')}</dd>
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
