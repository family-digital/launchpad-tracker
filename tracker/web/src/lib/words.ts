/**
 * What the project calls a client (its settings' `words`, docs/API.md, "The project's settings"), today's word
 * wherever it sets none: a page that names one asks here, so a project that sets nothing reads exactly as it always
 * has. A module reads the words it adds from the same settings.
 */
import type { ProjectSettings } from '../api/types.ts';

export type Words = { readonly client: string };

/** The words a project that sets none reads. */
export const DEFAULT_WORDS: Words = Object.freeze({ client: 'client' });

/** The project's words, each today's where it sets none (or the project hasn't loaded). */
export const wordsOf = (project?: Pick<ProjectSettings, 'words'> | null): Words => ({
  client: project?.words?.client || DEFAULT_WORDS.client,
});

/** A word as it starts a label or a sentence: "client" is "Client". */
export const capital = (word: string) => (word ? word.charAt(0).toUpperCase() + word.slice(1) : word);
