/**
 * The billing tables, for the app to define in its own Drizzle schema:
 *
 *   // src/db/schema.ts
 *   import { billingTables } from "@kornorg/billing/schema";
 *   export const { customer, subscription, stripeEvent } = billingTables({
 *     owner: () => user.id,
 *   });
 *
 * `customer` and `subscription` keep the table and column names of the template's copied
 * code, so an app that ran those migrations only adds the new columns and `stripe_event`.
 * The app's own `drizzle-kit generate` writes the migration.
 */
import {
	type AnyPgColumn,
	bigint,
	boolean,
	integer,
	jsonb,
	pgTable,
	text,
	timestamp,
	uuid,
} from "drizzle-orm/pg-core";

export type BillingTablesOptions = {
	/**
	 * The row that pays, e.g. `() => user.id` or `() => company.id`. Deleting that row
	 * deletes its billing rows.
	 */
	owner: () => AnyPgColumn;
	/** Column that holds the payer's id. Default `user_id`. */
	ownerColumn?: string;
	/** The type of the payer's id. Default `text` (better-auth's). */
	ownerType?: "text" | "uuid";
};

export function billingTables(options: BillingTablesOptions) {
	const ownerColumn = options.ownerColumn ?? "user_id";
	const ownerId = () =>
		options.ownerType === "uuid"
			? (uuid(ownerColumn) as unknown as ReturnType<typeof text<string, [string, ...string[]]>>)
			: text(ownerColumn);
	const createdAt = () =>
		timestamp("created_at")
			.$defaultFn(() => new Date())
			.notNull();

	const customer = pgTable("customer", {
		// The property stays `userId`, as in the copied code, whatever the column is called.
		userId: ownerId().primaryKey().references(options.owner, { onDelete: "cascade" }),
		stripeCustomerId: text("stripe_customer_id").notNull().unique(),
		createdAt: createdAt(),
	});

	const subscription = pgTable("subscription", {
		/** Stripe's `sub_…` id. */
		id: text("id").primaryKey(),
		userId: ownerId().notNull().references(options.owner, { onDelete: "cascade" }),
		stripeCustomerId: text("stripe_customer_id").notNull(),
		/** Stripe's status, or `paused` while collection is paused. */
		status: text("status").notNull(),
		priceId: text("price_id"),
		quantity: integer("quantity"),
		currentPeriodEnd: timestamp("current_period_end"),
		cancelAtPeriodEnd: boolean("cancel_at_period_end").default(false).notNull(),
		/** The row's status and price before the last write, read atomically by that write. */
		statusBefore: text("status_before"),
		priceIdBefore: text("price_id_before"),
		/** Database clock (microseconds) when Stripe was read. An older read never wins. */
		syncedAtUs: bigint("synced_at_us", { mode: "number" }).default(0).notNull(),
		createdAt: createdAt(),
		updatedAt: timestamp("updated_at")
			.$defaultFn(() => new Date())
			.notNull(),
	});

	/** One row per Stripe event handled, so each is handled once. Holds no personal data. */
	const stripeEvent = pgTable("stripe_event", {
		id: text("id").primaryKey(),
		type: text("type").notNull(),
		claimToken: text("claim_token"),
		claimedAt: timestamp("claimed_at", { withTimezone: true }),
		processedAt: timestamp("processed_at", { withTimezone: true }),
		attempts: integer("attempts").default(1).notNull(),
		/** What the subscription was before this event, kept for a retry's hooks. */
		context: jsonb("context").$type<{ status: string | null; priceId: string | null }>(),
		receivedAt: timestamp("received_at", { withTimezone: true }).defaultNow().notNull(),
	});

	return { customer, subscription, stripeEvent };
}

export type BillingTables = ReturnType<typeof billingTables>;
