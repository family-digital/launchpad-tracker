// A stand-in for Google's OpenID Connect provider, speaking its protocol on a
// local port, so the Tracker's real client (`server/googleClient.js`) talks to
// it unchanged: discovery, the authorization endpoint, the token endpoint
// (authorization code with PKCE and the client's secret) and the JWKS. It signs
// ID tokens RS256 with a key of its own. Node's own modules only.
//
//   const google = await oidcStandIn({ clientId: 'c', clientSecret: 's' });
//   google.user = { sub: '1', email: 'ada@ours.example', name: 'Ada', hd: 'ours.example' };
//   // config: { issuer: google.url, clientId: 'c', clientSecret: 's', domains: [...], admins: [...] }
//   google.requests;  // [{ path, params }, …]: every authorize and token request
//   await google.close();
//
// With `user` set, authorize answers at once (a test's flow); without it, it
// shows a form to pick who signs in (a browser test fills it). `claims` adds to
// or replaces the next ID token's claims (a test of a token gone wrong). With
// `hold` set (a promise), the token endpoint counts each request and answers it
// once `hold` settles (a test of sign-ins waiting on Google).
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { createServer } from 'node:http';

const b64url = (v) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export async function oidcStandIn({ clientId, clientSecret, host = '127.0.0.1' }) {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const kid = randomBytes(6).toString('hex');
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid, use: 'sig', alg: 'RS256' };
  const codes = new Map();
  const standIn = { url: '', user: null, claims: {}, hold: null, requests: [], keyFetches: 0, close: null, kid };

  const idToken = (grant) => {
    const now = Math.floor(Date.now() / 1000);
    const { user } = grant;
    const claims = {
      iss: standIn.url, aud: clientId, sub: user.sub, email: user.email, email_verified: user.email_verified ?? true,
      ...(user.hd ? { hd: user.hd } : {}), name: user.name, nonce: grant.nonce, iat: now, exp: now + 3600, ...standIn.claims,
    };
    standIn.claims = {};
    const signed = `${b64url({ alg: 'RS256', kid, typ: 'JWT' })}.${b64url(claims)}`;
    return `${signed}.${sign('RSA-SHA256', Buffer.from(signed), privateKey).toString('base64url')}`;
  };

  /** A code for `user`, back to the client's redirect URI with its state. */
  const grant = (res, params, user) => {
    const code = randomBytes(16).toString('hex');
    codes.set(code, { user, nonce: params.nonce, challenge: params.code_challenge, redirectUri: params.redirect_uri });
    const back = new URL(params.redirect_uri);
    back.searchParams.set('code', code);
    back.searchParams.set('state', params.state);
    res.writeHead(302, { Location: back.href }).end();
  };

  const readBody = (req) => new Promise((resolve) => {
    let body = '';
    req.on('data', (d) => (body += d)).on('end', () => resolve(Object.fromEntries(new URLSearchParams(body))));
  });
  const json = (res, status, body) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, standIn.url);
    if (url.pathname === '/.well-known/openid-configuration') {
      return json(res, 200, { issuer: standIn.url, authorization_endpoint: `${standIn.url}/authorize`, token_endpoint: `${standIn.url}/token`, jwks_uri: `${standIn.url}/jwks` });
    }
    if (url.pathname === '/jwks') {
      standIn.keyFetches += 1;
      return json(res, 200, { keys: [jwk] });
    }
    if (url.pathname === '/authorize' && req.method === 'GET') {
      const params = Object.fromEntries(url.searchParams);
      standIn.requests.push({ path: '/authorize', params });
      if (params.client_id !== clientId || params.response_type !== 'code' || params.code_challenge_method !== 'S256' || !params.code_challenge) {
        return res.writeHead(400, { 'Content-Type': 'text/plain' }).end('invalid_request');
      }
      if (standIn.user) return grant(res, params, standIn.user);
      const hidden = Object.entries(params).map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`).join('');
      return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(`<!doctype html><html lang="en"><title>Sign in with Google (stand-in)</title><main><h1>Sign in with Google (stand-in)</h1>
<form method="post" action="/authorize">${hidden}
<label>Email <input name="email" required></label><label>Name <input name="name" required></label><label>Workspace domain <input name="hd"></label>
<button type="submit">Continue</button></form></main></html>`);
    }
    if (url.pathname === '/authorize' && req.method === 'POST') {
      const { email, name, hd, ...params } = await readBody(req);
      return grant(res, params, { sub: `g-${createHash('sha256').update(email).digest('hex').slice(0, 12)}`, email, name, hd: hd || undefined });
    }
    if (url.pathname === '/token' && req.method === 'POST') {
      const params = await readBody(req);
      standIn.requests.push({ path: '/token', params: { ...params, client_secret: params.client_secret ? '(given)' : undefined } });
      if (standIn.hold) await standIn.hold;
      const held = codes.get(params.code);
      codes.delete(params.code);
      const verified = held && createHash('sha256').update(params.code_verifier ?? '').digest('base64url') === held.challenge;
      if (params.client_id !== clientId || params.client_secret !== clientSecret) return json(res, 401, { error: 'invalid_client' });
      if (params.grant_type !== 'authorization_code' || !held || !verified || params.redirect_uri !== held.redirectUri) return json(res, 400, { error: 'invalid_grant' });
      return json(res, 200, { access_token: randomBytes(16).toString('hex'), token_type: 'Bearer', expires_in: 3600, id_token: idToken(held) });
    }
    res.writeHead(404).end();
  });
  await new Promise((resolve) => server.listen(0, host, resolve));
  standIn.url = `http://${host}:${server.address().port}`;
  standIn.close = () => new Promise((resolve) => server.close(resolve));
  return standIn;
}
