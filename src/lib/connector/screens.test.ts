// @vitest-environment node
import { describe, expect, it } from "vitest";
import { findInjection, mountScreen } from "@/lib/connector-kit/fake-host";
import { screens, type ScreenName } from "./screens";

const inject = `"><img src=x onerror=alert(1)><script>alert(2)</script>&'`;
const lead = { name: inject, leadId: inject, service: inject, city: inject, stage: inject, score: inject };
const example: Record<ScreenName, unknown> = {
  pipeline: { groups: [{ stage: inject, leads: [lead] }] },
  hot: { leads: [lead] },
  conversation: { name: inject, messages: [{ author: inject, channel: inject, body: inject, at: inject }] },
  appointments: { window: inject, appointments: [{ name: inject, service: inject, at: inject }] },
  activity: { events: [{ message: inject, kind: inject, agent: inject, at: inject }] },
  stage: { name: inject, from: inject, to: inject, state: "preview", confirmation: inject },
};

describe("Mate MCP Apps screens", () => {
  it.each(Object.keys(screens) as ScreenName[])("escapes hostile tool data in %s", async name => {
    const html = screens[name].html;
    const view = await mountScreen(html);
    await view.sendResult(example[name]);
    expect(view.html()).toContain("&lt;img");
    expect(view.html()).not.toContain("<img");
    expect(findInjection(view.html(), html)).toEqual([]);
  });

  it("opens a conversation through the authenticated MCP tool bridge", async () => {
    const view = await mountScreen(screens.pipeline.html);
    await view.sendResult({ groups: [{ stage: "open", leads: [{ ...lead, name: "Sample lead" }] }] });
    await view.click({ "data-action": "thread", "data-lead": "sample-id" });
    expect(view.toolCalls()).toEqual([{ name: "lead_conversation", arguments: { leadId: "sample-id" } }]);
    await view.answerToolCall({ name: "Sample lead", messages: [{ body: "Sample history" }] });
    expect(view.html()).toContain("Sample history");
  });

  it("sends confirmation only after the person taps the stage button", async () => {
    const view = await mountScreen(screens.stage.html);
    await view.sendResult({
      leadId: "sample-id", name: "Sample lead", state: "preview", from: "open", to: "booked", confirmation: "sample-token",
    });
    expect(view.toolCalls()).toEqual([]);
    await view.click({ "data-action": "confirm" });
    expect(view.toolCalls()).toEqual([{
      name: "move_lead_stage",
      arguments: { leadId: "sample-id", stage: "booked", confirm: true, confirmation: "sample-token" },
    }]);
    await view.answerToolCall({ name: "Sample lead", state: "changed", from: "open", to: "booked" });
    expect(view.html()).toContain("Stage updated.");
  });
});
