import type Stripe from "stripe";
import { type Context, requireStripe } from "./context";
import { type BillingOwner, findCustomerId, getOrCreateCustomer } from "./customer";
import {
	AlreadySubscribedError,
	InvalidQuantityError,
	NoCustomerError,
	UnknownPriceError,
} from "./errors";

export type CheckoutInput = {
	owner: BillingOwner;
	/**
	 * Must be one of the configured plans' prices, and not retired, so it is safe to take from
	 * a client.
	 */
	priceId: string;
	/** Build both from the app's own address, never from the request: Stripe redirects to them. */
	successUrl: string;
	cancelUrl: string;
	/** Seats, a whole number of at least 1. Default 1. */
	quantity?: number;
	/**
	 * Anything else Checkout takes (tax, discounts, a trial). `mode`, `customer`,
	 * `line_items` and the owner's id in the metadata are the package's. What you set here
	 * wins over the package's defaults for `allow_promotion_codes` and
	 * `payment_method_collection`.
	 */
	params?: Omit<Stripe.Checkout.SessionCreateParams, "mode" | "customer" | "line_items">;
};

/** Not yet paid for, or over: none of these stops a new checkout. */
const REPLACEABLE = new Set(["canceled", "incomplete", "incomplete_expired"]);

export async function createCheckoutSession(
	ctx: Context,
	input: CheckoutInput,
	options: { prices: ReadonlySet<string>; allowMultipleSubscriptions: boolean },
): Promise<{ id: string; url: string }> {
	const stripe = requireStripe(ctx);
	if (!options.prices.has(input.priceId)) throw new UnknownPriceError();
	const quantity = input.quantity ?? 1;
	if (!Number.isSafeInteger(quantity) || quantity < 1) throw new InvalidQuantityError();
	const customerId = await getOrCreateCustomer(ctx, input.owner);
	const single = !options.allowMultipleSubscriptions;
	if (single) await refuseIfSubscribed(stripe, customerId);

	const session = await stripe.checkout.sessions.create({
		client_reference_id: input.owner.id,
		...input.params,
		...defaults(input.params),
		mode: "subscription",
		customer: customerId,
		line_items: [{ price: input.priceId, quantity }],
		success_url: input.successUrl,
		cancel_url: input.cancelUrl,
		subscription_data: {
			...input.params?.subscription_data,
			metadata: {
				...input.params?.subscription_data?.metadata,
				userId: input.owner.id,
				app: ctx.app,
			},
		},
	});
	const kept = single ? await keepOneOpen(stripe, customerId, session) : session;
	if (!kept.url) throw new Error("Stripe did not return a checkout URL.");
	return { id: kept.id, url: kept.url };
}

/**
 * Every checkout takes a promotion code and asks for no card when nothing is due, so a live
 * one can be tried for nothing. Stripe refuses `allow_promotion_codes` beside `discounts`, and
 * a free trial keeps Stripe's own default, which asks for a card for when the trial ends.
 */
function defaults(
	params: CheckoutInput["params"],
): Pick<
	Stripe.Checkout.SessionCreateParams,
	"allow_promotion_codes" | "payment_method_collection"
> {
	const data = params?.subscription_data;
	const trial = data?.trial_period_days !== undefined || data?.trial_end !== undefined;
	return {
		allow_promotion_codes:
			params?.allow_promotion_codes ?? (params?.discounts === undefined ? true : undefined),
		payment_method_collection:
			params?.payment_method_collection ?? (trial ? undefined : "if_required"),
	};
}

/** Asked of Stripe, not the database: a paid checkout may not have reached the webhook. */
async function refuseIfSubscribed(stripe: Stripe, customerId: string): Promise<void> {
	const subs = await stripe.subscriptions.list({
		customer: customerId,
		status: "all",
		limit: 100,
	});
	if (subs.data.some((s) => !REPLACEABLE.has(s.status))) throw new AlreadySubscribedError();
}

/**
 * One open checkout per customer, so two tabs can't pay for two subscriptions. Looking after
 * creating means that of two made at once, at least the later sees both; each keeps the same
 * one, the newest, so a caller may be given the other's.
 */
async function keepOneOpen(
	stripe: Stripe,
	customerId: string,
	mine: Stripe.Checkout.Session,
): Promise<Stripe.Checkout.Session> {
	let newest = mine;
	try {
		const listed = await stripe.checkout.sessions.list({
			customer: customerId,
			status: "open",
			limit: 100,
		});
		const open = listed.data.filter((s) => s.mode === "subscription" && s.id !== mine.id);
		newest = [mine, ...open].reduce((a, b) =>
			b.created > a.created || (b.created === a.created && b.id > a.id) ? b : a,
		);
		for (const s of [mine, ...open]) if (s.id !== newest.id) await close(stripe, s.id);
		// One of them may have been paid since the first look.
		await refuseIfSubscribed(stripe, customerId);
		return newest;
	} catch (err) {
		for (const id of new Set([mine.id, newest.id])) await close(stripe, id).catch(() => {});
		throw err;
	}
}

/** Expire a checkout; one that is already expired or paid is closed too. */
async function close(stripe: Stripe, id: string): Promise<void> {
	try {
		await stripe.checkout.sessions.expire(id);
	} catch (err) {
		const now = await stripe.checkout.sessions.retrieve(id);
		if (now.status === "open") throw err;
	}
}

export type PortalInput = {
	ownerId: string;
	returnUrl: string;
	params?: Omit<Stripe.BillingPortal.SessionCreateParams, "customer" | "return_url">;
};

export async function createPortalSession(
	ctx: Context,
	input: PortalInput,
): Promise<{ url: string }> {
	const stripe = requireStripe(ctx);
	const customerId = await findCustomerId(ctx, input.ownerId);
	if (!customerId) throw new NoCustomerError();
	const session = await stripe.billingPortal.sessions.create({
		...input.params,
		customer: customerId,
		return_url: input.returnUrl,
	});
	return { url: session.url };
}
