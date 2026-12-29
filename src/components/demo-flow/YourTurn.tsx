'use client';
import { useCallback, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowCounterClockwise, CaretLeft, Check } from '@phosphor-icons/react';
import { useHydrated } from '@/lib/useHydrated';
import { FLOW_AGENTS, type FlowAgentKey } from '@/lib/demo-flow/names';
import { flowHref, type FlowStepKey } from '@/lib/demo-flow/steps';
import { clearSession, loadSession } from '@/lib/demo-flow/store';
import { AGENT_ICONS, BizAvatar, FlowFrame, useFlowKeys } from './FlowChrome';
import s from './flow.module.css';

// The closing screen. Picking a tile is for the conversation in the room: it
// saves nothing and sends nothing.
export function YourTurn({ onBack, onLeave }: {
  /** Set when the story shows this screen itself because the internet dropped. */
  onBack?: () => void;
  onLeave?: (key: FlowStepKey) => void;
}) {
  const router = useRouter();
  const hydrated = useHydrated();
  const biz = hydrated ? loadSession() : null;
  const [picked, setPicked] = useState<FlowAgentKey | null>(null);
  const back = useCallback(() => (onBack ? onBack() : router.push(flowHref('dashboard'))), [onBack, router]);
  useFlowKeys(null, back);
  const restart = () => {
    clearSession();
    if (onLeave) onLeave('call'); else router.push(flowHref('call'));
  };
  const name = biz?.businessName;

  return (
    <FlowFrame
      step="turn" onLeave={onLeave}
      bar={<>
        <button type="button" className={`${s.btn} ${s.ghost} ${s.round}`} onClick={back} aria-label="Back"><CaretLeft weight="bold" aria-hidden /></button>
        <button type="button" className={`${s.btn} ${s.ghost} ${s.round}`} onClick={restart} aria-label="Start a new demo"><ArrowCounterClockwise weight="bold" aria-hidden /></button>
      </>}
    >
      <main className={s.body}>
        <div className={s.turn} style={{ visibility: hydrated ? undefined : 'hidden' }}>
          <div className={s.turnTop}>
            <BizAvatar biz={biz} />
            <h1 className={s.h1}>{name ? `Now ${name}` : 'Now yours'}</h1>
          </div>
          <fieldset className={s.pick}>
            <legend>Start with</legend>
            <div className={s.tiles}>
              {FLOW_AGENTS.map(a => {
                const AgentIcon = AGENT_ICONS[a.key];
                return (
                  <label key={a.key} className={s.tile}>
                    <input type="radio" name="agent" value={a.key} checked={picked === a.key} onChange={() => setPicked(a.key)} />
                    <AgentIcon weight="fill" aria-hidden />
                    {a.name}
                    <span className={s.mark} aria-hidden>{picked === a.key && <Check weight="bold" />}</span>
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
