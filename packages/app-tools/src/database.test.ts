/**
 * Against a throwaway database on the local Postgres server, created here and
 * dropped afterwards. Skipped when no server is reachable.
 */
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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
