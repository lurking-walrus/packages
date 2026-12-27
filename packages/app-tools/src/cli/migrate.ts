/**
 * Applies migrations over node-postgres with drizzle-orm's migrator, under a
 * lock, after refusing what should not run. The drivers come from the app's own
 * node_modules.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { hostOf, isLocalUrl, matchesHost, splitTls } from "../url";
import { approvedByLabel, destructiveStatements, envApprovals } from "./destructive";
import { compareLedger, type LedgerRow, type Migration, readMigrations } from "./migrations";
import { describeError, makeRedactor } from "./redact";
import { CliError, type Context } from "./run";

export type Purpose = "deploy" | "develop" | "scratch";

/** Refuses the wrong database before anything connects to it. */
export function assertTarget(context: Context, url: string | undefined, purpose: Purpose): string {
	if (!url) throw new CliError("DATABASE_URL is empty, so no migration can run.");
	if (!/^postgres(ql)?:\/\//i.test(url) || !URL.canParse(url)) {
		throw new CliError("DATABASE_URL is not a postgres:// URL. Its value is not printed.");
	}
	// Without one, node-postgres falls back to PGHOST, which no check below sees.
	if (!hostOf(url)) throw new CliError("DATABASE_URL names no host.");
	const { expectedHosts, protectedHosts } = context.config.database;
	if (purpose === "deploy" && context.env.DB_EXPECTED_HOST === "") {
		throw new CliError("DB_EXPECTED_HOST is set but empty. Nothing was applied.");
	}
	const expected = context.env.DB_EXPECTED_HOST
		? [...expectedHosts, context.env.DB_EXPECTED_HOST]
		: expectedHosts;
	if (purpose === "deploy" && expected.length && !matchesHost(url, expected)) {
		throw new CliError(
			"DATABASE_URL does not point at the expected host (database.expectedHosts or " +
				"DB_EXPECTED_HOST). Nothing was applied.",
		);
	}
	if (purpose === "develop" && matchesHost(url, protectedHosts)) {
		if (context.env.ALLOW_PRODUCTION_DB !== "1") {
			throw new CliError(
				"DATABASE_URL points at a protected (production) database. Use a development " +
					"database, or set ALLOW_PRODUCTION_DB=1 to do this on purpose.",
			);
		}
		context.error("! ALLOW_PRODUCTION_DB=1: the production guard is bypassed.");
	}
	if (purpose === "scratch" && !isLocalUrl(url)) {
		throw new CliError("Scratch databases are only created on a local Postgres server.");
	}
	return url;
}

/**
 * Connection options that verify the server's certificate for every remote host,
 * whatever the URL says. Only DATABASE_SSL_NO_VERIFY=1 or DATABASE_SSL_DISABLE=1
 * in the environment of the run changes that, and each says so.
 */
export function connectionOptions(context: Context, url: string) {
	const common = { connectionTimeoutMillis: 30_000, keepAlive: true };
	if (isLocalUrl(url)) return { ...common, connectionString: url };
	const { env } = context;
	const { url: connectionString, tls } = splitTls(url);
	if (env.DATABASE_SSL_DISABLE === "1") {
		context.error("! DATABASE_SSL_DISABLE=1: the connection is NOT encrypted.");
		return { ...common, connectionString, ssl: false };
	}
	const verify = env.DATABASE_SSL_NO_VERIFY !== "1";
	if (!verify) {
		context.error("! DATABASE_SSL_NO_VERIFY=1: the server's certificate is NOT verified.");
	} else if (["disable", "no-verify"].includes(tls.sslmode ?? "")) {
		context.error(
			`! sslmode=${tls.sslmode} in DATABASE_URL is ignored: the certificate is verified.`,
		);
	}
	const root = env.PGSSLROOTCERT || tls.sslrootcert;
	const files = { ca: root === "system" ? "" : root, cert: tls.sslcert, key: tls.sslkey };
	const ssl: Record<string, unknown> = { rejectUnauthorized: verify };
	for (const [name, file] of Object.entries(files)) {
		if (file) ssl[name] = readFileSync(file, "utf8");
	}
	return { ...common, connectionString, ssl };
}

async function appModule<T>(root: string, name: string): Promise<T> {
	const require = createRequire(path.join(root, "package.json"));
	let resolved: string;
	try {
		resolved = require.resolve(name);
	} catch {
		throw new CliError(`"${name}" is not installed in this app. Run pnpm install, or add it.`);
	}
	return (await import(pathToFileURL(resolved).href)) as T;
}

interface Client {
	connect(): Promise<void>;
	end(): Promise<void>;
	on(event: "error", listener: () => void): void;
	query(sql: string): Promise<{ rows: Record<string, unknown>[] }>;
}

async function unapproved(context: Context, pending: Migration[]): Promise<string[]> {
	const byEnv = envApprovals(context.env);
	const label = context.config.database.destructiveLabel;
	let prefix = "";
	try {
		prefix = execFileSync("git", ["rev-parse", "--show-prefix"], {
			cwd: context.root,
			encoding: "utf8",
			stdio: ["ignore", "pipe", "ignore"],
		}).trim();
	} catch {
		// Not a git checkout: only the environment can approve.
	}
	const refused: string[] = [];
	for (const migration of pending) {
		const kinds = destructiveStatements(migration.sql);
		if (!kinds.length) continue;
		const file = `${prefix}${context.config.database.migrations}/${migration.tag}.sql`;
		if (byEnv.has(migration.tag)) {
			context.log(`! ${migration.tag}: ${kinds.join(", ")} (ALLOW_DESTRUCTIVE_MIGRATIONS)`);
			continue;
		}
		let approved = false;
		try {
			approved = await approvedByLabel({ env: context.env, label, file, sql: migration.sql });
		} catch (error) {
			context.error(`! could not read the "${label}" label: ${(error as Error).message}`);
		}
		if (approved) context.log(`! ${migration.tag}: ${kinds.join(", ")} (approved by label)`);
		else refused.push(`${migration.tag}: ${kinds.join(", ")}`);
	}
	return refused;
}

const LOCK = "select pg_advisory_xact_lock(hashtext('@kornorg/app-tools'), hashtext('migrate'))";

export async function migrate(
	context: Context,
	url: string,
	purpose: Purpose,
): Promise<{ applied: string[] }> {
	assertTarget(context, url, purpose);
	const redact = makeRedactor(url);
	const folder = path.resolve(context.root, context.config.database.migrations);
	const migrations = readMigrations(folder);

	const pg = await appModule<{ default: { Client: new (options: object) => Client } }>(
		context.root,
		"pg",
	);
	const orm = await appModule<{ drizzle: (client: unknown) => unknown }>(
		context.root,
		"drizzle-orm/node-postgres",
	);
	const migrator = await appModule<{
		migrate: (db: unknown, options: { migrationsFolder: string }) => Promise<void>;
	}>(context.root, "drizzle-orm/node-postgres/migrator");

	const options = connectionOptions(context, url);
	const connect = async () => {
		const client = new pg.default.Client(options);
		// An error on an idle connection would otherwise print the raw error object.
		client.on("error", () => {});
		await client.connect();
		return client;
	};

	let lock: Client | undefined;
	let worker: Client | undefined;
	let phase = "connecting to the database";
	try {
		lock = await connect();
		worker = await connect();
		phase = "waiting for the migration lock";
		// Held by an open transaction, so it also holds through a transaction pooler.
		await lock.query("begin");
		await lock.query("set local idle_in_transaction_session_timeout = 0");
		await lock.query("set local statement_timeout = 0");
		await lock.query("set local lock_timeout = '10min'");
		await lock.query(LOCK);

		phase = "reading the migration ledger";
		const ledger = async (): Promise<LedgerRow[] | null> => {
			const found = await (worker as Client).query(
				"select to_regclass('drizzle.__drizzle_migrations') is not null as found",
			);
			if (!found.rows[0]?.found) return null;
			const rows = await (worker as Client).query(
				"select hash, created_at from drizzle.__drizzle_migrations",
			);
			// drizzle sorts such a row first and then runs every migration again.
			if (rows.rows.some((row) => row.created_at === null)) {
				throw new CliError(
					"The migration ledger has a row without created_at. Nothing was applied.",
				);
			}
			return rows.rows as unknown as LedgerRow[];
		};
		const before = await ledger();
		const { pending, skipped, edited } = compareLedger(migrations, before ?? []);
		for (const m of edited) context.error(`! ${m.tag} was edited after it was applied here.`);
		if (skipped.length) {
			throw new CliError(
				`This database would never apply ${skipped.map((m) => m.tag).join(", ")}: the ledger ` +
					"holds a newer migration, so drizzle treats them as done. Regenerate them. " +
					"Nothing was applied.",
			);
		}
		context.log(
			pending.length ? `Pending: ${pending.map((m) => m.tag).join(", ")}` : "Nothing pending.",
		);

		// An empty database has nothing to lose, so it replays old drops freely.
		const tables = await worker.query(
			// information_schema would hide tables this role has no rights on.
			"select count(*)::int as n from pg_class c join pg_namespace s on s.oid = c.relnamespace " +
				"where c.relkind in ('r', 'p', 'f', 'm') and s.nspname !~ '^pg_' " +
				"and s.nspname not in ('information_schema', 'drizzle')",
		);
		const empty = !before?.length && tables.rows[0]?.n === 0;
		// A developer's own local database is theirs to lose, so `db migrate` does not ask there.
		const disposable = purpose === "scratch" || (purpose === "develop" && isLocalUrl(url));
		if (!empty && !disposable) {
			const refused = await unapproved(context, pending);
			if (refused.length) {
				throw new CliError(
					`Destructive migration without approval. Nothing was applied.\n  ${refused.join("\n  ")}\n` +
						`Approve it with the "${context.config.database.destructiveLabel}" label on the pull ` +
						"request that added it (the deploy needs GITHUB_TOKEN with pull-requests: read), " +
						"or ALLOW_DESTRUCTIVE_MIGRATIONS=<tag,tag> for a run by hand.",
				);
			}
		}

		phase = "applying migrations";
		await migrator.migrate(orm.drizzle(worker), { migrationsFolder: folder });

		phase = "verifying the ledger";
		const after = compareLedger(migrations, (await ledger()) ?? []);
		const missing = [...after.pending, ...after.skipped];
		if (missing.length) {
			throw new CliError(
				`Not recorded after migrating: ${missing.map((m) => m.tag).join(", ")}. Do not deploy.`,
			);
		}
		await lock.query("commit");
		context.log(`✓ migrations applied (${pending.length}).`);
		return { applied: pending.map((m) => m.tag) };
	} catch (error) {
		if (error instanceof CliError) throw error;
		throw new CliError(
			[`Migration failed while ${phase}.`, ...describeError(error, redact)].join("\n  "),
		);
	} finally {
		await worker?.end().catch(() => {});
		await lock?.end().catch(() => {});
	}
}
