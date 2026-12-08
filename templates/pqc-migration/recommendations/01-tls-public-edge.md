# 1. TLS at the public edge

Every fact on this page says where it comes from and when it was checked. Facts age: check again
before you rely on one.

## What it is and where you find it

The TLS that a client on the internet negotiates with the first thing it reaches: a cloud load
balancer, a CDN, an API gateway, or a reverse proxy (nginx, Caddy, Traefik, HAProxy, Envoy) in
front of your application. Find it in:

- infrastructure code: listener and policy settings (`ssl_policy`, `SslPolicy`,
  `security_policy`, `minimum_protocol_version`), CDN viewer settings, gateway domain settings;
- proxy configuration: `ssl_ecdh_curve`, `curves`, `curvePreferences`, `ecdh_curves`;
- the live endpoint itself, by measuring it (below).

## Why it is at risk and how urgent

**Record now, decrypt later.** Classical key exchange (ECDHE with X25519 or P-256) protects
today's traffic. Anyone who records it can decrypt it once that key exchange is broken. Every
request, cookie, token and password that crosses the edge is exposed to that.

The fix is the hybrid key exchange **X25519MLKEM768**: ML-KEM-768 and X25519 together, so the
session is safe unless both are broken. It is a TLS 1.3 key-exchange group (codepoint 0x11EC,
verified 2026-12-03, <https://www.iana.org/assignments/tls-parameters/tls-parameters.xhtml#tls-parameters-8>),
specified in RFC 10024 (Proposed Standard, August 2026; verified 2026-12-03,
<https://www.rfc-editor.org/rfc/rfc10024>).

Urgency: **high, and usually cheap**: for most stacks it is a policy or version change, and
clients that do not offer the hybrid still connect with X25519.

## What to move to

- TLS 1.3 with X25519MLKEM768 offered first, and X25519 (and P-256 if you serve clients that need
  it) as the fallback.
- Keep TLS 1.2 only if you serve clients that need it: hybrid groups are TLS 1.3 only, so a TLS 1.2
  session stays classical.

Browsers already offer the hybrid: Chrome from 131 (verified 2026-12-03,
<https://security.googleblog.com/2024/09/a-new-path-for-kyber-on-web.html>), Firefox desktop from
132 (verified 2026-12-03, <https://bugzilla.mozilla.org/show_bug.cgi?id=1919097>), and Apple's
iOS, iPadOS, macOS and visionOS 26 (verified 2026-12-03, <https://support.apple.com/en-us/122756>).
See [page 3](03-tls-clients-and-runtimes.md) for clients and runtimes.

## How, per stack

### AWS Application and Network Load Balancers

- Post-quantum policies exist for both: `ELBSecurityPolicy-TLS13-1-3-PQ-2025-09`,
  `-TLS13-1-2-PQ-2025-09`, `-TLS13-1-2-Res-PQ-2025-09`, `-TLS13-1-2-Ext1-PQ-2025-09`,
  `-TLS13-1-2-Ext2-PQ-2025-09`, `-TLS13-1-0-PQ-2025-09`, FIPS variants, and CNSA 2.0 variants
  that use pure ML-KEM-1024. They offer X25519MLKEM768, SecP256r1MLKEM768 and SecP384r1MLKEM1024 on
  TLS 1.3 (verified 2026-12-03,
  <https://docs.aws.amazon.com/elasticloadbalancing/latest/application/describe-ssl-policies.html>,
  <https://docs.aws.amazon.com/elasticloadbalancing/latest/network/describe-ssl-policies.html>).
- **The default depends on how the listener is made**: the console proposes
  `ELBSecurityPolicy-TLS13-1-2-Res-PQ-2025-09`, while the API, CLI, CloudFormation and CDK default to
  `ELBSecurityPolicy-2016-08`, which has no hybrid group (verified 2026-12-03, same pages). Listeners
  made from code are therefore usually classical. Set the policy explicitly.
- Change: set the listener's `SslPolicy` (Terraform `ssl_policy`) to the `-PQ-2025-09` policy with
  the same TLS 1.2 range you have now. Check the list with
  `aws elbv2 describe-ssl-policies --names <policy>` before you choose.

### Amazon CloudFront

- Viewer side: X25519MLKEM768 and SecP256r1MLKEM768 are supported on TLS 1.3 (verified 2026-12-03,
  <https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/secure-connections-supported-viewer-protocols-ciphers.html>).
- Origin side: CloudFront to your origin offers only classical groups (prime256v1, secp384r1,
  X25519) (verified 2026-12-03,
  <https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/secure-connections-supported-ciphers-cloudfront-to-origin.html>).
  That hop is vendor-controlled: record it as its own finding.

### Amazon API Gateway

- Post-quantum security policies (`SecurityPolicy_TLS13_1_2_PQ_2025_09`, with PFS and FIPS
  variants) exist for Regional and private REST APIs and their custom domains; there is none for
  edge-optimized endpoints. The default is `TLS_1_0` for Regional APIs and `TLS_1_2` for custom
  domains. The connection from API Gateway to your integration uses TLS 1.2 (verified 2026-12-03,
  <https://docs.aws.amazon.com/en_us/apigateway/latest/developerguide/apigateway-security-policies-list.html>).
- Change: set the domain's or API's security policy to a `_PQ_` policy. An edge-optimized endpoint
  must move to Regional (optionally behind CloudFront) to get one.

### Cloudflare

- Visitors: as of October 2022, every website and API served over TLS 1.3 supports hybrid
  post-quantum key agreement (first draft Kyber hybrids, now X25519MLKEM768; verified
  2026-12-08, <https://blog.cloudflare.com/post-quantum-for-all/>,
  <https://developers.cloudflare.com/ssl/post-quantum-cryptography/>), for clients that offer
  it. Origin: "Automatic" key exchange is on by default and offers X25519MLKEM768 when the
  origin supports it; a "Post-quantum hybrid" requirement makes the connection fail (error
  525) if the origin does not (verified 2026-12-03, <https://developers.cloudflare.com/ssl/post-quantum-cryptography/>,
  <https://developers.cloudflare.com/ssl/post-quantum-cryptography/pqc-to-origin/>).
- Change: make the origin support it (page 3), verify, then require it.

### Google Cloud load balancing

- X25519MLKEM768 is on by default for the frontend TLS of Google Cloud load balancers since
  October 2026, with an option to defer until October 2027; it does not cover the backend
  connection (verified 2026-12-03, <https://docs.cloud.google.com/load-balancing/docs/post-quantum-tls>).
- Change: make sure no deferral is set; treat the backend hop as internal TLS (page 2).

### nginx

- `ssl_ecdh_curve` defaults to `auto`, which uses the TLS library's built-in list (verified
  2026-12-03, <https://nginx.org/en/docs/http/ngx_http_ssl_module.html>). With OpenSSL 3.5 or later,
  whose default key shares are X25519MLKEM768 and X25519 (verified 2026-12-03,
  <https://openssl-library.org/news/openssl-3.5-notes/>), that offers the hybrid.
- Change: build or install nginx against OpenSSL 3.5 or later, and remove any `ssl_ecdh_curve` line
  that names only classical curves, or put `X25519MLKEM768` first in it.

### Caddy

- Caddy 2.10.0 (2025-04-18) supports `x25519mlkem768` by default (verified 2026-12-03,
  <https://github.com/caddyserver/caddy/releases/tag/v2.10.0>).
- Change: upgrade to 2.10.0 or later; remove a `curves` setting that leaves the hybrid out.

### Traefik

- Traefik is written in Go; v3.5.0's `go.mod` requires Go 1.24 (verified 2026-12-03,
  <https://github.com/traefik/traefik/blob/v3.5.0/go.mod>), and Go 1.24 offers X25519MLKEM768 by
  default when no curve preferences are set (verified 2026-12-03, <https://go.dev/doc/go1.24>). A
  Traefik built with Go 1.24 or later therefore offers it unless `curvePreferences` in a TLS option
  leaves it out (inferred from the two sources; check your build's Go version with
  `traefik version`).
- Change: upgrade, and add `X25519MLKEM768` to any `curvePreferences` you set.

### HAProxy

- HAProxy has `curves` on bind lines and `ssl-default-bind-curves` globally (verified 2026-12-03,
  <https://docs.haproxy.org/3.2/configuration.html>). When neither is set, it uses the TLS library's
  defaults (inferred from the documentation; unverified by test).
- Change: run HAProxy linked to OpenSSL 3.5 or later (`haproxy -vv` shows the library), and put
  `X25519MLKEM768` first in any curves list you set.

### Envoy

- Envoy 1.40.0 added X25519MLKEM768 to the default ECDH curves for downstream and upstream TLS,
  including FIPS builds; the runtime flag `envoy.reloadable_features.pqc_default_ecdh_curves` turns
  it off (verified 2026-12-03,
  <https://github.com/envoyproxy/envoy/blob/main/changelogs/1.40.0.yaml>).
- Change: upgrade to 1.40 or later and remove `ecdh_curves` settings that leave it out.

## How to test it worked

With OpenSSL 3.5 or later on the testing machine (`openssl version`):

```sh
openssl s_client -connect shop.example.com:443 -servername shop.example.com -groups X25519MLKEM768 -brief </dev/null
# expect a line with "group: X25519MLKEM768"; the handshake fails if the server does not offer it
openssl s_client -connect shop.example.com:443 -servername shop.example.com -groups X25519 -brief </dev/null
# expect a successful handshake: clients without the hybrid still connect
```

[secret-broker](https://github.com/family-digital/secret-broker), if you run it, has a `tls_info` tool that reports the same for the hosts
in its policy. Then watch the endpoint's error rate for a day.

## Vendor-controlled, and what to do meanwhile

- The CDN-to-origin hop (CloudFront) and the gateway-to-integration hop (API Gateway) are
  classical and only the vendor can change them. Meanwhile: keep that hop inside the provider's
  network where possible, keep long-lived secrets off it, and record its status monthly
  ([prompts/vendor-watch.md](../prompts/vendor-watch.md)).
- Edge-optimized API Gateway endpoints have no post-quantum policy: move to Regional.

## Pitfalls

- **Explicit curve lists pin you to the past.** A config line written years ago (`X25519:P-256`)
  overrides the library's new default. Search for it.
- **The default for listeners made by code is the old policy** on AWS load balancers.
- **Bigger ClientHello.** The hybrid key share is 1216 bytes (an ML-KEM-768 encapsulation key of
  1184 bytes plus 32 for X25519; FIPS 203, verified 2026-12-03,
  <https://csrc.nist.gov/pubs/fips/203/final>), which pushes the ClientHello past one packet.
  Middleboxes that mishandle that break the handshake. Test through every network path that
  matters, including corporate proxies.
- **TLS 1.2 never gets the hybrid.** If most of an endpoint's clients use TLS 1.2, the change does
  little until they move.
- **Measuring with a client that does not offer the hybrid** (an old OpenSSL, LibreSSL) shows
  classical results for a server that is fine.
