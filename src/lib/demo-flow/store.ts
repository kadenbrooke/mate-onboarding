// The prospect's demo, kept in this browser tab only, so a refresh or a trip to
// the phone app and back does not lose their place. No phone number is stored.
import { safeBusinessName, safeColor, safeLogoUrl } from './untrusted';

export type FlowBusiness = { businessName: string | null; logoUrl: string | null; color: string | null };
export type FlowSession = FlowBusiness & {
  sessionId: string; demoNumber: string;
  /** When the number was first shown; the sample's clock survives a refresh. */
  shownAt: number;
};

const KEY = 'demo-flow';
const DASH_KEY = 'demo-flow-dash';
const DAY_MS = 24 * 60 * 60 * 1000;

export function loadSession(now = Date.now()): FlowSession | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(KEY) ?? 'null');
    if (typeof v?.sessionId !== 'string' || typeof v.shownAt !== 'number' || now - v.shownAt > DAY_MS) return null;
    return {
      sessionId: v.sessionId,
      demoNumber: /^\+\d{8,15}$/.test(v.demoNumber) ? v.demoNumber : '',
      shownAt: v.shownAt,
      businessName: safeBusinessName(v.businessName),
      logoUrl: safeLogoUrl(v.logoUrl),
      color: safeColor(v.color),
    };
  } catch {
    return null;
  }
}

export function saveSession(s: FlowSession): void {
  try { sessionStorage.setItem(KEY, JSON.stringify(s)); } catch { /* private mode: no memory, still works */ }
}

export function clearSession(): void {
  try { sessionStorage.removeItem(KEY); } catch { /* nothing stored */ }
}

/** The demo dashboard remembers it was opened from the flow, so its own pages
 *  (pipeline, assistant) keep the way out. */
export function markDashFlow(): void {
  try { sessionStorage.setItem(DASH_KEY, '1'); } catch { /* the ?flow=1 page still shows it */ }
}
export function inDashFlow(): boolean {
  try { return sessionStorage.getItem(DASH_KEY) === '1'; } catch { return false; }
}
