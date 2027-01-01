import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import pg from "pg";
import { afterEach, describe, expect, it, vi } from "vitest";
import { main } from "./cli";
import { blobId } from "./cli/blob";
import { evaluateDiff } from "./cli/check";
import { DEFAULTS, loadConfig } from "./cli/config";
import { approvedByLabel, destructiveStatements } from "./cli/destructive";
import { drift } from "./cli/doctor";
import { effectiveEnv, parseEnv } from "./cli/env";
import { duplicateKeys, lockfileCheck, readLockfile } from "./cli/lockfile";
import { assertTarget, connectionOptions } from "./cli/migrate";
import { compareLedger } from "./cli/migrations";
import { describeError, makeRedactor } from "./cli/redact";
import { type Context, capture } from "./cli/run";
import { createDb } from "./index";
import { driverFor, isLocalUrl, matchesHost, serverlessDriverError } from "./url";

const temps: string[] = [];
function temp(files: Record<string, string> = {}): string {
	const dir = mkdtempSync(path.join(tmpdir(), "app-tools-unit-"));
	temps.push(dir);
	for (const [name, content] of Object.entries(files)) {
		mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
		writeFileSync(path.join(dir, name), content);
	}
	return dir;
}
afterEach(() => {
	for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function context(env: NodeJS.ProcessEnv = {}, root = temp()) {
	const lines: string[] = [];
	const value: Context = {
		root,
		config: structuredClone(DEFAULTS),
		env,
		log: (l) => lines.push(l),
		error: (l) => lines.push(l),
	};
	return Object.assign(value, { lines });
}

const NEON = "postgresql://owner:s3cr3t-pw@ep-blue-sky-123-pooler.c-2.aws.neon.tech/appdb";

describe("urls", () => {
	it("picks the driver from the host only", () => {
		expect(driverFor(NEON)).toBe("neon-http");
		expect(driverFor("postgresql://u:x.neon.tech@localhost/db")).toBe("node-postgres");
		expect(driverFor("")).toBe("node-postgres");
		expect(isLocalUrl("postgresql://u@[::1]:5432/db")).toBe(true);
		expect(isLocalUrl("postgresql://u@localhost.example.com/db")).toBe(false);
	});
	it("matches a Neon endpoint id with or without -pooler", () => {
		expect(matchesHost(NEON, ["ep-blue-sky-123"])).toBe(true);
		expect(matchesHost(NEON, ["ep-blue-sky"])).toBe(false);
		expect(matchesHost(NEON, ["ep-blue-sky-123.c-2.aws.neon.tech"])).toBe(true);
		expect(matchesHost(NEON.replace("-pooler", ""), ["ep-blue-sky-123-pooler"])).toBe(true);
		expect(matchesHost(NEON.replace(".tech/", ".tech./"), ["ep-blue-sky-123"])).toBe(true);
	});
	it("reads the host node-postgres connects to, also from the query", () => {
		for (const url of [
			"postgresql://u@localhost/db?host=prod.example.com",
			"postgresql://u@localhost/db?host=/tmp&host=prod.example.com",
		]) {
			expect(new pg.Client({ connectionString: url }).host).toBe("prod.example.com");
			expect(isLocalUrl(url)).toBe(false);
			expect(matchesHost(url, ["prod.example.com"])).toBe(true);
			expect(matchesHost(url, ["localhost"])).toBe(false);
		}
		expect(isLocalUrl("postgresql://u@prod.example.com/db?host=/tmp")).toBe(true);
	});
	it("refuses a TCP pool in Lambda", () => {
		expect(serverlessDriverError({ databaseUrl: "postgresql://x@db/y", isLambda: true })).toMatch(
			/Lambda/,
		);
		expect(serverlessDriverError({ databaseUrl: NEON, isLambda: true })).toBeNull();
	});
	it("createDb reuses one pool and builds the Neon client without connecting", () => {
		const url = "postgresql://nobody@127.0.0.1:1/none";
		const pool = (db: unknown) => (db as { $client: unknown }).$client;
		expect(pool(createDb({ url, schema: {} }))).toBe(pool(createDb({ url, schema: {} })));
		expect(() => createDb({ url: NEON, schema: {} })).not.toThrow();
	});
	it("createDb refuses node-postgres in Lambda, also when asked for by name", () => {
		vi.stubEnv("AWS_LAMBDA_FUNCTION_NAME", "f");
		try {
			expect(() => createDb({ url: NEON, schema: {}, driver: "node-postgres" })).toThrow(/Lambda/);
			expect(() => createDb({ url: NEON, schema: {} })).not.toThrow();
		} finally {
			vi.unstubAllEnvs();
		}
	});
	it("createDb verifies Neon's certificate over node-postgres too", () => {
		const url = `${NEON}?sslmode=no-verify`;
		const db = createDb({ url, schema: {}, driver: "node-postgres" });
		const { options } = (db as unknown as { $client: pg.Pool }).$client;
		expect(new pg.Client(options).ssl).toEqual({ rejectUnauthorized: true });
	});
});

describe("redaction", () => {
	it("removes every part of the connection string", () => {
		const out = makeRedactor(NEON)(
			`auth failed for "owner" password s3cr3t-pw at ep-blue-sky-123-pooler.c-2.aws.neon.tech/appdb ${NEON} ep-blue-sky-123`,
		);
		for (const part of ["owner", "s3cr3t-pw", "ep-blue-sky", "appdb", "neon.tech"]) {
			expect(out).not.toContain(part);
		}
	});
	it("prints messages, never the object", () => {
		const error = Object.assign(new Error("Failed query: select 1\nparams:"), {
			cause: Object.assign(new Error(`bad ${NEON}`), { code: "28P01", config: NEON }),
		});
		expect(describeError(error, makeRedactor(NEON)).join()).not.toContain("s3cr3t");
	});
	it("removes the credentials of any other URL", () => {
		const out = makeRedactor(undefined)("fatal: https://x:tok3n@example.com/r.git not found");
		expect(out).toBe("fatal: https://[redacted]@example.com/r.git not found");
	});
});

describe("TLS", () => {
	const connect = (query: string, env: NodeJS.ProcessEnv = {}) => {
		const c = context(env);
		const client = new pg.Client(connectionOptions(c, `${NEON}${query}`));
		return { ssl: client.ssl as unknown, printed: c.lines.join() };
	};
	it.each([
		"",
		"?sslmode=require",
		"?sslmode=disable",
		"?sslmode=no-verify",
		"?sslmode=require&sslmode=no-verify",
		"?ssl=0",
		"?ssl=no-verify",
		"?uselibpqcompat=true&sslmode=require&channel_binding=require",
	])("verifies the certificate with %s", (query) => {
		expect(connect(query).ssl).toEqual({ rejectUnauthorized: true });
	});
	it("keeps a custom CA next to sslmode=require", () => {
		const env = { PGSSLROOTCERT: path.join(temp({ "ca.pem": "CA" }), "ca.pem") };
		expect(connect("?sslmode=require", env).ssl).toEqual({ rejectUnauthorized: true, ca: "CA" });
	});
	it("opts out only through the environment, and says so", () => {
		const unverified = connect("?sslmode=require", { DATABASE_SSL_NO_VERIFY: "1" });
		expect(unverified.ssl).toEqual({ rejectUnauthorized: false });
		expect(unverified.printed).toMatch(/NOT verified/);
		const plain = connect("?sslmode=require", { DATABASE_SSL_DISABLE: "1" });
		expect(plain.ssl).toBe(false);
		expect(plain.printed).toMatch(/NOT encrypted/);
		expect(connect("?sslmode=no-verify").printed).toMatch(/ignored/);
	});
	it("keeps the rest of the connection string", () => {
		const url = "postgresql://us%40er:p%2Fw%25@h.example/db?sslmode=require&application_name=x";
		const client = new pg.Client(connectionOptions(context(), url));
		expect([client.user, client.password, client.host, client.database]).toEqual([
			"us@er",
			"p/w%",
			"h.example",
			"db",
		]);
	});
});

describe("target", () => {
	it("refuses a URL without a host and an empty DB_EXPECTED_HOST", () => {
		expect(() => assertTarget(context(), "postgresql:///db", "develop")).toThrow(/no host/);
		const c = context({ DB_EXPECTED_HOST: "" });
		expect(() => assertTarget(c, NEON, "deploy")).toThrow(/set but empty/);
	});
	it("refuses empty, non-Postgres and unexpected hosts without printing them", () => {
		const c = context();
		c.config.database.expectedHosts = ["ep-green-1"];
		expect(() => assertTarget(c, "", "deploy")).toThrow(/empty/);
		expect(() => assertTarget(c, "mysql://a:hunter2@h/d", "deploy")).toThrow(/not printed/);
		expect(() => assertTarget(c, NEON, "deploy")).toThrow(/expected host/);
		expect(() => assertTarget(c, "not a url hunter2", "deploy")).toThrow(/postgres/);
	});
	it("refuses a protected host for development unless overridden", () => {
		const c = context();
		c.config.database.protectedHosts = ["ep-blue-sky-123"];
		expect(() => assertTarget(c, NEON, "develop")).toThrow(/protected/);
		expect(assertTarget(c, NEON, "deploy")).toBe(NEON);
		c.env.ALLOW_PRODUCTION_DB = "1";
		expect(assertTarget(c, NEON, "develop")).toBe(NEON);
	});
	it("never creates a scratch database on a remote server", () => {
		expect(() => assertTarget(context(), NEON, "scratch")).toThrow(/local/);
	});
});

describe("destructive statements", () => {
	it.each([
		'DROP TABLE "user";',
		'ALTER TABLE "a" DROP COLUMN "b";',
		"drop\n  schema x cascade;",
		"TRUNCATE item;",
		"delete from item;",
		'ALTER TABLE "a" ALTER COLUMN "b" SET DATA TYPE text;',
		'ALTER TABLE a ALTER COLUMN "my col" TYPE int;',
		"DO $$ BEGIN EXECUTE 'DROP TABLE x'; END $$;",
		"select '--'; drop table x;",
		// COLUMN is optional, and a quoted name needs no space after it.
		"ALTER TABLE a DROP b;",
		"ALTER TABLE a DROP IF EXISTS b;",
		"ALTER TABLE a DROP identity;",
		'ALTER TABLE a ALTER b DROP DEFAULT, DROP "c";',
		"ALTER TABLE a ALTER COLUMN b SET DEFAULT ';', DROP c;",
		"ALTER TABLE a ALTER b TYPE int;",
		'ALTER TABLE a ALTER COLUMN "b"TYPE int;',
		"DROP FOREIGN TABLE x;",
		"DROP OWNED BY someone;",
		"DROP TYPE status CASCADE;",
		"DROP EXTENSION citext CASCADE;",
		"MERGE INTO a USING b ON a.i = b.i WHEN MATCHED THEN DELETE;",
		// Text that only looks like a comment or string to a naive reader.
		"SELECT E'\\' -- '; DROP TABLE x;",
		"SELECT $$ -- $$; DROP TABLE x;",
		"SELECT $$it's$$; SELECT '--'; DROP TABLE x;",
		"SELECT 1 AS a$b$, '$b$ -- '; DROP TABLE x;",
		"/* /* */ -- */ DROP TABLE x;",
		"-- a\rDROP TABLE x;",
		// drizzle splits at the marker, also inside a comment.
		"SELECT 1;--> statement-breakpoint DROP TABLE x;",
		"-- note --> statement-breakpoint DROP TABLE x;",
		// Dynamic SQL cannot be read.
		"DO $$ BEGIN EXECUTE 'DROP /* */ TABLE x'; END $$;",
		"DO $$ BEGIN EXECUTE 'DROP ' || 'TABLE x'; END $$;",
		"DO $$ BEGIN EXECUTE format('DR%s x', 'OP TABLE'); END $$;",
		// A failure after this would leave the migration half applied.
		"CREATE TABLE a (id int); COMMIT; SELECT 1;",
	])("flags %s", (sql) => expect(destructiveStatements(sql)).not.toEqual([]));
	it.each([
		'CREATE TABLE "a" ("id" int);',
		"-- DROP TABLE was considered\nSELECT 1;",
		"/* truncate */ SELECT 1;",
		"ALTER TABLE a ADD CONSTRAINT f FOREIGN KEY (x) REFERENCES b ON DELETE CASCADE;",
		"CREATE TRIGGER t BEFORE TRUNCATE ON a EXECUTE FUNCTION f();",
		'ALTER TABLE "a" ALTER COLUMN "b" DROP NOT NULL;',
		'ALTER TABLE "a" ALTER COLUMN "type" SET DEFAULT 1;',
		'ALTER TABLE "a" ALTER COLUMN "b" DROP IDENTITY IF EXISTS;',
		'ALTER TABLE "a" DROP CONSTRAINT "a_b_fk";--> statement-breakpoint\nDROP INDEX "i";',
		'DROP TYPE "public"."status";',
		"CREATE TRIGGER t AFTER INSERT ON a EXECUTE FUNCTION f();",
		"GRANT EXECUTE ON FUNCTION f() TO app;",
		'DO $$ BEGIN\n ALTER TABLE "a" ADD CONSTRAINT "f" FOREIGN KEY ("x") REFERENCES "b"("id") ON DELETE cascade;\nEXCEPTION WHEN duplicate_object THEN null;\nEND $$;',
	])("allows %s", (sql) => expect(destructiveStatements(sql)).toEqual([]));

	it.each([
		["ALTER TABLE a RENAME TO b;", "RENAME TABLE"],
		["alter\n  table\tif exists only public.a\n rename\n to b", "RENAME TABLE"],
		['ALTER TABLE"public"."my table"RENAME TO"b";', "RENAME TABLE"],
		["ALTER FOREIGN TABLE a RENAME TO b;", "RENAME TABLE"],
		["ALTER TABLE a RENAME COLUMN b TO c;", "RENAME COLUMN"],
		["Alter Table a Rename b To c;", "RENAME COLUMN"],
		['ALTER TABLE "a" RENAME "old col" TO "new col";', "RENAME COLUMN"],
		["ALTER TABLE a /* x */ RENAME -- y\n COLUMN b TO c;", "RENAME COLUMN"],
		["DO $$ BEGIN ALTER TABLE a RENAME b TO c; END $$;", "RENAME COLUMN"],
		["DO 'BEGIN ALTER TABLE a RENAME b TO c; END';", "RENAME COLUMN"],
		["ALTER TYPE t RENAME ATTRIBUTE a TO b;", "RENAME ATTRIBUTE"],
		['ALTER SCHEMA "a" RENAME TO b;', "RENAME SCHEMA"],
		["UPDATE a SET b = NULL;", "UPDATE ... SET NULL"],
		["update\n only public.a as x\n set b=null", "UPDATE ... SET NULL"],
		['UPDATE "a" SET "b c"=NULL::text WHERE id = 1;', "UPDATE ... SET NULL"],
		["UPDATE a SET b = 1, c = (NULL) RETURNING *;", "UPDATE ... SET NULL"],
		["UPDATE a SET b = c IS DISTINCT FROM d, e = NULL;", "UPDATE ... SET NULL"],
		["UPDATE a SET (b, c) = (1, NULL);", "UPDATE ... SET NULL"],
		["UPDATE a SET b = NULL FROM d WHERE d.i = a.i;", "UPDATE ... SET NULL"],
		["WITH x AS (UPDATE a SET b = NULL) SELECT 1;", "UPDATE ... SET NULL"],
		["INSERT INTO a VALUES (1) ON CONFLICT (i) DO UPDATE SET b = NULL;", "UPDATE ... SET NULL"],
		[
			"MERGE INTO a USING d ON a.i = d.i WHEN MATCHED THEN UPDATE SET b = NULL WHEN NOT MATCHED THEN DO NOTHING;",
			"UPDATE ... SET NULL",
		],
		["DO $$ BEGIN UPDATE a SET b = NULL; END $$;", "UPDATE ... SET NULL"],
	])("names %j as %s", (sql, kind) => expect(destructiveStatements(sql)).toEqual([kind]));
	it.each([
		"ALTER TABLE a ADD COLUMN rename_to text;",
		"ALTER TABLE a ADD COLUMN b text DEFAULT NULL;",
		"ALTER TABLE a ALTER COLUMN b SET NOT NULL;",
		"ALTER TABLE a ALTER COLUMN b SET DEFAULT NULL;",
		"ALTER TABLE a ADD CONSTRAINT f FOREIGN KEY (x) REFERENCES b ON DELETE SET NULL;",
		"ALTER TABLE a ADD CONSTRAINT f FOREIGN KEY (x) REFERENCES b ON UPDATE SET NULL ON DELETE SET NULL;",
		"CREATE TABLE a (x int REFERENCES b ON DELETE SET NULL (x), y int);",
		"ALTER TABLE a RENAME CONSTRAINT b TO c;",
		"ALTER INDEX i RENAME TO j;",
		"ALTER TYPE t RENAME TO u;",
		"UPDATE a SET x = 1;",
		"UPDATE a SET x = 1 WHERE y IS NULL;",
		"UPDATE a SET x = 1 WHERE y = NULL;",
		"UPDATE a SET x = coalesce(y, NULL), z = NULLIF(w, '');",
		"UPDATE a SET x = CASE WHEN y = NULL THEN 1 END;",
		"UPDATE a SET x = 'NULL';",
		"UPDATE a SET (x, y) = (1, 2);",
		"-- ALTER TABLE a RENAME TO b;\n/* UPDATE a SET b = NULL; */ SELECT 1;",
		"SELECT 'ALTER TABLE a RENAME TO b';",
		"INSERT INTO docs (body) VALUES ('UPDATE a SET b = NULL');",
		"COMMENT ON TABLE a IS E'ALTER TABLE a RENAME b TO c';",
	])("allows %j", (sql) => expect(destructiveStatements(sql)).toEqual([]));

	const env = { GITHUB_REPOSITORY: "o/r", GITHUB_SHA: "abc", GITHUB_TOKEN: "t" };
	const sql = "DROP TABLE x;";
	const lookup = { env, label: "destructive-migration", file: "drizzle/0001_x.sql", sql };
	const labels = [{ name: "destructive-migration" }];
	const base = { ref: "main", repo: { full_name: "o/r", default_branch: "main" } };
	const github = (pulls: unknown[], content = sql) =>
		(async (url: string) => ({
			ok: true,
			json: async () =>
				url.includes("/pulls")
					? pulls
					: url.includes("/contents/")
						? { sha: blobId(Buffer.from(content)) }
						: [{ sha: "def" }],
		})) as unknown as typeof fetch;
	const approved = (pulls: unknown[], content?: string) =>
		approvedByLabel({ ...lookup, fetch: github(pulls, content) });

	it("accepts only the label on a merged pull request", async () => {
		const merged_at = "2026-01-02T00:00:00Z";
		expect(await approved([{ merged_at, labels, base }])).toBe(true);
		expect(await approved([{ merged_at: null, labels, base }])).toBe(false);
		expect(await approved([{ merged_at, labels: [], base }])).toBe(false);
		expect(await approved([])).toBe(false);
		const fetch = github([{ merged_at, labels, base }]);
		expect(await approvedByLabel({ ...lookup, env: {}, fetch })).toBe(false);
	});
	it("ignores the label of another pull request that contains the commit", async () => {
		const unlabelled = { merged_at: "2026-01-02T00:00:00Z", labels: [], base };
		const intoFeature = {
			merged_at: "2026-01-01T00:00:00Z",
			labels,
			base: { ...base, ref: "feature" },
		};
		const later = { merged_at: "2026-01-03T00:00:00Z", labels, base };
		const fork = { ...later, base: { ref: "main", repo: { ...base.repo, full_name: "x/r" } } };
		for (const other of [intoFeature, later, fork]) {
			expect(await approved([other, unlabelled])).toBe(false);
		}
		expect(await approved([intoFeature])).toBe(false);
		expect(await approved([fork])).toBe(false);
	});
	it("approves only the content at the deployed commit", async () => {
		const pull = { merged_at: "2026-01-02T00:00:00Z", labels, base };
		expect(await approved([pull], "DROP TABLE y;")).toBe(false);
	});
	it("rejects when GitHub does not answer", async () => {
		const down = (async () => ({ ok: false, status: 403 })) as unknown as typeof fetch;
		await expect(approvedByLabel({ ...lookup, fetch: down })).rejects.toThrow(/403/);
	});
});

describe("ledger", () => {
	const m = (tag: string, when: number) => ({ tag, when, hash: `h-${tag}` });
	it("separates pending, skipped and edited", () => {
		const result = compareLedger(
			[m("a", 1), m("b", 2), m("c", 3), m("d", 5)],
			[
				{ hash: "h-a", created_at: "1" },
				{ hash: "old", created_at: "3" },
			],
		);
		expect(result.pending.map((x) => x.tag)).toEqual(["d"]);
		expect(result.skipped.map((x) => x.tag)).toEqual(["b"]);
		expect(result.edited.map((x) => x.tag)).toEqual(["c"]);
	});
});

describe("hostile input", () => {
	it("is read in reasonable time", () => {
		const long = "&".repeat(50_000);
		const started = Date.now();
		destructiveStatements(`SELECT E'${long}`);
		destructiveStatements(`SELECT '${long}`);
		destructiveStatements("UPDATE ".repeat(20_000));
		destructiveStatements(`UPDATE a ${"SET ".repeat(20_000)}`);
		destructiveStatements(`UPDATE a SET ${"b = 1, ".repeat(20_000)}c = 2`);
		readLockfile(`a: ${" ".repeat(50_000)}b\nc: {d: "${'\\"'.repeat(20_000)}\n`);
		readLockfile(`$: ${": a".repeat(20_000)}\u2028`);
		expect(Date.now() - started).toBeLessThan(5_000);
		expect(destructiveStatements("SELECT E'it\\'s'; DROP TABLE a;")).toEqual(["DROP TABLE"]);
	});
});

describe("lockfile", () => {
	const good = `lockfileVersion: '9.0'
importers:
  .:
    dependencies:
      a: {specifier: ^1, version: 1.0.0}
packages:
  a@1.0.0:
    resolution: {integrity: sha512-x, tarball: 'https://r/a.tgz'}
    engines: {node: '>=1'}
  b@1.0.0:
    resolution: {integrity: sha512-y}
    cpu: [x64]
    deprecated: |
      a: 1
      a: 1
---
lockfileVersion: '9.0'
importers:
  .:
    x: 1
`;
	it("passes a healthy two-document file", () => expect(duplicateKeys(good)).toEqual([]));
	it("finds duplicates at any depth, inline ones too", () => {
		const bad = good.replace("  b@1.0.0:", "  a@1.0.0:");
		expect(duplicateKeys(bad).map((d) => d.key)).toEqual(["a@1.0.0"]);
		expect(duplicateKeys("x:\n  y:\n    k: 1\n    k: 2\n").map((d) => d.line)).toEqual([4]);
		expect(duplicateKeys("r: {a: 1, a: 2}\n")).toHaveLength(1);
		expect(duplicateKeys("r: {a: [x, y], 'a': 2}\n")).toHaveLength(1);
		expect(duplicateKeys('x:\n  \'k\': 1\n  "\\x6b": 2\n  "\\u006b": 2\n')).toHaveLength(1);
		expect(duplicateKeys("x:\n  ? kk\n  : b: 1\n  ? kk\n  : c: 1\n").map((d) => d.key)).toEqual([
			"kk",
		]);
	});
	it("does not take the colons of a URL, a list or literal text for keys", () => {
		for (const text of [
			"r: {integrity: sha512-x, tarball: http://localhost:4873/a.tgz}\n",
			"r: {a: http://x/1, b: http://x/2, c: [y: 1, y: 1]}\n",
			"r:\n  deprecated: |2-\n      a: 1\n      a: 1\n  b: it's\n",
			"x:\n  ? k1\n  : b: 1\n  ? k2\n  : b: 1\n",
		]) {
			expect(readLockfile(text)).toEqual({ duplicates: [], unreadable: [] });
		}
	});
	it("fails on what it cannot read instead of skipping it", () => {
		const body = "lockfileVersion: '9.0'\n";
		for (const extra of [
			"<<<<<<< HEAD\n",
			"=======\n",
			"r: {a: 1,\n  a: 2}\n",
			"&x a: 1\n",
			"a: 1\n  b: 2\n",
		]) {
			const root = temp({ "pnpm-lock.yaml": body + extra });
			expect(() => lockfileCheck(context({}, root))).toThrow(/cannot read/);
		}
		const empty = temp({ "pnpm-lock.yaml": "" });
		expect(() => lockfileCheck(context({}, empty))).toThrow(/not a pnpm lockfile/);
	});
	it("treats sequence items as separate mappings", () => {
		expect(duplicateKeys("a:\n  - n: 1\n    m: 2\n  - n: 1\n    m: 2\n")).toEqual([]);
		expect(duplicateKeys("a:\n  - n: 1\n    n: 2\n")).toHaveLength(1);
	});
	it("passes this repository's own lockfile and finds one injected entry", () => {
		const real = readFileSync(new URL("../../../pnpm-lock.yaml", import.meta.url), "utf8");
		expect(duplicateKeys(real)).toEqual([]);
		const block = /\nsnapshots:\n\n( {2}\S[^\n]*\n)/.exec(real)?.[1] as string;
		expect(duplicateKeys(real.replace(block, block + block)).length).toBeGreaterThan(0);
	});
});

describe("settings", () => {
	it("merges over defaults and rejects a misspelt safeguard", () => {
		const ok = temp({ "app.config.json": '{"database":{"protectedHosts":["ep-1"]}}' });
		expect(loadConfig(ok).database.migrations).toBe("drizzle");
		const typo = temp({ "app.config.json": '{"database":{"protectedHost":["ep-1"]}}' });
		expect(() => loadConfig(typo)).toThrow(/protectedHost/);
	});
	it("keeps an explicit value over .env", () => {
		expect(parseEnv('export A="1" # c\nB=2 # c\n# C=3')).toEqual({ A: "1", B: "2" });
		const root = temp({ ".env": "DATABASE_URL=dev\nOTHER=1" });
		expect(effectiveEnv(root, { DATABASE_URL: "prod" }).DATABASE_URL).toBe("prod");
		expect(effectiveEnv(root, { DATABASE_URL: "" }).DATABASE_URL).toBe("dev");
	});
	it("never reads an override of a safeguard from .env", () => {
		const root = temp({
			".env":
				"ALLOW_PRODUCTION_DB=1\nALLOW_DESTRUCTIVE_MIGRATIONS=0001_x\nGITHUB_API_URL=http://x\nDATABASE_SSL_NO_VERIFY=1",
		});
		expect(effectiveEnv(root, {})).toEqual({});
		expect(effectiveEnv(root, { ALLOW_PRODUCTION_DB: "1" })).toEqual({ ALLOW_PRODUCTION_DB: "1" });
	});
	it("requires a migration with a schema change", () => {
		const base = { schema: "src/db/schema.ts", migrations: "drizzle" };
		const changed = ["src/db/schema.ts"];
		expect(evaluateDiff({ ...base, changed, added: [] }).status).toBe("fail");
		expect(evaluateDiff({ ...base, changed, added: ["drizzle/1.sql"] }).status).toBe("pass");
		expect(evaluateDiff({ ...base, changed: ["a"], added: [] }).status).toBe("pass");
	});
});

describe("db deploy", () => {
	it("does nothing unless asked, even when .env asks", async () => {
		const root = temp({ ".env": "FORCE_DB_MIGRATIONS=1\nDATABASE_URL=postgresql://x@h/d" });
		const c = context({}, root);
		expect(await main(["db", "deploy"], c)).toBe(0);
		expect(c.lines.join()).toMatch(/Skipping/);
		c.env = { FORCE_DB_MIGRATIONS: "1", SKIP_DB_MIGRATIONS: "1" };
		expect(await main(["db", "deploy"], c)).toBe(0);
	});
	it("fails on an empty DATABASE_URL", async () => {
		await expect(main(["db", "deploy", "--now"], context())).rejects.toThrow(/empty/);
	});
	it("runs for an app's own trigger variable and rejects unknown flags", async () => {
		const c = context({ AWS_DEPLOY: "1" });
		c.config.database.deployWhenEnv = ["AWS_DEPLOY"];
		await expect(main(["db", "deploy"], c)).rejects.toThrow(/empty/);
		await expect(main(["db", "deploy", "--forse"], c)).rejects.toThrow(/Unknown option/);
	});
});

describe("doctor", () => {
	it("separates behind, changed, missing and current", () => {
		const template = temp({ "scripts/a": "1\n", "scripts/b": "1\n", "scripts/c": "1\n" });
		const git = (...args: string[]) => {
			const env = {
				...process.env,
				GIT_AUTHOR_NAME: "t",
				GIT_AUTHOR_EMAIL: "t@example.test",
				GIT_COMMITTER_NAME: "t",
				GIT_COMMITTER_EMAIL: "t@example.test",
			};
			expect(capture("git", ["-C", template, ...args], { env }).ok).toBe(true);
		};
		git("init", "-q");
		git("add", ".");
		git("commit", "-qm", "one");
		writeFileSync(path.join(template, "scripts/a"), "2\n");
		writeFileSync(path.join(template, "scripts/d"), "1\n");
		git("add", ".");
		git("commit", "-qm", "two");
		const app = temp({ "scripts/a": "1\n", "scripts/b": "mine\n", "scripts/c": "1\n" });
		expect(drift(context({}, app), template, ["scripts"])).toEqual({
			behind: ["scripts/a"],
			changed: ["scripts/b"],
			current: ["scripts/c"],
			missing: ["scripts/d"],
		});
	});
});
