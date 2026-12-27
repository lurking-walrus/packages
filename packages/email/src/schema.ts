/**
 * The package's tables. Re-export the ones you use from the app's Drizzle schema and generate
 * the migration in the app. `supportRequest` matches the table the template already has, so
 * an app that has it needs no migration for it.
 */
import { index, pgTable, primaryKey, text, timestamp } from "drizzle-orm/pg-core";

const createdAt = () =>
	timestamp("created_at")
		.$defaultFn(() => new Date())
		.notNull();

/** Addresses not to email. */
export const emailSuppression = pgTable(
	"email_suppression",
	{
		email: text("email").notNull(),
		list: text("list").notNull().default(""),
		reason: text("reason").notNull(),
		createdAt: createdAt(),
	},
	(table) => [primaryKey({ columns: [table.email, table.list, table.reason] })],
);

/** One row for each send that had an idempotency key. */
export const emailSend = pgTable(
	"email_send",
	{
		key: text("key").primaryKey(),
		status: text("status").notNull(),
		messageId: text("message_id"),
		createdAt: createdAt(),
	},
	(table) => [index("email_send_created_at_idx").on(table.createdAt)],
);

export const supportRequest = pgTable(
	"support_request",
	{
		id: text("id")
			.primaryKey()
			.$defaultFn(() => crypto.randomUUID()),
		name: text("name").notNull(),
		email: text("email").notNull(),
		category: text("category").notNull(),
		message: text("message").notNull(),
		ipHash: text("ip_hash").notNull(),
		createdAt: createdAt(),
	},
	(table) => [
		index("support_request_ip_hash_created_at_idx").on(table.ipHash, table.createdAt),
		index("support_request_email_created_at_idx").on(table.email, table.createdAt),
	],
);

export const emailTables = { emailSuppression, emailSend, supportRequest };
