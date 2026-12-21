// Supabase Auth generates 32 unpadded, lowercase standard Base32 characters.
const AUTHORIZATION_ID = /^[a-z2-7]{32}$/;

export const CONSENT_PATH = "/oauth/consent";

export function authorizationId(value: unknown): string | null {
  return typeof value === "string" && AUTHORIZATION_ID.test(value) ? value : null;
}

export function consentPath(id: string): string {
  return `${CONSENT_PATH}?authorization_id=${encodeURIComponent(id)}`;
}

/** The existing Google callback only accepts connector consent as a special return path. */
export function consentReturnTo(value: string | null): string | null {
  if (!value?.startsWith(CONSENT_PATH + "?")) return null;
  const id = authorizationId(new URLSearchParams(value.slice(CONSENT_PATH.length)).get("authorization_id"));
  return id ? consentPath(id) : null;
}
