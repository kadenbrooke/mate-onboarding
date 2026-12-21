// @vitest-environment node
// Every Mate screen, run as a whole HTML document in a real DOM (jsdom) behind
// a fake MCP Apps host: ui/initialize handshake, then the tool result, then
// taps. Fails on any console error or warning and any uncaught script error.
// Payloads are fake and mimic the real tool shapes plus edge cases (null and
// missing fields, empty stages, long text, error results).
import { afterEach, describe, expect, it } from "vitest";
// @ts-expect-error -- jsdom ships no type declarations; the members used are typed below.
import * as jsdomModule from "jsdom";
import { screens, type ScreenName } from "./screens";

type Message = { jsonrpc: "2.0"; id?: number; method?: string; params?: Record<string, unknown>; result?: unknown };
interface ScreenWindow {
  document: Document;
  postMessage: (message: Message) => void;
  dispatchEvent: (event: unknown) => boolean;
  MessageEvent: new (type: string, init: { data: unknown; source: unknown }) => unknown;
  close: () => void;
}
const { JSDOM, VirtualConsole } = jsdomModule as unknown as {
  JSDOM: new (html: string, options: Record<string, unknown>) => { window: ScreenWindow };
  VirtualConsole: new () => { on: (event: string, fn: (...args: unknown[]) => void) => void };
};

const flush = async () => {
  for (let i = 0; i < 5; i += 1) await new Promise(resolve => setTimeout(resolve, 0));
};

const open: ScreenWindow[] = [];
afterEach(() => open.splice(0).forEach(win => win.close()));

async function mount(name: ScreenName) {
  const errors: string[] = [];
  const outbox: Message[] = [];
  const answered = new Set<number>();
  const virtualConsole = new VirtualConsole();
  for (const level of ["error", "warn"]) {
    virtualConsole.on(level, (...args) => errors.push(`console.${level}: ${args.join(" ")}`));
  }
  virtualConsole.on("jsdomError", error => errors.push(`uncaught: ${(error as Error).message}`));
  const { window } = new JSDOM(screens[name].html, {
    runScripts: "dangerously",
    pretendToBeVisual: true,
    virtualConsole,
    // Top-level jsdom: window.parent is window, so this is the host's inbox.
    beforeParse(win: ScreenWindow) { win.postMessage = message => { outbox.push(message); }; },
  });
  open.push(window);
  const deliver = async (data: Message) => {
    window.dispatchEvent(new window.MessageEvent("message", { data, source: window }));
    await flush();
  };
  const pending = (method: string) => outbox.find(msg => msg.method === method && msg.id != null && !answered.has(msg.id));
  const answer = async (msg: Message, result: unknown) => {
    answered.add(msg.id!);
    await deliver({ jsonrpc: "2.0", id: msg.id, result });
  };

  await flush();
  const init = pending("ui/initialize");
  expect(init?.params).toMatchObject({ protocolVersion: "2026-01-26", appInfo: { name: screens[name].name } });
  await answer(init!, {
    protocolVersion: "2026-01-26",
    hostInfo: { name: "test-host", version: "1.0.0" },
    hostCapabilities: {},
    hostContext: { theme: "dark", displayMode: "inline", styles: { variables: { "--font-sans": "system-ui" } } },
  });
  expect(outbox.some(msg => msg.method === "ui/notifications/initialized")).toBe(true);
  await deliver({ jsonrpc: "2.0", method: "ui/notifications/tool-input", params: { arguments: {} } });

  const root = () => window.document.getElementById("root")!;
  return {
    errors,
    root,
    text: () => root().textContent!.replace(/\s+/g, " ").trim(),
    sendResult: (structuredContent: unknown) => deliver({
      jsonrpc: "2.0", method: "ui/notifications/tool-result",
      params: { content: [{ type: "text", text: "Summary" }], structuredContent },
    }),
    sendError: (text: string) => deliver({
      jsonrpc: "2.0", method: "ui/notifications/tool-result",
      params: { isError: true, content: [{ type: "text", text }], structuredContent: { error: text } },
    }),
    click: async (selector: string) => {
      const target = root().querySelector<HTMLElement>(selector);
      expect(target, selector).not.toBeNull();
      target!.click();
      await flush();
    },
    toolCalls: () => outbox.filter(msg => msg.method === "tools/call").map(msg => msg.params),
    answerToolCall: (structuredContent: unknown, isError = false) => answer(pending("tools/call")!, isError
      ? { isError: true, content: [{ type: "text", text: structuredContent }] }
      : { content: [{ type: "text", text: "Summary" }], structuredContent }),
  };
}

const LEAD_ID = "22222222-0000-4000-8000-000000000001";
const long = "Driveway resurfacing and sealcoat with extra notes ".repeat(10).trim();
const lead = (overrides: Record<string, unknown> = {}) => ({
  leadId: LEAD_ID, name: "Sample lead", service: "Paving", city: "Sample City", stage: "open", score: 64, ...overrides,
});
const emptyGroups = ["open", "booked", "quoted", "serviced"].map(stage => ({ stage, more: false, leads: [] }));

// Edge payloads per screen; every one must render with no script error.
const payloads: Record<ScreenName, unknown[]> = {
  pipeline: [
    {
      scoresAvailable: true, groups: [
        { stage: "open", more: true, leads: [
          lead(), lead({ name: null, service: null, city: null, score: null }),
          lead({ name: "Unnamed lead", service: "", city: "", score: 0 }), lead({ name: long, service: long, city: long }),
        ] },
        { stage: "booked", more: false, leads: [] }, { stage: "quoted", more: false, leads: [] },
        { stage: "serviced", more: false, leads: [lead({ stage: "serviced" })] },
      ],
    },
    { scoresAvailable: false, groups: emptyGroups },
    { scoresAvailable: true, groups: [{ stage: "booked", more: false, leads: [lead({ stage: "booked" })] }] },
    { scoresAvailable: true, groups: [{ stage: "won", leads: null }] },
    { groups: [] }, {}, null,
  ],
  hot: [
    { leads: [lead(), lead({ name: null, score: null, stage: null }), lead({ name: long })], partial: true },
    { leads: [], partial: false }, {}, null,
  ],
  conversation: [
    {
      leadId: LEAD_ID, name: "Sample lead", more: true, messages: [
        { author: "lead", channel: "sms", body: "Hi\nline two", at: "2026-12-14T16:00:00.000Z" },
        { author: "agent", channel: "sms", body: long, at: "not-a-date" },
        { author: "human", channel: "call_note", body: "", at: "" },
        { author: "other", channel: null, body: null, at: null },
      ],
    },
    { leadId: LEAD_ID, name: "Unnamed lead", more: false, messages: [] }, { name: null, messages: null }, {}, null,
  ],
  appointments: [
    {
      window: "today", more: true, appointments: [
        { name: "Appointment", service: "", at: "2026-12-21T17:00:00.000Z" },
        { name: null, service: null, at: null }, { name: long, service: long, at: "bad" },
      ],
    },
    { window: "upcoming", more: false, appointments: [] }, {}, null,
  ],
  activity: [
    {
      more: true, events: [
        { agent: "", kind: "sms_sent", message: "", at: "2026-12-21T17:00:00.000Z" },
        { agent: null, kind: null, message: null, at: null }, { agent: "Mate", kind: "note", message: long, at: "bad" },
      ],
    },
    { more: false, events: [] }, {}, null,
  ],
  stage: [
    { leadId: LEAD_ID, name: "Sample lead", from: "open", to: "booked", state: "preview", confirmation: "sample-ref" },
    { leadId: LEAD_ID, name: "Unnamed lead", from: "open", to: "booked", state: "changed" },
    { leadId: LEAD_ID, name: "Sample lead", from: "quoted", to: "quoted", state: "unchanged" },
    { name: null, from: null, to: null, state: null }, {}, null,
  ],
};

const names = Object.keys(screens) as ScreenName[];
const cases = names.flatMap(name => payloads[name].map((payload, index) => [name, index, payload] as const));

describe("Mate screens render in a real DOM", () => {
  it("has edge payloads for every screen", () => {
    expect(Object.keys(payloads).sort()).toEqual([...names].sort());
  });

  it.each(cases)("%s payload %i renders without script errors", async (name, _index, payload) => {
    const view = await mount(name);
    await view.sendResult(payload);
    expect(view.errors).toEqual([]);
    expect(view.root().querySelector(".skeleton")).toBeNull();
    expect(view.root().querySelector("h1")?.textContent).toBeTruthy();
    // A missing timestamp shows nothing, never the 1969 epoch.
    expect(view.text()).not.toMatch(/Dec 31|1969|Invalid Date|undefined|NaN|\[object Object\]/);
  });

  it.each(names)("%s shows an error result as a note", async name => {
    const view = await mount(name);
    await view.sendError("Lead not found.");
    expect(view.errors).toEqual([]);
    expect(view.root().querySelector('.note[role="alert"]')?.textContent).toBe("Lead not found.");
  });

  it("pipeline shows empty stages, filters, and opens a conversation", async () => {
    const view = await mount("pipeline");
    await view.sendResult(payloads.pipeline[0]);
    expect(view.text()).toContain("No leads at this stage.");
    expect(view.text()).toContain("Unnamed lead");
    await view.click('[data-action="filter"][data-stage="booked"]');
    expect(view.root().querySelectorAll(".group")).toHaveLength(1);
    await view.click('[data-action="filter"][data-stage="all"]');
    expect(view.root().querySelectorAll(".group")).toHaveLength(4);
    await view.click('[data-action="thread"]');
    expect(view.toolCalls()).toEqual([{ name: "lead_conversation", arguments: { leadId: LEAD_ID } }]);
    await view.answerToolCall({ name: "Sample lead", more: false, messages: [{ author: "lead", channel: "sms", body: "Sample history", at: null }] });
    expect(view.text()).toContain("Sample history");
    await view.click('[data-action="back"]');
    expect(view.text()).toContain("Latest leads by stage");
    expect(view.errors).toEqual([]);
  });

  it("hot leads shows a failed conversation load as a note and re-enables the button", async () => {
    const view = await mount("hot");
    await view.sendResult(payloads.hot[0]);
    await view.click('[data-action="thread"]');
    await view.answerToolCall("The conversation is temporarily unavailable.", true);
    expect(view.root().querySelector('.note[role="alert"]')?.textContent).toBe("The conversation is temporarily unavailable.");
    expect(view.root().querySelector<HTMLButtonElement>('[data-action="thread"]')!.disabled).toBe(false);
    expect(view.errors).toEqual([]);
  });

  it("stage change confirms only on tap and shows the result", async () => {
    const view = await mount("stage");
    await view.sendResult(payloads.stage[0]);
    expect(view.toolCalls()).toEqual([]);
    await view.click('[data-action="confirm"]');
    expect(view.toolCalls()).toEqual([{
      name: "move_lead_stage",
      arguments: { leadId: LEAD_ID, stage: "booked", confirm: true, confirmation: "sample-ref" },
    }]);
    await view.answerToolCall({ leadId: LEAD_ID, name: "Sample lead", from: "open", to: "booked", state: "changed" });
    expect(view.text()).toContain("Stage updated.");
    expect(view.errors).toEqual([]);
  });
});
