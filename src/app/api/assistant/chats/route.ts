import { NextResponse, type NextRequest } from 'next/server';
import { createServiceClient } from '@/lib/supabase/service';
import { refuseIfWritesDisabled } from '@/lib/supabase/write-gate';
import { assertAssistantAccess } from '@/lib/assistant/access';
import { isDemoSessionId } from '@/lib/portal/demo';

// GET /api/assistant/chats?session_id=...  -> list chats for the session
export async function GET(request: NextRequest) {
  const sessionId = request.nextUrl.searchParams.get('session_id');
  if (!sessionId) return NextResponse.json({ error: 'session_id required' }, { status: 400 });
  const denied = await assertAssistantAccess(sessionId);
  if (denied) return denied;
  // Every visitor shares the public demo's session, so its list would show one
  // visitor's questions to the next. A chat lives as long as the page that holds its id.
  if (isDemoSessionId(sessionId)) return NextResponse.json({ chats: [] });

  const supabase = createServiceClient();
  const { data, error } = await supabase
    .from('assistant_chats')
    .select('id, title, updated_at')
    .eq('session_id', sessionId)
    .order('updated_at', { ascending: false })
    .limit(100);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ chats: data ?? [] });
}

// POST /api/assistant/chats  { session_id }  -> create an empty chat
export async function POST(request: NextRequest) {
  const writesOff = refuseIfWritesDisabled();
  if (writesOff) return writesOff;
  let body: { session_id?: string };
  try { body = await request.json(); } catch { return NextResponse.json({ error: 'bad json' }, { status: 400 }); }
  if (!body.session_id) return NextResponse.json({ error: 'session_id required' }, { status: 400 });
  const denied = await assertAssistantAccess(body.session_id);
  if (denied) return denied;

  const supabase = createServiceClient();
  const { data, error } = await supabase
    .from('assistant_chats')
    .insert({ session_id: body.session_id })
    .select('id, title, updated_at')
    .single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ chat: data });
}
