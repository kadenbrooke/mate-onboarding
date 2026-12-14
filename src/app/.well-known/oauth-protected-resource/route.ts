import { authIssuer, connectorOrigin } from "@/lib/connector/access";

export const dynamic = "force-dynamic";

export function GET(request: Request): Response {
  try {
    const resource = connectorOrigin(request);
    if (resource) return Response.json({
      resource: resource.href,
      authorization_servers: [authIssuer()],
      bearer_methods_supported: ["header"],
      resource_name: "Mate Leads",
    });
  } catch {
    // OAuth discovery needs both canonical URLs configured.
  }
  return Response.json({ error: "Connector unavailable." }, { status: 503 });
}
