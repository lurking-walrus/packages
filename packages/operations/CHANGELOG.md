# Changelog

All notable changes to `@kornorg/operations` are recorded here, newest first. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/).

## [0.3.0]

Only `./testing` gains anything, and nothing changes for an app until it calls the new functions.

### Added

- `cliParityProblems` fails an operation that has no CLI command and no reason why.
  `goToolNames` reads the tool names out of a Go CLI's source.
- `registryBypassProblems` fails a route or server action that writes to the database outside
  an operation, and an operation that isn't in the registry.
- `isolationChecks` returns a cross-account check for every operation, a read-only-credential
  check for every one that writes, and both again over HTTP.

## [0.2.0]

The new options change nothing unless you set them.

### Changed

- A request with a `dryRun` query parameter (in any case, with or without `-` or `_`) now gets a
  400 that names the `Dry-Run: true` header, and nothing runs. Before, the parameter was ignored
  and the change was made for real. An operation can no longer take an input of that name from
  the query string.

### Added

- `createHttpHandler` takes `challenge`, the `WWW-Authenticate` header of a 401, or null for
  none. An API that signs callers in another way than with a bearer token no longer has to
  announce one.
- `buildOpenApi` takes `securitySchemes`, so the document can describe that sign-in.

## [0.1.1]

### Fixed

- Every export now also answers `require` (a `default` condition), so tools that load files that
  way, such as drizzle-kit and `tsx` in a CommonJS app, no longer fail with
  `ERR_PACKAGE_PATH_NOT_EXPORTED`.

## [0.1.0]

The first release: the operation registry of `typescript-template`, as a package.

### Added

- `defineScope` and `defineOperation`: one definition with validated input and output, access
  rules, an effect and an optional dry run.
- `createHttpHandler`: the whole HTTP API from the registry, with one error format, cursor
  pagination and the `Dry-Run` header.
- `buildOpenApi`: the OpenAPI 3.1 document.
- `CanInvalidate`: lets an operation clear cached data whichever interface called it.
- `./testing`: `registryProblems`, `requestFor` and `recordInvalidate`.
