/**
 * Runtime entry point: `createDb()`. It imports the two drivers and nothing of
 * the `app` command, so a server bundle carries no CLI code.
 */
import { neon } from "@neondatabase/serverless";
import { drizzle as drizzleNeon } from "drizzle-orm/neon-http";
import { drizzle as drizzlePg, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import {
	type DriverKind,
	driverFor,
	isLambdaRuntime,
	isNeonUrl,
	serverlessDriverError,
	splitTls,
} from "./url";

export {
	type DriverKind,
	driverFor,
	isLambdaRuntime,
	isNeonUrl,
	serverlessDriverError,
} from "./url";

export interface CreateDbOptions<TSchema extends Record<string, unknown>> {
	/** Usually `env.DATABASE_URL`. */
	url: string;
	schema: TSchema;
	/** Default "auto": the Neon HTTP driver for `*.neon.tech`, node-postgres otherwise. */
	driver?: DriverKind | "auto";
	/** node-postgres pool size. Default: pg's own (10). */
	poolMax?: number;
}

/**
 * One pool per connection string per process. Next evaluates a module once per
 * server chunk and again on every hot reload; without this each would open
 * another pool.
 */
const registry = globalThis as { __kornorgAppToolsPools?: Map<string, pg.Pool> };
registry.__kornorgAppToolsPools ??= new Map();
const pools = registry.__kornorgAppToolsPools;

function poolFor(url: string, max: number | undefined): pg.Pool {
	const key = `${max ?? ""}|${url}`;
	let pool = pools.get(key);
	if (!pool) {
		// Neon has a public certificate, so nothing in the URL may switch the check off.
		const target = isNeonUrl(url)
			? { connectionString: splitTls(url).url, ssl: { rejectUnauthorized: true } }
			: { connectionString: url };
		pool = new pg.Pool({ ...target, ...(max ? { max } : {}) });
		// An idle client that loses its connection emits "error" on the pool; with
		// no listener that ends the process.
		pool.on("error", (error: Error & { code?: string }) => {
			console.error(`database pool: idle connection lost (${error.code ?? error.name})`);
		});
		pools.set(key, pool);
	}
	return pool;
}

/**
 * The app's Drizzle client. Both drivers share the query API, so the result is
 * typed as one concrete database type.
 *
 * One difference remains: the Neon HTTP driver has no interactive transactions,
 * so `db.transaction()` works on local Postgres and throws on Neon. Use
 * `supportsTransactions(url)` or `db.batch` where that matters.
 */
export function createDb<TSchema extends Record<string, unknown>>(
	options: CreateDbOptions<TSchema>,
): NodePgDatabase<TSchema> {
	const { url, schema, driver = "auto", poolMax } = options;
	const refused = serverlessDriverError({
		databaseUrl: url,
		isLambda: isLambdaRuntime(process.env),
	});
	if (refused) throw new Error(refused);

	const kind = driver === "auto" ? driverFor(url) : driver;
	if (kind === "node-postgres" && isLambdaRuntime(process.env)) {
		throw new Error(
			'driver: "node-postgres" would open a TCP connection pool per concurrent Lambda invocation. ' +
				"Use the default driver there.",
		);
	}
	const db =
		kind === "neon-http"
			? drizzleNeon({ client: neon(url), schema })
			: drizzlePg({ client: poolFor(url, poolMax), schema });
	return db as unknown as NodePgDatabase<TSchema>;
}

/** False for the Neon HTTP driver. */
export function supportsTransactions(url: string): boolean {
	return driverFor(url) === "node-postgres";
}
