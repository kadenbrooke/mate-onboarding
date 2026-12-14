// Test helper: run a screen's real script against a minimal fake host and
// DOM, so a vitest test can feed it tool results (including hostile ones) and
// read back the HTML it renders. No browser, no new dependency.
//
//   const screen = await mountScreen(workListHtml);
//   await screen.sendResult({ tasks: [...] });
//   await screen.click({ "data-act": "start", "data-id": "task-1" });
//   await screen.answerToolCall({ task: {...} });
//   findInjection(screen.html(), workListHtml)  // [] when safe

type Message = { jsonrpc: "2.0"; id?: number; method?: string; params?: unknown; result?: unknown };

export interface MountedScreen {
  /** `#root`'s innerHTML as the screen last rendered it. */
  html(): string;
  /** Deliver the screen tool's result, as the host does after initialize. */
  sendResult(structuredContent: unknown): Promise<void>;
  /** Tap a button; `attrs` are what the browser's getAttribute would return. */
  click(attrs: Record<string, string>): Promise<void>;
  /** Answer the screen's latest unanswered tools/call. */
  answerToolCall(structuredContent: unknown): Promise<void>;
  /** tools/call requests the screen sent, in order. */
  toolCalls(): { name: string; arguments: Record<string, unknown> }[];
}

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

export async function mountScreen(documentHtml: string): Promise<MountedScreen> {
  const script = /<script>([\s\S]*?)<\/script>/.exec(documentHtml)?.[1];
  if (!script) throw new Error("screen has no inline script");

  const outbox: Message[] = [];
  const answered = new Set<number>();
  const listeners: ((event: { source: unknown; data: Message }) => void)[] = [];
  const clickHandlers: ((event: unknown) => void)[] = [];
  const root = {
    innerHTML: "",
    addEventListener: (_type: string, fn: (event: unknown) => void) => clickHandlers.push(fn),
  };
  const parent = { postMessage: (msg: Message) => outbox.push(msg) };
  const fakeWindow = { parent, addEventListener: (_type: string, fn: (typeof listeners)[number]) => listeners.push(fn) };
  const fakeDocument = {
    getElementById: (id: string) => (id === "root" ? root : null),
    body: {},
    documentElement: {
      setAttribute() {},
      style: { setProperty() {} },
      getBoundingClientRect: () => ({ width: 390, height: 100 + root.innerHTML.length }),
    },
  };
  class FakeObserver {
    observe() {}
  }
  const deliver = (data: Message) => listeners.forEach((fn) => fn({ source: parent, data }));

  new Function("window", "document", "MutationObserver", "setTimeout", script)(
    fakeWindow,
    fakeDocument,
    FakeObserver,
    () => 0, // the bridge's 30 s request timeouts never fire in a test
  );

  const init = outbox.find((m) => m.method === "ui/initialize");
  if (!init) throw new Error("screen did not send ui/initialize");
  deliver({ jsonrpc: "2.0", id: init.id, result: { protocolVersion: "2026-01-26", hostContext: { theme: "light" } } });
  await tick();

  return {
    html: () => root.innerHTML,
    async sendResult(structuredContent) {
      deliver({ jsonrpc: "2.0", method: "ui/notifications/tool-result", params: { content: [], structuredContent } });
      await tick();
    },
    async click(attrs) {
      const button = { getAttribute: (name: string) => attrs[name] ?? null };
      const target = { closest: () => button };
      clickHandlers.forEach((fn) => fn({ target }));
      await tick();
    },
    async answerToolCall(structuredContent) {
      const call = [...outbox].reverse().find((m) => m.method === "tools/call" && !answered.has(m.id!));
      if (!call) throw new Error("no pending tools/call");
      answered.add(call.id!);
      deliver({ jsonrpc: "2.0", id: call.id, result: { content: [], structuredContent } });
      await tick();
    },
    toolCalls: () =>
      outbox
        .filter((m) => m.method === "tools/call")
        .map((m) => m.params as { name: string; arguments: Record<string, unknown> }),
  };
}

const SAFE_TAGS = new Set(["main", "div", "article", "span", "p", "h1", "h2", "button", "i", "svg", "path"]);
const SAFE_ATTR = /^(class|title|style|role|disabled|viewBox|fill|focusable|d|aria-[a-z]+|data-[a-z]+)$/;
const SAFE_STYLE = /^(margin-top:\d+(px)?|width:\d+%|justify-content:flex-end)$/;

/**
 * Problems in rendered screen HTML: a tag or attribute the kit never emits
 * (e.g. an injected <img> or onmouseover), a style that is not one of the
 * fixed forms, or a class with no rule in the screen's own stylesheet.
 * Returns [] when the markup is exactly the screen's own vocabulary.
 */
export function findInjection(rendered: string, documentHtml: string): string[] {
  const css = /<style>([\s\S]*?)<\/style>/.exec(documentHtml)?.[1] ?? "";
  const problems: string[] = [];
  for (const tag of rendered.matchAll(/<([a-zA-Z][\w-]*)([^>]*)>/g)) {
    const [, name, attrs] = tag;
    if (!SAFE_TAGS.has(name)) problems.push(`tag <${name}>`);
    const body = attrs.replace(/\/$/, "");
    const consumed = body.replace(/\s([^\s="]+)(?:="([^"]*)")?/g, (_m, attr: string, value = "") => {
      if (!SAFE_ATTR.test(attr) || /^on/i.test(attr)) problems.push(`attribute ${attr} on <${name}>`);
      if (attr === "style" && !SAFE_STYLE.test(value)) problems.push(`style "${value}"`);
      if (attr === "class") {
        for (const cls of value.split(/\s+/).filter(Boolean)) {
          if (!css.includes(`.${cls}`)) problems.push(`class "${cls}"`);
        }
      }
      return "";
    });
    if (consumed.trim()) problems.push(`stray markup "${consumed.trim()}" in <${name}>`);
  }
  return problems;
}
