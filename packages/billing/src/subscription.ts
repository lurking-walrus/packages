import type Stripe from "stripe";

export type SubscriptionSnapshot = {
	id: string;
	stripeCustomerId: string;
	status: string;
	priceId: string | null;
	quantity: number | null;
	currentPeriodEnd: Date | null;
	cancelAtPeriodEnd: boolean;
};

export function idOf(ref: string | { id: string } | null | undefined): string | null {
	if (!ref) return null;
	return typeof ref === "string" ? ref : ref.id;
}

/** A Stripe subscription as the `subscription` table stores it. */
export function mapSubscription(sub: Stripe.Subscription): SubscriptionSnapshot {
	const items = sub.items?.data ?? [];
	const item = items[0];
	// The period lives on the items in current API versions and on the subscription in old ones.
	const ends = items
		.map((i) => (i as { current_period_end?: number }).current_period_end)
		.filter((n): n is number => typeof n === "number");
	const legacy = (sub as unknown as { current_period_end?: number }).current_period_end;
	const end = ends.length ? Math.max(...ends) : (legacy ?? null);
	return {
		id: sub.id,
		stripeCustomerId: idOf(sub.customer) ?? "",
		// Paused collection keeps Stripe's status `active` while nothing is being paid.
		status: sub.pause_collection ? "paused" : sub.status,
		priceId: item?.price?.id ?? null,
		quantity: item?.quantity ?? null,
		currentPeriodEnd: end ? new Date(end * 1000) : null,
		cancelAtPeriodEnd: Boolean(sub.cancel_at_period_end || sub.cancel_at),
	};
}

/** Stripe statuses after which a subscription can never charge again. */
export const ENDED_STATUSES: readonly string[] = ["canceled", "incomplete_expired"];

/** The subscription an invoice belongs to. */
export function subscriptionIdOfInvoice(invoice: Stripe.Invoice): string | null {
	const legacy = (invoice as unknown as { subscription?: string | { id: string } | null })
		.subscription;
	return idOf(invoice.parent?.subscription_details?.subscription) ?? idOf(legacy);
}
