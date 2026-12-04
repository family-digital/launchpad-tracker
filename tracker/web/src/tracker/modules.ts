/**
 * The modules these pages have: each file in `src/modules/` (none in a copy without that folder), its default export
 * one module, taken in its file's order by name when the pages are built. The server has its own half of each
 * (server/modules.js).
 */
import type { CSSProperties, ComponentType } from 'react';

import type { AgentScope, TrackerTask } from '../api/types.ts';
import type { TrackerMode } from '../lib/eng.ts';
import type { AddedList, AddedSetting } from '../lib/project-settings.ts';
import type { RulesPart } from '../lib/tracker.ts';
import type { ImportKind } from '../lib/tracker-import.ts';
import type { ItemParts } from './editor.tsx';

/**
 * A tab of a module's own, a page at `path`: after the plan's own tabs and before Engineering, the modules' tabs in the
 * order of their `rank`. Shown to whoever `shown` says (from their abilities, on this kind of Tracker), where its module
 * is (`TrackerModule.useShown`); an address of it opened by anyone else goes to the Tracker's home. `useLabel`, a hook
 * called on every render, names it where its name is the project's own word (else `label`). `useCount`, a hook called
 * on every render with whether the tab is shown, gives the number beside its label (none at 0), marked by
 * `countAttribute`. `jumps` are the address's keys that open one of its items (`?c=`): its `Panel` is handed them as
 * the page reads them (`jump`), and a tab opened with one doesn't start at its top.
 */
export type ModuleTab = {
  view: string;
  path: string;
  label: string;
  useLabel?: () => string;
  rank: number;
  shown: (abilities: readonly string[], mode: TrackerMode) => boolean;
  useCount?: (shown: boolean) => number;
  countAttribute?: `data-${string}`;
  jumps?: readonly string[];
  Panel: ComponentType<{ jump: Readonly<Record<string, string | undefined>> }>;
};

/**
 * A text setting of the project's a module adds (`AddedSetting`), as Project settings shows it: after the field whose
 * key is `after`, with its placeholder and hint, across the dialog when `wide`.
 */
export type ModuleSetting = AddedSetting & { after: string; placeholder?: string; hint?: string; wide?: boolean };

/** A module's part of the pages, each part optional. */
export type TrackerModule = {
  /**
   * Whether this Tracker has the module for the person: a hook, called on every render of the page (so it may ask the
   * server), false where it is off. Without one, it is on.
   */
  useShown?: () => boolean;
  /**
   * A press of its own in the header, beside Claude Code (under Menu on a phone), that opens its dialog: its label,
   * the data attribute that marks it (`data-…`), and the dialog. Shown where the module is.
   */
  press?: { key: string; label: string; attribute?: `data-${string}`; Dialog: ComponentType<{ onClose: () => void }> };
  /** What it lets a person's own Claude Code do besides read and comment, in a few words, where the module is shown. */
  keyWords?: string;
  /** What an agent (a program on a key of its own) can't do of the module's, in a few words, said in Agents. */
  agentsCant?: string;
  /** Its tab (`ModuleTab`). */
  tab?: ModuleTab;
  /** An agent scope of its own (the server's `newScopes`): its name as People offers it, and what it lets an agent do. */
  agentScope?: { scope: AgentScope; label: string; says: string };
  /** What an agent that works the plan also does of the module's, in a few words, said in People. */
  workAlso?: string;
  /** Text settings of the project's (the server's `settings.texts`), in Project settings. */
  settings?: readonly ModuleSetting[];
  /** Lists of the project's dates (the server's `settings.lists`), in Project settings after the plan's dates. */
  lists?: readonly AddedList[];
  /** Collections of its own an artifact's daily copy may hold (the server's run fields with a `collection`). */
  collections?: readonly string[];
  /** Kinds of item an import brings in of its own, or collections it adds to the plan's (`ImportKind`). */
  imports?: readonly ImportKind[];
  /** Its part of the rules (`RulesPart`, lib/tracker.ts): handed to the calendar where the module is shown. */
  rules?: RulesPart;
  /** Kinds of item of its own in the item editor and + Add, and fields of its own on the editor's kinds (`ItemParts`). */
  items?: ItemParts;
  /** A part of its own in the road's task panel, after who has it: its heading in the panel's `label` style. */
  TaskPart?: ComponentType<{ t: TrackerTask; label: CSSProperties }>;
};

const found = import.meta.glob<{ default: TrackerModule }>('../modules/*.tsx', { eager: true });

/** The modules, in their files' order. */
export const MODULES: readonly TrackerModule[] = Object.keys(found)
  .sort()
  .map((file) => found[file].default);

/** The modules' text settings, in the modules' order. */
export const MODULE_SETTINGS: readonly ModuleSetting[] = MODULES.flatMap((m) => m.settings ?? []);

/** The collections the modules add to a daily copy. */
export const MODULE_COLLECTIONS: readonly string[] = MODULES.flatMap((m) => m.collections ?? []);

/** The modules' tabs, in the order of their rank. */
export const MODULE_TABS: readonly ModuleTab[] = MODULES.flatMap((m) => (m.tab ? [m.tab] : [])).sort((a, b) => a.rank - b.rank);

/** The modules shown to the person here, each asked on every render (`useShown`): call it as a hook. */
export function useShownModules(): readonly TrackerModule[] {
  const shown = MODULES.map((m) => (m.useShown ? m.useShown() : true));
  return MODULES.filter((_, i) => shown[i]);
}
