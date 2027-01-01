import { NextResponse } from "next/server"
import { chatComplete } from "@/lib/demo/portkey"
import { createServiceClient } from "@/lib/supabase/service"
import { isDemoSessionId } from "@/lib/portal/demo"
import { checkOnboardingAccess, DEMO_REFUSED } from "@/lib/portal/onboarding-gate"
import { sandboxSystemPrompt } from "@/lib/mate/sandbox-agent"

// POST /api/sandbox — the personalized in-browser reveal.
//
// The owner texts a fake lead on-screen and watches their own First Responder
// reply in their brand voice, using their real business name + services. This is
// a DEMO: it loads `collected` from the session to seed the agent's persona but
// it does NOT persist anything (no DB writes, ephemeral). The conversation
// history is maintained client-side and posted back on each turn. The session
// is authorized first (checkOnboardingAccess), so a caller cannot seed the
// persona with another tenant's profile by sending its id.
//
// Cost-first per .claude/rules/model-agnostic.md: 1-2 sentence SMS qualify
// replies are the cheapest-model-that-clears-the-bar case, so this is the
// `reply` class (Claude Haiku since 2026-11-16, was gpt-4o-mini), the same model
// as the live First Responder, with the OpenAI credit-out fallback.

type Turn = { role: "user" | "assistant"; content: string }

// Cap the history we send to the model so a long sandbox thread's prompt does
// not grow unbounded. The sandbox is ephemeral, so nothing is lost by bounding.
const MAX_HISTORY_TURNS = 12

/** Coerce an untrusted history payload into clean user/assistant turns. */
function sanitizeHistory(input: unknown): Turn[] {
  if (!Array.isArray(input)) return []
  const out: Turn[] = []
  for (const item of input) {
    if (!item || typeof item !== "object") continue
    const { role, content } = item as { role?: unknown; content?: unknown }
    if ((role === "user" || role === "assistant") && typeof content === "string" && content.trim() !== "") {
      out.push({ role, content })
    }
  }
  // Only the most recent turns are sent to the model.
  return out.slice(-MAX_HISTORY_TURNS)
}

export async function POST(req: Request) {
  // Parse + validate the body. Bad JSON or missing fields => 400, never throw.
  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 })
  }

  const { sessionId, message, history } = (body ?? {}) as {
    sessionId?: unknown
    message?: unknown
    history?: unknown
  }

  if (typeof sessionId !== "string" || sessionId.trim() === "") {
    return NextResponse.json({ error: "Missing or invalid sessionId" }, { status: 400 })
  }
  if (typeof message !== "string" || message.trim() === "") {
    return NextResponse.json({ error: "Missing or invalid message" }, { status: 400 })
  }

  // The public demo never uses the sandbox, and each reply is a paid model call.
  const access = isDemoSessionId(sessionId) ? DEMO_REFUSED : await checkOnboardingAccess(req, sessionId)
  if (!access.ok) {
    return NextResponse.json({ error: access.error }, { status: access.status })
  }

  // Service-role client, created INSIDE the handler, never at module scope.
  // Used ONLY to load the session's collected persona for the sandbox seed. The
  // sandbox does not write to the DB.
  const supabase = createServiceClient()

  const { data: session, error: loadError } = await supabase
    .from("onboarding_sessions")
    .select("id, collected, mate_name")
    .eq("id", sessionId)
    .maybeSingle()

  if (loadError) {
    return NextResponse.json({ error: loadError.message }, { status: 500 })
  }
  if (!session) {
    return NextResponse.json({ error: "Session not found" }, { status: 404 })
  }

  const collected: Record<string, unknown> =
    session.collected && typeof session.collected === "object" && !Array.isArray(session.collected)
      ? (session.collected as Record<string, unknown>)
      : {}

  const system = sandboxSystemPrompt(collected, session.mate_name)
  const priorTurns = sanitizeHistory(history)
  const messages: Turn[] = [...priorTurns, { role: "user", content: message }]

  // A model failure returns a soft-error JSON. We never throw to the client, so
  // the demo chat keeps flowing. chatComplete answers "" on any model failure.
  // sessionId is the caller's claim, not an authorized tenant, so the call runs
  // with no tenant (the default models), never a tenant's route.
  try {
    const text = await chatComplete({ taskClass: "reply", sessionId: null, system, messages, maxTokens: 300 })

    const reply = text.trim()
    if (!reply) {
      return NextResponse.json({ reply: "Thanks! I'll have the team follow up shortly." })
    }
    return NextResponse.json({ reply })
  } catch (err) {
    console.error("sandbox route: chatComplete failed", err)
    return NextResponse.json({
      reply: "Thanks for reaching out! I'll have the team text you right back.",
    })
  }
}
