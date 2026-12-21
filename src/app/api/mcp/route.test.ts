// @vitest-environment node
import { generateKeyPairSync, sign } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { proxy } from "@/proxy";
import { getBearerAuthClient } from "@/lib/supabase/service";
import { GET as scopedMetadata } from "../../.well-known/oauth-protected-resource/api/mcp/route";
import { GET as metadata } from "../../.well-known/oauth-protected-resource/route";
import { CONNECTOR_TOOL_NAMES } from "@/lib/connector/tools";
import { DELETE, GET, POST } from "./route";

const ISSUER = "https://fake-auth.example/auth/v1";
const MATE = "https://fake-mate.example";
const DATA = "https://fake-data.example";
const A = "aaaaaaaa-0000-4000-8000-000000000001";
const B = "bbbbbbbb-0000-4000-8000-000000000002";
const USER = "11111111-0000-4000-8000-000000000001";
const OTHER = "11111111-0000-4000-8000-000000000002";
const NO_MEMBERSHIP = "11111111-0000-4000-8000-000000000003";
const LEAD = "22222222-0000-4000-8000-000000000001";
const FOREIGN_LEAD = "22222222-0000-4000-8000-000000000002";
const SERVICED = "22222222-0000-4000-8000-000000000003";
const CLIENT = "33333333-0000-4000-8000-000000000001";
const UNTRUSTED_CLIENT = "33333333-0000-4000-8000-000000000002";
const key = generateKeyPairSync("ec", { namedCurve: "P-256" });
const jwk = { ...key.publicKey.export({ format: "jwk" }), kid: "test-key", alg: "ES256" };
const now = "2026-12-14T16:00:00.000Z";

function signedToken(overrides: Record<string, unknown> = {}, kid = jwk.kid) {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const header = encode({ kid, alg: jwk.alg });
  const payload = encode({
    iss: ISSUER, aud: "authenticated", role: "authenticated", sub: USER, client_id: CLIENT,
    exp: Math.floor(Date.now() / 1000) + 60, ...overrides,
  });
  const body = header + "." + payload;
  return body + "." + sign("sha256", Buffer.from(body), { key: key.privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url");
}

type Row = Record<string, string | number | boolean | null>;
let tables: Record<string, Row[]>;
let requests: { table: string; method: string; filters: URLSearchParams }[];
let changeStageAtPatch: boolean;
let signingKeyId: string;
let jwksFailure: number | "network" | null;
let jwksRequests: number;
let registrationUnavailable: boolean;
let membershipUnavailable: boolean;
let callbacks: string[];

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", new URL(ISSUER).origin);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "fake-publishable");
  vi.stubEnv("SUPABASE_SECRET_KEY", "fake-service-role");
  vi.stubEnv("NEXT_PUBLIC_MATE_URL", MATE);
  vi.stubEnv("MATE_CONNECTOR_SESSION_IDS", A);
  vi.stubEnv("MATE_SESSION_SECRET", "fake-cookie-signing-secret");
  for (const key of ["SUPABASE_DATA_URL", "SUPABASE_DATA_SECRET_KEY", "MATE_DATA_SESSION_IDS", "MATE_MOVED_SESSIONS"]) {
    vi.stubEnv(key, "");
  }
  changeStageAtPatch = false;
  signingKeyId = jwk.kid;
  jwksFailure = null;
  jwksRequests = 0;
  registrationUnavailable = false;
  membershipUnavailable = false;
  callbacks = ["https://claude.ai/api/mcp/auth_callback"];
  requests = [];
  const lead = { name: "Sample lead", service: "Paving", city: "Sample City", status: "open", created_at: now, status_updated_at: null, is_test: false };
  tables = {
    portal_members: [{ user_id: USER, session_id: A }, { user_id: OTHER, session_id: B }],
    onboarding_sessions: [{ id: A, is_demo: false }, { id: B, is_demo: false }],
    client_leads: [
      { ...lead, id: LEAD, session_id: A },
      { ...lead, name: "Other tenant lead", id: FOREIGN_LEAD, session_id: B },
      { ...lead, name: "Serviced sample", id: SERVICED, session_id: A, status: "serviced" },
    ],
    client_lead_scores: [
      { session_id: A, lead_id: LEAD, score: 64 }, { session_id: B, lead_id: FOREIGN_LEAD, score: 99 },
      { session_id: A, lead_id: SERVICED, score: 95 },
    ],
    lead_messages: [
      { id: "1", session_id: A, lead_id: LEAD, author: "lead", channel: "sms", body: "Sample message", created_at: now },
      { id: "2", session_id: B, lead_id: FOREIGN_LEAD, author: "lead", channel: "sms", body: "Other tenant message", created_at: now },
    ],
    client_appointments: [],
    client_events: [
      { id: "1", session_id: A, kind: "inquiry", agent: "Mate", message: "Sample event", created_at: now },
      { id: "2", session_id: B, kind: "inquiry", agent: "Mate", message: "Other tenant event", created_at: now },
    ],
  };
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (url.origin !== new URL(ISSUER).origin && url.origin !== DATA) throw new Error("Unexpected destination in offline test");
    if (url.pathname === "/auth/v1/.well-known/jwks.json") {
      jwksRequests += 1;
      if (jwksFailure === "network") throw new TypeError("Fake network outage");
      if (jwksFailure) return Response.json({ message: `Fake upstream outage for ${USER}` }, { status: jwksFailure });
      return Response.json({ keys: [{ ...jwk, kid: signingKeyId }] });
    }
    if (url.pathname.startsWith("/auth/v1/admin/oauth/clients/")) {
      if (registrationUnavailable) {
        return Response.json({ message: `Fake lookup failure for ${CLIENT}` }, { status: 503 });
      }
      return Response.json({ redirect_uris: [
        ...callbacks,
        ...(url.pathname.endsWith(UNTRUSTED_CLIENT) ? ["https://untrusted.example/callback"] : []),
      ] });
    }
    const table = url.pathname.replace("/rest/v1/", "");
    if (!(table in tables)) throw new Error(`Unexpected fake table: ${table}`);
    requests.push({ table, method: request.method, filters: url.searchParams });
    if (table === "portal_members" && membershipUnavailable) {
      return Response.json({ message: `Fake membership failure for ${USER}` }, { status: 500 });
    }
    if (request.method === "PATCH" && changeStageAtPatch) {
      tables.client_leads[0].status = "quoted";
    }
    const { searchParams: params } = url;
    const matching = tables[table].filter(row => [...params].every(([name, filter]) => {
      if (["select", "order", "offset", "limit"].includes(name)) return true;
      if (filter === "is.null") return row[name] === null;
      if (filter === "not.is.null") return row[name] !== null;
      if (filter.startsWith("eq.")) return String(row[name]) === filter.slice(3);
      if (filter.startsWith("neq.")) return String(row[name]) !== filter.slice(4);
      if (filter.startsWith("gte.")) return String(row[name]) >= filter.slice(4);
      if (filter.startsWith("lt.")) return String(row[name]) < filter.slice(3);
      if (filter.startsWith("in.(")) return filter.slice(4, -1).split(",").includes(String(row[name]));
      throw new Error(`Unexpected fake filter: ${filter}`);
    }));
    const order = params.get("order")?.split(",") ?? [];
    matching.sort((left, right) => {
      for (const sort of order) {
        const [column, direction] = sort.split(".");
        const comparison = String(left[column]).localeCompare(String(right[column]), "en", { numeric: true });
        if (comparison) return direction === "desc" ? -comparison : comparison;
      }
      return 0;
    });
    const offset = Number(params.get("offset") ?? 0);
    const page = matching.slice(offset, offset + Number(params.get("limit") ?? matching.length));
    if (request.method === "PATCH") {
      const patch = await request.json();
      page.forEach(row => Object.assign(row, patch));
    } else if (request.method !== "GET") {
      throw new Error(`Unexpected fake write: ${request.method}`);
    }
    const columns = params.get("select")?.split(",") ?? [];
    const result = page.map(row => Object.fromEntries(columns.map(name => [name, row[name]])));
    // Older PostgREST clients ask for a single JSON object on mutations.
    return Response.json(request.headers.get("accept")?.includes("vnd.pgrst.object") ? result[0] ?? null : result);
  }));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function rpc(method: string, params: Record<string, unknown> = {}, bearer: string | null = signedToken()) {
  return POST(new Request(MATE + "/api/mcp", {
    method: "POST",
    headers: {
      "Content-Type": "application/json", Accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": "2025-11-25", ...(bearer ? { Authorization: "Bearer " + bearer } : {}),
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  }));
}

async function unwrap(response: Response) {
  expect(response.status).toBe(200);
  const payload = await response.text();
  const message = JSON.parse(response.headers.get("content-type")?.includes("text/event-stream")
    ? payload.split("\n").find(line => line.startsWith("data: "))!.slice(6)
    : payload);
  return message.result ?? message.error;
}

const tool = async (name: string, args: Record<string, unknown> = {}) =>
  unwrap(await rpc("tools/call", { name, arguments: args }));
const patches = () => requests.filter(request => request.method === "PATCH");

// console.log lines of one structured event (refusals and request lines share stdout).
const logLines = (event: string): string[] => vi.mocked(console.log).mock.calls
  .map(([line]) => String(line)).filter(line => line.includes(`"event":"${event}"`));
const refusals = () => logLines("mate_connector_refusal");

function expectSafeRefusal(fields: Record<string, unknown>, ...sensitive: string[]) {
  expect(refusals()).toHaveLength(1);
  const [line] = refusals();
  expect(JSON.parse(line)).toMatchObject({ event: "mate_connector_refusal", ...fields });
  for (const value of sensitive) expect(line).not.toContain(value);
}

describe("Mate MCP endpoint", () => {
  it("challenges unauthenticated requests and advertises the pinned project issuer", async () => {
    const response = await rpc("tools/list", {}, null);
    expect(response.status).toBe(401);
    expect(refusals()).toEqual([expect.stringContaining('"branch":"missing_bearer"')]);
    expect(response.headers.get("WWW-Authenticate")).toBe(`Bearer resource_metadata="${MATE}/.well-known/oauth-protected-resource"`);
    expect(await metadata(new Request("https://fake-host.example/")).json()).toMatchObject({
      resource: MATE + "/api/mcp", authorization_servers: [ISSUER],
    });
    expect(requests).toEqual([]);
  });

  it("serves the same discovery document at the RFC 9728 path in a dedicated deployment", async () => {
    vi.stubEnv("SUPABASE_DATA_URL", DATA);
    vi.stubEnv("SUPABASE_DATA_SECRET_KEY", "fake-dedicated-key");
    vi.stubEnv("MATE_DATA_SESSION_IDS", A);
    const request = new NextRequest(MATE + "/.well-known/oauth-protected-resource/api/mcp");
    expect((await proxy(request)).headers.get("x-middleware-next")).toBe("1");
    const response = scopedMetadata(request);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(await metadata(request).json());
  });

  it.each([
    "https://claude.ai/api/mcp/auth_callback",
    "https://claude.com/api/mcp/auth_callback",
    "https://chatgpt.com/connector_platform_oauth_redirect",
    "https://chatgpt.com/connector/oauth/test-callback_1",
  ])("accepts OAuth clients registered with %s", async callback => {
    callbacks = [callback];
    expect((await rpc("tools/list")).status).toBe(200);
  });

  it("reuses a verifier and caches a newly discovered signing key", async () => {
    const verifier = getBearerAuthClient();
    signingKeyId = "rotated-test-key";
    const token = signedToken({}, signingKeyId);
    expect((await rpc("tools/list", {}, token)).status).toBe(200);
    expect((await rpc("tools/list", {}, token)).status).toBe(200);
    expect(getBearerAuthClient()).toBe(verifier);
    expect(jwksRequests).toBe(1);
  });

  it.each([503, 429, "network"] as const)("returns 503 during a JWKS failure (%s)", async failure => {
    jwksFailure = failure;
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const token = signedToken({}, "uncached-test-key");
      const response = await rpc("tools/list", {}, token);
      expect(response.status).toBe(503);
      expect(response.headers.has("WWW-Authenticate")).toBe(false);
      expectSafeRefusal({
        stage: "verify_bearer", branch: "claims_upstream_unavailable",
        status: failure === "network" ? 0 : failure, message: "[redacted]",
      }, token, USER, CLIENT);
      expect(jwksRequests).toBe(1);
      expect(requests).toEqual([]);
    } finally {
      log.mockRestore();
    }
  });

  it("logs a single safe refusal when OAuth registration lookup is unavailable", async () => {
    registrationUnavailable = true;
    const token = signedToken();
    const response = await rpc("tools/list", {}, token);
    expect(response.status).toBe(503);
    expect(response.headers.has("WWW-Authenticate")).toBe(false);
    expectSafeRefusal({
      stage: "verify_bearer", branch: "client_lookup_error", status: 503, message: "[redacted]",
    }, token, USER, CLIENT);
    expect(requests).toEqual([]);
  });

  it("accepts a signed OAuth access token with an authenticated audience array", async () => {
    expect((await rpc("tools/list", {}, signedToken({ aud: ["authenticated"], aal: "aal1" }))).status).toBe(200);
    expect(refusals()).toEqual([]);
  });

  it.each([
    ["issuer_mismatch", { iss: "https://other-auth.example/auth/v1" }],
    ["audience_mismatch", { aud: "other-client" }],
    ["expired", { exp: 1 }],
    ["missing_client_id", { client_id: undefined }],
    ["untrusted_client", { client_id: UNTRUSTED_CLIENT }],
  ])("logs %s for a rejected access token", async (branch, claims) => {
    const token = signedToken(claims);
    expect((await rpc("tools/list", {}, token)).status).toBe(401);
    expect(refusals()).toHaveLength(1);
    const [line] = refusals();
    expect(JSON.parse(line)).toMatchObject({ event: "mate_connector_refusal", stage: "verify_bearer", branch });
    for (const value of [token, USER, CLIENT, UNTRUSTED_CLIENT, ...Object.values(claims)]) {
      if (typeof value === "string") expect(line).not.toContain(value);
    }
    expect(requests.every(request => ["portal_members", "onboarding_sessions"].includes(request.table))).toBe(true);
  });

  it("challenges a malformed JWT", async () => {
    expect((await rpc("tools/list", {}, "a.b.c")).status).toBe(401);
    expect(requests).toEqual([]);
  });

  it("rejects a forged signature", async () => {
    const token = signedToken().split(".");
    token[2] = Buffer.alloc(64).toString("base64url");
    expect((await rpc("tools/list", {}, token.join("."))).status).toBe(401);
    expect(requests).toEqual([]);
  });

  it.each([OTHER, NO_MEMBERSHIP])("denies a user without membership in the enabled tenant", async subject => {
    const token = signedToken({ sub: subject });
    expect((await rpc("tools/call", { name: "pipeline", arguments: {} }, token)).status).toBe(403);
    expectSafeRefusal({ stage: "mcp_tenant", branch: "tenant_membership_refused" }, token, subject, A);
    expect(requests.map(request => request.table)).toEqual(["portal_members"]);
  });

  it("logs a single safe refusal when tenant membership lookup is unavailable", async () => {
    membershipUnavailable = true;
    const token = signedToken();
    expect((await rpc("tools/list", {}, token)).status).toBe(503);
    expectSafeRefusal({
      stage: "mcp_tenant", branch: "tenant_membership_error", status: 500, message: "[redacted]",
    }, token, USER, A);
    expect(requests.map(request => request.table)).toEqual(["portal_members"]);
  });

  it("refuses safely if the connector is off or that session has moved", async () => {
    vi.stubEnv("MATE_CONNECTOR_SESSION_IDS", "");
    expect((await rpc("tools/list")).status).toBe(403);
    vi.stubEnv("MATE_CONNECTOR_SESSION_IDS", A);
    vi.stubEnv("MATE_MOVED_SESSIONS", A + "=https://moved.example");
    expect((await rpc("tools/list")).status).toBe(403);
    expect(requests).toEqual([]);
  });

  it("refuses foreign lead IDs and caller-supplied tenant IDs", async () => {
    expect(await tool("lead_conversation", { leadId: FOREIGN_LEAD })).toMatchObject({
      isError: true, structuredContent: { error: "Lead not found." },
    });
    expect(await tool("move_lead_stage", { leadId: FOREIGN_LEAD, stage: "booked" })).toMatchObject({
      isError: true, structuredContent: { error: "Lead not found." },
    });
    const before = requests.length;
    const invalid = await tool("pipeline", { session_id: B });
    expect(invalid.isError ?? !!invalid.code).toBe(true);
    expect(requests.slice(before).map(entry => entry.table)).toEqual(["portal_members", "onboarding_sessions"]);
    expect(requests.filter(entry => entry.table === "client_leads").every(entry =>
      entry.filters.get("session_id") === `eq.${A}`)).toBe(true);
    expect(requests.some(entry => entry.table === "lead_messages")).toBe(false);
    expect(patches()).toEqual([]);
  });

  it("lists only the six intended tools and every successful tool returns text and structured content", async () => {
    const names = ["pipeline", "hot_leads", "lead_conversation", "appointments", "recent_activity", "move_lead_stage"];
    expect(CONNECTOR_TOOL_NAMES).toEqual(names);
    const list = await unwrap(await rpc("tools/list"));
    expect(list.tools.map((entry: { name: string }) => entry.name)).toEqual(names);
    expect(list.tools.filter((entry: { annotations: { readOnlyHint: boolean } }) => !entry.annotations.readOnlyHint)
      .map((entry: { name: string }) => entry.name)).toEqual(["move_lead_stage"]);
    const resources = await unwrap(await rpc("resources/list"));
    expect(resources.resources).toHaveLength(6);
    // Every tool's screen is listed and readable with the same metadata shape as
    // the AMOS demo connector Claude renders. Claude refuses to draw a screen
    // whose `_meta.ui.domain` is not its own claudemcpcontent.com sandbox name
    // ("There was a problem displaying content"), so no domain at all.
    for (const entry of list.tools as { _meta: Record<string, unknown> & { ui: { resourceUri: string } } }[]) {
      const uri = entry._meta.ui.resourceUri;
      // Exactly the tool shape of the AMOS demo and Swingin clock connectors,
      // whose screens render in Claude: no outputSchema, oauth2 with no scopes key.
      expect(Object.keys(entry).sort()).toEqual(["_meta", "annotations", "description", "inputSchema", "name", "title"]);
      expect(entry._meta).toEqual({
        ui: { resourceUri: uri, visibility: ["model", "app"] }, securitySchemes: [{ type: "oauth2" }], "ui/resourceUri": uri,
      });
      const listed = resources.resources.find((resource: { uri: string }) => resource.uri === uri);
      expect(listed).toMatchObject({ mimeType: "text/html;profile=mcp-app", _meta: { ui: { prefersBorder: false } } });
      expect(listed._meta).toEqual({ ui: { prefersBorder: false } });
      const screen = await unwrap(await rpc("resources/read", { uri }));
      expect(screen.contents).toHaveLength(1);
      expect(screen.contents[0]).toEqual({
        uri, mimeType: "text/html;profile=mcp-app", text: expect.stringMatching(/^<!DOCTYPE html>/), _meta: { ui: { prefersBorder: false } },
      });
      expect(screen.contents[0].text).not.toMatch(/<script[^>]+src=|<link[^>]+href=|@import|url\(\s*["']?https?:/i);
    }
    expect(JSON.stringify(resources)).not.toContain('"domain"');

    const results = await Promise.all(names.map(name => tool(name,
      name === "lead_conversation" ? { leadId: LEAD } : name === "move_lead_stage" ? { leadId: LEAD, stage: "booked" } : {},
    )));
    for (const result of results) {
      expect(result.isError).toBeUndefined();
      expect(result.content[0]).toMatchObject({ type: "text", text: expect.stringMatching(/\S/) });
      expect(result.structuredContent).toEqual(expect.any(Object));
      expect(JSON.stringify(result)).not.toContain("Other tenant");
    }
    expect(results[1].structuredContent.leads.map((lead: { leadId: string }) => lead.leadId)).toEqual([LEAD]);
    expect(results[2].content[0].text).toContain("Sample message");

    const unknown = await tool("send_message", { leadId: LEAD, body: "Sample outbound text" });
    expect(unknown.isError ?? !!unknown.code).toBe(true);
    expect(patches()).toEqual([]);
  });

  it("omits scored leads with a stage outside the pipeline", async () => {
    const legacyId = "22222222-0000-4000-8000-000000000004";
    tables.client_leads.push({ ...tables.client_leads[0], id: legacyId, status: "won" });
    tables.client_lead_scores.push({ session_id: A, lead_id: legacyId, score: 100 });

    const result = await tool("hot_leads");
    expect(result.structuredContent.leads.map((lead: { leadId: string }) => lead.leadId)).toEqual([LEAD]);
    expect(requests.find(request => request.table === "client_leads")?.filters.get("status"))
      .toBe("in.(open,booked,quoted)");
  });

  it("requires a bound confirmation before updating once", async () => {
    const preview = await tool("move_lead_stage", { leadId: LEAD, stage: "booked" });
    const { confirmation } = preview.structuredContent;
    expect(preview.structuredContent.state).toBe("preview");
    expect(await tool("move_lead_stage", { leadId: LEAD, stage: "booked", confirm: true })).toMatchObject({ isError: true });
    expect(await tool("move_lead_stage", { leadId: LEAD, stage: "quoted", confirm: true, confirmation })).toMatchObject({ isError: true });
    expect(patches()).toEqual([]);
    const args = { leadId: LEAD, stage: "booked", confirm: true, confirmation };
    expect((await tool("move_lead_stage", args)).structuredContent.state).toBe("changed");
    expect(await tool("move_lead_stage", args)).toMatchObject({ isError: true });
    expect(tables.client_leads[0].status).toBe("booked");
    expect(patches().map(entry => entry.table)).toEqual(["client_leads"]);
    expect(patches()[0].filters.get("session_id")).toBe(`eq.${A}`);
    expect(patches()[0].filters.get("status")).toBe("eq.open");
  });

  it("refuses confirmed stage moves while dedicated writes are disabled", async () => {
    vi.stubEnv("SUPABASE_DATA_URL", DATA);
    vi.stubEnv("SUPABASE_DATA_SECRET_KEY", "fake-dedicated-key");
    vi.stubEnv("MATE_DATA_SESSION_IDS", A);
    vi.stubEnv("JC_DASHBOARD_WRITES_ENABLED", "");
    const args = { leadId: LEAD, stage: "booked" };
    const preview = await tool("move_lead_stage", args);
    const before = requests.length;
    const confirm = { ...args, confirm: true, confirmation: preview.structuredContent.confirmation };
    expect(await tool("move_lead_stage", confirm)).toMatchObject({
      isError: true, structuredContent: { error: "Dashboard writes are not enabled on this deployment yet." },
    });
    expect(requests.slice(before).map(entry => entry.table)).toEqual(["portal_members", "onboarding_sessions"]);
    expect(patches()).toEqual([]);
    vi.stubEnv("JC_DASHBOARD_WRITES_ENABLED", "1");
    expect((await tool("move_lead_stage", confirm)).structuredContent.state).toBe("changed");
  });

  it("rechecks the stage revision and atomically refuses a concurrent change", async () => {
    const args = { leadId: LEAD, stage: "booked" };
    const first = await tool("move_lead_stage", args);
    tables.client_leads[0].status_updated_at = now;
    expect(await tool("move_lead_stage", {
      ...args, confirm: true, confirmation: first.structuredContent.confirmation,
    })).toMatchObject({ isError: true });
    expect(patches()).toEqual([]);
    const second = await tool("move_lead_stage", args);
    changeStageAtPatch = true;
    expect(await tool("move_lead_stage", {
      ...args, confirm: true, confirmation: second.structuredContent.confirmation,
    })).toMatchObject({ isError: true });
    expect(tables.client_leads[0].status).toBe("quoted");
  });

  it("uses Mountain calendar dates and scopes appointments on the DST transition", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-03-08T18:00:00Z"));
    try {
      await tool("appointments", { window: "today" });
      const query = requests.find(entry => entry.table === "client_appointments")!.filters;
      expect(query.get("session_id")).toBe(`eq.${A}`);
      expect(query.getAll("starts_at")).toEqual(["gte.2026-03-08T07:00:00.000Z", "lt.2026-03-09T06:00:00.000Z"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("refuses streaming sessions and subscriptions", async () => {
    expect(GET().status).toBe(405);
    expect(DELETE().status).toBe(405);
    expect(await unwrap(await rpc("subscriptions/listen"))).toMatchObject({ code: -32601 });
  });
});

describe("Mate MCP request log", () => {
  const settle = () => new Promise(resolve => setTimeout(resolve, 5));
  const requestLines = () => logLines("mate_connector_request").map(line => JSON.parse(line));

  it("logs one safe line per request with what the host asked for and got", async () => {
    const token = signedToken();
    await unwrap(await rpc("initialize", {
      protocolVersion: "2025-11-25",
      clientInfo: { name: "claude-ai", version: "0.1.0" },
      capabilities: { extensions: { "io.modelcontextprotocol/ui": { mimeTypes: ["text/html;profile=mcp-app"] } } },
    }, token));
    await unwrap(await rpc("tools/list", {}, token));
    await unwrap(await rpc("resources/read", { uri: "ui://mate-leads/pipeline.html" }, token));
    await unwrap(await rpc("tools/call", { name: "pipeline", arguments: { stage: "open" } }, token));
    await unwrap(await rpc("tools/call", { name: "lead_conversation", arguments: { leadId: FOREIGN_LEAD } }, token));
    await settle();

    const lines = requestLines();
    expect(lines).toEqual([
      {
        event: "mate_connector_request", method: "initialize", protocolHeader: "2025-11-25",
        clientName: "claude-ai", clientVersion: "0.1.0", requestedProtocol: "2025-11-25",
        uiExtension: true, uiMimeTypes: ["text/html;profile=mcp-app"],
        status: 200, durationMs: expect.any(Number), bytes: expect.any(Number), negotiatedProtocol: "2025-11-25",
      },
      expect.objectContaining({ method: "tools/list", status: 200, items: 6 }),
      expect.objectContaining({
        method: "resources/read", uri: "ui://mate-leads/pipeline.html", status: 200,
        contents: 1, mimeType: "text/html;profile=mcp-app", uiMetaKeys: ["prefersBorder"],
      }),
      expect.objectContaining({ method: "tools/call", tool: "pipeline", status: 200, toolError: false }),
      expect.objectContaining({ method: "tools/call", tool: "lead_conversation", status: 200, toolError: true }),
    ]);
    for (const line of lines) {
      expect(line.bytes).toBeGreaterThan(0);
      expect(line.durationMs).toBeGreaterThanOrEqual(0);
    }
    const raw = logLines("mate_connector_request").join("\n");
    for (const secret of [token, USER, CLIENT, A, LEAD, FOREIGN_LEAD, "Sample lead", "Sample City", '"stage"', "arguments"]) {
      expect(raw).not.toContain(secret);
    }
  });

  it("logs refused requests with their status and no identity", async () => {
    await rpc("tools/list", {}, null);
    const foreign = signedToken({ sub: OTHER });
    await rpc("tools/call", { name: "pipeline", arguments: {} }, foreign);
    await settle();
    expect(requestLines()).toEqual([
      expect.objectContaining({ method: "tools/list", status: 401 }),
      expect.objectContaining({ method: "tools/call", tool: "pipeline", status: 403 }),
    ]);
    const raw = logLines("mate_connector_request").join("\n");
    for (const secret of [foreign, OTHER, CLIENT, A]) expect(raw).not.toContain(secret);
  });

  const hostile = [
    "owner@example.com", LEAD, "a" + LEAD, "pipeline\n{\"event\":\"mate_connector_request\",\"forged\":true}",
  ];

  it.each(hostile)("logs caller text %j as [other] in every field", async value => {
    const token = signedToken();
    await rpc(value, {}, token);
    await rpc("tools/call", { name: value, arguments: { leadId: LEAD } }, token);
    await rpc("resources/read", { uri: value }, token);
    await rpc("resources/read", { uri: "ui://mate-leads/pipeline.html?" + value }, token);
    await rpc("initialize", {
      protocolVersion: value, clientInfo: { name: value, version: value },
      capabilities: { extensions: { "io.modelcontextprotocol/ui": { mimeTypes: [value] } } },
    }, token);
    await settle();
    const lines = requestLines();
    expect(lines.map(line => [line.method, line.tool ?? line.uri ?? line.clientName ?? null])).toEqual([
      ["[other]", null], ["tools/call", "[other]"], ["resources/read", "[other]"], ["resources/read", "[other]"],
      ["initialize", "[other]"],
    ]);
    expect(lines[4]).toMatchObject({ requestedProtocol: "[other]", clientVersion: "[other]", uiMimeTypes: ["[other]"] });
    const raw = logLines("mate_connector_request");
    expect(raw).toHaveLength(5);
    for (const line of raw) {
      expect(line).not.toContain("example.com");
      expect(line).not.toContain(LEAD);
      expect(line).not.toContain("forged");
      expect(line).not.toMatch(/\n/);
    }
  });

  it("logs only known client names and digit-and-dot versions", async () => {
    await rpc("initialize", { protocolVersion: "2025-11-25", clientInfo: { name: "openai-mcp", version: "1.0.0" }, capabilities: {} });
    await rpc("initialize", { protocolVersion: "2025-11-25", clientInfo: { name: "claude-ai", version: "1.0.0-beta" }, capabilities: {} });
    await rpc("initialize", { protocolVersion: "2025-11-25", clientInfo: { name: "claude-ai", version: "1".repeat(21) }, capabilities: {} });
    await settle();
    expect(requestLines().map(line => [line.clientName, line.clientVersion, line.uiExtension])).toEqual([
      ["openai-mcp", "1.0.0", false], ["claude-ai", "[other]", false], ["claude-ai", "[other]", false],
    ]);
  });

  it("logs unparsable bodies once, with no body text", async () => {
    await POST(new Request(MATE + "/api/mcp", {
      method: "POST", body: "not json " + LEAD,
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + signedToken() },
    }));
    await settle();
    expect(requestLines()).toEqual([expect.objectContaining({ method: "[unparsed]" })]);
    expect(logLines("mate_connector_request").join("\n")).not.toContain(LEAD);
  });

  it("logs every message of a 25-message batch", async () => {
    const batch = Array.from({ length: 25 }, (_, i) => i % 5 === 4
      ? { jsonrpc: "2.0", id: i, method: "resources/read", params: { uri: "ui://mate-leads/pipeline.html" } }
      : { jsonrpc: "2.0", id: i, method: "tools/call", params: { name: i % 2 ? "hot_leads" : LEAD, arguments: {} } });
    const response = await POST(new Request(MATE + "/api/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json", Accept: "application/json, text/event-stream",
        "MCP-Protocol-Version": "2025-11-25", Authorization: "Bearer " + signedToken(),
      },
      body: JSON.stringify(batch),
    }));
    await response.text();
    await settle();
    const lines = requestLines();
    expect(lines).toHaveLength(25);
    expect(lines.map(line => line.tool ?? line.uri)).toEqual(batch.map(message => message.method === "resources/read"
      ? "ui://mate-leads/pipeline.html" : message.params.name === LEAD ? "[other]" : "hot_leads"));
    expect(lines.every(line => line.status === response.status)).toBe(true);
    expect(logLines("mate_connector_request").join("\n")).not.toContain(LEAD);
  });
});

describe("Mate screens behind the official MCP Apps host", () => {
  // The real MCP client (@modelcontextprotocol/client) talks to this route,
  // and the real host bridge (@modelcontextprotocol/ext-apps AppBridge, pinned)
  // runs each screen through the current spec's handshake in a DOM: the same
  // code path the reference basic-host uses, minus the browser iframe.
  type HostWindow = {
    document: Document;
    postMessage: (message: unknown) => void;
    dispatchEvent: (event: unknown) => boolean;
    MessageEvent: new (type: string, init: { data: unknown; source: unknown }) => unknown;
    close: () => void;
  };

  async function connectClient() {
    const { Client, StreamableHTTPClientTransport } = await import("@modelcontextprotocol/client");
    const client = new Client({ name: "reference-host", version: "1.0.0" }, {
      capabilities: { extensions: { "io.modelcontextprotocol/ui": { mimeTypes: ["text/html;profile=mcp-app"] } } },
    } as never);
    const transport = new StreamableHTTPClientTransport(new URL(MATE + "/api/mcp"), {
      fetch: (url, init) => POST(new Request(url, init)),
      requestInit: { headers: { Authorization: "Bearer " + signedToken() } },
    });
    await client.connect(transport);
    return client;
  }

  async function mountWithHost(
    client: Awaited<ReturnType<typeof connectClient>>, html: string, toolInput: Record<string, unknown>, result: unknown,
  ) {
    // @ts-expect-error -- jsdom ships no type declarations; the members used are typed above.
    const { JSDOM, VirtualConsole } = await import("jsdom");
    const { AppBridge } = await import("@modelcontextprotocol/ext-apps/app-bridge");
    const errors: string[] = [];
    const traffic: string[] = [];
    let win: HostWindow | null = null;
    const transport = {
      onmessage: undefined as ((message: never) => void) | undefined,
      onclose: undefined as (() => void) | undefined,
      onerror: undefined as ((error: Error) => void) | undefined,
      async start() {},
      async close() { transport.onclose?.(); },
      async send(message: { method?: string; id?: unknown }) {
        traffic.push("host->view " + (message.method ?? "response"));
        win!.dispatchEvent(new win!.MessageEvent("message", { data: message, source: win }));
      },
    };
    const bridge = new AppBridge(client as never, { name: "reference-host", version: "1.0.0" },
      { serverTools: {}, logging: {}, updateModelContext: { text: {} } },
      { hostContext: { theme: "light", displayMode: "inline", availableDisplayModes: ["inline"], platform: "web" } });
    bridge.onerror = error => errors.push("bridge: " + error.message);
    bridge.onupdatemodelcontext = async () => ({});
    const sizes: { width?: number; height?: number }[] = [];
    bridge.onsizechange = size => { sizes.push(size); };
    const initialized = new Promise<void>(resolve => {
      bridge.oninitialized = async () => {
        await bridge.sendToolInput({ arguments: toolInput });
        await bridge.sendToolResult(result as never);
        resolve();
      };
    });
    await bridge.connect(transport as never);
    const virtualConsole = new VirtualConsole();
    for (const level of ["error", "warn"]) virtualConsole.on(level, (...args: unknown[]) => errors.push(`console.${level}: ${args.join(" ")}`));
    virtualConsole.on("jsdomError", (error: Error) => errors.push(`uncaught: ${error.message}`));
    const dom = new JSDOM(html, {
      runScripts: "dangerously", pretendToBeVisual: true, virtualConsole,
      beforeParse(view: HostWindow) {
        view.postMessage = message => {
          traffic.push("view->host " + ((message as { method?: string }).method ?? "response"));
          setTimeout(() => transport.onmessage?.(message as never), 0);
        };
      },
    });
    win = dom.window as HostWindow;
    await initialized;
    const flush = async () => { for (let i = 0; i < 20; i += 1) await new Promise(resolve => setTimeout(resolve, 0)); };
    await flush();
    const root = () => win!.document.getElementById("root")!;
    return {
      errors, traffic, sizes, flush,
      text: () => root().textContent!.replace(/\s+/g, " ").trim(),
      click: async (selector: string) => { root().querySelector<HTMLElement>(selector)!.click(); await flush(); },
      close: async () => { await bridge.close(); win!.close(); },
    };
  }

  it("lists, reads and renders every screen through the spec handshake with no errors", async () => {
    tables.client_leads.push(
      { ...tables.client_leads[0], id: "22222222-0000-4000-8000-000000000011", name: null, service: null, city: null },
      { ...tables.client_leads[0], id: "22222222-0000-4000-8000-000000000012", name: "", status: "booked" },
    );
    const { getToolUiResourceUri, McpUiToolMetaSchema, McpUiResourceMetaSchema, RESOURCE_MIME_TYPE } =
      await import("@modelcontextprotocol/ext-apps/app-bridge");
    const client = await connectClient();
    try {
      const { tools } = await client.listTools();
      const args: Record<string, Record<string, unknown>> = {
        lead_conversation: { leadId: LEAD }, move_lead_stage: { leadId: LEAD, stage: "booked" },
      };
      const expected: Record<string, string> = {
        pipeline: "Unnamed lead", hot_leads: "Sample lead", lead_conversation: "Sample message",
        appointments: "No appointments", recent_activity: "Sample event", move_lead_stage: "Confirm move to Booked",
      };
      expect(tools.map(entry => entry.name)).toEqual(Object.keys(expected));
      for (const entry of tools) {
        expect(McpUiToolMetaSchema.safeParse(entry._meta?.ui).success).toBe(true);
        const uri = getToolUiResourceUri(entry)!;
        const { contents } = await client.readResource({ uri });
        const [screen] = contents as unknown as { mimeType: string; text: string; _meta: { ui: unknown } }[];
        expect(screen.mimeType).toBe(RESOURCE_MIME_TYPE);
        expect(McpUiResourceMetaSchema.safeParse(screen._meta.ui).success).toBe(true);
        const result = await client.callTool({ name: entry.name, arguments: args[entry.name] ?? {} });
        expect(result.isError, entry.name).toBeFalsy();

        const view = await mountWithHost(client, screen.text, args[entry.name] ?? {}, result);
        try {
          expect(view.errors, entry.name).toEqual([]);
          expect(view.text(), entry.name).toContain(expected[entry.name]);
          expect(view.traffic.slice(0, 4)).toEqual([
            "view->host ui/initialize", "host->view response", "view->host ui/notifications/initialized",
            "host->view ui/notifications/tool-input",
          ]);
          expect(view.traffic).toContain("host->view ui/notifications/tool-result");
        } finally {
          await view.close();
        }
      }
    } finally {
      await client.close();
    }
  });

  it("forwards a screen's tool call to Mate through the host and renders the answer", async () => {
    const client = await connectClient();
    try {
      const { tools } = await client.listTools();
      const pipeline = tools.find(entry => entry.name === "pipeline")!;
      const { contents } = await client.readResource({ uri: (pipeline._meta!.ui as { resourceUri: string }).resourceUri });
      const result = await client.callTool({ name: "pipeline", arguments: {} });
      const view = await mountWithHost(client, (contents[0] as { text: string }).text, {}, result);
      try {
        await view.click('[data-action="thread"]');
        expect(view.errors).toEqual([]);
        expect(view.traffic).toContain("view->host tools/call");
        expect(view.text()).toContain("Sample message");
      } finally {
        await view.close();
      }
    } finally {
      await client.close();
    }
  });

  it("shows a result that breaks its output shape as an error, not a broken screen", async () => {
    tables.client_lead_scores = [{ session_id: A, lead_id: LEAD, score: "64" as unknown as number }];
    const result = await tool("hot_leads");
    expect(result).toEqual({
      isError: true, content: [{ type: "text", text: "Mate returned something this screen cannot show. Try again." }],
      structuredContent: { error: "Mate returned something this screen cannot show. Try again." },
    });
  });
});
