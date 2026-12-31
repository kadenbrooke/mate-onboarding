// The dark dashboard is the demo's alone, and leaves no color of the light one behind.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { Children, isValidElement, type ReactNode } from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { hydrateRoot } from 'react-dom/client';
import { renderToStaticMarkup, renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const query = vi.hoisted(() => {
  const q: Record<string, unknown> = {};
  for (const k of ['from', 'select', 'eq', 'is']) q[k] = () => q;
  q.maybeSingle = async () => ({ data: null });
  q.then = (done: (v: unknown) => void) => done({ count: 0 });
  return q;
});
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: () => query }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: { getUser: async () => ({ data: { user: null } }) } }) }));
vi.mock('@/lib/supabase/tenancy', () => ({ routeSession: () => ({ served: true }) }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), prefetch: vi.fn() }), usePathname: () => '/dash/demo',
  useSearchParams: () => new URLSearchParams(window.location.search), notFound: vi.fn(), redirect: vi.fn(),
}));

import DashLayout from '@/app/dash/[sessionId]/layout';
import { DashEditingProvider } from '@/lib/dashEditing';
import { DEMO_SESSION_ID } from '@/lib/portal/demo';
import { AGENT_COLORS, BRAND_RAMP, SERVICE_RAMP, SOURCE_COLORS } from '@/lib/metrics/colors';
import * as theme from '@/lib/theme';
import { ComingSoon } from '@/components/dash/ComingSoon';
import { CARD, DASH_DARK_CSS, INKS, LABELS, MARKS, SURFACES, TONE } from './dashDark';
import { DashFirstPaint, DashFlowChrome } from './DashFlowChrome';

beforeEach(() => { sessionStorage.clear(); });
afterEach(cleanup);

/** Every element a tree asks for, without running the components in it. */
const kinds = (node: ReactNode): unknown[] => Children.toArray(node).flatMap(n =>
  isValidElement<{ children?: ReactNode }>(n) ? [n.type, ...kinds(n.props.children)] : []);
const layout = async (sessionId: string) => DashLayout({ children: null, params: Promise.resolve({ sessionId }) });

const PAGE = <><DashFirstPaint /><DashEditingProvider><DashFlowChrome /></DashEditingProvider></>;

describe('where the dark dashboard is', () => {
  const draw = (search: string) => {
    window.history.replaceState(null, '', `/dash/demo${search}`);
    return render(<DashEditingProvider><DashFlowChrome /></DashEditingProvider>).container;
  };

  it('is there when the demo opens the dashboard, and only then', () => {
    expect(draw('').innerHTML).toBe('');
    expect(draw('?flow=1').innerHTML).toContain(TONE.bg);
    expect([...document.querySelectorAll('style')].map(x => x.textContent)).toContain(DASH_DARK_CSS);
  });

  it('is there before the first paint after a refresh, on an entry the demo has marked and no other', () => {
    const firstPaint = (state: unknown) => {
      window.history.replaceState(state, '', '/dash/demo');
      document.head.innerHTML = '';
      const served = document.createElement('div');
      served.innerHTML = renderToString(PAGE);
      for (const x of served.querySelectorAll('script')) new Function(x.textContent!)();
      return document.head.textContent;
    };
    for (const state of [null, {}, { demoRun: 'x' }, { demoDash: 'true' }]) expect(firstPaint(state)).toBe('');
    expect(firstPaint({ demoDash: true })).toBe(DASH_DARK_CSS);
    // Once the page is running it draws its own, and this one goes.
    draw('?flow=1');
    expect(document.head.textContent).toBe('');
  });

  it('never lets go of the first paint before its own rules are drawn', async () => {
    window.history.replaceState({ demoDash: true }, '', '/dash/demo');
    document.head.innerHTML = '';
    const page = document.body.appendChild(document.createElement('div'));
    page.innerHTML = renderToString(PAGE);
    new Function(page.querySelector('script')!.textContent!)();
    const dark = () => [...document.querySelectorAll('style')].filter(x => x.textContent === DASH_DARK_CSS).length;
    expect(dark()).toBe(1);
    // Looked at after every single removal, not only once React is done.
    const seen: number[] = [];
    const { remove } = Element.prototype;
    const { removeChild } = Node.prototype;
    const spies = [
      vi.spyOn(Element.prototype, 'remove').mockImplementation(function (this: Element) { remove.call(this); seen.push(dark()); }),
      vi.spyOn(Node.prototype, 'removeChild').mockImplementation(function <T extends Node>(this: Node, child: T) { removeChild.call(this, child); seen.push(dark()); return child; }),
    ];
    const root = await act(async () => hydrateRoot(page, PAGE));
    spies.forEach(x => x.mockRestore());
    expect(seen.length).toBeGreaterThan(0);
    expect(Math.min(...seen)).toBeGreaterThan(0);
    expect(document.getElementById('demo-first-paint')).toBeNull();
    expect(dark()).toBe(1);
    await act(async () => root.unmount());
    page.remove();
  });

  it('cannot reach a client: their layout never mounts it', async () => {
    expect(kinds(await layout('demo'))).toContain(DashFlowChrome);
    // Asked before the light frame, which a slow phone can paint on its own.
    expect(kinds(await layout('demo'))[1]).toBe(DashFirstPaint);
    expect(kinds(await layout(DEMO_SESSION_ID))).toContain(DashFlowChrome);
    expect(kinds(await layout('9b2f4c1e-0000-4000-8000-000000000001'))).not.toContain(DashFlowChrome);
    expect(kinds(await layout('9b2f4c1e-0000-4000-8000-000000000001'))).not.toContain(DashFirstPaint);
  });

  it('is imported by the demo alone', () => {
    const users = readdirSync('src', { recursive: true, encoding: 'utf8' })
      .filter(f => /\.tsx?$/.test(f) && !/\.test\./.test(f) && /from '.*\/dashDark'/.test(readFileSync(path.join('src', f), 'utf8')));
    expect(users).toEqual([path.join('components', 'demo-flow', 'DashFlowChrome.tsx')]);
  });
});

describe('what it covers', () => {
  /** The rules that match an element written this way, by the server and by the browser. */
  const hits = (style: React.CSSProperties) => {
    const served = document.createElement('div');
    served.innerHTML = renderToStaticMarkup(<i style={style} />);
    const live = render(<i style={style} />).container.firstElementChild!;
    const rules = [...DASH_DARK_CSS.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^}]*)\}/g)];
    return [served.firstElementChild!, live].map(el => rules.filter(([, sel]) => el.matches(sel.trim())).map(([, , body]) => body).join(' '));
  };

  it.each([...Object.entries(SURFACES), ...Object.entries(MARKS)])('puts %s behind things as %s', (from, to) => {
    for (const css of hits({ background: from })) expect(css).toContain(`background: ${to}`);
  });
  it.each(Object.entries(INKS))('writes words in %s as %s', (from, to) => {
    for (const css of hits({ fontSize: 12, color: from })) expect(css).toMatch(new RegExp(`(^|\\s)color: ${to}`));
  });
  it('tells the color of words from the color behind them', () => {
    for (const css of hits({ background: theme.TEXT_DARK, color: '#fff' })) expect(css).not.toContain(`color: ${TONE.text}`);
    for (const css of hits({ borderColor: theme.TEXT_MUTED })) expect(css.trim()).toBe('');
  });

  const light = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => (v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4));
    return .2126 * r + .7152 * g + .0722 * b;
  };
  const contrast = (a: string, b: string) => {
    const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x);
    return (hi + .05) / (lo + .05);
  };
  /** The last value a rule sets for `prop` on this element. */
  const set = (el: Element, prop: string) => [...DASH_DARK_CSS.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^}]*)\}/g)]
    .filter(([, sel]) => el.matches(sel.trim())).map(([, , body]) => body.match(new RegExp(`(?:^|[\\s;])${prop}: ([^;!]+)`))?.[1].trim()).filter(Boolean).at(-1);

  it.each([...new Set([SOURCE_COLORS, AGENT_COLORS, SERVICE_RAMP, BRAND_RAMP].flatMap(c => Object.values(c)))])('can be read in a ring, pointed at a part in %s', color => {
    const { container } = render(<svg><text fill={color}>26</text></svg>);
    expect(contrast(set(container.querySelector('text')!, 'fill')!, CARD)).toBeGreaterThanOrEqual(4.5);
  });
  it('can be read on the Coming soon badge', () => {
    render(<ComingSoon zoneLabel="Reputation" description="Later" />);
    const badge = screen.getByText('Coming soon');
    expect(contrast(set(badge, 'color')!, set(badge, 'background')!)).toBeGreaterThanOrEqual(4.5);
  });
  it('can be read on days still ahead and agents not running yet', () => {
    const { container } = render(<><i data-testid="day-cell-30" style={{ opacity: 0.6 }} /><i data-testid="crew-row-x" data-live="false" style={{ opacity: 0.65 }} /></>);
    for (const el of container.children) expect(Number(set(el, 'opacity'))).toBeGreaterThanOrEqual(.85);
  });

  it('knows every color the dashboard is written in', () => {
    const known = new Set([theme.BORDER_SOFT, ...[SURFACES, INKS, MARKS, LABELS].flatMap(m => Object.keys(m))]);
    // Fine on a dark card as they are, or only ever part of a gradient or a dark card.
    const fine = ['#ffffff', '#ede6e6', '#1d1d1d', '#e14d1a', '#b8400f', '#a0340f', '#b86a4a', '#b8b0a4', '#c98a4a', '#e1774d', '#2e8f5a', '#b3701c', '#c08a0a'];
    const used = Object.values(theme).map(String).filter(v => /^#[0-9a-f]{3,6}$/.test(v));
    const dir = 'src/components/dash';
    for (const f of readdirSync(dir, { recursive: true, encoding: 'utf8' })) {
      if (!/\.tsx?$/.test(f) || /\.test\./.test(f)) continue;
      used.push(...readFileSync(path.join(dir, f), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '').match(/#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b/g) ?? []);
    }
    expect([...new Set(used)].filter(c => !known.has(c) && !fine.includes(c))).toEqual([]);
  });

  it('is in the same tones as the rest of the demo', () => {
    const css = readFileSync('src/components/demo-flow/flow.module.css', 'utf8');
    for (const [name, value] of Object.entries(TONE)) {
      const token = { orDeep: 'or-deep', deep: 'case' }[name] ?? name;
      expect(css).toMatch(new RegExp(`--${token}: ${value};`));
    }
  });
});
