import { assertEquals, assertStringIncludes } from "jsr:@std/assert@1"
import { handler as handleSms } from "../demo-sms/handler.ts"
import { handleVoice } from "../demo-voice/index.ts"
import { handleTranscribe } from "../demo-transcribe/index.ts"
import { handleCallEnded } from "../demo-call-status/index.ts"
import { adminClient } from "../_shared/db.ts"

// What happens AFTER the text-back: the prospect replies, or calls again. The other
// suites return a canned session whatever the query asks for, so they cannot see a
// status or expiry filter. This one runs the real handlers over a small in-memory
// PostgREST that applies the filters, so the session lookup itself is under test.

const PHONE = "+18015551234"
const PERSONA = "You are Acme's friendly first responder."
const GREETING = "Sorry we missed you at Acme. What can we help you with?"
const VOICE_LINE = "Thanks for calling Acme."
const MODEL_REPLY = "Happy to help, what day works?"
const FALLBACK_REPLY = "Thanks! One of our team will follow up shortly."
const HOUR = 3_600_000

type Row = Record<string, unknown>
interface ModelCall {
  messages: { role: string; content: string }[]
}

function session(over: Row = {}): Row {
  return {
    id: "sess-1",
    phone: PHONE,
    phone_code: null,
    status: "ready",
    fr_config: { system_prompt: PERSONA, greeting: GREETING, voice_line: VOICE_LINE },
    created_at: new Date(Date.now() - HOUR).toISOString(),
    expires_at: new Date(Date.now() + 23 * HOUR).toISOString(),
    ...over,
  }
}

function matches(row: Row, params: URLSearchParams): boolean {
  for (const [col, cond] of params) {
    if (["select", "order", "limit", "on_conflict", "columns"].includes(col)) continue
    const value = String(row[col])
    const dot = cond.indexOf(".")
    const op = cond.slice(0, dot)
    const arg = cond.slice(dot + 1)
    if (op === "eq") {
      if (value !== arg) return false
    } else if (op === "in") {
      if (!arg.slice(1, -1).split(",").includes(value)) return false
    } else if (op === "gt") {
      if (!(Date.parse(value) > Date.parse(arg))) return false
    } else {
      throw new Error(`fake PostgREST: unsupported filter ${col}=${cond}`)
    }
  }
  return true
}

class World {
  convos: Row[] = []
  counters: Row[] = []
  sms: string[] = []
  modelCalls: ModelCall[] = []
  day = "2026-01-01"
  constructor(public sessions: Row[]) {}

  fetch = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    const method = init?.method ?? "GET"
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : null
    const json = (v: unknown, status = 200) =>
      Promise.resolve(
        new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } })
      )

    if (url.hostname === "api.telnyx.com") {
      this.sms.push(body.text)
      return json({ data: { id: "msg" } })
    }
    if (url.pathname.endsWith("/v1/chat/completions")) {
      this.modelCalls.push(body)
      return json({ choices: [{ message: { content: MODEL_REPLY } }] })
    }
    if (url.pathname.endsWith("/rpc/demo_counter_bump")) {
      const key = { day: this.day, scope: body.p_scope, key: body.p_key }
      let row = this.counters.find(
        (c) => c.day === key.day && c.scope === key.scope && c.key === key.key
      )
      if (!row) this.counters.push(row = { ...key, n: 0 })
      const allowed = (row.n as number) < body.p_cap
      if (allowed) row.n = (row.n as number) + 1
      return json(allowed)
    }

    const table = url.pathname.split("/").pop()
    const rows = table === "demo_sessions"
      ? this.sessions
      : table === "demo_sms_conversations"
      ? this.convos
      : table === "demo_counters"
      ? this.counters
      : null
    if (!rows) throw new Error(`unexpected fetch: ${method} ${url}`)
    if (method === "POST") {
      const found = rows.find((r) => r.from_number === body.from_number && r.business === body.business)
      if (found) Object.assign(found, body)
      else rows.push({ reply_count: 0, ...body })
      return json([], 201)
    }
    let hit = rows.filter((r) => matches(r, url.searchParams))
    if (method === "PATCH") {
      hit.forEach((r) => Object.assign(r, body))
      return json([])
    }
    if (url.searchParams.get("order") === "created_at.desc") {
      hit = hit.sort((a, b) => Date.parse(String(b.created_at)) - Date.parse(String(a.created_at)))
    }
    const limit = url.searchParams.get("limit")
    return json(limit ? hit.slice(0, Number(limit)) : hit)
  }
}

const ENV: Record<string, string> = {
  SUPABASE_URL: "https://dummy.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "dummy",
  TELNYX_API_KEY: "tk",
  DEMO_TELNYX_NUMBER: "+13854409744",
  ANTHROPIC_API_KEY: "ak",
  DEMO_VOICE_TOKEN: "tok",
  DEMO_SMS_TOKEN: "tok",
  DEMO_TRANSCRIBE_TOKEN: "tok",
  DEMO_HANGUP_CATCHALL_DELAY_SECONDS: "0.01",
}

/** Run one scenario with env, fetch and EdgeRuntime faked, then restore them. */
function scenario(name: string, sessions: () => Row[], fn: (w: World) => Promise<void>) {
  Deno.test({
    name,
    // supabase-js starts an auth refresh interval per client; not under test here.
    sanitizeOps: false,
    sanitizeResources: false,
    fn: async () => {
      const w = new World(sessions())
      const realFetch = globalThis.fetch
      for (const [k, v] of Object.entries(ENV)) Deno.env.set(k, v)
      globalThis.fetch = w.fetch as typeof fetch
      try {
        await fn(w)
      } finally {
        globalThis.fetch = realFetch
        for (const k of Object.keys(ENV)) Deno.env.delete(k)
      }
    },
  })
}

const FORM = "application/x-www-form-urlencoded"
function post(fn: string, fields: Record<string, string>): Request {
  return new Request(`https://dummy.supabase.co/functions/v1/${fn}?k=tok`, {
    method: "POST",
    headers: { "content-type": FORM },
    body: new URLSearchParams(fields).toString(),
  })
}

const text = (body: string) => handleSms(post("demo-sms", { From: PHONE, Body: body }))
const call = async (callId: string) =>
  await (await handleVoice(post("demo-voice", { From: PHONE, CallSid: callId }))).text()

/** The Record `action` callback; its work runs under waitUntil, so await that. */
async function hangUpAtBeep(callId: string) {
  const g = globalThis as { EdgeRuntime?: unknown }
  const pending: Promise<unknown>[] = []
  g.EdgeRuntime = { waitUntil: (p: Promise<unknown>) => pending.push(p) }
  try {
    await handleVoice(post("demo-voice", { From: PHONE, CallSid: callId, RecordingDuration: "0" }))
    await Promise.all(pending)
  } finally {
    delete g.EdgeRuntime
  }
}
const voicemail = (callId: string, transcript: string) =>
  handleTranscribe(
    post("demo-transcribe", {
      From: PHONE,
      CallSid: callId,
      TranscriptionStatus: "completed",
      TranscriptionText: transcript,
    })
  )
const callEnded = (callId: string) =>
  handleCallEnded(
    adminClient(),
    new URLSearchParams({ From: PHONE, CallSid: callId, CallStatus: "completed" }).toString(),
    FORM
  )

/** Reply, then assert the persona answered with `seeded` as the prior turn. */
async function assertPersonaReply(w: World, seeded: string) {
  const callsBefore = w.modelCalls.length
  await text("Need my driveway sealed")
  assertEquals(w.sms.at(-1), MODEL_REPLY)
  assertEquals(w.modelCalls.length, callsBefore + 1)
  const sent = w.modelCalls.at(-1)!.messages
  assertEquals(sent[0], { role: "system", content: PERSONA })
  assertEquals(sent.slice(-2), [
    { role: "assistant", content: seeded },
    { role: "user", content: "Need my driveway sealed" },
  ])
}

scenario("reply after the no-voicemail text reaches the business persona", () => [session()], async (w) => {
  await call("c1")
  await hangUpAtBeep("c1")
  assertEquals(w.sms, [GREETING])
  await assertPersonaReply(w, GREETING)
})

scenario("reply after a voicemail text reaches the business persona", () => [session()], async (w) => {
  await voicemail("c1", "please seal my driveway")
  assertEquals(w.sms, [MODEL_REPLY])
  await assertPersonaReply(w, MODEL_REPLY)
})

scenario("reply after the hangup catch-all text continues the seeded thread", () => [session()], async (w) => {
  await callEnded("c1")
  assertEquals(w.sms, [GREETING])
  await assertPersonaReply(w, GREETING)
})

scenario("hangup catch-all seeding leaves the sender's reply count alone", () => [session()], async (w) => {
  w.convos.push({ from_number: PHONE, business: "fr_demo", messages: [], reply_count: 7 })
  await callEnded("c1")
  assertEquals(w.convos[0].reply_count, 7)
})

scenario(
  "reply after the 6-digit code text reaches the business persona",
  () => [session({ phone: null, phone_code: "123456", status: "building" })],
  async (w) => {
    await text("123456")
    assertEquals(w.sms, [GREETING])
    await assertPersonaReply(w, GREETING)
  }
)

scenario("second call after the first text still speaks the business's own line", () => [session()], async (w) => {
  await hangUpAtBeep("c1")
  assertStringIncludes(await call("c2"), VOICE_LINE)
  await hangUpAtBeep("c2")
  assertEquals(w.sms, [GREETING, GREETING])
})

scenario("one text per call when every path fires, on a first and a second call", () => [session()], async (w) => {
  await Promise.all([hangUpAtBeep("c1"), voicemail("c1", "hi there"), callEnded("c1")])
  assertEquals(w.sms.length, 1)
  await Promise.all([hangUpAtBeep("c2"), voicemail("c2", "hi there"), callEnded("c2")])
  assertEquals(w.sms.length, 2)
  // A redelivered callback for either call sends nothing more.
  await Promise.all([hangUpAtBeep("c1"), callEnded("c1"), callEnded("c2")])
  assertEquals(w.sms.length, 2)
})

scenario("one text per call when the UTC day rolls over before the catch-all fires", () => [session()], async (w) => {
  await hangUpAtBeep("c1")
  w.day = "2026-01-02" // the claim counter is keyed by UTC day
  await callEnded("c1")
  assertEquals(w.sms, [GREETING])
})

scenario(
  "an expired texted session stays expired for replies, calls and hangups",
  () => [session({ status: "texted", expires_at: new Date(Date.now() - 1000).toISOString() })],
  async (w) => {
    await text("hello?")
    assertEquals(w.sms, [FALLBACK_REPLY])
    assertEquals((await call("c1")).includes(VOICE_LINE), false)
    await callEnded("c1")
    assertEquals(w.sms.length, 1)
    assertEquals(w.modelCalls.length, 0)
  }
)

scenario(
  "the newest usable session wins when a phone has several",
  () => {
    const at = (h: number) => new Date(Date.now() - h * HOUR).toISOString()
    const cfg = (name: string) => ({ system_prompt: name, greeting: name, voice_line: name })
    return [
      session({ id: "a", created_at: at(3), status: "ready", fr_config: cfg("oldest-ready") }),
      session({ id: "b", created_at: at(2), status: "texted", fr_config: cfg("newer-texted") }),
      session({ id: "c", created_at: at(1), status: "failed", fr_config: cfg("newest-failed") }),
    ]
  },
  async (w) => {
    assertStringIncludes(await call("c1"), "newer-texted")
    await text("hello")
    assertEquals(w.modelCalls[0].messages[0].content, "newer-texted")
  }
)
