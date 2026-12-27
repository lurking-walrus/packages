import { eq, inArray } from "drizzle-orm";
import type Stripe from "stripe";
import type { Context } from "./context";
import { findCustomerId, requireOwnerId } from "./customer";
import { BillingNotConfiguredError, isMissing } from "./errors";
import { ENDED_STATUSES } from "./subscription";

export type DeletionOptions = {
	findOrphans: boolean;
	/** Whether a customer with the owner's id but no app name is this app's. */
	ownsUntagged: boolean;
	logger: Pick<Console, "warn">;
};

/**
 * Before an owner is deleted: delete their Stripe customers, which cancels every
 * subscription at once, so nobody is billed for an account that is gone. Throws if that
 * can't be done, so the caller keeps the account. Safe to run again.
 */
export async function deleteCustomer(
	ctx: Context,
	ownerId: string,
	options: DeletionOptions,
): Promise<void> {
	requireOwnerId(ownerId);
	const { customer, subscription } = ctx.tables;
	const subs = await ctx.db
		.select({ customerId: subscription.stripeCustomerId, status: subscription.status })
		.from(subscription)
		.where(eq(subscription.userId, ownerId));

	if (!ctx.stripe) {
		// With no key nothing can be cancelled: refuse if something may still be charging.
		if (subs.some((s) => !ENDED_STATUSES.includes(s.status))) {
			throw new BillingNotConfiguredError(
				"A subscription is still running and billing is not configured, so it can't be cancelled.",
			);
		}
		return;
	}
	const stripe = ctx.stripe;

	const ids = new Set(subs.map((s) => s.customerId));
	const current = await findCustomerId(ctx, ownerId);
	if (current) ids.add(current);
	if (options.findOrphans) {
		for (const id of await findOrphans(ctx, stripe, ownerId, options)) ids.add(id);
	}

	for (const id of ids) {
		try {
			await stripe.customers.del(id);
		} catch (err) {
			if (!isMissing(err)) throw err;
			// Already deleted is done. Never heard of it is the wrong key, unless nothing is owed.
			const running = subs.some((s) => s.customerId === id && !ENDED_STATUSES.includes(s.status));
			if (running && !(await isKnown(stripe, id))) {
				throw new Error(
					"A subscription is still running for a customer this Stripe account doesn't have, so it can't be cancelled.",
				);
			}
		}
	}
	// Stripe no longer has them; drop the rows in case the caller's own deletion fails. The
	// customer goes first: a webhook still running writes only while that row is there.
	await ctx.db.delete(customer).where(eq(customer.userId, ownerId));
	await ctx.db.delete(subscription).where(eq(subscription.userId, ownerId));
}

/** Stripe still answers for a deleted customer, but not for another account's. */
async function isKnown(stripe: Stripe, id: string): Promise<boolean> {
	try {
		await stripe.customers.retrieve(id);
		return true;
	} catch (err) {
		if (isMissing(err)) return false;
		throw err;
	}
}

/**
 * Customers of this owner whose id was lost. Deleting one can't be undone, and Stripe's search
 * ignores case and covers every app on the account, so each result is checked again here.
 */
async function findOrphans(
	ctx: Context,
	stripe: Stripe,
	ownerId: string,
	options: DeletionOptions,
): Promise<string[]> {
	const { customer } = ctx.tables;
	const found: string[] = [];
	const query = `metadata["userId"]:${JSON.stringify(ownerId)}`;
	for await (const c of stripe.customers.search({ query })) {
		if (c.metadata?.userId !== ownerId) continue;
		if (c.metadata.app === ctx.app || (!c.metadata.app && options.ownsUntagged)) found.push(c.id);
		else if (!c.metadata.app) {
			options.logger.warn(
				`billing: ${c.id} carries a deleted owner's id but no app name, so it was left; check it for a subscription`,
			);
		}
	}
	if (!found.length) return found;
	const linked = await ctx.db
		.select({ id: customer.stripeCustomerId, ownerId: customer.userId })
		.from(customer)
		.where(inArray(customer.stripeCustomerId, found));
	const others = new Set(linked.filter((l) => l.ownerId !== ownerId).map((l) => l.id));
	return found.filter((id) => !others.has(id));
}
