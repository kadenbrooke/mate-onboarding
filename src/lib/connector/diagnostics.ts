const consentBranches = new Set([
  "missing_authorization_id", "invalid_authorization_id", "invalid_failure",
  "auth_client_error", "login_required",
  "tenant_disabled", "tenant_membership_error", "tenant_membership_refused",
  "tenant_session_error", "tenant_session_refused", "tenant_lookup_error",
  "details_error", "details_empty", "details_shape", "details_redirect_refused",
  "details_user_mismatch", "details_callback_refused",
  "client_id_invalid", "client_lookup_error", "untrusted_client",
  "invalid_decision", "decision_error", "decision_empty", "decision_redirect_refused",
]);

// Error bodies can echo inputs. Only emit known codes and fixed messages.
const errorCodes = new Set([
  "unexpected_failure", "validation_failed", "bad_json", "bad_jwt", "invalid_jwt",
  "no_authorization", "not_admin", "user_not_found", "user_banned", "session_not_found",
  "session_expired", "refresh_token_not_found", "refresh_token_already_used",
  "insufficient_aal", "unexpected_audience", "over_request_rate_limit", "request_timeout",
  "oauth_authorization_not_found", "oauth_client_not_found", "oauth_server_disabled",
  "42501", "PGRST116", "PGRST301", "PGRST302",
]);

const errorMessages = new Set([
  "authorization not found", "authorization request cannot be processed",
  "authorization request is no longer pending", "authorization_id is required",
  "authentication required", "unauthorized request origin", "invalid JSON body",
  "action must be 'approve' or 'deny'", "error finding authorization", "error finding client",
  "Error auto-approving authorization", "error approving authorization", "error denying authorization",
  "error storing consent", "OAuth server is not enabled", "OAuth client not found",
  "OAuth client access tokens are not allowed to access this endpoint",
  "This endpoint requires a valid Bearer token", "Session from session_id claim in JWT does not exist",
  "Auth session missing!", "JWT has expired", "Missing exp claim", "Invalid JWT signature",
  "Invalid JWT structure", "User is banned",
]);

const responseFields = new Set([
  "authorization_id", "redirect_uri", "redirect_url", "client", "user", "scope",
  "id", "session_id", "is_demo", "client_id", "client_name", "client_type",
  "registration_type", "redirect_uris", "grant_types", "response_types",
  "token_endpoint_auth_method", "claims", "iss", "aud", "sub", "role", "exp", "iat",
  "is_anonymous", "aal", "amr",
]);

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? value as Record<string, unknown> : {};
}

export type RefusalResponse = { data?: unknown; error?: unknown; status?: number };
export type ConsentStage = "consent" | "consent_action" | "approve" | "deny";

export function logConnectorRefusal(
  stage: ConsentStage | "verify_bearer" | "mcp_tenant",
  branch: string,
  { data, error, status }: RefusalResponse = {},
): string {
  const fields = record(error);
  const code = typeof fields.code === "string" && errorCodes.has(fields.code) ? fields.code : null;
  const message = typeof fields.message === "string" && errorMessages.has(fields.message)
    ? fields.message : error ? "[redacted]" : null;
  const candidateStatus = fields.status ?? status;
  const responseKeys = Object.keys(record(Array.isArray(data) ? data[0] : data))
    .map(key => responseFields.has(key) ? key : "[other]");
  console.log(JSON.stringify({
    event: "mate_connector_refusal", stage, branch, code,
    status: typeof candidateStatus === "number" && Number.isInteger(candidateStatus) &&
      (candidateStatus === 0 || (candidateStatus >= 100 && candidateStatus <= 599)) ? candidateStatus : null,
    message, responseKeys: [...new Set(responseKeys)].sort(),
  }));
  return code ? `${branch}/${code}` : branch;
}

export function consentFailureReason(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const [branch, code, extra] = value.split("/");
  if (extra !== undefined || !consentBranches.has(branch)) return null;
  return code === undefined || errorCodes.has(code) ? value : null;
}
