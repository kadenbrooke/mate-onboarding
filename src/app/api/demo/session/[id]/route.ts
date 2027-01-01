import { NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/service';
import { bumpCounter } from '@/lib/demo/counter';
import { callerIp } from '@/lib/demo-flow/callerIp';
import { ipKey } from '@/lib/research/rate-limit';
import { isExpired, readSent, toView, type DemoSessionRow } from '@/lib/demo-flow/sessionView';

// GET /api/demo/session/<id>: what the /demo page polls while the prospect makes
// their call. Public (no login), keyed on the session's random uuid, read-only
// apart from the rate counters.
//
// Answers { status, businessName, color, sent, text } and nothing else: see
// lib/demo-flow/sessionView.ts for why nothing from the text thread is in there.
// A made-up id and an expired one get the same answer.
//
// Limits use the start route's atomic daily counters, and all fail closed:
//   1. per caller, before anything is read, so guessing ids only ever costs the
//      guesser. By IP (hashed), as /api/research does it: the start route
//      identifies people by the phone they type, and a read has none.
//   2. per session, then 3. for the whole demo, both only for a live session, so
//      made-up ids can't use up what real demos share.

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** One page polls at most POLL_MAX (100) times. A day of demos behind one office
 *  address fits in the first; a page and its refreshes in the second. */
const MAX_READS_PER_CALLER_PER_DAY = 2_000;
const MAX_READS_PER_SESSION_PER_DAY = 400;
const MAX_READS_PER_DAY = 40_000;

function cap(name: string, fallback: number): number {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

const answer = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
const tooMany = () => answer({ error: 'Too many requests' }, 429);

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = (await params).id.toLowerCase();
  if (!UUID.test(id)) return answer({ error: 'Invalid session id' }, 400);

  const supabase = createServiceClient();
  const perCaller = cap('DEMO_READ_MAX_PER_CALLER_PER_DAY', MAX_READS_PER_CALLER_PER_DAY);
  if (!(await bumpCounter(supabase, 'demo_read_caller', ipKey(callerIp(req)), perCaller))) return tooMany();

  const { data, error } = await supabase
    .from('demo_sessions')
    .select('phone, status, fr_config, brand, created_at, expires_at')
    .eq('id', id)
    .maybeSingle();
  if (error) return answer({ error: 'Could not read session' }, 503);
  const row = data as DemoSessionRow | null;
  if (!row || isExpired(row)) return answer({ error: 'Not found' }, 404);

  const perSession = cap('DEMO_READ_MAX_PER_SESSION_PER_DAY', MAX_READS_PER_SESSION_PER_DAY);
  if (!(await bumpCounter(supabase, 'demo_read_session', id, perSession))) return tooMany();
  if (!(await bumpCounter(supabase, 'demo_read_global', '-', cap('DEMO_READ_MAX_PER_DAY', MAX_READS_PER_DAY)))) return tooMany();

  return answer(toView(row, await readSent(supabase, row)));
}
