# 11. Certificates and PKI

Every fact on this page says where it comes from and when it was checked. Facts age: check again
before you rely on one.

## What it is and where you find it

X.509 certificates and the authorities that sign them: public web certificates (from a public CA
or a cloud certificate manager), private CAs for internal TLS and mutual TLS, client certificates,
device certificates, and the trust stores that hold roots. Find it in certificate managers
(AWS ACM, cert-manager, ACME clients), private CA configuration, `openssl req`/`x509` commands,
and trust store bundles.

## Why it is at risk and how urgent

**Forgery.** A broken CA key lets anyone issue certificates the CA's clients trust. A broken
server key lets someone impersonate that server. Both matter at the moment of connection, not
retroactively, so certificates are not a record-now-decrypt-later risk. But roots and
intermediates live for many years and trust stores move slowly, so the transition takes long.

NIST IR 8547 deprecates RSA, ECDSA and EdDSA signatures after 2030 and disallows them after 2035
(verified 2026-12-03, <https://csrc.nist.gov/pubs/ir/8547/final>).

Urgency: **medium**; **high for private CAs with long-lived roots** you control.

## What to move to

- **Private PKI:** ML-DSA (RFC 9881, October 2025; verified 2026-12-03,
  <https://www.rfc-editor.org/rfc/rfc9881>) once every relying party supports it, or composite
  ML-DSA certificates (RFC 10073, November 2026; verified 2026-12-03,
  <https://www.rfc-editor.org/rfc/rfc10073>) as a bridge. SLH-DSA certificates (RFC 9909) for roots
  that must last and are verified rarely (verified 2026-12-03, <https://www.rfc-editor.org/rfc/rfc9909>).
- **Public web PKI:** nothing to switch yet. Google wrote that Chrome has "no immediate plan to add
  traditional X.509 certificates containing post-quantum cryptography to the Chrome Root Store",
  and is working on Merkle Tree Certificates instead, with phases planned for 2027 (verified
  2026-12-03, <https://blog.google/security/cultivating-a-robust-and-efficient-quantum-safe-https/>,
  where the Security Blog address now redirects).
  Prepare by automating issuance (ACME) and keeping certificates short-lived.

## How, per stack

- **AWS Certificate Manager** issues RSA_2048, EC_prime256v1 and EC_secp384r1 certificates (verified
  2026-12-03, <https://docs.aws.amazon.com/acm/latest/userguide/acm-certificate-characteristics.html>).
  No post-quantum option: vendor-controlled.
- **AWS Private CA** issues ML-DSA CAs and certificates (verified 2026-12-03,
  <https://aws.amazon.com/about-aws/whats-new/2025/11/aws-private-ca-post-quantum-digital-certificates>).
- **Go:** ML-DSA in `crypto/x509` and as TLS signature schemes in Go 1.27 (verified 2026-12-03,
  <https://go.dev/doc/go1.27>).
- **rustls:** ML-DSA certificates on by default from 0.23.44 (2026-09-07; verified 2026-12-03,
  <https://github.com/rustls/rustls/releases>).
- **OpenSSL 3.5:** ML-DSA and SLH-DSA (verified 2026-12-03,
  <https://openssl-library.org/news/openssl-3.5-notes/>). Using ML-DSA certificates in TLS needs the
  TLS signature schemes; the IETF draft `draft-ietf-tls-mldsa` was in the RFC Editor's queue
  (verified 2026-12-03, <https://datatracker.ietf.org/doc/draft-ietf-tls-mldsa/>).
- **cert-manager, Vault PKI, step-ca, other private CAs:** **unverified** here.

## How to test it worked

- `openssl x509 -in cert.pem -noout -text | grep 'Signature Algorithm'` shows ML-DSA (or the
  composite) for the new chain.
- A test client of every kind you support connects with the new chain; one that does not support
  it fails in a test, not in production.

## Vendor-controlled, and what to do meanwhile

Public certificates, browser and OS trust stores, cloud certificate managers. Meanwhile:

- automate renewal everywhere, so a change of algorithm is a setting;
- keep validity short;
- record which certificates are pinned anywhere (mobile apps, partner allow-lists), because pins
  block a change of key.

## Pitfalls

- **Large chains.** ML-DSA-65 public keys are 1952 bytes and signatures 3309 bytes
  ([page 19](19-key-sizes-and-performance.md)); a chain of a few certificates adds many kilobytes to
  every full handshake.
- **Relying parties you forgot**: embedded devices, old Java trust stores, partner systems that pin
  your CA.
- **Hybrid key exchange does not need new certificates.** Turn on X25519MLKEM768 now
  ([page 1](01-tls-public-edge.md)); certificates are a separate project.
