import { and, count, eq, gte } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { supportRequest } from "../schema";

export type SupportRow = {
	name: string;
	email: string;
	category: string;
	message: string;
	ipHash: string;
};

export type SupportStore = {
	insert(row: SupportRow): Promise<string>;
	count(by: { ipHash: string } | { email: string }, since: Date): Promise<number>;
	delete(id: string): Promise<void>;
};

// biome-ignore lint/suspicious/noExplicitAny: any Drizzle Postgres driver and schema.
export function drizzleSupportStore(db: PgDatabase<PgQueryResultHKT, any, any>): SupportStore {
	return {
		async insert(row) {
			const [inserted] = await db
				.insert(supportRequest)
				.values(row)
				.returning({ id: supportRequest.id });
			return (inserted as { id: string }).id;
		},
		async count(by, since) {
			const [result] = await db
				.select({ n: count() })
				.from(supportRequest)
				.where(
					and(
						"ipHash" in by
							? eq(supportRequest.ipHash, by.ipHash)
							: eq(supportRequest.email, by.email),
						gte(supportRequest.createdAt, since),
					),
				);
			return result?.n ?? 0;
		},
		async delete(id) {
			await db.delete(supportRequest).where(eq(supportRequest.id, id));
		},
	};
}
