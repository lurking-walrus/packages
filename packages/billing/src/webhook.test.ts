import { eq, sql } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import { createBilling } from "./billing";
import { setup, tables } from "./test-fixtures/db";

const outcome = async (res: Response) => ({
	status: res.status,
	outcome: ((await res.json()) as { outcome?: string }).outcome,
});

describe("webhook", () => {
	it("refuses a wrong or missing signature and writes nothing", async () => {
		const { billing, fake, db } = await setup();
		const sent = fake.events.subscription("created", fake.subscribe("cus_x"));
		expect((await billing.handleWebhook(fake.request(sent, { secret: "whsec_no" }))).status).toBe(
			400,
		);
		const bare = new Request("https://app.test/hook", { method: "POST", body: "{}" });
		expect((await billing.handleWebhook(bare)).status).toBe(400);
		expect(await db.select().from(tables.stripeEvent)).toHaveLength(0);
	});

	it("answers 503 when billing is off, so Stripe keeps the event", async () => {
		const { db, fake } = await setup();
		const off = createBilling({
			db,
			tables,
			app: "test-app",
			plans: {},
			logger: { error() {}, warn() {} },
		});
		expect(off.enabled).toBe(false);
		const sent = fake.events.customerDeleted("cus_x");
		expect((await off.handleWebhook(fake.request(sent))).status).toBe(503);
	});

	it("changes nothing when the same event is delivered twice", async () => {
		const change = vi.fn(async () => {});
		const { billing, fake, rows } = await setup({ onSubscriptionChange: change });
		const customerId = await billing.getOrCreateCustomer({ id: "u1" });
		const sent = fake.events.subscription("created", fake.subscribe(customerId));
		expect(await outcome(await billing.handleWebhook(fake.request(sent)))).toEqual({
			status: 200,
			outcome: "processed",
		});
		const first = await rows();
		expect(await outcome(await billing.handleWebhook(fake.request(sent)))).toEqual({
			status: 200,
			outcome: "duplicate",
		});
		expect(await rows()).toEqual(first);
		expect(change).toHaveBeenCalledTimes(1);
	});

	it("runs one of two deliveries that arrive together", async () => {
		let release = () => {};
		const held = new Promise<void>((resolve) => {
			release = resolve;
		});
		const handler = vi.fn(() => held);
		const { billing, fake } = await setup({ on: { "account.updated": handler } });
		const sent = fake.events.of("account.updated", { id: "acct_1" });
		const both = [billing.processEvent(sent), billing.processEvent(sent)];
		await vi.waitFor(() => expect(handler).toHaveBeenCalled());
		expect(await Promise.race(both)).toBe("in_progress");
		expect((await billing.handleWebhook(fake.request(sent))).status).toBe(409);
		release();
		expect((await Promise.all(both)).sort()).toEqual(["in_progress", "processed"]);
		expect(handler).toHaveBeenCalledTimes(1);
	});

	it("releases a failed event so the retry does it, with the same previous state", async () => {
		const change = vi.fn(async (_: unknown) => {});
		change.mockRejectedValueOnce(new Error("mail is down"));
		const { billing, fake, rows } = await setup({ onSubscriptionChange: change });
		const customerId = await billing.getOrCreateCustomer({ id: "u1" });
		const sent = fake.events.subscription("created", fake.subscribe(customerId));
		expect((await billing.handleWebhook(fake.request(sent))).status).toBe(500);
		expect((await outcome(await billing.handleWebhook(fake.request(sent)))).outcome).toBe(
			"processed",
		);
		expect(change).toHaveBeenCalledTimes(2);
		expect(change.mock.calls[1]?.[0]).toMatchObject({ previousStatus: null, ownerId: "u1" });
		expect(await rows()).toHaveLength(1);
	});

	it("retries after Stripe fails mid-way", async () => {
		const { billing, fake, rows } = await setup();
		const customerId = await billing.getOrCreateCustomer({ id: "u1" });
		const sent = fake.events.subscription("created", fake.subscribe(customerId));
		fake.failNext("subscriptions.retrieve");
		await expect(billing.processEvent(sent)).rejects.toThrow("Stripe is down");
		expect(await billing.processEvent(sent)).toBe("processed");
		expect(await rows()).toHaveLength(1);
	});

	it("takes over an event whose worker died, once its lease is over", async () => {
		const { billing, fake, db } = await setup();
		const sent = fake.events.customerDeleted("cus_x");
		await db
			.insert(tables.stripeEvent)
			.values({ id: sent.id, type: sent.type, claimToken: "dead", claimedAt: sql`now()` });
		expect(await billing.processEvent(sent)).toBe("in_progress");
		await db
			.update(tables.stripeEvent)
			.set({ claimedAt: sql`now() - interval '301 seconds'` })
			.where(eq(tables.stripeEvent.id, sent.id));
		expect(await billing.processEvent(sent)).toBe("processed");
	});

	it("is not undone by a late event", async () => {
		const { billing, fake, subscribed } = await setup();
		const { sub } = await subscribed();
		const late = fake.events.subscription("updated", sub);
		fake.setSubscription(sub.id, { status: "canceled" });
		await billing.processEvent(fake.events.subscription("deleted", sub));
		await billing.processEvent(late);
		expect(await billing.getEntitlement("u1")).toMatchObject({
			active: false,
			status: "canceled",
		});
	});

	it("does not let a slow, older read overwrite a newer one", async () => {
		const { billing, fake, subscribed } = await setup();
		const { sub } = await subscribed();
		const retrieve = fake.stripe.subscriptions.retrieve.bind(fake.stripe.subscriptions);
		let release = () => {};
		const held = new Promise<void>((resolve) => {
			release = resolve;
		});
		const spy = vi.spyOn(fake.stripe.subscriptions, "retrieve");
		spy.mockImplementationOnce(async (id) => {
			const old = await retrieve(id);
			await held;
			return old;
		});
		const slow = billing.processEvent(fake.events.subscription("updated", sub));
		await vi.waitFor(() => expect(spy).toHaveBeenCalled());
		fake.setSubscription(sub.id, { status: "past_due" });
		await billing.processEvent(fake.events.invoice("payment_failed", sub));
		release();
		await slow;
		expect((await billing.getEntitlement("u1")).status).toBe("past_due");
	});

	it("records a failed payment, a recovery and a cancellation", async () => {
		const change = vi.fn(async (_: unknown) => {});
		const { billing, fake, subscribed } = await setup({ onSubscriptionChange: change });
		const { sub } = await subscribed();
		fake.setSubscription(sub.id, { status: "past_due" });
		await billing.processEvent(fake.events.invoice("payment_failed", sub));
		expect(change.mock.lastCall?.[0]).toMatchObject({ previousStatus: "active" });
		fake.setSubscription(sub.id, { status: "active", cancel_at: 2_000_000_000 });
		await billing.processEvent(fake.events.invoice("paid", sub));
		expect(await billing.getEntitlement("u1")).toMatchObject({
			status: "active",
			cancelAtPeriodEnd: true,
		});
		fake.setSubscription(sub.id, { status: "canceled" });
		await billing.processEvent(fake.events.subscription("deleted", sub));
		expect((await billing.getEntitlement("u1")).active).toBe(false);
	});

	it("uses the payload when Stripe no longer has a deleted subscription", async () => {
		const { billing, fake, subscribed } = await setup();
		const { sub } = await subscribed();
		const gone = fake.events.subscription("deleted", { ...sub, status: "canceled" });
		fake.subscriptions.delete(sub.id);
		await billing.processEvent(gone);
		expect((await billing.getEntitlement("u1")).status).toBe("canceled");
	});

	it("forgets a customer deleted in Stripe", async () => {
		const { billing, fake, subscribed } = await setup();
		const { customerId } = await subscribed();
		await billing.processEvent(fake.events.customerDeleted(customerId));
		expect(await billing.findCustomerId("u1")).toBeNull();
		expect((await billing.getEntitlement("u1")).active).toBe(false);
	});

	it("ignores unknown customers, other events and Connect accounts' subscriptions", async () => {
		const { billing, fake, rows } = await setup();
		const stranger = fake.events.subscription("created", fake.subscribe("cus_stranger"));
		expect(await billing.processEvent(stranger)).toBe("processed");
		expect(await billing.processEvent(fake.events.of("account.updated", { id: "a" }))).toBe(
			"ignored",
		);
		const customerId = await billing.getOrCreateCustomer({ id: "u1" });
		const connect = fake.events.subscription("created", fake.subscribe(customerId));
		await billing.processEvent({ ...connect, account: "acct_1" });
		expect(await rows()).toHaveLength(0);
	});

	// A real one-off payment names no subscription. The second row shows the mode decides,
	// not the missing id.
	it.each([
		["no subscription", false],
		["a subscription", true],
	])("acknowledges a one-off payment's checkout naming %s, and reads none", async (_, named) => {
		const { billing, fake, rows } = await setup();
		const customerId = await billing.getOrCreateCustomer({ id: "u1" });
		const sent = fake.events.of("checkout.session.completed", {
			id: "cs_1",
			object: "checkout.session",
			mode: "payment",
			customer: customerId,
			subscription: named ? fake.subscribe(customerId).id : null,
		});
		expect(await outcome(await billing.handleWebhook(fake.request(sent)))).toEqual({
			status: 200,
			outcome: "processed",
		});
		expect(fake.calls).not.toContain("subscriptions.retrieve");
		expect(await rows()).toHaveLength(0);
	});
});
