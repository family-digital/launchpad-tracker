# 13. Password hashing and symmetric cryptography: what is already fine

Every fact on this page says where it comes from and when it was checked. Facts age: check again
before you rely on one.

## What it is and where you find it

Password hashing (Argon2, scrypt, bcrypt, PBKDF2), symmetric encryption (AES, ChaCha20),
message authentication (HMAC), hashes (SHA-2, SHA-3), and key derivation (HKDF). Found
everywhere; the point of this page is to **not** spend migration effort on the parts that are
fine, and to catch the weak ones.

## Why it is at risk and how urgent

NIST IR 8547 says NIST's symmetric standards are "significantly less vulnerable to known quantum
attacks" than its public-key standards, and that "all NIST-approved symmetric primitives that
provide at least 128 bits of classical security are believed to meet the requirements of at least
Category 1 security" (verified 2026-12-03, <https://csrc.nist.gov/pubs/ir/8547/final>, section
4.1.3). Its categories put AES-128 at 1, AES-192 at 3 and AES-256 at 5 (same source).

What **is** a finding:

- symmetric algorithms at the 112-bit level, which NIST will disallow in 2030 (same source), and
  anything weaker (3DES, DES, RC4);
- SHA-1, which IR 8547 says is deprecated for all remaining uses and will be disallowed in
  FIPS-validated modules after 2030 (same source), and MD5;
- symmetric keys or passwords that were **sent** over a classical channel: the algorithm is fine,
  the key may already be recorded (rotate it, [page 8](08-service-to-service-auth.md));
- password hashes with weak parameters (a hygiene issue, unchanged by quantum computing).

Urgency: **hygiene**, except for keys that crossed classical channels (tier 2).

## What to move to

- AES-256-GCM or ChaCha20-Poly1305 for new encryption (AES-128 remains acceptable per IR 8547);
- HMAC-SHA256 or HMAC-SHA512;
- SHA-256 or stronger;
- Argon2id, scrypt or bcrypt for passwords, with current parameters.

## How, per stack

No migration for the algorithms above. Search for and replace: `DES`, `3DES`, `TripleDES`,
`RC4`, `MD5`, `SHA1` / `sha1` used for signatures, integrity or key derivation, and key lengths
under 128 bits.

## How to test it worked

A CI check (wave 0) that fails on new uses of the weak algorithms above, with the file and line.

## Vendor-controlled, and what to do meanwhile

Nothing specific: the providers' symmetric encryption is not a quantum finding.

## Pitfalls

- **Spending the migration on AES.** Moving from AES-128 to AES-256 everywhere costs effort with
  little benefit compared to fixing a single classical key exchange.
- **Forgetting where the symmetric key came from.** A key agreed with ECDH or sent wrapped with RSA
  is only as safe as that exchange.
