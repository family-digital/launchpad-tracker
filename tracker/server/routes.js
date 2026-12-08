// Signing in from the host app, who is signed in, signing out, and the
// project's settings (docs/API.md).
import { randomBytes } from 'node:crypto';

import { hashToken } from './ids.js';
import { log } from './log.js';
import { MODULES, moduleMe } from './modules.js';
import { helpFor, may, modeOf, personAnswer } from './people.js';
import { parseProjectSettings } from './project.js';
import { safeNext, sessionCookie, verifySignInToken } from './signIn.js';
import { trackersAnswer } from './trackerLinks.js';

/** Where every failed sign-in lands, whatever the reason: the pages say to open the Tracker again from the host. */
export const SIGN_IN_FAILED = '/sign-in-failed';
/** A new session's token, and the hash a sign-in stores (the token is the cookie's alone). */
export function newSession() {
  const token = randomBytes(32).toString('hex');
  return { token, tokenHash: hashToken(token) };
}

/**
 * The browser handed the session a sign-in made, whatever the way in: a
 * session it held before ends (one browser, one person), and the cookie is
 * set beside any other the answer sets.
 */
export async function handSession(req, res, { config, store }, { token, person, via }) {
  if (req.sessionHash) await store.endSession(req.sessionHash);
  log.info('signed in', { person: person.id, role: person.role, via });
  res.append('Set-Cookie', sessionCookie(token, { maxAgeMs: config.sessionMs, secure: config.secure }));
}

/** The calls, on `app`. `store` is the people and project queries; `needs(ability)` the gate; `modules` this Tracker's; `now` the clock. */
export function mountPeople(app, { config, store, needs, modules = MODULES, now = () => new Date() }) {
  // The host app's signed link: checked, used once, turned into a session.
  // Every failure is the same page to the person; why is in the log.
  app.get('/sign-in', async (req, res) => {
    const checked = verifySignInToken(req.query.token, {
      publicKey: config.hostPublicKey,
      publicKeyNext: config.hostPublicKeyNext ?? null,
      audience: config.appUrl,
      now: now().getTime(),
    });
    if (checked.error) {
      log.warn('sign-in refused', { why: checked.error });
      return res.redirect(303, SIGN_IN_FAILED);
    }
    const session = newSession();
    const done = await store.signIn({ claims: checked.value, tokenHash: session.tokenHash, sessionMs: config.sessionMs });
    if (done.refused) {
      log.warn('sign-in refused', { why: done.refused === 'machine' ? 'a person no sign-in gives' : 'link used before' });
      return res.redirect(303, SIGN_IN_FAILED);
    }
    await handSession(req, res, { config, store }, { token: session.token, person: done.person, via: 'host' });
    res.redirect(303, safeNext(req.query.next));
  });

  // Who is signed in (null when no one) and what they may do here, the ways in this Tracker offers
  // (the host app's, whether its link signs people in, Google's, an emailed link, a password), what it
  // is (a project's or the company's), whether this machine alone reaches it (LOCAL_ONLY), the team guide's address
  // for this caller (or null), and what each module adds (server/modules.js, `me`). Staff (`trackers.read`) are also sent every Tracker the team runs, this one
  // marked; no one else is sent it, nor told there is one: it names every client (server/trackerLinks.js).
  app.get('/api/me', (req, res) => {
    const host = { name: config.hostName, url: config.hostUrl, signsIn: config.hostSignsIn !== false, google: Boolean(config.google), email: Boolean(config.mail), password: true };
    const person = req.person ?? null;
    const trackers = config.trackerLinks && person && may(person, 'trackers.read', config) ? { trackers: trackersAnswer(config.trackerLinks, config.appUrl) } : {};
    res.json({ person: person ? personAnswer(person, config) : null, host, mode: modeOf(config), localOnly: config.localOnly === true, help: helpFor(person, config), ...moduleMe({ person, config }, modules), ...trackers });
  });

  app.post('/api/sign-out', async (req, res) => {
    if (req.sessionHash) await store.endSession(req.sessionHash);
    res.setHeader('Set-Cookie', sessionCookie('', { maxAgeMs: 0, secure: config.secure }));
    res.json({ signedOut: true });
  });

  // The project's settings: anyone's to read, an admin's to change, from the
  // version read (a change since is a 409 with the settings as they are now).
  app.get('/api/project', needs('tracker.read'), async (req, res) => {
    res.json(await store.getProject());
  });
  app.put('/api/project', needs('project.change'), async (req, res) => {
    const asked = parseProjectSettings(req.body, modules);
    if (asked.error) return res.status(400).json({ error: asked.error });
    const saved = await store.saveProject({ ...asked.value, by: { userId: req.person.id } });
    if (saved.refused) return res.status(saved.refused.status).json({ error: saved.refused.error, project: saved.refused.project });
    res.json(saved.project);
  });
}
