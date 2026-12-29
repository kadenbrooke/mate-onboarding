// The prospect's demo, kept in this browser tab only, so a refresh or a trip to
// the phone app and back does not lose their place. No phone number is stored.
//
// One prospect is one RUN, and only the latest run is kept. How a page knows it
// still belongs to that run, and isn't a new visit in the same tab: the run's id
// is written on the page's own history entry (history.state). The browser keeps
// that through a refresh and through Back, and a typed address, a link or a
// bookmark starts an entry without it. No id, or an older one: not our run.
import { safeBusinessName, safeColor } from './untrusted';

export type FlowBusiness = { businessName: string | null; color: string | null };
export type FlowSession = FlowBusiness & {
  run: string; sessionId: string; demoNumber: string;
  /** When the number was first shown; the sample's clock survives a refresh. */
  shownAt: number;
};

const KEY = 'demo-flow';
const DASH_KEY = 'demo-flow-dash';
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
  return live;
}

/** The current run, if this page belongs to it. */
export function runHere(): string | null {
  const { run } = read();
  if (typeof run !== 'string') return null;
  if (live !== run && window.history.state?.demoRun === run) live = run;
  return live === run ? run : null;
}

/** Write the run on this history entry, with the address it should show. */
export function markEntry(url = window.location.href): void {
  const run = runHere();
  window.history.replaceState(run ? { demoRun: run } : null, '', url);
}

/** Say whether the next arrival at the call step is a Back (keep the run) or not. */
export function resumeOnArrival(back: boolean): void {
  resume = back ? runHere() : null;
}

/** Arriving at the call step: carry on after a refresh or Back, else start over. */
export function arriveAtCall(): { run: string; session: FlowSession | null } {
  const { run } = read();
  const same = typeof run === 'string' && (window.history.state?.demoRun === run || resume === run);
  resume = null;
  if (same) live = run; else startRun();
  markEntry(window.location.pathname + window.location.search);
  return { run: live!, session: loadSession() };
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
  };
}

/** False, and nothing saved, when a newer run has begun: the caller drops it too. */
export function saveSession(s: FlowSession): boolean {
  if (!isCurrentRun(s.run)) return false;
  write(s);
  return true;
}

/** The demo dashboard remembers it was opened from the flow, so its own pages
 *  (pipeline, assistant) keep the way out. */
export function markDashFlow(): void {
  try { sessionStorage.setItem(DASH_KEY, '1'); } catch { /* the ?flow=1 page still shows it */ }
}
export function inDashFlow(): boolean {
  try { return sessionStorage.getItem(DASH_KEY) === '1'; } catch { return false; }
}
