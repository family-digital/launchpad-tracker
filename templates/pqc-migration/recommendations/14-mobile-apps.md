# 14. Mobile apps

Every fact on this page says where it comes from and when it was checked. Facts age: check again
before you rely on one.

## What it is and where you find it

The cryptography in iOS and Android apps you ship: the TLS of their network stack, certificate or
public-key pinning, on-device encryption, end-to-end encryption, signed requests and tokens the app
verifies, and the app's own signing. Find it in network client setup (URLSession, OkHttp, Cronet,
Ktor, Dio), pinning configuration (`NSPinnedDomains`, network security config, pinning libraries),
cryptographic library calls, and the build's signing setup.

## Why it is at risk and how urgent

- **TLS key exchange: record now, decrypt later**, as for any client ([page 3](03-tls-clients-and-runtimes.md)).
- **End-to-end encryption in the app: record now, decrypt later**, often for data meant to stay
  private for years ([page 9](09-message-and-payload-encryption.md)).
- **Signatures the app verifies** (update manifests, tokens, configuration): forgery.

Urgency: **medium-high**; the app's TLS mostly follows the OS, which you do not control, so focus
on your servers and on the app's own cryptography.

## What to move to

- Servers that offer X25519MLKEM768, so app versions on OS versions that support it get it.
- App-level encryption on a hybrid KEM; app-level signatures verified with a post-quantum or hybrid
  scheme, with the verification key versioned.

## How, per stack

- **iOS and iPadOS:** from iOS and iPadOS 26, "TLS-protected connections will automatically
  advertise" hybrid key exchange, X25519MLKEM768 (verified 2026-12-03,
  <https://support.apple.com/en-us/122756>). The page names no API; a TLS library the app bundles
  follows its own version. On macOS 26 and later, `nscurl --tls-diagnostics https://HOST` shows the
  group a server chooses (same source). CryptoKit
  has `MLKEM768`, `MLDSA65` and `XWingMLKEM768X25519` from 26.0 (verified 2026-12-03,
  <https://developer.apple.com/documentation/cryptokit/mlkem768>,
  <https://developer.apple.com/documentation/cryptokit/mldsa65>,
  <https://developer.apple.com/documentation/cryptokit/xwingmlkem768x25519>).
- **Android:** Conscrypt, the platform TLS provider, is an updatable system module (verified
  2026-12-03, <https://source.android.com/docs/core/ota/modular-system/conscrypt>). Whether a given
  device offers X25519MLKEM768 by default is **unverified**. Network stacks that bundle their own
  TLS (Cronet) follow their own release; check their notes.
- **Cross-platform frameworks** (React Native, Flutter): they use the platform's TLS or bundle
  their own; **unverified** here.

## How to test it worked

- Point a test build at a server you control that logs the negotiated group, and run it on the OS
  versions you support.
- For app-level cryptography: the tests and vectors of [page 9](09-message-and-payload-encryption.md)
  and [page 7](07-tokens-jwt-oidc-saml.md), run on device.

## Vendor-controlled, and what to do meanwhile

The OS's TLS stack and app store signing. Meanwhile: support the hybrid on your servers, keep the
app's own secrets short-lived, and add a second, post-quantum verification key to anything the app
verifies (updates, configuration) in a release now.

## Pitfalls

- **Pinning blocks change.** An app that pins a certificate or a public key cannot follow a change
  of key or algorithm until users update. Pin to a set that includes the next key, or pin a CA you
  control, and plan the change a release ahead.
- **Old app versions live for years.** Keep the server accepting them, and measure what they
  negotiate.
- **Larger tokens and keys** in requests from the app ([page 19](19-key-sizes-and-performance.md)).
