// Inviting people by email, and the one-time links that sign them in
// (docs/API.md, "Invites and emailed links"). An admin invites someone who
// won't come in through the host app or Google (a client's people, often);
// the Tracker emails them a link that works once. These are the rules, pure:
// what an invite and a role change take, how long a link lives, the mail's
// words, and how a person is answered to an admin. `store.js` keeps them.
import { ROLES, emailOf } from './people.js';

/** How long an invite's link lives, and one asked for from the sign-in page; how often one may be asked for. */
export const INVITE_LINK_MS = 7 * 24 * 60 * 60 * 1000;
export const EMAIL_LINK_MS = 60 * 60 * 1000;
export const EMAIL_LINK_EVERY_MS = 60 * 1000;

/** Where an emailed link opens: a page whose Sign in press uses it, so a mail scanner's visit doesn't. */
export const EMAIL_LINK_PATH = '/sign-in/email';
export const emailLinkOf = (appUrl, token) => `${appUrl}${EMAIL_LINK_PATH}?token=${token}`;

/** An emailed link's token as the page sends it back: 64 hex characters (32 random bytes). */
export const EMAIL_TOKEN_RE = /^[0-9a-f]{64}$/;

export const INVITE_SAYS = Object.freeze({
  shape: 'Send the invite as { email, name, role }.',
  email: 'Give their email address.',
  name: 'Give their name, up to 200 characters.',
  role: `Their role is one of ${ROLES.join(', ')}.`,
  already: (email) => `${email} is in this Tracker already.`,
  gone: 'There’s no such person here.',
  notInvited: (via) => `Their role comes from ${via} each time they sign in, so it isn’t changed here.`,
  machine: 'It runs on a key of its own and never signs in, so it isn’t changed here. An agent is changed under Agents.',
  viaGoogle: 'They sign in with Google, so only their role is changed here.',
  notYours: 'You can’t change your own role or take away your own access.',
  linkFailed: 'That link didn’t work: it may have expired or been used already. Ask for a new one.',
  noMail: 'This Tracker doesn’t send mail. Ask whoever runs it for a link.',
  noEmailLink: 'They sign in with a password, not an emailed link. Give them a new password instead.',
});

const fail = (error) => ({ error });

/** An invite: `{ value: { email, name, role } }` or `{ error }`. Nothing but those three. */
export function parseInvite(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return fail(INVITE_SAYS.shape);
  if (Object.keys(body).some((k) => !['email', 'name', 'role'].includes(k))) return fail(INVITE_SAYS.shape);
  const email = emailOf(body.email);
  if (!email) return fail(INVITE_SAYS.email);
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!name || name.length > 200) return fail(INVITE_SAYS.name);
  if (!ROLES.includes(body.role)) return fail(INVITE_SAYS.role);
  return { value: { email, name, role: body.role } };
}

/** A role change: `{ value: role }` or `{ error }`. */
export const parseRoleChange = (body) => (ROLES.includes(body?.role) && Object.keys(body).length === 1 ? { value: body.role } : fail(INVITE_SAYS.role));

/** An email someone asks a link for: `{ value }` or `{ error }`. */
export const parseLinkAsk = (body) => {
  const email = emailOf(body?.email);
  return email ? { value: email } : fail(INVITE_SAYS.email);
};

/**
 * A refusal of the store's in words: its `error`, or why a person no admin invited isn't
 * changed here (`via`, their first way in): a Google person's role is the admin's, and nothing
 * else of theirs; a host app's person's role is the host's.
 */
export const refusalWords = ({ error, via }, hostName) => {
  if (error) return error;
  if (via === undefined) return INVITE_SAYS.machine;
  return via === 'google' ? INVITE_SAYS.viaGoogle : INVITE_SAYS.notInvited(viaName(via, hostName));
};

/** How a way in is named to a person: the host app by its name. */
export const viaName = (source, hostName) => ({ host: hostName, google: 'Google', email: 'their emailed links', password: 'their password' })[source] ?? source;

const days = (ms) => Math.round(ms / (24 * 60 * 60 * 1000));

/** The invite's mail: who asked them in, to which project, and the link. Plain words, never a secret but the link. */
export function inviteMail({ project, inviter, link, role }) {
  const what = role === 'client' ? 'see how the work is going and comment on it' : 'work on the plan';
  return {
    subject: `${inviter} invited you to the ${project} Tracker`,
    text: [
      `${inviter} invited you to the ${project} Tracker, where you can ${what}.`,
      '',
      `Open it here (the link works once, for ${days(INVITE_LINK_MS)} days):`,
      link,
      '',
      'Next time, ask for a new link on the Tracker’s sign-in page with this email address.',
    ].join('\n'),
  };
}

/** The mail a person asked for from the sign-in page. */
export function signInMail({ project, link }) {
  return {
    subject: `Your sign-in link for the ${project} Tracker`,
    text: [`Here is the link you asked for to sign in to the ${project} Tracker. It works once, for the next hour:`, '', link, '', 'If you didn’t ask for it, you can ignore this email.'].join('\n'),
  };
}

const iso = (v) => (v ? new Date(v).toISOString() : null);

/** A person as an admin sees them: their ways in, their email, when they last signed in, who invited them. */
export const personListAnswer = (row) => ({
  id: row.id,
  name: row.name,
  role: row.role,
  email: row.email ?? null,
  via: row.via ?? [],
  signedInAt: iso(row.signed_in_at),
  invitedBy: row.invited_by ? { id: row.invited_by, name: row.invited_by_name ?? null } : null,
});
