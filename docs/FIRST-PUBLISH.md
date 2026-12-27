# First publish of a new package name (owner)

Every release is automatic except this: npm does not let CI create a package name, and only a
signed-in person can attach the trusted publisher. Once per name, never again.

From an up-to-date checkout of `main`:

```bash
npm login
pnpm install
pnpm first-publish      # pnpm first-publish --dry-run shows the commands first
```

Approve npm's two-factor prompts, and accept its offer to skip them for 5 minutes so one
approval covers several packages. That is all: one run covers every new name.

Before the first time only: the `npm` environment must already be restricted to `main`
(lurking-walrus/infra's settings sync does it, see that repository's `github/settings.json`).

## What the command does

For each name npm does not have: publishes an empty `0.0.0` placeholder, attaches the trusted
publisher (this repository, `release.yml`, environment `npm`, publish allowed), and turns on
"require two-factor authentication and disallow tokens". Then it starts the release workflow,
which publishes the real version with provenance, tags it, creates its Release and verifies
it. It is safe to run again after an interruption.

The release is started at once because npm expires a trusted publisher that has not published
within 48 hours. If it expires, remove it (`npm trust list <name>`, `npm trust revoke <name>
--id <id>`) and run `pnpm first-publish` again while only the placeholder exists.

## Why a person is needed (checked 2026-12-26)

Stated by npm:

- `npm trust` requires the package to exist already, npm 11.15 or later, and two-factor
  authentication; a token that bypasses it is refused
  ([npm trust](https://docs.npmjs.com/cli/v11/commands/npm-trust)).
- `npm stage publish` can create a new package from a signed-in session or a granular token,
  and a maintainer must then approve it with two-factor authentication
  ([changelog](https://github.blog/changelog/2026-10-02-npm-staged-publishing-now-supports-creating-new-packages/)).
- Tokens that bypass two-factor authentication are due to lose direct publishing around
  January 2027
  ([changelog](https://github.blog/changelog/2026-07-08-npm-install-time-security-and-gat-bypass2fa-deprecation/)).

Inferred, not stated by npm:

- Trusted publishing cannot create a name, since there is no package to attach it to. No npm
  page read says so outright, and none shows a way to set one up beforehand.
- So a stored token would not remove the person: it could at most stage a version for them to
  approve, and attaching the publisher still needs them.
