# 17. Hardware keys, HSMs and passkeys

Every fact on this page says where it comes from and when it was checked. Facts age: check again
before you rely on one.

## What it is and where you find it

Keys held in hardware: security keys and passkeys (FIDO2/WebAuthn), smart cards and PIV, TPMs,
hardware security modules (HSMs) and cloud HSM services, and the secure enclaves of phones and
laptops. Find it in your identity provider's authenticator settings, the WebAuthn configuration
of your own sign-in (`pubKeyCredParams`), HSM and cloud HSM inventories, and device management.

## Why it is at risk and how urgent

**Forgery**, at the time of sign-in or signing. Passkeys and security keys sign a fresh challenge
each time with ECDSA P-256 or Ed25519 (typical; the algorithms are chosen in WebAuthn's
`pubKeyCredParams`), so there is nothing to record and decrypt later. Hardware cannot be upgraded
by software in most cases, so the change means new devices and re-enrolment.

Urgency: **low-medium**; vendor-controlled. Passkeys remain far better than passwords against
today's attacks: keep them.

## What to move to

When authenticators and platforms support it: ML-DSA. COSE algorithm identifiers for ML-DSA-44,
ML-DSA-65 and ML-DSA-87 are registered as -48, -49 and -50 (verified 2026-12-03,
<https://www.iana.org/assignments/cose/cose.xml>), which is what WebAuthn uses to name algorithms.
Authenticator, browser and platform support for them is **unverified** here.

## How, per stack

- **Your WebAuthn relying party:** list algorithms in `pubKeyCredParams` from configuration, not
  code, and make your server able to verify a new COSE algorithm when a library adds it.
- **HSMs and cloud HSMs:** post-quantum key types are **unverified** here; check the vendor's
  documentation and firmware notes. Cloud KMS ML-DSA keys exist on AWS ([page 10](10-data-at-rest-and-kms.md)).
- **TPMs and secure enclaves:** vendor-controlled.

## How to test it worked

For your own relying party: a test registers and authenticates with each algorithm you list. For
devices: the vendor's documented algorithms, recorded with the date.

## Vendor-controlled, and what to do meanwhile

All of it, except your relying party's configuration. Meanwhile: allow more than one passkey per
account (so a new device can be added without recovery), keep recovery strong, record each vendor's
post-quantum status, and budget for replacing hardware keys when post-quantum models exist.

## Pitfalls

- **Dropping passkeys for a "post-quantum" alternative** that is weaker today.
- **Recovery flows** (email links, SMS) are usually the weakest path; they are not quantum
  questions but they decide the real risk.
