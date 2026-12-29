'use client';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent, type RefObject } from 'react';
import { useRouter } from 'next/navigation';
import {
  Bug, CalendarBlank, CalendarCheck, CaretLeft, CaretRight, CaretUp, ChatCircle, Check, CircleNotch, Clock,
  CurrencyDollar, GoogleLogo, Lightning, Lock, PaperPlaneTilt, Phone, PhoneX, Play, Star, User, Users, type Icon,
} from '@phosphor-icons/react';
import { useHydrated } from '@/lib/useHydrated';
import { FLOW_AGENTS, FLOW_AGENT_NAMES as NAME, FLOW_PRODUCT_NAME } from '@/lib/demo-flow/names';
import { guardedPush } from '@/lib/demo-flow/guardedPush';
import { flowHref, LEAVE_LIMIT_MS, type FlowStepKey } from '@/lib/demo-flow/steps';
import { AGENT_ICONS, FlowFrame } from './FlowChrome';
import { YourTurn } from './YourTurn';
import f from './flow.module.css';
import s from './story.module.css';

// The tap-through story: one made-up lead, Jordan Ellis, through Bramblecrest
// Pest Control, a made-up company. It never shows the prospect's own business.
//
// Ported from the standalone page in the amos repo
// (departments/customer-success/demos/auto-mate-5-story.html), which stays as
// the offline backup. Everything it draws is in this bundle and nothing is
// fetched while it plays, so once open it survives losing the internet. Only
// leaving it needs a connection: see `leave`.

type Board = { leads: number; resp: number | null; booked: number; rev: number; revs: number };
type Scene = {
  title: string; icon: Icon; say: string; d: Board;
  /** Agents finished, and the one at work (index into FLOW_AGENTS). */
  done: number; on: number;
  /** Steps of Jordan's journey reached. */
  jour: number; thread: 'j' | 'd' | null;
};

const icon = (i: number) => AGENT_ICONS[FLOW_AGENTS[i].key];
const SCENES: Scene[] = [
  { title: 'One lead, five agents', icon: Play, done: 0, on: -1, jour: 0, thread: null,
    say: `${FLOW_PRODUCT_NAME} demo. Follow one made-up lead, Jordan Ellis, through Bramblecrest Pest Control, a made-up Utah pest-control company. Tap, swipe or use the arrow keys to move.`,
    d: { leads: 0, resp: null, booked: 0, rev: 0, revs: 0 } },
  { title: NAME.first_responder, icon: icon(0), done: 0, on: 0, jour: 1, thread: 'j',
    say: `Jordan calls and nobody answers. ${NAME.first_responder} texts back in 47 seconds and qualifies the job: ants in a house in Lehi.`,
    d: { leads: 1, resp: 47, booked: 0, rev: 0, revs: 0 } },
  { title: NAME.cultivator, icon: icon(1), done: 1, on: 1, jour: 2, thread: 'j',
    say: `Jordan goes quiet. ${NAME.cultivator} follows up on days 2, 4 and 6. Jordan replies on day 7.`,
    d: { leads: 1, resp: 47, booked: 0, rev: 0, revs: 0 } },
  { title: 'Booked', icon: CalendarBlank, done: 1, on: 1, jour: 3, thread: 'j',
    say: 'Jordan is booked for Thursday at 9 AM. The job lands on the calendar and $349 lands on the dashboard.',
    d: { leads: 1, resp: 47, booked: 1, rev: 349, revs: 0 } },
  { title: NAME.reputation_builder, icon: icon(2), done: 2, on: 2, jour: 4, thread: 'j',
    say: `After the job, ${NAME.reputation_builder} asks Jordan for a rating. 4 or 5 stars goes to Google. 1 to 3 stars goes to private feedback for the owner. Jordan gives 5 stars and lands on Google.`,
    d: { leads: 1, resp: 47, booked: 1, rev: 349, revs: 1 } },
  { title: NAME.command_center, icon: icon(3), done: 3, on: 3, jour: 4, thread: null,
    say: `${NAME.command_center} shows the whole trail in one place: 1 lead, 47-second response, 1 job booked, $349 revenue and one 5-star review, all from Jordan Ellis, (801) 555-0142.`,
    d: { leads: 1, resp: 47, booked: 1, rev: 349, revs: 1 } },
  { title: NAME.reactivator, icon: PaperPlaneTilt, done: 4, on: 4, jour: 4, thread: 'd',
    say: `${NAME.reactivator} texts an old customer list: 240 past customers who have not booked in over a year.`,
    d: { leads: 1, resp: 47, booked: 1, rev: 349, revs: 1 } },
  { title: NAME.reactivator, icon: icon(4), done: 5, on: -1, jour: 4, thread: 'd',
    say: '31 past customers reply and 9 book. Booked jobs rise to 10 and revenue rises to $3,490.',
    d: { leads: 1, resp: 47, booked: 10, rev: 3490, revs: 1 } },
];
const LAST = SCENES.length - 1;

const FiveStars = ({ full = false }: { full?: boolean }) => (
  <>{[0, 1, 2, 3, 4].map(i => <Star key={i} weight={full ? 'fill' : 'regular'} aria-hidden />)}</>
);

type Bubble = { t: 'j' | 'd'; from: number; who: 'b' | 'c'; d: number; gap?: boolean; text?: string; stars?: 'ask' | 'five'; link?: string };
const BUBBLES: Bubble[] = [
  { t: 'j', from: 1, who: 'b', d: 0.9, text: "Hi, this is Bramblecrest Pest Control. Sorry we missed your call! What's bugging you?" },
  { t: 'j', from: 1, who: 'c', d: 1.5, text: 'Ants. All over the kitchen.' },
  { t: 'j', from: 1, who: 'b', d: 2.1, text: 'Ugh, sorry! House or apartment, and about how big?' },
  { t: 'j', from: 1, who: 'c', d: 2.7, text: 'House in Lehi, around 2,000 sq ft.' },
  { t: 'j', from: 1, who: 'b', d: 3.3, text: 'Got it. We can come Thu 9am or Fri 1pm. Want one?' },
  { t: 'j', from: 2, who: 'b', d: 0.3, gap: true, text: 'Hi Jordan, still seeing ants? Thu 9am is still open.' },
  { t: 'j', from: 2, who: 'b', d: 1.0, gap: true, text: 'Most kitchen ant jobs take one visit. Want us to swing by?' },
  { t: 'j', from: 2, who: 'b', d: 1.7, gap: true, text: "Last check-in, no pressure. Reply YES and we'll lock it in." },
  { t: 'j', from: 2, who: 'c', d: 2.5, gap: true, text: 'Sorry, crazy week! Is Thursday still open?' },
  { t: 'j', from: 3, who: 'b', d: 0.3, text: "It is! You're booked: Thu 9:00 AM. Your tech is Sam." },
  { t: 'j', from: 3, who: 'c', d: 1.0, text: 'Perfect, thank you!' },
  { t: 'j', from: 3, who: 'b', d: 1.6, text: "We'll text when Sam is on the way." },
  { t: 'j', from: 4, who: 'b', d: 0.3, gap: true, text: 'Hope the ants are gone, Jordan! How did Sam do?', stars: 'ask' },
  { t: 'j', from: 4, who: 'c', d: 1.2, stars: 'five' },
  { t: 'j', from: 4, who: 'b', d: 2.2, text: 'Thank you! Would you share that on Google? It helps a ton.', link: 'Leave a review' },
  { t: 'd', from: 6, who: 'b', d: 0.4, text: "Hi Dana, it's Bramblecrest Pest Control. It's been 14 months since your last treatment and spiders are moving in for winter. Want us to stop by?" },
  { t: 'd', from: 7, who: 'c', d: 0.4, text: 'Yes please! Is next Tuesday open?' },
  { t: 'd', from: 7, who: 'b', d: 1.0, text: "It is. You're booked Tue 10:00 AM. See you then, Dana!" },
];

// The old customer list, one mark per customer: 240 texted, 31 replied (22
// squares), 9 of those booked (diamonds). A fixed pseudo-random spread.
const DOTS = (() => {
  const total = 240;
  const picks: number[] = [];
  let seed = 7;
  while (picks.length < 31) {
    seed = (seed * 16807) % 2147483647;
    if (!picks.includes(seed % total)) picks.push(seed % total);
  }
  return Array.from({ length: total }, (_, q) => {
    const i = picks.indexOf(q);
    const kind = i < 0 ? 'sent' : i < 9 ? 'booked' : 'replied';
    return { kind, out: (q % 24) * 0.035 + Math.floor(q / 24) * 0.02, back: i < 0 ? 0 : i < 9 ? 1.1 + i * 0.06 : 0.2 + i * 0.025 };
  });
})();

const delay = (d: number) => ({ '--d': `${d.toFixed(2)}s` }) as CSSProperties;
const RING = 2 * Math.PI * 18;
const money = (n: number) => `$${n.toLocaleString('en-US')}`;

function sceneFromHash(): number {
  const n = parseInt(window.location.hash.slice(1), 10);
  return n >= 1 && n <= SCENES.length ? n - 1 : 0;
}

export function Story() {
  // The scene lives in the URL hash, which the server never sees.
  return useHydrated() ? <StoryPlayer /> : <FlowFrame step="story"><main className={f.body} /></FlowFrame>;
}

function StoryPlayer() {
  const router = useRouter();
  const [cur, setCur] = useState(sceneFromHash);
  const [prev, setPrev] = useState(cur);
  const [leaving, setLeaving] = useState(false);
  const [offlineEnd, setOfflineEnd] = useState(false);
  const scene = SCENES[cur];
  const forward = cur > prev;

  // Coming back from the dashboard (#8), the router writes the address only once
  // this page has rendered, so the first read above is too early.
  useLayoutEffect(() => {
    const at = sceneFromHash();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one read of the address, before the first paint
    setPrev(at);
    setCur(at);
  }, []);

  const go = useCallback((i: number) => {
    const to = Math.max(0, Math.min(LAST, i));
    if (to === cur) return;
    setPrev(cur);
    setCur(to);
    window.history.replaceState(null, '', `#${to + 1}`);
  }, [cur]);

  // Another part of the demo needs the internet. If it doesn't arrive, however
  // late the connection drops, the closing screen (already loaded with this page)
  // opens right here.
  const endWatch = useRef<(() => void) | null>(null);
  useEffect(() => () => endWatch.current?.(), []);
  const leave = useCallback((key: FlowStepKey) => {
    if (leaving) return;
    setLeaving(true);
    const href = flowHref(key);
    endWatch.current = guardedPush({
      push: () => router.push(href),
      path: new URL(href, window.location.href).pathname,
      limitMs: LEAVE_LIMIT_MS,
      onGiveUp: () => { setLeaving(false); setOfflineEnd(true); },
    });
  }, [leaving, router]);

  const next = useCallback(() => (cur < LAST ? go(cur + 1) : leave('dashboard')), [cur, go, leave]);
  const back = useCallback(() => (cur > 0 ? go(cur - 1) : leave('call')), [cur, go, leave]);

  useEffect(() => {
    if (offlineEnd) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const onControl = e.target instanceof Element && e.target.closest('button, a');
      if (e.key === 'ArrowRight' || e.key === 'PageDown') next();
      else if (e.key === 'ArrowLeft' || e.key === 'PageUp') back();
      else if ((e.key === ' ' || e.key === 'Enter') && !onControl) next();
      else if (e.key === 'Home') go(0);
      else if (e.key === 'End') go(LAST);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [next, back, go, offlineEnd]);

  // Tap the stage to advance, swipe either way. The last tap must not walk out
  // of the story by accident: leaving it takes the button.
  const start = useRef<{ x: number; y: number } | null>(null);
  const swiped = useRef(false);
  const onDown = (e: PointerEvent) => { start.current = { x: e.clientX, y: e.clientY }; swiped.current = false; };
  const onUp = (e: PointerEvent) => {
    if (!start.current) return;
    const dx = e.clientX - start.current.x;
    const dy = e.clientY - start.current.y;
    start.current = null;
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.3) { swiped.current = true; go(cur + (dx < 0 ? 1 : -1)); }
  };
  const onTap = () => { if (swiped.current) swiped.current = false; else go(cur + 1); };

  const closeOffline = useCallback(() => setOfflineEnd(false), []);
  const leaveOffline = useCallback((key: FlowStepKey) => { setOfflineEnd(false); leave(key); }, [leave]);
  if (offlineEnd) return <YourTurn onBack={closeOffline} onLeave={leaveOffline} />;

  const SceneIcon = scene.icon;
  return (
    <FlowFrame
      step="story" onLeave={leave}
      bar={<>
        <button type="button" className={`${f.btn} ${f.ghost} ${f.round}`} onClick={back} aria-label={cur === 0 ? 'Back to your call' : 'Previous scene'}><CaretLeft weight="bold" aria-hidden /></button>
        <div className={s.scenes}>
          <span className={s.pips} aria-hidden>
            {SCENES.map((_, i) => <i key={i} className={`${s.pip} ${i === cur ? s.pipOn : i < cur ? s.pipDone : ''}`} />)}
          </span>
          {SCENES.map((x, i) => (
            <button
              key={i} type="button" onClick={() => go(i)}
              className={`${s.scene} ${i === cur ? s.sceneOn : i < cur ? s.sceneDone : ''}`}
              aria-current={i === cur ? 'step' : undefined}
              aria-label={`Scene ${i + 1} of ${SCENES.length}: ${x.title}`}
            ><x.icon weight={i === cur ? 'fill' : 'bold'} aria-hidden /></button>
          ))}
        </div>
        <button type="button" className={f.btn} onClick={next} aria-busy={leaving} aria-label={cur === LAST ? 'Next: the dashboard' : 'Next scene'}>
          Next{leaving ? <CircleNotch className={f.spin} weight="bold" aria-hidden /> : <CaretRight weight="bold" aria-hidden />}
        </button>
      </>}
    >
      {/* Tapping the stage is a shortcut; the buttons and keys do the same job. */}
      <main className={`${s.stage} ${cur === 5 ? s.cc : ''}`} onPointerDown={onDown} onPointerUp={onUp} onClick={onTap} data-scene={cur + 1}>
        <section className={s.panel}>
          <div className={s.chap}><span className={s.chapIc} aria-hidden><SceneIcon weight="fill" /></span><h1>{scene.title}</h1></div>
          <ScenePicture key={cur} cur={cur} />
        </section>
        <PhoneScreen cur={cur} forward={forward} />
        <Scoreboard scene={scene} before={SCENES[prev].d} forward={forward} phone={cur === 5} />
      </main>
      <p className={f.sr} aria-live="polite">Scene {cur + 1} of {SCENES.length}. {scene.say}</p>
    </FlowFrame>
  );
}

function ScenePicture({ cur }: { cur: number }) {
  switch (cur) {
    case 0: return (
      <div className={s.x} role="img" aria-label={`Five agents work as one crew: ${FLOW_AGENTS.map(a => a.name).join(', ')}`}>
        <div className={s.flow}>
          {FLOW_AGENTS.map((a, i) => { const A = AGENT_ICONS[a.key]; return <span key={a.key} className={`${s.node} ${s.txt} ${s.pop}`} style={delay(0.1 * (i + 1))}><A weight="fill" /></span>; })}
        </div>
      </div>
    );
    case 1: return (
      <div className={s.x} role="img" aria-label="Jordan's call goes unanswered. A text-back lands 47 seconds later.">
        <div className={s.flow}>
          <span className={`${s.node} ${s.miss} ${s.pop}`}><PhoneX weight="fill" /></span>
          <div className={s.wirebox}><span className={`${s.clock} ${s.pop}`} style={delay(0.5)}><Clock weight="bold" />47s</span><span className={s.wire}><i /></span></div>
          <span className={`${s.node} ${s.txt} ${s.pop}`} style={delay(0.9)}><ChatCircle weight="fill" /></span>
        </div>
      </div>
    );
    case 2: return (
      <div className={s.x} role="img" aria-label="Jordan goes quiet after day 1. Follow-ups go out on days 2, 4 and 6. Jordan replies on day 7.">
        <div className={s.days}>
          {[0, 0.3, null, 1.0, null, 1.7, 2.5].map((d, i) => {
            const D = i === 0 ? Check : i === 6 ? ChatCircle : PaperPlaneTilt;
            return (
              <span key={i} className={s.dayCol}>
                <span className={`${s.day} ${d === null ? '' : i === 6 ? s.rep : s.sent}`} style={d === null ? undefined : delay(d)}>{d !== null && <D weight="bold" />}</span>
                <small>{i === 0 ? 1 : i === 6 ? 7 : ''}</small>
              </span>
            );
          })}
        </div>
      </div>
    );
    case 3: return (
      <div className={s.x} role="img" aria-label="Booked on the calendar: Thursday at 9 AM">
        <div className={`${s.calWrap} ${s.pop}`} style={delay(0.2)}>
          <div className={s.cal}><div>Thu</div>9am</div>
          <span className={`${s.seal} ${s.pop}`} style={delay(0.8)}><Check weight="bold" /></span>
        </div>
      </div>
    );
    case 4: return (
      <div className={s.x} role="img" aria-label="4 or 5 stars goes to a public Google review; 1 to 3 stars goes to private feedback to the owner. Jordan gave 5 stars, so Jordan goes to Google.">
        <div className={s.fork}>
          <span className={s.forkStar}><Star weight="fill" /></span>
          <svg className={s.forkLines} viewBox="0 0 56 104" aria-hidden>
            <path className={s.lineOff} d="M4 52C30 52 26 78 52 78" />
            <path className={s.lineOn} d="M4 52C30 52 26 26 52 26" />
          </svg>
          <span className={s.out}><GoogleLogo weight="bold" />Google<span><FiveStars full /></span></span>
          <span className={`${s.out} ${s.outOff}`}><Lock weight="bold" />Private<span><Star weight="fill" /><Star weight="fill" /></span></span>
        </div>
      </div>
    );
    case 6: case 7: return (
      <div className={s.x}>
        <div className={s.react}>
          <div className={s.rnums} role="img" aria-label={cur === 6 ? '240 past customers on the old list. Texts go out to all 240.' : '31 customers reply and 9 jobs get booked'}>
            {cur === 6 ? (
              <><span className={`${s.rnum} ${s.pop}`}><Users weight="fill" />240</span><CaretRight weight="bold" /><span className={`${s.rnum} ${s.pop}`} style={delay(0.6)}><PaperPlaneTilt weight="fill" />240</span></>
            ) : (
              <><span className={`${s.rnum} ${s.blue} ${s.pop}`} style={delay(0.2)}><ChatCircle weight="fill" />31</span><CaretRight weight="bold" /><span className={`${s.rnum} ${s.pop}`} style={delay(1.1)}><CalendarCheck weight="fill" />9</span></>
            )}
          </div>
          <div className={s.grid} role="img" aria-label="Old customer list: one mark per customer, 240 in all. Circle: texted. Square: replied (22). Diamond: replied and booked (9). 31 replied in all.">
            {DOTS.map((x, i) => (
              <i
                key={i} style={delay(cur === 6 ? x.out : x.back)}
                className={`${s.dot} ${cur === 6 ? s.out6 : x.kind === 'booked' ? s.bk : x.kind === 'replied' ? s.rp : s.out7}`}
              />
            ))}
          </div>
        </div>
      </div>
    );
    default: return null;
  }
}

/** Open a thread on its newest bubbles with none cut at the top: the oldest one
 *  that fits is pushed down until the one before it is fully out of view. The
 *  rest is a scroll away. */
function useWholeBubbles(ref: RefObject<HTMLDivElement | null>, scene: number) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      const kids = [...el.children] as HTMLElement[];
      kids.forEach(k => { k.style.marginTop = ''; });
      if (kids.length === 0 || el.scrollHeight <= el.clientHeight) return;
      const top = el.scrollHeight - el.clientHeight;
      const first = kids.findIndex(k => k.offsetTop >= top);
      // The newest bubble alone is taller than the phone: start reading at its top.
      if (first < 0) { el.scrollTop = kids[kids.length - 1].offsetTop; return; }
      const before = kids[first - 1];
      const cut = before ? before.offsetTop + before.offsetHeight - top : 0;
      if (cut > 0) kids[first].style.marginTop = `${parseFloat(getComputedStyle(kids[first]).marginTop) + cut + 1}px`;
      el.scrollTop = el.scrollHeight;
    };
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(el);
    return () => watch.disconnect();
  }, [ref, scene]);
}

function PhoneScreen({ cur, forward }: { cur: number; forward: boolean }) {
  const { thread } = SCENES[cur];
  const list = useRef<HTMLDivElement>(null);
  useWholeBubbles(list, cur);
  return (
    <section className={s.phone} aria-label="Customer's phone">
      <div className={s.frame}>
        {cur === 0 ? (
          <div className={s.cover}>
            <span className={s.biz} aria-hidden><Bug weight="fill" /></span>
            Bramblecrest Pest Control
            <span className={s.ring} role="img" aria-label="Incoming call from Jordan Ellis, (801) 555-0142, a made-up lead"><Phone weight="fill" /></span>
          </div>
        ) : (
          <>
            <div className={s.thead}><span className={s.av} aria-hidden><Bug weight="fill" /></span>Bramblecrest</div>
            <div ref={list} className={s.thread} role="log" aria-label="Text messages" tabIndex={0}>
              {BUBBLES.map((b, i) => b.t === thread && b.from <= cur && (
                <div
                  key={i} style={delay(b.d)}
                  className={`${s.bub} ${b.who === 'b' ? s.b : s.c} ${b.gap ? s.gap : ''} ${b.from === cur && forward ? s.new : ''}`}
                >
                  {b.text}
                  {b.stars && <div className={s.stars} role="img" aria-label={b.stars === 'five' ? '5 stars' : 'Tap a star to rate'}><FiveStars full={b.stars === 'five'} /></div>}
                  {b.link && <><br /><span className={s.link}><Star weight="fill" aria-hidden />{b.link}</span></>}
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </section>
  );
}

const JOURNEY = [{ n: 'Responded', i: Lightning }, { n: 'Followed up', i: AGENT_ICONS.cultivator }, { n: 'Booked', i: CalendarBlank }, { n: 'Reviewed', i: Star }];

/** The numbers on the right (laptop) or across the top (phone). */
function Scoreboard({ scene, before, forward, phone }: { scene: Scene; before: Board; forward: boolean; phone: boolean }) {
  const wide = useWide();
  const { d } = scene;
  const full = wide || phone;
  const tiles = useMemo(() => [
    { k: 'leads', i: Users, v: String(d.leads), say: `New leads: ${d.leads}` },
    { k: 'resp', i: Lightning, v: d.resp === null ? '-' : `${d.resp}s`, say: d.resp === null ? 'Response time: none yet' : `Response time: ${d.resp} seconds`, dial: (d.resp ?? 0) / 60 },
    { k: 'booked', i: CalendarBlank, v: String(d.booked), say: `Jobs booked: ${d.booked}` },
    { k: 'rev', i: CurrencyDollar, v: money(d.rev), say: `Revenue booked: ${money(d.rev)}`, dial: d.rev / 5000 },
    { k: 'revs', i: Star, v: String(d.revs), say: `Reviews: ${d.revs}${d.revs ? ', 5 stars' : ''}`, stars: true },
  ] as Array<{ k: keyof Board; i: Icon; v: string; say: string; dial?: number; stars?: boolean }>, [d]);
  const reached = Math.max(scene.done - 1, scene.on);

  return (
    <section className={`${s.dash} ${full ? s.full : ''}`} aria-label="Dashboard numbers">
      <div
        className={s.rail} role="img"
        aria-label={`Agents: ${FLOW_AGENTS.map((a, k) => `${a.name} ${k === scene.on ? 'working now' : k < scene.done ? 'done' : 'waiting'}`).join(', ')}`}
      >
        <span className={s.railFill} style={{ width: reached <= 0 ? 0 : `calc((100% - 48px) * ${reached / 4})` }} />
        {FLOW_AGENTS.map((a, k) => {
          const A = AGENT_ICONS[a.key];
          const on = k === scene.on;
          const done = !on && k < scene.done;
          return <span key={a.key} className={`${s.rn} ${on ? s.rnOn : done ? s.rnDone : ''}`}><A weight="bold" />{done && <span className={s.ck}><Check weight="bold" /></span>}</span>;
        })}
      </div>
      <div className={s.tiles}>
        {tiles.map((t, n) => (
          <div key={t.k} role="group" aria-label={t.say} className={`${s.tile} ${n === tiles.length - 1 ? s.last : ''} ${forward && before[t.k] !== d[t.k] ? s.chg : ''}`}>
            <span className={s.tic} aria-hidden><t.i weight="fill" /></span>
            <span className={s.num} aria-hidden>{t.v}</span>
            {t.dial !== undefined && (
              <svg className={s.dial} viewBox="0 0 44 44" aria-hidden>
                <circle cx="22" cy="22" r="18" />
                <circle className={s.fl} cx="22" cy="22" r="18" strokeDasharray={RING} strokeDashoffset={RING * (1 - Math.min(1, t.dial))} style={t.dial === 0 ? { opacity: 0 } : undefined} />
              </svg>
            )}
            {t.stars && <span className={`${s.srow} ${d.revs ? s.lit : ''}`} aria-hidden><FiveStars full={d.revs > 0} /></span>}
            <span className={s.up} aria-hidden><CaretUp weight="fill" /></span>
          </div>
        ))}
      </div>
      {scene.jour > 0 && (
        <div className={s.lead} role="group" aria-label={`Lead: Jordan Ellis, (801) 555-0142. ${JOURNEY.map((j, k) => `${j.n} ${k < scene.jour ? 'done' : 'not yet'}`).join(', ')}`}>
          <div className={s.who}><span className={s.av} aria-hidden><User weight="fill" /></span><div>Jordan Ellis{phone && <small>(801) 555-0142</small>}</div></div>
          <div className={s.jour} aria-hidden>
            {JOURNEY.map((j, k) => <span key={j.n} className={`${s.jn} ${k < scene.jour ? s.jnDone : ''}`}><j.i weight="fill" /></span>)}
          </div>
        </div>
      )}
    </section>
  );
}

function useWide(): boolean {
  const [wide, setWide] = useState(() => window.matchMedia('(min-width: 900px)').matches);
  useEffect(() => {
    const m = window.matchMedia('(min-width: 900px)');
    const on = () => setWide(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return wide;
}
