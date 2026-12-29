/**
 * Against a throwaway database on the local Postgres server, created here and
 * dropped afterwards. Skipped when no server is reachable.
 */
import { randomBytes } from "node:crypto";
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { check } from "./cli/check";
import { DEFAULTS } from "./cli/config";
import { migrate } from "./cli/migrate";
import { createDatabase, dropDatabase, localUrl, server } from "./cli/postgres";
import { type Context, capture } from "./cli/run";
import { createDb } from "./index";

const reachable = capture("pg_isready", []).ok && capture("psql", ["--version"]).ok;
const prefix = `apptools_test_${randomBytes(4).toString("hex")}`;
const target = server(process.env);
const created: string[] = [];
let root: string;
let lines: string[] = [];

function context(env: NodeJS.ProcessEnv = {}): Context {
	return {
		root,
		config: structuredClone(DEFAULTS),
		env: { PATH: process.env.PATH, USER: process.env.USER, DB_NAME: prefix, ...env },
		log: (l) => lines.push(l),
		error: (l) => lines.push(l),
	};
}

function database(): string {
	const name = `${prefix}_${created.length}`;
	createDatabase(context(), target, name);
	created.push(name);
	return localUrl(process.env, name);
}

function migrations(...statements: string[]): void {
	rmSync(path.join(root, "drizzle"), { recursive: true, force: true });
	mkdirSync(path.join(root, "drizzle/meta"), { recursive: true });
	const entries = statements.map((statement, idx) => {
		const tag = `${String(idx).padStart(4, "0")}_m`;
		writeFileSync(path.join(root, `drizzle/${tag}.sql`), statement);
		writeFileSync(
			path.join(root, `drizzle/meta/${String(idx).padStart(4, "0")}_snapshot.json`),
			JSON.stringify({ id: `s${idx}`, prevId: `s${idx - 1}` }),
		);
		return { idx, tag, when: 1000 + idx };
	});
	writeFileSync(path.join(root, "drizzle/meta/_journal.json"), JSON.stringify({ entries }));
}

const query = (url: string, text: string) =>
	createDb({ url, schema: {} }).execute(sql.raw(text)) as unknown as Promise<{
		rows: Record<string, unknown>[];
	}>;

const CREATE = "CREATE TABLE item (id int primary key, name text);";

describe.skipIf(!reachable)("migrations on local Postgres", () => {
	beforeAll(() => {
		root = mkdtempSync(path.join(tmpdir(), "app-tools-db-"));
		writeFileSync(path.join(root, "package.json"), '{"name":"fixture"}');
		symlinkSync(
			fileURLToPath(new URL("../node_modules", import.meta.url)),
			path.join(root, "node_modules"),
		);
	});

	afterAll(async () => {
		const pools = (globalThis as { __kornorgAppToolsPools?: Map<string, { end(): unknown }> })
			.__kornorgAppToolsPools;
		for (const pool of pools?.values() ?? []) await pool.end();
		pools?.clear();
		for (const name of created) dropDatabase(context(), target, name);
		rmSync(root, { recursive: true, force: true });
	});

	it("applies once, also when two runs start together", async () => {
		const url = database();
		migrations(CREATE, "INSERT INTO item VALUES (1, 'a');");
		const results = await Promise.all([
			migrate(context(), url, "deploy"),
			migrate(context(), url, "deploy"),
		]);
		expect(results.map((r) => r.applied.length).sort()).toEqual([0, 2]);
		expect((await query(url, "select count(*)::int as n from item")).rows[0]?.n).toBe(1);
	});

	it("refuses destructive SQL on a database with data until it is approved by tag", async () => {
		const url = database();
		migrations(CREATE);
		await migrate(context(), url, "deploy");
		migrations(CREATE, "ALTER TABLE item DROP COLUMN name;");
		await expect(migrate(context(), url, "deploy")).rejects.toThrow(/0001_m: DROP COLUMN/);
		await expect(
			migrate(context({ ALLOW_DESTRUCTIVE_MIGRATIONS: "0000_m" }), url, "deploy"),
		).rejects.toThrow(/without approval/);
		expect((await query(url, "select name from item")).rows).toEqual([]);
		// The same migration applies to a developer's own local database without approval.
		const dev = database();
		migrations(CREATE);
		await migrate(context(), dev, "develop");
		migrations(CREATE, "ALTER TABLE item DROP COLUMN name;");
		expect((await migrate(context(), dev, "develop")).applied).toEqual(["0001_m"]);
		const approved = context({ ALLOW_DESTRUCTIVE_MIGRATIONS: "0001_m" });
		expect((await migrate(approved, url, "deploy")).applied).toEqual(["0001_m"]);
	});

	it("gates a database that has tables but no ledger", async () => {
		const url = database();
		await query(url, "create table kept (id int)");
		migrations("DROP TABLE IF EXISTS kept;");
		await expect(migrate(context(), url, "deploy")).rejects.toThrow(/without approval/);
	});

	it("stops before drizzle would silently skip a migration", async () => {
		const url = database();
		migrations(CREATE);
		await migrate(context(), url, "deploy");
		await query(url, "update drizzle.__drizzle_migrations set created_at = 5000, hash = 'x'");
		migrations(CREATE, "CREATE TABLE other (id int);");
		await expect(migrate(context(), url, "deploy")).rejects.toThrow(/would never apply/);
	});

	it("sees tables the role has no rights on", async () => {
		const url = database();
		await query(url, "create table kept (id int)");
		migrations("DROP TABLE kept;");
		const limited = `${url}?options=${encodeURIComponent("-c role=pg_read_all_stats")}`;
		await expect(migrate(context(), limited, "deploy")).rejects.toThrow(/without approval/);
	});

	it("refuses a ledger drizzle would replay from the start", async () => {
		const url = database();
		migrations(CREATE);
		await migrate(context(), url, "deploy");
		await query(url, "insert into drizzle.__drizzle_migrations (hash) values ('x')");
		await expect(migrate(context(), url, "deploy")).rejects.toThrow(/without created_at/);
	});

	it("prints no row values when a constraint or a cast fails", async () => {
		const url = database();
		const seed = "INSERT INTO item VALUES (1, 'private-value');";
		migrations(CREATE, seed);
		await migrate(context(), url, "deploy");
		for (const statement of [
			"ALTER TABLE item ADD CONSTRAINT c CHECK (id > 1);",
			"INSERT INTO item SELECT NULL, name FROM item;",
			"SELECT name::int FROM item;",
		]) {
			migrations(CREATE, seed, statement);
			const error = (await migrate(context(), url, "deploy").catch((e) => e)) as Error;
			expect(error.message).toMatch(/code: 2[23]/);
			expect(error.message).not.toContain("private-value");
		}
	});

	it("rolls back a failure and prints no part of the connection string", async () => {
		const url = database();
		migrations(CREATE, "SELECT * FROM missing_table;");
		const error = (await migrate(context(), url, "deploy").catch((e) => e)) as Error;
		expect(error.message).toMatch(/while applying migrations[\s\S]*42P01/);
		lines.push(error.message);
		expect((await query(url, "select to_regclass('item') as t")).rows[0]?.t).toBeNull();
		expect(lines.join("\n")).not.toContain(created.at(-1));
		expect(lines.join("\n")).not.toContain("postgresql://");
		const nowhere = url.replace(/\/[^/]+$/, `/${prefix}_absent`);
		const refused = (await migrate(context(), nowhere, "deploy").catch((e) => e)) as Error;
		expect(refused.message).toContain("connecting to the database");
		expect(refused.message).not.toContain(`${prefix}_absent`);
	});

	it("db check applies from empty to a scratch database and drops it", async () => {
		migrations(CREATE, "DROP TABLE item;");
		lines = [];
		const c = context();
		c.config.hooks.check = ['test -n "$DATABASE_URL"'];
		// No git repository here, so the diff check is skipped: exit 3.
		expect(await check(c, {})).toBe(3);
		expect(lines.join("\n")).toContain("✓ every migration applies to an empty database");
		migrations("SELEC 1;");
		expect(await check(context(), {})).toBe(1);
		const left = capture("psql", [
			"-d",
			"postgres",
			"-Atc",
			`select count(*) from pg_database where datname like '${prefix}\\_check%'`,
		]);
		expect(left.stdout.trim()).toBe("0");
	});
});

// The built command, as an app runs it. `pnpm` is stood in for: what it installs is not ours to
// test, and its `run db:migrate` is the command itself. `pnpm test` without a build skips these;
// CI builds first and never skips them.
const cli = fileURLToPath(new URL("../dist/cli.mjs", import.meta.url));
const unbuilt = !existsSync(cli) && !process.env.CI;
describe.skipIf(!reachable || unbuilt)("developer commands on local Postgres", () => {
	const name = `${prefix}_app`;
	let app: string;
	let bin: string;

	const run = (args: string[], env: NodeJS.ProcessEnv = {}) => {
		const { DATABASE_URL: _, ...inherited } = process.env;
		const result = capture(process.execPath, [cli, ...args], {
			cwd: app,
			env: {
				...inherited,
				PATH: `${bin}${path.delimiter}${process.env.PATH}`,
				DB_NAME: name,
				APP_CLI: cli,
				...env,
			},
		});
		return { ok: result.ok, out: `${result.stdout}${result.stderr}` };
	};
	const git = (...args: string[]) =>
		capture("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: app });

	beforeAll(() => {
		expect(existsSync(cli), "run `pnpm build` first").toBe(true);
		app = mkdtempSync(path.join(tmpdir(), "app-tools-app-"));
		bin = mkdtempSync(path.join(tmpdir(), "app-tools-bin-"));
		writeFileSync(
			path.join(bin, "pnpm"),
			`#!/bin/sh
case "$1" in
	--version) echo 1.0.0 ;;
	run) exec "${process.execPath}" "$APP_CLI" db migrate ;;
esac
`,
		);
		chmodSync(path.join(bin, "pnpm"), 0o755);
		writeFileSync(
			path.join(app, "package.json"),
			'{"name":"fixture","scripts":{"db:migrate":"node scripts/app.mjs db migrate"}}',
		);
		writeFileSync(path.join(app, ".env.example"), 'DATABASE_URL=""\nBETTER_AUTH_SECRET=""\n');
		writeFileSync(path.join(app, ".gitignore"), "node_modules\n.env\n");
		root = app;
		migrations(CREATE);
		symlinkSync(
			fileURLToPath(new URL("../node_modules", import.meta.url)),
			path.join(app, "node_modules"),
		);
		git("init", "--quiet");
		git("add", "-A");
		git("commit", "--quiet", "-m", "base");
	});

	afterAll(() => {
		dropDatabase(context(), target, name);
		for (const dir of [app, bin]) rmSync(dir, { recursive: true, force: true });
	});

	it("bootstraps a clean clone, then again", () => {
		for (const created of [true, false]) {
			const { ok, out } = run(["bootstrap"]);
			expect(ok, out).toBe(true);
			expect(out).toContain(`${created ? "created database" : "database"} '${name}'`);
		}
		const env = readFileSync(path.join(app, ".env"), "utf8");
		expect(env).toMatch(new RegExp(`^DATABASE_URL="postgresql://.+/${name}"$`, "m"));
		expect(env).toMatch(/^BETTER_AUTH_SECRET=".{40,}"$/m);
	});

	it.each([["preflight"], ["db", "local"], ["db", "migrate"], ["db", "check", "--base", "HEAD"]])(
		"runs %s %s",
		(...args) => {
			const { ok, out } = run(args);
			expect(ok, out).toBe(true);
		},
	);

	it("deploys what bootstrap left, and finds nothing pending", () => {
		const url = readFileSync(path.join(app, ".env"), "utf8").match(/^DATABASE_URL="(.+)"$/m)?.[1];
		const { ok, out } = run(["db", "deploy"], {
			FORCE_DB_MIGRATIONS: "1",
			DATABASE_URL: url as string,
		});
		expect(ok, out).toBe(true);
	});
});
