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

/** Where the story's board was when it was left, so the dashboard's money card can
 *  start from the same spot. Used once; forgotten if the dashboard took too long. */
let board: { box: Box; at: number } | null = null;
export function handOff(el: Element | null): void {
  board = el ? { box: el.getBoundingClientRect(), at: Date.now() } : null;
}
export function takeHandOff(): Box | null {
  const from = board && Date.now() - board.at < 15_000 ? board.box : null;
  board = null;
  return from;
}
