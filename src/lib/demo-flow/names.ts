// THE one place that names the product and its five agents in the sales demo
// (/demo, /demo/story, /demo/your-turn, and the demo dashboard it opens).
//
// The names are being changed. These are today's names, as placeholders: edit
// the `name` values here and the whole demo follows, including the crew card on
// the public demo dashboard. Real clients never read this file: their crew
// labels come from lib/metrics/crew.ts.
//
// `key` is the stable id (it matches CREW_AGENTS / capability_key). Never edit
// a key. On the demo's own screens the product name is only spoken to
// screen readers (the Auto Mate logo stands in for it); the demo dashboard's
// month banner prints it.

export type FlowAgentKey =
  | 'first_responder' | 'cultivator' | 'reputation_builder' | 'command_center' | 'reactivator';

export const FLOW_PRODUCT_NAME = 'Auto Mate';

/** Story order. */
export const FLOW_AGENTS: ReadonlyArray<{ key: FlowAgentKey; name: string }> = [
  { key: 'first_responder', name: 'First Responder' },
  { key: 'cultivator', name: 'Cultivator' },
  { key: 'reputation_builder', name: 'Reputation Builder' },
  { key: 'command_center', name: 'Command Center' },
  { key: 'reactivator', name: 'Reactivator' },
];

export const FLOW_AGENT_NAMES = Object.fromEntries(
  FLOW_AGENTS.map(a => [a.key, a.name]),
) as Record<FlowAgentKey, string>;
