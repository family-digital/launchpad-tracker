# 19. Key sizes and performance

Every fact on this page says where it comes from and when it was checked. Facts age: check again
before you rely on one.

## What it is and where you find it

The size and speed of post-quantum algorithms compared with what they replace, for capacity
planning: TLS handshakes, token and certificate sizes, DNS answers, database columns that store
keys or signatures, and CPU cost.

## Why it is at risk and how urgent

Not a risk on its own; sizes are the most common reason a migration breaks something (a header
limit, a packet size, a column width). Urgency: **check before each change**.

## Sizes

ML-KEM and ML-DSA sizes measured on 2026-12-03 with pyca/cryptography 51.0.0; they match FIPS 203
and 204. SLH-DSA sizes are from FIPS 205, Table 2 (verified 2026-12-03,
<https://csrc.nist.gov/pubs/fips/203/final>, <https://csrc.nist.gov/pubs/fips/204/final>,
<https://csrc.nist.gov/pubs/fips/205/final>). Bytes:

| Algorithm | Public key | Ciphertext or signature | Notes |
|---|---|---|---|
| X25519 | 32 | 32 (the peer's public key) | classical, for comparison |
| ML-KEM-768 | 1184 | 1088 | shared secret 32 |
| ML-KEM-1024 | 1568 | 1568 | |
| X25519MLKEM768 in TLS | 1216 (client share) | 1120 (server share) | ML-KEM-768 plus X25519 |
| Ed25519 | 32 | 64 | classical |
| ECDSA P-256 | 65 (uncompressed) | 70 to 72 (DER, typical) | classical |
| RSA-2048 | 256 (modulus) | 256 | classical |
| ML-DSA-44 | 1312 | 2420 | |
| ML-DSA-65 | 1952 | 3309 | |
| ML-DSA-87 | 2592 | 4627 | |
| SLH-DSA-SHA2-128s | 32 | 7856 | small and slow to sign |
| SLH-DSA-SHA2-128f | 32 | 17088 | faster, larger |
| SLH-DSA-SHA2-256s | 64 | 29792 | |

## Performance

Measured on 2026-12-03 on an Apple M4 Max (arm64) with pyca/cryptography 51.0.0 (OpenSSL 4.1.1),
one thread, a 64-byte message; each figure is the median of 7 rounds of 300 to 2000 operations, in
microseconds per operation. Your hardware will differ; measure on yours.

| Operation | Microseconds |
|---|---|
| ML-KEM-768 key generation | 37.5 |
| ML-KEM-768 encapsulation | 9.3 |
| ML-KEM-768 decapsulation | 13.2 |
| X25519 key generation and exchange | 27.7 |
| ML-DSA-65 sign | 217.2 |
| ML-DSA-65 verify | 48.3 |
| Ed25519 sign | 13.7 |
| Ed25519 verify | 35.5 |
| ECDSA P-256 sign | 11.7 |
| ECDSA P-256 verify | 32.7 |
| RSA-2048 sign | 318.9 |
| RSA-2048 verify | 9.9 |

## What this means

- **Key exchange is cheap.** ML-KEM is as fast as X25519 or faster; the cost is about 2.3 KB more
  per full TLS handshake (1216 + 1120 bytes of key shares instead of 64).
- **Signatures are bigger.** An ML-DSA-65 signature is 3309 bytes (4412 characters in base64url),
  about 50 times an Ed25519 signature. Tokens, certificate chains and DNS answers grow; check every
  size limit on the path (cookies, HTTP header buffers, UDP DNS, database columns).
- **Signing is slower than Ed25519 but faster than RSA-2048** in this measurement; verification is
  in the same range as Ed25519 and ECDSA.

## How to test it worked

Before each change: send the largest realistic token or chain through every proxy, load balancer
and client in the path, and compare latency percentiles before and after.

## Pitfalls

- **Header and cookie limits** in proxies and browsers.
- **Fixed-width columns** sized for 64-byte signatures.
- **Assuming the measurement here applies to your hardware.** Measure.
