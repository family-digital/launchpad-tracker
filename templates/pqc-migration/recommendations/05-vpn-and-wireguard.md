# 5. VPN and WireGuard

Every fact on this page says where it comes from and when it was checked. Facts age: check again
before you rely on one.

## What it is and where you find it

Site-to-site tunnels (IPsec/IKEv2), remote-access VPNs, WireGuard tunnels and mesh VPNs built on
it. Find it in VPN gateway configuration, cloud VPN connections, WireGuard configuration files
(`[Interface]`, `[Peer]`, `PresharedKey`), and infrastructure code.

## Why it is at risk and how urgent

**Record now, decrypt later**: a VPN tunnel carries everything else, often including protocols that
are not encrypted on their own. Its key exchange (IKEv2 Diffie-Hellman, WireGuard's X25519) is
classical unless a post-quantum layer is added.

Urgency: **high** where unencrypted or sensitive traffic crosses the tunnel.

## What to move to

- **IPsec/IKEv2:** an additional ML-KEM key exchange using RFC 9370 (multiple key exchanges in
  IKEv2, May 2023; verified 2026-12-03, <https://www.rfc-editor.org/rfc/rfc9370.json>). The IETF
  document for ML-KEM in IKEv2 (`draft-ietf-ipsecme-ikev2-mlkem`) was in the RFC Editor's queue
  (verified 2026-12-03, <https://datatracker.ietf.org/doc/draft-ietf-ipsecme-ikev2-mlkem/>).
- **WireGuard:** a pre-shared key on each peer. WireGuard's protocol includes an optional 32-byte
  pre-shared key "for, say, post-quantum resistance" (verified 2026-12-03,
  <https://www.wireguard.com/protocol/>). It must be random per pair of peers, distributed over a
  channel that is itself post-quantum or offline, and rotated. Rosenpass, a separate project that
  derives and rotates that key with a post-quantum key exchange, is not recommended here: its
  latest release, v0.2.3 (2026-08-03), builds on liboqs (`oqs-sys`) with round-3 Kyber and Classic
  McEliece rather than FIPS 203 ML-KEM (verified 2026-12-03,
  <https://github.com/rosenpass/rosenpass/releases>,
  <https://github.com/rosenpass/rosenpass/blob/v0.2.3/rosenpass/Cargo.toml>), and this template
  recommends only mainstream libraries for production.

## How, per stack

- **strongSwan:** 6.0.0 (2024-12-03) supports ML-KEM and RFC 9370 additional key exchanges,
  configured with `keX_` prefixes, for example `ke1_mlkem768` in a proposal. Its ML-KEM came from
  AWS-LC (`openssl` plugin), Botan, wolfSSL or strongSwan's own `ml` plugin; 6.0.2 (2025-07-14)
  added OpenSSL 3.5 or later to the `openssl` plugin (verified 2026-12-03,
  <https://github.com/strongswan/strongswan/releases/tag/6.0.0>,
  <https://github.com/strongswan/strongswan/releases/tag/6.0.2>). Prefer the `openssl` plugin with
  OpenSSL 3.5 or later. Peers "have to agree on a method for each round" unless `keX_none` makes
  the round optional (same source), so during the rollout put `ke1_none` in the same proposal as
  `ke1_mlkem768`: a peer not yet upgraded still connects. Remove `ke1_none` once both sides
  negotiate ML-KEM.
- **WireGuard:** add `PresharedKey = <base64>` to both sides of each `[Peer]`, generated with
  `wg genpsk` and delivered without crossing a classical channel. The key is mixed into the
  handshake, so both sides must hold the same one: change both in one maintenance window, and keep
  the previous configuration to restore if the tunnel does not come back.
- **Cloud VPN services and mesh VPN products:** post-quantum support is **unverified** here;
  check the vendor's documentation.

## How to test it worked

- strongSwan: `swanctl --list-sas` shows the key exchange methods negotiated for each SA.
- WireGuard: `wg show` lists `preshared key: (hidden)` for peers that have one.
- For both, confirm the tunnel carries traffic after the change.

## Vendor-controlled, and what to do meanwhile

Managed VPN gateways and appliances. Meanwhile: add a pre-shared key layer where the product
supports one (IKEv2 has pre-shared key authentication, but that is authentication, not key
exchange; check whether the product mixes it into the keys), keep traffic inside the tunnel
encrypted end to end with hybrid TLS, and record the vendor's status monthly.

## Pitfalls

- **A pre-shared key sent by email or chat** is exposed to the same recording as the tunnel. Deliver
  it out of band.
- **One pre-shared key for every peer** turns one leak into a leak of all tunnels.
- **Both ends must change** for IKEv2. In strongSwan, an additional key exchange that one side
  requires and the other does not offer stops the negotiation: the tunnel does not come up. Use
  `keX_none` during the rollout (above).
- **Changing a WireGuard pre-shared key on one side only** drops the tunnel. Change both sides
  together, with the old configuration kept to roll back.
