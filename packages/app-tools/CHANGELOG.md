# Changelog

All notable changes to `@kornorg/app-tools` are recorded here, newest first. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/). Each section is published as that version's GitHub
Release notes.

## [0.6.0]

**An app's test can newly fail.** `appWiringProblems()` now reports any `@kornorg/*` dependency
that is not pinned to one exact version, and, for an app that builds with OpenNext, a deploy that
could run a copy the lockfile does not hold.

### Added

- `appWiringProblems()` checks `dependencies`, `devDependencies` and `optionalDependencies` of the
  root `package.json` and of every package listed in `pnpm-workspace.yaml`. `1.2.3` and
  `1.2.3-rc.1` pass; ranges, tags, `workspace:`, `file:`, `npm:`, git and URL specs do not.
- For OpenNext: `@opennextjs/aws` pinned exactly in `devDependencies`; the deploy runs the
  installed copy (`buildCommand: "pnpm run <script>"` in `sst.config.ts` with that script
  `open-next build`, or `pnpm exec open-next build` in `scripts/deploy*.sh`); no
  `openNextVersion`; no `@latest` or `npx` OpenNext in deploy scripts and workflows.
- `pinningProblems(root)` from `./testing`: these checks alone, for an app that is not otherwise
  wired to this package yet. An app can delete its own copies of these tests.

## [0.5.0]

Nothing an app must change.

### Added

- `@kornorg/app-tools/ai-boundary`: the guard that keeps personal Claude and ChatGPT
  subscription logins out of deployed builds, for an app to use in place of its own
  `deployment-boundary.ts` and `model-id.ts`. It exports `assertAiDeploymentBoundary()`,
  `assertSubscriptionModelAllowed()`, `resolveDeployedEnv()`, `isSubscriptionModel()`,
  `modelTier()`, `modelName()`, the tier lists and their types, and needs no dependency. It
  also reads the Lambda runtime marker itself, so a call without `isLambda` is still refused in
  Lambda.

## [0.4.0]

**An app's CI and deploy can newly fail.** `app db check` and `app db deploy` now ask for approval
for renames and for updates to `NULL`. `db check` reads every migration a pull request adds or
edits, and `db deploy` every pending one. Make such a migration additive (add the new column, copy,
drop in a later release) or approve it like any destructive migration.

### Changed

- Flagged: renaming a table, column (`COLUMN` is optional), composite type attribute or schema.
- Flagged: `UPDATE ... SET column = NULL`, with or without `WHERE`, as `DELETE FROM` is.
- Renaming an index, constraint or type, and `ON DELETE SET NULL`, are not flagged.
- `destructiveStatements()` from `@kornorg/app-tools/testing` reports the new kinds too.

## [0.3.0]

Nothing an app must change.

### Added

- `@kornorg/app-tools/smoke`: `runSmoke()` and `smokeFailures()`, the production-render smoke
  runner that apps have each copied into `scripts/render-smoke.mts`. An app keeps its list of
  checks. A check can expect a redirect (`status`, `locationContains`, `checkCsp: false`), and
  the server is started without `pnpm exec`.

## [0.2.0]

Nothing an app must change.

### Added

- `app playwright check`: fails when a Playwright image tag in `.github/workflows` is not the
  version of `@playwright/test` in `pnpm-lock.yaml`, which a Dependabot update leaves behind.
  `--fix` rewrites the version in the tag. Add it to CI to use it.
- `@kornorg/app-tools/test-db`: `setupTestDb()` and `createTestDb()`, an in-memory PGlite
  database with every migration applied. `setupTestDb` allows its setup 60 seconds, not vitest's
  10, so a busy CI runner no longer fails the file. Needs `@electric-sql/pglite` and `vitest` in
  the app; both are optional peers.

## [0.1.1]

### Fixed

- Every export now also answers `require` (a `default` condition), so tools that load files that
  way, such as drizzle-kit and `tsx` in a CommonJS app, no longer fail with
  `ERR_PACKAGE_PATH_NOT_EXPORTED`.

## [0.1.0]

The first release: setup, database and migration tooling for a Next.js app on Drizzle and
Postgres.

### Added

- `createDb({ url, schema })`: the Neon HTTP driver for `*.neon.tech`, a node-postgres pool
  otherwise.
- The `app` command: `init`, `bootstrap`, `preflight`, `db local`, `db migrate`, `db deploy`,
  `db check`, `lockfile check`, `doctor --drift`, with settings in `app.config.json`.
- Migrations run under a Postgres advisory lock, are verified by hash afterwards, and destructive
  SQL on a database that holds data needs approval. Remote connections verify TLS.
- `@kornorg/app-tools/testing`: `appWiringProblems(root)`.
