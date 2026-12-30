import type { ReactNode } from 'react';
import s from './flow.module.css';

/** The one phone in the demo: a lit screen in a dark room. On a real phone its
 *  lower end runs out of sight, so it never has to shrink to fit. */
export function Phone({ label, avatar, name, big = false, buzz = false, children }: {
  label: string; avatar: ReactNode;
  /** Null draws a blank line where the name will go. */
  name: ReactNode; big?: boolean; buzz?: boolean; children: ReactNode;
}) {
  return (
    <section className={`${s.device} ${buzz ? s.buzz : ''}`} aria-label={label}>
      <div className={s.screen}>
        <div className={`${s.contact} ${big ? s.contactBig : ''}`}>{avatar}{name ? <b>{name}</b> : <i className={s.skel} aria-hidden />}</div>
        {children}
        <span className={s.compose} aria-hidden><i /></span>
      </div>
    </section>
  );
}
