/** The two things the package remembers: who not to email, and what has been sent. */
import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { normalizeAddress } from "./headers";
import { emailSend, emailSuppression } from "./schema";

export type SuppressionReason = "bounce" | "complaint" | "unsubscribe" | "manual";

export type Suppression = {
	email: string;
	/** The list opted out of. Empty for everything that isn't tied to one list. */
	list: string;
	reason: SuppressionReason;
};

export type SuppressionStore = {
	find(email: string): Promise<Suppression[]>;
	add(entry: { email: string; reason: SuppressionReason; list?: string }): Promise<void>;
	remove(email: string, filter?: { list?: string; reason?: SuppressionReason }): Promise<void>;
};

/**
 * A bounce or a manual block stops all mail. A complaint stops everything a person can opt out
 * of, but not account mail they asked for, such as a password reset. An unsubscribe stops
 * its list.
 */
export function suppressionFor(
	entries: Suppression[],
	list: string | undefined,
): SuppressionReason | undefined {
	return entries.find((e) => {
		if (e.reason === "bounce" || e.reason === "manual") return true;
		if (list === undefined) return false;
		return e.reason === "complaint" || e.list === list || e.list === "";
	})?.reason;
}

/**
 * Remembers each send by idempotency key. `claim` must be atomic: of two callers with one
 * key, only one gets true.
 */
export type SendLedger = {
	claim(key: string): Promise<boolean>;
	markSent(key: string, messageId?: string): Promise<void>;
	/** Called only when the message certainly did not leave. */
	release(key: string): Promise<void>;
};

/** The ledger stores this, so neither the caller's key nor the recipient is readable. */
export function ledgerKey(idempotencyKey: string, recipient: string): string {
	return createHash("sha256")
		.update(JSON.stringify([idempotencyKey, normalizeAddress(recipient)]))
		.digest("hex");
}

// biome-ignore lint/suspicious/noExplicitAny: any Drizzle Postgres driver and schema.
type Db = PgDatabase<PgQueryResultHKT, any, any>;

export function drizzleSuppressionStore(db: Db): SuppressionStore {
	return {
		async find(email) {
			const rows = await db
				.select()
				.from(emailSuppression)
				.where(eq(emailSuppression.email, normalizeAddress(email)));
			return rows.map((r) => ({
				email: r.email,
				list: r.list,
				reason: r.reason as SuppressionReason,
			}));
		},
		async add({ email, reason, list = "" }) {
			await db
				.insert(emailSuppression)
				.values({ email: normalizeAddress(email), list, reason })
				.onConflictDoNothing();
		},
		async remove(email, filter = {}) {
			await db
				.delete(emailSuppression)
				.where(
					and(
						eq(emailSuppression.email, normalizeAddress(email)),
						filter.list === undefined ? undefined : eq(emailSuppression.list, filter.list),
						filter.reason === undefined ? undefined : eq(emailSuppression.reason, filter.reason),
					),
				);
		},
	};
}

/** Single statements only, so it works on drivers without transactions. */
export function drizzleSendLedger(db: Db): SendLedger {
	return {
		async claim(key) {
			const rows = await db
				.insert(emailSend)
				.values({ key, status: "sending" })
				.onConflictDoNothing()
				.returning({ key: emailSend.key });
			return rows.length > 0;
		},
		async markSent(key, messageId) {
			await db
				.update(emailSend)
				.set({ status: "sent", messageId: messageId ?? null })
				.where(eq(emailSend.key, key));
		},
		async release(key) {
			await db.delete(emailSend).where(eq(emailSend.key, key));
		},
	};
}
