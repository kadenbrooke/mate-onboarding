import { createServiceClient } from "@/lib/supabase/service";
import { dataWritesEnabled, WRITES_DISABLED_ERROR } from "@/lib/supabase/write-gate";
import type { LeadStatus } from "@/lib/metrics/leads";

export type LeadStatusVersion = { status: LeadStatus; updatedAt: string | null };
type StatusResult = { ok: true } | { ok: false; status: number; error: string };

/** Shared by the dashboard and MCP. The caller must supply an authorized lead/session pair. */
export async function changeLeadStatus(
  lead: { id: string; session_id: string },
  status: LeadStatus,
  expected?: LeadStatusVersion,
): Promise<StatusResult> {
  if (!dataWritesEnabled()) return { ok: false, status: 503, error: WRITES_DISABLED_ERROR };

  let update = createServiceClient().from("client_leads").update({ status })
    .eq("id", lead.id).eq("session_id", lead.session_id);
  if (expected) {
    update = update.eq("status", expected.status).eq("is_test", false);
    update = expected.updatedAt === null
      ? update.is("status_updated_at", null)
      : update.eq("status_updated_at", expected.updatedAt);
    const { data, error } = await update.select("id").maybeSingle();
    if (error) return { ok: false, status: 500, error: error.message };
    if (!data) return { ok: false, status: 409, error: "The lead stage changed. Preview the change again." };
  } else {
    const { error } = await update;
    if (error) return { ok: false, status: 500, error: error.message };
  }
  return { ok: true };
}
