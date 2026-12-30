'use client';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent, type RefObject } from 'react';
import {
  Bug, CalendarBlank, CaretLeft, CaretRight, ChatCircle, Check, CircleNotch, GoogleLogo, PaperPlaneTilt, Phone as PhoneIcon,
  PhoneX, Star, User, type Icon,
} from '@phosphor-icons/react';
import { useHydrated } from '@/lib/useHydrated';
import { FLOW_AGENTS, FLOW_AGENT_NAMES as NAME, FLOW_PRODUCT_NAME } from '@/lib/demo-flow/names';
import { flowHref, type FlowStepKey } from '@/lib/demo-flow/steps';
import { AGENT_ICONS, FlowFrame } from './FlowChrome';
import { markEntry, resumeOnArrival } from '@/lib/demo-flow/store';
import { canMove, EASE, handOff, SPRING } from './motion';
import { Phone } from './Phone';
import { Stairs } from './Stairs';
import { useCheckedPush } from './useCheckedPush';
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
  title: string; say: string; d: Board;
  /** Agents finished, and the one at work (index into FLOW_AGENTS). */
  done: number; on: number;
  /** Where Jordan stands on the line: 0 is before the first agent. */
  at: number; thread: 'j' | 'd' | null;
};

const SCENES: Scene[] = [
  { title: 'One lead', done: 0, on: -1, at: 0, thread: null,
    say: `${FLOW_PRODUCT_NAME} demo. Follow one made-up lead, Jordan Ellis, through Bramblecrest Pest Control, a made-up Utah pest-control company. Tap, swipe or use the arrow keys to move.`,
    d: { leads: 0, resp: null, booked: 0, rev: 0, revs: 0 } },
  { title: NAME.first_responder, done: 0, on: 0, at: 1, thread: 'j',
    say: `Jordan calls and nobody answers. ${NAME.first_responder} texts back in 47 seconds and qualifies the job: ants in a house in Lehi.`,
    d: { leads: 1, resp: 47, booked: 0, rev: 0, revs: 0 } },
  { title: NAME.cultivator, done: 1, on: 1, at: 2, thread: 'j',
    say: `Jordan goes quiet. ${NAME.cultivator} follows up on days 2, 4 and 6. Jordan replies on day 7.`,
    d: { leads: 1, resp: 47, booked: 0, rev: 0, revs: 0 } },
  { title: 'Booked', done: 1, on: 1, at: 2, thread: 'j',
    say: 'Jordan is booked for Thursday at 9 AM. The job lands on the calendar and $349 lands on the dashboard.',
    d: { leads: 1, resp: 47, booked: 1, rev: 349, revs: 0 } },
  { title: NAME.reputation_builder, done: 2, on: 2, at: 3, thread: 'j',
    say: `After the job, ${NAME.reputation_builder} asks Jordan for a rating. 4 or 5 stars goes to Google. 1 to 3 stars goes to private feedback for the owner. Jordan gives 5 stars and lands on Google.`,
    d: { leads: 1, resp: 47, booked: 1, rev: 349, revs: 1 } },
  { title: NAME.command_center, done: 3, on: 3, at: 4, thread: null,
    say: `${NAME.command_center} shows the whole trail in one place: 1 lead, 47-second response, 1 job booked, $349 revenue and one 5-star review, all from Jordan Ellis, (801) 555-0142.`,
    d: { leads: 1, resp: 47, booked: 1, rev: 349, revs: 1 } },
  { title: NAME.reactivator, done: 4, on: 4, at: 4, thread: 'd',
    say: `${NAME.reactivator} texts an old customer list: 240 past customers who have not booked in over a year.`,
    d: { leads: 1, resp: 47, booked: 1, rev: 349, revs: 1 } },
  { title: NAME.reactivator, done: 5, on: -1, at: 4, thread: 'd',
    say: '31 past customers reply and 9 book. Booked jobs rise to 10 and revenue rises to $3,490.',
    d: { leads: 1, resp: 47, booked: 10, rev: 3490, revs: 1 } },
];
const LAST = SCENES.length - 1;

const FiveStars = ({ full = false }: { full?: boolean }) => (
  <>{[0, 1, 2, 3, 4].map(i => <Star key={i} weight={full ? 'fill' : 'regular'} aria-hidden />)}</>
);

/** `d` is when it lands, in seconds after the scene opens. */
type Bubble = { t: 'j' | 'd'; from: number; who: 'b' | 'c'; d: number; gap?: boolean; day?: number; text?: string; stars?: 'ask' | 'five'; link?: string };
const BUBBLES: Bubble[] = [
  { t: 'j', from: 1, who: 'b', d: 0.7, text: "Hi, this is Bramblecrest Pest Control. Sorry we missed your call! What's bugging you?" },
  { t: 'j', from: 1, who: 'c', d: 1.7, text: 'Ants. All over the kitchen.' },
  { t: 'j', from: 1, who: 'b', d: 2.9, text: 'Ugh, sorry! House or apartment, and about how big?' },
  { t: 'j', from: 1, who: 'c', d: 4.0, text: 'House in Lehi, around 2,000 sq ft.' },
  { t: 'j', from: 1, who: 'b', d: 5.1, text: 'Got it. We can come Thu 9am or Fri 1pm. Want one?' },
  { t: 'j', from: 2, who: 'b', d: 0.7, gap: true, day: 2, text: 'Hi Jordan, still seeing ants? Thu 9am is still open.' },
  { t: 'j', from: 2, who: 'b', d: 1.6, gap: true, day: 4, text: 'Most kitchen ant jobs take one visit. Want us to swing by?' },
  { t: 'j', from: 2, who: 'b', d: 2.5, gap: true, day: 6, text: "Last check-in, no pressure. Reply YES and we'll lock it in." },
  { t: 'j', from: 2, who: 'c', d: 3.6, gap: true, day: 7, text: 'Sorry, crazy week! Is Thursday still open?' },
  { t: 'j', from: 3, who: 'b', d: 0.8, text: "It is! You're booked: Thu 9:00 AM. Your tech is Sam." },
  { t: 'j', from: 3, who: 'c', d: 1.8, text: 'Perfect, thank you!' },
  { t: 'j', from: 3, who: 'b', d: 2.8, text: "We'll text when Sam is on the way." },
  { t: 'j', from: 4, who: 'b', d: 0.8, gap: true, text: 'Hope the ants are gone, Jordan! How did Sam do?', stars: 'ask' },
  { t: 'j', from: 4, who: 'c', d: 2.0, stars: 'five' },
  { t: 'j', from: 4, who: 'b', d: 3.4, text: 'Thank you! Would you share that on Google? It helps a ton.', link: 'Leave a review' },
  { t: 'd', from: 6, who: 'b', d: 0.9, text: "Hi Dana, it's Bramblecrest Pest Control. It's been 14 months since your last treatment and spiders are moving in for winter. Want us to stop by?" },
  { t: 'd', from: 7, who: 'c', d: 0.6, text: 'Yes please! Is next Tuesday open?' },
  { t: 'd', from: 7, who: 'b', d: 1.7, text: "It is. You're booked Tue 10:00 AM. See you then, Dana!" },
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
    return { kind, out: 0.15 + q * 0.0045, back: i < 0 ? 0 : i < 9 ? 1 + i * 0.06 : 0.2 + (i - 9) * 0.03 };
  });
})();
/** When the first of the nine bookings leaves the list for the board, and the gap between them. */
const FLY_AT = 1.9;
const FLY_GAP = 0.1;
const FLY_TIME = 0.6;

const delay = (d: number) => ({ '--d': `${d.toFixed(2)}s` }) as CSSProperties;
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
  const [cur, setCur] = useState(sceneFromHash);
  const [prev, setPrev] = useState(cur);
  // Another part of the demo needs the internet. If it can't be loaded, the closing
  // screen (already loaded with this page) opens right here.
  const [offlineEnd, setOfflineEnd] = useState(false);
  const showEnd = useCallback(() => setOfflineEnd(true), []);
  const { push, cancel, checking: leaving } = useCheckedPush(showEnd);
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
    cancel(); // moving inside the story means staying in it
    setPrev(cur);
    setCur(to);
    markEntry(`#${to + 1}`);
  }, [cur, cancel]);

  // Only the Back button returns to this prospect's call; the step marker starts over.
  const stage = useRef<HTMLElement>(null);
  const leave = useCallback((key: FlowStepKey, isBack = false) => {
    resumeOnArrival(isBack);
    handOff(key === 'dashboard' ? stage.current?.querySelector('[data-board]') ?? null : null);
    void push(flowHref(key));
  }, [push]);

  const next = useCallback(() => (cur < LAST ? go(cur + 1) : leave('dashboard')), [cur, go, leave]);
  const back = useCallback(() => (cur > 0 ? go(cur - 1) : leave('call', true)), [cur, go, leave]);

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

  // Going back shows a scene as it ended.
  const moving = forward || (cur === 0 && prev === 0);
  return (
    <FlowFrame
      step="story" onLeave={leave}
      bar={<>
        <button type="button" className={`${f.btn} ${f.ghost} ${f.round}`} onClick={back} aria-label={cur === 0 ? 'Back to your call' : 'Previous scene'}><CaretLeft weight="bold" aria-hidden /></button>
        <div className={s.scenes}>
          {SCENES.map((x, i) => (
            <button
              key={i} type="button" onClick={() => go(i)}
              className={`${s.scene} ${i === cur ? s.sceneOn : i < cur ? s.sceneDone : ''}`}
              aria-current={i === cur ? 'step' : undefined}
              aria-label={`Scene ${i + 1} of ${SCENES.length}: ${x.title}`}
            />
          ))}
        </div>
        <button type="button" className={f.btn} onClick={next} aria-busy={leaving} aria-label={cur === LAST ? 'Next: the dashboard' : 'Next scene'}>
          Next{leaving ? <CircleNotch className={f.spin} weight="bold" aria-hidden /> : <CaretRight weight="bold" aria-hidden />}
        </button>
      </>}
    >
      {/* Tapping the stage is a shortcut; the buttons and keys do the same job. */}
      <main ref={stage} className={s.stage} onPointerDown={onDown} onPointerUp={onUp} onClick={onTap} data-scene={cur + 1} data-still={moving ? undefined : ''}>
        <section className={s.panel}>
          <Line scene={scene} />
          <h1 key={`t${cur}`} className={`${f.h1} ${s.title}`}>{scene.title}</h1>
          <ScenePicture key={cur} cur={cur} />
        </section>
        {cur !== 5 && <PhoneScreen cur={cur} forward={forward} />}
        <Scoreboard cur={cur} scene={scene} before={SCENES[prev].d} forward={forward} />
        {cur === LAST && forward && <Flight stage={stage} />}
      </main>
      <p className={f.sr} aria-live="polite">Scene {cur + 1} of {SCENES.length}. {scene.say}</p>
    </FlowFrame>
  );
}

/** The five agents on one line, and Jordan moving along it from scene to scene. */
function Line({ scene }: { scene: Scene }) {
  return (
    <div
      className={s.line} role="img"
      aria-label={`Agents: ${FLOW_AGENTS.map((a, k) => `${a.name} ${k === scene.on ? 'working now' : k < scene.done ? 'done' : 'waiting'}`).join(', ')}`}
    >
      <span className={f.railLine}><i style={{ transform: `scaleX(${scene.done === FLOW_AGENTS.length ? 1 : scene.at / 5})` }} /></span>
      {FLOW_AGENTS.map((a, k) => {
        const A = AGENT_ICONS[a.key];
        return <span key={a.key} style={{ left: `${(k + 1) * 20}%` }} className={`${f.stop} ${k === scene.on ? f.stopOn : k < scene.done ? f.stopDone : ''}`}><A weight="bold" /></span>;
      })}
      <span className={`${s.rider} ${scene.at > 0 ? s.perched : ''}`} style={{ transform: `translateX(${scene.at * 20}%)` }}><span className={f.token}>J</span></span>
    </div>
  );
}

const Disc = ({ i: I, on = false, d }: { i: Icon; on?: boolean; d?: number }) => (
  <span className={`${s.disc} ${on ? s.discOn : ''} ${d === undefined ? '' : s.pop}`} style={d === undefined ? undefined : delay(d)}><I weight="bold" /></span>
);

function ScenePicture({ cur }: { cur: number }) {
  switch (cur) {
    case 0: return (
      <div className={`${s.x} ${s.meet}`} role="group" aria-label={`Jordan Ellis, a made-up lead. Five agents work as one crew: ${FLOW_AGENTS.map(a => a.name).join(', ')}`}>
        <span className={`${s.face} ${s.pop}`} style={delay(0.15)} aria-hidden>J</span>
        <p>Jordan Ellis<small>(801) 555-0142</small></p>
      </div>
    );
    case 1: return (
      <div className={s.x} role="img" aria-label="Jordan's call goes unanswered. A text-back lands 47 seconds later.">
        <div className={s.miss}>
          <Disc i={PhoneX} />
          <span className={s.run}><i className={s.fill} /><span className={s.runner}><b /></span></span>
          <Disc i={ChatCircle} on d={0.75} />
        </div>
        <strong className={s.huge}>47s</strong>
      </div>
    );
    case 2: return (
      <div className={s.x} role="img" aria-label="Jordan goes quiet after day 1. Follow-ups go out on days 2, 4 and 6. Jordan replies on day 7.">
        <div className={s.days}>
          <span className={s.sun} />
          {[0, 0.7, null, 1.6, null, 2.5, 3.6].map((d, i) => {
            const D = i === 0 ? Check : i === 6 ? ChatCircle : PaperPlaneTilt;
            return (
              <span key={i} className={`${s.day} ${i === 6 ? s.reply : d === null ? '' : s.sent}`}>
                {d !== null && <span className={s.pop} style={delay(i === 0 ? 0 : d)}><D weight="bold" /></span>}
                <small>{i + 1}</small>
              </span>
            );
          })}
        </div>
      </div>
    );
    case 3: return (
      <div className={s.x} role="img" aria-label="Booked on the calendar: Thursday at 9 AM">
        <div className={s.cal}>
          <span>Thu</span><strong>9am</strong>
          <span className={`${s.stamp} ${s.pop}`} style={delay(0.8)}><Check weight="bold" /></span>
        </div>
      </div>
    );
    case 4: return (
      <div className={s.x} role="img" aria-label="4 or 5 stars goes to a public Google review; 1 to 3 stars goes to private feedback to the owner. Jordan gave 5 stars, so Jordan goes to Google.">
        <div className={s.fork}>
          <span className={s.rated}>{[0, 1, 2, 3, 4].map(i => <Star key={i} className={s.pop} style={delay(2 + i * 0.09)} weight="fill" />)}</span>
          <svg className={s.split} viewBox="0 0 400 88" preserveAspectRatio="none">
            <path d="M200 0C200 52 96 34 96 88" />
            <path className={s.off} d="M200 0C200 52 304 34 304 88" />
          </svg>
          <span className={s.ball}><b /></span>
          <span className={s.out}><GoogleLogo weight="bold" />Google<small>4-5<Star weight="fill" /></small></span>
          <span className={`${s.out} ${s.outOff}`}><User weight="bold" />Owner<small>1-3<Star weight="fill" /></small></span>
        </div>
      </div>
    );
    case 5: return (
      <div className={s.x} role="group" aria-label="Jordan Ellis, (801) 555-0142: texted back in 47 seconds, replied on day 7, booked Thursday at 9 AM, gave 5 stars.">
        <div className={s.trail}>
          <p><span className={f.token} aria-hidden>J</span>Jordan Ellis<small>(801) 555-0142</small></p>
          {[
            { i: ChatCircle, v: '47s' }, { i: PaperPlaneTilt, v: 'Day 7' }, { i: CalendarBlank, v: 'Thu 9am' },
            { i: Star, v: <FiveStars full /> },
          ].map((x, k) => <span key={k} className={`${s.trace} ${s.pop}`} style={delay(0.2 + k * 0.16)}><Disc i={x.i} /><b>{x.v}</b></span>)}
        </div>
      </div>
    );
    default: return (
      <div className={s.x}>
        <div className={s.count} role="img" aria-label={cur === 6 ? '240 past customers on the old list. Texts go out to all 240.' : '31 customers reply and 9 jobs get booked'}>
          {cur === 6
            ? <strong className={s.huge}>240</strong>
            : <><span><i className={s.replied} /><strong>31</strong></span><span className={s.pop} style={delay(1)}><i className={s.booked} /><strong>9</strong></span></>}
        </div>
        <div className={s.crowd} role="img" aria-label="Old customer list: one mark per customer, 240 in all. Circle: texted. Square: replied (22). Diamond: replied and booked (9). 31 replied in all.">
          {DOTS.map((x, i) => (
            <i
              key={i} style={delay(cur === 6 ? x.out : x.back)} data-booked={cur === LAST && x.kind === 'booked' ? '' : undefined}
              className={cur === 6 ? s.texted : x.kind === 'sent' ? s.quiet : `${s[x.kind]} ${s.wake}`}
            />
          ))}
        </div>
      </div>
    );
  }
}

/** The nine bookings leave the list and land on the board, one step each. */
function Flight({ stage }: { stage: RefObject<HTMLElement | null> }) {
  const sky = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = stage.current;
    const layer = sky.current;
    if (!root || !layer || !canMove()) return;
    const from = [...root.querySelectorAll('[data-booked]')];
    const to = [...root.querySelectorAll('[data-step]')].slice(1);
    const zero = layer.getBoundingClientRect();
    const mid = (el: Element) => { const b = el.getBoundingClientRect(); return { x: b.left + b.width / 2 - zero.left, y: b.top - zero.top, h: b.height }; };
    const birds = from.slice(0, to.length).map((el, i) => {
      const a = mid(el);
      const b = mid(to[i]);
      const bird = layer.appendChild(document.createElement('i'));
      const at = (x: number, y: number, size: number) => `translate(${x}px, ${y}px) rotate(45deg) scale(${size})`;
      return bird.animate([
        { transform: at(a.x, a.y + a.h / 2, 1), opacity: 1, easing: 'cubic-bezier(.4, 0, .6, 1)' },
        { transform: at((a.x + b.x) / 2, Math.min(a.y, b.y) - 24, 1.5), opacity: 1, easing: 'cubic-bezier(.4, 0, .8, 1)' },
        { transform: at(b.x, b.y, 1), opacity: 1 },
      ], { duration: FLY_TIME * 1000, delay: (FLY_AT + i * FLY_GAP) * 1000 });
    });
    return () => { birds.forEach(b => b.cancel()); layer.replaceChildren(); };
  }, [stage]);
  return <div ref={sky} className={s.sky} aria-hidden />;
}

/** How the thread was fitted: bubbles before `first` were pushed up by `push` px. */
type Fit = { first: number; push: number };
const ALL: Fit = { first: 0, push: 0 };

/** Open a thread on its newest bubbles with none cut at the top: the oldest one
 *  that fits is pushed down until the one before it is fully out of view. The
 *  rest is a scroll away. */
function fitThread(box: HTMLElement, list: HTMLElement): Fit {
  const kids = [...list.children] as HTMLElement[];
  kids.forEach(k => { k.style.marginTop = ''; });
  if (kids.length === 0 || list.offsetHeight <= box.clientHeight) return ALL;
  const top = list.offsetHeight - box.clientHeight;
  const first = kids.findIndex(k => k.offsetTop >= top);
  // The newest bubble alone is taller than the phone: start reading at its top.
  if (first < 0) { box.scrollTop = kids[kids.length - 1].offsetTop; return ALL; }
  const before = kids[first - 1];
  const cut = before ? before.offsetTop + before.offsetHeight - top : 0;
  const push = cut > 0 ? cut + 1 : 0;
  if (push) kids[first].style.marginTop = `${parseFloat(getComputedStyle(kids[first]).marginTop) + push}px`;
  // Not simply "as far as it goes": while the thread slides in, that is further.
  box.scrollTop = list.offsetHeight - box.clientHeight;
  return { first, push };
}

/** Play this scene's new bubbles as a real conversation: typing, then the text
 *  lands and pushes the thread up. The thread is already laid out as it ends, so
 *  this only slides it, and stopping early leaves the finished thread. */
function playThread(list: HTMLElement, dots: HTMLElement, { first, push }: Fit): Animation[] {
  const kids = [...list.children] as HTMLElement[];
  const fresh = kids.filter(k => k.dataset.at);
  if (fresh.length === 0) return [];
  const end = kids[kids.length - 1];
  // The space that pushes a half-shown bubble off the top only opens with the last text.
  const off = kids.slice(0, first);
  const below = (k: HTMLElement) => end.offsetTop + end.offsetHeight - k.offsetTop - k.offsetHeight - (off.includes(k) ? push : 0);
  const TYPE = 0.65;
  const PUSH = 0.32;
  const total = Number(fresh[fresh.length - 1].dataset.at) + PUSH;
  const older = kids[kids.indexOf(fresh[0]) - 1];
  let y = older ? below(older) : below(fresh[0]);
  const slide: Keyframe[] = [];
  const typing: Keyframe[] = [];
  // Two quick texts can overlap; a keyframe never comes before the last one.
  const key = (frames: Keyframe[], at: number, frame: Keyframe) => {
    const last = frames[frames.length - 1]?.offset ?? 0;
    frames.push({ ...frame, offset: Math.min(1, Math.max(last, at / total)) });
  };
  key(slide, 0, { transform: `translateY(${y}px)` });
  key(typing, 0, { opacity: 0 });
  for (const k of fresh) {
    const at = Number(k.dataset.at);
    const to = below(k);
    if (k.dataset.who === 'b') {
      key(typing, at - TYPE, { opacity: 0 }); key(typing, at - TYPE + 0.12, { opacity: 1 });
      key(typing, at - 0.02, { opacity: 1 }); key(typing, at, { opacity: 0 });
      if (older || k !== fresh[0]) {
        key(slide, at - TYPE, { transform: `translateY(${y}px)`, easing: EASE });
        y = Math.max(to, y - 46);
        key(slide, at - TYPE + 0.2, { transform: `translateY(${y}px)` });
      }
    }
    key(slide, at, { transform: `translateY(${y}px)`, easing: EASE });
    y = to;
    key(slide, at + PUSH, { transform: `translateY(${y}px)` });
  }
  key(typing, total, { opacity: 0 });
  return [
    list.animate(slide, { duration: total * 1000 }),
    dots.animate(typing, { duration: total * 1000 }),
    ...(push ? off : []).map(k => k.animate([{ translate: `0 ${push}px` }, { translate: `0 ${push}px`, offset: 1 - PUSH / total, easing: EASE }, { translate: '0 0' }], { duration: total * 1000 })),
    ...fresh.map(k => k.animate([{ opacity: 0, transform: 'scale(.7)' }, { opacity: 1, offset: 0.4 }, { opacity: 1, transform: 'none' }],
      { duration: 380, delay: Number(k.dataset.at) * 1000, easing: SPRING, fill: 'backwards' })),
  ];
}

function PhoneScreen({ cur, forward }: { cur: number; forward: boolean }) {
  const { thread } = SCENES[cur];
  const box = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const dots = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const [b, l, d] = [box.current, list.current, dots.current];
    if (!b || !l || !d) return;
    const fit = fitThread(b, l);
    const playing = forward && canMove() ? playThread(l, d, fit) : [];
    const watch = new ResizeObserver(() => fitThread(b, l));
    watch.observe(b);
    return () => { watch.disconnect(); playing.forEach(p => p.cancel()); };
  }, [cur, forward]);
  return (
    <div className={s.phone}>
      <span className={s.wire} key={cur} aria-hidden><i /></span>
      <Phone label="Customer's phone" avatar={<span className={f.avatar} aria-hidden><Bug weight="bold" /></span>} name="Bramblecrest" big={cur === 0}>
        {cur === 0 ? (
          <div className={s.calling}><span role="img" aria-label="Incoming call from Jordan Ellis, (801) 555-0142, a made-up lead"><PhoneIcon weight="bold" /></span></div>
        ) : thread && (
          <div className={s.threadBox}>
            <div ref={box} className={s.thread} role="log" aria-label="Text messages" tabIndex={0}>
              <div ref={list} className={s.list}>
                {BUBBLES.map((b, i) => b.t === thread && b.from <= cur && (
                  <div
                    key={i} data-who={b.who} data-at={b.from === cur ? b.d : undefined}
                    className={`${s.msg} ${b.who === 'b' ? s.b : s.c} ${b.gap ? s.gap : ''}`}
                  >
                    {b.day && <small aria-label={`Day ${b.day}`}><CalendarBlank weight="bold" aria-hidden />{b.day}</small>}
                    <div className={`${f.bub} ${b.who === 'c' ? f.mine : ''}`}>
                      {b.text}
                      {b.stars && <div className={s.stars} role="img" aria-label={b.stars === 'five' ? '5 stars' : 'Tap a star to rate'}><FiveStars full={b.stars === 'five'} /></div>}
                      {b.link && <span className={s.link}><Star weight="fill" aria-hidden />{b.link}</span>}
                    </div>
                  </div>
                ))}
              </div>
            </div>
            <span ref={dots} className={`${f.typing} ${s.typing}`} aria-hidden><i /><i /><i /></span>
          </div>
        )}
      </Phone>
    </div>
  );
}

/** The board is a different size in some scenes. It slides from where it was, and
 *  opens like a window when it grows: its numbers keep their shape throughout. */
function useGlide(board: RefObject<HTMLElement | null>, scene: number) {
  const was = useRef<{ window: string; box: DOMRect } | null>(null);
  useLayoutEffect(() => {
    if (!board.current) return;
    const sheet = board.current.children[0];
    const now = { window: `${window.innerWidth} ${window.innerHeight}`, box: sheet.getBoundingClientRect() };
    const last = was.current;
    was.current = now;
    if (!last || last.window !== now.window || !canMove()) return;
    const w = now.box.width - last.box.width;
    const h = now.box.height - last.box.height;
    if (Math.abs(w) < 1 && Math.abs(h) < 1) return;
    const slide = board.current.animate([
      {
        transform: `translate(${last.box.left - now.box.left}px, ${last.box.top - now.box.top}px)`,
        clipPath: `inset(0 ${Math.max(0, w)}px ${Math.max(0, h)}px 0 round 28px)`,
      },
      { transform: 'none', clipPath: 'inset(0 0 0 0 round 28px)' },
    ], { duration: 550, easing: EASE });
    return () => slide.cancel();
  }, [board, scene]);
}

/** The owner's side: the same light cards as the real dashboard. Its numbers are
 *  this scene's true ones from the first frame; motion only points at them. */
function Scoreboard({ cur, scene, before, forward }: { cur: number; scene: Scene; before: Board; forward: boolean }) {
  const { d } = scene;
  const board = useRef<HTMLElement>(null);
  useGlide(board, cur);
  const hit = (k: keyof Board) => (forward && before[k] !== d[k] ? s.hit : '');
  const stats: Array<{ k: keyof Board; n: string; v: string; say: string }> = [
    { k: 'leads', n: 'Leads', v: String(d.leads), say: `New leads: ${d.leads}` },
    { k: 'resp', n: 'Response', v: d.resp === null ? '-' : `${d.resp}s`, say: d.resp === null ? 'Response time: none yet' : `Response time: ${d.resp} seconds` },
    { k: 'booked', n: 'Booked', v: String(d.booked), say: `Jobs booked: ${d.booked}` },
    { k: 'revs', n: 'Reviews', v: String(d.revs), say: `Reviews: ${d.revs}${d.revs ? ', 5 stars' : ''}` },
  ];
  return (
    <section ref={board} className={s.board} aria-label="Dashboard numbers" data-board>
      <span className={s.sheet} aria-hidden />
      <span key={`w${cur}`} className={s.wire} aria-hidden><i /></span>
      <div key={`r${cur}`} role="group" aria-label={`Revenue booked: ${money(d.rev)}`} className={`${s.rev} ${hit('rev')}`}>
        <span aria-hidden>Revenue</span>
        <strong aria-hidden>{money(d.rev)}</strong>
        <Stairs slots={10} filled={d.booked} grown={forward ? before.booked : d.booked} delay={d.booked > 1 ? FLY_AT + FLY_TIME : 0.9} gap={FLY_GAP} />
      </div>
      <div className={s.stats}>
        {stats.map(t => (
          <div key={`${t.k}${cur}`} role="group" aria-label={t.say} className={hit(t.k)}>
            <strong aria-hidden>{t.v}</strong>
            <span aria-hidden>{t.n}</span>
          </div>
        ))}
      </div>
    </section>
  );
}
