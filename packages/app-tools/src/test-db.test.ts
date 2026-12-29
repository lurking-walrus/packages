import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pgTable, text } from "drizzle-orm/pg-core";
import { afterAll, describe, expect, it, vi } from "vitest";
import { createTestDb, setupTestDb, type TestDb } from "./test-db";

const item = pgTable("item", { id: text("id").primaryKey(), note: text("note") });
const schema = { item };

/** A migrations folder as drizzle-kit writes it. */
function migrations(root: string, folder: string, ...statements: string[]): string {
	const dir = path.join(root, folder);
	mkdirSync(path.join(dir, "meta"), { recursive: true });
	const entries = statements.map((statement, idx) => {
		const tag = `${String(idx).padStart(4, "0")}_m`;
		writeFileSync(path.join(dir, `${tag}.sql`), statement);
		return { idx, tag, when: 1000 + idx, breakpoints: true };
	});
	writeFileSync(path.join(dir, "meta/_journal.json"), JSON.stringify({ entries }));
	return dir;
}

const root = mkdtempSync(path.join(tmpdir(), "app-tools-test-db-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const migrationsFolder = migrations(
	root,
	"drizzle",
	'CREATE TABLE "item" ("id" text PRIMARY KEY);',
	'ALTER TABLE "item" ADD COLUMN "note" text;',
);
const options = { schema, migrationsFolder };
const rows = (db: TestDb<typeof schema>) => db.select().from(item);

describe("createTestDb", () => {
	it("applies every migration, to a database of its own", async () => {
		const db = await createTestDb(options);
		await db.insert(item).values({ id: "1", note: "n" });
		expect(await rows(db)).toEqual([{ id: "1", note: "n" }]);
		expect(await db.query.item.findFirst()).toEqual({ id: "1", note: "n" });
		expect(await rows(await createTestDb(options))).toEqual([]);
	});

	it("finds the folder app.config.json names, or drizzle, under the working directory", async () => {
		const cwd = vi.spyOn(process, "cwd").mockReturnValue(root);
		try {
			expect(await rows(await createTestDb({ schema }))).toEqual([]);
			migrations(root, "sql", 'CREATE TABLE "other" ("id" text);');
			writeFileSync(path.join(root, "app.config.json"), '{"database":{"migrations":"sql"}}');
			await expect(rows(await createTestDb({ schema }))).rejects.toThrow();
		} finally {
			rmSync(path.join(root, "app.config.json"), { force: true });
			cwd.mockRestore();
		}
	});

	it("fails on a migration that does not apply, and on a missing folder", async () => {
		const broken = migrations(root, "broken", "CREATE TABLE nope (");
		await expect(createTestDb({ schema, migrationsFolder: broken })).rejects.toThrow();
		await expect(createTestDb({ schema, migrationsFolder: "absent" })).rejects.toThrow(/_journal/);
	});
});

describe("setupTestDb", () => {
	let closed: TestDb<typeof schema>;

	describe("once for the block", () => {
		// What an app's config gives a hook that names no timeout; far too short for this one.
		vi.setConfig({ hookTimeout: 1 });
		setupTestDb(options, async (db) => {
			closed = db;
			await db.insert(item).values({ id: "seed" });
		});
		vi.resetConfig();

		it("is migrated and seeded", async () => {
			expect(await rows(closed)).toEqual([{ id: "seed", note: null }]);
		});
		it("is the same database in the next test", async () => {
			expect(await rows(closed)).toHaveLength(1);
		});
	});

	it("closes it after the block", async () => {
		await expect(rows(closed)).rejects.toThrow();
	});

	describe("each: true", () => {
		const state = { db: undefined as unknown as TestDb<typeof schema> };
		setupTestDb({ ...options, each: true }, (db) => {
			state.db = db;
		});

		for (const name of ["a new database", "and another"]) {
			it(name, async () => {
				expect(await rows(state.db)).toEqual([]);
				await state.db.insert(item).values({ id: "1" });
			});
		}
	});
});
