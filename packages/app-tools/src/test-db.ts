/**
 * A throwaway Postgres for an app's tests: in-memory PGlite with every migration applied, so
 * real SQL runs with no server and no DATABASE_URL. Its own export, so that neither the app's
 * bundle nor `./testing` loads PGlite or vitest.
 */
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, afterEach, beforeAll, beforeEach } from "vitest";
import { loadConfig } from "./cli/config";

/** The type `createDb()` returns, so the test database drops into the app's `db`. */
export type TestDb<TSchema extends Record<string, unknown>> = NodePgDatabase<TSchema>;

export interface TestDbOptions<TSchema extends Record<string, unknown>> {
	schema: TSchema;
	/**
	 * Relative to the working directory. Default: `database.migrations` of `app.config.json`,
	 * or `drizzle`.
	 */
	migrationsFolder?: string;
}

export interface SetupTestDbOptions<TSchema extends Record<string, unknown>>
	extends TestDbOptions<TSchema> {
	/** A new database before each test instead of one for the file or `describe`. */
	each?: boolean;
	/** Milliseconds the setup, `ready` included, may take. Default 60000. */
	timeout?: number;
}

async function open<TSchema extends Record<string, unknown>>(options: TestDbOptions<TSchema>) {
	const root = process.cwd();
	const migrationsFolder = path.resolve(
		root,
		options.migrationsFolder ?? loadConfig(root).database.migrations,
	);
	const client = new PGlite();
	const db = drizzle({ client, schema: options.schema });
	try {
		await migrate(db, { migrationsFolder });
	} catch (error) {
		await client.close();
		throw error;
	}
	// The same query API as the app's drivers, typed as createDb() types them.
	return { db: db as unknown as TestDb<TSchema>, close: () => client.close() };
}

/**
 * A new database with every migration applied. It stays open until the test file's worker ends.
 * In a hook, prefer `setupTestDb`: this can take longer than vitest's 10 second hook limit.
 */
export async function createTestDb<TSchema extends Record<string, unknown>>(
	options: TestDbOptions<TSchema>,
): Promise<TestDb<TSchema>> {
	return (await open(options)).db;
}

/**
 * Registers the hooks that create the database, hand it to `ready` and close it afterwards,
 * with a timeout long enough for a busy CI runner. Call it at the top of a test file or in a
 * `describe`. With a mocked `@/db`:
 *
 *   const testDb = vi.hoisted(() => ({ db: undefined as unknown as TestDb<typeof schema> }));
 *   vi.mock("@/db", () => testDb);
 *   setupTestDb({ schema }, (db) => { testDb.db = db; });
 */
export function setupTestDb<TSchema extends Record<string, unknown>>(
	options: SetupTestDbOptions<TSchema>,
	ready: (db: TestDb<TSchema>) => unknown,
): void {
	const { each = false, timeout = 60_000 } = options;
	let close: (() => Promise<void>) | undefined;
	(each ? beforeEach : beforeAll)(async () => {
		const opened = await open(options);
		close = opened.close;
		await ready(opened.db);
	}, timeout);
	(each ? afterEach : afterAll)(async () => {
		await close?.();
		close = undefined;
	}, timeout);
}
