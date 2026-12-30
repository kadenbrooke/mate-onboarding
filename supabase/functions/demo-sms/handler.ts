// Telnyx Messaging webhook for the Instant First Responder Demo.
//
// The shared demo number's inbound-SMS webhook points here. Two paths:
//
//   A. CODE FALLBACK (no caller ID): the inbound body is a 6-digit code. We look
//      up the BUILDING demo_sessions row for that code, bind the sender's phone,
//      flip it to READY, and fire the missed-call text-back (fr_config.greeting)
//      to the sender. This is how a prospect whose caller ID is withheld still
//      gets the demo: "text CODE to this number first". Widened 4->6 digits + a
//      per-sender attempt throttle (H4) so the code space is not brute-forceable.
//
//   B. MULTI-TURN QUALIFY: any other inbound text continues the SMS conversation
//      using the per-session fr_config.system_prompt (the prospect's business
//      voice). Rate-limited two ways (C2): a per-sender daily reply cap and a
//      global daily outbound-SMS breaker, so an inbound flood can not run up
//      unbounded model + SMS spend.
//
// Telnyx inbound messages arrive as JSON (data.payload.from.phone_number, .text),
// NOT form-encoded. We reply by SENDING an SMS via the Messaging API (Telnyx does
// not use TeXML for inbound-message replies the way Twilio's Messages TwiML does),
// and return 200 to acknowledge the webhook.
//
// The Deno.serve entrypoint lives in index.ts (unconditional, prod shape); tests
// import { handler } from this module.
import {
  adminClient,
  findBuildingByCode,
  findReadyByPhone,
  markTexted,
  loadConversation,
  upsertConversation,
} from "../_shared/db.ts"
import { sendSms } from "../_shared/telnyx.ts"
import { toE164, isPhoneCode } from "../_shared/normalize.ts"
import { authenticateWebhook } from "../_shared/webhook-auth.ts"
import { generateReply, type Msg } from "../_shared/portkey.ts"
import { bumpCounter } from "../_shared/counter.ts"
import { botcClient, findActiveBotcPlayer, botcInboxInsert } from "../_shared/botc.ts"
import { PDW_OPT_OUT_KEYWORDS, pdwDivert, pdwDivertUrl, pdwKeyword } from "../_shared/pdw.ts"

const BUSINESS = "fr_demo"
// Messaging API v2 signs webhooks with Ed25519 reliably, so signature is the
// primary auth here. A shared URL token (?k=DEMO_SMS_TOKEN) is accepted as a
// belt-and-suspenders fallback so an inbound reply never 401s if a signature is
// ever absent. See _shared/webhook-auth.ts.
const SMS_TOKEN_ENV = "DEMO_SMS_TOKEN"
const HISTORY_TURNS = 50
const FALLBACK_REPLY = "Thanks! One of our team will follow up shortly."
const DEFAULT_GREETING = "Sorry we missed you. What can we help you with?"
// Said once when a per-sender cap is hit, then we go silent for that number.
const CAPPED_REPLY = "Thanks! Let's continue this with a real rep, someone will reach out."

// Env-overridable caps (read at call time; defaults are the source of truth).
function intEnv(name: string, fallback: number): number {
  const n = Number(Deno.env.get(name))
  return Number.isFinite(n) && n > 0 ? n : fallback
}
// C2(a): max assistant replies per sender per day (the qualify loop).
const perSenderReplyCap = () => intEnv("DEMO_SMS_MAX_REPLIES_PER_NUMBER_PER_DAY", 20)
// C2(b): global outbound-SMS breaker for the day (mirrors the start route's daily cap).
const globalSmsCap = () => intEnv("DEMO_SMS_MAX_PER_DAY", 500)
// H4: max inbound code attempts per sender per day.
const codeAttemptCap = () => intEnv("DEMO_CODE_MAX_ATTEMPTS_PER_NUMBER_PER_DAY", 10)

interface Parsed {
  from: string | null
  text: string
  // True only for a Telnyx JSON `message.received` event (gates the PDW divert).
  inbound: boolean
}

/** Parse a Telnyx inbound-message webhook (JSON) OR a form-encoded TeXML post. */
function parseInbound(rawBody: string, contentType: string): Parsed {
  if (contentType.includes("application/json")) {
    try {
      const json = JSON.parse(rawBody)
      const p = json?.data?.payload ?? json?.payload ?? {}
      const from = p?.from?.phone_number ?? p?.from ?? null
      const text = typeof p?.text === "string" ? p.text : ""
      const inbound = json?.data?.event_type === "message.received"
      return { from: typeof from === "string" ? from : null, text, inbound }
    } catch {
      return { from: null, text: "", inbound: false }
    }
  }
  // Fallback: form-encoded (TeXML-style From/Body), useful for tests/manual posts.
  const form = new URLSearchParams(rawBody)
  return { from: form.get("From"), text: form.get("Body") ?? "", inbound: false }
}

/**
 * Send an SMS only if the global daily outbound breaker allows it (C2(b)). The
 * breaker bump is atomic (the increment IS the gate). Returns the send result, or a
 * skipped result when the breaker is tripped so the caller stops. Best-effort: the
 * breaker is only consulted for assistant-generated replies, not for the one-time
 * canned cap message (that would defeat the "reply once then stop" contract, and it
 * is O(1) per number by construction).
 */
async function sendGuarded(
  supabase: ReturnType<typeof adminClient>,
  to: string,
  text: string
): Promise<boolean> {
  if (!(await bumpCounter(supabase, "sms_reply_global", "-", globalSmsCap()))) {
    return false // global breaker tripped; do not send
  }
  const sent = await sendSms(to, text)
  return sent.ok
}

export async function handler(req: Request): Promise<Response> {
  // Keep the exact bytes for the PDW divert; the decode matches req.text().
  const rawBytes = await req.arrayBuffer()
  const rawBody = new TextDecoder().decode(rawBytes)
  const authed = await authenticateWebhook(req, rawBody, SMS_TOKEN_ENV)
  if (!authed) return new Response("unauthorized", { status: 401 })

  const { from: rawFrom, text: body, inbound } = parseInbound(
    rawBody,
    req.headers.get("content-type") ?? ""
  )
  const from = toE164(rawFrom ?? "")
  if (!from) return new Response("ok", { status: 200 })

  const trimmed = body.trim()

  // --- PDW CRM consent divert (env-gated; see _shared/pdw.ts). ---
  // An inbound text that is exactly one consent keyword (YES/START/UNSTOP/HELP,
  // or an opt-out word like STOP) is forwarded, raw body + Telnyx signature
  // headers unchanged, to PDW_SMS_DIVERT_URL. A 200 handled:true answer means the
  // PDW CRM took it: ACK Telnyx and stop. Anything else falls through (fail-OPEN).
  // ORDER vs the BOTC divert, split by keyword kind so neither breaks the other:
  //   - Opt-out words go to PDW FIRST. Telnyx blocks every later text from this
  //     number to an opted-out sender, game texts included, so the CRM must
  //     record the opt-out even if the sender is also a seated BOTC player. A
  //     non-alert-list player gets handled:false and still reaches the game.
  //   - YES/START/UNSTOP/HELP go to PDW only AFTER the BOTC divert: a seated
  //     player's "yes" is a game answer, and the game must never wait on n8n.
  const pdwUrl = inbound ? pdwDivertUrl() : null
  const pdwWord = pdwUrl ? pdwKeyword(trimmed) : null
  const pdwOptOut = pdwWord !== null && PDW_OPT_OUT_KEYWORDS.has(pdwWord)
  if (pdwUrl && pdwOptOut && (await pdwDivert(pdwUrl, rawBytes, req.headers))) {
    return new Response("ok", { status: 200 })
  }

  const supabase = adminClient()

  // --- BOTC game-mode divert (env-gated). ---
  // MUST run BEFORE the 6-digit code path: a player texting "123456" as a game
  // answer must hit the game, not the demo code binder. When the botc envs are
  // set AND the sender is a seated player in the active BOTC game, silently
  // store the text to the game inbox and stop (no auto-reply — the orchestrator
  // replies via game logic). Envs unset, lookup miss, or ANY lookup error =>
  // fall through to the demo paths exactly as before (fail-OPEN; see
  // _shared/botc.ts). But once the lookup identified the sender as a player,
  // a failed inbox insert fails CLOSED: return 500 so Telnyx redelivers,
  // instead of ACKing away the player's game text.
  const botc = botcClient()
  if (botc) {
    const gp = await findActiveBotcPlayer(botc, from)
    if (gp) {
      const stored = await botcInboxInsert(botc, gp.game_id, from, trimmed)
      if (!stored) return new Response("botc inbox insert failed", { status: 500 })
      return new Response("ok", { status: 200 })
    }
  }

  // PDW opt-in/HELP keywords, after the BOTC divert (see the order note above).
  if (pdwUrl && pdwWord && !pdwOptOut && (await pdwDivert(pdwUrl, rawBytes, req.headers))) {
    return new Response("ok", { status: 200 })
  }

  // --- Path A: 6-digit code fallback (no-caller-ID binding). ---
  if (isPhoneCode(trimmed)) {
    // H4: throttle inbound code attempts per sender BEFORE any lookup, so the
    // 6-digit space can't be brute-forced and stray codes can't burn work. This
    // also caps the M4 wrong-code fall-through (a wrong code counts as an attempt).
    if (!(await bumpCounter(supabase, "code_attempt", from, codeAttemptCap()))) {
      // Too many attempts today: acknowledge without lookup, reply, or model call.
      return new Response("ok", { status: 200 })
    }

    const session = await findBuildingByCode(supabase, trimmed)
    if (session) {
      // Bind the sender's phone + flip to ready so a subsequent call also works,
      // then fire the text-back greeting to the sender now. The update repeats the
      // lookup's conditions, so two senders with one code can't both bind it: only
      // the one that gets the row back is texted.
      const greeting = session.fr_config?.greeting ?? DEFAULT_GREETING
      const { data: bound } = await supabase
        .from("demo_sessions")
        .update({ phone: from, status: "ready" })
        .eq("id", session.id)
        .eq("status", "building")
        .gt("expires_at", new Date().toISOString())
        .select("id")
      if (!bound?.length) return new Response("ok", { status: 200 })

      if (await sendGuarded(supabase, from, greeting)) {
        await upsertConversation(
          supabase,
          from,
          BUSINESS,
          [{ role: "assistant", content: greeting }],
          0
        )
        await markTexted(supabase, session.id)
      }
      return new Response("ok", { status: 200 })
    }
    // Wrong/unknown code (M4): the attempt was already counted above. Do NOT fall
    // through to the qualify path (that would let a stray code burn a model call
    // outside the code-attempt throttle). Silently acknowledge.
    return new Response("ok", { status: 200 })
  }

  // --- Path B: multi-turn qualify using the per-session persona. ---
  const session = await findReadyByPhone(supabase, from)
  const systemPrompt = session?.fr_config?.system_prompt

  // No persona for this sender: acknowledge and stop (do not burn a model call).
  if (!systemPrompt) {
    // Still governed by the global breaker so an unknown-number flood can't spam.
    await sendGuarded(supabase, from, FALLBACK_REPLY)
    return new Response("ok", { status: 200 })
  }

  // Load conversation history + per-sender reply count for this sender.
  const convo = await loadConversation(supabase, from, BUSINESS)

  // C2(a): per-sender daily reply cap. Once crossed, say the canned line ONCE and
  // stop (no model call, no further replies for the rest of the day).
  const cap = perSenderReplyCap()
  if (convo.reply_count >= cap) {
    if (convo.reply_count === cap) {
      // Exactly at the cap: emit the single hand-off line, then bump past it so we
      // stay silent on subsequent texts. Governed by the global breaker.
      await sendGuarded(supabase, from, CAPPED_REPLY)
      await upsertConversation(supabase, from, BUSINESS, convo.messages, cap + 1)
    }
    return new Response("ok", { status: 200 })
  }

  const history = convo.messages as Msg[]
  const modelMessages: Msg[] = [
    ...history.slice(-HISTORY_TURNS),
    { role: "user", content: trimmed || "(no text)" },
  ]

  let reply = await generateReply(systemPrompt, modelMessages)
  if (!reply) reply = FALLBACK_REPLY

  const updated: Msg[] = [
    ...history,
    { role: "user", content: trimmed || "(no text)" },
    { role: "assistant", content: reply },
  ]

  // Send under the global breaker; only persist the incremented reply_count when
  // the send actually went out, so a breaker-blocked turn doesn't consume the cap.
  const sent = await sendGuarded(supabase, from, reply)
  await upsertConversation(
    supabase,
    from,
    BUSINESS,
    updated,
    sent ? convo.reply_count + 1 : convo.reply_count
  )
  return new Response("ok", { status: 200 })
}
