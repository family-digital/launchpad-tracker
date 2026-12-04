/**
 * The person's choices this browser keeps for the pages (`lib/saved.ts`): the theme and the road's zoom. The older
 * names a Tracker kept them under, if it had any, are `choices-before.ts`'s, a file of a Tracker's own that the pages
 * take when it is there and do without when it isn't.
 */
import { readSaved, writeSaved, type ChoiceStorage } from '../lib/saved.ts';
import type { ThemeChoice } from '../tracker/theme.ts';

const optional = () => import.meta.glob<{ BEFORE: Record<string, string> }>('./choices-before.ts', { eager: true });

let before: Readonly<Record<string, string>> | undefined;
const olderNames = () => (before ??= Object.values(optional())[0]?.BEFORE ?? {});

const store = (): ChoiceStorage | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
};

/** A choice this browser keeps, or null. */
export const readChoice = (name: 'theme' | 'zoom') => readSaved(store(), name, olderNames());

/** Keeps a choice in this browser, for this visit alone where storage is refused. */
export const saveChoice = (name: 'theme' | 'zoom', value: string) => writeSaved(store(), name, value);

/** The person's theme in this browser, or null to follow the computer. */
export function readThemeChoice(): ThemeChoice {
  const x = readChoice('theme');
  return x === 'light' || x === 'dark' ? x : null;
}

/** Keeps the person's theme in this browser. */
export const saveThemeChoice = (x: 'light' | 'dark') => saveChoice('theme', x);
