# Moving an app from the copied scripts

Do it in one pull request. Nothing in the database changes: the ledger is drizzle's own.

## 1. Before you start

- `pnpm exec app doctor --drift` (after step 2) lists the template files the app has changed. Read
  any change to a script below before deleting it, and keep its intent as a setting or a hook.
- Note how production migrations run today (a workflow step, a build step or by hand).

## 2. Install

```bash
pnpm add --save-exact @kornorg/app-tools
pnpm exec app init
```

## 3. Replace and delete

| Copied file | Replaced by |
| --- | --- |
| `src/db/index.ts`, `src/db/driver.ts` (and its test) | `createDb()` in `src/db/index.ts` |
| `scripts/bootstrap.sh` | `app bootstrap` |
| `scripts/preflight.sh` | `app preflight` |
| `scripts/db-local.sh` | `app db local` |
| `scripts/db-deploy.sh`, `db-migrate.mts`, `migrate.mjs`, `lib/migrate-report.mjs`, `db-verify.mts` | `app db deploy` |
| `scripts/check-lockfile.sh` | `app lockfile check` |
| `scripts/check-migration-added.sh`, `check-schema-migration.mjs`, `check-migration-sequence.mjs`, `check-full-migration.sh` (and tests) | `app db check` |
| `scripts/guard-production-db.mjs` | `database.protectedHosts` |

Other code that imported `@/db/driver` (`isLambdaRuntime`, `isNeonUrl`, `driverFor`) imports the same
names from `@kornorg/app-tools`.

Search the repository for each deleted name: `verify.sh`, workflows, hooks and docs call them.

| Old call | New call |
| --- | --- |
| `bash scripts/check-lockfile.sh` | `node scripts/app.mjs lockfile check` |
| `bash scripts/check-migration-added.sh origin/main` | `node scripts/app.mjs db check --base origin/main --no-db` |
| `node scripts/check-schema-migration.mjs`, `check-migration-sequence.mjs` | the same, once |
| `bash scripts/check-full-migration.sh` | `node scripts/app.mjs db check` (its test run becomes a `check` hook) |

A shared lockfile-guard workflow with its own parser is not affected. One that runs
`scripts/check-lockfile.sh` must change before the file is deleted.

## 4. package.json

Keep every script name. See the README for the lines. Where the app has `db:migrate:deploy`
(`drizzle-kit migrate` against production), make it `node scripts/app.mjs db deploy --now`.
`db:generate`, `db:push` and `db:studio` stay as they are; if the app guarded `db:push` or
`db:studio` against production, keep that guard.

## 5. Settings (`app.config.json`), only what differs

| The app had | Setting |
| --- | --- |
| `AWS_DEPLOY` (or another variable) made `db-deploy.sh` run | `database.deployWhenEnv` |
| Migrations only under `FORCE_DB_MIGRATIONS` | nothing |
| `env.example` instead of `.env.example` | `env.files` |
| A production endpoint list | `database.protectedHosts`, `database.expectedHosts` |
| Extra CLIs in bootstrap or preflight | `tools.optional` |
| `db:push` as the schema step | `"schemaScript": "db:push"` |
| App steps (seed, integration test, table checks) | `hooks` |

## 6. The deploy workflow

Add `pull-requests: read` and `GITHUB_TOKEN` to the migration step (README, "Approving a
destructive migration"). Without them a labelled destructive migration is refused at deploy.
Keep the workflow's `concurrency` with `cancel-in-progress: false` and the
`destructive-migration` pull request check: the package is the second gate, not the first.

An app whose migrations run inside AWS (a migrator Lambda using `drizzle-orm/neon-http`) does not
use `db deploy` there and keeps that job. It gets no gate or lock from this package.

## 7. Behaviour to check against your setup

- `db deploy` needs a non-empty `DATABASE_URL`, and takes the one in the environment over `.env`.
- Remote connections verify the server's certificate. For a server without TLS (a CI service
  container that is not `localhost`) set `DATABASE_SSL_DISABLE=1`.
- `db:migrate` uses drizzle-orm's migrator with the same ledger. It needs `pg` installed, also in
  an app that only uses the Neon driver at runtime.
- The README lists everything `db deploy` refuses.

## Copied test helpers

An app with its own `src/db/test-db.ts` can keep the file's name and types and drop its body:

```ts
import { createTestDb as create, type TestDb as Db } from "@kornorg/app-tools/test-db";
import * as schema from "./schema";

export type TestDb = Db<typeof schema>;
export const createTestDb = () => create({ schema });
```

That alone keeps the old hook limit. Replace each `beforeAll` or `beforeEach` that only creates and
seeds the database with `setupTestDb` (README, "Test databases"), adding `each: true` for
`beforeEach`.

## 8. Check

```bash
pnpm check:fix       # repointed imports may need sorting
pnpm exec app lockfile check
pnpm exec app db check
pnpm test            # with the appWiringProblems test
rm -rf node_modules && node scripts/app.mjs lockfile check    # works before install
FORCE_DB_MIGRATIONS=1 DATABASE_URL=<a local database> pnpm db:deploy
```
