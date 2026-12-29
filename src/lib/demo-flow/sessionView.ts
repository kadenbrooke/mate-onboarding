// What the /demo page may know about one demo session, worked out from what the
// demo's edge functions store. Pure: the route does the reads.
//
// WAS A TEXT SENT? Three writers leave different traces:
//   * hang-up without a message (demo-voice): seeds the conversation AND sets
//     demo_sessions.status = 'texted'.
//   * voicemail (demo-transcribe): seeds the conversation only. The session
//     stays 'ready', so the status alone would leave that caller waiting.
//   * hang-up before the beep (demo-call-status): writes neither. Nothing
//     stored says a text went out, so the page falls back to its sample.
// So the signal is: status 'texted', or a conversation for this phone written
// after this session began. Both mean "sent or scheduled", never "delivered".
import type { SupabaseClient } from '@supabase/supabase-js';
import { safeBusinessName, safeColor, safeLogoUrl, safeText } from './untrusted';

export type DemoSessionRow = {
  phone: string | null;
  status: string;
  fr_config: { greeting?: unknown; business_name?: unknown } | null;
  brand: { logo_url?: unknown; colors?: { primary?: unknown; source?: unknown } } | null;
  created_at: string;
  expires_at: string;
};
export type ConversationRow = { messages: unknown; reply_count: number | null; updated_at: string };

/** Everything the browser gets. Never the phone, code, prompt or website. */
export type DemoSessionView = {
  status: 'building' | 'ready' | 'texted' | 'failed';
  businessName: string | null;
  logoUrl: string | null;
  color: string | null;
  text: string | null;
};

/** demo_sms_conversations.business for this demo (the edge functions' BUSINESS). */
export const DEMO_BUSINESS = 'fr_demo';

type Turn = { role: string; content: string };
const turns = (raw: unknown): Turn[] => (Array.isArray(raw) ? raw : []).filter(
  (m): m is Turn => typeof m?.role === 'string' && typeof m?.content === 'string',
);

/**
 * The text sent to this caller for THIS session, or null.
 * `newerSession`: the phone has started another demo since, so the shared
 * conversation row may belong to that one.
 */
export function sentText(
  session: Pick<DemoSessionRow, 'status' | 'fr_config' | 'created_at'>,
  convo: ConversationRow | null,
  newerSession: boolean,
): string | null {
  const texted = session.status === 'texted';
  if (!texted && session.status !== 'ready') return null;
  const greeting = safeText(session.fr_config?.greeting);

  const ours = convo !== null && !newerSession
    && Date.parse(convo.updated_at) >= Date.parse(session.created_at);
  if (!ours) return texted ? greeting : null;

  const all = turns(convo.messages);
  const last = [...all].reverse().find(m => m.role === 'assistant')?.content;
  // A thread the voice functions just seeded opens with our text, or with the
  // caller's "[voicemail] ..." turn and then our text.
  const opener = all[0]?.role === 'assistant' ? all[0].content
    : all[0]?.content.startsWith('[voicemail]') && all[1]?.role === 'assistant' ? all[1].content
    : undefined;
  // Session still 'ready' and replies already counted: this could be an older
  // thread carried on, so its opener may predate this session. The newest reply
  // was certainly sent since.
  const fresh = texted || (convo.reply_count ?? 0) === 0;
  return safeText((fresh ? opener : undefined) ?? last) ?? (texted ? greeting : null);
}

export function isExpired(row: Pick<DemoSessionRow, 'status' | 'expires_at'>, now = Date.now()): boolean {
  const t = Date.parse(row.expires_at);
  return row.status === 'expired' || !Number.isFinite(t) || t <= now;
}

export function toView(row: DemoSessionRow, text: string | null): DemoSessionView {
  const status = text !== null ? 'texted'
    : row.status === 'ready' || row.status === 'failed' || row.status === 'texted' ? row.status : 'building';
  return {
    status,
    businessName: safeBusinessName(row.fr_config?.business_name),
    logoUrl: safeLogoUrl(row.brand?.logo_url),
    // 'default' is our own filler blue, not a color found on their site.
    color: row.brand?.colors?.source === 'default' ? null : safeColor(row.brand?.colors?.primary),
    text,
  };
}

/** Read the conversation signal for a live session. Read errors count as "not yet". */
export async function readSentText(supabase: SupabaseClient, row: DemoSessionRow): Promise<string | null> {
  if (!row.phone || (row.status !== 'ready' && row.status !== 'texted')) return null;
  const [convo, newer] = await Promise.all([
    supabase.from('demo_sms_conversations').select('messages, reply_count, updated_at')
      .eq('from_number', row.phone).eq('business', DEMO_BUSINESS).maybeSingle(),
    supabase.from('demo_sessions').select('id')
      .eq('phone', row.phone).gt('created_at', row.created_at).limit(1),
  ]);
  return sentText(
    row,
    convo.error ? null : (convo.data as ConversationRow | null),
    newer.error !== null || (newer.data?.length ?? 0) > 0,
  );
}
