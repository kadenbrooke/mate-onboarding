// @vitest-environment node
import { Children, isValidElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ConsentPage from "./page";

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  getDetails: vi.fn(),
  approve: vi.fn(),
  deny: vi.fn(),
  tenant: vi.fn(),
  client: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  redirect: (location: string) => { throw new Error(location); },
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: mocks.getUser, oauth: {
      getAuthorizationDetails: mocks.getDetails, approveAuthorization: mocks.approve, denyAuthorization: mocks.deny,
    } },
  }),
}));
vi.mock("@/lib/connector/access", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/connector/access")>(),
  connectorTenant: mocks.tenant,
  trustedOAuthClient: mocks.client,
}));

const ID = "mzxw6ytboi2dcmrtgq2tmnzyhe4tambq";
const SESSION = "11111111-0000-4000-8000-000000000001";
const USER = "11111111-0000-4000-8000-000000000002";
const CLIENT = "11111111-0000-4000-8000-000000000003";
const EMAIL = "synthetic@example.test";
const CALLBACK = "https://claude.ai/api/mcp/auth_callback";
const SENSITIVE = "synthetic-code-value";
const DETAILS = {
  authorization_id: ID, user: { id: USER, email: EMAIL }, client: { id: CLIENT },
  redirect_uri: CALLBACK, scope: "openid",
};
const NOT_FOUND = { code: "oauth_authorization_not_found", status: 404, message: "authorization not found" };

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  mocks.getUser.mockResolvedValue({ data: { user: { id: USER, email: EMAIL } }, error: null });
  mocks.getDetails.mockResolvedValue({ data: DETAILS, error: null });
  mocks.tenant.mockResolvedValue({ value: { userId: USER, sessionId: SESSION } });
  mocks.client.mockResolvedValue({ value: true });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

const page = (params: { authorization_id: string | string[]; failed?: string } = { authorization_id: ID }) =>
  ConsentPage({ searchParams: Promise.resolve(params) });

function expectRefusal(fields: Record<string, unknown>) {
  expect(console.log).toHaveBeenCalledTimes(1);
  const [line] = vi.mocked(console.log).mock.calls[0];
  expect(JSON.parse(line)).toMatchObject({ event: "mate_connector_refusal", ...fields });
  for (const value of [ID, SESSION, USER, CLIENT, EMAIL, CALLBACK, SENSITIVE]) expect(line).not.toContain(value);
}

async function allow(pageElement: ReactElement<{ children: React.ReactNode }>) {
  const form = Children.toArray(pageElement.props.children).find(
    (child): child is ReactElement<{ action: (data: FormData) => Promise<void> }> =>
      isValidElement(child) && child.type === "form",
  );
  expect(form).toBeDefined();
  const data = new FormData();
  data.set("decision", "approve");
  return form!.props.action(data);
}

it("sends signed-out users to login with the consent request as next", async () => {
  mocks.getUser.mockResolvedValueOnce({ data: { user: null }, error: null });
  const next = `/oauth/consent?authorization_id=${ID}`;
  await expect(page()).rejects.toThrow(new Error(`/login?next=${encodeURIComponent(next)}`));
  expect(mocks.getDetails).not.toHaveBeenCalled();
});

it.each([
  ["a row UUID", SESSION],
  ["a short value", ID.slice(1)],
  ["an over-long value", ID + "a"],
  ["uppercase", ID.toUpperCase()],
  ["a digit outside Base32", "0" + ID.slice(1)],
  ["a slash", "/" + ID.slice(1)],
  ["a question mark", "?" + ID.slice(1)],
  ["a hash", "#" + ID.slice(1)],
  ["a percent sign", "%" + ID.slice(1)],
  ["a dot", "." + ID.slice(1)],
  ["a space", " " + ID.slice(1)],
  ["a trailing newline", ID + "\n"],
  ["repeated query parameters", [ID, ID]],
])("refuses %s as an invalid authorization ID", async (_, authorization_id) => {
  expect(renderToStaticMarkup(await page({ authorization_id }))).toContain("Reason: invalid_authorization_id");
  expect(mocks.getUser).not.toHaveBeenCalled();
});

it("shows the Supabase details refusal code and emits one safe log line", async () => {
  mocks.getDetails.mockResolvedValue({ data: null, error: NOT_FOUND });
  const html = renderToStaticMarkup(await page());
  expect(html).toContain("Connection unavailable");
  expect(html).toContain("Reason: details_error/oauth_authorization_not_found");
  expectRefusal({ stage: "consent", branch: "details_error", ...NOT_FOUND, responseKeys: [] });
});

it.each([
  [null, "details_empty", []],
  [{ client: { id: CLIENT }, [EMAIL]: SENSITIVE }, "details_shape", ["[other]", "client"]],
])("reports a missing or malformed details response as %j", async (data, branch, responseKeys) => {
  mocks.getDetails.mockResolvedValue({ data, error: null });
  expect(renderToStaticMarkup(await page())).toContain(`Reason: ${branch}`);
  expectRefusal({ stage: "consent", branch, code: null, status: null, message: null, responseKeys });
});

it("refuses a different user and reports only response keys", async () => {
  mocks.getDetails.mockResolvedValue({ data: { ...DETAILS, user: { id: SESSION, email: EMAIL } }, error: null });
  expect(renderToStaticMarkup(await page())).toContain("Reason: details_user_mismatch");
  expectRefusal({
    stage: "consent", branch: "details_user_mismatch",
    responseKeys: ["authorization_id", "client", "redirect_uri", "scope", "user"],
  });
  expect(mocks.client).not.toHaveBeenCalled();
});

it("follows a trusted auto-approval callback", async () => {
  mocks.getDetails.mockResolvedValue({ data: { redirect_url: CALLBACK + "?code=" + SENSITIVE }, error: null });
  await expect(page()).rejects.toThrow(CALLBACK);
  expect(console.log).not.toHaveBeenCalled();
  expect(mocks.approve).not.toHaveBeenCalled();
});

it("looks up the request and approves it with the same authorization ID", async () => {
  const callback = CALLBACK + "?code=" + SENSITIVE;
  mocks.approve.mockResolvedValue({ data: { redirect_url: callback }, error: null });
  const consent = await page();
  expect(renderToStaticMarkup(consent)).toContain("Connect Mate Leads");
  expect(mocks.getDetails).toHaveBeenCalledWith(ID);
  await expect(allow(consent)).rejects.toThrow(new Error(callback));
  expect(mocks.getDetails).toHaveBeenNthCalledWith(2, ID);
  expect(mocks.approve).toHaveBeenCalledWith(ID, { skipBrowserRedirect: true });
});

it("keeps the approval refusal reason across the redirect and redacts upstream text", async () => {
  const consent = await page();
  mocks.approve.mockResolvedValue({
    data: null,
    error: { ...NOT_FOUND, message: `upstream echoed ${ID} ${EMAIL} ${SENSITIVE}` },
  });
  const reason = "decision_error/oauth_authorization_not_found";
  const expected = `/oauth/consent?authorization_id=${ID}&failed=${encodeURIComponent(reason)}`;
  await expect(allow(consent)).rejects.toThrow(new Error(expected));
  expect(mocks.approve).toHaveBeenCalledWith(ID, { skipBrowserRedirect: true });
  const params = new URL(expected, "https://mate.example").searchParams;
  const html = renderToStaticMarkup(await page({
    authorization_id: params.get("authorization_id")!, failed: params.get("failed")!,
  }));
  expect(html).toContain("Reason: " + reason);
  expect(html).toContain("Switch Mate account");
  expectRefusal({
    stage: "approve", branch: "decision_error", code: NOT_FOUND.code, status: 404,
    message: "[redacted]", responseKeys: [],
  });
});

it("refuses an approval redirect outside the trusted callbacks", async () => {
  const consent = await page();
  mocks.approve.mockResolvedValue({ data: { redirect_url: "https://other.example/?code=" + SENSITIVE }, error: null });
  await expect(allow(consent)).rejects.toThrow("failed=decision_redirect_refused");
  expectRefusal({ stage: "approve", branch: "decision_redirect_refused", responseKeys: ["redirect_url"] });
});

it("does not reflect user-supplied failure query text", async () => {
  const html = renderToStaticMarkup(await ConsentPage({
    searchParams: Promise.resolve({ authorization_id: ID, failed: EMAIL }),
  }));
  expect(html).toContain("Reason: invalid_failure");
  expect(html).not.toContain(EMAIL);
  expectRefusal({ stage: "consent", branch: "invalid_failure", responseKeys: [] });
});
