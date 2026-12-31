import { describe, expect, it, vi } from "vitest";
import { createBilling } from "./billing";
import { STRIPE_API_VERSION } from "./client";
import { AlreadySubscribedError, NoCustomerError, UnknownPriceError } from "./errors";
import { setup, tables, user } from "./test-fixtures/db";
import { checkBillingWiring } from "./testing";

const urls = { successUrl: "https://app.test/ok", cancelUrl: "https://app.test/no" };
const quiet = { error() {}, warn() {} };

class Blocked extends Error {}

describe("customers", () => {
	it("creates one customer for requests made at once", async () => {
		const { billing, fake, db } = await setup();
		const owner = { id: "u1", email: "a@example.test" };
		const ids = await Promise.all([1, 2, 3].map(() => billing.getOrCreateCustomer(owner)));
		expect(new Set(ids).size).toBe(1);
		expect(fake.customers.size).toBe(1);
		expect(await db.select().from(tables.customer)).toHaveLength(1);
	});

	it("does not reuse a deleted customer the idempotency key replays", async () => {
		const { billing, fake } = await setup();
		const first = await billing.getOrCreateCustomer({ id: "u1" });
		await fake.stripe.customers.del(first);
		await billing.processEvent(fake.events.customerDeleted(first));
		expect(await billing.getOrCreateCustomer({ id: "u1" })).not.toBe(first);
	});
});

describe("checkout and portal", () => {
	it("sells only configured prices", async () => {
		const { billing, fake } = await setup();
		await expect(
			billing.createCheckoutSession({ owner: { id: "u1" }, priceId: "price_other", ...urls }),
		).rejects.toThrow(UnknownPriceError);
		expect(fake.customers.size).toBe(0);
	});

	it("keeps one open checkout and refuses a second subscription", async () => {
		const { billing, fake } = await setup();
		const input = { owner: { id: "u1" }, priceId: "price_pro", ...urls };
		const first = await billing.createCheckoutSession(input);
		const second = await billing.createCheckoutSession({
			...input,
			params: { allow_promotion_codes: true },
		});
		expect(fake.sessions.get(first.id)?.status).toBe("expired");
		expect(fake.sessions.get(second.id)?.params).toMatchObject({
			mode: "subscription",
			allow_promotion_codes: true,
			client_reference_id: "u1",
			subscription_data: { metadata: { userId: "u1" } },
		});
		// Paid, webhook not yet arrived.
		fake.completeCheckout(second.id);
		await expect(billing.createCheckoutSession(input)).rejects.toThrow(AlreadySubscribedError);
	});

	type Params = Parameters<
		Awaited<ReturnType<typeof setup>>["billing"]["createCheckoutSession"]
	>[0]["params"];
	const sent = async (params?: Params) => {
		const { billing, fake } = await setup();
		const { id } = await billing.createCheckoutSession({
			owner: { id: "u1" },
			priceId: "price_pro",
			...urls,
			params,
		});
		return fake.sessions.get(id)?.params ?? {};
	};

	it("takes promotion codes and asks for no card when nothing is due", async () => {
		expect(await sent()).toMatchObject({
			allow_promotion_codes: true,
			payment_method_collection: "if_required",
		});
		expect(await sent({ subscription_data: { description: "Pro" } })).toMatchObject({
			payment_method_collection: "if_required",
		});
	});

	it("leaves promotion codes off a checkout with its own discount", async () => {
		const params = await sent({ discounts: [{ coupon: "half" }] });
		expect(params.allow_promotion_codes).toBeUndefined();
		expect(params.payment_method_collection).toBe("if_required");
	});

	it.each([{ trial_period_days: 14 }, { trial_end: 2_000_000_000 }])(
		"still asks for a card for a trial (%o)",
		async (trial) => {
			const params = await sent({ subscription_data: trial });
			expect(params.payment_method_collection).toBeUndefined();
			expect(params.allow_promotion_codes).toBe(true);
		},
	);

	it("lets the caller's params win", async () => {
		expect(
			await sent({ allow_promotion_codes: false, payment_method_collection: "always" }),
		).toMatchObject({ allow_promotion_codes: false, payment_method_collection: "always" });
		expect(
			await sent({
				subscription_data: { trial_period_days: 14 },
				payment_method_collection: "if_required",
			}),
		).toMatchObject({ payment_method_collection: "if_required" });
	});

	it("opens the portal only for a customer", async () => {
		const { billing } = await setup();
		const input = { ownerId: "u1", returnUrl: "https://app.test" };
		await expect(billing.createPortalSession(input)).rejects.toThrow(NoCustomerError);
		const id = await billing.getOrCreateCustomer({ id: "u1" });
		expect(await billing.createPortalSession(input)).toEqual({ url: `https://portal.test/${id}` });
	});

	it("pins the API version on its own client", async () => {
		const { createStripeClient } = await import("./client");
		const client = createStripeClient("sk_test_fake_not_a_key");
		expect(client.getApiField("version")).toBe(STRIPE_API_VERSION);
	});
});

describe("getEntitlement", () => {
	it("reports the plan, and nothing for a stranger", async () => {
		const { billing, subscribed } = await setup();
		await subscribed("u1", "price_pro_old");
		expect(await billing.getEntitlement("u1")).toMatchObject({
			active: true,
			plan: "pro",
			quantity: 1,
		});
		expect(await billing.getEntitlement("u2")).toMatchObject({ active: false, plan: null });
	});

	it("treats paused collection as unpaid and honours the statuses setting", async () => {
		const { billing, fake, subscribed } = await setup({ entitledStatuses: ["active"] });
		const { sub } = await subscribed();
		fake.setSubscription(sub.id, { pause_collection: { behavior: "void", resumes_at: null } });
		await billing.processEvent(fake.events.subscription("updated", sub));
		expect(await billing.getEntitlement("u1")).toMatchObject({ active: false, status: "paused" });
	});

	it("stops believing an active row long after its period", async () => {
		const { billing, subscribed } = await setup();
		await subscribed();
		const later = new Date(Date.now() + 40 * 86_400_000);
		expect((await billing.getEntitlement("u1", later)).active).toBe(false);
	});
});

describe("account deletion", () => {
	it("cancels, then runs the app's cleanup", async () => {
		const { billing, fake, subscribed, rows } = await setup();
		const { sub } = await subscribed();
		const then = vi.fn(async () => {
			expect(fake.subscriptions.get(sub.id)?.status).toBe("canceled");
		});
		await billing.accountDeletion({ then })({ id: "u1" });
		expect(then).toHaveBeenCalledOnce();
		expect(await rows()).toHaveLength(0);
		expect(await billing.findCustomerId("u1")).toBeNull();
	});

	it("also deletes a customer whose id was never saved", async () => {
		const { billing, fake } = await setup();
		const orphan = await fake.stripe.customers.create({
			metadata: { userId: "u1", app: "test-app" },
		});
		const sub = fake.subscribe(orphan.id);
		await billing.deleteCustomer("u1");
		expect(fake.subscriptions.get(sub.id)?.status).toBe("canceled");
	});

	it("keeps the account when Stripe refuses", async () => {
		const { billing, fake, subscribed } = await setup();
		await subscribed();
		fake.failNext("customers.del");
		const then = vi.fn(async () => {});
		await expect(
			billing.accountDeletion({ BlockedError: Blocked, then })({ id: "u1" }),
		).rejects.toThrow(Blocked);
		expect(then).not.toHaveBeenCalled();
		await billing.deleteCustomer("u1");
		await billing.deleteCustomer("u1");
	});

	it("keeps the account when billing is switched off with a subscription running", async () => {
		const { db, subscribed, billing } = await setup();
		await subscribed();
		const off = createBilling({ db, tables, app: "test-app", plans: {}, logger: quiet });
		await expect(off.deleteCustomer("u1")).rejects.toThrow("can't be cancelled");
		await off.deleteCustomer("u2");
		await billing.deleteCustomer("u1");
	});

	it("cascades with the owner row", async () => {
		const { db, subscribed, rows } = await setup();
		await subscribed();
		await db.delete(user);
		expect(await rows()).toHaveLength(0);
		expect(await db.select().from(tables.customer)).toHaveLength(0);
	});
});

describe("checkBillingWiring", () => {
	it("passes for a correct wiring", async () => {
		const { billing, fake } = await setup();
		const hook = billing.accountDeletion();
		await checkBillingWiring({
			fake,
			billing,
			ownerId: "u1",
			priceId: "price_pro",
			webhook: billing.handleWebhook,
			deleteAccount: (id) => hook({ id }),
		});
	});

	it("fails an app whose account deletion forgets billing", async () => {
		const { billing, fake } = await setup();
		await expect(
			checkBillingWiring({
				fake,
				billing,
				ownerId: "u1",
				priceId: "price_pro",
				webhook: billing.handleWebhook,
				deleteAccount: async () => {},
			}),
		).rejects.toThrow("left the subscription running");
	});
});
