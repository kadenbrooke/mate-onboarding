// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({
  session: null as Record<string, unknown> | null,
  sessionError: null as unknown,
  convo: null as Record<string, unknown> | null,
  newer: [] as Record<string, unknown>[],
  bump: vi.fn(),
}));

// The two demo_sessions reads end differently: the session itself with
// maybeSingle(), the "started another demo since?" lookup with limit().
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: () => ({
    from(table: string) {
      const q = {
        select: () => q, eq: () => q, gt: () => q,
        limit: async () => ({ data: h.newer, error: null }),
        maybeSingle: async () => (table === 'demo_sessions'
          ? { data: h.session, error: h.sessionError } : { data: h.convo, error: null }),
      };
      return q;
    },
  }),
}));
vi.mock('@/lib/demo/counter', () => ({ bumpCounter: h.bump }));

import { GET } from './route';

const ID = '3f0c8a52-9f0e-4a53-8a4e-2f3b1c9d7e10';
const get = (id = ID) => GET(new Request(`http://x/api/demo/session/${id}`), { params: Promise.resolve({ id }) });
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();

const session = (over: Row = {}): Row => ({
  phone: '+18015550123', phone_code: '482913', website_url: 'https://smith.example', status: 'ready',
  fr_config: { system_prompt: 'SECRET PROMPT', greeting: 'Sorry we missed you!', business_name: 'Smith Plumbing' },
  brand: { logo_url: 'https://smith.example/logo.png', colors: { primary: '#1F6FEB', source: 'css' } },
  created_at: ago(5), expires_at: ago(-60), ...over,
});

beforeEach(() => {
  h.session = session();
  h.sessionError = null;
  h.convo = null;
  h.newer = [];
  h.bump.mockReset().mockResolvedValue(true);
});

describe('GET /api/demo/session/[id]', () => {
  it('returns five fields and nothing private', async () => {
    h.session = session({ status: 'texted' });
    const res = await get();
    const raw = await res.text();
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(JSON.parse(raw)).toEqual({
      status: 'texted', businessName: 'Smith Plumbing', logoUrl: 'https://smith.example/logo.png',
      color: '#1f6feb', text: 'Sorry we missed you!',
    });
    expect(raw).not.toMatch(/8015550123|482913|SECRET|website/);
  });

  it('sees a voicemail text through the seeded conversation while the session is still ready', async () => {
    h.convo = {
      messages: [{ role: 'user', content: '[voicemail] leak' }, { role: 'assistant', content: 'About that leak?' }],
      reply_count: 0, updated_at: ago(1),
    };
    expect(await (await get()).json()).toMatchObject({ status: 'texted', text: 'About that leak?' });
  });

  it('ignores a conversation that belongs to another demo on the same phone', async () => {
    h.convo = { messages: [{ role: 'assistant', content: 'old' }], reply_count: 0, updated_at: ago(30) };
    expect(await (await get()).json()).toMatchObject({ status: 'ready', text: null });
    h.convo.updated_at = ago(1);
    h.newer = [{ id: 'later' }];
    expect(await (await get()).json()).toMatchObject({ status: 'ready', text: null });
  });

  it('answers 410 once the 24 hours are up', async () => {
    h.session = session({ expires_at: ago(1) });
    const res = await get();
    expect(res.status).toBe(410);
    expect(await res.json()).toEqual({ error: 'Expired' });
  });

  it.each(['abc', '1', `${ID}0`, "' or 1=1"])('rejects the bad id %s before touching the database', async id => {
    expect((await get(id)).status).toBe(400);
    expect(h.bump).not.toHaveBeenCalled();
  });

  it('answers 404 for an unknown id and does not count it per session', async () => {
    h.session = null;
    expect((await get()).status).toBe(404);
    expect(h.bump).toHaveBeenCalledTimes(1);
  });

  it.each(['demo_read_global', 'demo_read_session'])('answers 429 when %s is spent', async scope => {
    h.bump.mockImplementation(async (_db, s) => s !== scope);
    const res = await get();
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: 'Too many requests' });
  });

  it('answers 503, not 404, when the read fails', async () => {
    h.session = null;
    h.sessionError = { message: 'down' };
    expect((await get()).status).toBe(503);
  });
});
