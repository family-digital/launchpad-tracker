# 18. Backups and archives

Every fact on this page says where it comes from and when it was checked. Facts age: check again
before you rely on one.

## What it is and where you find it

Database dumps, file and volume backups, log archives, exports sent to partners, and anything kept
"just in case". Find it in backup jobs and their encryption settings, archive buckets, export
scripts (`pg_dump | gpg -e`, `age -r`), retention policies, and copies on laptops and removable
media.

## Why it is at risk and how urgent

**Record now, decrypt later, in its purest form.** An archive encrypted to a classical public key
(OpenPGP with RSA or ECDH, age X25519 recipients, RSA-wrapped data keys) can be decrypted by anyone
who has a copy, once that key exchange is broken. Archives are kept for years and copied often. The
age project now tells users to "generate new post-quantum keys" and "re-encrypt files" made with
legacy keys (verified 2026-12-03, <https://github.com/FiloSottile/age/releases/tag/v1.4.0>,
<https://age-encryption.org/pq-warning>).

Archives encrypted with a **symmetric** key that never crossed a classical channel (for example a
cloud KMS symmetric key, or a passphrase with a strong KDF) are fine ([page 13](13-passwords-and-symmetric.md)).

Urgency: **high** for archives encrypted to public keys and kept for years.

## What to move to

- Symmetric encryption with keys held in a key management service, where the backup system allows.
- For backups encrypted to a recipient: post-quantum recipients (age `age1pq1...` recipients, or
  OpenPGP with RFC 9980 ML-KEM, see [page 9](09-message-and-payload-encryption.md)).
- Shorter retention for what you do not need.

## How, per stack

- **age:** generate keys with `age-keygen` from v1.4.0 (post-quantum by default), or `age-keygen -pq`
  from v1.3.0 (verified 2026-12-03, <https://github.com/FiloSottile/age/releases/tag/v1.3.0>,
  <https://github.com/FiloSottile/age/releases/tag/v1.4.0>). Re-encrypt each archive without
  writing plaintext to disk, check that the old and new files decrypt to the same bytes, and only
  then destroy the old ciphertext; keep the old identity until every archive has passed:

  ```sh
  age -d -i old.key archive.age | age -r age1pq1... -o archive.pq.age
  cmp <(age -d -i old.key archive.age) <(age -d -i new.key archive.pq.age) && echo same  # bash or zsh
  ```

  (The flags are from age's manual, verified 2026-12-03,
  <https://github.com/FiloSottile/age/blob/v1.4.0/doc/age.1.ronn>; the two lines were not run
  for this page.)
- **OpenPGP:** see page 9 for the two post-quantum formats; agree one with every recipient.
- **Cloud backup services:** if they use the provider's symmetric keys, no change; record it.

## How to test it worked

- A restore test from a re-encrypted archive, on a schedule.
- An inventory of archives with: location, encryption, recipient key type, retention, and the date
  re-encrypted.

## Vendor-controlled, and what to do meanwhile

Backup products with their own encryption. Meanwhile: prefer their symmetric, provider-managed key
options and shorten retention.

## Pitfalls

- **Old copies.** Re-encrypting the primary archive leaves earlier copies (replicas, offsite
  copies, partner copies) decryptable. List them and destroy what you can.
- **Exports already sent** to partners cannot be recalled: rotate the secrets they contained.
- **Re-encryption pipelines** that write plaintext to disk in between.
