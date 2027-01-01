import {
  brandVar, BG_CARD, BG_DARK_CARD, BG_PAGE, BG_SECTION, BORDER_SOFT, FREE_GREEN, HUMAN_AMBER, LOST_BROWN,
  SCORE_AMBER, SCORE_RED, STAGE_BOOKED, TEXT_DARK, TEXT_FAINT, TEXT_MUTED, TRACK_BEIGE,
} from '@/lib/theme';

// The dashboard in the demo's dark tones. The dashboard writes its colors straight
// into style attributes, so there is no variable to set: these rules find each color
// where it is written and put the demo's tone in its place. DashFlowChrome draws them,
// and only when the public demo dashboard was opened from the demo. No client's
// dashboard ever has them, and nothing in the dashboard itself is changed.

/** The demo's own surfaces and text (the same values as in flow.module.css). */
export const TONE = {
  bg: '#25211e', card: '#312c28', raise: '#5a5048', hair: '#524a43', edge: '#8d8074',
  text: '#ddd2c5', muted: '#b0a497', or: '#e14d1a', orDeep: '#c8410f', deep: '#171411',
};

export const CARD = '#36302b';
/** A note that floats over a chart, and small tags. Light enough to see, dark enough for muted words. */
const CHIP = 'rgba(240, 226, 208, .05)';
/** Behind things. A track is a groove in its card, so whatever fills it stands out. */
export const SURFACES: Record<string, string> = {
  [BG_PAGE]: TONE.bg, [BG_SECTION]: '#2b2623', [BG_CARD]: CARD, '#fff': CARD,
  [TEXT_DARK]: TONE.raise, [TRACK_BEIGE]: TONE.bg, '#f6f3f0': '#47403a', '#fbeae7': '#4a322c', '#fff5f3': '#4a322c',
  [BORDER_SOFT]: '#2b2623', // as a fill it is only ever the Coming soon badge
};
/** Words and icons: the same hue, light enough to read on a dark card. */
export const INKS: Record<string, string> = {
  [TEXT_DARK]: TONE.text, [TEXT_MUTED]: TONE.muted, [TEXT_FAINT]: TONE.muted, '#888': TONE.muted,
  '#2f3a44': TONE.text, '#3d4852': TONE.muted,
  [FREE_GREEN]: '#6fc194', [STAGE_BOOKED]: '#84b9d8', [SCORE_AMBER]: '#dcae45', [SCORE_RED]: '#f2968a',
  [HUMAN_AMBER]: '#e0a05a', [LOST_BROWN]: '#cf9d81', '#e14d1a': '#f58d64',
  // Colors of charts, when one is pointed at and its number is written in the same color.
  '#e1774d': '#e79472', '#b86a4a': '#d09d88', '#8a5a42': '#bda395', '#6a4a38': '#b5a59c', '#3b76c4': '#87abdb', '#7d5bbe': '#b29ed9',
  '#1f9490': '#64b5b2', '#9a5b2f': '#c5a288', '#a89e91': '#b0a79b', '#8a8378': '#aca79f', '#8a6a50': '#b8a494', '#a3603f': '#c8a08c',
  '#6f5340': '#b4a69c', '#c98a4a': '#d29e69',
};
/** Fills that carry small white words. */
export const LABELS: Record<string, string> = {
  [FREE_GREEN]: '#2a7b4e', [STAGE_BOOKED]: '#336f94', [SCORE_AMBER]: '#8c6509', [SCORE_RED]: '#b23527', [brandVar]: TONE.orDeep,
};
/** Bars, dots and lines of charts. The ones not named here are light enough already. */
export const MARKS: Record<string, string> = {
  [FREE_GREEN]: '#3f9f6a', [STAGE_BOOKED]: '#4f91b9', [LOST_BROWN]: '#b07f63', [SCORE_RED]: '#d9604f',
  '#7d5bbe': '#9a7bd4', '#3b76c4': '#5b92dc', '#8a5a42': '#b27d61', '#8a8378': '#9a9184', '#1f9490': '#2ca39f',
  '#8a6a50': '#ab866a', '#a3603f': '#c47a55', '#6f5340': '#95755f',
};

const rgb = (hex: string) => {
  const h = hex.length === 4 ? [...hex.slice(1)].map(c => c + c).join('') : hex.slice(1);
  return `rgb(${[0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)).join(', ')})`;
};
/** Everything whose own style says `prop: value`: as the server writes it, and as the browser does. */
export const written = (prop: string, value: string) => {
  const isHex = value[0] === '#';
  return [`${prop}:${value}`, `${prop}: ${isHex ? rgb(value) : value}`]
    .flatMap((d, i) => [`[style^="${d}"]`, `[style*=";${i ? ' ' : ''}${d}"]`]).join(', ');
};
const each = (map: Record<string, string>, rule: (from: string, to: string) => string) =>
  Object.entries(map).map(([from, to]) => rule(from, to)).join('\n');

const see = (rgba: string) => [rgba, rgba.replaceAll(',', ', ')].map(v => written('background', v)).join(', ');
const faded = (n: number) => [`opacity:${n}`, `opacity: ${n}`].flatMap(o => [`[style*="font-size"][style*="${o};"]`, `[style*="font-size"][style$="${o}"]`]).join(', ');
const FINE = 'inset 0 0 0 1px rgba(240, 226, 208, .09)';

export const DASH_DARK_CSS = `
  body { background: ${TONE.bg}; }
  .dash-shell, .dash-nav, .dash-topbar {
    color-scheme: dark;
    --card-bg: ${CARD}; --card-fg: ${TONE.text}; --card-muted: ${TONE.muted}; --card-faint: ${TONE.muted};
    --card-hairline: ${TONE.hair}; --card-track: ${TONE.bg}; --card-chip: ${CHIP}; --card-inset: ${TONE.card};
  }
  [data-card-mode="light"], ${written('--card-bg', BG_CARD)} {
    --card-bg: ${CARD} !important; --card-fg: ${TONE.text} !important; --card-muted: ${TONE.muted} !important; --card-faint: ${TONE.muted} !important;
    --card-hairline: ${TONE.hair} !important; --card-track: ${TONE.bg} !important; --card-chip: ${CHIP} !important; --card-inset: ${TONE.card} !important;
  }
  [data-card-mode="dark"], ${written('--card-bg', BG_DARK_CARD)} {
    --card-bg: ${TONE.deep} !important; --card-muted: ${TONE.muted} !important; --card-faint: ${TONE.muted} !important;
  }
  ${each(MARKS, (from, to) => `${written('background', from)} { background: ${to} !important; }
  [fill="${from}"] { fill: ${to}; } [stroke="${from}"] { stroke: ${to}; }
  .dash-shell :is([style*="solid ${from}"], [style*="solid ${rgb(from)}"]) { border-color: ${to} !important; }`)}
  ${each(LABELS, (from, to) => `:is(${written('background', from)}):is(${['#fff', '#ffffff'].map(w => written('color', w)).join(', ')}) { background: ${to} !important; }`)}
  ${each(SURFACES, (from, to) => `${written('background', from)} { background: ${to} !important; }`)}
  ${each(INKS, (from, to) => `${written('color', from)} { color: ${to} !important; }
  text[fill="${from}"] { fill: ${to}; }`)}
  ${written('color', brandVar)} { color: #f58d64 !important; }
  text[fill="${brandVar}"] { fill: #f58d64; }
  /* Small words the light dashboard fades to half, or to three quarters. */
  ${[0.5, 0.55, 0.6].map(faded).join(', ')}, span[style*="opacity:0.6"], span[style*="opacity: 0.6"] { opacity: .8 !important; }
  ${[0.75, 0.8, 0.85].map(faded).join(', ')} { opacity: 1 !important; }
  /* Days still ahead, and agents not running yet, stay a step quieter but can be read. */
  [data-testid^="day-cell-"][style*="opacity:0.6"], [data-testid^="day-cell-"][style*="opacity: 0.6"] { opacity: .88 !important; }
  [data-testid^="crew-row-"][data-live="false"] { opacity: 1 !important; }
  /* A part of the dashboard that is not connected: the light one tints it pink. */
  section[style*="7%, ${BG_SECTION}"], section[style*="7%, ${rgb(BG_SECTION)}"] { background: #3a2824 !important; }
  [style*="solid ${BORDER_SOFT}"], [style*="solid ${rgb(BORDER_SOFT)}"] { border-color: ${TONE.hair} !important; }
  [style*="6px 16px rgba(20,20,20"], [style*="rgba(20, 20, 20, 0.06) 0px 6px 16px"] { box-shadow: ${FINE}, 0 8px 20px rgba(12, 9, 7, .2) !important; }
  /* What can be pressed or typed in has an edge you can see. */
  .dash-shell :is(button, input, textarea, select, :has(> input)):is([style*="solid ${BORDER_SOFT}"], [style*="solid ${rgb(BORDER_SOFT)}"], [style*="solid var(--card-hairline"]) { border-color: ${TONE.edge} !important; }
  :is(.dash-topbar, .dash-rail) :is(a, button), .dash-shell button[style*="background:var(--card-track"], .dash-shell button[style*="background: var(--card-track"] { box-shadow: inset 0 0 0 1px ${TONE.edge} !important; }
  .dash-shell button[style*="45%, transparent"] { border-color: ${TONE.or} !important; }
  .dash-shell button:is(${written('background', brandVar)}) { box-shadow: inset 0 0 0 1px ${TONE.or} !important; }
  .dash-shell .driver-pill { border-color: color-mix(in srgb, currentColor 70%, transparent) !important; }
  .dash-shell ::placeholder { color: ${TONE.muted}; opacity: 1; }
  /* The hours of the day are bars of a chart, not grooves. */
  [data-testid^="dayclock-bar-"][style*="--card-track"] { background: ${TONE.edge} !important; }
  .dash-shell [style*="12%, white"] { background: #47403a !important; }
  /* The tabs along the top that are not open. */
  ${see('rgba(255,255,255,0.45)')} { background: ${TONE.card} !important; }
  /* The month's banner stays the one orange thing, a shade deeper, so its small words read. */
  [style*="linear-gradient(135deg"] { background: linear-gradient(135deg, #c8410f, #b83b0d 55%, #94300b) !important; box-shadow: 0 12px 28px rgba(12, 9, 7, .3) !important; }
  ${see('rgba(255,255,255,0.14)')} { background: rgba(23, 20, 17, .2) !important; }
  ${see('rgba(255,255,255,0.22)')} { background: rgba(23, 20, 17, .26) !important; }
  .dash-shell .stat-tile-link { box-shadow: inset 0 0 0 1px rgba(255, 236, 224, .62); }
  .dash-shell .stat-tile-link:hover { background: rgba(23, 20, 17, .34) !important; }
  .dash-nav-fab { box-shadow: 0 6px 16px rgba(12, 9, 7, .4), 0 0 0 4px ${CARD} !important; }
  :is(.dash-shell, .dash-nav, .dash-topbar, .dash-rail) :is(a, button, input, textarea, select, tr):focus-visible { outline: 3px solid #ff7a45 !important; outline-offset: 2px; }
`;
