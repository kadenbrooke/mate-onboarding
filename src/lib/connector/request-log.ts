// One stdout line per MCP JSON-RPC message the connector receives, so a retry
// in Claude shows exactly what the host asked for and what it got back.
//
// Never logged: arguments, tool results, user or OAuth client ids, tokens,
// lead data. Every string that comes from the request is either checked
// against a fixed pattern or replaced with "[other]", so a caller cannot
// write free text into the log.

export const REQUEST_EVENT = "mate_connector_request";

const METHOD = /^[a-z][a-z0-9_/-]{0,63}$/i;
const TOOL = /^[a-z][a-z0-9_]{0,63}$/;
const SCREEN_URI = /^ui:\/\/mate-leads\/[a-z][a-z0-9-]{0,39}\.html$/;
const PROTOCOL = /^\d{4}-\d{2}-\d{2}$/;
const CLIENT_NAME = /^[A-Za-z][\w.@/-]{0,39}$/;
const VERSION = /^\d{1,4}(\.\d{1,6}){0,3}([-+][0-9A-Za-z.]{1,16})?$/;
const MIME = /^[\w.+-]{1,40}\/[\w.+-]{1,40}(;[\w.+-]{1,40}=[\w.+-]{1,40})?$/;
const META_KEY = /^[a-zA-Z][\w-]{0,39}$/;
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
const checked = (value: unknown, pattern: RegExp) =>
  typeof value === "string" && pattern.test(value) ? value : "[other]";

function requestFields(message: Json): RequestFields {
  const params = record(message.params);
  const fields: RequestFields = { id: message.id, method: checked(message.method, METHOD) };
  if (message.method === "tools/call") fields.tool = checked(params.name, TOOL);
  if (message.method === "resources/read") fields.uri = checked(params.uri, SCREEN_URI);
  if (message.method === "initialize") {
    const client = record(params.clientInfo);
    const ui = record(record(record(params.capabilities).extensions)[UI_EXTENSION]);
    fields.clientName = checked(client.name, CLIENT_NAME);
    fields.clientVersion = checked(client.version, VERSION);
    fields.requestedProtocol = checked(params.protocolVersion, PROTOCOL);
    fields.uiExtension = UI_EXTENSION in record(record(params.capabilities).extensions);
    if (Array.isArray(ui.mimeTypes)) fields.uiMimeTypes = ui.mimeTypes.slice(0, 5).map(type => checked(type, MIME));
  }
  return fields;
}

/** Read the JSON-RPC messages of a request (from a clone) before it is handled. */
export async function readRpcRequests(request: Request): Promise<RequestFields[]> {
  const body: unknown = await request.clone().json().catch(() => null);
  const messages = (Array.isArray(body) ? body : [body]).map(record).filter(message => "method" in message);
  const header = request.headers.get("mcp-protocol-version");
  const protocolHeader = header === null ? {} : { protocolHeader: checked(header, PROTOCOL) };
  return (messages.length ? messages.slice(0, 20).map(requestFields) : [{ method: "[unparsed]" }])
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
  if (typeof error.code === "number") return { rpcError: error.code };
  const result = record(reply.result);
  if (fields.method === "tools/call") return { toolError: result.isError === true };
  if (fields.method === "initialize") return { negotiatedProtocol: checked(result.protocolVersion, PROTOCOL) };
  if (fields.method === "resources/read") {
    const contents = Array.isArray(result.contents) ? result.contents.map(record) : [];
    const first = contents[0] ?? {};
    return {
      contents: contents.length,
      mimeType: checked(first.mimeType, MIME),
      uiMetaKeys: Object.keys(record(record(first._meta).ui)).map(key => checked(key, META_KEY)).sort(),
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
