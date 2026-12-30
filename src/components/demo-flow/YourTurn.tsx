'use client';
import { useCallback, useState, type CSSProperties, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowCounterClockwise, CaretLeft, ChatCircle, Check, PhoneX, Play, Plus, Star } from '@phosphor-icons/react';
import { useHydrated } from '@/lib/useHydrated';
import { FLOW_AGENTS, FLOW_AGENT_NAMES, type FlowAgentKey } from '@/lib/demo-flow/names';
import { flowHref, sceneHref, type FlowStepKey } from '@/lib/demo-flow/steps';
import { loadSession, startRun } from '@/lib/demo-flow/store';
import { AGENT_ICONS, BizAvatar, FlowFrame, nameSize, useFlowKeys } from './FlowChrome';
import { askReplay } from './motion';
import { Stairs } from './Stairs';
import s from './flow.module.css';

/** Each agent's scene from the story, in miniature and without its numbers: those
 *  belonged to the made-up company. */
const RECAP: Record<FlowAgentKey, ReactNode> = {
  first_responder: <><PhoneX weight="bold" /><span className={s.dash} /><ChatCircle weight="bold" /></>,
  cultivator: <span className={s.week}>{[1, 0, 0, 0, 0, 0, 2].map((v, i) => <i key={i} className={v || i % 2 ? s.lit : undefined} />)}</span>,
  reputation_builder: <span className={s.five}>{[0, 1, 2, 3, 4].map(i => <Star key={i} weight="fill" />)}</span>,
  command_center: <Stairs slots={7} filled={7} />,
  reactivator: <span className={s.few}>{Array.from({ length: 21 }, (_, i) => <i key={i} className={i % 8 === 3 ? s.lit : undefined} />)}</span>,
};

/** The story scene where each agent does its work. */
const SCENE_OF: Record<FlowAgentKey, number> = {
  first_responder: 2, cultivator: 3, reputation_builder: 5, command_center: 6, reactivator: 7,
};

// The closing screen. Picking a tile is for the conversation in the room: it
// saves nothing and sends nothing. The business and the agent they start with
// are joined at the top, and Replay shows that agent's scene once more.
export function YourTurn({ onBack, onLeave, onReplay }: {
  /** Set when the story shows this screen itself because the internet dropped. */
  onBack?: () => void;
  onLeave?: (key: FlowStepKey) => void;
  onReplay?: (scene: number) => void;
}) {
  const router = useRouter();
  const hydrated = useHydrated();
  const biz = hydrated ? loadSession() : null;
  const [picked, setPicked] = useState<FlowAgentKey | null>(null);
  const back = useCallback(() => (onBack ? onBack() : router.push(flowHref('dashboard'))), [onBack, router]);
  useFlowKeys(null, back);
  const restart = () => {
    startRun();
    if (onLeave) onLeave('call'); else router.push(flowHref('call'));
  };
  const replay = (key: FlowAgentKey) => {
    askReplay();
    if (onReplay) onReplay(SCENE_OF[key]); else router.push(sceneHref(SCENE_OF[key]));
  };
  const name = biz?.businessName;
  const PickedIcon = picked && AGENT_ICONS[picked];

  return (
    <FlowFrame
      step="turn" onLeave={onLeave}
      bar={<>
        <button type="button" className={`${s.btn} ${s.ghost} ${s.round}`} onClick={back} aria-label="Back"><CaretLeft weight="bold" aria-hidden /></button>
        <span className={s.ends}>
          <button type="button" className={`${s.btn} ${s.ghost} ${s.round}`} onClick={restart} aria-label="Start a new demo"><ArrowCounterClockwise weight="bold" aria-hidden /></button>
          {picked && <button type="button" className={`${s.btn} ${s.landed}`} onClick={() => replay(picked)} aria-label={`Replay ${FLOW_AGENT_NAMES[picked]} from the story`}><Play weight="fill" aria-hidden />Replay</button>}
        </span>
      </>}
    >
      <main className={s.body}>
        <div className={s.turn} style={{ visibility: hydrated ? undefined : 'hidden' }}>
          <div className={s.turnTop}>
            <span className={s.pair}>
              <BizAvatar biz={biz} />
              {PickedIcon && <span key={picked} className={s.joined} aria-hidden><PickedIcon weight="bold" /></span>}
            </span>
            <h1 className={s.h1}>{name ? <><small>Now </small>{name}</> : 'Now yours'}</h1>
          </div>
          <fieldset className={s.pick}>
            <legend>Start with</legend>
            <div className={`${s.crew} ${picked ? s.chosen : ''}`}>
              {FLOW_AGENTS.map((a, i) => {
                const AgentIcon = AGENT_ICONS[a.key];
                return (
                  <label key={a.key} className={s.agent} style={{ '--d': `${0.35 + i * 0.08}s` } as CSSProperties}>
                    <input type="radio" name="agent" value={a.key} checked={picked === a.key} onChange={() => setPicked(a.key)} />
                    <span className={s.stop} aria-hidden><AgentIcon weight="bold" /></span>
                    <span className={s.recap} aria-hidden>{RECAP[a.key]}</span>
                    <b style={nameSize(a.name)}>{a.name}</b>
                    <span className={s.tick} aria-hidden>{picked === a.key ? <Check weight="bold" /> : <Plus weight="bold" />}</span>
                  </label>
                );
              })}
            </div>
          </fieldset>
        </div>
      </main>
    </FlowFrame>
  );
}
