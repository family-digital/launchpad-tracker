# 8. Service-to-service authentication: mutual TLS, `private_key_jwt`, signed requests

Every fact on this page says where it comes from and when it was checked. Facts age: check again
before you rely on one.

## What it is and where you find it

How one service proves to another who it is: client certificates (mutual TLS), signed JWT client
assertions (`private_key_jwt`), signed requests and webhooks, and API keys or client secrets sent
in headers. Find it in HTTP client setup (client certificates, `Authorization` headers),
OAuth client settings (`token_endpoint_auth_method`), webhook verification code, and secret
stores (the names of keys that cross networks).

## Why it is at risk and how urgent

- **Signatures with RSA or elliptic curves** (client certificates, `private_key_jwt`, Ed25519 or
  ECDSA webhook signatures): **forgery**, once the public key is enough to derive the private key.
- **API keys, client secrets and passwords sent over TLS** with classical key exchange: **record
  now, decrypt later**. The secret itself may already be recorded. These are tier 2: protect the
  channel, then rotate the secret ([page 3](03-tls-clients-and-runtimes.md), [prompts/rotate.md](../prompts/rotate.md)).
- **HMAC-signed requests and webhooks** (a shared secret with SHA-256 or SHA-512): not exposed to
  quantum attacks on public-key cryptography (NIST IR 8547, section 4.1.3; verified 2026-12-03,
  <https://csrc.nist.gov/pubs/ir/8547/final>), provided the shared secret was not sent over a
  classical channel.

Urgency: **high for shared secrets that crossed classical channels** (rotate after the channel is
fixed); **medium for signatures**.

## What to move to

- Channels: hybrid TLS everywhere ([page 2](02-tls-internal-and-mesh.md)).
- Signed requests you define: HMAC with a per-client random key of at least 32 bytes, or ML-DSA-65
  plus a classical signature, both required ([page 7](07-tokens-jwt-oidc-saml.md)).
- OAuth client authentication: where the authorization server allows it, `client_secret_jwt`
  (`HS512`, a 64-byte random secret) over hybrid TLS, instead of `private_key_jwt` with RSA or
  ECDSA, until the server accepts ML-DSA. The server then holds a secret that can sign as your
  client, and the secret must reach it over hybrid TLS: see the trade-off and the switch-over on
  [page 7](07-tokens-jwt-oidc-saml.md).
- Client certificates: stay with mutual TLS (it also protects the key exchange once the hybrid is
  on), and move the private CA to ML-DSA when every verifier supports it ([page 11](11-certificates-and-pki.md)).

## How, per stack

- **Webhooks you send:** sign with HMAC-SHA256 and a per-subscriber secret; include a timestamp in
  the signed input; let subscribers hold two secrets during rotation.
- **Webhooks you receive** signed with Ed25519 or ECDSA: vendor-controlled; verify strictly and
  watch for the vendor's change.
- **Cloud provider request signing:** AWS Signature Version 4 signs with HMAC-SHA256, so it is not
  exposed the way public-key signatures are; the multi-region variant SigV4a signs with ECDSA, a
  forgery-class finding (verified 2026-12-03,
  <https://docs.aws.amazon.com/IAM/latest/UserGuide/create-signed-request.html>,
  <https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_sigv.html>). The long-lived access
  keys behind both are tier-2 secrets if they ever crossed a classical channel.
- **Secrets in transit to agents and tools:** keep them out of model context with
  [secret-broker](https://github.com/family-digital/secret-broker), whose outgoing TLS uses the runtime's defaults.

## How to test it worked

- Each channel: the negotiated group (page 3).
- HMAC verification: tests that a wrong secret, a changed body, a replayed old timestamp and a
  missing signature are all refused.
- After a rotation: a call with the old secret fails.

## Vendor-controlled, and what to do meanwhile

Partners and providers that dictate the authentication method. Meanwhile: use the symmetric option
they offer if any, keep secrets short-lived, restrict them by network and scope, and ask for their
post-quantum plans in writing.

## Pitfalls

- **Rotating a secret before its channel is post-quantum** produces a new secret exposed the same
  way.
- **One secret shared by many clients** cannot be rotated without coordinating all of them.
- **mTLS terminated at a load balancer** and passed on as a header: the hop behind the load balancer
  must also be protected and the header must not be forgeable from outside.
