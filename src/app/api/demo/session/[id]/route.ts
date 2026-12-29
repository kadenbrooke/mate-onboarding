import { NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/service';
import { bumpCounter } from '@/lib/demo/counter';
import {
  isExpired, readSentText, toView, type DemoSessionRow,
} from '@/lib/demo-flow/sessionView';

// GET /api/demo/session/<id>: what the /demo page polls while the prospect makes
// their call. Public (no login), keyed on the session's random uuid, read-only
// apart from the rate counters.
//
// Answers { status, businessName, logoUrl, color, text } and nothing else. The
// phone, the fallback code, the system prompt and the website never leave the
// server. 'texted' means the text was sent or scheduled, not delivered.
//
// Limits use the start route's atomic daily counters: a global breaker before
// any session read, then a cap per session. Both fail closed.

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** One page polls at most POLL_MAX (100) times; leave room for refreshes. */
const MAX_READS_PER_SESSION_PER_DAY = 400;
const MAX_READS_PER_DAY = 40_000;

function cap(name: string, fallback: number): number {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

const answer = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = (await params).id.toLowerCase();
  if (!UUID.test(id)) return answer({ error: 'Invalid session id' }, 400);

  const supabase = createServiceClient();
  if (!(await bumpCounter(supabase, 'demo_read_global', '-', cap('DEMO_READ_MAX_PER_DAY', MAX_READS_PER_DAY)))) {
    return answer({ error: 'Too many requests' }, 429);
  }

  const { data, error } = await supabase
    .from('demo_sessions')
    .select('phone, status, fr_config, brand, created_at, expires_at')
    .eq('id', id)
    .maybeSingle();
  if (error) return answer({ error: 'Could not read session' }, 503);
  if (!data) return answer({ error: 'Not found' }, 404);

  // Counted only for sessions that exist, so made-up ids can't fill the table.
  const perSession = cap('DEMO_READ_MAX_PER_SESSION_PER_DAY', MAX_READS_PER_SESSION_PER_DAY);
  if (!(await bumpCounter(supabase, 'demo_read_session', id, perSession))) {
    return answer({ error: 'Too many requests' }, 429);
  }

  const row = data as DemoSessionRow;
  if (isExpired(row)) return answer({ error: 'Expired' }, 410);
  return answer(toView(row, await readSentText(supabase, row)));
}
