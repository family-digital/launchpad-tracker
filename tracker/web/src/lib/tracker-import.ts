/**
 * Importing the artifact from the Tracker's page: one of its daily copies
 * (`YYYY-MM-DD.json`) read in the browser, its shape checked before anything
 * is sent, its people matched to the Tracker's team by first name, and the
 * server's `leftEmpty` said in words. Pure, so it is tested without a browser
 * (`tracker-import.test.ts`); the page is `tracker/import.tsx`.
 */

/** The collections an export holds, each a list of `{ id, version, updatedAt, data }`; a module may add its own. */
const COLLECTIONS = ['goals', 'tasks', 'milestones', 'weeks', 'meta', 'people'] as const;

export type ArtifactDoc = { id: string; version?: number; updatedAt?: string | null; data: Record<string, unknown> };
export type ArtifactExport = { takenAt?: string; mode?: string; collections: Partial<Record<(typeof COLLECTIONS)[number], ArtifactDoc[]>> & Record<string, unknown> };

/**
 * A kind of item an import brings in (as the Tracker's calls name it, `kind`), in words (`one`, `many`), and the
 * collections of a copy it comes from. A module adds its own (`TrackerModule.imports`): to a kind of the plan's, its
 * collections join the plan's; any other kind is said after the plan's.
 */
export type ImportKind = { kind: string; one: string; many: string; collections: readonly string[] };

/** The plan's kinds: its goals, its tasks, and its dates, from the copy's milestones. */
const PLAN_IMPORTS: readonly ImportKind[] = [
  { kind: 'goals', one: 'goal', many: 'goals', collections: ['goals'] },
  { kind: 'tasks', one: 'task', many: 'tasks', collections: ['tasks'] },
  { kind: 'dates', one: 'date', many: 'dates', collections: ['milestones'] },
];

/** The kinds an import brings in: the plan's, then the modules' (`added`). */
export function importKinds(added: readonly ImportKind[] = []): ImportKind[] {
  const kinds = PLAN_IMPORTS.map((k) => ({ ...k, collections: [...k.collections] }));
  for (const a of added) {
    const own = kinds.find((k) => k.kind === a.kind);
    if (own) own.collections.push(...a.collections);
    else kinds.push({ ...a, collections: [...a.collections] });
  }
  return kinds;
}
const PLAIN = importKinds();

export const NOT_AN_EXPORT = 'That isn’t one of the artifact’s daily copies: choose one of its YYYY-MM-DD.json files.';

/** A file's text as an export, or a refusal in words, before anything is sent; `added`, the modules' collections. */
export function parseArtifactExport(text: string, added: readonly string[] = []): { value: ArtifactExport } | { error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { error: NOT_AN_EXPORT };
  }
  const collections = (parsed as { collections?: unknown } | null)?.collections;
  if (!collections || typeof collections !== 'object' || Array.isArray(collections)) return { error: NOT_AN_EXPORT };
  const c = collections as Record<string, unknown>;
  if (!['goals', 'tasks'].some((k) => k in c)) return { error: NOT_AN_EXPORT };
  for (const name of [...COLLECTIONS, ...added]) {
    const docs = c[name];
    if (docs === undefined) continue;
    if (!Array.isArray(docs) || !docs.every((d) => d && typeof d === 'object' && typeof (d as ArtifactDoc).id === 'string' && (d as ArtifactDoc).data && typeof (d as ArtifactDoc).data === 'object')) {
      return { error: NOT_AN_EXPORT };
    }
  }
  return { value: parsed as ArtifactExport };
}

/** How much an export holds of each kind (`kinds`), said before it is imported: "3 goals, 23 tasks, 2 dates". */
export function exportSummary(ex: ArtifactExport, kinds: readonly ImportKind[] = PLAIN): string {
  const n = (name: string) => (Array.isArray(ex.collections[name]) ? (ex.collections[name] as ArtifactDoc[]).length : 0);
  return kinds.map((k) => k.collections.reduce((sum, c) => sum + n(c), 0)).map((count, i) => `${count} ${count === 1 ? kinds[i].one : kinds[i].many}`).join(', ');
}

const firstName = (name: string) => name.trim().split(/\s+/)[0]?.toLowerCase() ?? '';

/**
 * The export's people, each matched to someone on the team by first name,
 * ignoring case: the one of that first name, or `me` when several share it and
 * the importer is one of them; else no one, for the importer to pick.
 */
export function matchPeople(ex: ArtifactExport, team: readonly { id: string; name: string }[], me: string | null): { key: string; name: string; userId: string | null }[] {
  const people = (ex.collections.people ?? []) as ArtifactDoc[];
  return people
    .slice()
    .sort((p, q) => Number(p.data.order ?? 99) - Number(q.data.order ?? 99) || p.id.localeCompare(q.id))
    .map((p) => {
      const name = typeof p.data.name === 'string' && p.data.name.trim() ? p.data.name.trim() : p.id;
      const same = team.filter((d) => firstName(d.name) === firstName(name));
      const userId = same.length === 1 ? same[0].id : same.some((d) => d.id === me) ? me : null;
      return { key: p.id, name, userId };
    });
}

/** The people map the import sends: each key matched to someone; one left on no one isn't sent, so its owners stay empty. */
export const peopleMap = (matches: readonly { key: string; userId: string | null }[]) =>
  Object.fromEntries(matches.filter((x) => x.userId).map((x) => [x.key, x.userId as string]));

/** The Tracker holds anything an import would replace: an item of any kind (`kinds`), removed or not, a week's summary, or an agent's run. */
export const holdsData = (t: { run: unknown; weeks: unknown[] }, kinds: readonly ImportKind[] = PLAIN) =>
  kinds.some((k) => ((t as unknown as Record<string, unknown[] | undefined>)[k.kind]?.length ?? 0) > 0) || t.weeks.length > 0 || t.run !== null;

export const REPLACES = 'The Tracker holds data already: importing replaces all of it, comments and the agent’s runs included.';

/** One link the import left empty (the server's `leftEmpty`), in words, its kind named as `kinds` name it. */
export function leftEmptySentence(l: { kind: string; id: string; field: string; value: string; why: string }, kinds: readonly ImportKind[] = PLAIN): string {
  const one = kinds.find((k) => k.kind === l.kind)?.one;
  const what = `${one ? one[0].toUpperCase() + one.slice(1) : 'Item'} ${l.id}`;
  if (l.field === 'owner') {
    return l.why === 'not in the people map' ? `${what}: owner ${l.value} matched to no one on the team, left empty.` : `${what}: owner ${l.value} isn’t on the team, left empty.`;
  }
  if (l.field === 'goal') return `${what}: goal ${l.value} isn’t in the copy, left empty.`;
  if (l.field === 'waitsOn') return `${what}: waits on ${l.value}, ${l.why === 'closes a loop' ? 'which would close a loop' : 'which isn’t in the copy'}, dropped.`;
  return `${what}: ${l.field} ${l.value}, ${l.why}.`;
}

/** What came in, of each kind (`kinds`) and runs: "Imported 3 goals, 23 tasks, 2 dates and 1 run." */
export function importedSentence(n: Readonly<Record<string, number>>, kinds: readonly ImportKind[] = PLAIN): string {
  const w = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;
  return `Imported ${kinds.map((k) => w(n[k.kind] ?? 0, k.one, k.many)).join(', ')} and ${w(n.runs ?? 0, 'run', 'runs')}.`;
}
