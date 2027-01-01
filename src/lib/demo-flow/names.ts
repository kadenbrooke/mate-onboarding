// THE one place that names the product and its five agents in the sales demo
// (/demo, /demo/story, /demo/your-turn, and the demo dashboard it opens).
//
// Edit the `name` values here and the whole demo follows, including the crew card
// on the public demo dashboard. Real clients never read this file: their crew
// labels come from lib/metrics/crew.ts.
//
// Each agent is named after its job, as an instruction ("Text Missed Callers"). So a
// sentence never uses one as its subject: it stands alone, as a heading or a label.
//
// `key` is the stable id (it matches CREW_AGENTS / capability_key). Never edit
// a key.
//
// The company and the product are two names. The logo is the company's. While
// the product has the same name the logo says it all; once it has its own, that
// name is printed beside the logo. The dashboard's month banner prints it too.

export type FlowAgentKey =
  | 'first_responder' | 'cultivator' | 'reputation_builder' | 'command_center' | 'reactivator';

/** Whose logo it is. It stays when the product is renamed. */
export const FLOW_COMPANY_NAME: string = 'Auto Mate';
export const FLOW_PRODUCT_NAME: string = 'Text Customers Back';

/** Story order. */
export const FLOW_AGENTS: ReadonlyArray<{ key: FlowAgentKey; name: string }> = [
  { key: 'first_responder', name: 'Text Missed Callers' },
  { key: 'cultivator', name: 'Follow Up With Leads' },
  { key: 'reputation_builder', name: 'Ask For Reviews And Referrals' },
  { key: 'command_center', name: 'Show Me Money Made' },
  { key: 'reactivator', name: 'Rebook Past Customers' },
];

export const FLOW_AGENT_NAMES = Object.fromEntries(
  FLOW_AGENTS.map(a => [a.key, a.name]),
) as Record<FlowAgentKey, string>;

/** The demo dashboard's crew card says what an agent does under its name. Only the one
 *  whose usual line leaves out half the job has its own here. */
export const FLOW_AGENT_HINTS: Partial<Record<FlowAgentKey, string>> = {
  reputation_builder: 'turns happy jobs into reviews and referrals',
};
