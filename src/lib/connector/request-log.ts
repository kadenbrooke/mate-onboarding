// One stdout line per MCP JSON-RPC message the connector receives, so a retry
// in Claude shows exactly what the host asked for and what it got back.
//
// Never logged: arguments, tool results, user or OAuth client ids, tokens,
// lead data. Every string field is either one of a fixed list of known values
// or "[other]", so a caller cannot write anything of its own into the log.
// The only free-form values are numbers and booleans this server computes,
// a version made of digits and dots, and dates (YYYY-MM-DD).

import { screens } from "./screens";
import { CONNECTOR_TOOL_NAMES } from "./tools";

export const REQUEST_EVENT = "mate_connector_request";
export const OTHER = "[other]";

const METHODS: ReadonlySet<string> = new Set([
  "initialize", "notifications/initialized", "notifications/cancelled", "notifications/progress",
  "notifications/roots/list_changed", "ping", "tools/list", "tools/call", "resources/list",
  "resources/templates/list", "resources/read", "resources/subscribe", "resources/unsubscribe",
  "prompts/list", "prompts/get", "completion/complete", "logging/setLevel", "subscriptions/listen",
]);
const TOOLS: ReadonlySet<string> = new Set(CONNECTOR_TOOL_NAMES);
const SCREEN_URIS: ReadonlySet<string> = new Set(Object.values(screens).map(screen => screen.uri));
// clientInfo.name values of the chat apps J&C may connect from. Anything else
// (including a name a caller made up) is logged as "[other]".
const CLIENT_NAMES: ReadonlySet<string> = new Set([
  "claude-ai", "Claude", "claude", "claude-code", "Anthropic/ClaudeAI",
  "openai-mcp", "ChatGPT", "chatgpt", "OpenAI",
]);
const MIME_TYPES: ReadonlySet<string> = new Set(["text/html;profile=mcp-app"]);
const UI_META_KEYS: ReadonlySet<string> = new Set(["prefersBorder", "domain", "csp", "permissions"]);
const PROTOCOL = /^\d{4}-\d{2}-\d{2}$/;
const VERSION = /^[\d.]{1,20}$/;
const UI_EXTENSION = "io.modelcontextprotocol/ui";

type Json = Record<string, unknown>;
type RequestFields = {
  id?: unknown;
  method: string;
  protocolHeader?: string;
  tool?: string;
  uri?: string;
  clientName?: string;
  clientVersion?: string;
  requestedProtocol?: string;
  uiExtension?: boolean;
  uiMimeTypes?: string[];
};

const record = (value: unknown): Json =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? value as Json : {};
const known = (value: unknown, allowed: ReadonlySet<string>) =>
  typeof value === "string" && allowed.has(value) ? value : OTHER;
const shaped = (value: unknown, pattern: RegExp) =>
  typeof value === "string" && pattern.test(value) ? value : OTHER;

function requestFields(message: Json): RequestFields {
  const params = record(message.params);
  const fields: RequestFields = { id: message.id, method: known(message.method, METHODS) };
  if (message.method === "tools/call") fields.tool = known(params.name, TOOLS);
  if (message.method === "resources/read") fields.uri = known(params.uri, SCREEN_URIS);
  if (message.method === "initialize") {
    const client = record(params.clientInfo);
    const ui = record(record(record(params.capabilities).extensions)[UI_EXTENSION]);
    fields.clientName = known(client.name, CLIENT_NAMES);
    fields.clientVersion = shaped(client.version, VERSION);
    fields.requestedProtocol = shaped(params.protocolVersion, PROTOCOL);
    fields.uiExtension = UI_EXTENSION in record(record(params.capabilities).extensions);
    if (Array.isArray(ui.mimeTypes)) fields.uiMimeTypes = [...new Set(ui.mimeTypes.map(type => known(type, MIME_TYPES)))].sort();
  }
  return fields;
}

/** Read the JSON-RPC messages of a request (from a clone) before it is handled. */
export async function readRpcRequests(request: Request): Promise<RequestFields[]> {
  const body: unknown = await request.clone().json().catch(() => null);
  const messages = (Array.isArray(body) ? body : [body]).map(record).filter(message => "method" in message);
  const header = request.headers.get("mcp-protocol-version");
  const protocolHeader = header === null ? {} : { protocolHeader: shaped(header, PROTOCOL) };
  // Every message of a batch gets its own line.
  return (messages.length ? messages.map(requestFields) : [{ method: "[unparsed]" }])
    .map(fields => ({ ...fields, ...protocolHeader }));
}

function responseMessages(text: string, contentType: string | null): Json[] {
  try {
    if (contentType?.includes("text/event-stream")) {
      return text.split("\n").filter(line => line.startsWith("data: ")).map(line => record(JSON.parse(line.slice(6))));
    }
    const body: unknown = JSON.parse(text);
    return (Array.isArray(body) ? body : [body]).map(record);
  } catch {
    return [];
  }
}

function responseFields(fields: RequestFields, reply: Json | undefined): Json {
  if (!reply) return {};
  const error = record(reply.error);
  if (Number.isInteger(error.code)) return { rpcError: error.code };
  const result = record(reply.result);
  if (fields.method === "tools/call") return { toolError: result.isError === true };
  if (fields.method === "initialize") return { negotiatedProtocol: shaped(result.protocolVersion, PROTOCOL) };
  if (fields.method === "resources/read") {
    const contents = Array.isArray(result.contents) ? result.contents.map(record) : [];
    const first = contents[0] ?? {};
    return {
      contents: contents.length,
      mimeType: known(first.mimeType, MIME_TYPES),
      uiMetaKeys: [...new Set(Object.keys(record(record(first._meta).ui)).map(key => known(key, UI_META_KEYS)))].sort(),
    };
  }
  if (fields.method === "tools/list" || fields.method === "resources/list") {
    const items = result.tools ?? result.resources;
    return { items: Array.isArray(items) ? items.length : null };
  }
  return {};
}

/**
 * Log one line per request message once the response body has been sent.
 * Returns the response untouched; the log reads a clone, so it never delays
 * or alters what the client receives.
 */
export function logRpcResponse(requests: RequestFields[], response: Response, startedAt: number): Response {
  const body = response.body ? response.clone().text() : Promise.resolve("");
  void body.then(
    text => write(requests, response, startedAt, text),
    () => write(requests, response, startedAt, null),
  );
  return response;
}

function write(requests: RequestFields[], response: Response, startedAt: number, text: string | null) {
  const replies = text === null ? [] : responseMessages(text, response.headers.get("content-type"));
  const durationMs = Math.round(performance.now() - startedAt);
  const bytes = text === null ? null : Buffer.byteLength(text);
  for (const fields of requests) {
    const { id, ...safe } = fields;
    const reply = id === undefined ? undefined : replies.find(message => message.id === id);
    console.log(JSON.stringify({
      event: REQUEST_EVENT,
      ...safe,
      status: response.status,
      durationMs,
      bytes,
      ...responseFields(fields, reply),
    }));
  }
}
