import { AuthUnknownError, isAuthError, isAuthRetryableFetchError } from "@supabase/supabase-js";
import { DEMO_SESSION_ID } from "@/lib/portal/demo";
import { normalizeSessionId, readTenancy, routeSession } from "@/lib/supabase/tenancy";
import { createControlServiceClient, createServiceClient, getBearerAuthClient } from "@/lib/supabase/service";
import { publicUrl } from "@/lib/public-url";

import { MCP_PATH } from "./paths";

export function connectorOrigin(request: Request) {
  // Production needs a configured canonical URL, including on Vercel.
  if (process.env.NODE_ENV === "production" && !process.env.NEXT_PUBLIC_MATE_URL) return null;
  return publicUrl(MCP_PATH, request);
}

export function authIssuer(): string {
  return new URL("/auth/v1", process.env.NEXT_PUBLIC_SUPABASE_URL).href;
}

function enabledSessions(): string[] {
  const raw = process.env.MATE_CONNECTOR_SESSION_IDS?.trim();
  if (!raw) return [];
  const ids = raw.split(",").map(normalizeSessionId);
  if (ids.some(id => id === null || id === DEMO_SESSION_ID)) return [];
  return [...new Set(ids as string[])];
}

export type ConnectorTenant = { userId: string; sessionId: string };

export async function connectorTenant(userId: string): Promise<ConnectorTenant | null> {
  const tenancy = readTenancy();
  const eligible = enabledSessions().filter(id => routeSession(id, tenancy).served);
  if (!eligible.length) return null;

  // Same control-project identity/session join as checkDashAccess, with direct
  // membership required. Ambiguous membership across enabled tenants is denied.
  const { data: members, error } = await createControlServiceClient().from("portal_members")
    .select("session_id").eq("user_id", userId).in("session_id", eligible).limit(2);
  if (error) throw new Error("Connector membership unavailable");
  if (members?.length !== 1 || !eligible.includes(members[0].session_id)) return null;

  const sessionId: string = members[0].session_id;
  const { data: session, error: sessionError } = await createServiceClient().from("onboarding_sessions")
    .select("id, is_demo").eq("id", sessionId).maybeSingle();
  if (sessionError) throw new Error("Connector tenant unavailable");
  return session?.id === sessionId && session.is_demo === false ? { userId, sessionId } : null;
}

/** Match only callback endpoints operated by the two supported hosts. */
export function connectorCallbackProvider(raw: string, allowResponseQuery = false): "Claude" | "ChatGPT" | null {
  let url: URL;
  try { url = new URL(raw); } catch { return null; }
  if (url.protocol !== "https:" || url.username || url.password || url.port || url.hash) return null;
  if (!allowResponseQuery && url.search) return null;
  if ((url.hostname === "claude.ai" || url.hostname === "claude.com") &&
      url.pathname === "/api/mcp/auth_callback") return "Claude";
  if (url.hostname === "chatgpt.com" && (
    url.pathname === "/connector_platform_oauth_redirect" ||
    /^\/connector\/oauth\/[a-zA-Z0-9_-]+$/.test(url.pathname)
  )) return "ChatGPT";
  return null;
}

export async function trustedOAuthClient(clientId: string): Promise<boolean> {
  if (!normalizeSessionId(clientId)) return false;
  const { data, error } = await createControlServiceClient().auth.admin.oauth.getClient(clientId);
  if (error && error.status !== 404) throw new Error("Connector OAuth registration unavailable");
  const callbacks = data?.redirect_uris;
  return !!callbacks?.length && callbacks.every(url => connectorCallbackProvider(url) !== null);
}

export async function verifyBearer(request: Request): Promise<{ userId: string; clientId: string } | null> {
  const token = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(
    request.headers.get("authorization") ?? "",
  )?.[1];
  if (!token || token.length > 8192) return null;

  // getClaims verifies the signature and expiry via JWKS or Supabase Auth.
  const verifier = getBearerAuthClient();
  const { data } = await verifier.getClaims(token).catch((error: unknown) => {
    // Supabase reports fetch failures through AuthRetryableFetchError. Let the
    // route send 503 for Auth outages so hosts keep the user's connection.
    if (isAuthRetryableFetchError(error) || error instanceof AuthUnknownError ||
        (isAuthError(error) && (error.status === 429 || (error.status ?? 0) >= 500))) throw error;
    return { data: null };
  });
  const claims = data?.claims;
  if (!claims || claims.iss !== authIssuer() || claims.role !== "authenticated" ||
      ![claims.aud].flat().includes("authenticated") || claims.is_anonymous === true ||
      !Number.isFinite(claims.exp) || claims.exp <= Date.now() / 1000 ||
      typeof claims.sub !== "string" || !normalizeSessionId(claims.sub) ||
      typeof claims.client_id !== "string" || !normalizeSessionId(claims.client_id)) return null;
  return { userId: claims.sub, clientId: claims.client_id };
}
