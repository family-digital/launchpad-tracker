# 2. TLS inside the network and the service mesh

Every fact on this page says where it comes from and when it was checked. Facts age: check again
before you rely on one.

## What it is and where you find it

TLS between your own services: internal load balancers, service-to-service HTTPS and gRPC, a
service mesh's mutual TLS (Istio, Linkerd), the Kubernetes control plane, and calls from your
services to cloud APIs. Find it in mesh and ingress configuration, Kubernetes manifests and Helm
values, internal load balancer settings, and in the TLS library of every service (page 3).

## Why it is at risk and how urgent

**Record now, decrypt later**, for an attacker who can record traffic inside your network or your
provider's: less likely than at the edge, but what crosses it is often more sensitive (database
credentials, internal tokens, personal data in bulk). The certificates that authenticate the
connection are a forgery risk that matters only at the time of the handshake, so they come later
([page 11](11-certificates-and-pki.md)).

Urgency: **medium-high**; often free with version upgrades you would make anyway.

## What to move to

TLS 1.3 with X25519MLKEM768 between every pair of services, which needs **both ends** to offer it.

## How, per stack

### Service mesh

- **Linkerd** 2.19 uses hybrid ML-KEM-768 key exchange by default for meshed traffic (verified
  2026-12-03, <https://linkerd.io/2025/10/31/announcing-linkerd-2.19>). Upgrade.
- **Istio** has a `pqc` option for `COMPLIANCE_POLICY` that enforces TLS 1.3 and X25519MLKEM768 for
  mTLS between proxies and ztunnels, gateway TLS and the istiod xDS server; in ambient mode it must
  be set in both pilot and ztunnel (verified 2026-12-03,
  <https://github.com/istio/istio/blob/master/releasenotes/notes/pqc.yaml>). Because it enforces,
  every peer must support the hybrid before you turn it on.
- **Envoy** on its own: 1.40.0 offers X25519MLKEM768 by default upstream and downstream (verified
  2026-12-03, <https://github.com/envoyproxy/envoy/blob/main/changelogs/1.40.0.yaml>).

### Kubernetes control plane

Kubernetes v1.33 is built with Go 1.24, which offers X25519MLKEM768 by default, so the API server
and clients built with Go 1.24 or later negotiate it (verified 2026-12-03,
<https://kubernetes.io/blog/2025/07/18/pqc-in-k8s/>). Older `kubectl` binaries and controllers
built with older Go stay classical: upgrade them too.

### Internal load balancers

The same policies as at the edge apply ([page 1](01-tls-public-edge.md)): an internal AWS
Application or Network Load Balancer needs a `-PQ-2025-09` policy set explicitly.

### Services in Go, Java, Node.js, Python, Rust, .NET

The runtime decides: see the table on [page 3](03-tls-clients-and-runtimes.md). For a service that
calls another, the caller's runtime must offer the hybrid and the callee's must accept it.

### Calls to cloud provider APIs

AWS Secrets Manager supports hybrid post-quantum TLS (verified 2026-12-03,
<https://aws.amazon.com/about-aws/whats-new/2026/04/aws-secrets-manager-post-quantum-tls/>); AWS
KMS and ACM do too on their non-FIPS endpoints, per AWS's post of 2025-04-07 (verified 2026-12-03,
<https://aws.amazon.com/blogs/security/ml-kem-post-quantum-tls-now-supported-in-aws-kms-acm-and-secrets-manager>).
Your SDK's TLS library must offer the hybrid: the Secrets Manager announcement (2026-04-14) lists
the SDKs for Rust, Go, Node.js and Kotlin, Python with OpenSSL 3.5 or later, and Java v2 from
2.35.11 with extra configuration (same source). For other services and SDKs, check your SDK's
documentation.

## How to test it worked

- From a pod or host inside the network, with OpenSSL 3.5 or later:
  `openssl s_client -connect service.internal.example:443 -groups X25519MLKEM768 -brief </dev/null`.
- Envoy 1.39 added a `%DOWNSTREAM_TLS_GROUP%` access-log field (verified 2026-12-03,
  <https://www.envoyproxy.io/docs/envoy/latest/version_history/version_history>): log it to see the
  negotiated group of every connection.
- For a mesh, check the mesh's own metrics or logs for the negotiated group, and test a connection
  from a workload that has not been upgraded, if you expect any.

## Vendor-controlled, and what to do meanwhile

Managed services whose TLS you cannot configure (a managed queue, a hosted database proxy): record
their documented status with the date, and keep the most sensitive data off them until they move
([prompts/vendor-watch.md](../prompts/vendor-watch.md)).

## Pitfalls

- **Enforcing too early.** Istio's `pqc` policy refuses peers that cannot negotiate the hybrid.
  Upgrade everything first, measure, then enforce.
- **Sidecars and the application both doing TLS.** With a mesh, the application may also make its
  own TLS connections (to external services, to databases). Both layers need checking.
- **Old clients in the long tail**: cron jobs, batch images, debugging tools and third-party
  agents running old runtimes.
- **Mutual TLS certificate signatures stay classical** until your private PKI moves (page 11).
  That does not weaken the key exchange; it is a separate, later step.
