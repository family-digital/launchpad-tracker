// Signing in with Google, for the team's own people (docs/API.md, "Signing in with
// Google"): `/sign-in/google` sends the person to Google with the flow kept in
// a short-lived cookie; `/sign-in/google/callback` takes the code back, checks
// it all (`google.js`), and signs them in as the person their login or email
// is (`store.googleSignIn`), their role `googleRole`'s: a new person's from
// GOOGLE_ADMINS, an existing one's kept, raised by GOOGLE_ADMINS and never
// lowered. Every failure is the same page as a failed host link; why is in the
// log, never a code or a token. Past `atOnce` sign-ins waiting on Google,
// another fails at once without asking Google.
import { randomBytes } from 'node:crypto';

import { GOOGLE_AT_ONCE, GOOGLE_CALLBACK, atOnce, authorizeUrl, challengeOf, googleFlowCookie, googleFlowOf, idTokenKid, sameSecret, verifyIdToken } from './google.js';
import { log } from './log.js';
import { SIGN_IN_FAILED, handSession, newSession } from './routes.js';
import { safeNext } from './signIn.js';

const secret = () => randomBytes(32).toString('base64url');

/**
 * The calls, on `app`, when this Tracker has Google (`config.google`); `client` is `createGoogleClient`'s, `atOnce`
 * the most sign-ins waiting on Google at once (`GOOGLE_AT_ONCE`), `now` the clock.
 */
export function mountGoogle(app, { config, store, client, atOnce: most = GOOGLE_AT_ONCE, now = () => new Date() }) {
  if (!config.google || !client) return;
  const redirectUri = `${config.appUrl}${GOOGLE_CALLBACK}`;
  const atGoogle = atOnce(most);
  // Whether the last callback was refused for too many at once: logged once when it starts, not once for every try.
  let busy = false;
  const failed = (res, why, fields = {}) => {
    log.warn('google sign-in refused', { why, ...fields });
    res.redirect(303, SIGN_IN_FAILED);
  };

  app.get('/sign-in/google', async (req, res) => {
    try {
      const { authorization_endpoint: endpoint } = await client.discover();
      const flow = { state: secret(), nonce: secret(), verifier: secret(), next: safeNext(req.query.next) };
      res.append('Set-Cookie', googleFlowCookie(flow, { secure: config.secure }));
      res.setHeader('Cache-Control', 'no-store');
      res.redirect(303, authorizeUrl({ endpoint, clientId: config.google.clientId, redirectUri, state: flow.state, nonce: flow.nonce, challenge: challengeOf(flow.verifier), domains: config.google.domains }));
    } catch (err) {
      failed(res, 'discovery failed', { message: err.message });
    }
  });

  app.get(GOOGLE_CALLBACK, async (req, res) => {
    // The flow is used once, whatever comes of it.
    res.append('Set-Cookie', googleFlowCookie(null, { secure: config.secure }));
    res.setHeader('Cache-Control', 'no-store');
    const flow = googleFlowOf(req.headers.cookie, { secure: config.secure });
    if (!flow) return failed(res, 'no flow cookie');
    if (!sameSecret(req.query.state, flow.state)) return failed(res, 'another state');
    if (req.query.error) return failed(res, 'google said no', { error: String(req.query.error).slice(0, 100) });
    if (typeof req.query.code !== 'string' || !req.query.code || req.query.code.length > 2048) return failed(res, 'no code');
    // Nothing is awaited between this and the sign-in's start, so no more than `most` ever wait on Google.
    if (atGoogle.full()) {
      if (!busy) log.warn('google sign-in refused', { why: 'too many at once' });
      busy = true;
      return res.redirect(303, SIGN_IN_FAILED);
    }
    busy = false;
    try {
      await atGoogle(async () => {
        const idToken = await client.exchange({ code: req.query.code, verifier: flow.verifier, redirectUri });
        const { issuer } = await client.discover();
        const key = await client.keyFor(idTokenKid(idToken));
        const checked = verifyIdToken(idToken, { key, issuer, clientId: config.google.clientId, nonce: flow.nonce, domains: config.google.domains, now: now().getTime() });
        if (checked.error) return failed(res, checked.error);
        const session = newSession();
        const done = await store.googleSignIn({ ...checked.value, admins: config.google.admins, tokenHash: session.tokenHash, sessionMs: config.sessionMs });
        // A session's or the collector's person: no one signs in as one, by Google or otherwise.
        if (done.refused) return failed(res, 'a session or the collector');
        await handSession(req, res, { config, store }, { token: session.token, person: done.person, via: 'google' });
        res.redirect(303, safeNext(flow.next));
      });
    } catch (err) {
      if (err.name !== 'GoogleError') throw err;
      failed(res, err.message);
    }
  });
}
