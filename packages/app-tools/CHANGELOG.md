# Changelog

All notable changes to `@kornorg/app-tools` are recorded here, newest first. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/). Each section is published as that version's GitHub
Release notes.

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
