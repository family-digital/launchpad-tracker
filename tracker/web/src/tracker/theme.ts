/**
 * The Tracker's theme: the artifact's colours in a light and a dark set, one CSS variable each.
 * Every part reads its colours from `TT` (a variable's name, never a colour written twice). `TRACKER_THEME_CSS`
 * declares the sets once, and the build writes it as a stylesheet of its own (`virtual:tracker-theme.css`, from
 * `web/vite.config.ts`), so no `<style>` is made in the page: the light set for the whole document (a dialog the
 * Tracker opens outside its page reads the same), the dark set inside the Tracker's page alone (`[data-lt-tracker]`)
 * when the computer is set to dark or the person chose it.
 *
 * Text pairs are WCAG AA in both sets: where the artifact's own pair falls short (its green on its green tint in
 * light, its blue on its blue tint in dark), the pill's text has its own token (`goodText`, `accentText`).
 *
 * No JSX and no DOM at import: the build's config imports it.
 */

type Pair = readonly [light: string, dark: string];

const TOKENS = {
  /** The page's ground. */
  bg: ['#f4f5f8', '#0d0f14'],
  /** A card. */
  surface: ['#ffffff', '#161922'],
  /** Sunk below a card: a muted pill, a track, past days. */
  sunk: ['#eaecf1', '#1d212b'],
  /** A table's head row. */
  head: ['#f7f8fa', '#1a1d26'],
  ink: ['#12151c', '#e9ecf3'],
  muted: ['#596072', '#9aa1b2'],
  /** The quietest text, still AA on a card. */
  faint: ['#6b7285', '#8a91a3'],
  /** A card's edge, a day's line. */
  line: ['#d9dce4', '#2b303c'],
  /** A rule inside a card. */
  hair: ['#e8eaf0', '#232733'],
  /** Not started: a swatch, an empty ring. */
  ghost: ['#c4c8d3', '#4a5061'],
  accent: ['#3446d0', '#8a99ff'],
  accentSoft: ['#cdd3f7', '#2e3670'],
  accentText: ['#3446d0', '#a6b2ff'],
  onAccent: ['#ffffff', '#0d0f14'],
  /** Ready for QA: built, waiting to be checked. */
  qa: ['#7a3fc4', '#b48cf2'],
  /** Approved: checked, not yet marked done. */
  approved: ['#74b98a', '#2f7a48'],
  good: ['#11833a', '#46c46f'],
  goodBg: ['#e3f4e8', '#13291b'],
  goodText: ['#0d6b2e', '#46c46f'],
  warn: ['#9a6400', '#f0b23c'],
  warnBg: ['#fff3d6', '#2c2414'],
  /** Needs a decision, as a fill (a swatch, a bar). */
  warnFill: ['#e8891c', '#f0b23c'],
  bad: ['#c0352f', '#f07067'],
  badBg: ['#fde7e5', '#331a19'],
  /** A pill set apart from the others (a flag's `aside`). */
  asideText: ['#4b2f78', '#c9b3ef'],
  asideBg: ['#eee8f6', '#2a2140'],
  today: ['#e0473c', '#ff6a5e'],
  /** "Today" written on its own colour. */
  todayFill: ['#c4352b', '#ff6a5e'],
  todayInk: ['#ffffff', '#12151c'],
  /** A person's initial on their colour. */
  personInk: ['#ffffff', '#12151c'],
  shadow: ['rgba(20,41,58,0.16)', 'rgba(0,0,0,0.5)'],
} as const satisfies Record<string, Pair>;

/** A goal's colour (its `color`, 1–8) and a person's (their slot, 1–5): fixed, a goal is one colour for everyone. */
const GOALS: readonly Pair[] = [
  ['#2a78d6', '#4b93ec'], ['#e0662f', '#ee7f4c'], ['#13a06e', '#2cc08a'], ['#b98300', '#dcab2e'],
  ['#8b4fd1', '#a77bea'], ['#d1457f', '#ec6a9d'], ['#0e8fa3', '#2cb3c7'], ['#6b7a8c', '#8d9aac'],
];
const PEOPLE: readonly Pair[] = [['#8e3040', '#e48a99'], ['#5b6b17', '#b4c45a'], ['#7b4a22', '#d6a06e'], ['#3b3f72', '#a4a8e6'], ['#6a2c5e', '#d79bcb']];

/**
 * Engineering's charts (an optional module's). **A source** of cost (six named providers of bills, in a fixed
 * order) is a categorical hue, the data-viz reference palette's first six slots in their validated order, light and
 * dark each their own steps: adjacent pairs pass every check on the Tracker's own surfaces (CVD ΔE 9.1 light, 8.4
 * dark; normal vision 19.6 and 19.3). Three light steps are under 3:1 on white, so every chart has its key and its
 * table. The seventh is "Other", a grey, for a source the list doesn't name.
 *
 * **A provider** (the team's own company, a second company of the team's, the client) is a step of one slate ramp,
 * the team's strongest, the client's the lightest that still clears 2:1 (validated as an ordinal ramp in both
 * themes): no provider can be taken for a source, and what the team provides reads apart from what the client
 * provides at a glance. Its name is always beside it.
 */
const SOURCE: readonly Pair[] = [
  ['#2a78d6', '#3987e5'], ['#eb6834', '#d95926'], ['#1baf7a', '#199e70'], ['#eda100', '#c98500'],
  ['#e87ba4', '#d55181'], ['#008300', '#0ca30c'], ['#8a91a3', '#6b7285'],
];
const PROVIDER: readonly Pair[] = [['#262f42', '#d3d9e4'], ['#5f6a80', '#8e98ab'], ['#a3abbb', '#4f586b']];

const name = (k: string) => `--tt-${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;
const v = (k: string) => `var(${name(k)})`;

/** The Tracker's colours, each a CSS variable: `TT.ink`, `TT.goals[0]`, `TT.people[2]`. */
export const TT = {
  ...(Object.fromEntries(Object.keys(TOKENS).map((k) => [k, v(k)])) as { [K in keyof typeof TOKENS]: string }),
  goals: GOALS.map((_, i) => v(`goal${i + 1}`)),
  people: PEOPLE.map((_, i) => v(`person${i + 1}`)),
  /** A source's colour by its place (`sourceSlot`), the seventh for any other. */
  sources: SOURCE.map((_, i) => v(`source${i + 1}`)),
  /** A provider's colour by its place (`providerSlot`): the team's company, a second of the team's, the client. */
  providers: PROVIDER.map((_, i) => v(`provider${i + 1}`)),
} as const;

/** The house ink: the band's ground, a primary press, the "+ Add" press. White text on it is AA. */
export const INK = '#1E1B33';
/** What reads on the ink: a fact behind or missed. */
export const ON_INK = { danger: '#FF8F82', warning: '#FFD38A' } as const;

const ALL: [string, Pair][] = [
  ...(Object.entries(TOKENS) as [string, Pair][]),
  ...GOALS.map((p, i) => [`goal${i + 1}`, p] as [string, Pair]),
  ...PEOPLE.map((p, i) => [`person${i + 1}`, p] as [string, Pair]),
  ...SOURCE.map((p, i) => [`source${i + 1}`, p] as [string, Pair]),
  ...PROVIDER.map((p, i) => [`provider${i + 1}`, p] as [string, Pair]),
];
const set = (which: 0 | 1) => ALL.map(([k, p]) => `${name(k)}:${p[which]};`).join('');

const DARK = (scope: string) => `${scope}{${set(1)}color-scheme:dark;}
${scope} .lt-out:hover{background:var(--tt-sunk) !important;border-color:var(--tt-accent) !important;color:var(--tt-ink) !important;}`;

/**
 * The sets as CSS. Dark is the person's choice (`data-lt-theme="dark"`), or the computer's setting when they chose
 * neither, as the artifact does. What an inline style can't say in dark goes with it: the house's quiet hover
 * (`.lt-out`), drawn light, becomes the Tracker's sunk ground.
 */
export const TRACKER_THEME_CSS = `
:root{${set(0)}}
[data-lt-tracker]{color:var(--tt-ink);background:var(--tt-bg);}
${DARK('[data-lt-tracker][data-lt-theme="dark"]')}
@media (prefers-color-scheme: dark){
${DARK('[data-lt-tracker]:not([data-lt-theme="light"])')}
}
`;

export type ThemeChoice = 'light' | 'dark' | null;
/** Which theme shows now: the choice, else the computer's setting. */
export const shownTheme = (choice: ThemeChoice): 'light' | 'dark' =>
  choice ?? (typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
