'use client';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Reactivation } from '@/components/dash/types';
import { canMove, EASE, onto, takeHandOff } from './motion';
import { Stairs } from './Stairs';
import s from './flow.module.css';

/** The phone layout's wrapper around the follow-up card (desktop has #zone-followup). */
export const MONEY_CARD_ID = 'flow-money-card';

const realCard = () => ['zone-followup', MONEY_CARD_ID].map(id => document.getElementById(id)).find(el => el?.offsetParent) ?? null;

// Where the demo lands on the dashboard: the Follow-Up Engine's four numbers,
// read from the same row the real card draws, over the dimmed dashboard. It is
// the story's board, carried over: it starts from where that stood, and the one
// job that wasn't a win-back drops out. Every number is true from the first
// frame. "Explore" sets it down on the real card, left outlined, with the rest
// of the dashboard free to use.
export function MoneySpotlight({ reactivation }: { reactivation: Reactivation }) {
  const [open, setOpen] = useState(true);
  const [carried, setCarried] = useState(false);
  const dim = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLElement>(null);
  const leaving = useRef(false);

  useLayoutEffect(() => {
    const from = takeHandOff();
    if (!from || !card.current || !dim.current || !canMove()) return;
    setCarried(true);
    const moves = [
      card.current.animate([{ transform: onto(card.current, from) }, { transform: 'none' }], { duration: 750, easing: EASE }),
      // The room is still dark when the page changes; then the lights come up on the dashboard.
      dim.current.animate([{ opacity: 1 }, { opacity: 1, offset: 0.35 }, {}], { duration: 1500, easing: 'ease-out' }),
    ];
    return () => moves.forEach(m => m.cancel());
  }, []);

  const explore = useCallback(() => {
    if (leaving.current) return;
    leaving.current = true;
    const target = realCard();
    target?.scrollIntoView({ block: 'center' });
    if (!target || !card.current || !dim.current || !canMove()) { setOpen(false); return; }
    const opts: KeyframeAnimationOptions = { duration: 480, easing: EASE, fill: 'forwards' };
    dim.current.animate([{ opacity: 0 }], opts);
    card.current.animate([{ transform: onto(card.current, target.getBoundingClientRect()), opacity: 0 }], opts).onfinish = () => setOpen(false);
  }, []);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') explore(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, explore]);

  const { contacted, replied, rebooked, recovered_cents } = reactivation;
  const total = `$${Math.round(recovered_cents / 100).toLocaleString('en-US')}`;
  const tiers = [
    { label: 'Texted', n: contacted }, { label: 'Replied', n: replied }, { label: 'Booked', n: rebooked },
  ];

  return (
    <>
      <style>{`#zone-followup, #${MONEY_CARD_ID} { outline: 3px solid #e14d1a; outline-offset: 3px; border-radius: 24px; }`}</style>
      {open && (
        <div className={`${s.spot} ${carried ? s.carried : ''}`} data-testid="money-spotlight">
          <div ref={dim} className={s.dim} onClick={explore} />
          <section ref={card} className={s.money} aria-labelledby="flow-money-title">
            <div className={s.sum}>
              <h2 id="flow-money-title">Follow-up engine</h2>
              <strong aria-label={`${total} recovered`}>{total}</strong>
              <Stairs slots={Math.min(rebooked, 24)} filled={Math.min(rebooked, 24)} />
              {/* Jordan's job from the story: not a win-back, so it isn't in this total. */}
              {carried && <span className={s.dropped} aria-hidden><span className={s.token}>J</span>$349</span>}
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
