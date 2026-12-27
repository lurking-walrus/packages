# Adding a package

A package is a folder in `packages/`, shaped like `@kornorg/auth`. Start it at `0.1.0`.

## Bringing in a folder built on its own

1. Copy it to `packages/<name>/` without `node_modules/`, `dist/`, `.git/`, `.github/`,
   `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `biome.json`, `.gitignore` and `.nvmrc`. The root
   has these. Keep its `LICENSE`.
2. In its `package.json`, delete `packageManager`, `pnpm` (move any override that the root
   lacks to the root `package.json`) and the `check`, `check:fix`, `format` and `lint`
   scripts.
3. `pnpm install` at the root, and commit the updated `pnpm-lock.yaml`.
4. Look for code that assumed the folder was the repository root, such as a test reading
   `../pnpm-lock.yaml`.

## What the checks require

- `name` `@kornorg/<folder>`, `version` x.y.z, `license` `Apache-2.0`, `type` `module`,
  `engines.node` `>=24`, `publishConfig.access` `public`, `files` with `dist`.
- `repository`: `{ "type": "git", "url": "git+https://github.com/lurking-walrus/packages.git",
  "directory": "packages/<folder>" }`. npm refuses provenance without it.
- `exports` with types first, and a `./testing` entry.
- Scripts `build`, `test` and `typecheck`; a `vitest.config.ts` (the root test run finds the
  package by it).
- `README.md` (install, wiring, upgrade, how to stop using it) and `CHANGELOG.md` with a
  `## [<version>]` section.
- `tsconfig*.json` that extend nothing outside the folder.
- Helpers that only tests use go in `src/test-fixtures/`. Anywhere else in `src/` counts as
  shipped code: it may import only dependencies and peerDependencies, and changing it asks
  for a version bump.
- A test that needs a browser goes behind a `test:browser` script; CI installs Chromium
  through the package's own Playwright and runs it.
- Tests that need Postgres skip themselves without a server, and go behind a `test:db` script
  too; CI starts one and runs it.
- Every export with `import` also ends with `default`, the same file: config loaders such as
  drizzle-kit use `require`. A package with an export named `schema` or `drizzle` has a
  `drizzle-fixture.ts` using it, which `drizzle-kit generate` runs against the packed tarball.
- A dependency on a sibling is `"workspace:^"` or `"workspace:*"`; the release publishes the
  sibling first and writes the real version.

Before pushing: `pnpm check && pnpm build && pnpm typecheck && pnpm test && pnpm boundaries &&
pnpm check:packages`.

## After the merge

The release run fails for the new name until the owner has run the one command in
[FIRST-PUBLISH.md](FIRST-PUBLISH.md). Other packages release as usual. Add the package to the
README's table.
