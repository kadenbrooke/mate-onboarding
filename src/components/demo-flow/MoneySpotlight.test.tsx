import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { MONEY_CARD_ID, MoneySpotlight } from './MoneySpotlight';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); delete (Element.prototype as Partial<Element>).animate; document.body.innerHTML = ''; });

it('stops its closing animations when the page goes away under it', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  const running: Array<{ cancel: ReturnType<typeof vi.fn> }> = [];
  Element.prototype.animate = vi.fn(() => { const a = { cancel: vi.fn(), onfinish: null }; running.push(a); return a as unknown as Animation; });
  Element.prototype.scrollIntoView = vi.fn();
  const real = document.body.appendChild(document.createElement('div'));
  real.id = MONEY_CARD_ID;
  Object.defineProperty(real, 'offsetParent', { value: document.body });

  const { unmount } = render(<MoneySpotlight reactivation={{ contacted: 240, replied: 31, rebooked: 9, recovered_cents: 314100 } as never} />);
  fireEvent.click(screen.getByText('Explore'));
  expect(running).toHaveLength(2);
  running.forEach(a => expect(a.cancel).not.toHaveBeenCalled());
  unmount();
  running.forEach(a => expect(a.cancel).toHaveBeenCalled());
});
