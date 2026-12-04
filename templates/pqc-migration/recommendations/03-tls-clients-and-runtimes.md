# 3. TLS clients and runtimes

Every fact on this page says where it comes from and when it was checked. Facts age: check again
before you rely on one.

## What it is and where you find it

The TLS library inside each program that makes or accepts TLS connections: the language runtime
(Go, Java, Node.js, Python, .NET), the library it links (OpenSSL, BoringSSL, rustls), the operating
system's TLS (Windows Schannel, Apple's Network framework), and command-line clients such as curl.
Find it in `Dockerfile` `FROM` lines and installed packages, `go.mod`, `.python-version`,
`.nvmrc` or `engines`, the Java release in build files, and by asking the runtime (below).

## Why it is at risk and how urgent

**Record now, decrypt later.** A hybrid key exchange happens only when the client offers it. A
server that supports X25519MLKEM768 still negotiates classical X25519 with a client that does not.
Most migrations are therefore mostly **runtime upgrades**: cheap, testable in CI, and a wave-0
change.

Urgency: **high, and the cheapest work in the migration.**

## What to move to

A runtime or library version that offers X25519MLKEM768 **by default**, so that no application
code has to change. The table gives the first such version.

## The runtime table

"First version" means the first release that offers X25519MLKEM768 in its default key exchange
groups, with no setting.

| Runtime or library | First version offering X25519MLKEM768 by default | Notes | Source (all verified 2026-12-03) |
|---|---|---|---|
| OpenSSL | **3.5.0** (2025-04-08) | Default key shares X25519MLKEM768 and X25519; also adds ML-KEM, ML-DSA, SLH-DSA. 3.5 is supported to 2030-04-08; 3.0 is no longer supported | <https://openssl-library.org/news/openssl-3.5-notes/>, <https://openssl-library.org/policies/releasestrat/> |
| BoringSSL | Default since the commit "ssl: Support ML-KEM by default" (2026-07-09) | Default groups X25519MLKEM768, X25519, P-256, P-384. Products that embed BoringSSL (Chrome, Envoy) set their own lists | <https://github.com/google/boringssl/commit/e748facbaa5ef6e53aa51c68328e2b2245325e72>, <https://github.com/google/boringssl/blob/main/ssl/ssl_key_share.cc> |
| Go | **1.24** | On when `tls.Config.CurvePreferences` is nil; `GODEBUG=tlsmlkem=0` turns it off. Go 1.26 also enables SecP256r1MLKEM768 and SecP384r1MLKEM1024 by default | <https://go.dev/doc/go1.24>, <https://go.dev/doc/go1.26> |
| Java (OpenJDK) | **JDK 27** (GA 2026-09-15), JEP 527 | Default named groups start with X25519MLKEM768; change with `jdk.tls.namedGroups`. ML-KEM and ML-DSA APIs since JDK 24 (JEP 496, 497) | <https://openjdk.org/jeps/527>, <https://openjdk.org/projects/jdk/27/>, <https://openjdk.org/jeps/496>, <https://openjdk.org/jeps/497> |
| Node.js | **24.5.0** (2025-07-31, OpenSSL 3.5.1) and **22.20.0** (2025-09-24, OpenSSL 3.5.2); all of 25 and 26 | Node 20 never: 20.20.2 bundles OpenSSL 3.0.19. Applies to Node's bundled OpenSSL; a Node built against a system OpenSSL follows that | <https://nodejs.org/dist/index.json> |
| Python | Follows the OpenSSL it is linked to. python.org installers (macOS, Windows): **3.14.6** (2026-06-10, OpenSSL 3.5.7), **3.13.16** (2026-09-30, OpenSSL 3.5.9), every 3.15 | On Linux, the distribution's OpenSSL (rows below). 3.15 adds `SSLContext.set_groups()` and `SSLSocket.group()` | <https://docs.python.org/3.14/whatsnew/changelog.html>, <https://docs.python.org/3.13/whatsnew/changelog.html>, <https://docs.python.org/3.15/library/ssl.html> |
| Debian | **13** (trixie, OpenSSL 3.5) | Debian 12 has OpenSSL 3.0: no | <https://sources.debian.org/src/openssl/> |
| Ubuntu | **25.10** (OpenSSL 3.5.3); **26.04** LTS (OpenSSL 3.5.5) | 24.04 LTS has OpenSSL 3.0.13: no | <https://launchpad.net/ubuntu/+source/openssl> |
| Alpine Linux | **3.22** (OpenSSL 3.5) | 3.21 has OpenSSL 3.3: no | <https://pkgs.alpinelinux.org/packages?name=openssl&branch=v3.22> |
| Amazon Linux 2023 | **AL2023.12** with the `DEFAULT:PQ` crypto policy | Not on by default: `sudo update-crypto-policies --set DEFAULT:PQ`; covers OpenSSL 3.5, GnuTLS and NSS | <https://docs.aws.amazon.com/linux/al2023/ug/crypto-policies-pq.html> |
| Rust (rustls) | **0.23.22** (2025-01-30) offers it by default at low priority; **0.23.27** (2025-05-05) prefers it | With the default aws-lc-rs provider | <https://docs.rs/rustls/latest/rustls/manual/_05_defaults/index.html> |
| .NET | Follows the platform's TLS library | .NET 10 adds ML-KEM, ML-DSA, SLH-DSA types where the system library is OpenSSL 3.5+ or Windows CNG with PQC support; whether `SslStream` offers the hybrid on Linux by default is unverified | <https://learn.microsoft.com/dotnet/core/whats-new/dotnet-10/libraries> |
| Windows (Schannel) | **Not on by default** | `x25519_mlkem768`, `secp256r1_mlkem768` and `secp384r1_mlkem1024` (and pure `mlkem*` groups) are supported but disabled by default, in Windows Insider Preview builds from 26100.8514 (Windows 11 24H2 and 25H2) and 29550 (Windows Server 2025). Enable them with Group Policy "ECC Curve Order" or the TLS cmdlets | <https://learn.microsoft.com/en-us/windows/win32/secauthn/tls-supported-groups-in-windows-11-24h2-and-later> |
| curl | Follows its TLS backend | `--curves` (`CURLOPT_SSL_EC_CURVES`) sets the list, with the OpenSSL and wolfSSL backends only. The macOS system curl 8.7.1 is built on SecureTransport and LibreSSL 3.3.6; LibreSSL 3.3.6's own client negotiated X25519 with cloudflare.com in our test | <https://curl.se/libcurl/c/CURLOPT_SSL_EC_CURVES.html>, <https://curl.se/docs/manpage.html#--curves>; local test 2026-12-03 |
| Chrome | **131** | Moved from Kyber to ML-KEM | <https://security.googleblog.com/2024/09/a-new-path-for-kyber-on-web.html> |
| Firefox | **132** (desktop) | HTTP/3 from 136 | <https://bugzilla.mozilla.org/show_bug.cgi?id=1919097>, <https://bugzilla.mozilla.org/show_bug.cgi?id=1941041> |
| Apple platforms | **iOS, iPadOS, macOS, visionOS 26** | Apple: "TLS-protected connections will automatically advertise" X25519MLKEM768. The page names no API; a TLS library an app bundles follows its own version | <https://support.apple.com/en-us/122756> |
| Android | **Unverified** | Conscrypt (Android's TLS provider) is updatable through system modules; whether a given device offers the hybrid by default is unverified. Apps using Chrome's network stack follow Chrome | <https://source.android.com/docs/core/ota/modular-system/conscrypt> |
| LibreSSL | **Unverified** | | |

## How, per stack

- **Containers:** move the base image to a distribution in the table, or to the runtime's official
  image built on one; rebuild; check (below).
- **Go:** build with Go 1.24 or later; remove `CurvePreferences` lists that leave the hybrid out.
- **Java:** move to JDK 27 or later. On older JDKs there is no hybrid in the JDK's own TLS; a third
  party TLS provider is a larger change.
- **Node.js:** 22.20.0 or later, or 24.5.0 or later. Leave Node 20.
- **Python:** a build linked to OpenSSL 3.5 or later: a distribution in the table, the official
  python.org installers listed, or a container image on Debian 13.
- **Windows:** on a build that has them (table), put `x25519_mlkem768` first and keep the
  classical groups after it, by Group Policy or the TLS cmdlets, and test. Do not enable the pure
  `mlkem*` groups on their own: prefer the hybrid.

## How to test it worked

Print the library version inside the built image, and make one connection to a server that
supports the hybrid (for example `cloudflare.com`, which offered it in our test on 2026-12-03):

```sh
python -c 'import ssl; print(ssl.OPENSSL_VERSION)'          # OpenSSL 3.5 or later
node -p 'process.versions.openssl'                           # 3.5 or later
go version                                                   # go1.24 or later (in the build image)
java -version                                                # 27 or later
python3.15 -c 'import socket, ssl; c = ssl.create_default_context(); s = c.wrap_socket(socket.create_connection(("cloudflare.com", 443)), server_hostname="cloudflare.com"); print(s.group())'
```

## Vendor-controlled, and what to do meanwhile

The operating systems of your users' devices, and runtimes inside products you buy. Meanwhile:
make your servers support the hybrid so every client that can, does.

## Pitfalls

- **The runtime is not the image.** A Python 3.14 on Debian 12 links OpenSSL 3.0 and stays
  classical. Check the library, not the language version.
- **Static binaries carry their library.** A Go binary built with Go 1.23 stays classical until it
  is rebuilt.
- **Explicit lists** in code (`CurvePreferences`, `set_ecdh_curve`, `ecdhCurve`, `--curves`) override
  the new defaults.
- **OpenSSL 3.0 is out of support** (verified 2026-12-03,
  <https://openssl-library.org/policies/releasestrat/>): leaving it is a security fix on its own.
