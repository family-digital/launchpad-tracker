// Invites by email, the one-time links they send, and an admin's people
// (docs/API.md, "Invites and emailed links"). An admin (`people.invite`)
// invites someone, sees everyone, changes an invited person's role and takes
// their access away. An invited person opens an emailed link, or asks the
// sign-in page for a fresh one. The rules are `invites.js`; the I/O the store's
// and the mailer's (`mail.js`). A link is never logged.
import { hashToken } from './ids.js';
import {
  EMAIL_LINK_EVERY_MS,
  EMAIL_LINK_MS,
  EMAIL_TOKEN_RE,
  INVITE_LINK_MS,
  INVITE_SAYS,
  emailLinkOf,
  inviteMail,
  parseInvite,
  parseLinkAsk,
  parseRoleChange,
  personListAnswer,
  refusalWords,
  signInMail,
} from './invites.js';
import { log } from './log.js';
import { handSession, newSession } from './routes.js';

/** The calls, on `app`. `mailer` is `createMailer`'s (null: links are handed to the admin to send); `needs(ability)` the gate. */
export function mountInvites(app, { config, store, mailer, needs }) {
  const admin = needs('people.invite');
  /** A refusal of the store's, in words: one of its own, or that the person's role is their way in's. */
  const refuse = (res, refused) => res.status(refused.status).json({ error: refusalWords(refused, config.hostName) });
  /** A new link for `token`, and its hash to store. */
  const newLink = () => {
    const { token } = newSession();
    return { link: emailLinkOf(config.appUrl, token), tokenHash: hashToken(token) };
  };

  /**
   * An admin's link sent: emailed when this Tracker sends mail, else answered
   * for the admin to send (and when the mail didn't go, with why in words).
   */
  const deliver = async (to, mail, link) => {
    if (!mailer) return { emailed: false, link };
    try {
      await mailer.send({ to, ...mail });
      return { emailed: true };
    } catch (err) {
      log.error('mail failed', { why: err.code ?? err.name, responseCode: err.responseCode });
      return { emailed: false, link, mailError: 'The email didn’t go, so here is the link to send them yourself.' };
    }
  };

  // A link asked for from the sign-in page: the same answer whether or not the
  // email is an invited person's, and sent after answering, so no one learns
  // from the answer or its time who is here.
  app.post('/api/sign-in/email', async (req, res) => {
    if (!mailer) return res.status(404).json({ error: INVITE_SAYS.noMail });
    const asked = parseLinkAsk(req.body);
    if (asked.error) return res.status(400).json({ error: asked.error });
    const { link, tokenHash } = newLink();
    const person = await store.askLink({ email: asked.value, tokenHash, ttlMs: EMAIL_LINK_MS, everyMs: EMAIL_LINK_EVERY_MS });
    res.status(202).json({ sent: true });
    if (!person) return;
    const { name } = await store.getProject();
    mailer.send({ to: person.email, ...signInMail({ project: name, link }) }).catch((err) => log.error('mail failed', { why: err.code ?? err.name, responseCode: err.responseCode }));
  });

  // An emailed link used, from its page's Sign in press (a mail scanner opening
  // the link itself uses nothing): once, before it expires, by someone whose
  // access stands.
  app.post('/api/sign-in/email/open', async (req, res) => {
    const token = req.body?.token;
    if (typeof token !== 'string' || !EMAIL_TOKEN_RE.test(token)) return res.status(400).json({ error: INVITE_SAYS.linkFailed });
    const session = newSession();
    const done = await store.openLink({ linkHash: hashToken(token), tokenHash: session.tokenHash, sessionMs: config.sessionMs });
    if (done.refused) {
      log.warn('email sign-in refused', { why: 'used, expired, or access taken' });
      return res.status(400).json({ error: INVITE_SAYS.linkFailed });
    }
    await handSession(req, res, { config, store }, { token: session.token, person: done.person, via: 'email' });
    res.json({ signedIn: true });
  });

  app.get('/api/people', admin, async (req, res) => {
    res.json({ people: (await store.listPeople()).map(personListAnswer) });
  });

  // An invite: the person made (or given their access back) and a link sent.
  app.post('/api/people/invites', admin, async (req, res) => {
    const asked = parseInvite(req.body);
    if (asked.error) return res.status(400).json({ error: asked.error });
    const { link, tokenHash } = newLink();
    const made = await store.invite({ ...asked.value, by: { userId: req.person.id }, tokenHash, ttlMs: INVITE_LINK_MS });
    if (made.refused) return refuse(res, made.refused);
    const { name } = await store.getProject();
    const sent = await deliver(asked.value.email, inviteMail({ project: name, inviter: req.person.name, link, role: asked.value.role }), link);
    res.status(201).json({ person: personListAnswer(made.person), ...sent });
  });

  // A fresh link for an invited person, sent as an invite's is.
  app.post('/api/people/:id/link', admin, async (req, res) => {
    const { link, tokenHash } = newLink();
    const made = await store.newLink({ id: req.params.id, tokenHash, ttlMs: INVITE_LINK_MS });
    if (made.refused) return refuse(res, made.refused);
    const { name } = await store.getProject();
    res.json(await deliver(made.person.email, inviteMail({ project: name, inviter: req.person.name, link, role: made.person.role }), link));
  });

  app.patch('/api/people/:id', admin, async (req, res) => {
    const role = parseRoleChange(req.body);
    if (role.error) return res.status(400).json({ error: role.error });
    const changed = await store.changeRole({ id: req.params.id, role: role.value, by: { userId: req.person.id } });
    if (changed.refused) return refuse(res, changed.refused);
    res.json(personListAnswer(changed.person));
  });

  app.delete('/api/people/:id', admin, async (req, res) => {
    const removed = await store.removeAccess({ id: req.params.id, by: { userId: req.person.id } });
    if (removed.refused) return refuse(res, removed.refused);
    res.json({ removed: true });
  });
}
