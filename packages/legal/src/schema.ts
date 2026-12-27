/**
 * Optional history of accepted terms versions. The `user` table holds only the latest one;
 * this keeps each acceptance. The app exports the table from its own schema and generates
 * the migration.
 */
import { type AnyPgColumn, pgTable, primaryKey, text, timestamp } from "drizzle-orm/pg-core";

export function legalAcceptanceTable(userId: () => AnyPgColumn) {
	return pgTable(
		"legal_acceptance",
		{
			userId: text("user_id").notNull().references(userId, { onDelete: "cascade" }),
			version: text("version").notNull(),
			acceptedAt: timestamp("accepted_at").notNull(),
		},
		(table) => [primaryKey({ columns: [table.userId, table.version] })],
	);
}

export type LegalAcceptanceTable = ReturnType<typeof legalAcceptanceTable>;
