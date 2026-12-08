// Passwords (docs/API.md, "Passwords"): signing in with an email and one; an
// admin's teammate added with one the Tracker makes, or given a new one, the
// password answered once for the admin to hand on; and a person's own changed.
// The rules are `passwords.js`; the I/O the store's. A wrong email and a wrong
// password are one answer, in about one time (an unknown email is checked
// against a hash of nothing), and an email with too many wrong tries is
// refused for a while, its current password's tries counted with its sign-ins'.
// Sign-ins are checked one at a time, and past `queue` of them waiting, whatever
// their emails, another is refused for a moment (`503`, `Retry-After`).
// A password is never logged, and none is made or changed with a personal key.
import { randomBytes } from 'node:crypto';

import { parseInvite, personListAnswer, refusalWords } from './invites.js';
import { log } from './log.js';
import { emailOf } from './people.js';
import { PASSWORD_BUSY_SECONDS, PASSWORD_MAX, PASSWORD_QUEUE, PASSWORD_SAYS, checkPassword, createThrottle, hashPassword, makePassword, oneAtATime, passwordProblem } from './passwords.js';
import { handSession, newSession } from './routes.js';

/**
 * The calls, on `app`. `throttle` counts wrong tries (`createThrottle`'s); `queue` is the most sign-ins checked or
 * waiting at once (`PASSWORD_QUEUE`); `needs(ability)` the gate.
 */
export function mountPasswords(app, { config, store, needs, throttle = createThrottle(), queue = PASSWORD_QUEUE }) {
  const serially = oneAtATime({ most: queue });
  // Whether the last sign-in was refused for a full queue: logged once when it starts, not once for every try.
  let busy = false;
  let nothing = null;
  /** A hash no password matches, so an unknown email costs what a known one does. */
  const hashOfNothing = () => (nothing ??= hashPassword(randomBytes(32).toString('hex')));
  const admin = needs('people.invite');
  const signedIn = needs('tracker.read');
  const pageOnly = (req, res, next) => (req.viaKey ? res.status(403).json({ error: PASSWORD_SAYS.pageOnly }) : next());
  /** A password made here for an admin to hand on, and the hash kept of it. */
  const made = async () => {
    const password = makePassword();
    return { password, passwordHash: await serially(() => hashPassword(password)) };
  };

  app.post('/api/sign-in/password', async (req, res) => {
    const email = emailOf(req.body?.email);
    const password = req.body?.password;
    if (!email || typeof password !== 'string' || !password || [...password].length > PASSWORD_MAX) return res.status(400).json({ error: PASSWORD_SAYS.wrong });
    if (throttle.refused(email)) {
      log.warn('password sign-in refused', { why: 'too many wrong tries' });
      return res.status(429).json({ error: PASSWORD_SAYS.tooMany });
    }
    const kept = await store.passwordOf(email);
    // Nothing is awaited between this and joining the queue, so it never holds more than `queue`.
    if (serially.full()) {
      if (!busy) log.warn('password sign-in refused', { why: 'too many at once' });
      busy = true;
      res.setHeader('Retry-After', String(PASSWORD_BUSY_SECONDS));
      return res.status(503).json({ error: PASSWORD_SAYS.busy });
    }
    busy = false;
    const right = await serially(async () => checkPassword(password, kept ?? (await hashOfNothing())));
    const session = newSession();
    const done = kept && right ? await store.passwordSignIn({ email, passwordHash: kept, tokenHash: session.tokenHash, sessionMs: config.sessionMs }) : { refused: true };
    if (done.refused) {
      throttle.failed(email);
      log.warn('password sign-in refused', { why: kept ? 'wrong password' : 'no such password' });
      return res.status(401).json({ error: PASSWORD_SAYS.wrong });
    }
    throttle.cleared(email);
    await handSession(req, res, { config, store }, { token: session.token, person: done.person, via: 'password' });
    res.json({ signedIn: true });
  });

  // A teammate added by an admin, as an invite is, with a password made here in place of a link.
  app.post('/api/people/passwords', admin, pageOnly, async (req, res) => {
    const asked = parseInvite(req.body);
    if (asked.error) return res.status(400).json({ error: asked.error });
    const { password, passwordHash } = await made();
    const done = await store.addWithPassword({ ...asked.value, by: { userId: req.person.id }, passwordHash });
    if (done.refused) return res.status(done.refused.status).json({ error: refusalWords(done.refused, config.hostName) });
    res.status(201).json({ person: personListAnswer(done.person), password });
  });

  // A new password for an invited person (a forgotten one, or someone invited by email given one too).
  app.post('/api/people/:id/password', admin, pageOnly, async (req, res) => {
    const { password, passwordHash } = await made();
    const done = await store.givePassword({ id: req.params.id, by: { userId: req.person.id }, passwordHash });
    if (done.refused) return res.status(done.refused.status).json({ error: refusalWords(done.refused, config.hostName) });
    res.json({ person: personListAnswer(done.person), password });
  });

  // One's own password: whether there is one, and changed from it (one's other sessions ended).
  app.get('/api/me/password', signedIn, pageOnly, async (req, res) => {
    res.json({ has: Boolean(await store.passwordOfPerson(req.person.id)) });
  });
  app.post('/api/me/password', signedIn, pageOnly, async (req, res) => {
    const current = req.body?.current;
    if (typeof current !== 'string' || !current || [...current].length > PASSWORD_MAX) return res.status(400).json({ error: PASSWORD_SAYS.current });
    const problem = passwordProblem(req.body?.password);
    if (problem) return res.status(400).json({ error: problem });
    const mine = await store.passwordOfPerson(req.person.id);
    if (!mine) return res.status(409).json({ error: PASSWORD_SAYS.none });
    if (throttle.refused(mine.email)) return res.status(429).json({ error: PASSWORD_SAYS.tooMany });
    if (!(await serially(() => checkPassword(current, mine.passwordHash)))) {
      throttle.failed(mine.email);
      log.warn('password change refused', { why: 'wrong current password' });
      return res.status(400).json({ error: PASSWORD_SAYS.current });
    }
    throttle.cleared(mine.email);
    const passwordHash = await serially(() => hashPassword(req.body.password));
    const done = await store.changePassword({ id: req.person.id, oldHash: mine.passwordHash, passwordHash, keep: req.sessionHash });
    if (done.refused) return res.status(409).json({ error: PASSWORD_SAYS.changedMeanwhile });
    res.json({ changed: true });
  });
}
