# CLAUDE.md

A pnpm workspace of small shared npm packages (`packages/*`), each published on its own.
**This repository is public.** Never commit an account id, domain, email address, key, token
or secret, and never name a private repository or app; tests use placeholders.

## Rules

- **Libraries, not services.** No app-specific code. Apps differ in settings, not behaviour.
- **A package reaches only its own files and what it declares** (`pnpm boundaries`). No app
  aliases, no relative path out of the folder, no import of another package's `src`.
- **Peers, not bundled.** Frameworks are peerDependencies, so there is one copy in the app.
- **Database tables are exported Drizzle schemas.** Migrations belong to each app. A schema
  change is at least a minor, and the CHANGELOG entry says so first.
- **Every package has `./testing`**, which an app runs to prove it is wired correctly.
- **Build settings stay inside the package folder.** Nothing extends a root config.
- Tests come with every change.

## Releasing

- Merging to `main` publishes. Never publish by hand, never cut a Release by hand, never add
  an npm token to this repository.
- Bump the version and write the CHANGELOG entry in the same pull request, for the app
  developer reading the Dependabot PR. Patch for a fix (a security fix is a patch, released
  at once), minor for a new option or export, major for anything an app must change.
- `release.yml`'s file name and the `npm` environment are part of each package's trusted
  publisher on npm. Renaming either stops every release.
- Never install or run package code in the `publish` job: it holds `id-token: write` and
  nothing else, with no checkout and no script from this repository. Only `release` writes.

CI comes from the reusable workflows in `lurking-walrus/gh-automation`, pinned by SHA, on
GitHub-hosted runners (public repository). Third-party actions are pinned by SHA.

No em dashes in prose, comments or messages.
