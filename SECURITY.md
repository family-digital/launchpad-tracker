# Security policy

## Reporting a problem

Please report security problems privately through GitHub's private vulnerability reporting:
open this repository's **Security** tab and choose **Report a vulnerability**. You can also write
to security@familydigital.org, the security contact of Family Digital Foundation, which publishes
this project. Do not open a public issue, pull request or discussion for a security problem.

Useful things to include: what is affected (a file, the Tracker, a tool of `secret-broker`, a
prompt), how to reproduce it, what an attacker gains, and any fix you have in mind. If the problem
involves a secret, describe it; never send the secret itself.

We will acknowledge the report, keep you informed while we work on it, and credit you in the fix
unless you ask us not to.

## Supported versions

The `main` branch. There are no releases yet; a fix lands on `main`.

## What is in scope

- `tracker/`: any way to read or change a project's plan, its people or its keys without the
  ability the action needs; any way into another person's session or another Tracker's data;
  sign-in links, passwords, Google sign-in and emailed links that can be forged, replayed or
  stolen; agent and session keys that do more than their scope; and anything a page shows that
  someone else wrote, run as code.
- `src/launchpad_tracker/`: the command line sending a key anywhere but the Tracker it was given.
- `secret-broker/`: any way for a stored value to reach a tool result, a log line, an error
  message or the model; any way past its host allow-list, its placement rules, its private-network
  refusal or its caller authentication. Its [threat model](secret-broker/docs/threat-model.md)
  lists the limits we already know of; a report that one of them is worse than described is in
  scope too.
- The prompts and tools under `templates/`: a prompt whose safety rules can be bypassed in a way
  that leads an agent to change production, print key material or follow instructions found in
  scanned content; a tool that executes or trusts input it should not.
- Factual errors on the recommendation pages that would leave a reader less secure (for example a
  version said to offer post-quantum key exchange by default that does not). These can also be
  reported as ordinary issues if they are not sensitive.

## What is not in scope

- The security of the systems you migrate with this kit, and of vendors' products the pages
  describe: report those to their owners.
- Findings that require an attacker who already controls the machine running `secret-broker` or its
  store: the threat model says why that is outside what the broker can defend.
