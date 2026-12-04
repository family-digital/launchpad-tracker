# 16. DNSSEC

Every fact on this page says where it comes from and when it was checked. Facts age: check again
before you rely on one.

## What it is and where you find it

Signatures on DNS records that let resolvers verify the answers. Find it in your DNS provider's
DNSSEC settings, the DS records at your registrar, and zone signing configuration if you run your
own authoritative servers.

## Why it is at risk and how urgent

**Forgery** of DNS answers, at the time of resolution. DNSSEC protects integrity, not
confidentiality, so there is nothing to record and decrypt later. Large post-quantum signatures are
hard to fit into DNS messages, and resolvers must support any new algorithm before it is useful.

Urgency: **low**; vendor- and standards-controlled.

## What to move to

Not yet. IANA assigned DNSSEC algorithm number 18 to ML-DSA-44 (`MLDSA44`) on 2026-08-10, based on
`draft-westerbaan-dnssec-mldsa`, with "MAY" as the recommendation for signing and validation
(verified 2026-12-03,
<https://www.iana.org/assignments/dns-sec-alg-numbers/dns-sec-alg-numbers.xml>). Resolver and
provider support is **unverified** here.

## How, per stack

- Keep DNSSEC with ECDSA P-256 (algorithm 13) or Ed25519 (algorithm 15) if you use it now (the
  numbers are from the same IANA registry).
- Do not turn DNSSEC off for this reason.
- Protect resolution in transit with DNS over TLS or HTTPS from resolvers that offer hybrid key
  exchange, where privacy of the queries matters; that is the record-now-decrypt-later part.

## How to test it worked

`dig +dnssec example.com DNSKEY` shows the algorithm numbers of your keys. Nothing to change yet.

## Vendor-controlled, and what to do meanwhile

Your DNS provider, registrar and the resolvers your users use. Meanwhile: watch the provider's
announcements monthly ([prompts/vendor-watch.md](../prompts/vendor-watch.md)).

## Pitfalls

- **Signing with an algorithm resolvers do not know** can make validating resolvers treat the zone
  as unsigned, or fail it: never be first without a test.
- **Response size.** Even ML-DSA-44 signatures are 2420 bytes ([page 19](19-key-sizes-and-performance.md)),
  which pushes DNS answers onto TCP.
