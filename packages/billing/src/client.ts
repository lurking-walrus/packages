import Stripe from "stripe";

/**
 * The Stripe API version every request from this package is made with. Changing it is a
 * release, noted in the CHANGELOG. The webhook endpoint has its own version, set in Stripe;
 * the handler re-reads subscriptions with this one, so the two need not match.
 */
export const STRIPE_API_VERSION = "2026-11-18.endive";

export function createStripeClient(secretKey: string): Stripe {
	return new Stripe(secretKey, {
		// The SDK types only its own newest literal; a newer SDK must not move the version.
		apiVersion: STRIPE_API_VERSION as NonNullable<
			ConstructorParameters<typeof Stripe>[1]
		>["apiVersion"],
		maxNetworkRetries: 2,
	});
}
