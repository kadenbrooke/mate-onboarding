// What the /demo page may know about one demo session, worked out from what the
// demo's edge functions store. Pure: the route does the rate limits.
//
// The phone on a session was typed into a form and never verified, so it may be
// someone else's. The text thread is stored per PHONE, not per session, so
// nothing written in it ever leaves this file: it is only read as evidence.
// The one text we can return is this session's own greeting, which came from the
// website the visitor typed.
//
// WAS THIS SESSION'S TEXT SENT? The writers leave different traces:
//   * hang-up without a message (demo-voice): thread = [greeting], and the
//     session itself becomes 'texted'.
//   * voicemail (demo-transcribe): thread = ["[voicemail] ...", our reply]. The
//     session stays 'ready'. The reply quotes the caller, so we say "sent" only.
//     A failed transcript gets the plain greeting: thread = [greeting].
//   * hang-up before the beep (demo-call-status): nothing at all today, so the
//     page falls back to its sample. Once polly/am5-reply-fix (1c6d413) lands it
//     adds the greeting as the thread's last turn, which is read below.
// "Sent" means sent or scheduled, never delivered.
import type { SupabaseClient } from '@supabase/supabase-js';
import { safeBusinessName, safeColor, safeText } from './untrusted';

export type DemoSessionRow = {
  phone: string | null;
  status: string;
  fr_config: { greeting?: unknown; business_name?: unknown } | null;
  brand: { colors?: { primary?: unknown; source?: unknown } } | null;
  created_at: string;
  expires_at: string;
};
export type ConversationRow = { messages: unknown; created_at: string; updated_at: string };

/** Everything the browser gets. Never the phone, code, prompt, website, or
 *  anything out of the text thread. */
export type DemoSessionView = {
  status: 'building' | 'ready' | 'texted' | 'failed';
  businessName: string | null;
  color: string | null;
  sent: boolean;
  /** This session's own greeting, when that is the text that went out. */
  text: string | null;
};

/** demo_sms_conversations.business for this demo (the edge functions' BUSINESS). */
export const DEMO_BUSINESS = 'fr_demo';

export type SentWhat = 'greeting' | 'other' | null;

/**
 * Which text the thread proves went out for THIS session, for a session its own
 * status says nothing about ('ready').
 *
 * The voice functions always use the phone's newest built session, so with a
 * newer one around the thread may be about that one: no claim. Otherwise, a turn
 * counts only if it was certainly written after this session began:
 *   * the last turn, when the thread was last written since; or
 *   * the opening, when the whole thread began since, or is still exactly as the
 *     voice functions wrote it (any reply would have added turns).
 */
export function provenText(
  session: Pick<DemoSessionRow, 'fr_config' | 'created_at'>,
  convo: ConversationRow | null,
  newerSession: boolean,
): SentWhat {
  const greeting = session.fr_config?.greeting;
  if (convo === null || newerSession || !Array.isArray(convo.messages)) return null;
  const began = Date.parse(session.created_at);
  if (!(Date.parse(convo.updated_at) >= began)) return null;

  const turns = convo.messages as Array<{ role?: unknown; content?: unknown } | null>;
  const isGreeting = (i: number) => typeof greeting === 'string' && greeting !== ''
    && turns.at(i)?.role === 'assistant' && turns.at(i)?.content === greeting;
  if (isGreeting(-1)) return 'greeting';

  const voicemail = turns[0]?.role === 'user' && typeof turns[0].content === 'string'
    && turns[0].content.startsWith('[voicemail]') && turns[1]?.role === 'assistant';
  if (Date.parse(convo.created_at) >= began && isGreeting(0)) return 'greeting';
  if (voicemail && (turns.length === 2 || Date.parse(convo.created_at) >= began)) return 'other';
  return null;
}

export function isExpired(row: Pick<DemoSessionRow, 'status' | 'expires_at'>, now = Date.now()): boolean {
  const t = Date.parse(row.expires_at);
  return row.status === 'expired' || !Number.isFinite(t) || t <= now;
}

/** Look for proof in the thread. Read errors count as "not yet". */
export async function readSent(supabase: SupabaseClient, row: DemoSessionRow): Promise<SentWhat> {
  // Set by the function that sent this session's greeting, on this session's id.
  if (row.status === 'texted') return 'greeting';
  if (!row.phone || row.status !== 'ready') return null;
  const [convo, newer] = await Promise.all([
    supabase.from('demo_sms_conversations').select('messages, created_at, updated_at')
      .eq('from_number', row.phone).eq('business', DEMO_BUSINESS).maybeSingle(),
    supabase.from('demo_sessions').select('id')
      .eq('phone', row.phone).gt('created_at', row.created_at).limit(1),
  ]);
  return provenText(
    row,
    convo.error ? null : (convo.data as ConversationRow | null),
    newer.error !== null || (newer.data?.length ?? 0) > 0,
  );
}

export function toView(row: DemoSessionRow, sent: SentWhat): DemoSessionView {
  return {
    status: row.status === 'ready' || row.status === 'failed' || row.status === 'texted' ? row.status : 'building',
    businessName: safeBusinessName(row.fr_config?.business_name),
    // 'default' is our own filler blue, not a color found on their site.
    color: row.brand?.colors?.source === 'default' ? null : safeColor(row.brand?.colors?.primary),
    sent: sent !== null,
    text: sent === 'greeting' ? safeText(row.fr_config?.greeting) : null,
  };
}
