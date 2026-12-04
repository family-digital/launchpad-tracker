/**
 * The words of the Claude Code keys, pure: the command that adds the Tracker to Claude Code, what a key lets it do,
 * and when a key (a person's or an agent's) was last used. The dialog is `tracker/keys.tsx`.
 */

/**
 * The name Claude Code knows this Tracker's server by: `tracker-` and the part of its address that is this Tracker's
 * (website.tracker.example.com is `tracker-website`; tracker.example.com, whose own part says only "tracker", is
 * `tracker-example`; a port is kept), so a second Tracker added beside the first keeps its own name instead of
 * replacing it. Letters, digits and dashes, as Claude Code takes.
 */
export function mcpName(origin: string): string {
  const { hostname, port } = new URL(origin);
  const labels = hostname.split('.');
  const named = /^[\d.]+$/.test(hostname) || hostname.startsWith('[') ? [hostname] : labels.length > 2 ? labels.slice(0, -2) : labels.slice(0, 1);
  // A leading "tracker" or "www" names no Tracker: the next part does, or, with none, the domain's own name.
  const plain = ['tracker', 'www'].includes(named[0]) && labels.length > 2;
  const own = !plain ? named : named.length > 1 ? named.slice(1) : [labels.at(-2) as string];
  const slug = [...own, port].filter(Boolean).join('-').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return `tracker-${slug || 'tracker'}`;
}

/**
 * The command that adds this Tracker to a person's own Claude Code, the key filled in: the Tracker's own MCP endpoint,
 * no checkout needed, under this Tracker's own name and for the person (`--scope user`: every folder they work in, kept
 * in their own settings, never a repository's).
 */
export const mcpCommand = (origin: string, key: string) => `claude mcp add --transport http --scope user ${mcpName(origin)} ${origin}/mcp --header "Authorization: Bearer ${key}"`;

/** The command that takes this Tracker out of Claude Code first, for a machine that has it under an older key. */
export const mcpRemoveCommand = (origin: string) => `claude mcp remove --scope user ${mcpName(origin)}`;

/**
 * What a key lets one's own Claude Code do, as the Claude Code dialog says it: read, `also` what this Tracker's
 * modules let it do here (each in a few words), and comment.
 */
export const keyWords = (also: readonly string[] = []) =>
  `A key lets your own Claude Code read this Tracker${also.map((words) => `, ${words}`).join('')} and comment, as you, with your role. Make one for each machine; revoke it here when you’re done with it.`;

/** When a key was last used, as a person reads it. */
export function usedWords(lastUsedAt: string | null, now: Date): string {
  if (!lastUsedAt) return 'Not used yet';
  const minutes = Math.floor((now.getTime() - Date.parse(lastUsedAt)) / 60_000);
  if (minutes < 2) return 'Used just now';
  if (minutes < 60) return `Used ${minutes} minutes ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Used ${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.floor(hours / 24);
  return `Used ${days} day${days === 1 ? '' : 's'} ago`;
}
