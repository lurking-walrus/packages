import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { type Context, requireStripe } from "./context";

export type BillingOwner = { id: string; email?: string | null; name?: string | null };

export async function findCustomerId(ctx: Context, ownerId: string): Promise<string | null> {
	const { customer } = ctx.tables;
	const [row] = await ctx.db
		.select({ id: customer.stripeCustomerId })
		.from(customer)
		.where(eq(customer.userId, ownerId))
		.limit(1);
	return row?.id ?? null;
}

/** An empty id would match, or be written to, rows and customers that are nobody's. */
export function requireOwnerId(ownerId: string): void {
	if (!ownerId) throw new Error("billing: an owner id is required.");
}

/** How many idempotency keys are tried before one is sent without any. */
const KEYS = 3;

/**
 * The owner's Stripe customer, created on first use. Requests made at the same time get one
 * customer: they send Stripe the same idempotency key, and the database keeps one row per
 * owner, whose customer every caller is given.
 */
export async function getOrCreateCustomer(ctx: Context, owner: BillingOwner): Promise<string> {
	requireOwnerId(owner.id);
	const existing = await findCustomerId(ctx, owner.id);
	if (existing) return existing;

	const created = await createCustomer(ctx, owner);
	await ctx.db
		.insert(ctx.tables.customer)
		.values({ userId: owner.id, stripeCustomerId: created })
		.onConflictDoNothing();
	const winner = await findCustomerId(ctx, owner.id);
	if (!winner) throw new Error("The Stripe customer could not be saved.");
	return winner;
}

async function createCustomer(ctx: Context, owner: BillingOwner): Promise<string> {
	const stripe = requireStripe(ctx);
	const params = {
		email: owner.email ?? undefined,
		name: owner.name ?? undefined,
		metadata: { userId: owner.id, app: ctx.app },
	};
	const hash = createHash("sha256").update(JSON.stringify(params)).digest("hex");
	// For a day Stripe answers a key with what it first answered, even a 5xx or a customer
	// deleted since. Those move on to the next key, the same one for everyone asking. A 5xx
	// that did create a customer leaves a spare one, with no subscription and our metadata.
	for (let n = 0; n < KEYS; n++) {
		try {
			// Stripe answers 409 while the same key is in flight; the client retries it.
			const created = await stripe.customers.create(params, {
				idempotencyKey: `billing-customer-${hash}-${n}`,
			});
			const live = await stripe.customers.retrieve(created.id);
			if (!live.deleted) return created.id;
		} catch (err) {
			const status = (err as { statusCode?: number } | null)?.statusCode ?? 0;
			if (status < 500 || n === KEYS - 1) throw err;
		}
	}
	return (await stripe.customers.create(params)).id;
}
