import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';

import { useMyPassword, useProject, useSignOut } from '../api/session.ts';
import { useSaveTrackerItem, useTracker } from '../api/tracker.ts';
import type { Ability, Person, TrackerItem, TrackerKind, TrackerLink, TrackerTask } from '../api/types.ts';
import { dayOf } from '../lib/dates.ts';
import { messageOf } from '../lib/format.ts';
import { engViews, type EngView, type TrackerMode } from '../lib/eng.ts';
import { calendarOf, currentWeekTab, itemById, kindsOf, modelOf, paceModel } from '../lib/tracker.ts';
import { switcherShown } from '../lib/trackers.ts';
import { navigate, useLocation } from '../nav.ts';
import { readThemeChoice, saveThemeChoice } from '../ui/choices.ts';
import { FONT, GUTTER, HousePage, LoadFailedCard, LoadingCard, PHONE_GUTTER, Press } from '../ui/house.tsx';
import { usePhone } from '../ui/use-wide.ts';
import { KeysDialog } from './keys.tsx';
import { MODULES, MODULE_TABS, type ModuleTab, useShownModules } from './modules.ts';
import { TrackerEditor, editKindOf, itemKindsOf } from './editor.tsx';
import { EngBody } from './eng.tsx';
import { TrackerOverall } from './overall.tsx';
import { PasswordDialog } from './password.tsx';
import { PeopleDialog } from './people.tsx';
import { TrackerScope } from './scope.tsx';
import { ProjectSettingsDialog } from './settings.tsx';
import { INK, TT, shownTheme, type ThemeChoice } from './theme.ts';
import { TrackerSwitcher } from './trackers.tsx';
import { SMALL_BTN, TrackerContext, useToast, type TrackerCtx } from './ui.tsx';
import { TrackerWeek } from './week.tsx';

/**
 * The Tracker's tabs, each a page of its own: the plan's four, then the modules' tabs (`ModuleTab`) for whoever each
 * is shown to, then, for staff (`eng.read`), Engineering in a project's Tracker, or Portfolio and Velocity in the
 * company's. A module's tab is named by its `view`.
 */
export type TrackerView = 'overall' | 'week' | 'scope' | EngView | (string & {});
export const HREF: Readonly<Record<string, string>> = {
  overall: '/', week: '/week', scope: '/scope',
  ...Object.fromEntries(MODULE_TABS.map((t) => [t.view, t.path])),
  engineering: '/engineering', portfolio: '/portfolio', velocity: '/velocity',
};
const PLAN_VIEWS: readonly TrackerView[] = ['overall', 'week', 'scope'];
/** The address's keys that open an item where the page is (`?task=`, `?goal=`, and each module tab's `jumps`). */
const JUMPS: readonly string[] = ['task', 'goal', ...MODULE_TABS.flatMap((t) => t.jumps ?? [])];
/**
 * The Tracker's tabs for the person: a project's plan, the modules' tabs shown to them (`shown`, by view), then
 * Engineering for staff (`eng.read`); the company's Tracker holds no plan of its own, so its tabs are Portfolio and
 * Velocity alone.
 */
export const viewsOf = (mayReadEng: boolean, mode: TrackerMode, shown: readonly TrackerView[] = []): readonly TrackerView[] =>
  mode === 'company' ? engViews(mayReadEng, mode) : [...PLAN_VIEWS, ...shown, ...engViews(mayReadEng, mode)];
const isEng = (v: TrackerView): v is EngView => v === 'engineering' || v === 'portfolio' || v === 'velocity';
const ENG_LABEL: Readonly<Record<EngView, string>> = { engineering: 'Engineering', portfolio: 'Portfolio', velocity: 'Velocity' };
/** A tab reached by an arrow key: each tab is a page, so the page it opens gives its own tab the focus. */
let focusTab: TrackerView | null = null;

/**
 * The Tracker: a project's goals, this week and the scope, and its
 * modules' tabs. Its tabs are pages (`/`, `/week`, `/scope`, and each
 * module tab's path): the arrow keys
 * move between them, and a switch starts at the top. It reads everything in
 * one call, again every 10 seconds (`useTracker`), and the project's settings
 * (`useProject`), whose calendar every rule reads; every rule is
 * `lib/tracker.ts`'s. A jump to an item on another tab is in the address
 * (`?task=`, `?goal=`, and a module tab's own). What the person may do is their abilities'. Staff (`trackers.read`) have the
 * switcher to every other Tracker the team runs (`trackers`, none for anyone else), beside the title or under Menu.
 */
export function TrackerPage({ view, person, mode = 'project', help = null, trackers = [] }: { view: TrackerView; person: Person; mode?: TrackerMode; help?: string | null; trackers?: readonly TrackerLink[] }) {
  const { search } = useLocation();
  const params: Readonly<Record<string, string | undefined>> = Object.fromEntries(JUMPS.map((k) => [k, search.get(k) ?? undefined]));
  const tracker = useTracker();
  const project = useProject();
  const save = useSaveTrackerItem();
  const signOut = useSignOut();
  const { toast, frame } = useToast();
  const [today] = useState(() => dayOf(new Date()));
  const [editing, setEditing] = useState<{ kind: string; id: string | null; preset: Record<string, unknown> } | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [peopleOpen, setPeopleOpen] = useState(false);
  // The keys for one's own Claude Code, and the modules shown here (tracker/modules.ts) with the one whose dialog is open.
  const [keysOpen, setKeysOpen] = useState(false);
  const modules = useShownModules();
  // Their parts of the rules: the same list while the same modules are shown.
  const shownKey = MODULES.map((m) => (modules.includes(m) ? 1 : 0)).join('');
  const rules = useMemo(() => MODULES.filter((_, i) => shownKey[i] === '1').flatMap((m) => (m.rules ? [m.rules] : [])), [shownKey]);
  const pressed = modules.flatMap((m) => (m.press ? [m.press] : []));
  const [moduleOpen, setModuleOpen] = useState<string | null>(null);
  const OpenDialog = pressed.find((p) => p.key === moduleOpen)?.Dialog;
  // One's own password, for someone who signs in with one.
  const hasPassword = useMyPassword().data?.has === true;
  const [passwordOpen, setPasswordOpen] = useState(false);
  // On a phone the header's presses fold under Menu, and the tabs are one row that scrolls sideways.
  const phone = usePhone();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const tabRow = useRef<HTMLDivElement>(null);
  const [jump, setJump] = useState<{ [key: string]: string | number | undefined; n: number }>({ ...params, n: 0 });
  const body = useRef<HTMLDivElement>(null);
  const tabs = useRef(new Map<TrackerView, HTMLButtonElement>());
  const may = (ability: Ability) => person.abilities.includes(ability);
  // The modules' tabs shown to the person where their module is, each one's name and count asked on every render (hooks,
  // the count told whether it is shown).
  const tabShown = MODULE_TABS.map((t) => modules.some((m) => m.tab === t) && t.shown(person.abilities, mode));
  const tabLabel = MODULE_TABS.map((t) => t.useLabel?.() ?? t.label);
  const tabCount = MODULE_TABS.map((t, i) => t.useCount?.(tabShown[i]) ?? 0);
  /** A module tab's keys of the address, as the page read them. */
  const jumpsOf = (t: ModuleTab) => Object.fromEntries((t.jumps ?? []).map((k) => [k, jump[k] as string | undefined]));
  const VIEWS = viewsOf(may('eng.read'), mode, MODULE_TABS.filter((_, i) => tabShown[i]).map((t) => t.view));
  const tabbed = VIEWS.includes(view);
  // Light or dark: the computer's setting until the person chooses (kept in this browser).
  const [choice, setChoice] = useState<ThemeChoice>(() => readThemeChoice());
  const [shown, setShown] = useState<'light' | 'dark'>(() => shownTheme(readThemeChoice()));
  useEffect(() => {
    if (choice || typeof matchMedia !== 'function') return;
    const q = matchMedia('(prefers-color-scheme: dark)');
    const follow = () => setShown(q.matches ? 'dark' : 'light');
    q.addEventListener('change', follow);
    return () => q.removeEventListener('change', follow);
  }, [choice]);
  const flipTheme = () => {
    const next = shown === 'dark' ? 'light' : 'dark';
    saveThemeChoice(next);
    setChoice(next);
    setShown(next);
  };

  // A tab reached by an arrow key keeps the keyboard on the tabs.
  useEffect(() => {
    if (focusTab !== view) return;
    focusTab = null;
    tabs.current.get(view)?.focus();
  }, [view]);

  // The menu closes on Escape (the focus back on Menu) and on a press outside the header.
  const header = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!menuOpen) return;
    const key = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setMenuOpen(false);
      menuButton.current?.focus();
    };
    const press = (e: PointerEvent) => {
      if (!header.current?.contains(e.target as Node | null)) setMenuOpen(false);
    };
    document.addEventListener('keydown', key);
    document.addEventListener('pointerdown', press, true);
    return () => {
      document.removeEventListener('keydown', key);
      document.removeEventListener('pointerdown', press, true);
    };
  }, [menuOpen]);

  // On a phone the tab shown is scrolled into the row's view; the menu closes as the page changes.
  useEffect(() => {
    setMenuOpen(false);
    if (!phone) return;
    const tab = tabs.current.get(view);
    const row = tabRow.current;
    if (tab && row) row.scrollLeft = Math.max(0, tab.offsetLeft - (row.clientWidth - tab.offsetWidth) / 2);
  }, [view, phone]);

  // A switch of tab starts at its top, unless it came to show one item there.
  useEffect(() => {
    if (!JUMPS.some((k) => params[k])) body.current?.scrollTo({ top: 0 });
    setJump((j) => ({ ...params, n: j.n + 1 }));
    // Each of the address's keys is a dependency of its own.
  }, [view, ...JUMPS.map((k) => params[k])]);

  const cal = useMemo(() => (project.data ? calendarOf(project.data, tracker.data, today, rules) : null), [project.data, tracker.data, today, rules]);
  // The person signed in is always known by name here, whether or not an item names them (a client's own comment).
  const model = useMemo(
    () => (tracker.data && cal ? modelOf({ ...tracker.data, names: { [person.id]: person.name, ...tracker.data.names } }, today, cal) : null),
    [tracker.data, today, cal, person.id, person.name],
  );
  const pace = useMemo(() => (model ? paceModel(model) : null), [model]);
  const name = project.data && project.data.version > 0 ? `${cal?.name ?? ''} Tracker` : 'Tracker';
  const label = (v: TrackerView) => (isEng(v) ? ENG_LABEL[v] : v === 'overall' ? 'Overall' : v === 'week' ? (cal ? currentWeekTab(cal, today) : 'This week') : v === 'scope' ? 'Scope' : (tabLabel[MODULE_TABS.findIndex((t) => t.view === v)] ?? ''));

  useEffect(() => {
    document.title = `${label(view)} · ${name}`;
  });

  const ctx: TrackerCtx | null = model && pace && project.data ? {
    m: model,
    pace,
    project: project.data,
    me: person.id,
    may,
    canWrite: may('item.write'),
    canComment: may('comment.write'),
    modules,
    open: (kind, id, preset = {}) => {
      // A kind of item the calls name (`tasks`) opens the editor's kind for the item; else it names the editor's kind.
      if (!kindsOf(model.cal).includes(kind)) return setEditing({ kind, id, preset });
      const item = id ? (itemById(model, id) as TrackerItem | null) : null;
      setEditing({ kind: editKindOf(itemKindsOf(modules.flatMap((x) => (x.items ? [x.items] : []))), kind as TrackerKind, item).key, id, preset });
    },
    openSettings: () => setSettingsOpen(true),
    focusTask: (id) => {
      if (view === 'overall') setJump((j) => ({ task: id, n: j.n + 1 }));
      else navigate(`/?task=${encodeURIComponent(id)}`);
    },
    openGoal: (id) => {
      if (view === 'overall') setJump((j) => ({ goal: id, n: j.n + 1 }));
      else navigate(`/?goal=${encodeURIComponent(id)}`);
    },
    claim: async (t: TrackerTask) => {
      try {
        await save.mutateAsync({ kind: 'tasks', id: t.id, fields: { owner: person.id }, ifVersion: t.version });
        toast(`It’s yours: ${t.title}`);
      } catch (err) {
        toast(messageOf(err, 'That didn’t save. Check your connection and try again.'));
      }
    },
    toast,
  } : null;

  const go = (v: TrackerView) => navigate(HREF[v]);
  const onKey = (e: KeyboardEvent, i: number) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const next = VIEWS[(i + (e.key === 'ArrowRight' ? 1 : VIEWS.length - 1)) % VIEWS.length];
    focusTab = next;
    go(next);
  };
  const failed = !isEng(view) && ((tracker.isError && !tracker.data) || (project.isError && !project.data));
  // + Add is the plan's: the company's Tracker, which has none, has no + Add.
  const add = ctx?.canWrite && mode !== 'company' ? () => ctx.open('tasks', null, view === 'week' ? { week: model?.thisWeek } : {}) : null;
  // The header's presses, under Menu on a phone, in the order the desktop header shows them. Help is a link to the
  // team guide, in a new tab, for staff alone (`/api/me`'s `help`: the server sends it only to those who may read it).
  const presses: { key: string; label: string; go: () => void; href?: string; dialog?: boolean; disabled?: boolean; icon?: ReactNode; data?: Record<string, string> }[] = [
    ...(ctx && hasPassword ? [{ key: 'password', label: 'Password', go: () => setPasswordOpen(true), dialog: true, data: { 'data-lt-password-open': '' } }] : []),
    ...(ctx ? [{ key: 'keys', label: 'Claude Code', go: () => setKeysOpen(true), dialog: true, data: { 'data-lt-keys-open': '' } }] : []),
    ...(ctx ? pressed.map((p) => ({ key: p.key, label: p.label, go: () => setModuleOpen(p.key), dialog: true, ...(p.attribute ? { data: { [p.attribute]: '' } } : {}) })) : []),
    ...(ctx && may('people.invite') ? [{ key: 'people', label: 'People', go: () => setPeopleOpen(true), dialog: true }] : []),
    ...(ctx && may('project.change') ? [{ key: 'settings', label: 'Project settings', go: () => setSettingsOpen(true), dialog: true }] : []),
    ...(help ? [{ key: 'help', label: 'Help', href: help, go: () => setMenuOpen(false) }] : []),
    { key: 'theme', label: shown === 'dark' ? 'Light theme' : 'Dark theme', go: flipTheme, icon: shown === 'dark' ? <SunIcon /> : <MoonIcon />, data: { 'data-lt-theme-toggle': '' } },
    { key: 'sign-out', label: 'Sign out', go: () => signOut.mutate(), disabled: signOut.isPending },
  ];
  /** A press under Menu: the menu closes and the focus goes back to Menu, where a dialog it opens gives it back. */
  const fromMenu = (go: () => void) => {
    setMenuOpen(false);
    menuButton.current?.focus();
    go();
  };
  const summary = project.data?.summary.trim();
  const switcher = switcherShown(trackers);

  return (
    <HousePage>
      <div data-lt-tracker data-lt-theme={choice ?? undefined} data-lt-theme-shown={shown} style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
        <header ref={header} style={{ flexShrink: 0, padding: `${phone ? 12 : 18}px ${phone ? PHONE_GUTTER : GUTTER} 0`, background: TT.surface, borderBottom: `1px solid ${TT.line}`, display: 'flex', flexDirection: 'column', gap: phone ? 8 : 12 }}>
          {phone ? (
            <>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
                  <h1 className="lt-h" style={{ fontSize: 20, lineHeight: '26px', fontWeight: 700, color: TT.ink, margin: 0, overflowWrap: 'anywhere' }}>{name}</h1>
                  {summary ? <span style={{ fontSize: 12, color: TT.muted, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{summary}</span> : null}
                </div>
                {add ? <Press className="lt-press lt-primary" onClick={add} style={{ ...SMALL_BTN, background: INK, color: '#fff', borderColor: INK }}>+ Add</Press> : null}
                <Press
                  ref={menuButton}
                  className="lt-press lt-out"
                  aria-expanded={menuOpen}
                  aria-controls="lt-tracker-menu"
                  data-lt-menu-open
                  onClick={() => setMenuOpen(!menuOpen)}
                  style={SMALL_BTN}>
                  <MenuIcon />
                  Menu
                </Press>
              </div>
              {menuOpen ? (
                <div
                  id="lt-tracker-menu"
                  data-lt-menu
                  style={{ display: 'flex', flexDirection: 'column', gap: 6, paddingBottom: 6, maxHeight: 'calc(100dvh - 140px)', overflowY: 'auto', overscrollBehavior: 'contain' }}>
                  <span data-lt-signed-in style={{ fontSize: 13, color: TT.muted, padding: '0 2px' }}>{person.name}</span>
                  {switcher ? <TrackerSwitcher trackers={trackers} inline /> : null}
                  {presses.map((b) => (b.href ? (
                    <HelpLink key={b.key} href={b.href} onClick={b.go} style={{ ...SMALL_BTN, height: 44, justifyContent: 'flex-start', width: '100%' }} />
                  ) : (
                    <Press key={b.key} className="lt-press lt-out" aria-haspopup={b.dialog ? 'dialog' : undefined} disabled={b.disabled} onClick={() => fromMenu(b.go)} style={{ ...SMALL_BTN, height: 44, justifyContent: 'flex-start', width: '100%' }} {...b.data}>
                      {b.icon}
                      {b.label}
                    </Press>
                  )))}
                </div>
              ) : null}
            </>
          ) : (
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <h1 className="lt-h" style={{ fontSize: 28, fontWeight: 700, color: TT.ink, margin: 0 }}>{name}</h1>
            {switcher ? <TrackerSwitcher trackers={trackers} /> : null}
            {summary ? <span style={{ fontSize: 13, color: TT.muted }}>{summary}</span> : null}
            <span style={{ flex: 1 }} />
            <span data-lt-signed-in style={{ fontSize: 13, color: TT.muted }}>{person.name}</span>
            {ctx && hasPassword ? <Press className="lt-press lt-out" aria-haspopup="dialog" data-lt-password-open onClick={() => setPasswordOpen(true)} style={{ ...SMALL_BTN, height: 36 }}>Password</Press> : null}
            <Press className="lt-press lt-out" disabled={signOut.isPending} onClick={() => signOut.mutate()} style={{ ...SMALL_BTN, height: 36 }}>Sign out</Press>
            <Press
              className="lt-press lt-out"
              aria-label={shown === 'dark' ? 'Light theme for the Tracker' : 'Dark theme for the Tracker'}
              title={shown === 'dark' ? 'Light theme' : 'Dark theme'}
              data-lt-theme-toggle
              onClick={flipTheme}
              style={{ ...SMALL_BTN, width: 36, height: 36, padding: 0, borderRadius: 18 }}>
              {shown === 'dark' ? <SunIcon /> : <MoonIcon />}
            </Press>
            {ctx ? <Press className="lt-press lt-out" aria-haspopup="dialog" data-lt-keys-open onClick={() => setKeysOpen(true)} style={{ ...SMALL_BTN, height: 36 }}>Claude Code</Press> : null}
            {ctx ? pressed.map((p) => <Press key={p.key} className="lt-press lt-out" aria-haspopup="dialog" {...(p.attribute ? { [p.attribute]: true } : {})} onClick={() => setModuleOpen(p.key)} style={{ ...SMALL_BTN, height: 36 }}>{p.label}</Press>) : null}
            {ctx && may('people.invite') ? <Press className="lt-press lt-out" aria-haspopup="dialog" onClick={() => setPeopleOpen(true)} style={{ ...SMALL_BTN, height: 36 }}>People</Press> : null}
            {ctx && may('project.change') ? <Press className="lt-press lt-out" aria-haspopup="dialog" onClick={() => setSettingsOpen(true)} style={{ ...SMALL_BTN, height: 36 }}>Project settings</Press> : null}
            {help ? <HelpLink href={help} style={{ ...SMALL_BTN, height: 36 }} /> : null}
            {add ? <Press className="lt-press lt-primary" onClick={add} style={{ ...SMALL_BTN, height: 36, background: INK, color: '#fff', borderColor: INK }}>+ Add</Press> : null}
          </div>
          )}
          <div ref={tabRow} role="tablist" aria-label="The Tracker" style={phone ? { display: 'flex', gap: 0, flexWrap: 'nowrap', overflowX: 'auto', margin: `0 -${PHONE_GUTTER}`, padding: `0 ${PHONE_GUTTER}`, scrollbarWidth: 'none' } : { display: 'flex', gap: 4, flexWrap: 'wrap' }}>
            {VIEWS.map((v, i) => (
              <Press
                key={v}
                ref={(n) => { if (n) tabs.current.set(v, n); }}
                role="tab"
                id={`lt-tracker-tab-${v}`}
                aria-selected={view === v}
                aria-controls="lt-tracker-body"
                tabIndex={view === v ? 0 : -1}
                className="lt-press lt-bare"
                onClick={() => go(v)}
                onKeyDown={(e) => onKey(e, i)}
                style={{ padding: phone ? '11px 12px 10px' : '8px 14px', fontSize: 14, fontWeight: 600, color: view === v ? TT.ink : TT.muted, borderBottom: `3px solid ${view === v ? INK : 'transparent'}`, display: 'inline-flex', gap: 6, alignItems: 'center', ...(phone ? { whiteSpace: 'nowrap', flexShrink: 0 } : {}) }}>
                {label(v)}
                {MODULE_TABS.map((t, i) => (t.view === v && tabCount[i] ? <span key={t.view} {...(t.countAttribute ? { [t.countAttribute]: true } : {})} style={{ fontFamily: FONT.clock, fontSize: 12, padding: '0 6px', borderRadius: 999, background: TT.head, color: TT.ink }}>{tabCount[i]}</span> : null))}
              </Press>
            ))}
          </div>
        </header>
        <div
          ref={body}
          id="lt-tracker-body"
          role="tabpanel"
          aria-labelledby={tabbed ? `lt-tracker-tab-${view}` : undefined}
          aria-label={tabbed ? undefined : label(view)}
          tabIndex={0}
          data-lt-tracker-view={view}
          style={{ flex: 1, minHeight: 0, overflow: 'auto', padding: phone ? `16px ${PHONE_GUTTER} 24px` : `20px ${GUTTER} 32px`, background: TT.bg }}>
          {isEng(view) ? <EngBody view={view} mode={mode} mayRead={may('eng.read')} trackers={trackers} /> : null}
          {!isEng(view) && (tracker.isPending || project.isPending) && !failed ? <LoadingCard>Loading the plan…</LoadingCard> : null}
          {failed ? <LoadFailedCard text="The Tracker couldn’t be reached. Check your connection and try again." onRetry={() => { void tracker.refetch(); void project.refetch(); }} /> : null}
          {ctx ? (
            <TrackerContext.Provider value={ctx}>
              {view === 'overall' ? <TrackerOverall focus={{ task: jump.task as string | undefined, goal: jump.goal as string | undefined, n: jump.n }} /> : null}
              {view === 'week' ? <TrackerWeek /> : null}
              {view === 'scope' ? <TrackerScope /> : null}
              {MODULE_TABS.map((t, i) => (t.view === view && tabShown[i] ? <t.Panel key={t.view} jump={jumpsOf(t)} /> : null))}
              {editing ? <TrackerEditor key={`${editing.kind}-${editing.id}`} kind={editing.kind} id={editing.id} preset={editing.preset} onClose={() => setEditing(null)} /> : null}
              {settingsOpen ? <ProjectSettingsDialog onClose={() => setSettingsOpen(false)} /> : null}
              {peopleOpen ? <PeopleDialog onClose={() => setPeopleOpen(false)} /> : null}
              {OpenDialog ? <OpenDialog onClose={() => setModuleOpen(null)} /> : null}
              {keysOpen ? <KeysDialog also={modules.flatMap((m) => m.keyWords ?? [])} onClose={() => setKeysOpen(false)} /> : null}
              {passwordOpen ? <PasswordDialog onClose={() => setPasswordOpen(false)} /> : null}
            </TrackerContext.Provider>
          ) : null}
        </div>
      </div>
      {frame}
    </HousePage>
  );
}

/**
 * Help: the team guide, in a new tab, its address the server's (`HELP_URL`). It is sent to staff alone, so whoever
 * sees this link may read the guide; no referrer goes with it.
 */
export function HelpLink({ href, onClick, style }: { href: string; onClick?: () => void; style: CSSProperties }) {
  return (
    <a data-lt-help href={href} target="_blank" rel="noopener noreferrer" aria-label="Help: the team guide (opens in a new tab)" onClick={onClick} className="lt-press lt-out" style={{ ...style, textDecoration: 'none' }}>
      Help
    </a>
  );
}

/** Menu's three lines. */
const MenuIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
    <path d="M4 7h16M4 12h16M4 17h16" />
  </svg>
);

/** The toggle's faces: a sun to go light, a moon to go dark. */
const SunIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
  </svg>
);
const MoonIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
  </svg>
);
