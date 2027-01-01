import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { createFakeDb, seedTenants, USERS, TENANT_A, TENANT_B, DEMO, type FakeDb } from '@/test/fakeSupabase';

// The real access gate (assertAssistantAccess -> api-gate -> dash-access) and
// the route's chat-ownership guard run against an in-memory DB. The fake
// honours every eq() filter, so a gate that looked up the wrong user or the
// wrong session would get the wrong answer here and fail these tests.
const h = vi.hoisted(() => ({
  db: null as unknown as FakeDb,
  user: null as { id: string; email: string } | null,
}));
vi.mock('@/lib/supabase/service', () => {
  const m = { createServiceClient: () => h.db.client };
  // Shared mode: logins and data are the same project, so the control client is the same fake.
  return { ...m, createControlServiceClient: m.createServiceClient };
});
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: h.user } }) } }),
}));

// The LLM is never really called. Returning ok:false makes an allowed request
// end at 502 right after the gate, which proves it got past authorization.
vi.mock('@/lib/demo/portkey', () => ({
  portkeyChatStream: vi.fn(() =>
    Promise.resolve({ ok: false, body: null } as { ok: boolean; body: ReadableStream | null })
  ),
}));

import { portkeyChatStream } from '@/lib/demo/portkey';
import { POST } from './route';
import { CLIENT_LEADS, CLIENT_PROMPT, CLIENT_ROWS } from '@/lib/assistant/clientPrompt.fixture';

const req = (body: unknown) =>
  new Request('http://x/api/assistant/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
const send = (session_id: string, chat_id: string) =>
  POST(req({ session_id, chat_id, content: 'hi' }) as never);

const writesTo = (table: string) => h.db.writes.filter(w => w.table === table);

// The demo's prompt splits leads at 30 days old, so these tests need a fixed today.
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime('2027-01-01T18:00:00Z'); });
afterEach(() => { vi.useRealTimers(); });

beforeEach(() => {
  vi.clearAllMocks();
  h.db = createFakeDb({
    ...seedTenants(),
    assistant_chats: [
      { id: 'chat-a', session_id: TENANT_A },
      { id: 'chat-b', session_id: TENANT_B },
      { id: 'chat-demo', session_id: DEMO },
    ],
    assistant_messages: [],
  });
  h.user = null;
});

describe('POST /api/assistant/chat', () => {
  it('returns 400 for unparseable body', async () => {
    const res = await POST(
      new Request('http://x/api/assistant/chat', { method: 'POST', body: 'not-json' }) as never
    );
    expect(res.status).toBe(400);
    expect(h.db.writes).toEqual([]);
    expect(portkeyChatStream).not.toHaveBeenCalled();
  });

  it('returns 400 when required fields are missing', async () => {
    const res = await POST(req({}) as never);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('session_id, chat_id, content required');
    expect(h.db.writes).toEqual([]);
  });

  it('rejects a real session with no signed-in user → 401', async () => {
    const res = await send(TENANT_A, 'chat-a');
    expect(res.status).toBe(401);
    expect((await res.json()).error).toBe('Sign in required.');
    // Never reached the ownership guard or any write.
    expect(h.db.reads.some(r => r.table === 'assistant_chats')).toBe(false);
    expect(h.db.writes).toEqual([]);
    expect(portkeyChatStream).not.toHaveBeenCalled();
  });

  it('rejects a member of ANOTHER tenant → 403 (IDOR)', async () => {
    h.user = USERS.memberB;
    const res = await send(TENANT_A, 'chat-a');
    expect(res.status).toBe(403);
    expect(h.db.writes).toEqual([]);
    expect(portkeyChatStream).not.toHaveBeenCalled();
  });

  it('a member of tenant A gets 403 on tenant B, so membership is per session', async () => {
    h.user = USERS.memberA;
    expect((await send(TENANT_B, 'chat-b')).status).toBe(403);
    expect(h.db.writes).toEqual([]);
  });

  it('checks the signed-in user and the requested session, not some other row', async () => {
    h.user = USERS.memberA;
    await send(TENANT_A, 'chat-a');
    expect(h.db.reads).toContainEqual({
      table: 'portal_members', columns: 'role',
      filters: [['user_id', USERS.memberA.id], ['session_id', TENANT_A]],
    });
    expect(h.db.reads).toContainEqual({
      table: 'portal_access', columns: 'client_slug',
      filters: [['email', USERS.memberA.email], ['client_slug', 'mate']],
    });
  });

  it('a user whose id matches no membership and whose email is not internal → 403', async () => {
    h.user = { id: 'stranger', email: 'stranger@client-a.test' };
    expect((await send(TENANT_A, 'chat-a')).status).toBe(403);
  });

  it('lets a member of the session through the gate', async () => {
    h.user = USERS.memberA;
    const res = await send(TENANT_A, 'chat-a');
    expect(portkeyChatStream).toHaveBeenCalledTimes(1);
    expect(res.status).toBe(502);
    expect(writesTo('assistant_messages')).toEqual([
      expect.objectContaining({ op: 'insert', values: { chat_id: 'chat-a', role: 'user', content: 'hi' } }),
    ]);
  });

  it('lets an internal user through the gate', async () => {
    h.user = USERS.internal;
    await send(TENANT_B, 'chat-b');
    expect(portkeyChatStream).toHaveBeenCalledTimes(1);
  });

  it('a member cannot pair their own session with another tenant chat_id → 404', async () => {
    h.user = USERS.memberA;
    const res = await send(TENANT_A, 'chat-b');
    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe('chat not found');
    expect(h.db.writes).toEqual([]);
    expect(portkeyChatStream).not.toHaveBeenCalled();
  });

  it('the public demo session cannot reach another tenant chat_id → 404', async () => {
    const res = await send(DEMO, 'chat-a');
    expect(res.status).toBe(404);
    expect(h.db.writes).toEqual([]);
    expect(portkeyChatStream).not.toHaveBeenCalled();
  });

  it('keeps a demo visitor\'s own conversation going: the page sends its chat id, the server has the rest', async () => {
    h.db.tables.assistant_messages.push(
      { chat_id: 'chat-demo', role: 'user', content: 'How are my leads?' },
      { chat_id: 'chat-demo', role: 'assistant', content: 'Good.' },
    );
    await send(DEMO, 'chat-demo');
    expect(portkeyChatStream).toHaveBeenCalledWith(expect.objectContaining({ messages: [
      { role: 'user', content: 'How are my leads?' }, { role: 'assistant', content: 'Good.' }, { role: 'user', content: 'hi' },
    ] }));
  });

  describe('the system prompt', () => {
    const OTHER_DEMO = 'eeeeeeee-0000-4000-8000-000000000005';
    const system = () => (vi.mocked(portkeyChatStream).mock.calls[0] as unknown as [{ system: string }])[0].system;
    const seed = (session_id: string) => {
      h.db.tables.client_leads = CLIENT_LEADS.map(l => ({ ...l, session_id, is_test: false }));
      h.db.tables.client_lead_revenue_by_source = CLIENT_ROWS.map(r => ({ ...r, session_id }));
      h.db.tables.onboarding_sessions = h.db.tables.onboarding_sessions.filter(s => s.id !== session_id);
      h.db.tables.onboarding_sessions.push({ id: session_id, is_demo: session_id !== TENANT_A, collected: { company: { name: 'Sample Paving Co' } } });
      h.db.tables.assistant_chats.push({ id: 'chat-x', session_id });
      h.user = USERS.memberA;
    };

    it.each([['a real client', TENANT_A], ['any other demo session', OTHER_DEMO]])('is the same as before, byte for byte, for %s', async (_who, id) => {
      seed(id);
      await send(id, 'chat-x');
      expect(system()).toBe(CLIENT_PROMPT);
      expect(h.db.reads.some(r => ['client_lead_scores', 'lead_messages'].includes(r.table))).toBe(false);
    });

    it('names the sample leads on the public demo, from that session only and without a phone number', async () => {
      seed(DEMO);
      h.db.tables.client_lead_scores = [{ lead_id: 'a', score: 60, session_id: DEMO }];
      h.db.tables.lead_messages = [{ lead_id: 'a', session_id: DEMO, direction: 'inbound', author: 'lead', channel: 'sms' }];
      await send(DEMO, 'chat-x');
      expect(system()).toMatch(/^1\. Sample a, Driveway, Lehi, \$1,200 quote, came in Dec 30, 2026, lead score 60, has texted back$/m);
      expect(system()).not.toContain('5550109');
      for (const table of ['client_lead_scores', 'lead_messages']) {
        expect(h.db.reads.find(r => r.table === table)?.filters).toContainEqual(['session_id', DEMO]);
      }
    });

    it('does not tell a demo visitor there are no leads when they could not be read', async () => {
      const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
      seed(DEMO);
      h.db.failing.client_leads = 'error';
      const res = await send(DEMO, 'chat-x');
      // Not ok is what makes the chat say it could not reach the assistant, try again.
      expect([res.status, await res.json()]).toEqual([502, { error: 'assistant unavailable' }]);
      expect(portkeyChatStream).not.toHaveBeenCalled();
      expect(h.db.writes).toEqual([]);
      logged.mockRestore();
    });
  });

  // The Gemini key is picked from sessionId (lib/demo/geminiKey). TENANT_A is
  // J&C's session id, which is mapped to its own key.
  describe('Gemini key tenant', () => {
    const sessionArg = () =>
      (vi.mocked(portkeyChatStream).mock.calls[0] as unknown as [{ sessionId: string | null }])[0].sessionId;

    it('is the authorized session for a member', async () => {
      h.user = USERS.memberA;
      await send(TENANT_A, 'chat-a');
      expect(sessionArg()).toBe(TENANT_A);
    });

    it('is the authorized session for an internal user', async () => {
      h.user = USERS.internal;
      await send(TENANT_B, 'chat-b');
      expect(sessionArg()).toBe(TENANT_B);
    });

    it('is the demo session (shared key) on the public demo', async () => {
      await send(DEMO, 'chat-demo');
      expect(sessionArg()).toBe(DEMO);
    });

    it('a member of another tenant never reaches the model on the mapped tenant', async () => {
      h.user = USERS.memberB;
      await send(TENANT_A, 'chat-a');
      expect(portkeyChatStream).not.toHaveBeenCalled();
    });

    it('ignores any tenant-looking field in the body', async () => {
      h.user = USERS.memberB;
      await POST(req({
        session_id: TENANT_B, chat_id: 'chat-b', content: 'hi',
        sessionId: TENANT_A, tenant: TENANT_A, keyEnv: 'GEMINI_API_KEY_CARSON',
      }) as never);
      expect(sessionArg()).toBe(TENANT_B);
    });
  });

  it('returns 404 when the chat_id does not exist', async () => {
    const res = await send(DEMO, 'ghost-chat');
    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe('chat not found');
    expect(h.db.writes).toEqual([]);
  });
});
