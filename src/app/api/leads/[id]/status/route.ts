import { NextResponse, type NextRequest } from 'next/server';
import { changeLeadStatus } from '@/lib/leads/change-status';
import { refuseIfWritesDisabled } from '@/lib/supabase/write-gate';
import { PIPELINE_STATUSES, type LeadStatus } from '@/lib/metrics/leads';
import { checkLeadApiAccess } from '@/lib/portal/lead-gate';
import { isDemoSessionId } from '@/lib/portal/demo';

// The caller must hold access to the lead's tenant (membership / internal);
// the shared public demo is refused. The tenant is the
// lead row's session, never the body's session_id.
// status_updated_at is stamped by DB trigger trg_client_leads_status_ts.
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const writesOff = refuseIfWritesDisabled();
  if (writesOff) return writesOff;
  const { id } = await params;
  let body: { status?: string; session_id?: string };
  try { body = await request.json(); } catch { return NextResponse.json({ error: 'bad json' }, { status: 400 }); }
  if (!(PIPELINE_STATUSES as readonly string[]).includes(body.status ?? '')) {
    return NextResponse.json({ error: `status must be ${PIPELINE_STATUSES.join('|')}` }, { status: 400 });
  }

  const gate = await checkLeadApiAccess(id, body.session_id);
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status });
  // Every visitor shares the public demo's leads, so changes are not saved there.
  if (isDemoSessionId(gate.lead.session_id)) return NextResponse.json({ error: 'Not available on the public demo.' }, { status: 403 });

  const result = await changeLeadStatus(gate.lead, body.status as LeadStatus);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ ok: true });
}
