import { FLOW_AGENT_NAMES } from '@/lib/demo-flow/names';

// The shared, publicly viewable sample dashboard shown to waitlisted users.
// is_demo=true session, seeded with sample data. requireDashAccess treats it
// as public, so any authed (or even anonymous) visitor can view it.
export const DEMO_SESSION_ID = "b7573135-d4ec-43bb-bf33-a1d365739784";

// Friendly alias for the demo dashboard. The [sessionId] segment is a uuid
// column everywhere it's queried, so the literal "demo" must be swapped for the
// real demo UUID BEFORE any DB read (Postgres rejects "demo" as invalid uuid
// syntax, which would otherwise 404 the page). Applied at the top of every
// /dash surface + the access gate so /dash/demo resolves to the same public
// is_demo=true session as /dash/<uuid>, with identical (public) auth handling.
export const DEMO_ALIAS = "demo";

export function resolveSessionId(sessionId: string): string {
  return sessionId === DEMO_ALIAS ? DEMO_SESSION_ID : sessionId;
}

/** Whether an id names the public demo however it is spelled: Postgres reads a uuid in
 *  any case, with or without braces and dashes, so a plain === would miss some. */
export function isDemoSessionId(id: string): boolean {
  return id.replace(/[^0-9a-f]/gi, "").toLowerCase() === DEMO_SESSION_ID.replaceAll("-", "");
}

// The demo business runs the whole Auto Mate 5 crew. A real client's crew comes
// from client_capabilities, which is keyed on a CRM contact. The live demo
// session HAS a contact_id: it points at our own company's CRM row, whose
// capability rows describe us, not the demo business. The dashboard never reads
// that contact for the demo (see app/dash/[sessionId]/page.tsx); the demo's four
// capability-backed agents are declared here instead. Command Center is always
// live and needs no row.
export const DEMO_CREW_CAPABILITIES: ReadonlyArray<{ key: string; label: string; status: string }> = [
  { key: "first_responder", label: FLOW_AGENT_NAMES.first_responder, status: "live" },
  { key: "cultivator", label: FLOW_AGENT_NAMES.cultivator, status: "live" },
  { key: "reactivator", label: FLOW_AGENT_NAMES.reactivator, status: "live" },
  { key: "reputation_builder", label: FLOW_AGENT_NAMES.reputation_builder, status: "live" },
];
