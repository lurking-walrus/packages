/**
 * Records acceptance on the `user` row `@kornorg/auth` checks, and in the history table if
 * the app has one. Server only: the time recorded is the server's, never the browser's.
 */
import { asc, eq } from "drizzle-orm";
import type { AnyPgColumn, PgDatabase, PgTable } from "drizzle-orm/pg-core";
import type { LegalAcceptanceTable } from "./schema";
import { needsTermsAcceptance, type TermsAcceptance, termsAcceptance } from "./terms";

export type TermsUserTable = PgTable & {
	id: AnyPgColumn;
	legalAcceptedVersion: AnyPgColumn;
	legalAcceptedAt: AnyPgColumn;
};

export type TermsStoreOptions = {
	// biome-ignore lint/suspicious/noExplicitAny: any Postgres driver and schema.
	db: PgDatabase<any, any, any>;
	users: TermsUserTable;
	/** The app's current version, the same string it gives `createAuth({ legalVersion })`. */
	version: string;
	history?: LegalAcceptanceTable;
};

export class StaleTermsVersionError extends Error {
	constructor() {
		super("The terms changed after this page was loaded.");
		this.name = "StaleTermsVersionError";
	}
}

export function createTermsStore({ db, users, version, history }: TermsStoreOptions) {
	async function current(userId: string) {
		const [row] = await db
			.select({ version: users.legalAcceptedVersion, at: users.legalAcceptedAt })
			.from(users as PgTable)
			.where(eq(users.id, userId));
		if (!row) throw new Error("No such user.");
		return row as { version: string | null; at: Date | null };
	}

	async function remember(userId: string, acceptedVersion: string, acceptedAt: Date) {
		if (!history) return;
		await db
			.insert(history)
			.values({ userId, version: acceptedVersion, acceptedAt })
			.onConflictDoNothing();
	}

	return {
		async needsAcceptance(userId: string): Promise<boolean> {
			const row = await current(userId);
			return needsTermsAcceptance({ legalAcceptedVersion: row.version }, version);
		},

		/**
		 * `userId` comes from the session, never from the request body. `shownVersion` is the
		 * version the person was shown; a stale one is refused. Accepting twice keeps the
		 * first time.
		 */
		async accept(userId: string, shownVersion: string): Promise<TermsAcceptance> {
			if (shownVersion !== version) throw new StaleTermsVersionError();
			const row = await current(userId);
			// Keep what the row is about to lose, including the sign-up acceptance.
			if (row.version && row.at) await remember(userId, row.version, row.at);
			if (row.version === version && row.at) return termsAcceptance(version, row.at);
			const record = termsAcceptance(version);
			await remember(userId, version, record.legalAcceptedAt);
			await db
				.update(users as PgTable)
				.set(record)
				.where(eq(users.id, userId));
			return record;
		},

		/** Everything on record for one person, oldest first; for a data export. */
		async history(userId: string) {
			if (!history) return [];
			return db
				.select({ version: history.version, acceptedAt: history.acceptedAt })
				.from(history)
				.where(eq(history.userId, userId))
				.orderBy(asc(history.acceptedAt));
		},
	};
}
