const AUTHORIZATION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const CONSENT_PATH = "/oauth/consent";

export function authorizationId(value: unknown): string | null {
  return typeof value === "string" && AUTHORIZATION_ID.test(value) ? value : null;
}

export function consentPath(id: string): string {
  return `${CONSENT_PATH}?authorization_id=${id}`;
}

/** The existing Google callback only accepts connector consent as a special return path. */
export function consentReturnTo(value: string | null): string | null {
  if (!value?.startsWith(CONSENT_PATH + "?")) return null;
  const id = authorizationId(new URLSearchParams(value.slice(CONSENT_PATH.length)).get("authorization_id"));
  return id ? consentPath(id) : null;
}
