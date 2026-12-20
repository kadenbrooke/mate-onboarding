import { AuthInvalidJwtError, AuthUnknownError, isAuthError, isAuthRetryableFetchError } from "@supabase/supabase-js";
import { DEMO_SESSION_ID } from "@/lib/portal/demo";
import { normalizeSessionId, readTenancy, routeSession } from "@/lib/supabase/tenancy";
import { createControlServiceClient, createServiceClient, getBearerAuthClient } from "@/lib/supabase/service";
import { publicUrl } from "@/lib/public-url";

import { logConnectorRefusal, type RefusalResponse } from "./diagnostics";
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

type LookupRefusal = { branch: string; response?: RefusalResponse; unavailable?: boolean };
type LookupResult<T> = { value: T } | LookupRefusal;

export async function connectorTenant(userId: string): Promise<LookupResult<ConnectorTenant>> {
  const tenancy = readTenancy();
  const eligible = enabledSessions().filter(id => routeSession(id, tenancy).served);
  if (!eligible.length) return { branch: "tenant_disabled" };

  // Same control-project identity/session join as checkDashAccess, with direct
  // membership required. Ambiguous membership across enabled tenants is denied.
  const membership = await createControlServiceClient().from("portal_members")
    .select("session_id").eq("user_id", userId).in("session_id", eligible).limit(2);
  if (membership.error) return { branch: "tenant_membership_error", response: membership, unavailable: true };
  const members = membership.data;
  if (members?.length !== 1 || !eligible.includes(members[0].session_id)) {
    return { branch: "tenant_membership_refused", response: membership };
  }

  const sessionId: string = members[0].session_id;
  const result = await createServiceClient().from("onboarding_sessions")
    .select("id, is_demo").eq("id", sessionId).maybeSingle();
  if (result.error) return { branch: "tenant_session_error", response: result, unavailable: true };
  if (result.data?.id !== sessionId || result.data.is_demo !== false) {
    return { branch: "tenant_session_refused", response: result };
  }
  return { value: { userId, sessionId } };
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

export async function trustedOAuthClient(clientId: string): Promise<LookupResult<true>> {
  if (!normalizeSessionId(clientId)) return { branch: "client_id_invalid" };
  const result = await createControlServiceClient().auth.admin.oauth.getClient(clientId);
  if (result.error) {
    return { branch: "client_lookup_error", response: result, unavailable: result.error.status !== 404 };
  }
  const callbacks = result.data?.redirect_uris;
  if (!Array.isArray(callbacks) || !callbacks.length ||
      !callbacks.every(url => typeof url === "string" && connectorCallbackProvider(url) !== null)) {
    return { branch: "untrusted_client", response: result };
  }
  return { value: true };
}

export async function verifyBearer(request: Request): Promise<{ userId: string; clientId: string } | null> {
  const refuse = (branch: string, response?: RefusalResponse) => {
    logConnectorRefusal("verify_bearer", branch, response);
    return null;
  };
  const authorization = request.headers.get("authorization");
  if (!authorization) return refuse("missing_bearer");
  const token = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(authorization)?.[1];
  if (!token || token.length > 8192) return refuse("invalid_bearer");

  // getClaims verifies the signature and expiry via JWKS or Supabase Auth.
  const verifier = getBearerAuthClient();
  const result = await verifier.getClaims(token).catch((error: unknown) => {
    // Supabase reports fetch failures through AuthRetryableFetchError. Let the
    // route send 503 for Auth outages so hosts keep the user's connection.
    if (isAuthRetryableFetchError(error) || error instanceof AuthUnknownError ||
        (isAuthError(error) && (error.status === 429 || (error.status ?? 0) >= 500))) {
      logConnectorRefusal("verify_bearer", "claims_upstream_unavailable", { error });
      throw error;
    }
    return { data: null, error };
  });
  const { data, error } = result;
  if (error instanceof AuthInvalidJwtError && error.message === "JWT has expired") {
    return refuse("expired", result);
  }
  const claims = data?.claims;
  if (!claims) return refuse("claims_verification_failed", result);
  const response = { data: claims };
  if (claims.iss !== authIssuer()) return refuse("issuer_mismatch", response);
  if (![claims.aud].flat().includes("authenticated")) return refuse("audience_mismatch", response);
  if (claims.role !== "authenticated") return refuse("role_mismatch", response);
  if (claims.is_anonymous === true) return refuse("anonymous_user", response);
  if (!Number.isFinite(claims.exp)) return refuse("invalid_expiry", response);
  if (claims.exp <= Date.now() / 1000) return refuse("expired", response);
  if (typeof claims.sub !== "string" || !normalizeSessionId(claims.sub)) {
    return refuse("invalid_subject", response);
  }
  if (claims.client_id == null || claims.client_id === "") return refuse("missing_client_id", response);
  if (typeof claims.client_id !== "string") return refuse("client_id_invalid", response);

  const client = await trustedOAuthClient(claims.client_id);
  if ("branch" in client) {
    logConnectorRefusal("verify_bearer", client.branch, client.response ?? response);
    if (client.unavailable) throw new Error("Connector OAuth registration unavailable");
    return null;
  }
  return { userId: claims.sub, clientId: claims.client_id };
}
