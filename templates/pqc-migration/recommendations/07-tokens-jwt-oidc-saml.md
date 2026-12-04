# 7. Tokens: JWT and JWS, OpenID Connect, SAML

Every fact on this page says where it comes from and when it was checked. Facts age: check again
before you rely on one.

## What it is and where you find it

Signed tokens that prove who someone is: session tokens and API access tokens (JWT/JWS with
`RS256`, `PS256`, `ES256`, `EdDSA`), OpenID Connect ID tokens from an identity provider, SAML
assertions (XML signatures), and the key documents that publish the verification keys (JWKS,
SAML metadata). Find it in calls like `jwt.encode`/`jwt.decode`, `jose`, `jsonwebtoken`, JWKS URLs
(`/.well-known/jwks.json`, `/.well-known/openid-configuration`), SAML metadata files, and identity
provider settings.

## Why it is at risk and how urgent

**Forgery.** Whoever can compute the private key from the public one (which is published) can mint
valid tokens and act as any user. Tokens signed with HMAC (`HS256`, `HS512`) use a shared secret
and are not exposed this way. Signing keys are usually long-lived and verifiers are spread across
many services, so replacing them takes long: start early.

Urgency: **high for tokens you sign yourself** (you control the timeline); **vendor-controlled for
tokens your identity provider signs**.

## What to move to

- **ML-DSA-65 together with a classical signature (Ed25519 or ECDSA), both required**, for tokens
  you define. In JOSE, the ML-DSA algorithms are `ML-DSA-44`, `ML-DSA-65` and `ML-DSA-87` with key
  type `AKP` (RFC 9964, May 2026; verified 2026-12-03, <https://www.rfc-editor.org/rfc/rfc9964.txt>,
  <https://www.iana.org/assignments/jose/jose.xml>). In COSE they are -48, -49 and -50 (verified
  2026-12-03, <https://www.iana.org/assignments/cose/cose.xml>).
- **A versioned key document**: each key carries its version and algorithms; verifiers take the
  algorithm from the pinned key, never from the token's header.
- Where tokens never leave one service, **HMAC** (`HS512` with a 64-byte random key) is already
  post-quantum and simpler.

## How, per stack

- **Node.js `jose`** (panva): ML-DSA JOSE identifiers since v6.1.0 (2025-08-27; verified
  2026-12-03, <https://github.com/panva/jose/releases/tag/v6.1.0>).
- **Python:** PyJWT's changelog has no ML-DSA (verified 2026-12-03 for 2.15.1,
  <https://raw.githubusercontent.com/jpadilla/pyjwt/master/CHANGELOG.rst>). pyca/cryptography has
  ML-DSA keys (48.0.0 and later with OpenSSL 3.5+; verified 2026-12-03,
  <https://raw.githubusercontent.com/pyca/cryptography/main/CHANGELOG.rst>), so a small JWS layer
  of your own over it is possible: keep it to compact JWS with a fixed algorithm per key.
- **Go:** `crypto/mldsa` in Go 1.27 (verified 2026-12-03, <https://go.dev/doc/go1.27>).
- **Java:** ML-DSA in the JDK since JDK 24, JEP 497 (verified 2026-12-03,
  <https://openjdk.org/jeps/497>). JOSE library support (for example Nimbus) is **unverified**.
- **.NET 10:** an `MLDsa` type, marked experimental (verified 2026-12-03,
  <https://learn.microsoft.com/dotnet/core/whats-new/dotnet-10/libraries>).
- **Keycloak:** an ML-DSA generated-key provider was merged to the main branch on 2026-11-16 and is
  not in release 26.8.2 (2026-11-05) (verified 2026-12-03,
  <https://github.com/keycloak/keycloak/pull/55099>,
  <https://www.keycloak.org/docs/latest/release_notes/index.html>).
- **Hosted identity providers** (Auth0, Okta, Entra ID, Cognito, Google): **unverified** here;
  check each provider's documented signing algorithms.
- **SAML:** XML Signature 1.1 is a W3C Recommendation of 11 April 2013 and defines no ML-DSA
  (verified 2026-12-03, <https://www.w3.org/TR/xmldsig-core1/>). SAML stays classical until the
  standards and providers move.

### The hybrid, for tokens you define

1. Publish a key document with one entry per key version: `{"kid": "v2", "alg": ["ML-DSA-65",
   "Ed25519"], "keys": {...}}`, with both public keys.
2. Sign the same signing input with both keys. Carry both signatures (two signatures in JWS JSON
   serialization, or your own format with one field per algorithm).
3. The verifier looks up `kid`, requires **both** signatures to verify with that entry's keys, and
   refuses a token whose header names any other algorithm.
4. Accept the old version (`ES256` alone) until a fixed end date, then refuse it.

## How to test it worked

Tests that all pass: a valid hybrid token verifies; removing or corrupting either signature
fails; a token signed with another key fails; a token whose header says `none`, `HS256` or any
algorithm the key does not have fails; an old-version token verifies before the end date and fails
after it (with a fixed clock).

## Vendor-controlled, and what to do meanwhile

ID tokens and SAML assertions from your identity provider. Meanwhile:

- keep token lifetimes short, so a forged token's window is small and a key change spreads fast;
- pin the algorithm per key in your verifiers, and fetch keys only from the provider's documented
  URL over hybrid TLS;
- for **client authentication** to the provider, consider `client_secret_jwt` with `HS512` and a
  64-byte random secret instead of `private_key_jwt` with RSA or ECDSA, where the provider allows
  it. It trades a future forgery risk for a present one: the provider must store the secret in a
  form it can use, so a leak at the provider lets someone authenticate as your client; and the
  secret must reach the provider over a hybrid TLS connection (its console or API), or it is
  exposed to recording like any other. Register the new method beside the old one, switch the
  client, check that it signs in, and only then remove the old key, so you can switch back;
- make your verifiers ready for `ML-DSA-65` with key type `AKP`, behind the same algorithm checks,
  so you can accept the provider's new keys the day they appear.

## Pitfalls

- **Taking the algorithm from the token header** lets an attacker choose it. Always from the key.
- **Accepting "either signature"** in a hybrid defeats it: both must verify.
- **Token size.** An ML-DSA-65 signature is 3309 bytes, 4412 characters in base64url
  ([page 19](19-key-sizes-and-performance.md)). Tokens in cookies and headers may exceed limits
  (cookie size, proxy header buffers). Test through every proxy.
- **Caches of the key document** keep old keys after rotation; set lifetimes.
