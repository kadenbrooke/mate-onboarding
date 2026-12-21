// Server half of an MCP Apps connector (SEP-1865, `io.modelcontextprotocol/ui`).
//
// A screen is a `ui://` HTML resource. A tool points at it through
// `_meta.ui.resourceUri`; when the chat app supports MCP Apps it draws the
// screen and hands it the tool result, otherwise it shows the text. Buttons in
// the screen call "action" tools over the same connection, and the MCP server checks authorization again.
//
// Hand-rolled on purpose: @modelcontextprotocol/ext-apps 2.x would add a
// required @modelcontextprotocol/client peer (plus jose, eventsource,
// cross-spawn, ...) to the lockfile, and its view `App` needs a bundler or its
// 546 KB prebuilt bundle inlined into every screen. The server side of the
// spec is only metadata; the view side lives in screen.ts.

import type { CallToolResult, McpServer, ToolAnnotations } from "@modelcontextprotocol/server";
import type { z } from "zod4";

/** MIME type a host requires on an MCP Apps resource. */
export const RESOURCE_MIME_TYPE = "text/html;profile=mcp-app";
/** Deprecated flat key some older hosts still read; set alongside `ui.resourceUri`. */
export const LEGACY_RESOURCE_URI_KEY = "ui/resourceUri";
/** Keep every result well under the hosts' limits (Claude drops >~150k chars). */
export const MAX_RESULT_CHARS = 20_000;

/** Shown instead of a result whose structuredContent does not match its outputSchema. */
export const UNEXPECTED_RESULT = "Mate returned something this screen cannot show. Try again.";

/** An error a tool reports back to the caller as text (bad id, wrong step). */
export class ToolInputError extends Error {}

interface ScreenResource {
  /** `ui://<connector>/<screen>.html` */
  uri: string;
  /** Short human name shown in host UIs. */
  name: string;
  description?: string;
  /** Full HTML5 document (see renderScreen in screen.ts). */
  html: string;
  /** Whether the host should draw a border round the screen. */
  prefersBorder?: boolean;
}

/**
 * Register the HTML a screen tool points at. Register each uri once.
 *
 * `_meta.ui` carries only `prefersBorder`, the same as the AMOS demo connector
 * that renders in Claude. Never set `ui.domain` to the connector's own origin:
 * Claude accepts only `<sha256(connector URL)[:32]>.claudemcpcontent.com` there
 * and shows "There was a problem displaying content" instead of the screen for
 * anything else. It is only needed when a screen runs its own OAuth. No `csp`
 * either: the screens fetch nothing, which the host's default policy covers.
 */
export function registerScreenResource(server: McpServer, res: ScreenResource): void {
  const ui = { prefersBorder: res.prefersBorder ?? false };
  server.registerResource(
    res.name,
    res.uri,
    { description: res.description, mimeType: RESOURCE_MIME_TYPE, _meta: { ui } },
    async (uri) => ({
      contents: [{ uri: uri.href, mimeType: RESOURCE_MIME_TYPE, text: res.html, _meta: { ui } }],
    }),
  );
}

interface ToolSpec<S extends z.ZodObject> {
  title: string;
  /** What the model reads to decide when to call it. */
  description: string;
  /** The screen this tool's result renders in (and, for actions, the screen allowed to call it). */
  resourceUri: string;
  inputSchema: S;
  /**
   * Shape of the result's structuredContent. Checked here before a result
   * leaves the server, and NOT advertised in tools/list. The AMOS demo and
   * Swingin clock connectors, whose screens render in Claude, send no
   * outputSchema; it was the one tool-metadata difference while Mate's
   * screens failed to display there.
   */
  outputSchema: z.ZodObject;
  annotations?: ToolAnnotations;
}

type Handler<S extends z.ZodObject> = (args: z.infer<S>) => CallToolResult | Promise<CallToolResult>;

/** Register a tool that is usable from chat and from its MCP Apps screen. */
export function registerScreenTool<S extends z.ZodObject>(
  server: McpServer,
  name: string,
  spec: ToolSpec<S>,
  handler: Handler<S>,
): void {
  // Type args are <OutputArgs, InputArgs>; no outputSchema is passed (see ToolSpec).
  server.registerTool<z.ZodObject, z.ZodObject>(
    name,
    {
      title: spec.title,
      description: spec.description,
      inputSchema: spec.inputSchema,
      annotations: { title: spec.title, readOnlyHint: true, ...spec.annotations },
      // Same shape as the demo and clock connectors that render in Claude.
      _meta: {
        ui: { resourceUri: spec.resourceUri, visibility: ["model", "app"] },
        securitySchemes: [{ type: "oauth2" }],
        [LEGACY_RESOURCE_URI_KEY]: spec.resourceUri,
      },
    },
    // The SDK has already parsed args against inputSchema by the time this runs.
    async (args: unknown) => {
      let result: CallToolResult;
      try {
        result = await handler(args as z.infer<S>);
      } catch (err) {
        if (err instanceof ToolInputError) return errorResult(err.message);
        throw err;
      }
      if (!result.isError && !spec.outputSchema.safeParse(result.structuredContent).success) {
        return errorResult(UNEXPECTED_RESULT);
      }
      return result;
    },
  );
}

/** A tool result: plain-text summary plus the data the screen renders. */
export function screenResult(text: string, structuredContent: Record<string, unknown>): CallToolResult {
  const result: CallToolResult = { content: [{ type: "text", text }], structuredContent };
  const size = JSON.stringify(result).length;
  if (size > MAX_RESULT_CHARS) {
    return errorResult("This result is too large to display. Try a narrower request.");
  }
  return result;
}

/** A tool-level error the caller (model or screen) can read and act on. */
export function errorResult(message: string): CallToolResult {
  return { content: [{ type: "text", text: message }], structuredContent: { error: message }, isError: true };
}
