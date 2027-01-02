# @kornorg/app-tools

The setup, database and migration tooling of a Next.js app on Drizzle and Postgres: `createDb()`
and one command, `app`. A library the app pins, not a service.

Moving an app that has the copied scripts: [MIGRATING.md](./MIGRATING.md).

## Install

```bash
pnpm add --save-exact @kornorg/app-tools
pnpm exec app init        # writes scripts/app.mjs
```

It belongs in `dependencies`: `createDb()` runs in the app. The app provides `drizzle-orm`, `pg`
and `@neondatabase/serverless`, and for [test databases](#test-databases) `@electric-sql/pglite`
and `vitest`.

`scripts/app.mjs` is the only copied file. It runs the installed command, or, before
`pnpm install`, downloads the exact version `package.json` pins with `npm pack` and runs it only if
its hash is the one in `pnpm-lock.yaml`. That is how `bootstrap` and `lockfile check` work on a
clean clone. The command itself has no dependencies. Pin an exact version: a range is refused.

## Wiring

`src/db/index.ts`:

```ts
import { createDb } from "@kornorg/app-tools";
import { env } from "@/env";
import * as schema from "./schema";

export const db = createDb({ url: env.DATABASE_URL, schema });
```

The Neon HTTP driver has no interactive transactions: `db.transaction()` works on local Postgres
and throws on Neon. `supportsTransactions(url)` says which you have.

`package.json`:

```json
{
	"scripts": {
		"build": "pnpm db:deploy && next build",
		"bootstrap": "node scripts/app.mjs bootstrap",
		"preflight": "node scripts/app.mjs preflight",
		"db:local": "node scripts/app.mjs db local",
		"db:migrate": "node scripts/app.mjs db migrate",
		"db:deploy": "node scripts/app.mjs db deploy"
	}
}
```

A test that keeps it that way:

```ts
import { appWiringProblems } from "@kornorg/app-tools/testing";
import { expect, it } from "vitest";

it("is wired to app-tools", () => expect(appWiringProblems(process.cwd())).toEqual([]));
```

It also checks that what the app installs and deploys is pinned:

- every `@kornorg/*` dependency (`dependencies`, `devDependencies`, `optionalDependencies`, at
  the root and in each package of `pnpm-workspace.yaml`) is one exact version, such as `1.2.3`
  or `1.2.3-rc.1`: no range, tag, `workspace:`, `file:`, `npm:`, git or URL spec;
- an app that builds with OpenNext pins `@opennextjs/aws` exactly in `devDependencies` and
  deploys with that copy: `buildCommand: "pnpm run build:open-next"` (script `open-next build`)
  in `sst.config.ts`, or `pnpm exec open-next build` in `scripts/deploy*.sh`, with no
  `openNextVersion`, `@latest` or `npx` OpenNext in the deploy.

`pinningProblems(process.cwd())` runs only these checks.

## Commands

| Command | What it does | Writes to |
| --- | --- | --- |
| `bootstrap` | `.env`, secrets, `pnpm install`, local database, schema | the clone, a local database |
| `preflight` | checks this machine | nothing |
| `db local` | creates `<package>_dev` (or `DB_NAME`) | local Postgres |
| `db migrate` | applies migrations for development | `DATABASE_URL` |
| `db deploy` | the same for production, only with `FORCE_DB_MIGRATIONS=1` or `--now` | `DATABASE_URL` |
| `db check` | sequence, schema without migration, destructive SQL and renames, full chain from empty | a scratch database it drops |
| `lockfile check` | duplicate keys in `pnpm-lock.yaml` | nothing |
| `playwright check [--fix]` | workflow Playwright images match the locked `@playwright/test` | workflows, with `--fix` |
| `doctor --drift` | template files changed, behind or missing | nothing |

`db check` exits 0 on success, 1 on failure and 3 when part of it was skipped. `--base <ref>`
(default `VERIFY_BASE_REF` or `origin/main`), `--no-db`.

### What `db deploy` refuses

- an empty or non-Postgres `DATABASE_URL`
- a host outside `database.expectedHosts` or `DB_EXPECTED_HOST`, when either is set
- an empty `DB_EXPECTED_HOST` (a variable that was never set in CI), or a URL without a host
- destructive SQL (drop table, column, schema or database, any drop that cascades to columns,
  truncate, delete, column type change), renames and NULL updates (below), SQL it cannot read
  (`EXECUTE`) and a `COMMIT` inside a migration, on a database that holds data, without approval
  (`db migrate` asks only for a remote database)
- a migration drizzle would silently skip because the ledger holds a newer one
- success when a migration is not recorded in the ledger afterwards

Also refused, because they break an app version that is still running or lose data:

- renaming a table, column, composite type attribute or schema (`ALTER TABLE a RENAME b TO c`).
  Renaming an index, constraint, type, view or sequence is not flagged, and neither is renaming
  an enum value
- an `UPDATE` that sets a column to `NULL`, with or without `WHERE`, also in `ON CONFLICT DO
  UPDATE` and `MERGE`. Other updates that overwrite data are not detected, and `ON DELETE SET NULL`
  in a constraint is allowed

These two are not looked for in string literals, except the body of a `DO` or a function.

Two runs at once take turns on an advisory lock. Migrations pending together apply in one
transaction. No command prints a connection string, or the row values in a database error.

`SKIP_DB_MIGRATIONS=1` skips.

The certificate of every remote host is verified, whatever `sslmode` the URL carries. For a private
certificate authority set `PGSSLROOTCERT`. The ways out are `DATABASE_SSL_NO_VERIFY=1` and, for a
server without TLS such as a CI service container, `DATABASE_SSL_DISABLE=1`; each prints a warning.

Overrides (`ALLOW_*`, `DATABASE_SSL_*`, `DB_EXPECTED_HOST`, `GITHUB_*`) are read from the environment
of the run only, never from `.env`.

A local URL is trusted to be a developer's own database, so do not reach production through a tunnel
on `localhost`: no check can tell the difference.

### Approving a destructive migration

Put the `destructive-migration` label on the pull request that adds it. The deploy reads the label
of the pull request that brought the file's last change to the default branch, and checks that the
file is the one at `GITHUB_SHA`, so its step needs:

```yaml
permissions:
  contents: read
  pull-requests: read
# on the migration step
env:
  FORCE_DB_MIGRATIONS: "1"
  DATABASE_URL: ${{ secrets.DATABASE_URL }}
  GITHUB_TOKEN: ${{ github.token }}
```

Behind an HTTP proxy, add `NODE_USE_ENV_PROXY: "1"`. Without a token or without network access
the answer is "not approved". For a run by hand: `ALLOW_DESTRUCTIVE_MIGRATIONS=0007_name`.

## Playwright images

A workflow pins `mcr.microsoft.com/playwright:vX.Y.Z-noble` by hand. Dependabot raises
`@playwright/test` in the lockfile but not the image, and the suite then cannot find its browser.
Run the check in a job that every pull request runs, so the update itself fails:

```yaml
- run: node scripts/app.mjs playwright check   # needs no pnpm install
```

On failure, `node scripts/app.mjs playwright check --fix` and commit. It reads every
`.github/workflows/*.yml` and `*.yaml`, inputs such as `playwright-image:` included, and keeps the
suffix (`-noble`, `-jammy`) and line endings. It passes when there is no image or no
`@playwright/test`, and fails when the lockfile resolves two versions. A tag with `@sha256:` is
reported and left alone when its version is wrong; the digest itself is never checked. A tag built
from a variable, such as `v${{ env.VERSION }}-noble`, is not seen.

## Render smoke

`@kornorg/app-tools/smoke` boots the built app with `next start` and checks that each route
server-renders its content under the strict production Content-Security-Policy. The app's
`scripts/render-smoke.mts` keeps only its routes:

```ts
import { runSmoke, type SmokeCheck } from "@kornorg/app-tools/smoke";

const CHECKS: SmokeCheck[] = [
	{ path: "/", desc: "home", contains: ["Get started"] },
	{
		path: "/account",
		desc: "signed-out redirect",
		status: 307,
		locationContains: "/sign-in",
		checkCsp: false,
	},
];

await runSmoke({ checks: CHECKS, env: { EMAIL_FROM: "noreply@render-smoke.test" } });
```

Build first (`next build`). `PORT` sets the port, `SMOKE_BASE_URL` checks a server that is
already running, and `env` gives values the server needs to boot (what is already set wins).
`checkCsp: false` is accepted only for a redirect, and at least one check must keep it on.

## AI deployment boundary

`@kornorg/app-tools/ai-boundary` keeps personal AI subscription logins out of deployed builds.
Anthropic's and OpenAI's consumer terms allow such a login for the account holder's own use, a
developer on their own machine, not for serving other people. It has no dependencies.

A model id is `<tier>/<model>`:

| Tier | Authenticates with | Runs |
| --- | --- | --- |
| `anthropic`, `openai` | an API key | anywhere |
| `claude-code`, `codex` | the logged-in CLI's subscription | local development only |

A build is deployed when any of `vercelEnv`, `deployEnv` (your `DEPLOY_ENV`) or the Lambda
runtime is set. Pass all you have. The package reads `AWS_LAMBDA_FUNCTION_NAME` itself, so
leaving `isLambda` out does not hide a Lambda. The first set one names the stage, and a Lambda
with no stage is `production`.

Call it twice. When the AI layer loads, which refuses a subscription model in any deployment and
an API model without its key in `production`:

```ts
import { assertAiDeploymentBoundary } from "@kornorg/app-tools/ai-boundary";

assertAiDeploymentBoundary({
	vercelEnv: env.VERCEL_ENV,
	deployEnv: env.DEPLOY_ENV,
	configuredModelIds: [env.AI_MODEL, env.AI_MODEL_FALLBACK].filter((id) => id !== undefined),
	hasAnthropicKey: Boolean(env.ANTHROPIC_API_KEY),
	hasOpenAiKey: Boolean(env.OPENAI_API_KEY),
});
```

And before a subscription model resolves, which also refuses any `NODE_ENV` but `development`:

```ts
assertSubscriptionModelAllowed(modelId, {
	nodeEnv: env.NODE_ENV,
	vercelEnv: env.VERCEL_ENV,
	deployEnv: env.DEPLOY_ENV,
});
```

Both throw. `resolveDeployedEnv`, `isSubscriptionModel`, `modelTier` and `modelName` are
exported too.

## Test databases

`@kornorg/app-tools/test-db` gives a test a throwaway in-memory Postgres (PGlite) with every
migration applied: no server and no `DATABASE_URL`.

```bash
pnpm add --save-dev @electric-sql/pglite vitest
```

```ts
import { setupTestDb, type TestDb } from "@kornorg/app-tools/test-db";
import { vi } from "vitest";
import * as schema from "@/db/schema";

const testDb = vi.hoisted(() => ({ db: undefined as unknown as TestDb<typeof schema> }));
vi.mock("@/db", () => testDb); // the code under test gets this database

setupTestDb({ schema }, async (db) => {
	testDb.db = db;
	// seed here
});
```

`setupTestDb` registers the hooks itself: one database for the file or `describe`, or with
`each: true` a new one before every test, closed afterwards. The setup, seeding included, may take
60 seconds (`timeout`), not vitest's 10. The migrations come from `database.migrations` in
`app.config.json` (default `drizzle`) under the working directory; `migrationsFolder` overrides.

`createTestDb({ schema })` returns a database directly, for a mock factory:

```ts
vi.mock("@/db", async () => ({ db: await createTestDb({ schema: await import("@/db/schema") }) }));
```

## Settings

`app.config.json`, all optional. An unknown key is an error.

```json
{
	"database": {
		"schema": "src/db/schema.ts",
		"migrations": "drizzle",
		"name": "myapp_dev",
		"expectedHosts": ["ep-example-123"],
		"protectedHosts": ["ep-example-123"],
		"deployWhenEnv": [],
		"destructiveLabel": "destructive-migration"
	},
	"env": {
		"files": [{ "from": ".env.example", "to": ".env" }],
		"secrets": ["BETTER_AUTH_SECRET"]
	},
	"tools": { "required": [], "optional": ["gh"] },
	"schemaScript": "db:migrate",
	"lockfile": "pnpm-lock.yaml",
	"hooks": { "bootstrap": [], "preflight": [], "beforeDeploy": [], "afterDeploy": [], "check": [] }
}
```

`protectedHosts` stops `db migrate` from touching production from a laptop
(`ALLOW_PRODUCTION_DB=1` overrides). Hooks are shell commands; `check` hooks get `DATABASE_URL`
of the scratch database.

Works on macOS and Linux with Node 24+.

## Upgrade

Merge the Dependabot pull request once the app's tests pass, then run `pnpm exec app init` if the
wiring test says `scripts/app.mjs` differs.

## How to stop using it

Copy `createDb` from `dist/index.mjs` into `src/db/index.ts`, restore scripts that call
`drizzle-kit migrate` and `createdb`, delete `scripts/app.mjs` and `app.config.json`, and remove
the dependency. The data and the `drizzle.__drizzle_migrations` ledger are drizzle's own, so
nothing in the database changes.
