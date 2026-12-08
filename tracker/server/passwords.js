// Signing in with an email and a password (docs/API.md, "Passwords"): a way in
// for a person given a password, for when there is no host app to sign them
// in, no Google, no mail. These are the rules: how a password is kept (scrypt,
// its own salt, never the password), checked (in constant time), what one may
// be, how one is made, and how many wrong tries an email may have. A password
// is set by whoever runs the Tracker (`scripts/set-password.js`, from a hash
// made on their own machine), made by the Tracker for an admin to hand on, and
// changed by its person.
import { randomBytes, randomInt, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCallback);

/** scrypt's cost: N = 2^15, r = 8, p = 1 (32 MiB, about 50 ms), a 16-byte salt, a 32-byte key. */
const LOG_N = 15;
const R = 8;
const P = 1;
const KEY_BYTES = 32;
const maxmem = (logN) => 256 * R * 2 ** logN; // twice what scrypt needs, the least Node allows it

/** A kept password: `scrypt$<log2 N>$<r>$<p>$<salt>$<key>`, each base64url. Only this shape is checked or kept. */
export const PASSWORD_HASH_RE = /^scrypt\$(1[4-7])\$8\$1\$([A-Za-z0-9_-]{22})\$([A-Za-z0-9_-]{43})$/;

/** The shortest and longest a password may be: long enough not to be guessed, short enough to hash at once. */
export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 200;

/** After this many wrong tries in the window an email is refused until the window passes, whoever tries. */
export const PASSWORD_TRIES = 10;
export const PASSWORD_WINDOW_MS = 15 * 60 * 1000;

/**
 * The most sign-ins checked or waiting their turn at once (about a second of scrypt): past it, a sign-in is refused
 * for a moment, whatever its email, so a flood of tries at many emails neither holds every sign-in up nor grows the
 * queue without end. How long the refused are told to wait, in seconds (`Retry-After`).
 */
export const PASSWORD_QUEUE = 20;
export const PASSWORD_BUSY_SECONDS = 5;

export const PASSWORD_SAYS = Object.freeze({
  wrong: 'That email and password don’t match.',
  tooMany: 'Too many wrong tries for that email. Wait a quarter of an hour and try again.',
  busy: 'Too many sign-ins at once. Wait a few seconds and try again.',
  short: `A password is at least ${PASSWORD_MIN} characters.`,
  long: `A password is at most ${PASSWORD_MAX} characters.`,
  current: 'That isn’t your current password.',
  none: 'You don’t sign in here with a password, so there’s none to change.',
  changedMeanwhile: 'Your password was changed meanwhile. Sign in again with the new one.',
  pageOnly: 'Passwords are made and changed on the Tracker’s page, signed in: a key can’t.',
});

/** What a made password is drawn from: no 0, o, 1, l or i, so it reads aloud and copies by hand. */
export const MADE_LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789';

/** A password made for someone to sign in with and change: four groups of five (about 99 bits), `abcde-…`. */
export function makePassword() {
  const group = () => Array.from({ length: 5 }, () => MADE_LETTERS[randomInt(MADE_LETTERS.length)]).join('');
  return [group(), group(), group(), group()].join('-');
}

/** Why `password` can't be one, in words, or null. */
export function passwordProblem(password) {
  if (typeof password !== 'string' || [...password].length < PASSWORD_MIN) return PASSWORD_SAYS.short;
  if ([...password].length > PASSWORD_MAX) return PASSWORD_SAYS.long;
  return null;
}

/** `password` kept: a fresh salt, and scrypt's key from it, in `PASSWORD_HASH_RE`'s shape. */
export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scrypt(password.normalize('NFC'), salt, KEY_BYTES, { N: 2 ** LOG_N, r: R, p: P, maxmem: maxmem(LOG_N) });
  return `scrypt$${LOG_N}$${R}$${P}$${salt.toString('base64url')}$${key.toString('base64url')}`;
}

/** Whether `password` is the one `kept` was made from. A `kept` not in the shape, or no password, is never a match. */
export async function checkPassword(password, kept) {
  const parts = PASSWORD_HASH_RE.exec(typeof kept === 'string' ? kept : '');
  if (!parts || typeof password !== 'string' || password.length > PASSWORD_MAX * 4) return false;
  const logN = Number(parts[1]);
  const key = Buffer.from(parts[3], 'base64url');
  const tried = await scrypt(password.normalize('NFC'), Buffer.from(parts[2], 'base64url'), key.length, { N: 2 ** logN, r: R, p: P, maxmem: maxmem(logN) });
  return timingSafeEqual(tried, key);
}

/**
 * Wrong tries by email, in this process: `refused(email)` once it has had
 * `limit` within `windowMs`, `failed(email)` counting one, `cleared(email)`
 * on a right one. Forgets what's past the window, so it never grows past the
 * emails tried lately. `now` is the clock.
 */
export function createThrottle({ limit = PASSWORD_TRIES, windowMs = PASSWORD_WINDOW_MS, now = () => Date.now() } = {}) {
  const tries = new Map();
  const recent = (email) => {
    const kept = (tries.get(email) ?? []).filter((at) => at > now() - windowMs);
    if (kept.length) tries.set(email, kept);
    else tries.delete(email);
    return kept;
  };
  return {
    refused: (email) => recent(email).length >= limit,
    failed: (email) => {
      tries.set(email, [...recent(email), now()]);
      if (tries.size > 10_000) for (const key of tries.keys()) recent(key);
    },
    cleared: (email) => void tries.delete(email),
  };
}

/**
 * One call to `fn` at a time, in order: scrypt takes 32 MiB each, and a pod has 256. `full()` says whether `most`
 * calls are running or waiting already, for a caller that refuses rather than wait behind them (a sign-in); a call
 * made anyway (an admin's, a person's own change) still waits its turn.
 */
export function oneAtATime({ most = Infinity } = {}) {
  let last = Promise.resolve();
  let queued = 0;
  const serially = (fn) => {
    queued += 1;
    const run = last.then(fn, fn).finally(() => {
      queued -= 1;
    });
    last = run.catch(() => {});
    return run;
  };
  serially.full = () => queued >= most;
  return serially;
}
