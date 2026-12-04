# 9. Message and payload encryption: HPKE, sealed boxes, ECIES, JWE, OpenPGP, age

Every fact on this page says where it comes from and when it was checked. Facts age: check again
before you rely on one.

## What it is and where you find it

Encryption to someone's public key, outside TLS: encrypted fields and messages, end-to-end
encrypted payloads, encrypted files and exports, JWE tokens, OpenPGP and age files. Find it in
calls such as `crypto_box_seal`, `Box`, `SealedBox`, `ECIES`, `hpke`, `RSA_OAEP`, `jwe`,
`gpg --encrypt`, `age -r`, and in data formats that carry an ephemeral public key or a
wrapped key.

## Why it is at risk and how urgent

**Record now, decrypt later, with no expiry.** Whoever holds a copy of the ciphertext can decrypt
it once the key exchange (X25519, ECDH, RSA) is broken. Unlike TLS, these ciphertexts are often
stored for years. The age project wrote, on releasing 1.4.0 on 2026-12-01: "Your files encrypted
with legacy keys could become retroactively decryptable in the future, sooner than most of us
anticipated" (verified 2026-12-03, <https://github.com/FiloSottile/age/releases/tag/v1.4.0>).

Urgency: **highest of the encryption uses** where the data must stay secret for years.

## What to move to

- **HPKE** (RFC 9180, verified 2026-12-03, <https://www.rfc-editor.org/rfc/rfc9180>) with a hybrid
  KEM of ML-KEM-768 and X25519, and AES-256-GCM or ChaCha20-Poly1305.
- Or X-Wing (a hybrid KEM of ML-KEM-768 and X25519) where your library offers it; it is still an
  Internet-Draft (verified 2026-12-03,
  <https://datatracker.ietf.org/doc/draft-connolly-cfrg-xwing-kem/>).
- A **version byte** at the start of every ciphertext, so the format can change again.

## How, per stack

- **Python, pyca/cryptography:** HPKE since 47.0.0; ML-KEM with OpenSSL 3.5+ from 48.0.0 (verified
  2026-12-03, <https://raw.githubusercontent.com/pyca/cryptography/main/CHANGELOG.rst>). The HPKE
  KEM list includes `MLKEM768_X25519` (verified 2026-12-03 locally with cryptography 51.0.0).
- **Go:** `crypto/hpke` with post-quantum hybrid KEMs in Go 1.26 (verified 2026-12-03,
  <https://go.dev/doc/go1.26>); `crypto/mlkem` since Go 1.24 (verified 2026-12-03,
  <https://go.dev/doc/go1.24>).
- **libsodium:** 1.0.22 (2026-04-09) adds ML-KEM-768 (`crypto_kem_mlkem768_*`) and X-Wing through
  `crypto_kem_*`, which it recommends for most uses (verified 2026-12-03,
  <https://github.com/jedisct1/libsodium/releases/tag/1.0.22-RELEASE>). `crypto_box_seal` remains
  X25519 only.
- **Apple CryptoKit:** `MLKEM768` and `XWingMLKEM768X25519` from iOS and macOS 26 (verified
  2026-12-03, <https://developer.apple.com/documentation/cryptokit/mlkem768>,
  <https://developer.apple.com/documentation/cryptokit/xwingmlkem768x25519>).
- **Java:** ML-KEM in the JDK since JDK 24 (JEP 496; verified 2026-12-03,
  <https://openjdk.org/jeps/496>).
- **Node.js:** ML-KEM keys in `crypto` since v24.7.0 (verified 2026-12-03,
  <https://nodejs.org/api/crypto.html>).
- **age:** post-quantum recipients (`age1pq1...`, hybrid ML-KEM-768 and X25519 in HPKE) since
  v1.3.0 (2025-12-27); `age-keygen` defaults to them and `age` warns on legacy keys since v1.4.0
  (verified 2026-12-03, <https://github.com/FiloSottile/age/releases/tag/v1.3.0>,
  <https://github.com/FiloSottile/age/releases/tag/v1.4.0>, <https://age-encryption.org/pq-warning>).
- **OpenPGP:** RFC 9980 (June 2026) defines post-quantum OpenPGP (verified 2026-12-03,
  <https://www.rfc-editor.org/rfc/rfc9980>). GnuPG 2.5.23 (2026-09-22) accepts RFC 9980 ML-KEM
  with `--allow-9980`; its default post-quantum mode follows LibrePGP instead (verified 2026-12-03,
  <https://raw.githubusercontent.com/gpg/gnupg/master/NEWS>). The two do not interoperate by
  default: agree a format with every recipient.
- **JWE:** `draft-ietf-jose-hpke-encrypt` was in the RFC Editor's queue (verified 2026-12-03,
  <https://datatracker.ietf.org/doc/draft-ietf-jose-hpke-encrypt/>); post-quantum JWE is not yet
  an RFC. Until it is, encrypt the payload with HPKE in your own versioned envelope.
- **CMS / S/MIME:** see [page 15](15-email-dkim-smime.md).

## How to test it worked

- Round trip: a message sealed to the new key opens with it.
- A message for one recipient does not open with another recipient's key.
- An old-version ciphertext still opens during the transition, and the new code writes only the
  new version.
- Test vectors (fixed keys and inputs, test-only) committed, so other implementations can check.

## Vendor-controlled, and what to do meanwhile

Messaging and file products that encrypt for you. Meanwhile: avoid storing long-lived secrets in
them, and record the vendor's status.

## Pitfalls

- **Re-encrypting does not remove old copies.** Ciphertext already copied, backed up or sent
  remains decryptable later. Rotate what it protected ([page 18](18-backups-and-archives.md)).
- **Pure ML-KEM without the classical part** gives up the safety net if ML-KEM has a flaw; prefer
  a hybrid unless a standard you must follow says otherwise.
- **Rolling your own combiner.** Use HPKE or X-Wing from a library rather than inventing a key
  combination.
