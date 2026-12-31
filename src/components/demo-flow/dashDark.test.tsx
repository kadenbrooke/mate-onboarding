// The dark dashboard is the demo's alone, and leaves no color of the light one behind.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { Children, isValidElement, type ReactNode } from 'react';
import { cleanup, render } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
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
import * as theme from '@/lib/theme';
import { DASH_DARK_CSS, INKS, LABELS, MARKS, SURFACES, TONE } from './dashDark';
import { DashFlowChrome } from './DashFlowChrome';

beforeEach(() => { sessionStorage.clear(); });
afterEach(cleanup);

/** Every element a tree asks for, without running the components in it. */
const kinds = (node: ReactNode): unknown[] => Children.toArray(node).flatMap(n =>
  isValidElement<{ children?: ReactNode }>(n) ? [n.type, ...kinds(n.props.children)] : []);
const layout = async (sessionId: string) => DashLayout({ children: null, params: Promise.resolve({ sessionId }) });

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

  it('cannot reach a client: their layout never mounts it', async () => {
    expect(kinds(await layout('demo'))).toContain(DashFlowChrome);
    expect(kinds(await layout(DEMO_SESSION_ID))).toContain(DashFlowChrome);
    expect(kinds(await layout('9b2f4c1e-0000-4000-8000-000000000001'))).not.toContain(DashFlowChrome);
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
