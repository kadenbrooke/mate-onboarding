// The story's order (cause, then the board), and who can reach what in it.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), prefetch: vi.fn() }), usePathname: () => '/demo/story' }));

import { takeHandOff } from './motion';
import { Story } from './Story';

const open = (scene: number) => { window.history.replaceState(null, '', `/demo/story#${scene}`); return render(<Story />); };
const next = () => fireEvent.click(screen.getByLabelText('Next scene'));
const back = () => fireEvent.click(screen.getByLabelText('Previous scene'));
const tile = (name: string) => screen.getByRole('group', { name });
const before = (el: HTMLElement) => el.querySelector<HTMLElement>('[data-was]');
const landsAt = (nth = 0) => Number(document.querySelectorAll<HTMLElement>('[data-at]')[nth].dataset.at);

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('fetch', vi.fn(async () => new Response('page')));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('the board waits for its cause', () => {
  it.each([
    { scene: 2, cause: 0, now: ['New leads: 1', 'Response time: 47 seconds'], was: ['0', '-'] },
    { scene: 4, cause: 0, now: ['Jobs booked: 1', 'Revenue booked: $349'], was: ['0', '$0'] },
    { scene: 5, cause: 3, now: ['Reviews: 1, 5 stars', 'Referrals: 1'], was: ['0', '0'] },
  ])('scene $scene keeps the last value until its text lands', ({ scene, cause, now, was }) => {
    open(scene - 1);
    next();
    now.forEach((name, i) => {
      const old = before(tile(name))!; // the name read out is already the final value
      expect(old).toHaveTextContent(was[i]);
      expect(old.closest('[aria-hidden]')).not.toBeNull();
      expect(Number(old.dataset.was)).toBeGreaterThan(landsAt(cause));
    });
    expect(document.querySelectorAll('[data-was]')).toHaveLength(now.length); // nothing else moves
  });

  it('a review counts only after Jordan says it is left, which is after being asked', () => {
    open(4);
    next();
    const texts = [...document.querySelectorAll<HTMLElement>('[data-at]')];
    expect(texts[2]).toHaveTextContent('Could you find us on Google and leave a review?');
    expect(texts[3]).toHaveTextContent('Done!');
    const done = Number(texts[3].dataset.at);
    expect(Number(before(tile('Reviews: 1, 5 stars'))!.dataset.was)).toBeGreaterThan(done);
    // Google lights in between: after "Done!", before the count.
    const css = readFileSync(path.join(__dirname, 'story.module.css'), 'utf8');
    const lit = Number(css.match(/\.outOn \{[^}]*animation: light \S+ ([\d.]+)s/)![1]);
    expect(lit).toBeGreaterThan(done);
    expect(lit).toBeLessThan(Number(before(tile('Reviews: 1, 5 stars'))!.dataset.was));
  });

  it('the referral is asked for in a text of its own once the review counts, and counts once Jordan has sent someone', () => {
    open(4);
    next();
    const [ask, reply] = [...document.querySelectorAll<HTMLElement>('[data-at]')].slice(4);
    expect([ask.dataset.who, reply.dataset.who]).toEqual(['b', 'c']);
    expect(ask).toHaveTextContent('One more thing: know anyone else who needs pest control? Send them our way!');
    expect(reply).toHaveTextContent('My neighbor Riley has ants too. Just passed along your number!');
    const at = (el: HTMLElement) => Number(el.dataset.at);
    const count = (name: string) => Number(before(tile(name))!.dataset.was);
    expect(at(ask)).toBeGreaterThan(count('Reviews: 1, 5 stars'));
    expect(at(reply) - at(ask)).toBeGreaterThanOrEqual(2.5); // time to read it
    const css = readFileSync(path.join(__dirname, 'story.module.css'), 'utf8');
    const lit = Number(css.match(/\.outNext \{ animation-delay: ([\d.]+)s/)![1]);
    expect(lit).toBeGreaterThan(at(reply));
    expect(lit).toBeLessThan(count('Referrals: 1'));
  });

  it('the picture has the referral beside the Google review, and neither costs or pays anything', () => {
    open(5);
    const picture = screen.getByRole('img', { name: /left a review on Google and referred a neighbor/ });
    expect([...picture.querySelectorAll('small')].map(x => x.parentElement!.textContent)).toEqual(['Google4-5', 'Referral4-5', 'Owner1-3']);
    const said = `${screen.getByRole('log').textContent} ${screen.getByText(/^Scene 5 of 8/).textContent}`;
    expect(said).toMatch(/Riley/);
    expect(said).not.toMatch(/\$|% ?off|discount|reward|gift|credit|bonus|free\b|\d{3}-\d{4}/i);
  });

  it.each([[6, '$349'], [8, '$3,490']])('scene %i counts one review and one referral, which adds no revenue', (scene, revenue) => {
    open(scene);
    expect(tile('Reviews: 1, 5 stars').nextElementSibling).toBe(tile('Referrals: 1'));
    expect(tile(`Revenue booked: ${revenue}`)).toBeInTheDocument();
    if (scene === 6) expect(screen.getByText(/one 5-star review and 1 referral/)).toBeInTheDocument();
  });

  it('the last scene goes from $349 to $3,490 once the ninth booking is down', () => {
    open(7);
    next();
    expect(before(tile('Revenue booked: $3,490'))).toHaveTextContent('$349');
    expect(before(tile('Jobs booked: 10'))).toHaveTextContent('1');
    expect(Number(before(tile('Jobs booked: 10'))!.dataset.was)).toBeCloseTo(2.8);
  });

  it('going back, or opening a scene directly, shows only the final values', () => {
    open(5);
    expect(document.querySelector('[data-was]')).toBeNull();
    back();
    expect(tile('Revenue booked: $349')).toBeInTheDocument();
    expect(document.querySelector('[data-was]')).toBeNull();
  });
});

it('nobody is sent a link to Google, in any scene', () => {
  for (let scene = 1; scene <= 8; scene++) {
    open(scene);
    const all = `${document.body.textContent} ${[...document.querySelectorAll('[aria-label]')].map(e => e.getAttribute('aria-label')).join(' ')}`;
    expect(all).not.toMatch(/\blinks?\b|https?:|www\.|share it|lands on Google|goes to Google/i);
    for (const text of document.querySelectorAll('[data-who]')) {
      expect(text.querySelector('a, button, [class*=link]')).toBeNull();
      if (/Google/.test(text.textContent!)) expect(text).toHaveTextContent(/^Thank you! Could you find us on Google and leave a review\?$/);
    }
    cleanup();
  }
});

describe('what a screen reader and a keyboard get', () => {
  it('hears about the 31 and the 9 only when they happen', () => {
    open(7);
    const said = () => [...document.querySelectorAll('main [aria-label]')].map(e => e.getAttribute('aria-label')).join(' ');
    expect(said()).toMatch(/240/);
    expect(said()).not.toMatch(/\b31\b|\b9\b/);
    next();
    expect(said()).toMatch(/31 replied and 9 booked/);
  });

  it('has the scene dots as buttons on a laptop only; a phone draws the place and says it', () => {
    open(3);
    const place = document.querySelector('[data-place]')!;
    expect(place).toHaveAttribute('aria-hidden', 'true');
    expect(place.querySelector('button, a, [tabindex]')).toBeNull();
    expect(screen.getByText(/^Scene 3 of 8\./)).toBeInTheDocument();
    // Buttons that are not displayed are out of the tab order too.
    const css = readFileSync(path.join(__dirname, 'story.module.css'), 'utf8');
    const wide = css.indexOf('@media (min-width: 900px) and (min-height: 501px) {');
    const [phone, laptop] = [css.slice(0, wide), css.slice(wide)];
    expect(phone).toMatch(/\.scenes \{ display: none; \}/);
    expect(laptop).toMatch(/\.scenes \{ display: flex;/);
  });

  it('keeps the focus in the scene when the conversation it was in goes away', () => {
    open(5);
    act(() => screen.getByRole('log').focus());
    next(); // the fourth agent has no phone
    expect(screen.queryByRole('log')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('main'));
  });

  it('leaves the focus on Next when that is what was used', () => {
    open(5);
    const button = screen.getByLabelText('Next scene');
    act(() => button.focus());
    fireEvent.click(button);
    expect(document.activeElement).toBe(button);
  });
});

describe('going to the dashboard', () => {
  const marker = async () => { await act(async () => { fireEvent.click(screen.getByLabelText(/Step 3 of 4/)); }); };
  it('hands the board over from the last scene only', async () => {
    takeHandOff();
    open(2);
    await marker();
    expect(takeHandOff()).toBeNull();
    cleanup();
    open(8);
    await marker();
    expect(takeHandOff()).not.toBeNull();
  });
});
