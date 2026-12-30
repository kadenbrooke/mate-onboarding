import type { CSSProperties } from 'react';
import s from './flow.module.css';

/** Booked jobs as steps: one per job, each as tall as the money booked so far. A
 *  step that rises stays a blank slot until its job lands. */
export function Stairs({ slots, filled, grown = filled, delay = 0, gap = 0.09 }: {
  slots: number; filled: number;
  /** Steps from this one on rise as the scene opens. */
  grown?: number; delay?: number; gap?: number;
}) {
  return (
    <span className={s.stairs} aria-hidden>
      {Array.from({ length: slots }, (_, i) => (
        <i
          key={i} data-step={i < filled ? i : undefined}
          className={i >= filled ? s.slot : i >= grown ? s.rise : undefined}
          style={{ '--h': `${((i + 1) / slots) * 100}%`, '--d': `${(delay + (i - grown) * gap).toFixed(2)}s` } as CSSProperties}
        ><u /></i>
      ))}
    </span>
  );
}
