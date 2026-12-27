# Security

## Reporting a vulnerability

Report it privately: the repository's **Security** tab, **Report a vulnerability**. Do not
open a public issue or pull request that describes it. Say which package and version, what an
attacker can do, and how to reproduce it.

## Fixes

Only the latest version of each package is supported. A security fix is a patch release,
published as soon as it merges, and apps receive it as a Dependabot pull request.

## How releases are protected

- Published only by this repository's release workflow from `main`, using npm trusted
  publishing. No npm token is stored anywhere.
- Every version after a name's `0.0.0` placeholder carries npm provenance. Check an install
  with `npm audit signatures`.
