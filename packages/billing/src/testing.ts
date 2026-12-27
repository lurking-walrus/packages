/**
 * Test kit: an in-memory Stripe, events shaped as Stripe sends them, and one check that an
 * app wired billing up. Nothing here reaches the network or needs a key. Signatures are made
 * and verified by the real Stripe library.
 *
 *   const fake = createFakeStripe();
 *   const billing = createBilling({ db, tables, stripe: fake.stripe, webhookSecret: fake.webhookSecret, plans });
 */
import assert from "node:assert/strict";
import Stripe from "stripe";
import type { Billing } from "./billing";
import { STRIPE_API_VERSION } from "./client";

type Json = Record<string, unknown>;

export type FakeCustomer = {
	id: string;
	email?: string;
	name?: string;
	metadata: Record<string, string>;
	deleted?: boolean;
};

export type FakeCheckoutSession = {
	id: string;
	object: "checkout.session";
	mode: string;
	status: "open" | "complete" | "expired";
	customer: string;
	subscription: string | null;
	url: string;
	created: number;
	params: Json;
};

const DAY = 24 * 60 * 60;

function missing(id: string): Error {
	return Object.assign(new Error(`No such object: ${id}`), { code: "resource_missing" });
}

export function createFakeStripe() {
	const webhookSecret = "whsec_test_fake";
	// Only for its webhook signing and verifying, which are local.
	const real = new Stripe("sk_test_fake_not_a_key");
	const customers = new Map<string, FakeCustomer>();
	const subscriptions = new Map<string, Stripe.Subscription>();
	const sessions = new Map<string, FakeCheckoutSession>();
	/** What the first request with a key got: a customer, or a 5xx, which Stripe replays too. */
	const idempotency = new Map<string, string | Error>();
	const failures = new Map<string, Error[]>();
	const calls: string[] = [];
	let n = 0;
	const next = (prefix: string) => `${prefix}_fake${++n}`;

	/** Record a call, and throw if a test asked it to fail. */
	async function call(name: string): Promise<void> {
		calls.push(name);
		const err = failures.get(name)?.shift();
		if (err) throw err;
	}

	function subscribe(
		customerId: string,
		options: {
			priceId?: string;
			status?: Stripe.Subscription.Status;
			quantity?: number;
			periodEnd?: number;
			metadata?: Record<string, string>;
		} = {},
	): Stripe.Subscription {
		const sub = {
			id: next("sub"),
			object: "subscription",
			customer: customerId,
			status: options.status ?? "active",
			cancel_at_period_end: false,
			cancel_at: null,
			pause_collection: null,
			metadata: options.metadata ?? {},
			items: {
				object: "list",
				data: [
					{
						id: next("si"),
						price: { id: options.priceId ?? "price_test" },
						quantity: options.quantity ?? 1,
						current_period_end: options.periodEnd ?? Math.floor(Date.now() / 1000) + 30 * DAY,
					},
				],
			},
		} as unknown as Stripe.Subscription;
		subscriptions.set(sub.id, sub);
		return structuredClone(sub);
	}

	/** Change the stored subscription, as something happening in Stripe would. */
	function setSubscription(id: string, patch: Partial<Stripe.Subscription>): Stripe.Subscription {
		const sub = subscriptions.get(id);
		if (!sub) throw missing(id);
		Object.assign(sub, patch);
		return structuredClone(sub);
	}

	const stripe = {
		webhooks: real.webhooks,
		customers: {
			async create(params: Json, options?: { idempotencyKey?: string }) {
				const key = options?.idempotencyKey;
				const replay = key ? idempotency.get(key) : undefined;
				if (replay instanceof Error) throw replay;
				try {
					await call("customers.create");
				} catch (err) {
					const status = (err as { statusCode?: number }).statusCode ?? 0;
					if (key && status >= 500) idempotency.set(key, err as Error);
					throw err;
				}
				if (replay) return { ...customers.get(replay), deleted: undefined };
				const customer = { ...params, id: next("cus") } as FakeCustomer;
				customers.set(customer.id, customer);
				if (key) idempotency.set(key, customer.id);
				return structuredClone(customer);
			},
			async retrieve(id: string) {
				await call("customers.retrieve");
				const c = customers.get(id);
				if (!c) throw missing(id);
				return c.deleted ? { id, deleted: true } : structuredClone(c);
			},
			async del(id: string) {
				await call("customers.del");
				const c = customers.get(id);
				if (!c || c.deleted) throw missing(id);
				c.deleted = true;
				for (const sub of subscriptions.values()) {
					if (sub.customer === id) sub.status = "canceled";
				}
				return { id, deleted: true };
			},
			search({ query }: { query: string }) {
				const match = /^metadata\["userId"\]:(".*")$/.exec(query);
				const userId = match?.[1] ? (JSON.parse(match[1]) as string) : undefined;
				return (async function* () {
					await call("customers.search");
					for (const c of customers.values()) {
						// As in Stripe, the match ignores case.
						const same = c.metadata?.userId?.toLowerCase() === userId?.toLowerCase();
						if (!c.deleted && userId !== undefined && same) yield structuredClone(c);
					}
				})();
			},
		},
		subscriptions: {
			async retrieve(id: string) {
				await call("subscriptions.retrieve");
				const sub = subscriptions.get(id);
				if (!sub) throw missing(id);
				return structuredClone(sub);
			},
			async list({ customer }: { customer: string }) {
				await call("subscriptions.list");
				const data = [...subscriptions.values()].filter((s) => s.customer === customer);
				return { data: structuredClone(data), has_more: false };
			},
		},
		checkout: {
			sessions: {
				async create(params: Json) {
					await call("checkout.sessions.create");
					const id = next("cs");
					const session: FakeCheckoutSession = {
						id,
						object: "checkout.session",
						mode: params.mode as string,
						status: "open",
						customer: params.customer as string,
						subscription: null,
						url: `https://checkout.test/${id}`,
						created: Math.floor(Date.now() / 1000),
						params,
					};
					sessions.set(id, session);
					return structuredClone(session);
				},
				async list({ customer }: { customer: string }) {
					await call("checkout.sessions.list");
					const data = [...sessions.values()].filter(
						(s) => s.customer === customer && s.status === "open",
					);
					return { data: structuredClone(data) };
				},
				async expire(id: string) {
					await call("checkout.sessions.expire");
					const s = sessions.get(id);
					if (!s) throw missing(id);
					if (s.status !== "open") throw new Error(`That checkout is ${s.status}.`);
					s.status = "expired";
					return structuredClone(s);
				},
				async retrieve(id: string) {
					await call("checkout.sessions.retrieve");
					const s = sessions.get(id);
					if (!s) throw missing(id);
					return structuredClone(s);
				},
			},
		},
		billingPortal: {
			sessions: {
				async create({ customer }: { customer: string }) {
					await call("billingPortal.sessions.create");
					return { url: `https://portal.test/${customer}` };
				},
			},
		},
	};

	/** An event as Stripe would send it. */
	function event(type: Stripe.Event.Type, object: unknown): Stripe.Event {
		return {
			id: next("evt"),
			object: "event",
			api_version: STRIPE_API_VERSION,
			created: Math.floor(Date.now() / 1000),
			livemode: false,
			type,
			data: { object: structuredClone(object) },
		} as unknown as Stripe.Event;
	}

	const events = {
		subscription: (
			change: "created" | "updated" | "deleted" | "paused" | "resumed",
			sub: Stripe.Subscription,
		) => event(`customer.subscription.${change}`, sub),
		invoice: (change: "paid" | "payment_failed", sub: Stripe.Subscription) =>
			event(`invoice.${change}`, {
				id: next("in"),
				object: "invoice",
				customer: sub.customer,
				parent: { type: "subscription_details", subscription_details: { subscription: sub.id } },
			}),
		checkoutCompleted: (session: { id: string }) =>
			event("checkout.session.completed", sessions.get(session.id)),
		customerDeleted: (id: string) =>
			event("customer.deleted", { id, object: "customer", deleted: true }),
		of: event,
	};

	/** The signed request Stripe would POST to the webhook route. */
	function request(sent: Stripe.Event, options: { secret?: string } = {}): Request {
		const payload = JSON.stringify(sent);
		const header = real.webhooks.generateTestHeaderString({
			payload,
			secret: options.secret ?? webhookSecret,
		});
		return new Request("https://app.test/api/webhooks/stripe", {
			method: "POST",
			headers: { "stripe-signature": header },
			body: payload,
		});
	}

	return {
		stripe: stripe as unknown as Stripe,
		webhookSecret,
		customers,
		subscriptions,
		sessions,
		calls,
		subscribe,
		setSubscription,
		/** Pay for an open checkout: completes it and creates its subscription. */
		completeCheckout(sessionId: string): Stripe.Subscription {
			const session = sessions.get(sessionId);
			if (session?.status !== "open") throw new Error("That checkout isn't open.");
			const line = (session.params.line_items as { price: string; quantity: number }[])[0];
			const data = session.params.subscription_data as { metadata?: Record<string, string> };
			const sub = subscribe(session.customer, {
				priceId: line?.price,
				quantity: line?.quantity,
				metadata: data?.metadata,
			});
			session.status = "complete";
			session.subscription = sub.id;
			return sub;
		},
		/** Make the next call of e.g. `customers.del` fail. */
		failNext(name: string, err: Error = new Error(`Stripe is down (${name})`)) {
			failures.set(name, [...(failures.get(name) ?? []), err]);
		},
		events,
		request,
	};
}

export type FakeStripe = ReturnType<typeof createFakeStripe>;

export type BillingWiring = {
	fake: FakeStripe;
	/** The app's instance, built with `stripe: fake.stripe` and `fake.webhookSecret`. */
	billing: Billing;
	/** The id of a row that exists in the app's owner table (a test user). */
	ownerId: string;
	/** A price id in the app's `plans`. */
	priceId: string;
	/** The app's own webhook route, e.g. its `POST` export. */
	webhook: (request: Request) => Promise<Response>;
	/** What the app really runs to delete an account, e.g. its `deleteAccountData`. */
	deleteAccount: (ownerId: string) => Promise<void>;
};

/**
 * Run in the app's tests, against its real route and deletion hook: throws unless a
 * checkout grants access once, a bad signature is refused, a late event can't undo a newer
 * one, and deleting the account cancels the subscription.
 */
export async function checkBillingWiring(wiring: BillingWiring): Promise<void> {
	const { fake, billing, ownerId, priceId, webhook } = wiring;
	const send = async (sent: Stripe.Event, secret?: string) =>
		webhook(fake.request(sent, { secret }));

	const checkout = await billing.createCheckoutSession({
		owner: { id: ownerId, email: "owner@example.test" },
		priceId,
		successUrl: "https://app.test/done",
		cancelUrl: "https://app.test/back",
	});
	const sub = fake.completeCheckout(checkout.id);
	const completed = fake.events.checkoutCompleted(checkout);

	const forged = await send(completed, "whsec_wrong");
	assert.equal(forged.status, 400, "the webhook route accepted a wrong signature");
	assert.equal((await billing.getEntitlement(ownerId)).active, false);

	assert.equal((await send(completed)).status, 200, "the webhook route failed a checkout event");
	assert.equal((await billing.getEntitlement(ownerId)).active, true, "checkout granted nothing");

	const again = await send(completed);
	assert.equal(again.status, 200);
	assert.equal(((await again.json()) as Json).outcome, "duplicate", "an event was handled twice");

	const late = fake.events.subscription("updated", sub);
	fake.setSubscription(sub.id, { status: "past_due" });
	await send(fake.events.invoice("payment_failed", sub));
	assert.equal((await billing.getEntitlement(ownerId)).status, "past_due");
	await send(late);
	assert.equal(
		(await billing.getEntitlement(ownerId)).status,
		"past_due",
		"a late event overwrote a newer state",
	);

	await wiring.deleteAccount(ownerId);
	const status = fake.subscriptions.get(sub.id)?.status;
	assert.equal(status, "canceled", "deleting the account left the subscription running");
	assert.equal((await billing.getEntitlement(ownerId)).active, false);
}
