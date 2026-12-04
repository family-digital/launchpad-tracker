/**
 * The project's settings as the settings dialog holds them, and what a save
 * sends (`PUT /api/project`, docs/API.md): every field, a list row left wholly
 * blank dropped, and anything the server would refuse said in words first.
 * Pure, so it is tested without a browser (`project-settings.test.ts`); the
 * dialog is `tracker/settings.tsx`.
 */
import type { ProjectSettings } from '../api/types.ts';
import { isDay } from './dates.ts';

export type HoldRow = { from: string; to: string; label: string };
export type TargetRow = { date: string; label: string; short: string; major: boolean };
/** A row of a list of dates a module adds. */
export type DatedRow = { date: string; label: string; short: string };

/**
 * A text setting a module adds (src/modules, the server's `settings.texts`): its key in the settings, what the dialog
 * calls it, and its most characters.
 */
export type AddedSetting = { key: string; label: string; max: number };

/**
 * A list of the project's dates a module adds (src/modules, the server's `settings.lists`), each row a date, its name and
 * its short name: its key in the settings, what its rows are in an error (`what`, plural), and its most rows; what
 * the dialog calls it after the plan's dates (`title`, `hint`, its press `add`, one row `one`, a row's placeholders);
 * and what the charts call it: whose dates they are (`of`, "the plan" beside it), and the mark before its first
 * date's name (`mark`). The charts' key names it by its `title`.
 */
export type AddedList = {
  key: string;
  what: string;
  max: number;
  title: string;
  hint: string;
  add: string;
  one: string;
  placeholders: { label: string; short: string };
  of: string;
  mark: string;
};

/** The dialog's fields: text, '' for none. */
export type SettingsDraft = {
  name: string;
  summary: string;
  client: string;
  planOwner: string;
  start: string;
  paceFrom: string;
  /** The modules' text settings, by key. */
  added: Record<string, string>;
  holds: HoldRow[];
  targets: TargetRow[];
  /** The modules' lists of dates, by key. */
  lists: Record<string, DatedRow[]>;
};

/** What a save sends: every field of the settings, by the calls' names, and those the modules add. */
export type SettingsFields = Omit<ProjectSettings, 'version' | 'updatedAt' | 'updatedBy'> & { readonly [key: string]: unknown };

/** How long each text may be, and how many rows each list may hold: the server's limits. */
export const SETTINGS_LIMITS = Object.freeze({ name: 100, summary: 300, client: 100, planOwner: 100, label: 100, short: 30, holds: 10, targets: 12 });

/** The settings as the dialog opens them, with the text settings and lists of dates the modules add (`added`, `lists`). */
export function settingsDraftOf(p: ProjectSettings, added: readonly AddedSetting[] = [], lists: readonly AddedList[] = []): SettingsDraft {
  const all = p as unknown as Readonly<Record<string, unknown>>;
  return {
    name: p.version > 0 ? p.name : '',
    summary: p.summary,
    client: p.client,
    planOwner: p.planOwner,
    start: p.start ?? '',
    paceFrom: p.paceFrom ?? '',
    added: Object.fromEntries(added.map((a) => [a.key, typeof all[a.key] === 'string' ? (all[a.key] as string) : ''])),
    holds: p.holds.map((h) => ({ ...h })),
    targets: p.targets.map((t) => ({ ...t, major: t.major === true })),
    lists: Object.fromEntries(lists.map((l) => [l.key, Array.isArray(all[l.key]) ? (all[l.key] as DatedRow[]).map((c) => ({ ...c })) : []])),
  };
}

const blank = (row: Record<string, unknown>) => Object.values(row).every((v) => v === '' || v === false);
const tooLong = (what: string, text: string, max: number) => (text.length > max ? `${what} is at most ${max} characters.` : null);

/**
 * The draft as a save sends it, or the first thing wrong with it in words:
 * the project's name given, every text within its length, every date a date,
 * a hold ending no earlier than it starts, every date of the plan's and of a
 * module's lists with its label (its short name, left empty, is the label's first 30 characters, as the server
 * makes it), and no list longer than its limit. The modules' text settings (`added`) are checked after the project's
 * own, and sent last; their lists of dates (`lists`) after the plan's dates, and sent after them.
 */
export function settingsFieldsOf(d: SettingsDraft, added: readonly AddedSetting[] = [], lists: readonly AddedList[] = []): { fields: SettingsFields } | { error: string } {
  const L = SETTINGS_LIMITS;
  const t = (v: string) => v.trim();
  const name = t(d.name);
  if (!name) return { error: 'Give the project a name.' };
  const texts: [string, string, number][] = [
    ['The project’s name', name, L.name],
    ['The summary', t(d.summary), L.summary],
    ['The client', t(d.client), L.client],
    ['Whose plan it is', t(d.planOwner), L.planOwner],
    ...added.map((a): [string, string, number] => [a.label, t(d.added[a.key] ?? ''), a.max]),
  ];
  for (const [what, text, max] of texts) {
    const said = tooLong(what, text, max);
    if (said) return { error: said };
  }
  for (const [what, v] of [['Week 1', d.start], ['The pace’s first day', d.paceFrom]] as const) {
    if (t(v) && !isDay(t(v))) return { error: `${what} must be a date.` };
  }

  const holds = d.holds.filter((h) => !blank(h)).map((h) => ({ from: t(h.from), to: t(h.to), label: t(h.label) }));
  if (holds.length > L.holds) return { error: `At most ${L.holds} holds.` };
  for (const [i, h] of holds.entries()) {
    if (!isDay(h.from) || !isDay(h.to)) return { error: `Hold ${i + 1} needs the day it starts and the day it ends.` };
    if (h.to < h.from) return { error: `Hold ${i + 1} ends before it starts.` };
    const said = tooLong(`Hold ${i + 1}’s name`, h.label, L.label);
    if (said) return { error: said };
  }

  const dated = <R extends { date: string; label: string; short: string }>(rows: R[], what: string, max: number): { rows: R[] } | { error: string } => {
    const kept = rows.filter((r) => !blank(r)).map((r) => ({ ...r, date: t(r.date), label: t(r.label), short: t(r.short) || t(r.label).slice(0, L.short) }));
    if (kept.length > max) return { error: `At most ${max} of ${what}.` };
    for (const [i, r] of kept.entries()) {
      const n = `${what[0].toUpperCase()}${what.slice(1, -1)} ${i + 1}`;
      if (!isDay(r.date)) return { error: `${n} needs a date.` };
      if (!r.label) return { error: `${n} needs a name.` };
      const said = tooLong(`${n}’s name`, r.label, L.label) ?? tooLong(`${n}’s short name`, r.short, L.short);
      if (said) return { error: said };
    }
    return { rows: kept };
  };
  const targets = dated(d.targets, 'the plan’s dates', L.targets);
  if ('error' in targets) return targets;
  const listed: [string, DatedRow[]][] = [];
  for (const l of lists) {
    const made = dated(d.lists[l.key] ?? [], l.what, l.max);
    if ('error' in made) return made;
    listed.push([l.key, made.rows.map((r) => ({ date: r.date, label: r.label, short: r.short }))]);
  }

  return {
    fields: {
      name,
      summary: t(d.summary),
      client: t(d.client),
      planOwner: t(d.planOwner),
      start: t(d.start) || null,
      paceFrom: t(d.paceFrom) || null,
      holds,
      targets: targets.rows.map((r) => ({ date: r.date, label: r.label, short: r.short, major: r.major })),
      ...Object.fromEntries(listed),
      ...Object.fromEntries(added.map((a) => [a.key, t(d.added[a.key] ?? '')])),
    },
  };
}
