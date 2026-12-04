import { createContext, useCallback, useContext, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';

import type { Ability, ProjectSettings, TrackerGoal, TrackerTask } from '../api/types.ts';
import { STATE_PILL, STATUS, fmt, initial, isAgentMatch, personSlot, statusTone, taskFlags, type Flag, type Model, type Pace, type PillState, type Tone } from '../lib/tracker.ts';
import { ToastFrame, announce } from '../ui/announcer.tsx';
import { FONT, Press } from '../ui/house.tsx';
import { usePhone } from '../ui/use-wide.ts';
import type { TrackerModule } from './modules.ts';
import { TT } from './theme.ts';

/**
 * What every part of the Tracker reads: the model of the latest read (and its
 * calendar, `m.cal`), its pace, the project's settings, who is signed in and
 * what they may do, and the page's presses that cross parts: open an item's
 * editor, jump to a task on the road or a goal's row, and say
 * something in a toast. One provider, `TrackerPage`.
 */
export type TrackerCtx = {
  m: Model;
  pace: Pace;
  project: ProjectSettings;
  me: string | null;
  /** Whether the person signed in may do this: every check asks an ability, never a role. */
  may: (ability: Ability) => boolean;
  /** `item.write`: add, change, remove and restore items, claim and accept. */
  canWrite: boolean;
  /** `comment.write`: comment, and resolve or reopen a thread. */
  canComment: boolean;
  /** The modules shown here (`useShownModules`), for their parts of the pages. */
  modules: readonly TrackerModule[];
  /** Opens an item's editor: a kind of item the calls name (`tasks`, `dates`), or one of the editor's kinds (`milestone`). */
  open: (kind: string, id: string | null, preset?: Record<string, unknown>) => void;
  openSettings: () => void;
  focusTask: (id: string) => void;
  openGoal: (id: string) => void;
  claim: (t: TrackerTask) => void;
  toast: (message: string) => void;
};

export const TrackerContext = createContext<TrackerCtx | null>(null);
export function useTrackerCtx(): TrackerCtx {
  const ctx = useContext(TrackerContext);
  if (!ctx) throw new Error('useTrackerCtx outside TrackerPage');
  return ctx;
}

/** A goal's colour (1–8; 8 for none), the artifact's palette. */
export const goalColor = (g: Pick<TrackerGoal, 'color'> | null | undefined) => TT.goals[((g?.color ?? 8) - 1 + 8) % 8];
/** A person's colour by their place on the team; a quiet grey for no one. */
export const personColor = (slot: number) => (slot ? TT.people[slot - 1] : TT.faint);

/** The tones a pill is drawn in, from the theme's own pairs. */
export const TONES: Readonly<Record<Tone | 'aside', { fg: string; bg: string }>> = {
  good: { fg: TT.goodText, bg: TT.goodBg },
  info: { fg: TT.accentText, bg: TT.accentSoft },
  warn: { fg: TT.warn, bg: TT.warnBg },
  bad: { fg: TT.bad, bg: TT.badBg },
  mute: { fg: TT.muted, bg: TT.sunk },
  aside: { fg: TT.asideText, bg: TT.asideBg },
};

/** A pill never runs out of what holds it: one line, cut with … where it must (its whole text in its title). */
export const PILL: CSSProperties = { display: 'inline-block', maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', verticalAlign: 'middle', borderRadius: 999, padding: '2px 8px', fontSize: 12, fontWeight: 600, lineHeight: '16px', whiteSpace: 'nowrap', boxSizing: 'border-box' };

/** A state in words, in its tone: "Behind target", "Missed", "On track". */
export function Pill({ state, tone, children, title }: { state?: PillState; tone?: Tone | 'aside'; children?: ReactNode; title?: string }) {
  const [t, words] = state ? STATE_PILL[state] : [tone ?? 'mute', ''];
  const c = TONES[t];
  const said = children ?? words;
  return (
    <span data-lt-pill title={title ?? (typeof said === 'string' ? said : undefined)} style={{ ...PILL, color: c.fg, background: c.bg }}>
      {said}
    </span>
  );
}

/** A short mark set apart, a code or a number: "4.4.3". */
export const Chip = ({ children, title }: { children: string; title?: string }) => (
  <span title={title} style={{ ...PILL, borderRadius: 4, padding: '1px 6px', fontFamily: FONT.clock, fontWeight: 600, color: TT.ink, background: TT.surface, border: `1px solid ${TT.line}` }}>
    {children}
  </span>
);

/** A task's flags, in the artifact's order. */
export function Flags({ flags }: { flags: readonly Flag[] }) {
  if (!flags.length) return null;
  return (
    <span style={{ display: 'inline-flex', gap: 4, flexWrap: 'wrap', alignItems: 'center', maxWidth: '100%', minWidth: 0 }}>
      {flags.map((f, i) => (f.tone === 'chip' ? <Chip key={i} title={f.title}>{f.text}</Chip> : <Pill key={i} tone={f.tone} title={f.title}>{f.text}</Pill>))}
    </span>
  );
}

/** A task's priority, when it has one. */
export const PrioPill = ({ t }: { t: TrackerTask }) =>
  t.priority === 'high' ? <Pill tone="bad">High priority</Pill> : t.priority === 'low' ? <Pill tone="mute">Low priority</Pill> : null;

/** A task's status as a pill. */
export const StatusPill = ({ t }: { t: TrackerTask }) => <Pill tone={statusTone(t.status)}>{STATUS[t.status]}</Pill>;

/** Words for a screen reader alone. */
export const SR: CSSProperties = { position: 'absolute', width: 1, height: 1, overflow: 'hidden', clipPath: 'inset(50%)', whiteSpace: 'nowrap' };
const DOT: CSSProperties = { width: 20, height: 20, borderRadius: 10, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, fontWeight: 700, fontStyle: 'normal', flexShrink: 0 };

/** Someone, as the round, filled initial and their name (`first`: their first name, as a week's card shows them); "No owner" for no one. */
export function Who({ id, short = false, first = false }: { id: string | null | undefined; short?: boolean; first?: boolean }) {
  const { m } = useTrackerCtx();
  const known = id && m.all.names[id];
  if (!known) {
    return short ? null : (
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: TT.muted, fontSize: 13 }}>
        <i aria-hidden style={{ ...DOT, background: TT.ghost, color: TT.surface }}>–</i>No owner
      </span>
    );
  }
  const name = m.name(id);
  return (
    <span title={name} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, color: TT.ink, minWidth: 0 }}>
      <i aria-hidden style={{ ...DOT, background: personColor(personSlot(m, id)), color: TT.personInk }}>{initial(name)}</i>
      {short ? <span style={SR}>{name}</span> : <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{first ? name.trim().split(/\s+/)[0] : name}</span>}
    </span>
  );
}

/** A goal's name with its colour. */
export const GoalTag = ({ g }: { g: TrackerGoal }) => (
  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: TT.ink }}>
    <i aria-hidden style={{ width: 10, height: 10, borderRadius: 3, background: goalColor(g) }} />
    {g.name}
  </span>
);

/** Done, in progress and to go, as one bar. */
export function SegBar({ done, doing, total }: { done: number; doing: number; total: number }) {
  if (!total) return <span style={{ fontSize: 12, color: TT.faint }}>No tasks</span>;
  const rest = total - done - doing;
  // In progress is striped, as the artifact draws it, so a bar of work under way never reads as finished.
  return (
    <span role="img" aria-label={`${done} done, ${doing} in progress, ${rest} to go`} style={{ display: 'flex', gap: 2, height: 8, borderRadius: 4, overflow: 'hidden', background: TT.hair, minWidth: 60, flex: 1 }}>
      {done ? <i style={{ flex: done, background: TT.good }} /> : null}
      {doing ? <i style={{ flex: doing, background: `repeating-linear-gradient(135deg, ${TT.accent} 0 3px, color-mix(in oklch, ${TT.accent} 30%, ${TT.surface}) 3px 6px)` }} /> : null}
      {rest ? <i style={{ flex: rest }} /> : null}
    </span>
  );
}

/** A state's colour as a fill (a swatch, a bar, a dot); in progress in `doing`, a goal's colour where there is one. */
export const statusFill = (status: TrackerTask['status'], doing: string = TT.accent, none: string = TT.ghost): string =>
  status === 'done' ? TT.good : status === 'approved' ? TT.approved : status === 'qa' ? TT.qa : status === 'doing' ? doing : status === 'decide' ? TT.warnFill : none;

/** A status dot: not started, in progress, ready for QA, approved, done, needs a decision. */
export const StatusDot = ({ status }: { status: TrackerTask['status'] }) => (
  <span
    title={STATUS[status]}
    aria-hidden
    style={{
      width: 10,
      height: 10,
      borderRadius: 5,
      flexShrink: 0,
      border: `2px solid ${statusFill(status)}`,
      background: status === 'done' || status === 'approved' || status === 'qa' ? statusFill(status) : status === 'doing' ? `color-mix(in oklch, ${TT.accent} 40%, ${TT.surface})` : TT.surface,
    }}
  />
);

/** The sparkle on a task Claude matched from a pull request. */
export const Spark = () => (
  <svg viewBox="0 0 16 16" width="10" height="10" aria-hidden style={{ flexShrink: 0, color: TT.accent }}>
    <path d="M8 1.5l1.6 4.9 4.9 1.6-4.9 1.6L8 14.5l-1.6-4.9L1.5 8l4.9-1.6z" fill="currentColor" />
  </svg>
);

/**
 * One task as a line of a list (a goal's, a module's, an owner's): its
 * dot, its title (a press: to the road if it is on it, else its editor), its
 * owner, its dates and flags; `mini` leaves out the owner and flags.
 */
export function TaskLine({ t, mini = false }: { t: TrackerTask; mini?: boolean }) {
  const ctx = useTrackerCtx();
  const dates = t.start && t.end && t.start !== t.end ? `${fmt(t.start)}–${fmt(t.end)}` : fmt(t.end || t.start);
  // On a phone the owner and the flags go under the title and dates.
  const phone = usePhone();
  return (
    <li data-lt-task={t.id} style={{ display: 'grid', gridTemplateColumns: mini || phone ? '14px minmax(0,1fr) auto' : '14px minmax(0,2fr) minmax(0,1fr) auto minmax(0,1.4fr)', alignItems: 'center', gap: phone ? '4px 10px' : 10, padding: phone ? '8px 0' : '6px 0', borderTop: `1px solid ${TT.hair}` }}>
      <StatusDot status={t.status} />
      <Press
        className="lt-press lt-bare"
        title={`${t.title} (${STATUS[t.status]})`}
        onClick={() => ((t.start || t.end) && t.goal ? ctx.focusTask(t.id) : ctx.open('tasks', t.id))}
        style={{ textAlign: 'left', fontSize: 13, color: TT.ink, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', display: 'flex', gap: 4, alignItems: 'center' }}>
        {isAgentMatch(t) ? <Spark /> : null}
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{t.title}</span>
      </Press>
      {mini || phone ? null : <Who id={t.owner} />}
      <span style={{ fontFamily: FONT.clock, fontSize: 13, color: TT.muted, whiteSpace: 'nowrap' }}>{dates}</span>
      {mini ? null : phone ? (
        <span style={{ gridColumn: '2 / -1', display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', minWidth: 0 }}><Who id={t.owner} /><Flags flags={taskFlags(ctx.m, t)} /></span>
      ) : <Flags flags={taskFlags(ctx.m, t)} />}
    </li>
  );
}

/** A card of the Tracker's, the house's hairline box. */
export const TCARD: CSSProperties = { background: TT.surface, border: `1px solid ${TT.line}`, borderRadius: 12, padding: '14px 16px', minWidth: 0 };
/** A section's head: its heading, with a line or presses on the right. */
export function Head({ id, title, level = 2, aside }: { id?: string; title: string; level?: 2 | 3; aside?: ReactNode }) {
  const H = level === 2 ? 'h2' : 'h3';
  return (
    <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', margin: '4px 2px 10px' }}>
      <H id={id} className="lt-h" style={{ fontSize: level === 2 ? 18 : 15, fontWeight: 700, color: TT.ink, margin: 0 }}>{title}</H>
      {aside ? <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>{aside}</div> : null}
    </div>
  );
}
/** Small words under a heading or beside a tally. */
/** When the agent ran or copied something, as a person reads it: the day and the time, the date too, so a run weeks old doesn't read as this week's. */
export const ranOn = (iso: string) => new Date(iso).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
export const Foot = ({ children, style }: { children: ReactNode; style?: CSSProperties }) => <span style={{ fontSize: 13, color: TT.muted, ...style }}>{children}</span>;
/** Nothing to show, in words, with a press to add one. */
export function Empty({ title, body, add }: { title: string; body: string; add?: () => void }) {
  return (
    <div style={{ padding: '14px 4px', display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'flex-start' }}>
      <b style={{ fontSize: 14, color: TT.ink }}>{title}</b>
      <span style={{ fontSize: 13, color: TT.muted }}>{body}</span>
      {add ? <Press className="lt-press lt-out" onClick={add} style={{ marginTop: 6, ...SMALL_BTN }}>Add one</Press> : null}
    </div>
  );
}
/** A small outlined press. */
export const SMALL_BTN: CSSProperties = { height: 32, borderRadius: 8, border: `1px solid ${TT.line}`, background: TT.surface, color: TT.ink, padding: '0 12px', fontSize: 13, fontWeight: 600, whiteSpace: 'nowrap', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6, boxSizing: 'border-box', lineHeight: 1 };
/** One of a row of choices, pressed when it is the one chosen (Scope's ways to break the scope apart, a module's tab's own). */
export function Choice({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <Press className="lt-press lt-out" aria-pressed={on} onClick={onClick} style={{ ...SMALL_BTN, background: on ? TT.head : TT.surface, borderColor: on ? TT.ink : TT.line }}>
      {children}
    </Press>
  );
}
/** A link-like press in running text. */
export const LINK_BTN: CSSProperties = { color: TT.accent, fontSize: 13, fontWeight: 600, textDecoration: 'underline', textUnderlineOffset: 2, padding: 0, background: 'none' };

/** A message at the window's foot for a few seconds, and said out loud. */
export function useToast(): { toast: (message: string) => void; frame: ReactNode } {
  const [message, setMessage] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const toast = useCallback((text: string) => {
    setMessage(text);
    announce(text);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setMessage(null), 3200);
  }, []);
  const frame = message ? (
    <ToastFrame>
      <div data-lt-toast style={{ background: TT.ink, color: TT.surface, borderRadius: 10, padding: '10px 16px', fontSize: 14, fontWeight: 600, boxShadow: '0 8px 24px rgba(20,41,58,0.25)' }}>{message}</div>
    </ToastFrame>
  ) : null;
  return { toast, frame };
}
