// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;

// A small in-memory PostgREST: it applies the filters, the limit and the select
// list, so a query that asks for the wrong rows or columns fails here too.
const db = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, unknown>[]>,
  broken: null as string | null,
  counts: {} as Record<string, number>,
  spent: new Set<string>(),
}));

vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: () => ({
    from(table: string) {
      const tests: Array<(r: Row) => boolean> = [];
      let cols: string[] = [];
      let max = Infinity;
      const run = () => (db.broken === table
        ? { data: null, error: { message: 'down' } }
        : {
          data: (db.tables[table] ?? []).filter(r => tests.every(t => t(r))).slice(0, max)
            .map(r => Object.fromEntries(cols.map(c => {
              if (!(c in r)) throw new Error(`no column ${table}.${c}`);
              return [c, r[c]];
            }))),
          error: null,
        });
      const q = {
        select: (list: string) => { cols = list.split(',').map(c => c.trim()); return q; },
        eq: (c: string, v: unknown) => { tests.push(r => r[c] === v); return q; },
        gt: (c: string, v: string) => { tests.push(r => Date.parse(String(r[c])) > Date.parse(v)); return q; },
        limit: (n: number) => { max = n; return q; },
        maybeSingle: async () => {
          const { data, error } = run();
          if (data && data.length > 1) return { data: null, error: { message: 'more than one row' } };
          return { data: data?.[0] ?? null, error };
        },
        then: (ok: (v: unknown) => unknown) => Promise.resolve(run()).then(ok),
      };
      return q;
    },
    rpc: async (_fn: string, { p_scope, p_key, p_cap }: { p_scope: string; p_key: string; p_cap: number }) => {
      const k = `${p_scope}:${p_key}`;
      if (db.spent.has(p_scope) || (db.counts[k] ?? 0) >= p_cap) return { data: false, error: null };
      db.counts[k] = (db.counts[k] ?? 0) + 1;
      return { data: true, error: null };
    },
  }),
}));

import { GET } from './route';

const ID = '3f0c8a52-9f0e-4a53-8a4e-2f3b1c9d7e10';
const UNKNOWN = '11111111-2222-4333-8444-555555555555';
const PHONE = '+18015550123';
const GREETING = 'Hi, thanks for calling Smith Plumbing! What can we help you with?';
const get = (id = ID, ip = '203.0.113.7') =>
  GET(new Request(`http://x/api/demo/session/${id}`, { headers: { 'x-forwarded-for': ip } }), { params: Promise.resolve({ id }) });
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const scope = (name: string) => Object.entries(db.counts).filter(([k]) => k.startsWith(`${name}:`)).reduce((n, [, v]) => n + v, 0);

const session = (over: Row = {}): Row => ({
  id: ID, phone: PHONE, phone_code: '482913', website_url: 'https://smith.example', status: 'ready',
  fr_config: { system_prompt: 'SECRET PROMPT', greeting: GREETING, business_name: 'Smith Plumbing' },
  brand: { logo_url: 'https://smith.example/logo.png', colors: { primary: '#1F6FEB', source: 'css' } },
  created_at: ago(5), expires_at: ago(-60), ...over,
});
const us = (content: string) => ({ role: 'assistant', content });
const them = (content: string) => ({ role: 'user', content });
/** The phone's one thread. By default it was first written and last written a minute ago. */
const thread = (messages: unknown[], over: Row = {}): Row => ({
  from_number: PHONE, business: 'fr_demo', messages, reply_count: 0, created_at: ago(1), updated_at: ago(1), ...over,
});
const only = (s: Row, ...threads: Row[]) => { db.tables = { demo_sessions: [s], demo_sms_conversations: threads }; };
const view = async () => (await get()).json();
const NOT_SENT = { status: 'ready', sent: false, text: null };

beforeEach(() => {
  only(session());
  db.broken = null;
  db.counts = {};
  db.spent = new Set();
});

describe('what comes back', () => {
  it('is five fields, with nothing private and no logo', async () => {
    only(session({ status: 'texted' }));
    const res = await get();
    const raw = await res.text();
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(JSON.parse(raw)).toEqual({
      status: 'texted', businessName: 'Smith Plumbing', color: '#1f6feb', sent: true, text: GREETING,
    });
    expect(raw).not.toMatch(/8015550123|482913|SECRET|smith\.example/);
  });

  it('is the greeting once the thread shows it went out', async () => {
    only(session(), thread([us(GREETING)]));
    expect(await view()).toMatchObject({ status: 'ready', sent: true, text: GREETING });
  });

  it('is still the greeting after the prospect has replied', async () => {
    only(session(), thread([us(GREETING), them('Leaky tap'), us('PRIVATE REPLY')]));
    expect(await view()).toMatchObject({ sent: true, text: GREETING });
  });

  it('says only "sent" for a voicemail text, which quotes the caller', async () => {
    only(session(), thread([them('[voicemail] PRIVATE burst pipe'), us('PRIVATE sorry about the pipe')]));
    const raw = await (await get()).text();
    expect(JSON.parse(raw)).toMatchObject({ status: 'ready', sent: true, text: null });
    expect(raw).not.toContain('PRIVATE');
  });

  it('sees the hang-up catch-all add its greeting to an older thread (polly/am5-reply-fix)', async () => {
    only(session(), thread([them('hi'), us('PRIVATE'), us(GREETING)], { created_at: ago(900), reply_count: 7 }));
    expect(await view()).toMatchObject({ sent: true, text: GREETING });
  });
});

describe('a phone that belongs to someone else', () => {
  const LIVE = [us('Hi from Other Co'), them('PRIVATE my address is 1 Elm St'), us('PRIVATE see you there')];

  it.each<[string, Row]>([
    ['an ongoing thread, written to since', thread(LIVE, { created_at: ago(900) })],
    ['a thread that opened with the very same greeting', thread([us(GREETING), ...LIVE.slice(1)], { created_at: ago(900) })],
    ['a voicemail thread they have replied to since', thread([them('[voicemail] PRIVATE'), us('PRIVATE'), ...LIVE.slice(1)], { created_at: ago(900) })],
    ['a thread nobody has touched since', thread([us(GREETING)], { created_at: ago(900), updated_at: ago(30) })],
    ['a thread that began since but is another business\'s', thread(LIVE)],
  ])('gives away nothing from %s', async (_name, theirs) => {
    only(session(), theirs);
    const raw = await (await get()).text();
    expect(JSON.parse(raw)).toMatchObject(NOT_SENT);
    expect(raw).not.toMatch(/PRIVATE|Other Co/);
  });

  it('is never read for another phone, or for the other demo on the same table', async () => {
    only(session(), thread([us(GREETING)], { from_number: '+18015559999' }), thread([us(GREETING)], { business: '3tr' }));
    expect(await view()).toMatchObject(NOT_SENT);
  });

  it('claims nothing once the same phone has a newer session', async () => {
    only(session(), thread([us(GREETING)]));
    db.tables.demo_sessions.push(session({ id: UNKNOWN, created_at: ago(2) }));
    expect(await view()).toMatchObject(NOT_SENT);
    // An older session, or a newer one on another phone, changes nothing.
    db.tables.demo_sessions[1] = session({ id: UNKNOWN, created_at: ago(50) });
    db.tables.demo_sessions.push(session({ id: 'x', phone: '+18015559999', created_at: ago(1) }));
    expect(await view()).toMatchObject({ sent: true });
  });
});

describe('ids and limits', () => {
  it('gives an expired id and a made-up one the same answer', async () => {
    only(session({ expires_at: ago(1) }));
    const [expired, unknown] = [await get(), await get(UNKNOWN)];
    expect([expired.status, unknown.status]).toEqual([404, 404]);
    expect(await expired.text()).toBe(await unknown.text());
  });

  it.each(['abc', '1', `${ID}0`, "' or 1=1"])('rejects the bad id %s before touching the database', async id => {
    expect((await get(id)).status).toBe(400);
    expect(db.counts).toEqual({});
  });

  it('charges a made-up id to its caller only, never to the shared budget', async () => {
    for (let i = 0; i < 5; i++) await get(UNKNOWN);
    expect([scope('demo_read_caller'), scope('demo_read_session'), scope('demo_read_global')]).toEqual([5, 0, 0]);
    await get();
    expect(scope('demo_read_global')).toBe(1);
  });

  it('shuts out one caller without shutting out the next, and stores no address', async () => {
    vi.stubEnv('DEMO_READ_MAX_PER_CALLER_PER_DAY', '3');
    for (let i = 0; i < 3; i++) await get(UNKNOWN, '198.51.100.1');
    expect((await get(ID, '198.51.100.1')).status).toBe(429);
    expect((await get(ID, '203.0.113.7')).status).toBe(200);
    expect(Object.keys(db.counts).join()).not.toMatch(/198\.51|203\.0/);
    vi.unstubAllEnvs();
  });

  it.each(['demo_read_caller', 'demo_read_session', 'demo_read_global'])('answers 429 when %s is spent', async s => {
    db.spent.add(s);
    const res = await get();
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: 'Too many requests' });
  });

  it('answers 503, not 404, when the session read fails', async () => {
    db.broken = 'demo_sessions';
    expect((await get()).status).toBe(503);
  });

  it('claims nothing when the thread read fails', async () => {
    only(session(), thread([us(GREETING)]));
    db.broken = 'demo_sms_conversations';
    expect(await view()).toMatchObject(NOT_SENT);
  });
});
