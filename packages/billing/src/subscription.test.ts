import type Stripe from "stripe";
import { describe, expect, it } from "vitest";
import { mapSubscription } from "./subscription";

/** Only what `mapSubscription` reads: the period can be on the subscription, the items or both. */
const periods = (own: number | undefined, ...items: (number | undefined)[]) =>
	({
		id: "sub_1",
		customer: "cus_1",
		status: "active",
		current_period_end: own,
		items: { data: items.map((end) => ({ current_period_end: end })) },
	}) as unknown as Stripe.Subscription;

describe("mapSubscription's period end", () => {
	it("is the subscription's own when no item has one, as in old API versions", () => {
		expect(mapSubscription(periods(1_900_000_000, undefined)).currentPeriodEnd).toEqual(
			new Date(1_900_000_000_000),
		);
	});

	it("is the latest of the items' when they have one, not the subscription's own", () => {
		// The subscription's own is the latest of all, so reading it would show here.
		const sub = periods(2_100_000_000, 1_900_000_000, 2_000_000_000, undefined);
		expect(mapSubscription(sub).currentPeriodEnd).toEqual(new Date(2_000_000_000_000));
	});
});
