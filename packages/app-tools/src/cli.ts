#!/usr/bin/env node
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { bootstrap } from "./cli/bootstrap";
import { check } from "./cli/check";
import { loadConfig } from "./cli/config";
import { DEFAULT_PATHS, drift, printDrift, TEMPLATE_URL } from "./cli/doctor";
import { effectiveEnv } from "./cli/env";
import { lockfileCheck } from "./cli/lockfile";
import { migrate } from "./cli/migrate";
import { playwrightCheck } from "./cli/playwright";
import { ensureLocalDatabase } from "./cli/postgres";
import { preflight } from "./cli/preflight";
import { makeRedactor } from "./cli/redact";
import { CliError, type Context, runHooks } from "./cli/run";
import { SHIM, SHIM_PATH } from "./shim";

const USAGE = `app <command>

  init                       write ${SHIM_PATH}
  bootstrap                  set up a fresh clone (safe to re-run)
  preflight                  read-only check of this machine
  db local                   create the local development database
  db migrate                 apply migrations to the development database
  db deploy [--now]          apply migrations before a deploy (no-op unless
                             FORCE_DB_MIGRATIONS=1 or --now)
  db check [--base <ref>] [--no-db]
  lockfile check [file]
  playwright check [--fix]   workflow images match the locked @playwright/test
  doctor --drift [--template <dir|url>] [--json] [path...]`;

export async function main(argv: string[], context: Context): Promise<number> {
	const flags = new Set(argv.filter((a) => a.startsWith("--")));
	const option = (name: string) => {
		const at = argv.indexOf(name);
		return at === -1 ? undefined : argv[at + 1];
	};
	const words = argv.filter(
		(a, i) => !a.startsWith("--") && !["--base", "--template"].includes(argv[i - 1] ?? ""),
	);
	const known = [
		"--now",
		"--base",
		"--no-db",
		"--drift",
		"--template",
		"--json",
		"--fix",
		"--help",
	];
	// A misspelt flag must not turn into a run without it.
	const unknown = [...flags].find((f) => !known.includes(f));
	if (unknown) throw new CliError(`Unknown option ${unknown}\n\n${USAGE}`);
	if (flags.has("--help") || !words.length) {
		context.log(USAGE);
		return 0;
	}

	const [first, second] = words;
	const grouped = ["db", "lockfile", "playwright"].includes(first ?? "");
	const command = grouped ? `${first} ${second}` : first;
	switch (command) {
		case "init": {
			const file = path.join(context.root, SHIM_PATH);
			mkdirSync(path.dirname(file), { recursive: true });
			writeFileSync(file, SHIM);
			context.log(`✓ wrote ${SHIM_PATH}`);
			return 0;
		}
		case "bootstrap":
			bootstrap(context);
			return 0;
		case "preflight":
			preflight(context);
			return 0;
		case "db local":
			ensureLocalDatabase(context);
			context.log(
				"Set DATABASE_URL in .env to it (`pnpm bootstrap` does this), then pnpm db:migrate.",
			);
			return 0;
		case "db migrate": {
			const env = effectiveEnv(context.root, context.env);
			await migrate({ ...context, env }, env.DATABASE_URL ?? "", "develop");
			return 0;
		}
		case "db deploy": {
			if (context.env.SKIP_DB_MIGRATIONS === "1") {
				context.log("→ Skipping DB migrations (SKIP_DB_MIGRATIONS=1)");
				return 0;
			}
			// Decided from the process only: a line in .env must not make a build migrate.
			const triggers = context.config.database.deployWhenEnv;
			const wanted =
				flags.has("--now") ||
				context.env.FORCE_DB_MIGRATIONS === "1" ||
				triggers.some((key) => context.env[key]);
			if (!wanted) {
				context.log("→ Skipping DB migrations (set FORCE_DB_MIGRATIONS=1 to run them)");
				return 0;
			}
			const env = effectiveEnv(context.root, context.env);
			const run = { ...context, env };
			if (!context.env.DATABASE_URL && env.DATABASE_URL) {
				context.log("! DATABASE_URL is not in the environment: using the one in .env");
			}
			runHooks(run, "beforeDeploy");
			await migrate(run, env.DATABASE_URL ?? "", "deploy");
			runHooks(run, "afterDeploy");
			return 0;
		}
		case "db check":
			return check(context, { base: option("--base"), database: !flags.has("--no-db") });
		case "lockfile check":
			lockfileCheck(context, words[2]);
			return 0;
		case "playwright check":
			return playwrightCheck(context, { fix: flags.has("--fix") });
		case "doctor": {
			if (!flags.has("--drift")) throw new CliError("Usage: app doctor --drift");
			const paths = words.slice(1);
			const result = drift(
				context,
				option("--template") ?? TEMPLATE_URL,
				paths.length ? paths : DEFAULT_PATHS,
			);
			if (flags.has("--json")) context.log(JSON.stringify(result, null, 2));
			else printDrift(context, result);
			return 0;
		}
		default:
			throw new CliError(`Unknown command "${command}"\n\n${USAGE}`);
	}
}

async function start(): Promise<void> {
	const root = process.cwd();
	const context: Context = {
		root,
		config: loadConfig(root),
		env: process.env,
		log: (line) => console.log(line),
		error: (line) => console.error(line),
	};
	process.exitCode = await main(process.argv.slice(2), context);
}

start().catch((error: unknown) => {
	// Only a message, never the error object, and never a connection string.
	const message = error instanceof Error ? error.message : String(error);
	const redact = makeRedactor(process.env.DATABASE_URL);
	console.error(`✗ ${error instanceof CliError ? message : redact(message)}`);
	process.exitCode = 1;
});
