// The four parts of the one-link sales demo, in order. Every part draws the
// same progress marker from this list.

export type FlowStepKey = 'call' | 'story' | 'dashboard' | 'turn';

export const FLOW_STEPS: ReadonlyArray<{ key: FlowStepKey; label: string; href: string }> = [
  { key: 'call', label: 'Your call', href: '/demo' },
  { key: 'story', label: 'Story', href: '/demo/story' },
  // ?flow=1 is what tells the demo dashboard it was opened from here.
  { key: 'dashboard', label: 'Dashboard', href: '/dash/demo?flow=1' },
  { key: 'turn', label: 'Your turn', href: '/demo/your-turn' },
];

export const flowHref = (key: FlowStepKey): string => FLOW_STEPS.find(s => s.key === key)!.href;

/** Back from the dashboard lands on the story's last scene, not its first. */
export const STORY_END_HREF = '/demo/story#8';
/** The story, open on one scene (1 to 8). */
export const sceneHref = (scene: number): string => `${flowHref('story')}#${scene}`;

// The text-back is scheduled DEMO_TEXTBACK_DELAY_SECONDS after the call, 30 by
// default (supabase/functions/_shared/telnyx.ts), and the carrier is only good
// to about a minute. Keep this in step with that default.
export const TEXT_BACK_SECONDS = 30;
/** With no text after this long, a sample (marked as one) steps in. */
export const SAMPLE_AFTER_MS = 60_000;
/** Status polling: quick at first, then slower, then it stops for good. When the
 *  server says "too many", each wait doubles from the slow one up to the last. */
export const POLL_FAST_MS = 3_000;
export const POLL_SLOW_MS = 6_000;
export const POLL_FAST_COUNT = 40;
export const POLL_MAX = 100;
export const POLL_BACKOFF_MAX_MS = 60_000;
/** A status request with no answer after this long is given up, so the next can go. */
export const POLL_LIMIT_MS = 8_000;
/** How long the next part may take to load before this one stops waiting. */
export const LEAVE_LIMIT_MS = 5_000;
