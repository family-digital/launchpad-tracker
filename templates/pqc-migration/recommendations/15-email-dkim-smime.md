# 15. Email: DKIM, S/MIME, and TLS between mail servers

Every fact on this page says where it comes from and when it was checked. Facts age: check again
before you rely on one.

## What it is and where you find it

DKIM signatures on outgoing mail, S/MIME and OpenPGP mail encryption and signatures, and TLS
between mail servers (STARTTLS) and from clients (IMAP, SMTP submission). Find it in DNS (DKIM
`TXT` records under `_domainkey`), mail server and relay configuration, the settings of your mail
provider and of services that send mail for you.

## Why it is at risk and how urgent

- **DKIM: forgery.** A broken DKIM key lets someone send mail that verifies as yours. DKIM is checked
  at delivery, so old signatures do not matter later.
- **TLS between mail servers: record now, decrypt later**, for mail content in transit.
- **S/MIME and OpenPGP encryption: record now, decrypt later**, for as long as the mail is kept.

Urgency: **medium**; much of it is vendor-controlled.

## What to move to

- **DKIM:** nothing yet. The IANA registry of DKIM key types lists only `rsa` and `ed25519` (last
  updated 2018-07-06; verified 2026-12-03,
  <https://www.iana.org/assignments/dkim-parameters/dkim-parameters.xml>). Ed25519 DKIM (RFC 8463)
  is not post-quantum either. Keep RSA-2048 or stronger, rotate keys, and watch for a standard.
- **Mail server TLS:** mail servers whose TLS library offers X25519MLKEM768 (OpenSSL 3.5 or later,
  [page 3](03-tls-clients-and-runtimes.md)); both ends must support it.
- **S/MIME:** the CMS standards exist: ML-KEM in CMS (RFC 9936) and ML-DSA in CMS (RFC 9882)
  (verified 2026-12-03, <https://www.rfc-editor.org/rfc/rfc9936>,
  <https://www.rfc-editor.org/rfc/rfc9882>). Mail client support is **unverified** here.
- **OpenPGP mail:** see [page 9](09-message-and-payload-encryption.md).

## How, per stack

- **Self-run mail servers** (Postfix, Exim): link them to OpenSSL 3.5 or later and do not restrict
  the groups. Their exact settings are **unverified** here; check their documentation.
- **Hosted mail and sending services:** vendor-controlled; ask and record.

## How to test it worked

```sh
openssl s_client -connect mx.example.com:25 -starttls smtp -groups X25519MLKEM768 -brief </dev/null
```

## Vendor-controlled, and what to do meanwhile

Almost all of it: the receiving servers, the mail provider, the DKIM standard. Meanwhile: do not
send long-lived secrets by mail, rotate DKIM keys on a schedule, and record the status of your mail
provider.

## Pitfalls

- **One end is enough to stay classical**: a hybrid needs both your server and the other side.
- **Mail is stored**: encryption at rest on the provider's side is a separate question
  ([page 10](10-data-at-rest-and-kms.md)).
