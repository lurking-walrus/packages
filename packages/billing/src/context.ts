import type { PgDatabase } from "drizzle-orm/pg-core";
import type Stripe from "stripe";
import { BillingNotConfiguredError } from "./errors";
import type { BillingTables } from "./schema";

// Any Drizzle Postgres driver: neon-http, node-postgres, PGlite. Only single statements are
// used, so no driver needs interactive transactions.
// biome-ignore lint/suspicious/noExplicitAny: the query-result type of whichever driver.
export type BillingDatabase = PgDatabase<any, any>;

export type Context = {
	db: BillingDatabase;
	tables: BillingTables;
	stripe: Stripe | null;
	/** Written on the app's Stripe customers, so apps sharing an account can tell them apart. */
	app: string;
};

export function requireStripe(ctx: Context): Stripe {
	if (!ctx.stripe) throw new BillingNotConfiguredError();
	return ctx.stripe;
}
