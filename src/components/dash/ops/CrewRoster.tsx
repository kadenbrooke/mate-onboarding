// CrewRoster - YOUR CREW card.
//
// The roster is the four product agents by their real names, always all four,
// in fixed order. A client who has only bought two still sees the other two
// (LOCKED) -- that is the point of the card. Status comes from the client's
// client_capabilities rows, matched by capability_key (with the legacy
// first_responder_sms alias); an agent with no row is LOCKED, never assumed
// live. DB status values are 'live', 'demo', 'under_construction', 'complete';
// only 'live' (and 'active' for forward-compat) renders the LIVE pill, matching
// how capability.ts defines "usable".
//
// Each row's chip carries a Phosphor icon for the agent's job rather than
// initials: lightning (instant response), plant (nurture), arrows-clockwise
// (win-back), star (reviews). Icon language matches the Auto Mate 5 demo.

import type { ReactNode } from 'react';
import { Lightning, Plant, SquaresFour, ArrowsClockwise, Star } from '@phosphor-icons/react';
import { Card } from '../Card';
import { FONT_BODY, FREE_GREEN, brandVar, CARD_TRACK, CARD_MUTED, CARD_FG, CARD_HAIRLINE } from '@/lib/theme';
import { CREW_AGENTS, isAgentLive } from '@/lib/metrics/crew';
import type { DashCapability } from '../types';

// Per-agent presentation. The roster itself (keys, labels, capability_key
// aliases) lives in metrics/crew.ts so the AGENTS ACTIVE tile counts exactly
// what this card draws; only the icon and the one-line hint are view concerns.
// `hint` shows while the agent is not live; `liveHint`, when set, replaces it
// once the agent is live (an agent marked "coming soon" stops saying so the
// moment a client has it running).
const PRESENTATION: Record<string, { icon: ReactNode; hint: string; liveHint?: string }> = {
  first_responder: { icon: <Lightning size={17} weight="fill" />, hint: 'answers every lead in seconds' },
  cultivator: { icon: <Plant size={17} weight="fill" />, hint: 'follows up until they book' },
  // SquaresFour is already the Dashboard icon in the top bar; Command Center is
  // that dashboard, so it carries the same glyph.
  command_center: { icon: <SquaresFour size={17} weight="fill" />, hint: 'this dashboard, your whole operation' },
  reactivator: { icon: <ArrowsClockwise size={17} weight="bold" />, hint: 'coming soon', liveHint: 'wins back past customers' },
  reputation_builder: { icon: <Star size={17} weight="fill" />, hint: 'coming soon', liveHint: 'turns happy jobs into reviews' },
};

function CrewChip({ icon, live }: { icon: ReactNode; live: boolean }) {
  const bg = live
    ? `radial-gradient(circle at 40% 35%, ${brandVar}, #a0340f)`
    : CARD_TRACK;
  return (
    <div
      aria-hidden
      style={{
        width: 34,
        height: 34,
        borderRadius: '50%',
        background: bg,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
        color: live ? '#fff' : CARD_MUTED,
      }}
    >
      {icon}
    </div>
  );
}

function StatusPill({ live }: { live: boolean }) {
  if (live) {
    return (
      <span
        style={{
          fontSize: 10,
          fontWeight: 700,
          fontFamily: FONT_BODY,
          letterSpacing: 1,
          color: FREE_GREEN,
          background: `color-mix(in srgb, ${FREE_GREEN} 10%, transparent)`,
          border: `1px solid color-mix(in srgb, ${FREE_GREEN} 30%, transparent)`,
          borderRadius: 99,
          padding: '2px 8px',
        }}
      >
        ● LIVE
      </span>
    );
  }
  return (
    <span
      style={{
        fontSize: 10,
        fontWeight: 700,
        fontFamily: FONT_BODY,
        letterSpacing: 1,
        color: CARD_MUTED,
        background: CARD_TRACK,
        border: `1px solid ${CARD_HAIRLINE}`,
        borderRadius: 99,
        padding: '2px 8px',
      }}
    >
      LOCKED
    </span>
  );
}

function CrewRow({ agent, name, hint, live }: {
  agent: (typeof CREW_AGENTS)[number];
  name: string;
  hint?: string;
  live: boolean;
}) {
  const view = PRESENTATION[agent.key];
  return (
    <div
      data-testid={`crew-row-${agent.key}`}
      data-live={live ? 'true' : 'false'}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        opacity: live ? 1 : 0.65,
        marginTop: 10,
      }}
    >
      <CrewChip icon={view.icon} live={live} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div
          style={{
            fontSize: 13,
            fontWeight: 700,
            fontFamily: FONT_BODY,
            color: CARD_FG,
            lineHeight: '1.2',
          }}
        >
          {name}
        </div>
        <div
          style={{
            fontSize: 10,
            opacity: 0.55,
            fontFamily: FONT_BODY,
            marginTop: 2,
          }}
        >
          {hint ?? (live && view.liveHint ? view.liveHint : view.hint)}
        </div>
      </div>
      <StatusPill live={live} />
    </div>
  );
}

export function CrewRoster({ capabilities, names, hints }: {
  capabilities: DashCapability[];
  /** Display names by agent key, for the public demo only. Clients see agent.label. */
  names?: Partial<Record<string, string>>;
  /** The line under a name, by agent key. The public demo only, like `names`. */
  hints?: Partial<Record<string, string>>;
}) {
  return (
    <Card label="YOUR CREW">
      {CREW_AGENTS.map(agent => (
        <CrewRow key={agent.key} agent={agent} name={names?.[agent.key] ?? agent.label} hint={hints?.[agent.key]} live={isAgentLive(agent, capabilities)} />
      ))}
    </Card>
  );
}
