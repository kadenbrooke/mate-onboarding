'use client';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent, type RefObject } from 'react';
import {
  Bug, CalendarBlank, CaretLeft, ChatCircle, Check, GoogleLogo, PaperPlaneTilt, Phone as PhoneIcon,
  PhoneX, Star, User, UserPlus, type Icon,
} from '@phosphor-icons/react';
import { useHydrated } from '@/lib/useHydrated';
import { FLOW_AGENTS, FLOW_AGENT_NAMES as NAME, FLOW_PRODUCT_NAME } from '@/lib/demo-flow/names';
import { flowHref, type FlowStepKey } from '@/lib/demo-flow/steps';
import { AGENT_ICONS, FlowFrame, nameSize, OnwardButton } from './FlowChrome';
import { markEntry, resumeOnArrival } from '@/lib/demo-flow/store';
import { arrive, canMove, EASE, handOff, SPRING, takeReplay, useLanded, useSettle } from './motion';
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

type Board = { leads: number; resp: number | null; booked: number; rev: number; revs: number; refs: number };
type Scene = {
  title: string; say: string; d: Board;
  /** Agents finished, and the one at work (index into FLOW_AGENTS). */
  done: number; on: number;
  /** Where Jordan stands on the line: 0 is before the first agent. */
  at: number; thread: 'j' | 'd' | null;
  /** When the scene's cause lands, in seconds. The board keeps what it said until then. */
  land?: number;
  /** The same for the referral, which comes after the review. */
  referred?: number;
  /** The title is what comes of it, so it lands then too. */
  outcome?: boolean;
};

// The nine bookings leave the list one after the other and come down on the board
// together: one landing, so the steps and the total change at the same moment.
const FLY_AT = 1.8;
const FLY_GAP = 0.06;
const FLOWN = 2.8;
// Nobody is sent to Google by a link: Jordan is asked, goes there and says so ("Done!",
// at 5.2). Only then is there a review to count.
const REVIEWED = 5.85;
// The second job starts once the review is counted: one more text, and time to read it
// before Jordan answers (at 9.8).
const REFERRED = 10.45;

const SCENES: Scene[] = [
  { title: 'Jordan Ellis', done: 0, on: -1, at: 0, thread: null,
    say: `A demo of ${FLOW_PRODUCT_NAME}. Follow one made-up lead, Jordan Ellis, through Bramblecrest Pest Control, a made-up Utah pest-control company. Tap, swipe or use the arrow keys to move.`,
    d: { leads: 0, resp: null, booked: 0, rev: 0, revs: 0, refs: 0 } },
  { title: NAME.first_responder, done: 0, on: 0, at: 1, thread: 'j', land: 1.05,
    say: `${NAME.first_responder}: Jordan calls and nobody answers. A text goes back in 47 seconds and asks about the job: ants in a house in Lehi.`,
    d: { leads: 1, resp: 47, booked: 0, rev: 0, revs: 0, refs: 0 } },
  { title: NAME.cultivator, done: 1, on: 1, at: 2, thread: 'j',
    say: `${NAME.cultivator}: Jordan goes quiet. More texts go out on days 2, 4 and 6. Jordan replies on day 7.`,
    d: { leads: 1, resp: 47, booked: 0, rev: 0, revs: 0, refs: 0 } },
  { title: 'Booked', done: 1, on: 1, at: 2, thread: 'j', land: 1.15, outcome: true,
    say: 'Jordan is booked for Thursday at 9 AM. The job lands on the calendar and $349 lands on the dashboard.',
    d: { leads: 1, resp: 47, booked: 1, rev: 349, revs: 0, refs: 0 } },
  { title: NAME.reputation_builder, done: 2, on: 2, at: 3, thread: 'j', land: REVIEWED, referred: REFERRED,
    say: `${NAME.reputation_builder}: after the job, a text asks Jordan for a rating. 4 or 5 stars gets a text asking for a Google review. 1 to 3 stars goes to private feedback for the owner. Jordan gives 5 stars, finds the business on Google and leaves a review. Then a separate text asks if Jordan knows anyone else who needs pest control. Jordan refers a neighbor, Riley, also made up.`,
    d: { leads: 1, resp: 47, booked: 1, rev: 349, revs: 1, refs: 1 } },
  { title: NAME.command_center, done: 3, on: 3, at: 4, thread: null,
    say: `${NAME.command_center}: the whole trail in one place. 1 lead, 47-second response, 1 job booked, $349 revenue, one 5-star review and 1 referral, all from Jordan Ellis, (801) 555-0142.`,
    d: { leads: 1, resp: 47, booked: 1, rev: 349, revs: 1, refs: 1 } },
  { title: NAME.reactivator, done: 4, on: 4, at: 4, thread: 'd',
    say: `${NAME.reactivator}: texts go out to an old customer list, 240 past customers who have not booked in over a year.`,
    d: { leads: 1, resp: 47, booked: 1, rev: 349, revs: 1, refs: 1 } },
  { title: NAME.reactivator, done: 4, on: 4, at: 4, thread: 'd', land: FLOWN,
    say: `${NAME.reactivator}: 31 past customers reply and 9 book. Booked jobs rise to 10 and revenue rises to $3,490.`,
    d: { leads: 1, resp: 47, booked: 10, rev: 3490, revs: 1, refs: 1 } },
];
const LAST = SCENES.length - 1;

const FiveStars = ({ full = false }: { full?: boolean }) => (
  <>{[0, 1, 2, 3, 4].map(i => <Star key={i} weight={full ? 'fill' : 'regular'} aria-hidden />)}</>
);

/** `d` is when it lands, in seconds after the scene opens. */
type Bubble = { t: 'j' | 'd'; from: number; who: 'b' | 'c'; d: number; gap?: boolean; day?: number; text?: string; stars?: 'ask' | 'five' };
const BUBBLES: Bubble[] = [
  { t: 'j', from: 1, who: 'b', d: 0.7, text: "Hi, this is Bramblecrest Pest Control. Sorry we missed your call! What's bugging you?" },
  { t: 'j', from: 1, who: 'c', d: 1.7, text: 'Ants. All over the kitchen.' },
  { t: 'j', from: 1, who: 'b', d: 2.9, text: 'Ugh, sorry! House or apartment?' },
  { t: 'j', from: 1, who: 'c', d: 4.0, text: 'House in Lehi.' },
  { t: 'j', from: 1, who: 'b', d: 5.1, text: 'Got it. Thu 9am or Fri 1pm?' },
  { t: 'j', from: 2, who: 'b', d: 0.7, gap: true, day: 2, text: 'Still seeing ants? Thu 9am is open.' },
  { t: 'j', from: 2, who: 'b', d: 1.6, gap: true, day: 4, text: 'Most ant jobs take one visit.' },
  { t: 'j', from: 2, who: 'b', d: 2.5, gap: true, day: 6, text: 'Last check-in. Reply YES to book.' },
  { t: 'j', from: 2, who: 'c', d: 3.6, gap: true, day: 7, text: 'Crazy week! Is Thu still open?' },
  { t: 'j', from: 3, who: 'b', d: 0.8, text: "It is! You're booked: Thu 9:00 AM. Your tech is Sam." },
  { t: 'j', from: 3, who: 'c', d: 1.8, text: 'Perfect, thank you!' },
  { t: 'j', from: 3, who: 'b', d: 2.8, text: "We'll text when Sam is on the way." },
  { t: 'j', from: 4, who: 'b', d: 0.8, gap: true, text: 'Hope the ants are gone, Jordan! How did Sam do?', stars: 'ask' },
  { t: 'j', from: 4, who: 'c', d: 2.0, stars: 'five' },
  { t: 'j', from: 4, who: 'b', d: 3.4, text: 'Thank you! Could you find us on Google and leave a review?' },
  { t: 'j', from: 4, who: 'c', d: 5.2, gap: true, text: 'Done!' },
  { t: 'j', from: 4, who: 'b', d: 7.2, gap: true, text: 'One more thing: know anyone else who needs pest control? Send them our way!' },
  { t: 'j', from: 4, who: 'c', d: 9.8, text: 'My neighbor Riley has ants too. Just passed along your number!' },
  { t: 'd', from: 6, who: 'b', d: 0.7, text: "Hi Dana, it's Bramblecrest Pest Control. It's been 14 months, and spiders move in for winter. Want a visit?" },
  { t: 'd', from: 7, who: 'c', d: 0.6, text: 'Yes please! Is Tuesday open?' },
  { t: 'd', from: 7, who: 'b', d: 1.7, text: "You're booked: Tue 10:00 AM." },
];

/** When everything a scene has to tell has been seen: its last text, its count, or its landing. */
const endOf = (cur: number) => Math.max(cur === 0 ? 2 : cur === LAST - 1 ? SENT_AT : SCENES[cur].land ?? 0, SCENES[cur].referred ?? 0, ...BUBBLES.filter(b => b.from === cur).map(b => b.d));

/** When the texts have all gone out, and in the next scene the replies and then the
 *  bookings are all in: their count shows then. */
const SENT_AT = 1.4;
const REPLIED_AT = 0.8;
const BOOKED_AT = 1.4;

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
    return { kind, out: 0.15 + q * 0.0045, back: i < 0 ? 0 : i < 9 ? BOOKED_AT - 0.5 + i * 0.04 : 0.1 + (i - 9) * 0.02 };
  });
})();
const delay = (d: number) => ({ '--d': `${d.toFixed(2)}s` }) as CSSProperties;
const money = (n: number) => `$${n.toLocaleString('en-US')}`;

function sceneFromHash(): number {
  const n = parseInt(window.location.hash.slice(1), 10);
  return n >= 1 && n <= SCENES.length ? n - 1 : 0;
}

export function Story({ onCall }: {
  /** Set when the call step shows the story itself: how to get back to it. */
  onCall?: (back: boolean) => void;
} = {}) {
  // The scene lives in the URL hash, which the server never sees.
  return useHydrated() ? <StoryPlayer onCall={onCall} /> : <FlowFrame step="story"><main className={f.body} /></FlowFrame>;
}

function StoryPlayer({ onCall }: { onCall?: (back: boolean) => void }) {
  // A scene plays when it is reached going forward. Any other way it is shown as it ended.
  const [{ cur, moving }, setAt] = useState(() => { const at = sceneFromHash(); return { cur: at, moving: at === 0 }; });
  const settle = useCallback(() => setAt(a => (a.moving ? { cur: a.cur, moving: false } : a)), []);
  useSettle(settle);
  // The closing screen is loaded with this page. It opens right here when the rest
  // of the demo can't be loaded, and at the end of a Replay.
  const [closing, setClosing] = useState(false);
  const showEnd = useCallback(() => setClosing(true), []);
  /** The agent being replayed: its scenes lead back to the closing screen. */
  const [replaying, setReplaying] = useState<number | null>(null);
  const { push, cancel, checking: leaving, offline } = useCheckedPush();
  const scene = SCENES[cur];
  const again = replaying !== null && scene.on === replaying;

  // Coming back from the dashboard (#8), the router writes the address only once
  // this page has rendered, so the first read above is too early.
  useLayoutEffect(() => {
    const at = sceneFromHash();
    const asked = takeReplay();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one read of the address, before the first paint
    setAt({ cur: at, moving: at === 0 || asked });
    if (asked) setReplaying(SCENES[at].on);
  }, []);

  const stage = useRef<HTMLElement>(null);
  // The conversation can be scrolled, so it can have the focus, and some scenes
  // have none. The focus then goes to the scene, not to the top of the page.
  const focusInside = useRef(false);
  useLayoutEffect(() => {
    if (focusInside.current && !stage.current?.contains(document.activeElement)) stage.current?.focus({ preventScroll: true });
    focusInside.current = false;
  }, [cur]);

  const go = useCallback((i: number) => {
    const to = Math.max(0, Math.min(LAST, i));
    if (to === cur) return;
    focusInside.current = !!stage.current?.contains(document.activeElement);
    cancel(); // moving inside the story means staying in it
    setAt({ cur: to, moving: to > cur });
    // Leaving the replayed agent's scenes, whichever way, ends the replay.
    setReplaying(r => (r === SCENES[to].on ? r : null));
    markEntry(`#${to + 1}`);
  }, [cur, cancel]);

  // Only the Back button returns to this prospect's call; the step marker starts over.
  const leave = useCallback(async (key: FlowStepKey, isBack = false) => {
    if (key === 'story') { setClosing(false); go(0); return; }
    if (key === 'call' && onCall) { onCall(isBack); return; }
    resumeOnArrival(isBack);
    // The dashboard picks up the story's last board, so only the last scene hands it
    // over, and only once it says what is handed over.
    if (key === 'dashboard' && cur === LAST) settle();
    const board = key === 'dashboard' && cur === LAST ? stage.current?.querySelector('[data-board]') : null;
    handOff(board ?? null, SCENES[LAST].d.rev, SCENES[LAST - 1].d.rev);
    const left = await push(flowHref(key), key === 'call' || closing ? undefined : showEnd);
    if (!left) resumeOnArrival(false);
  }, [push, cur, go, settle, onCall, closing, showEnd]);

  // A Replay ends where it was asked for.
  const endReplay = useCallback(() => {
    setReplaying(null);
    setAt({ cur: LAST, moving: false });
    markEntry(`#${LAST + 1}`);
    setClosing(true);
  }, []);
  const closes = again && SCENES[cur + 1]?.on !== replaying;
  const next = useCallback(() => { if (closes) endReplay(); else if (cur < LAST) go(cur + 1); else void leave('dashboard'); }, [cur, closes, endReplay, go, leave]);
  const back = useCallback(() => { if (again) endReplay(); else if (cur > 0) go(cur - 1); else void leave('call', true); }, [cur, again, endReplay, go, leave]);

  useEffect(() => {
    if (closing) return;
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
  }, [next, back, go, closing]);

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
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.3) { swiped.current = true; if (dx < 0) onward(); else if (cur > 0) back(); }
  };
  const onward = () => { if (cur < LAST || closes) next(); };
  const onTap = () => { if (swiped.current) swiped.current = false; else onward(); };

  // Read out after it is seen: the board at the landing, the rest when the scene is over.
  const playing = moving && canMove();
  const landed = useLanded(`board ${cur}`, scene.land ?? 0, playing);
  const referred = useLanded(`referral ${cur}`, scene.referred ?? 0, playing);
  const told = useLanded(`scene ${cur}`, endOf(cur), playing);

  const replay = (n: number) => {
    takeReplay();
    setClosing(false);
    setReplaying(SCENES[n - 1].on);
    setAt({ cur: n - 1, moving: true });
    markEntry(`#${n}`);
  };
  if (closing) return <YourTurn onBack={() => setClosing(false)} onLeave={leave} onReplay={replay} offline={offline} />;

  return (
    <FlowFrame
      step="story" onLeave={leave} offline={offline}
      bar={<>
        <button type="button" className={`${f.btn} ${f.ghost} ${f.round}`} onClick={back} aria-label={again ? 'Back to your turn' : cur === 0 ? 'Back to your call' : 'Previous scene'}><CaretLeft weight="bold" aria-hidden /></button>
        {/* On a phone the marks only show the place: too close together to be buttons. */}
        <span className={s.place} aria-hidden data-place>
          {SCENES.map((_, i) => <i key={i} className={i === cur ? s.sceneOn : i < cur ? s.sceneDone : undefined} />)}
        </span>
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
        <OnwardButton label={closes ? 'Next: your turn' : cur === LAST ? 'Next: the dashboard' : 'Next scene'} onClick={next} checking={leaving}>Next</OnwardButton>
      </>}
    >
      {/* Tapping the stage is a shortcut; the buttons and keys do the same job. */}
      <main ref={stage} tabIndex={-1} className={s.stage} onPointerDown={onDown} onPointerUp={onUp} onClick={onTap} data-scene={cur + 1} data-still={moving ? undefined : ''}>
        <section className={s.panel}>
          <Line scene={scene} />
          <Title key={`t${cur}`} cur={cur} landed={landed} />
          <div className={s.picture} aria-hidden={!told}><ScenePicture key={cur} cur={cur} /></div>
        </section>
        {cur !== 5 && <PhoneScreen cur={cur} moving={moving} told={told} />}
        <Scoreboard cur={cur} moving={moving} landed={landed} referred={referred} />
        {cur === LAST && moving && <Flight stage={stage} />}
      </main>
      <p className={f.sr} aria-live="polite">Scene {cur + 1} of {SCENES.length}. {told && <span>{scene.say}</span>}</p>
    </FlowFrame>
  );
}

/** A title that names the outcome comes with it; the last one stays up until then. */
function Title({ cur, landed }: { cur: number; landed: boolean }) {
  const { title, land, outcome } = SCENES[cur];
  const early = outcome ? SCENES[cur - 1].title : null;
  return (
    <h1 className={`${f.h1} ${s.title} ${early ? s.late : ''}`} style={{ ...nameSize(title), ...(early ? delay(land!) : null) }}>
      <span aria-hidden={early !== null && !landed}>{title}</span>
      {early && <span className={s.was} style={nameSize(early)} aria-hidden={landed}>{early}</span>}
    </h1>
  );
}

/** The five agents on one line, and Jordan moving along it from scene to scene. */
function Line({ scene }: { scene: Scene }) {
  return (
    <div
      className={s.line} role="img"
      aria-label={`Agents: ${FLOW_AGENTS.map((a, k) => `${a.name}: ${k === scene.on ? 'working now' : k < scene.done ? 'done' : 'waiting'}`).join(', ')}`}
    >
      <span className={f.railLine}><i style={{ transform: `scaleX(${scene.on === FLOW_AGENTS.length - 1 ? 1 : scene.at / 5})` }} /></span>
      {FLOW_AGENTS.map((a, k) => {
        const A = AGENT_ICONS[a.key];
        return <span key={a.key} style={{ left: `${(k + 1) * 20}%` }} className={`${f.stop} ${k === scene.on ? f.stopOn : k < scene.done ? f.stopDone : ''}`}><A weight="bold" /></span>;
      })}
      {/* On his agent's shoulder: the far one when the next agent is the busy one. */}
      <span className={`${s.rider} ${scene.at > 0 ? s.perched : ''} ${scene.on >= scene.at ? s.clear : ''}`} style={{ transform: `translateX(${scene.at * 20}%)` }}><span className={f.token}>J</span></span>
    </div>
  );
}

const Disc = ({ i: I, on = false, d }: { i: Icon; on?: boolean; d?: number }) => (
  <span className={`${s.disc} ${on ? s.discOn : ''} ${d === undefined ? '' : s.pop}`} style={d === undefined ? undefined : delay(d)}><I weight="bold" /></span>
);

function ScenePicture({ cur }: { cur: number }) {
  switch (cur) {
    case 0: return (
      <div className={`${s.x} ${s.meet}`} role="group" aria-label={`Jordan Ellis, a made-up lead. Five agents, one crew: ${FLOW_AGENTS.map(a => a.name).join(', ')}`}>
        <span className={`${s.face} ${s.pop}`} style={delay(0)} aria-hidden>J</span>
        <p>(801) 555-0142</p>
      </div>
    );
    case 1: return (
      <div className={s.x} role="img" aria-label="Jordan's call goes unanswered. A text-back lands 47 seconds later.">
        <div className={s.miss}>
          <Disc i={PhoneX} />
          <span className={s.run}><i className={s.fill} /><span className={s.runner}><b /></span></span>
          <Disc i={ChatCircle} on d={0.75} />
        </div>
        <strong className={`${s.huge} ${s.pop}`} style={delay(0.8)}>47s</strong>
      </div>
    );
    case 2: return (
      <div className={s.x} role="img" aria-label="Jordan goes quiet after day 1. Follow-ups go out on days 2, 4 and 6. Jordan replies on day 7.">
        <div className={s.week}>
          <b>Day</b>
          <div className={s.days}>
            {/* Every day starts blank. It is marked when its text lands on the phone. */}
            {[0, 0.7, null, 1.6, null, 2.5, 3.6].map((d, i) => {
              const D = i === 0 ? Check : i === 6 ? ChatCircle : PaperPlaneTilt;
              return (
                <span key={i} className={s.day}>
                  {i + 1}
                  {d !== null && <span className={`${s.mark} ${i === 6 ? s.reply : ''} ${i === 0 ? '' : s.pop}`} style={delay(d)}>{i + 1}<D weight="bold" /></span>}
                </span>
              );
            })}
            <span className={s.sun} />
          </div>
        </div>
      </div>
    );
    case 3: return (
      <div className={s.x} role="img" aria-label="Booked on the calendar: Thursday at 9 AM">
        <div className={s.cal}>
          <span>Thu</span><strong>9am</strong>
          <span className={`${s.stamp} ${s.pop}`} style={delay(0.95)}><Check weight="bold" /></span>
        </div>
      </div>
    );
    case 4: return (
      <div className={s.x} role="img" aria-label="4 or 5 stars: asked for a public Google review, then for a referral. 1 to 3 stars: private feedback to the owner. Jordan gave 5 stars, left a review on Google and referred a neighbor.">
        <div className={s.fork}>
          <span className={s.rated}>{[0, 1, 2, 3, 4].map(i => <Star key={i} className={s.pop} style={delay(2 + i * 0.09)} weight="fill" />)}</span>
          <svg className={s.split} viewBox="0 0 400 88" preserveAspectRatio="none">
            <path className={s.off} d="M200 0C200 52 335 34 335 88" />
            <path className={s.off} d="M200 0V88" />
            <path className={s.off} d="M200 0C200 52 65 34 65 88" />
            <path className={s.took} d="M200 0C200 52 65 34 65 88" />
            <path className={`${s.took} ${s.tookNext}`} d="M200 0V88" />
          </svg>
          <span className={s.ball}><b /></span>
          {/* The stars pick the way. Google lights only once the review is there, and the
              referral only once Jordan has sent someone. */}
          <span className={`${s.out} ${s.outOn}`}><GoogleLogo weight="bold" />Google<small>4-5<Star weight="fill" /></small></span>
          <span className={`${s.out} ${s.outOn} ${s.outNext}`}><UserPlus weight="bold" />Referral<small>4-5<Star weight="fill" /></small></span>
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
        <div className={s.count} role="img" aria-label={cur === 6 ? '240 past customers on the old list. Texts go out to all 240.' : 'Of the 240 texted, 31 replied and 9 booked.'}>
          <span className={cur === LAST ? undefined : s.pop} style={cur === LAST ? undefined : delay(SENT_AT)}><strong>240</strong><small><i className={s.texted} />texted</small></span>
          {cur === LAST && <>
            <span className={s.pop} style={delay(REPLIED_AT)}><strong>31</strong><small><i className={s.replied} />replied</small></span>
            <span className={s.pop} style={delay(BOOKED_AT)}><strong>9</strong><small><i className={s.booked} />booked</small></span>
          </>}
        </div>
        <div
          className={s.crowd} role="img"
          aria-label={cur === 6
            ? 'Old customer list: one mark per customer, 240 in all, each one texted.'
            : 'The same 240 customers. Circle: texted. Square: replied (22). Diamond: replied and booked (9). 31 replied in all.'}
        >
          {DOTS.map((x, i) => (
            <i
              key={i} style={delay(cur === 6 ? x.out : x.back)} data-booked={cur === LAST && x.kind === 'booked' ? '' : undefined}
              className={cur === 6 ? `${s.texted} ${s.send}` : x.kind === 'sent' ? s.quiet : `${s[x.kind]} ${s.wake}`}
            />
          ))}
        </div>
      </div>
    );
  }
}

/** The nine bookings leave the list and land on the board, one step each. Both
 *  ends are measured where they rest: nothing slides the list or the steps. */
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
        { transform: at((a.x + b.x) / 2, (a.y + a.h / 2 + Math.min(a.y, b.y)) / 2 - 12, 1.5), opacity: 1, easing: 'cubic-bezier(.4, 0, .8, 1)' },
        { transform: at(b.x, b.y + b.h - 3, 1), opacity: 1 },
      ], { duration: (FLOWN - FLY_AT - i * FLY_GAP) * 1000, delay: (FLY_AT + i * FLY_GAP) * 1000 });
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
  // An empty chat has the dots from its first frame.
  key(typing, 0, { opacity: older ? 0 : 1 });
  for (const k of fresh) {
    const at = Number(k.dataset.at);
    const to = below(k);
    if (k.dataset.who === 'b') {
      if (older || k !== fresh[0]) { key(typing, at - TYPE, { opacity: 0 }); key(typing, at - TYPE + 0.12, { opacity: 1 }); }
      key(typing, at + 0.04, { opacity: 1 }); key(typing, at + 0.08, { opacity: 0 });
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

function PhoneScreen({ cur, moving, told }: { cur: number; moving: boolean; told: boolean }) {
  const { thread } = SCENES[cur];
  const box = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const dots = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const [b, l, d] = [box.current, list.current, dots.current];
    if (!b || !l || !d) return;
    const fit = fitThread(b, l);
    const playing = moving && canMove() ? playThread(l, d, fit) : [];
    const watch = new ResizeObserver(() => fitThread(b, l));
    watch.observe(b);
    return () => { watch.disconnect(); playing.forEach(p => p.cancel()); };
  }, [cur, moving]);
  return (
    <div className={s.phone} data-below>
      {/* The call, and each text the agents send, goes to the phone. The last scene is a reply. */}
      <span className={s.wire} key={cur} aria-hidden>{cur !== LAST && <i />}</span>
      <Phone label="Customer's phone" avatar={<span className={f.avatar} aria-hidden><Bug weight="bold" /></span>} name="Bramblecrest">
        {cur === 0 ? (
          <div className={s.calling} role="img" aria-hidden={!told} aria-label="Jordan Ellis, (801) 555-0142, a made-up lead, calls Bramblecrest. It rings and nobody answers.">
            <span className={s.ringing}><PhoneIcon weight="bold" /></span>
            <span className={s.missed}><PhoneX weight="bold" /></span>
            <b>Missed call</b>
          </div>
        ) : thread && (
          <div className={s.threadBox}>
            <div ref={box} className={s.thread} role="log" aria-live="off" aria-label="Text messages" tabIndex={0}>
              {/* What lands is read out once, by the scene's own line. */}
              <div ref={list} className={s.list}>
                {BUBBLES.map((b, i) => b.t === thread && b.from <= cur && (
                  <div
                    key={i} aria-hidden={b.from === cur && !told} data-who={b.who} data-at={b.from === cur ? b.d : undefined}
                    className={`${s.msg} ${b.who === 'b' ? s.b : s.c} ${b.gap ? s.gap : ''} ${b.day ? s.dated : ''}`}
                  >
                    {b.day && <small aria-label={`Day ${b.day}`}><CalendarBlank weight="bold" aria-hidden />{b.day}</small>}
                    <div className={`${f.bub} ${b.who === 'c' ? f.mine : ''}`}>
                      {b.text}
                      {b.stars && <div className={s.stars} role="img" aria-label={b.stars === 'five' ? '5 stars' : 'Tap a star to rate'}><FiveStars full={b.stars === 'five'} /></div>}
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

/** The board changes place and size from scene to scene, and travels there with its
 *  numbers on. Between the phone's strip and its full size it is simply there:
 *  nothing big sweeps across the picture. On a phone the conversation under it
 *  moves along. */
function useTravel(board: RefObject<HTMLElement | null>, scene: number, moving: boolean) {
  const was = useRef<{ window: string; box: DOMRect } | null>(null);
  useLayoutEffect(() => {
    if (!board.current) return;
    const now = { window: `${window.innerWidth} ${window.innerHeight}`, box: board.current.getBoundingClientRect() };
    const last = was.current;
    was.current = now;
    if (!last || last.window !== now.window || !canMove()) return;
    const by = (k: 'left' | 'top' | 'width' | 'height') => last.box[k] - now.box[k];
    if ((['left', 'top', 'width', 'height'] as const).every(k => Math.abs(by(k)) < 1)) return;
    if (last.box.width > now.box.width * 1.2 || Math.max(now.box.height / last.box.height, last.box.height / now.box.height) > 2) return;
    const moves = [arrive(board.current, last.box)];
    const below = board.current.parentElement?.querySelector('[data-below]');
    if (below && Math.abs(by('height')) < 1 && Math.abs(by('left')) < 1) moves.push(below.animate([{ transform: `translateY(${by('top')}px)` }, { transform: 'none' }], { duration: 450, easing: EASE }));
    return () => moves.forEach(m => m.cancel());
  }, [board, scene, moving]);
}

/** One number on the board. While its cause is still on the way it shows what it
 *  said before; then the new number takes its place. Only the new one is read out. */
function Figure({ now, was, land, name }: { now: string; was: string | null; land: number; name: string }) {
  return (
    <>
      <span className={`${s.figure} ${was === null ? '' : s.hit}`} style={was === null ? undefined : delay(land)} aria-hidden>
        <strong>{now}</strong>
        {was !== null && <b className={s.was} data-was={land}>{was}</b>}
      </span>
      <span className={s.name} aria-hidden>{name}</span>
    </>
  );
}

/** The owner's side: the same cards as the dashboard it leads to. A scene starts from
 *  the board of the one before it, whichever scene he came from. */
function Scoreboard({ cur, moving, landed, referred }: { cur: number; moving: boolean; landed: boolean; referred: boolean }) {
  const { d, land = 0, referred: refLand = land } = SCENES[cur];
  const before = moving && cur > 0 ? SCENES[cur - 1].d : d;
  const board = useRef<HTMLElement>(null);
  useTravel(board, cur, moving);
  const show = (k: keyof Board, v: Board) => (k === 'rev' ? money(v.rev) : k === 'resp' ? (v.resp === null ? '-' : `${v.resp}s`) : String(v[k]));
  const figure = (k: keyof Board, name: string) => (
    <Figure now={show(k, d)} was={before[k] !== d[k] ? show(k, before) : null} land={k === 'refs' ? refLand : land} name={name} />
  );
  const said = landed ? d : before;
  const stats: Array<{ k: keyof Board; n: string; say: string }> = [
    { k: 'leads', n: 'Leads', say: `New leads: ${said.leads}` },
    { k: 'resp', n: 'Speed', say: said.resp === null ? 'Response time: none yet' : `Response time: ${said.resp} seconds` },
    { k: 'booked', n: 'Booked', say: `Jobs booked: ${said.booked}` },
    { k: 'revs', n: 'Reviews', say: `Reviews: ${said.revs}${said.revs ? ', 5 stars' : ''}` },
    { k: 'refs', n: 'Referrals', say: `Referrals: ${(referred ? d : before).refs}` },
  ];
  // A dot leaves for the board when something is about to change on it. In the last
  // scene the nine bookings do that themselves.
  const sends = moving && cur !== LAST && SCENES[cur].land !== undefined;
  return (
    <section ref={board} className={s.board} aria-label="Dashboard numbers" data-board>
      <div key={`r${cur}`} role="group" aria-label={`Revenue booked: ${money(said.rev)}`} className={s.rev}>
        {figure('rev', 'Revenue')}
        <Stairs slots={10} filled={d.booked} grown={before.booked} delay={land} />
      </div>
      <div className={s.stats}>
        {stats.map(t => <div key={`${t.k}${cur}`} role="group" aria-label={t.say}>{figure(t.k, t.n)}</div>)}
      </div>
      <span key={`w${cur}`} className={s.wire} aria-hidden>{sends && [...new Set([land, refLand])].map(at => <i key={at} style={delay(at - 0.35)} />)}</span>
    </section>
  );
}
