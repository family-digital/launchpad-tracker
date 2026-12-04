# 6. Database and cache connections

Every fact on this page says where it comes from and when it was checked. Facts age: check again
before you rely on one.

## What it is and where you find it

TLS between applications and databases (PostgreSQL, MySQL, MongoDB), caches (Redis, Valkey,
Memcached) and search clusters; replication between database nodes; connections from analytics
tools. Find it in connection strings (`sslmode`, `ssl=true`, `rediss://`), server parameter groups
(`ssl_groups`, `ssl_ecdh_curve`, `rds.force_ssl`), and client library settings.

## Why it is at risk and how urgent

**Record now, decrypt later**, and the payload is the data itself, in bulk. Connections often run
inside one network, which lowers the chance of recording but not the impact.

Urgency: **medium-high**; depends on how sensitive the data is and who can reach the network.

## What to move to

TLS 1.3 with X25519MLKEM768 between client and server. Both the server and the client library must
support it.

## How, per stack

- **PostgreSQL 18:** the server setting `ssl_groups` lists the key exchange groups; its default is
  `X25519:prime256v1`, which **does not** include the hybrid. Before 18, `ssl_ecdh_curve` took a
  single curve, so no hybrid is possible (verified 2026-12-03,
  <https://www.postgresql.org/docs/18/runtime-config-connection.html>). Change: on PostgreSQL 18
  linked to OpenSSL 3.5 or later, set `ssl_groups = 'X25519MLKEM768:X25519:prime256v1'`.
  The client (`libpq` and drivers) offers what its TLS library offers (page 3).
- **Amazon RDS for PostgreSQL and Aurora PostgreSQL:** version 18 and later let you set
  `ssl_groups` (announced for RDS on 2026-09-24 and for Aurora PostgreSQL on 2026-11-03). On RDS
  for PostgreSQL 18 the default is `prime256v1:X25519`, with no hybrid, and the allowed values are
  `X25519MLKEM768`, `SecP256r1MLKEM768`, `X25519`, `prime256v1` and `secp384r1` (verified
  2026-12-03, <https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/PostgreSQL.Concepts.General.SSL.html>,
  <https://www.amazonaws.cn/en/new/2026/amazon-rds-for-postgresql-supports-post-quantum-tls-key-exchange/>,
  <https://www.amazonaws.cn/en/new/2026/amazon-aurora-supports-post-quantum-tls-key-exchange/>).
  Change: set the parameter group's `ssl_groups` to `X25519MLKEM768:X25519:prime256v1`. AWS notes
  that ML-KEM needs TLS 1.3 and that only `ssl_min_protocol_version = TLSv1.3` enforces it (same
  source); that setting refuses every TLS 1.2 client, so find out which clients connect first.
- **MySQL, MariaDB, MongoDB, Redis, Valkey, Amazon ElastiCache, other managed databases:**
  **unverified** here. Most link OpenSSL, so a server built with OpenSSL 3.5 or later may offer the
  hybrid by default unless it sets its own list; check the product's documentation and measure.

## How to test it worked

```sh
# PostgreSQL: the server's setting
psql "host=db.internal.example sslmode=verify-full" -c 'SHOW ssl_groups;'
# the negotiated group, measured from a client host (OpenSSL 3.5 or later, PostgreSQL uses STARTTLS-like negotiation)
openssl s_client -connect db.internal.example:5432 -starttls postgres -groups X25519MLKEM768 -brief </dev/null
```

For Redis or Valkey with TLS on a port of its own: `openssl s_client -connect HOST:6379 -groups X25519MLKEM768 -brief`.

## Vendor-controlled, and what to do meanwhile

Managed databases and caches. Meanwhile: keep them on private networks, require TLS, restrict who
can reach them, and record the vendor's documented status monthly.

## Pitfalls

- **PostgreSQL 18's default list has no hybrid**, nor has RDS's: upgrading alone is not enough.
- **Client libraries with their own TLS** (for example a Java driver on an older JDK, a Go driver
  built with old Go) stay classical while the server is ready.
- **Connection poolers and proxies** (PgBouncer, RDS Proxy) terminate TLS: the client-to-pooler and
  pooler-to-database hops are separate.
- **Replication and backups** between nodes and regions have their own connections.
