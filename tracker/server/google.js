// Signing in with Google, for the team's own people (docs/API.md, "Signing in with
// Google"). OpenID Connect's authorization code flow with PKCE: the Tracker
// sends the person to Google with a `state`, a `nonce` and a code challenge
// kept in a short-lived cookie, and takes back a code it exchanges for an ID
// token. These are the rules, pure: the address to send them to, the flow's
// cookie, and every check on the ID token. `googleClient.js` is the I/O.
import { createHash, createPublicKey, timingSafeEqual, verify } from 'node:crypto';

import { ROLES, emailOf } from './people.js';

/** How far a Google clock may be from ours, and how long the flow's cookie lives. */
export const GOOGLE_SKEW_SECONDS = 60;
export const GOOGLE_FLOW_SECONDS = 600;

/** The callback's path: `${APP_URL}${GOOGLE_CALLBACK}` is the redirect URI each Tracker adds to the OAuth client. */
export const GOOGLE_CALLBACK = '/sign-in/google/callback';

/**
 * The most Google sign-ins waiting on Google at once: past it, another callback fails at once and Google isn't
 * asked, so a flood of callbacks (one flow's cookie sent again and again) neither has the Tracker call Google
 * without end nor holds a call open for each.
 */
export const GOOGLE_AT_ONCE = 20;

/**
 * At most `most` calls running at once: `run(fn)` runs `fn` now and counts it until it settles, and `run.full()`
 * says whether `most` are running already, for a caller that refuses rather than wait.
 */
export function atOnce(most) {
  let running = 0;
  const run = async (fn) => {
    running += 1;
    try {
      return await fn();
    } finally {
      running -= 1;
    }
  };
  run.full = () => running >= most;
  return run;
}

/** PKCE's S256 challenge for a verifier (RFC 7636). */
export const challengeOf = (verifier) => createHash('sha256').update(verifier).digest('base64url');

/**
 * Where to send the person: Google's authorization endpoint with the client,
 * the redirect URI, what is asked (`openid email profile`), the flow's state,
 * nonce and challenge, and our Workspace domain as a hint when there is one.
 */
export function authorizeUrl({ endpoint, clientId, redirectUri, state, nonce, challenge, domains }) {
  const url = new URL(endpoint);
  const set = { response_type: 'code', client_id: clientId, redirect_uri: redirectUri, scope: 'openid email profile', state, nonce, code_challenge: challenge, code_challenge_method: 'S256', prompt: 'select_account' };
  for (const [k, v] of Object.entries(set)) url.searchParams.set(k, v);
  if (domains.length === 1) url.searchParams.set('hd', domains[0]);
  return url.href;
}

/** The flow's cookie: `__Host-` over HTTPS, so no other site on the client's domain can set it. */
export const googleFlowCookieName = (secure) => (secure ? '__Host-pm_google' : 'pm_google');

/** The flow's cookie as set (`value` its state, nonce, verifier and landing) or cleared (`value` null). */
export function googleFlowCookie(value, { secure }) {
  const body = value ? Buffer.from(JSON.stringify(value)).toString('base64url') : '';
  return [`${googleFlowCookieName(secure)}=${body}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${value ? GOOGLE_FLOW_SECONDS : 0}`, ...(secure ? ['Secure'] : [])].join('; ');
}

/** The flow kept in a request's cookie, or null when it is missing or isn't one. */
export function googleFlowOf(cookieHeader, { secure }) {
  const name = googleFlowCookieName(secure);
  for (const part of String(cookieHeader ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at < 0 || part.slice(0, at).trim() !== name) continue;
    try {
      const flow = JSON.parse(Buffer.from(part.slice(at + 1).trim(), 'base64url').toString('utf8'));
      const ok = ['state', 'nonce', 'verifier'].every((k) => typeof flow?.[k] === 'string' && flow[k].length >= 32 && flow[k].length <= 128);
      return ok ? { state: flow.state, nonce: flow.nonce, verifier: flow.verifier, next: typeof flow.next === 'string' ? flow.next : '/' } : null;
    } catch {
      return null;
    }
  }
  return null;
}

/** Whether two secrets match, in constant time. */
export const sameSecret = (a, b) => {
  const x = Buffer.from(String(a ?? ''));
  const y = Buffer.from(String(b ?? ''));
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
};

/** The issuers an ID token may name: the one discovery gave, and Google's own without its scheme, which Google's tokens may carry. */
export const issuersOf = (issuer) => (issuer === 'https://accounts.google.com' ? [issuer, 'accounts.google.com'] : [issuer]);

const json = (part) => {
  try {
    const value = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
};

/** The `kid` an ID token says it was signed with, so its key can be found; null when it isn't a token at all. */
export function idTokenKid(token) {
  const parts = typeof token === 'string' ? token.split('.') : [];
  return parts.length === 3 ? json(parts[0])?.kid ?? null : null;
}

/** A JWK as a key to verify RS256 with, or null for one that isn't an RSA signing key of at least 2048 bits. */
export function rsaKeyOf(jwk) {
  if (!jwk || jwk.kty !== 'RSA' || (jwk.use !== undefined && jwk.use !== 'sig') || (jwk.alg !== undefined && jwk.alg !== 'RS256')) return null;
  try {
    const key = createPublicKey({ key: { kty: 'RSA', n: jwk.n, e: jwk.e }, format: 'jwk' });
    return key.asymmetricKeyDetails?.modulusLength >= 2048 ? key : null;
  } catch {
    return null;
  }
}

/**
 * An ID token's person, if it is one Google signed for this client, for this
 * flow, for one of our domains, now: `{ value: { sub, email, name } }`, or
 * `{ error }` naming why not (for the log; a person is told the same whatever
 * it is). `key` is the issuer's key for the token's `kid` (a KeyObject, or
 * null), `issuer` discovery's, `nonce` the flow's, `domains` GOOGLE_DOMAINS,
 * `now` milliseconds.
 */
export function verifyIdToken(token, { key, issuer, clientId, nonce, domains, now = Date.now() }) {
  if (typeof token !== 'string' || token.length > 8192) return { error: 'no id token' };
  const parts = token.split('.');
  if (parts.length !== 3 || !parts.every((p) => /^[A-Za-z0-9_-]+$/.test(p))) return { error: 'not a JWT' };
  const header = json(parts[0]);
  if (!header || header.alg !== 'RS256' || header.crit !== undefined) return { error: 'not an RS256 JWT' };
  if (!key) return { error: 'no key for its kid' };
  let good = false;
  try {
    good = verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), key, Buffer.from(parts[2], 'base64url'));
  } catch {
    good = false;
  }
  if (!good) return { error: 'bad signature' };
  const claims = json(parts[1]);
  if (!claims) return { error: 'bad claims' };
  if (!issuersOf(issuer).includes(claims.iss)) return { error: 'another issuer' };
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!audiences.includes(clientId) || (audiences.length > 1 && claims.azp !== clientId)) return { error: 'another client' };
  const nowS = Math.floor(now / 1000);
  if (!Number.isInteger(claims.exp) || claims.exp + GOOGLE_SKEW_SECONDS <= nowS) return { error: 'expired' };
  if (!Number.isInteger(claims.iat) || claims.iat > nowS + GOOGLE_SKEW_SECONDS) return { error: 'issued in the future' };
  if (!sameSecret(claims.nonce, nonce)) return { error: 'another nonce' };
  if (typeof claims.sub !== 'string' || !claims.sub || claims.sub.length > 255) return { error: 'bad sub' };
  if (claims.email_verified !== true) return { error: 'email not verified' };
  const email = emailOf(claims.email);
  if (!email) return { error: 'bad email' };
  if (typeof claims.hd !== 'string' || !domains.includes(claims.hd.toLowerCase())) return { error: 'not one of our domains' };
  const name = (typeof claims.name === 'string' && claims.name.trim() ? claims.name.trim() : email.split('@')[0]).slice(0, 200);
  return { value: { sub: claims.sub, email, name } };
}

/**
 * The role a Google sign-in gives (docs/API.md, "Signing in with Google"), or null when it may
 * not sign this person in. `email` is the ID token's, `admins` GOOGLE_ADMINS (often none), `held`
 * the person the sign-in found (their `role` and `removed_at`), or null for one it makes.
 *
 * - **Someone new**, or someone whose access an admin took (they come back as if new, as before):
 *   an admin if GOOGLE_ADMINS names them, else the team.
 * - **Anyone else keeps the role People gave them**: GOOGLE_ADMINS raises them to admin, and a
 *   Google sign-in never lowers anyone.
 * - **A session or the collector** (any role no sign-in gives, `ROLES`) is never signed in through
 *   Google: null, and the sign-in is refused.
 */
export function googleRole(email, admins, held = null) {
  if (held && !ROLES.includes(held.role)) return null;
  if (admins.includes(email)) return 'admin';
  return held && !held.removed_at ? held.role : 'team';
}
