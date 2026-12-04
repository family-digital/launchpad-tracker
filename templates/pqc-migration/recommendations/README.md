# Recommendations: one page per kind of cryptography

Each page has the same shape: what it is and where you find it; why it is at risk and how urgent;
what to move to; how, per stack; how to test it worked; what is vendor-controlled and what to do
meanwhile; pitfalls. Every version or vendor fact says "verified <date>, <source>" or
"unverified". Facts age: check again before you rely on one
([prompts/vendor-watch.md](../prompts/vendor-watch.md) does this monthly).

## How urgent: three kinds of risk

| Urgency | What it means | Why it is urgent |
|---|---|---|
| **Record now, decrypt later** | Data protected today by classical key exchange or encryption (ECDHE, X25519, RSA key transport, ECIES) can be recorded now and decrypted once that cryptography is broken | The exposure has already started for anything that must stay secret for years; every day adds more recorded data |
| **Forgery** | A broken signature or authentication key lets someone act as you: forged tokens, certificates, releases, updates | Nothing needs recording in advance, but signing keys and their verifiers are slow to replace, so the work must be finished before the break |
| **Hygiene** | Weak or inflexible cryptography that is not itself a quantum risk: hard-coded algorithms, no version field, 112-bit symmetric keys, SHA-1 | It makes every other change slower and riskier |

On 2026-12-02 the U.S. Office of the National Cyber Director, NSA and CISA said that recent
disclosures by "American SI companies" impact "the security of some cryptography currently in use",
assessed that they "do not present an immediate and widespread threat", and named no algorithm
(verified 2026-12-03,
<https://www.cisa.gov/news-events/news/joint-statement-recent-advances-cryptographic-and-cybersecurity-capabilities>).
NIST IR 8547 deprecates RSA, ECDSA and EdDSA after 2030 and disallows them after 2035 (verified
2026-12-03, <https://csrc.nist.gov/pubs/ir/8547/final>).

## I have X: which page

| I have... | Page | Urgency |
|---|---|---|
| A website or API on the internet; a load balancer, CDN, API gateway or reverse proxy | [1. TLS at the public edge](01-tls-public-edge.md) | Record now, decrypt later |
| Services that call each other; a service mesh; Kubernetes | [2. TLS inside the network](02-tls-internal-and-mesh.md) | Record now, decrypt later |
| Code in Go, Java, Node.js, Python, Rust, .NET; containers; curl; browsers and phones as clients | [3. TLS clients and runtimes](03-tls-clients-and-runtimes.md) (the runtime table) | Record now, decrypt later |
| SSH to servers, Git over SSH, SFTP, deploy keys | [4. SSH](04-ssh.md) | Record now, decrypt later |
| IPsec or WireGuard tunnels, a VPN | [5. VPN and WireGuard](05-vpn-and-wireguard.md) | Record now, decrypt later |
| PostgreSQL, MySQL, Redis or another database or cache over TLS | [6. Database and cache connections](06-database-and-cache-connections.md) | Record now, decrypt later |
| JWTs, an identity provider, OpenID Connect, SAML | [7. Tokens](07-tokens-jwt-oidc-saml.md) | Forgery |
| Client certificates, `private_key_jwt`, signed requests or webhooks, API keys sent to other services | [8. Service-to-service authentication](08-service-to-service-auth.md) | Record now, decrypt later (secrets in transit); forgery (signatures) |
| Encrypted messages, fields or files; JWE; OpenPGP; age; sealed boxes | [9. Message and payload encryption](09-message-and-payload-encryption.md) | Record now, decrypt later |
| Encrypted disks, buckets or databases; a key management service | [10. Data at rest and KMS](10-data-at-rest-and-kms.md) | Usually fine (symmetric); record now, decrypt later for RSA- or EC-wrapped keys |
| TLS certificates, a private CA, mutual TLS | [11. Certificates and PKI](11-certificates-and-pki.md) | Forgery |
| Release, package or image signing; lock files; CI actions | [12. Signing and hash pinning](12-signing-and-hash-pinning.md) | Forgery |
| Password hashing, AES, HMAC, SHA-2 | [13. Passwords and symmetric cryptography](13-passwords-and-symmetric.md) | Hygiene (mostly already fine) |
| An iOS or Android app | [14. Mobile apps](14-mobile-apps.md) | Record now, decrypt later; forgery |
| Email: DKIM, S/MIME, mail servers | [15. Email](15-email-dkim-smime.md) | Forgery (DKIM); record now, decrypt later (mail in transit) |
| DNSSEC | [16. DNSSEC](16-dnssec.md) | Forgery (low) |
| Security keys, passkeys, HSMs, smart cards | [17. Hardware keys and passkeys](17-hardware-keys-and-passkeys.md) | Forgery (vendor-controlled) |
| Backups, archives, exports | [18. Backups and archives](18-backups-and-archives.md) | Record now, decrypt later |
| Questions about sizes and speed | [19. Key sizes and performance](19-key-sizes-and-performance.md) | Planning |

## Priority order

1. **Know what you have.** Inventory first ([prompts/inventory-repo.md](../prompts/inventory-repo.md),
   [prompts/inventory-live-cloud.md](../prompts/inventory-live-cloud.md)).
2. **Cheap changes with no production effect** (wave 0): pin dependencies by hash (page 12), move
   runtimes and base images to versions that offer the hybrid by default (page 3), make algorithms
   configurable (page 7).
3. **Key exchange at the public edge** (page 1): usually a policy or version change, with the most
   traffic exposed.
4. **Key exchange inside**: internal TLS and mesh (page 2), SSH (page 4), VPN (page 5), databases
   (page 6).
5. **Long-lived encrypted data**: message encryption (page 9), backups and archives (page 18),
   RSA- or EC-wrapped data keys (page 10).
6. **Signatures you control**: tokens (page 7), service-to-service signatures (page 8), release and
   update signing (page 12), private PKI (page 11).
7. **Rotate secrets** that crossed classical channels, after those channels are hybrid (page 8).
8. **Vendor-controlled items**, with interim measures and a monthly watch: public certificates
   (page 11), identity providers (page 7), email (page 15), DNSSEC (page 16), hardware keys
   (page 17), mobile OS (page 14).
9. **Hygiene** throughout (page 13).

The [playbook](../playbook.md) turns this into waves with owners.
