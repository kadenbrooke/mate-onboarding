import { ToolInputError } from "@/lib/connector-kit/server";
import { changeLeadStatus } from "@/lib/leads/change-status";
import type { LeadStatus } from "@/lib/metrics/leads";
import { signSession, verifySession } from "@/lib/session-cookie";
import type { ConnectorTenant } from "./access";
import { connectorLead } from "./data";

export type ConnectorActor = ConnectorTenant & { clientId: string };

interface MoveInput {
  leadId: string;
  stage: LeadStatus;
  confirm?: boolean;
  confirmation?: string;
}

export async function moveStage(actor: ConnectorActor, input: MoveInput) {
  const lead = await connectorLead(actor.sessionId, input.leadId);
  const change = { leadId: lead.id, name: lead.name, from: lead.status, to: input.stage };
  if (!input.confirm && lead.status === input.stage) return { ...change, state: "unchanged" as const };

  const secret = process.env.MATE_SESSION_SECRET;
  if (!secret) throw new ToolInputError("Stage changes are temporarily unavailable.");

  // Sign the reviewed state without retaining an MCP session. The prefix
  // keeps these signatures distinct from Mate's onboarding session cookies.
  const scope = JSON.stringify([
    "mcp-stage/v1", actor.userId, actor.clientId, actor.sessionId,
    lead.id, lead.status, lead.updatedAt, input.stage,
  ]);
  const now = Date.now();
  if (!input.confirm) {
    const expires = now + 5 * 60_000;
    const signature = signSession(`${scope}:${expires}`, secret).slice(-64);
    return { ...change, state: "preview" as const, confirmation: `${expires}.${signature}` };
  }

  const token = /^(\d{13})\.([a-f0-9]{64})$/.exec(input.confirmation ?? "");
  if (!token || Number(token[1]) <= now ||
      !verifySession(`${scope}:${token[1]}.${token[2]}`, secret)) {
    throw new ToolInputError("This confirmation is missing, expired or out of date. Preview the stage change again.");
  }

  const result = await changeLeadStatus(
    { id: lead.id, session_id: actor.sessionId },
    input.stage,
    { status: lead.status, updatedAt: lead.updatedAt },
  );
  if (!result.ok) {
    throw new ToolInputError(result.status === 500 ? "The stage could not be changed." : result.error);
  }
  return { ...change, state: "changed" as const };
}
