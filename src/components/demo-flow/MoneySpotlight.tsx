'use client';
import { useCallback, useEffect, useState } from 'react';
import { CalendarCheck, ChatCircle, PaperPlaneTilt } from '@phosphor-icons/react';
import type { Reactivation } from '@/components/dash/types';
import s from './flow.module.css';

/** The phone layout's wrapper around the follow-up card (desktop has #zone-followup). */
export const MONEY_CARD_ID = 'flow-money-card';

// Where the demo lands on the dashboard: the Follow-Up Engine's four numbers,
// read from the same row the real card draws, over the dimmed dashboard. It
// picks up where the story's last scene stopped. "Explore" lifts it and leaves
// the real card outlined, with the rest of the dashboard free to use.
export function MoneySpotlight({ reactivation }: { reactivation: Reactivation }) {
  const [open, setOpen] = useState(true);

  const explore = useCallback(() => setOpen(false), []);
  useEffect(() => {
    if (open) {
      const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
      window.addEventListener('keydown', onKey);
      return () => window.removeEventListener('keydown', onKey);
    }
    for (const id of ['zone-followup', MONEY_CARD_ID]) {
      const el = document.getElementById(id);
      if (el?.offsetParent) el.scrollIntoView({ block: 'center' });
    }
  }, [open]);

  const { contacted, replied, rebooked, recovered_cents } = reactivation;
  const tiers = [
    { label: 'Texted', n: contacted, icon: PaperPlaneTilt, width: '100%' },
    { label: 'Replied', n: replied, icon: ChatCircle, width: '84%' },
    { label: 'Booked', n: rebooked, icon: CalendarCheck, width: '68%' },
  ];

  return (
    <>
      <style>{`#zone-followup, #${MONEY_CARD_ID} { outline: 5px solid #e14d1a; outline-offset: -1px; border-radius: 24px; }`}</style>
      {open && (
        <div className={s.spot} data-testid="money-spotlight" onClick={e => { if (e.target === e.currentTarget) explore(); }}>
          <section className={s.money} aria-labelledby="flow-money-title">
            <h2 id="flow-money-title">Follow-up engine</h2>
            {tiers.map(t => (
              <div key={t.label} className={`${s.tier} ${t.label === 'Booked' ? s.win : ''}`} style={{ width: t.width }}>
                <t.icon weight="fill" aria-hidden />{t.label}<b>{t.n.toLocaleString('en-US')}</b>
              </div>
            ))}
            <div className={s.sum} aria-label={`$${Math.round(recovered_cents / 100).toLocaleString('en-US')} recovered`}>
              ${Math.round(recovered_cents / 100).toLocaleString('en-US')}
            </div>
            <button type="button" className={`${s.btn} ${s.ghost}`} onClick={explore} aria-label="Explore the full dashboard">Explore</button>
          </section>
        </div>
      )}
    </>
  );
}
