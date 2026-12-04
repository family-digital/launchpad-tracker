# 10. Data at rest and key management service key specs

Every fact on this page says where it comes from and when it was checked. Facts age: check again
before you rely on one.

## What it is and where you find it

Encryption of stored data: disk, database, object storage and backup encryption, envelope
encryption with a cloud key management service (AWS KMS, Google Cloud KMS, Azure Key Vault), and
application-level encryption of fields. Find it in key definitions in infrastructure code
(`key_spec`, `customer_master_key_spec`, `key_usage`), encryption settings of buckets, volumes and
databases, and application code that wraps data keys.

## Why it is at risk and how urgent

- **Symmetric encryption** (AES-256-GCM, a KMS symmetric key) is **not** the problem. NIST IR 8547
  says all NIST-approved symmetric primitives with at least 128 bits of classical security are
  believed to meet its lowest post-quantum category (verified 2026-12-03,
  <https://csrc.nist.gov/pubs/ir/8547/final>).
- **Data keys wrapped with RSA or elliptic curves** (RSA-OAEP key transport, ECIES, ECDH key
  agreement): **record now, decrypt later** for as long as the data is kept. Anyone with a copy of
  the wrapped key and the data can unwrap later.

Urgency: **low for symmetric KMS keys (no change)**; **high for RSA- or EC-wrapped data that must
stay secret for years.**

## What to move to

- Keep symmetric key management for data at rest.
- Where you need public-key wrapping (a producer that must encrypt without being able to decrypt):
  ML-KEM-768, ideally in a hybrid with X25519 through HPKE ([page 9](09-message-and-payload-encryption.md)).

## How, per stack

- **AWS KMS key specs** (verified 2026-12-03,
  <https://docs.aws.amazon.com/kms/latest/developerguide/symm-asymm-choose-key-spec.html>):
  - `SYMMETRIC_DEFAULT` is AES-256-GCM: no change needed;
  - `ML_KEM_512`, `ML_KEM_768`, `ML_KEM_1024` for key encapsulation (Encapsulate and Decapsulate).
    These are ML-KEM on its own, not a hybrid: to wrap data keys, prefer HPKE with a hybrid KEM
    from a library (page 9), unless you accept resting on ML-KEM alone;
  - `ML_DSA_44`, `ML_DSA_65`, `ML_DSA_87` for signatures;
  - `RSA_*` with `ENCRYPT_DECRYPT` usage, and `ECC_*` with `KEY_AGREEMENT` usage, are the findings.
- **Google Cloud KMS, Azure Key Vault, HashiCorp Vault:** post-quantum key types are **unverified**
  here; check each product's documentation.
- **Application-level envelope encryption:** if the data key is wrapped by a symmetric KMS key, no
  change. If it is wrapped with an RSA public key (for example so a front end can encrypt for a
  back end), move to ML-KEM or HPKE with a hybrid KEM.

## How to test it worked

- List keys and their specs (`aws kms list-keys`, `aws kms describe-key`): no `RSA_*` with
  `ENCRYPT_DECRYPT` and no `ECC_*` with `KEY_AGREEMENT` left in use for long-lived data.
- New data written after the change carries the new format's version; a test decrypts both old and
  new.

## Vendor-controlled, and what to do meanwhile

Products that encrypt your data with their own public-key scheme. Meanwhile: prefer their symmetric
or provider-managed options, and record their status.

## Pitfalls

- **Re-wrapping the data key is not enough** if an old wrapped copy exists elsewhere (backups,
  replicas, logs). See [page 18](18-backups-and-archives.md).
- **Calls to the key service itself** cross TLS: check the client's TLS library (page 3).
- **Moving symmetric keys "to be safe"** costs effort and buys nothing: put the effort elsewhere.
