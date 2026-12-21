import { createMcpHandler } from "mcp-handler";
import { connectorOrigin, connectorTenant, verifyBearer } from "@/lib/connector/access";
import { logConnectorRefusal } from "@/lib/connector/diagnostics";
import { logRpcResponse, readRpcRequests } from "@/lib/connector/request-log";
import { METADATA_PATH } from "@/lib/connector/paths";
import { registerConnector } from "@/lib/connector/tools";
import { dataWritesEnabled } from "@/lib/supabase/write-gate";
import { listenRefusal, methodNotAllowed } from "@/lib/mcp/stateless-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export const GET = methodNotAllowed;
export const DELETE = methodNotAllowed;

const privateHeaders = { "Cache-Control": "no-store" };

export async function POST(request: Request): Promise<Response> {
  const startedAt = performance.now();
  const requests = await readRpcRequests(request);
  return logRpcResponse(requests, await handle(request), startedAt);
}

async function handle(request: Request): Promise<Response> {
  const resource = connectorOrigin(request);
  if (!resource) return Response.json({ error: "Connector unavailable." }, { status: 503, headers: privateHeaders });
  const origin = request.headers.get("origin");
  if (origin && origin !== resource.origin) {
    return Response.json({ error: "Origin refused." }, { status: 403, headers: privateHeaders });
  }

  const challenge = `Bearer resource_metadata="${new URL(METADATA_PATH, resource).href}"`;
  const unauthorized = () => Response.json({ error: "Sign in to Mate." }, {
    status: 401,
    headers: { ...privateHeaders, "WWW-Authenticate": challenge },
  });

  try {
    const identity = await verifyBearer(request);
    if (!identity) return unauthorized();
    const tenant = await connectorTenant(identity.userId);
    if ("branch" in tenant) {
      logConnectorRefusal("mcp_tenant", tenant.branch, tenant.response);
      if (tenant.unavailable) throw new Error("Connector tenant unavailable");
      return Response.json({ error: "Connector access denied." }, { status: 403, headers: privateHeaders });
    }
    const refused = await listenRefusal(request);
    if (refused) {
      refused.headers.set("Cache-Control", "no-store");
      return refused;
    }

    // Capture this request's verified identity in the tool closures.
    const handler = createMcpHandler(
      server => registerConnector(server, { ...tenant.value, clientId: identity.clientId }, dataWritesEnabled()),
      { serverInfo: { name: "Mate Leads", version: "1.0.0" } },
    );
    const response = await handler(request);
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch {
    return Response.json({ error: "Connector temporarily unavailable." }, { status: 503, headers: privateHeaders });
  }
}
