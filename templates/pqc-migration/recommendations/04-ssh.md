# 4. SSH

Every fact on this page says where it comes from and when it was checked. Facts age: check again
before you rely on one.

## What it is and where you find it

SSH to servers and bastions, `git` over SSH, deploy keys, CI runners that SSH or pull over SSH,
`scp`/`rsync`/`sftp` transfers. Find it in `~/.ssh/config` and `/etc/ssh/ssh_config`,
`/etc/ssh/sshd_config`, `known_hosts`, CI files, infrastructure code that creates key pairs, and
`ssh-keygen` invocations.

## Why it is at risk and how urgent

- **Key exchange: record now, decrypt later.** A recorded SSH session with classical key exchange
  (curve25519, ECDH) can be decrypted later, including everything typed and transferred.
- **Host and user keys: forgery**, at the time of connection only. Lower priority.

Urgency: **high for key exchange, and usually just a version or a configuration line.**

## What to move to

- Key exchange `mlkem768x25519-sha256` (hybrid ML-KEM-768 and X25519), or
  `sntrup761x25519-sha512` where the peer is older. `mlkem768x25519-sha256` is described in RFC
  10042 (Informational, August 2026; verified 2026-12-03, <https://www.rfc-editor.org/rfc/rfc10042>).
- Host and user keys: Ed25519 now; the hybrid signature `ssh-mldsa44-ed25519` where both ends
  support it (below).

OpenSSH versions (verified 2026-12-08, <https://www.openssh.org/releasenotes.html>):

| OpenSSH | Date | What changed |
|---|---|---|
| 9.0 | 2022-04-08 | `sntrup761x25519-sha512@openssh.com` is the default key exchange |
| 9.9 | 2024-09-19 | `mlkem768x25519-sha256` available by default |
| 10.0 | 2025-04-09 | `mlkem768x25519-sha256` is the default key exchange |
| 10.1 | 2025-10-06 | The client warns when a connection uses a key exchange that is not post-quantum (`WarnWeakCrypto`) |
| 10.6 | 2026-10-06 | Hybrid `ssh-mldsa44-ed25519` signatures enabled; `sshd` gains `WarnWeakCrypto` |

OpenSSH's own page on post-quantum SSH: <https://www.openssh.org/pq.html> (verified 2026-12-08).

## How, per stack

- **Servers:** run OpenSSH 9.0 or later (10.0 or later preferred). Distribution versions vary:
  check `ssh -V` and `sshd -V` on each image. Do not list key exchanges in `sshd_config` unless you
  must; if you do, include `mlkem768x25519-sha256` and `sntrup761x25519-sha512@openssh.com`, and
  keep the classical methods your older clients need. The server's order does not matter: "the
  client specifies the preference order" (verified 2026-12-03, `man sshd_config`, OpenSSH 10.3p1).
- **Clients:** same versions. On macOS 27.0.1 (OpenSSH 10.3p1), `/etc/ssh/crypto.conf` sets
  `KexAlgorithms ^ecdh-sha2-nistp256`, which puts a classical exchange first: our test negotiated
  `ecdh-sha2-nistp256` by default (verified 2026-12-03, local test with `ssh -G`). Fix it per user
  by moving the hybrids to the front, which keeps every other method as a fallback:

  ```
  # ~/.ssh/config
  Host *
      KexAlgorithms ^mlkem768x25519-sha256,sntrup761x25519-sha512@openssh.com
  ```

  A leading `^` places the listed algorithms at the head of the default set; a list without it
  replaces the set and drops the fallbacks that older servers need. The user's file wins over the
  system's because ssh uses the first value it obtains for each option (verified 2026-12-03,
  `man ssh_config`, OpenSSH 10.3p1; `ssh -G` then showed the hybrid first and every default
  method kept).

- **GitHub:** accepts `mlkem768x25519-sha256` and `sntrup761x25519-sha512` (verified 2026-12-03 by
  handshake; see also
  <https://github.blog/engineering/platform-security/post-quantum-security-for-ssh-access-on-github/>).
- **Libraries** (Go `x/crypto/ssh`, Paramiko, libssh, Dropbear, network equipment): support varies
  and is **unverified** here. Check each library's release notes; until it supports a hybrid, keep
  sensitive transfers on a channel that does.
- **Hybrid signatures:** pyca/cryptography 51.0.0 can load `ssh-mldsa44-ed25519` keys (verified
  2026-12-03, <https://raw.githubusercontent.com/pyca/cryptography/main/CHANGELOG.rst>). Move host
  and user keys only when every client and server you use supports them.

## How to test it worked

```sh
ssh -v git@github.com 2>&1 | grep 'kex: algorithm'
# debug1: kex: algorithm: mlkem768x25519-sha256
ssh -V
```

On OpenSSH 10.1 or later the client also warns when a connection is not post-quantum.

## Vendor-controlled, and what to do meanwhile

Managed SSH endpoints (Git hosts, managed SFTP, network appliances). Meanwhile: test each with
`ssh -v`, record the result, and move sensitive transfers to a path that negotiates a hybrid.

## Pitfalls

- **System-wide crypto policies** (macOS `crypto.conf`, Linux crypto policies) can override what
  the OpenSSH version would do on its own. Measure; do not assume.
- **Bastions and jump hosts** are a separate hop: the session to the bastion and the one from it
  are negotiated separately.
- **Old images** for CI runners and build agents keep old OpenSSH clients.
- **Rotating host keys** breaks `known_hosts`; publish the new keys first.
