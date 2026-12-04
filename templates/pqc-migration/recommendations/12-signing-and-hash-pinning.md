# 12. Code, package, image and release signing, and pinning by hash

Every fact on this page says where it comes from and when it was checked. Facts age: check again
before you rely on one.

## What it is and where you find it

Signatures and checks that decide what code runs: release signatures (GPG, Sigstore and cosign,
Authenticode, Apple and Android app signing), container image signatures, package registry
signatures, update signatures in your own products, and the hashes in lock files and image
digests. Find it in CI workflows (`gpg --detach-sign`, `cosign sign`), lock files (`--hash`,
`integrity`), `Dockerfile` `FROM` lines (tag or `@sha256:` digest), CI action references (tag or
commit), and update mechanisms in your products.

## Why it is at risk and how urgent

**Forgery.** A broken signing key lets someone ship code that verifies as yours. Signing keys and
the keys that verify them in deployed software last for years, so they are slow to replace.

**Hashes are not the problem.** SHA-256 and stronger hash functions keep their security against
known quantum attacks at a useful level (NIST IR 8547 places SHA-256 collision search at its
category 2; verified 2026-12-03, <https://csrc.nist.gov/pubs/ir/8547/final>). A dependency pinned by
its SHA-256 hash stays pinned even if the registry's signature scheme falls.

Urgency: **high and cheap for pinning by hash (do it in wave 0); medium for signatures**, highest
for update signatures in software you ship that cannot easily be re-keyed.

## What to move to

1. **Pin by hash now**: lock files with hashes and installs that require them, images by digest,
   CI actions by full commit.
2. **For signatures you control:** ML-DSA-65 alongside the classical signature, both checked, where
   your verifiers support it; SLH-DSA for keys that must last decades and sign rarely (root of an
   update chain).
3. **For update mechanisms in software you ship:** add a second, post-quantum verification key now,
   while you can still ship an update signed with the old key.

## How, per stack

- **Python:** `pip install --require-hashes -r requirements.txt`, or `uv sync --locked` with
  `uv.lock` (which records hashes).
- **Node.js:** `package-lock.json` records `integrity` hashes; install with `npm ci`.
- **Go:** `go.sum` records hashes; `go mod verify`.
- **Containers:** `FROM image@sha256:<digest>`; let a dependency bot update the digest.
- **GitHub Actions:** `uses: owner/action@<full commit sha> # vX.Y.Z`.
- **Signing with a cloud KMS:** AWS KMS has `ML_DSA_44`, `ML_DSA_65` and `ML_DSA_87` signing keys
  (verified 2026-12-03,
  <https://docs.aws.amazon.com/kms/latest/developerguide/symm-asymm-choose-key-spec.html>), and AWS
  describes ML-DSA code signing with AWS Private CA and KMS (verified 2026-12-03,
  <https://aws.amazon.com/blogs/security/post-quantum-ml-dsa-code-signing-with-aws-private-ca-and-aws-kms>).
- **OpenPGP signatures:** RFC 9980 defines ML-DSA for OpenPGP (verified 2026-12-03,
  <https://www.rfc-editor.org/rfc/rfc9980>); see [page 9](09-message-and-payload-encryption.md) for
  GnuPG's two post-quantum modes.
- **Sigstore, cosign, npm provenance, app store signing:** post-quantum signatures are
  **unverified** here: vendor-controlled.

### Registries' TLS, measured

On 2026-12-03 we offered X25519MLKEM768 to package and image registries with OpenSSL 4.1.0. These
negotiated the hybrid: pypi.org, files.pythonhosted.org, proxy.golang.org, repo.maven.apache.org,
crates.io, index.crates.io, rekor.sigstore.dev, fulcio.sigstore.dev. These negotiated X25519 only:
github.com, api.github.com, ghcr.io, registry-1.docker.io, token.actions.githubusercontent.com,
acme-v02.api.letsencrypt.org. registry.npmjs.org negotiated TLS 1.2 with X25519. Measure again
before you rely on this: it changes without notice.

## How to test it worked

- CI fails when a dependency's hash does not match (change one byte of a hash in a test branch).
- Every `FROM` has `@sha256:`; every `uses:` has a 40-character commit.
- For dual signatures: verification fails when either signature is removed.

## Vendor-controlled, and what to do meanwhile

Registry signatures, app stores, OS code signing. Meanwhile: pin by hash, so your builds do not
depend on those signatures for integrity, and record the vendors' status.

## Pitfalls

- **A hash pinned to a tag that moves** (`image:latest`) is not a pin.
- **Installing without the lock file** in one CI job undoes the rest.
- **Update keys embedded in shipped software** are the hardest to change: start with them.
