// What the moving parts share. Every screen is drawn settled; motion only plays on
// the way in, so cutting it short (Next, Back, reduced motion) leaves true values.

/** False when the viewer asked for less motion, or the browser can't animate. */
export const canMove = (): boolean =>
  typeof Element.prototype.animate === 'function' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export const EASE = 'cubic-bezier(.2, .8, .2, 1)';
export const SPRING = 'cubic-bezier(.3, 1.45, .5, 1)';

type Box = { left: number; top: number; width: number; height: number };

/** The keyframe that puts `el`, as laid out now, over `box`: same middle, same
 *  area, its own shape, so words on it never look stretched. */
export function onto(el: Element, box: Box): string {
  const at = el.getBoundingClientRect();
  const x = box.left + box.width / 2 - at.left - at.width / 2;
  const y = box.top + box.height / 2 - at.top - at.height / 2;
  return `translate(${x}px, ${y}px) scale(${Math.sqrt((box.width * box.height) / (at.width * at.height))})`;
}

/** A card changes size: its blank sheet grows out of the old place, then what is
 *  on it comes up where it belongs. Nothing on it is cut off, stretched or moved. */
export function morph(sheet: Element, contents: Element[], from: Box, ms = 450): Animation[] {
  const at = sheet.getBoundingClientRect();
  const old = `translate(${from.left - at.left}px, ${from.top - at.top}px) scale(${from.width / at.width}, ${from.height / at.height})`;
  return [
    sheet.animate([{ transformOrigin: '0 0', transform: old }, { transformOrigin: '0 0', transform: 'none' }], { duration: ms, easing: EASE }),
    ...contents.map(c => c.animate([{ opacity: 0 }, { opacity: 0, offset: 0.4 }, { opacity: 1 }], { duration: ms })),
  ];
}

/** The story's board as it was when it was left, so the dashboard's money card can
 *  grow out of the same spot. Used once; forgotten if the dashboard took too long. */
type HandOff = { box: Box; /** Dollars on it, and how many of them were the story's own lead. */ revenue: number; lead: number };
let board: (HandOff & { at: number }) | null = null;
export function handOff(el: Element | null, revenue = 0, lead = 0): void {
  board = el ? { box: el.getBoundingClientRect(), revenue, lead, at: Date.now() } : null;
}
export function takeHandOff(): HandOff | null {
  const from = board && Date.now() - board.at < 15_000 ? board : null;
  board = null;
  return from;
}

/** Set by the closing screen's Replay: the story opens on that scene and plays it. */
let replay = false;
export function askReplay(): void { replay = true; }
export function takeReplay(): boolean {
  const asked = replay;
  replay = false;
  return asked;
}
