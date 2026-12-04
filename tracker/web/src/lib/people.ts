/**
 * An admin's people, and the ways in, as the pages say them (docs/API.md,
 * "Invites and emailed links"): roles in words, each person's ways in, when
 * they last signed in, which of them an admin may change, and an invite
 * checked before it is sent (the server checks it again). Pure, so they're
 * tested without a browser.
 */
import { DEFAULT_WORDS, capital, type Words } from './words.ts';
import type { ListedPerson, Person, Via } from '../api/types.ts';

export const ROLE_LABEL: Readonly<Record<Person['role'], string>> = { client: 'Client', team: 'Team', admin: 'Admin', session: 'Session', agent: 'Agent' };

/** What each role may do, in a line: the invite's choice says it. */
export const ROLE_SAYS: Readonly<Record<Person['role'], string>> = {
  client: 'Reads everything and comments',
  team: 'Changes the plan and owns tasks',
  session: 'Works the plan’s tasks with a key; made by whoever runs the Tracker',
  agent: 'A program of your own on a key of its own; added under Agents',
  admin: 'Also runs the project and its people',
};

/**
 * The people who never sign in, as the list names them: a session and the collector run on a key of their own, made
 * by whoever runs the Tracker (the server's `HTTPS_ONLY_ROLES`). Said as what they are, so the collector reads as the
 * program it is, not as someone who hasn't come in yet.
 */
const AUTOMATED: Readonly<Partial<Record<ListedPerson['role'], string>>> = { session: 'Session (automated)', collector: 'Collector (automated)', agent: 'Agent (automated)' };

/** Whether a listed person runs on a key alone and never signs in. */
export const automated = (role: ListedPerson['role']) => AUTOMATED[role] !== undefined;

/** A role's name, the client's in the project's word for one ("Client" where it sets none). */
export const roleLabel = (role: Person['role'], words: Words = DEFAULT_WORDS): string => (role === 'client' ? capital(words.client) : ROLE_LABEL[role]);

/** A listed person's role in words: "Admin", "Collector (automated)", the client's in the project's word. */
export const roleWords = (role: ListedPerson['role'], words: Words = DEFAULT_WORDS): string =>
  AUTOMATED[role] ?? (role in ROLE_LABEL ? roleLabel(role as Person['role'], words) : role);

const VIA_WORDS: Readonly<Record<Exclude<Via, 'host'>, string>> = { google: 'Google', email: 'an emailed link', password: 'a password' };

/** The host app's name ("Northwind"), "Google", "an emailed link", "a password", joined: how a person comes in; "its own key" for one who runs on a key alone. */
export function viaWords(via: readonly Via[], hostName: string, role?: ListedPerson['role']): string {
  if (role && automated(role)) return 'Its own key';
  const words = via.map((v) => (v === 'host' ? hostName : VIA_WORDS[v]));
  return words.length <= 1 ? words[0] ?? 'Not yet' : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;
}

/** Whether the person is an admin's: invited, or given a password (a new link or password, taking their access). */
const invited = (via: readonly Via[]) => via.includes('email') || via.includes('password');

/**
 * Whether the role is an admin's to give: an invited person's, one given a password, or one who comes in by Google,
 * which keeps the role it finds (GOOGLE_ADMINS only raises); not a host app's person alone, whose role is the host's.
 */
const adminsRole = (via: readonly Via[]) => invited(via) || via.includes('google');

/** Whether an admin (`meId`) may give this person a new link or password, or take their access: an invited person, never themselves. */
export const adminMayChange = (person: Pick<ListedPerson, 'id' | 'via'>, meId: string) => invited(person.via) && person.id !== meId;

/** Whether an admin (`meId`) may change this person's role: one whose role is an admin's to give, never themselves. */
export const adminMayChangeRole = (person: Pick<ListedPerson, 'id' | 'via'>, meId: string) => adminsRole(person.via) && person.id !== meId;

/** Where a host app's person's role comes from, for the list ("From Northwind"); null for one whose role is an admin's, and for one made with a key. */
export function roleSource(person: Pick<ListedPerson, 'via'> & { role?: ListedPerson['role'] }, hostName: string): string | null {
  if (adminsRole(person.via) || (person.role && automated(person.role))) return null;
  return `From ${hostName}`;
}

const DAY = 86_400_000;

/** When someone last signed in, in words: never, today, yesterday, n days ago, or the day; one on a key alone doesn't. */
export function signedInWords(iso: string | null, now: Date, role?: ListedPerson['role']): string {
  if (role && automated(role) && !iso) return 'Doesn’t sign in';
  if (!iso) return 'Not yet';
  const at = new Date(iso);
  const days = Math.floor((Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate())) / DAY);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days} days ago`;
  return at.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: at.getUTCFullYear() === now.getUTCFullYear() ? undefined : 'numeric', timeZone: 'UTC' });
}

/** The same check the server makes on an email: trimmed, lower-cased, one @, a dot in its domain. */
export function emailOf(text: string): string | null {
  const email = text.trim().toLowerCase();
  return email.length <= 254 && /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[a-z0-9-]{2,}$/.test(email) ? email : null;
}

export type InviteDraft = { name: string; email: string; role: Person['role'] };

/** An invite as sent, or why it can't be, in words. */
export function inviteOf(draft: InviteDraft): { fields: InviteDraft } | { error: string } {
  const name = draft.name.trim();
  if (!name) return { error: 'Give their name.' };
  if (name.length > 200) return { error: 'A name is at most 200 characters.' };
  const email = emailOf(draft.email);
  if (!email) return { error: 'Give their email address, name@example.com.' };
  return { fields: { name, email, role: draft.role } };
}

/** The shortest and longest a password may be (the server's `PASSWORD_MIN` and `PASSWORD_MAX`), in characters. */
export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 200;

/** A change of one's own password: the current one, and the new one twice. */
export type PasswordDraft = { current: string; password: string; again: string };

/** What the change sends, or why it can't be sent, in words. */
export function passwordChangeOf(draft: PasswordDraft): { fields: { current: string; password: string } } | { error: string } {
  if (!draft.current) return { error: 'Give your current password.' };
  const length = [...draft.password].length;
  if (length < PASSWORD_MIN) return { error: `A new password is at least ${PASSWORD_MIN} characters.` };
  if (length > PASSWORD_MAX) return { error: `A new password is at most ${PASSWORD_MAX} characters.` };
  if (draft.password !== draft.again) return { error: 'The new password and its repeat don’t match.' };
  return { fields: { current: draft.current, password: draft.password } };
}

/** What an admin pastes to someone given a password: where, who, and the password. */
export const passwordMessage = (address: string, email: string, password: string) =>
  `The Tracker: ${address}\nSign in with ${email} and this password: ${password}\nChange it under Password once you're in.`;
