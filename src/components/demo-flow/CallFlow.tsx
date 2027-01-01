'use client';
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import {
  ArrowRight, CaretLeft, ChatCircleDots, Check, DeviceMobileSpeaker, Globe, PaperPlaneTilt, Phone as PhoneIcon, PhoneX, WarningCircle, Flask,
  type Icon,
} from '@phosphor-icons/react';
import { sandboxGreeting } from '@/lib/mate/sandbox-agent';
import {
  POLL_BACKOFF_MAX_MS, POLL_FAST_COUNT, POLL_FAST_MS, POLL_LIMIT_MS, POLL_MAX, POLL_SLOW_MS, SAMPLE_AFTER_MS, TEXT_BACK_SECONDS, flowHref, type FlowStepKey,
} from '@/lib/demo-flow/steps';
import { arriveAtCall, isCurrentRun, markEntry, saveSession, startOver, startRun, type FlowSession } from '@/lib/demo-flow/store';
import { safeBusinessName, safeColor, safeText } from '@/lib/demo-flow/untrusted';
import { BizAvatar, FlowFrame, nameSize, OnwardButton, useFlowKeys } from './FlowChrome';
import { Phone } from './Phone';
import { Story } from './Story';
import { useCheckedPush } from './useCheckedPush';
import s from './flow.module.css';

const STORY = flowHref('story');

/** Format a +1XXXXXXXXXX for display as (XXX) XXX-XXXX; pass through otherwise. */
function displayNumber(e164: string): string {
  const m = e164.match(/^\+1(\d{3})(\d{3})(\d{4})$/);
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : e164;
}

/** What an unanswered caller gets, word for word, when they leave no message. */
const sampleText = (name: string | null) => (name
  ? sandboxGreeting({ company: { name } })
  : 'Hi, thanks for calling! Sorry we missed you. What can we help you with?');

/** The bare domain, as he would say it. */
const hostOf = (site: string) =>
  site.trim().replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/[/?#].*$/, '').slice(0, 60);

// On screen an error is two words; the full reason goes to screen readers.
type FormError = { short: string; full: string };
const TRY_AGAIN: FormError = { short: 'Try again', full: 'Could not build the demo. Please try again.' };
function errorFor(status: number, message: unknown): FormError {
  const full = typeof message === 'string' ? message : TRY_AGAIN.full;
  if (status === 429) return { short: 'Limit reached', full };
  if (status === 400) return { short: /phone/i.test(full) ? 'Check mobile' : 'Check website', full };
  return { short: TRY_AGAIN.short, full };
}

/** Leaving the call step, for each of its screens. */
type Way = { go: (key: FlowStepKey) => void; checking: boolean; offline: boolean };
const WayContext = createContext<Way>({ go: () => {}, checking: false, offline: false });

export function CallFlow() {
  // Whether this is the same run or a new visit is known only once the browser's
  // history entry is this page's, which is after the first render (an empty frame).
  const [visit, setVisit] = useState<ReturnType<typeof arriveAtCall> | null>(null);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- one read of the tab, before the first paint
  useLayoutEffect(() => { setVisit(arriveAtCall()); }, []);
  const restart = useCallback(() => setVisit(startOver()), []);

  // Some phones lose their data connection during a call. The story is loaded with
  // this page, so if it can't be opened as a page of its own it opens right here.
  const [storyHere, setStoryHere] = useState(false);
  const router = useRouter();
  useEffect(() => { router.prefetch(STORY); }, [router]);
  const { push, checking, offline } = useCheckedPush();
  const way = useMemo<Way>(() => ({
    checking, offline,
    go: key => { void push(flowHref(key), key === 'story' ? () => setStoryHere(true) : undefined); },
  }), [push, checking, offline]);

  if (!visit) return <FlowFrame step="call"><main className={s.body} /></FlowFrame>;
  if (storyHere) return <Story onCall={back => { setStoryHere(false); setVisit(back ? arriveAtCall() : startOver()); }} />;
  return <WayContext value={way}><CallScreens key={visit.run} found={visit.session} onRestart={restart} /></WayContext>;
}

function CallScreens({ found, onRestart }: { found: FlowSession | null; onRestart: () => void }) {
  const [session, setSession] = useState(found);
  const [building, setBuilding] = useState<string | null>(null);
  const [error, setError] = useState<FormError | null>(null);
  const [url, setUrl] = useState('');
  const [phone, setPhone] = useState('');

  async function build() {
    setError(null);
    setBuilding(url.trim());
    // Each build is its own run, so an answer that comes after a newer one is dropped.
    const run = startRun();
    markEntry();
    try {
      const res = await fetch('/api/demo/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url, phone }),
        signal: AbortSignal.timeout(60_000),
      });
      const data = await res.json().catch(() => null);
      if (!isCurrentRun(run)) return;
      if (!res.ok || typeof data?.sessionId !== 'string') {
        setError(errorFor(res.ok ? 500 : res.status, data?.error));
        return;
      }
      const next: FlowSession = {
        run, sessionId: data.sessionId,
        demoNumber: typeof data.demoNumber === 'string' ? data.demoNumber : '',
        businessName: safeBusinessName(data.businessName), color: null, shownAt: Date.now(),
      };
      // Saved even if they have skipped ahead meanwhile: the closing screen uses the name.
      if (saveSession(next)) setSession(next);
    } catch {
      if (isCurrentRun(run)) setError(TRY_AGAIN);
    } finally {
      if (isCurrentRun(run)) setBuilding(null);
    }
  }

  if (session) return <CallScreen key={session.sessionId} initial={session} onReset={onRestart} />;
  if (building !== null) return <Building site={building} />;
  return (
    <StartForm
      url={url} phone={phone} error={error} onUrl={setUrl} onPhone={setPhone} onSubmit={build}
    />
  );
}

function useSkip() {
  const { go, checking, offline } = useContext(WayContext);
  const skip = useCallback(() => go('story'), [go]);
  return { skip, frame: { onLeave: go, offline }, button: <OnwardButton quiet label="Skip the call and go to the story" onClick={skip} checking={checking}>Skip</OnwardButton>, checking };
}

/** Call, no answer, text: three marks on one line. The line is filled as far as
 *  things have got; the mark being worked on is the bigger, filled one. */
function Steps({ icons, at, label, end, creep, preview = false }: {
  icons: Icon[]; at: number; label?: string; end?: string;
  /** Milliseconds this step usually takes: the line moves on towards the next one meanwhile. */
  creep?: number;
  /** Nothing has happened yet: run through the steps, over and over, to show what will. */
  preview?: boolean;
}) {
  const reach = (i: number) => Math.min(1, Math.max(0, i) / (icons.length - 1));
  return (
    <div className={`${s.rail} ${preview ? s.preview : ''}`} {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}>
      <span className={s.railLine}>
        <i
          key={creep ? at : undefined} className={creep ? s.creep : undefined}
          style={{ transform: `scaleX(${reach(at)})`, '--to': reach(at + 0.9), '--ms': `${creep ?? 0}ms` } as CSSProperties}
        />
      </span>
      {preview && <span className={s.pulse}><i /></span>}
      {icons.map((StepIcon, i) => (
        <span key={i} className={`${s.stop} ${i === at ? s.stopOn : i < at ? s.stopDone : ''}`}>
          {i < at && !label ? <Check weight="bold" aria-hidden /> : <StepIcon weight="bold" aria-hidden />}
        </span>
      ))}
      {end && <b>{end}</b>}
    </div>
  );
}

function StartForm({ url, phone, error, onUrl, onPhone, onSubmit }: {
  url: string; phone: string; error: FormError | null;
  onUrl: (v: string) => void; onPhone: (v: string) => void; onSubmit: () => void;
}) {
  const { skip, button, frame } = useSkip();
  useFlowKeys(skip, null);
  const ready = url.trim() !== '' && phone.trim() !== '';
  const host = hostOf(url);
  const submit = (e: FormEvent) => { e.preventDefault(); if (ready) onSubmit(); };
  return (
    <FlowFrame step="call" {...frame} bar={<><span />{button}</>}>
      <main className={`${s.body} ${s.lead}`}>
        <div className={s.side}>
          <h1 className={s.h1}>Meet your assistant</h1>
          <form className={s.form} onSubmit={submit}>
            <label className={s.field}>
              Website
              <input
                name="url" type="text" inputMode="url" autoComplete="url" autoCapitalize="none" spellCheck={false}
                placeholder="yourbusiness.com" value={url} onChange={e => onUrl(e.target.value)}
              />
            </label>
            <label className={s.field}>
              Mobile
              <input
                name="phone" type="tel" inputMode="tel" autoComplete="tel"
                placeholder="(801) 555-0123" value={phone} onChange={e => onPhone(e.target.value)}
              />
            </label>
            {error && (
              <p className={s.err} role="alert">
                <WarningCircle weight="fill" aria-hidden />
                <span aria-hidden>{error.short}</span><span className={s.sr}>{error.full}</span>
              </p>
            )}
            <button
              type="submit" className={`${s.btn} ${s.wide}`} disabled={!ready}
              aria-label="Build: read the website and make a text-back assistant for this business"
            >
              Build<ArrowRight weight="bold" aria-hidden />
            </button>
            <p className={s.fine}>We only text you for this demo. Reply and our AI assistant answers. No spam, no sharing.</p>
          </form>
        </div>
        {/* On a laptop the phone picks up his site as he types it. A real phone shows
            only the form: there is nothing in the other one yet. */}
        <Phone label="Phone preview" avatar={<BizAvatar biz={{ businessName: host, color: null }} />} name={host || null} big>
          <Draft />
        </Phone>
      </main>
    </FlowFrame>
  );
}

/** A text being drafted. */
/** A line of it is written with each stage of the build, and stays written. */
const Draft = ({ written = 0 }: { written?: number }) => (
  <div className={s.thread} aria-hidden><span className={s.draft}>{[1, 2, 3].map(n => <i key={n} className={n <= written ? s.written : undefined} />)}</span></div>
);

// The build is one request with no progress events, so the first two stages move
// on a clock set to how long that work usually takes. The last one is only ever
// "working": it completes when the server really answers.
const STAGES = [{ icon: Globe, at: 0 }, { icon: ChatCircleDots, at: 2_500 }, { icon: PhoneIcon, at: 7_000 }];

function Building({ site }: { site: string }) {
  const { skip, button, frame } = useSkip();
  useFlowKeys(skip, null);
  const [stage, setStage] = useState(0);
  useEffect(() => {
    const timers = STAGES.slice(1).map((x, i) => setTimeout(() => setStage(i + 1), x.at));
    return () => timers.forEach(clearTimeout);
  }, []);
  const host = hostOf(site) || site.slice(0, 60);
  return (
    <FlowFrame step="call" {...frame} bar={<><span />{button}</>}>
      <main className={s.body} aria-busy="true">
        <div className={s.side}>
          {/* His page, drawn blank (nothing is loaded from it), read top to bottom.
              What is read leaves for the phone. */}
          <div className={s.site}>
            <div className={s.addr}>
              <Globe weight="bold" aria-hidden />
              {/* One line, whatever the length: a domain broken in two reads badly. */}
              <h1 style={nameSize(host)}>{host}</h1>
            </div>
            <div className={s.page} aria-hidden>
              <i /><i /><i /><i /><i /><i /><i />
              <span className={s.scan} />
            </div>
            <span className={s.bits} aria-hidden><i /><i /><i /></span>
          </div>
          <Steps icons={STAGES.map(x => x.icon)} at={stage} creep={STAGES[stage + 1] ? STAGES[stage + 1].at - STAGES[stage].at : undefined} />
          <p className={s.sr} role="status">Reading the website and building a text-back assistant. This takes a few seconds.</p>
        </div>
        <Phone label="Phone preview" avatar={<BizAvatar biz={{ businessName: host, color: null }} />} name={host} big>
          <Draft written={stage + 1} />
        </Phone>
      </main>
    </FlowFrame>
  );
}

/** Poll the session until its text is sent, it is gone, or the budget is spent.
 *  A hidden tab waits: the prospect is on the phone, and coming back asks at once.
 *  "Too many" (429) only slows it down, each time by double. */
function useTextBack(sessionId: string, onView: (v: Record<string, unknown>) => void, onGone: () => void) {
  const handlers = useRef({ onView, onGone });
  useEffect(() => { handlers.current = { onView, onGone }; });
  useEffect(() => {
    let polls = 0;
    let done = false;
    let busy = false;
    let refused = 0;
    let notBefore = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let request: AbortController | undefined;
    let gone = false;

    const poll = async () => {
      clearTimeout(timer);
      if (done || busy || document.hidden) return;
      // Coming back to the tab must not cut a back-off short.
      const wait = notBefore - Date.now();
      if (wait > 0) { timer = setTimeout(poll, wait); return; }
      if (polls >= POLL_MAX) { done = true; return; }
      polls++;
      busy = true;
      // One that never answers must not hold up the rest.
      const mine = request = new AbortController();
      const limit = setTimeout(() => mine.abort(), POLL_LIMIT_MS);
      try {
        const res = await fetch(`/api/demo/session/${encodeURIComponent(sessionId)}`, { cache: 'no-store', signal: mine.signal });
        if (gone) return;
        if (res.status === 400 || res.status === 404) { done = true; handlers.current.onGone(); return; }
        refused = res.status === 429 ? refused + 1 : 0;
        notBefore = refused === 0 ? 0 : Date.now() + Math.min(POLL_SLOW_MS * 2 ** (refused - 1), POLL_BACKOFF_MAX_MS);
        if (res.ok) {
          const view = await res.json();
          if (gone) return;
          if (view?.status === 'failed' || view?.sent) done = true;
          handlers.current.onView(view);
        }
      } catch { /* offline or a blip: the next poll tries again */ } finally {
        clearTimeout(limit);
        busy = false;
        if (!done && !gone) timer = setTimeout(poll, polls < POLL_FAST_COUNT ? POLL_FAST_MS : POLL_SLOW_MS);
      }
    };
    void poll();
    document.addEventListener('visibilitychange', poll);
    return () => { done = gone = true; request?.abort(); clearTimeout(timer); document.removeEventListener('visibilitychange', poll); };
  }, [sessionId]);
}

function CallScreen({ initial, onReset }: { initial: FlowSession; onReset: () => void }) {
  const { skip, button, frame, checking } = useSkip();
  const [session, setSession] = useState(initial);
  // The text, or `true` when one went out that this page doesn't get to read.
  const [sent, setSent] = useState<string | true | null>(initial.sent ?? null);
  const [slow, setSlow] = useState(false);
  useFlowKeys(skip, onReset);
  // Browsers treat typing the address you are already on as a refresh. With this on
  // the end, typing plain /demo is a new visit, and so gets the blank form.
  useLayoutEffect(() => { markEntry('#call'); }, []);

  useEffect(() => {
    const t = setTimeout(() => setSlow(true), Math.max(0, initial.shownAt + SAMPLE_AFTER_MS - Date.now()));
    return () => clearTimeout(t);
  }, [initial.shownAt]);

  useTextBack(initial.sessionId, view => {
    const next = {
      ...initial,
      businessName: safeBusinessName(view.businessName) ?? initial.businessName,
      color: safeColor(view.color),
      sent: view.sent === true ? safeText(view.text) ?? true : sent ?? undefined,
    };
    if (!saveSession(next)) return;
    setSession(next);
    if (next.sent) setSent(next.sent);
  }, () => { if (isCurrentRun(initial.run)) onReset(); });

  // Fades the thread's lower edge while there is more text below it.
  const thread = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = thread.current;
    if (!el) return;
    const mark = () => { el.toggleAttribute('data-more', el.scrollHeight - el.scrollTop - el.clientHeight > 4); };
    mark();
    el.addEventListener('scroll', mark, { passive: true });
    window.addEventListener('resize', mark);
    return () => { el.removeEventListener('scroll', mark); window.removeEventListener('resize', mark); };
  }, [sent, slow]);

  const name = session.businessName;
  const sample = sent === null && slow;
  const waiting = sent === null && !sample;
  const bubble = sample ? sampleText(name) : typeof sent === 'string' ? sent : null;

  return (
    <FlowFrame
      step="call" {...frame}
      bar={<>
        <button type="button" className={`${s.btn} ${s.ghost} ${s.round}`} onClick={onReset} aria-label="Start again with another business"><CaretLeft weight="bold" aria-hidden /></button>
        {waiting ? button : <OnwardButton label="Next: the story" onClick={skip} checking={checking}>Next</OnwardButton>}
      </>}
    >
      <main className={s.body}>
        <div className={s.side}>
          <div className={s.biz}><BizAvatar biz={session} /><h1 className={s.h1} style={nameSize(name ?? 'assistant')}>{name ?? 'Your assistant'}</h1></div>
          {session.demoNumber ? (
            <a className={`${s.btn} ${s.tel} ${waiting ? s.ringing : ''}`} href={`tel:${session.demoNumber}`} aria-label={`Call ${displayNumber(session.demoNumber)}`}>
              <PhoneIcon weight="bold" aria-hidden />{displayNumber(session.demoNumber)}
            </a>
          ) : (
            <p className={s.err}><WarningCircle weight="bold" aria-hidden />No number</p>
          )}
          <Steps
            icons={[PhoneIcon, PhoneX, ChatCircleDots]} at={sent === null ? -1 : 2} preview={waiting} end={`${TEXT_BACK_SECONDS} sec`}
            label={`Call the number. It does not pick up, on purpose. A text back follows in about ${TEXT_BACK_SECONDS} seconds.`}
          />
          {sent !== null && <span className={s.spark} aria-hidden />}
        </div>
        <Phone label="Phone preview" avatar={<BizAvatar biz={session} />} name={name ?? 'Your assistant'} big buzz={sent !== null}>
          <div ref={thread} className={s.thread} aria-live="polite" tabIndex={0} role="log" aria-label="Text messages">
            {sent === true ? (
              <div className={s.check}>
                <DeviceMobileSpeaker weight="bold" aria-hidden />
                <span>Check your phone</span>
                <span className={s.sr}>A text was sent or scheduled. It answers the message you left. It can take a minute to arrive.</span>
              </div>
            ) : bubble === null ? (
              <div className={`${s.typing} ${s.toCome}`} role="img" aria-label="Waiting for the text back"><i /><i /><i /></div>
            ) : (
              <>
                <span className={s.tag}>
                  {sample ? <><Flask weight="bold" aria-hidden />Sample</> : <><PaperPlaneTilt weight="bold" aria-hidden />On its way</>}
                  <span className={s.sr}>
                    {sample
                      ? 'This is an example, not the message sent to your phone.'
                      : 'This text was sent or scheduled. It can take a minute to reach the phone.'}
                  </span>
                </span>
                {/* The dots stay until the text is there, so the chat is never blank. */}
                {!sample && <div className={`${s.typing} ${s.toCome} ${s.untilText}`} aria-hidden><i /><i /><i /></div>}
                <div key={sample ? 'sample' : 'sent'} className={`${s.bub} ${sample ? s.sample : s.landed}`}>{bubble}</div>
              </>
            )}
          </div>
        </Phone>
      </main>
    </FlowFrame>
  );
}
