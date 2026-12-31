// The prospect's demo, kept in this browser tab only, so a refresh or a trip to
// the phone app and back does not lose their place. No phone number is stored.
//
// One prospect is one RUN, and only the latest run is kept. How a page knows it
// still belongs to that run, and isn't a new visit in the same tab: the run's id
// is written on the page's own history entry (history.state). The browser keeps
// that through a refresh and through Back, and a typed address, a link or a
// bookmark starts an entry without it. No id, or an older one: not our run.
import type { FlowAgentKey } from './names';
import { safeBusinessName, safeColor, safeText } from './untrusted';

export type FlowBusiness = { businessName: string | null; color: string | null };
export type FlowSession = FlowBusiness & {
  run: string; sessionId: string; demoNumber: string;
  /** When the number was first shown; the sample's clock survives a refresh. */
  shownAt: number;
  /** The text-back once it has gone out (`true`: not for this page to read), so
   *  coming back to the call step without a connection still shows it. */
  sent?: string | true;
};

const KEY = 'demo-flow';
const DAY_MS = 24 * 60 * 60 * 1000;

/** The run this document is part of; moving between the demo's pages keeps it. */
let live: string | null = null;
/** Set by the story's Back button, for the next arrival at the call step only. */
let resume: string | null = null;
/** Stands in for the tab's storage when the browser blocks it. */
let memory: string | null = null;

function read(): Partial<Record<keyof FlowSession, unknown>> {
  let raw: string | null = null;
  try { raw = sessionStorage.getItem(KEY); } catch { /* blocked */ }
  try { return JSON.parse(raw ?? memory ?? '{}') ?? {}; } catch { return {}; }
}
function write(v: { run: string } | FlowSession): void {
  const raw = JSON.stringify(v);
  try { sessionStorage.setItem(KEY, raw); } catch { memory = raw; }
}

export const isCurrentRun = (run: string): boolean => read().run === run;

/** Forget the last prospect. Anything still on its way for them is now too late. */
export function startRun(): string {
  live = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  write({ run: live });
  pick = null;
  return live;
}

/** The current run, if this page belongs to it. */
export function runHere(): string | null {
  const { run } = read();
  if (typeof run !== 'string') return null;
  if (live !== run && window.history.state?.demoRun === run) live = run;
  return live === run ? run : null;
}

/** Write something on this history entry, next to what is there. The router keeps
 *  its own notes on the entry and needs them on the way Back, so they are put back. */
function note(ours: Record<string, unknown>, url?: string): void {
  const before = window.history.state;
  window.history.replaceState(ours, '', url);
  window.history.replaceState({ ...before, ...window.history.state, ...ours }, '');
}

/** Write the run on this history entry, with the address it should show. */
export function markEntry(url = window.location.href): void {
  note({ demoRun: runHere() ?? undefined }, url);
}

/** The agent this prospect chose on the closing screen, for coming back from Replay. */
let pick: { run: string | null; key: FlowAgentKey } | null = null;
export function keepPick(key: FlowAgentKey): void { pick = { run: runHere(), key }; }
export const keptPick = (): FlowAgentKey | null => (pick && pick.run === runHere() ? pick.key : null);

/** Say whether the next arrival at the call step is a Back (keep the run) or not. */
export function resumeOnArrival(back: boolean): void {
  resume = back ? runHere() : null;
}

/** Arriving at the call step: carry on after a refresh or Back, else start over.
 *  An older prospect's entry, reached with the browser's Back, is neither: it shows
 *  a blank form (no run) and leaves the current run alone, so Forward finds it. */
export function arriveAtCall(): { run: string | null; session: FlowSession | null } {
  const { run } = read();
  const here = window.history.state?.demoRun;
  const same = typeof run === 'string' && (here === run || resume === run);
  resume = null;
  if (!same && typeof here === 'string') { live = null; return { run: null, session: null }; }
  if (same) live = run; else startRun();
  markEntry(window.location.pathname + window.location.search);
  return { run: live, session: loadSession() };
}

/** A new prospect, on the page we are on. */
export function startOver(): ReturnType<typeof arriveAtCall> {
  startRun();
  markEntry(window.location.pathname + window.location.search);
  return arriveAtCall();
}

/** True on a page the browser brought back whole after a newer run began. */
export const isLeftBehind = (): boolean => live !== null && !isCurrentRun(live);

/** This run's demo. Null on a page that isn't part of the current run. */
export function loadSession(now = Date.now()): FlowSession | null {
  const run = runHere();
  const v = read();
  if (!run || typeof v.sessionId !== 'string' || typeof v.shownAt !== 'number' || now - v.shownAt > DAY_MS) return null;
  return {
    run,
    sessionId: v.sessionId,
    demoNumber: typeof v.demoNumber === 'string' && /^\+\d{8,15}$/.test(v.demoNumber) ? v.demoNumber : '',
    shownAt: v.shownAt,
    businessName: safeBusinessName(v.businessName),
    color: safeColor(v.color),
    sent: v.sent === true ? true : safeText(v.sent) ?? undefined,
  };
}

/** False, and nothing saved, when a newer run has begun: the caller drops it too. */
export function saveSession(s: FlowSession): boolean {
  if (!isCurrentRun(s.run)) return false;
  write(s);
  return true;
}

/** The demo dashboard's own pages (pipeline, assistant) keep the way out of the
 *  demo: moving between them is remembered here, a refresh on the page's history
 *  entry. The dashboard's plain address, opened by itself, has neither. */
let dashFlow = false;
export function markDashFlow(): void { dashFlow = true; note({ demoDash: true }); }
export const inDashFlow = (): boolean => dashFlow || window.history.state?.demoDash === true;
