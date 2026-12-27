/** Billing has no secret key, so it can't do what was asked. */
export class BillingNotConfiguredError extends Error {
	override name = "BillingNotConfiguredError";
	constructor(message = "Billing is not configured.") {
		super(message);
	}
}

/** The price asked for is not one of the configured plans'. */
export class UnknownPriceError extends Error {
	override name = "UnknownPriceError";
	constructor() {
		super("That price isn't offered.");
	}
}

/** Seats must be a whole number of at least one: Stripe would sell zero for nothing. */
export class InvalidQuantityError extends Error {
	override name = "InvalidQuantityError";
	constructor() {
		super("The quantity must be a whole number of at least 1.");
	}
}

/** Checkout would have started a second subscription. Send the person to the portal. */
export class AlreadySubscribedError extends Error {
	override name = "AlreadySubscribedError";
	constructor() {
		super("You already have a subscription. Manage it from billing instead.");
	}
}

/** There is no Stripe customer yet, so there is nothing to manage. */
export class NoCustomerError extends Error {
	override name = "NoCustomerError";
	constructor() {
		super("There is no subscription to manage yet.");
	}
}

/** Stripe answers this for an object that this key's account and mode does not have. */
export function isMissing(err: unknown): boolean {
	return (err as { code?: unknown } | null)?.code === "resource_missing";
}
