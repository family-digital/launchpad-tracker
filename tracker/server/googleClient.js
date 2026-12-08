// Google's side of signing in, the I/O (`google.js` holds the rules): its
// discovery document, its signing keys (JWKS) and the code exchange. Every
// address comes from discovery under GOOGLE_ISSUER, so a test's stand-in
// speaks the same protocol on its own port. Discovery is kept for an hour, and
// fetched once for every call waiting on it; the keys until a token names one
// they don't hold, then fetched again at most once a minute (Google rotates them).
import { rsaKeyOf } from './google.js';

const DISCOVERY_MS = 60 * 60 * 1000;
const KEYS_AGAIN_MS = 60 * 1000;
const TIMEOUT_MS = 10_000;

/** A refusal from Google's side, logged by why; the person sees the failed page. */
const googleSaid = (why) => Object.assign(new Error(why), { name: 'GoogleError' });

/** Google's side for `google` (config's `{ issuer, clientId, clientSecret }`); `fetch` and `now` for tests. */
export function createGoogleClient(google, { fetch = globalThis.fetch, now = () => Date.now() } = {}) {
  let discovery = null;
  // The fetch of discovery under way, if one is: calls made meanwhile wait for it rather than each asking Google.
  let discovering = null;
  let keys = { at: -Infinity, byKid: new Map() };

  const getJson = async (url, init = {}) => {
    let res;
    try {
      res = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (err) {
      throw googleSaid(`${new URL(url).pathname} couldn’t be reached (${err.cause?.code ?? err.name})`);
    }
    const body = await res.json().catch(() => null);
    if (!res.ok || !body || typeof body !== 'object') throw googleSaid(`${new URL(url).pathname} answered ${res.status}${body?.error ? ` (${body.error})` : ''}`);
    return body;
  };

  /** The issuer's discovery document: its issuer and endpoints. A failed fetch is kept by no one: the next call asks again. */
  async function discover() {
    if (discovery && now() - discovery.at < DISCOVERY_MS) return discovery.doc;
    discovering ??= (async () => {
      const doc = await getJson(`${google.issuer}/.well-known/openid-configuration`);
      for (const k of ['issuer', 'authorization_endpoint', 'token_endpoint', 'jwks_uri']) if (typeof doc[k] !== 'string') throw googleSaid(`discovery has no ${k}`);
      discovery = { at: now(), doc };
      return doc;
    })().finally(() => {
      discovering = null;
    });
    return discovering;
  }

  /** The key for `kid`, fetching the keys again when it is one they don't hold (at most once a minute). Null when the issuer has no such key. */
  async function keyFor(kid) {
    if (typeof kid !== 'string') return null;
    if (!keys.byKid.has(kid) && now() - keys.at >= KEYS_AGAIN_MS) {
      const { jwks_uri: uri } = await discover();
      const set = await getJson(uri);
      keys = { at: now(), byKid: new Map((Array.isArray(set.keys) ? set.keys : []).map((jwk) => [jwk.kid, rsaKeyOf(jwk)]).filter(([k, v]) => typeof k === 'string' && v)) };
    }
    return keys.byKid.get(kid) ?? null;
  }

  /** The code exchanged for the ID token, with the flow's verifier (PKCE) and the client's secret. */
  async function exchange({ code, verifier, redirectUri }) {
    const { token_endpoint: endpoint } = await discover();
    const body = new URLSearchParams({ grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: redirectUri, client_id: google.clientId, client_secret: google.clientSecret });
    const answer = await getJson(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body });
    if (typeof answer.id_token !== 'string') throw googleSaid('the token endpoint gave no id_token');
    return answer.id_token;
  }

  return { discover, keyFor, exchange };
}
