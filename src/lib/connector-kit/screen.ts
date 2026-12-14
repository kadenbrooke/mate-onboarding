// View half of an MCP Apps connector: one self-contained HTML document per
// screen. Everything is inline (CSS, JS, Phosphor icons) because the host's
// default content policy blocks every outside fetch, and no web fonts are
// loaded: the host's `--font-sans` is used when it passes one.
//
// The bridge below is the spec's postMessage JSON-RPC (protocol 2026-01-26):
//   view -> host  ui/initialize, ui/notifications/initialized, tools/call,
//                 ui/update-model-context, ui/notifications/size-changed
//   host -> view  ui/notifications/tool-input, ui/notifications/tool-result,
//                 ui/notifications/tool-cancelled,
//                 ui/notifications/host-context-changed, ui/resource-teardown, ping
//
// A screen script is plain browser JS (no imports, no template literals with
// `${`; it is embedded in a TS template). It runs as the body of
// `function (app, icon, esc, pick, num) { ... }`:
//   app.onResult(fn)       fn(structuredContent, result) for the tool's result
//                          (an error result is shown as a note instead)
//   app.onCancelled(fn)    the host cancelled the tool call
//   app.callTool(n, args)  Promise<structuredContent>; rejects with the tool's error text
//   app.tellModel(text)    ui/update-model-context, best effort
//   icon(name)             inline <svg> from icons.ts ("" for an unknown name)
//   esc(value)             escape & < > " ' for text AND quoted attribute values
//   pick(v, allowed, dflt) v if it is one of `allowed`, else dflt (for class
//                          names, states, map keys: anything not free text)
//   num(v, dflt)           v as a finite number, else dflt (default 0)
//
// Safety rule: tool data is untrusted. Every value from a tool result that
// reaches innerHTML goes through esc() (text, or an attribute in double
// quotes) or pick()/num() (class names, states, lookups, numbers, widths).
// Never interpolate a raw tool value, and never look one up in an object
// without pick() first (a key like "constructor" reaches Object.prototype).

import { ICON_PATHS } from "./icons";

export const PROTOCOL_VERSION = "2026-01-26";

/** Base styles every screen shares. Screens add their own via `css`. */
export const BASE_CSS = `
:root {
  color-scheme: light;
  --cd-bg: var(--color-background-primary, #ffffff);
  --cd-text: #3b4a5e;
  --cd-strong: #27364a;
  --cd-muted: #66758a;
  --cd-fill: rgba(100, 116, 139, 0.10);
  --cd-fill-2: rgba(100, 116, 139, 0.18);
  --cd-accent: #2f67a8;
  --cd-on-accent: #ffffff;
  --cd-accent-soft: #e5eef8;
  --cd-accent-text: #2a5d98;
  --cd-warn-soft: #fbf0dc;
  --cd-warn-text: #8d5300;
  --cd-on-warn: #ffffff;
  --cd-danger-soft: #fbe9e9;
  --cd-danger-text: #a33a3a;
  --cd-ring: #2f67a8;
  --cd-radius: var(--border-radius-xl, 12px);
  --cd-radius-sm: var(--border-radius-md, 8px);
  --cd-font: var(--font-sans, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, system-ui, sans-serif);
}
:root[data-theme="dark"] {
  color-scheme: dark;
  --cd-bg: var(--color-background-primary, #1f2329);
  --cd-text: #cdd6e1;
  --cd-strong: #e8edf3;
  --cd-muted: #98a6b8;
  --cd-fill: rgba(148, 163, 184, 0.12);
  --cd-fill-2: rgba(148, 163, 184, 0.22);
  --cd-accent: #3c78bd;
  --cd-on-accent: #ffffff;
  --cd-accent-soft: #24344a;
  --cd-accent-text: #a2c6ef;
  --cd-warn-soft: #3a3122;
  --cd-warn-text: #f2c27a;
  --cd-on-warn: rgba(255, 255, 255, 0.10);
  --cd-danger-soft: #3d2626;
  --cd-danger-text: #f0a3a3;
  --cd-ring: #8bb6ea;
}
@media (prefers-color-scheme: dark) {
  :root:not([data-theme]) {
    color-scheme: dark;
    --cd-bg: var(--color-background-primary, #1f2329);
    --cd-text: #cdd6e1;
    --cd-strong: #e8edf3;
    --cd-muted: #98a6b8;
    --cd-fill: rgba(148, 163, 184, 0.12);
    --cd-fill-2: rgba(148, 163, 184, 0.22);
    --cd-accent: #3c78bd;
    --cd-accent-soft: #24344a;
    --cd-accent-text: #a2c6ef;
    --cd-warn-soft: #3a3122;
    --cd-warn-text: #f2c27a;
    --cd-on-warn: rgba(255, 255, 255, 0.10);
    --cd-danger-soft: #3d2626;
    --cd-danger-text: #f0a3a3;
    --cd-ring: #8bb6ea;
  }
}
*, *::before, *::after { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; }
body {
  margin: 0;
  padding: calc(16px + var(--cd-inset-top, 0px)) calc(16px + var(--cd-inset-right, 0px))
    calc(16px + var(--cd-inset-bottom, 0px)) calc(16px + var(--cd-inset-left, 0px));
  background: var(--cd-bg);
  color: var(--cd-text);
  font-family: var(--cd-font);
  font-size: 16px;
  line-height: 1.4;
}
h1, h2, p { margin: 0; }
h1 { font-size: 20px; line-height: 1.25; font-weight: 600; color: var(--cd-strong); }
h2 { font-size: 14px; font-weight: 600; color: var(--cd-muted); margin: 20px 0 8px; }
.sub { font-size: 14px; color: var(--cd-muted); margin-top: 2px; }
.stack { display: flex; flex-direction: column; gap: 8px; }
.card { background: var(--cd-fill); border-radius: var(--cd-radius); padding: 14px; }
.card.warn { background: var(--cd-warn-soft); }
.row { display: flex; align-items: center; gap: 12px; }
.grow { flex: 1 1 auto; min-width: 0; }
.title { font-weight: 600; color: var(--cd-strong); overflow-wrap: anywhere; }
.meta { font-size: 14px; color: var(--cd-muted); display: flex; flex-wrap: wrap; gap: 4px 12px; margin-top: 2px; }
.meta span { display: inline-flex; align-items: center; gap: 4px; }
.num { font-variant-numeric: tabular-nums; }
.icon { width: 20px; height: 20px; flex: none; }
.meta .icon { width: 16px; height: 16px; }
.actions { display: flex; gap: 8px; margin-top: 12px; }
.actions > .btn { flex: 1 1 0; }
.btn {
  appearance: none; border: 0; margin: 0; cursor: pointer;
  min-height: 44px; min-width: 44px; padding: 0 16px;
  display: inline-flex; align-items: center; justify-content: center; gap: 8px;
  border-radius: var(--cd-radius-sm);
  font: inherit; font-weight: 600; font-size: 16px;
  background: var(--cd-accent); color: var(--cd-on-accent);
  -webkit-tap-highlight-color: transparent; touch-action: manipulation;
}
.btn.soft { background: var(--cd-fill-2); color: var(--cd-strong); }
.btn:focus-visible, .chip:focus-visible { outline: 2px solid var(--cd-ring); outline-offset: 2px; }
.btn[disabled], .chip[disabled] { opacity: 0.55; cursor: default; }
.chip {
  appearance: none; border: 0; margin: 0; cursor: pointer; font: inherit;
  min-height: 44px; padding: 8px 14px; border-radius: var(--cd-radius-sm);
  background: var(--cd-fill-2); color: var(--cd-strong); text-align: left;
  -webkit-tap-highlight-color: transparent; touch-action: manipulation;
}
.chip[aria-pressed="true"] { background: var(--cd-accent); color: var(--cd-on-accent); }
.tag {
  display: inline-flex; align-items: center; gap: 4px; white-space: nowrap;
  font-size: 13px; font-weight: 600; padding: 3px 8px; border-radius: 999px;
  background: var(--cd-fill-2); color: var(--cd-strong);
}
.tag .icon { width: 14px; height: 14px; }
.tag.accent { background: var(--cd-accent-soft); color: var(--cd-accent-text); }
.tag.warn { background: var(--cd-warn-soft); color: var(--cd-warn-text); }
.card.warn .tag.warn, .card.warn .chip { background: var(--cd-on-warn); }
.note {
  margin-top: 12px; padding: 10px 12px; border-radius: var(--cd-radius-sm);
  font-size: 14px; background: var(--cd-danger-soft); color: var(--cd-danger-text);
}
.note.ok { background: var(--cd-accent-soft); color: var(--cd-accent-text); }
.demo { font-size: 13px; color: var(--cd-muted); margin-top: 16px; }
.skeleton { display: flex; flex-direction: column; gap: 8px; }
.skeleton div { height: 64px; border-radius: var(--cd-radius); background: var(--cd-fill); animation: cd-pulse 1.4s ease-in-out infinite; }
.skeleton div:first-child { height: 28px; width: 60%; }
@keyframes cd-pulse { 50% { opacity: 0.5; } }
@media (prefers-reduced-motion: reduce) { .skeleton div { animation: none; } }
`;

const BRIDGE_JS = `
var ICONS = __ICONS__;
function icon(name) {
  if (!Object.prototype.hasOwnProperty.call(ICONS, name)) return "";
  return '<svg class="icon" viewBox="0 0 256 256" fill="currentColor" aria-hidden="true" focusable="false"><path d="' + ICONS[name] + '"/></svg>';
}
function esc(value) {
  return String(value == null ? "" : value).replace(/[&<>"']/g, function (c) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
  });
}
function pick(value, allowed, fallback) {
  return allowed.indexOf(value) === -1 ? fallback : value;
}
function num(value, fallback) {
  var n = typeof value === "number" ? value : Number.NaN;
  return isFinite(n) ? n : (fallback === undefined ? 0 : fallback);
}
function createApp(appInfo) {
  var nextId = 1, pending = {}, handlers = { result: [], cancelled: [] };
  var lastResult = null, context = {};
  function post(msg) { window.parent.postMessage(msg, "*"); }
  function request(method, params) {
    var id = nextId++;
    post({ jsonrpc: "2.0", id: id, method: method, params: params });
    return new Promise(function (resolve, reject) {
      pending[id] = { resolve: resolve, reject: reject };
      setTimeout(function () {
        if (pending[id]) { delete pending[id]; reject(new Error("The chat app did not answer. Try again.")); }
      }, 30000);
    });
  }
  function reply(id, result) { post({ jsonrpc: "2.0", id: id, result: result }); }
  function applyContext(ctx) {
    var root = document.documentElement;
    if (ctx.theme === "light" || ctx.theme === "dark") {
      root.setAttribute("data-theme", ctx.theme);
    }
    var vars = ctx.styles && ctx.styles.variables;
    if (vars) for (var k in vars) if (k.indexOf("--") === 0 && vars[k]) root.style.setProperty(k, vars[k]);
    var inset = ctx.safeAreaInsets;
    if (inset) ["top", "right", "bottom", "left"].forEach(function (side) {
      root.style.setProperty("--cd-inset-" + side, (inset[side] || 0) + "px");
    });
  }
  function emit(kind, a, b) { handlers[kind].forEach(function (fn) { fn(a, b); }); }
  window.addEventListener("message", function (event) {
    if (event.source !== window.parent) return;
    var msg = event.data;
    if (!msg || msg.jsonrpc !== "2.0") return;
    if (msg.method === undefined && msg.id != null) {
      var p = pending[msg.id];
      if (!p) return;
      delete pending[msg.id];
      if (msg.error) p.reject(new Error(msg.error.message || "Request failed."));
      else p.resolve(msg.result);
      return;
    }
    switch (msg.method) {
      case "ui/notifications/tool-result":
        if (msg.params && msg.params.isError) {
          var text = (msg.params.content || []).map(function (c) { return c.text || ""; }).join(" ");
          document.getElementById("root").innerHTML = '<p class="note" role="alert">' + esc(text || "That did not work.") + "</p>";
          break;
        }
        lastResult = msg.params || {};
        emit("result", lastResult.structuredContent || {}, lastResult);
        break;
      case "ui/notifications/tool-cancelled":
        emit("cancelled", (msg.params && msg.params.reason) || "Cancelled.");
        break;
      case "ui/notifications/host-context-changed":
        for (var key in msg.params || {}) context[key] = msg.params[key];
        applyContext(msg.params || {});
        break;
      case "ui/resource-teardown":
      case "ping":
        if (msg.id != null) reply(msg.id, {});
        break;
      default:
        if (msg.id != null) post({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "Method not found" } });
    }
  });
  var lastHeight = -1;
  function reportSize() {
    var height = Math.ceil(document.documentElement.getBoundingClientRect().height);
    if (height === lastHeight || height === 0) return;
    lastHeight = height;
    post({ jsonrpc: "2.0", method: "ui/notifications/size-changed", params: { width: Math.ceil(document.documentElement.getBoundingClientRect().width), height: height } });
  }
  var app = {
    get context() { return context; },
    onResult: function (fn) { handlers.result.push(fn); if (lastResult) fn(lastResult.structuredContent || {}, lastResult); },
    onCancelled: function (fn) { handlers.cancelled.push(fn); },
    callTool: function (name, args) {
      return request("tools/call", { name: name, arguments: args || {} }).then(function (result) {
        if (result && result.isError) {
          var text = (result.content || []).map(function (c) { return c.text || ""; }).join(" ").trim();
          throw new Error(text || "That did not work.");
        }
        return (result && result.structuredContent) || {};
      });
    },
    tellModel: function (text) {
      request("ui/update-model-context", { content: [{ type: "text", text: text }] }).catch(function () {});
    },
  };
  request("ui/initialize", {
    appInfo: appInfo,
    appCapabilities: { availableDisplayModes: ["inline"] },
    protocolVersion: "__PROTOCOL__",
  }).then(function (init) {
    context = (init && init.hostContext) || {};
    applyContext(context);
    post({ jsonrpc: "2.0", method: "ui/notifications/initialized", params: {} });
    // Content changes (MutationObserver) and width changes (ResizeObserver).
    new MutationObserver(reportSize).observe(document.body, { childList: true, subtree: true, attributes: true });
    if (window.ResizeObserver) new ResizeObserver(reportSize).observe(document.documentElement);
    reportSize();
  }).catch(function () { /* not inside a host: stays on the skeleton */ });
  return app;
}
`;

export interface ScreenOptions {
  /** Document title; also the name the app reports to the host. */
  title: string;
  /** Screen-specific CSS appended after BASE_CSS. */
  css?: string;
  /** Screen script body (see the header comment). Renders into `#root`. */
  script: string;
  version?: string;
}

// Inline <script> content must not close its own tag.
const safeScript = (js: string) => js.replace(/<\/(script)/gi, "<\\/$1");

/** Build a screen's full HTML document. */
export function renderScreen({ title, css = "", script, version = "1.0.0" }: ScreenOptions): string {
  const bridge = BRIDGE_JS.replace("__ICONS__", () => JSON.stringify(ICON_PATHS)).replace("__PROTOCOL__", PROTOCOL_VERSION);
  const appInfo = JSON.stringify({ name: title, version });
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${title.replace(/[<&]/g, "")}</title>
<style>${BASE_CSS}${css}</style>
</head>
<body>
<main id="root" aria-live="polite"><div class="skeleton" aria-label="Loading"><div></div><div></div><div></div></div></main>
<script>
${safeScript(bridge)}
(function (app, icon, esc, pick, num) {
${safeScript(script)}
})(createApp(${safeScript(appInfo)}), icon, esc, pick, num);
</script>
</body>
</html>
`;
}
