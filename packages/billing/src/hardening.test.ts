/** Faults found in review: crashes between writes, races, and Stripe's less obvious rules. */

import { PGlite } from "@electric-sql/pglite";
import { generateDrizzleJson, generateMigration } from "drizzle-kit/api";
import { eq, sql } from "drizzle-orm";
import { bigint, boolean, integer, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { drizzle } from "drizzle-orm/pglite";
import { describe, expect, it, vi } from "vitest";
import { createBilling } from "./billing";
import { AlreadySubscribedError, UnknownPriceError } from "./errors";
import { type BillingTables, billingTables } from "./schema";
import { setup, tables, user } from "./test-fixtures/db";
import { createFakeStripe } from "./testing";

const urls = { successUrl: "https://app.test/ok", cancelUrl: "https://app.test/no" };
const buy = (id = "u1") => ({ owner: { id }, priceId: "price_pro", ...urls });

describe("whose customers deletion touches", () => {
	const running = async (metadata: Record<string, string>, options = {}) => {
		const s = await setup(options);
		const c = await s.fake.stripe.customers.create({ metadata });
		const sub = s.fake.subscribe(c.id);
		return { ...s, c, status: () => s.fake.subscriptions.get(sub.id)?.status };
	};

	it("leaves an owner whose id differs only by case (Stripe's search ignores case)", async () => {
		const { billing, status } = await running({ userId: "U1", app: "test-app" });
		await billing.deleteCustomer("u1");
		expect(status()).toBe("active");
	});

	it("leaves another app's customer with the same owner id", async () => {
		const { billing, status } = await running(
			{ userId: "u1", app: "other-app" },
			{ ownsUntaggedCustomers: true },
		);
		await billing.deleteCustomer("u1");
		expect(status()).toBe("active");
	});

	it("leaves an untagged customer, and says so, unless the app owns them all", async () => {
		const warn = vi.fn();
		const shared = await running({ userId: "u1" }, { logger: { error() {}, warn } });
		await shared.billing.deleteCustomer("u1");
		expect(shared.status()).toBe("active");
		expect(warn).toHaveBeenCalledWith(expect.stringContaining(shared.c.id));

		const alone = await running({ userId: "u1" }, { ownsUntaggedCustomers: true });
		await alone.billing.deleteCustomer("u1");
		expect(alone.status()).toBe("canceled");
	});

	it("leaves a customer this database gives to someone else", async () => {
		const { billing, db, c, status } = await running({ userId: "u1", app: "test-app" });
		await db.insert(tables.customer).values({ userId: "u2", stripeCustomerId: c.id });
		await billing.deleteCustomer("u1");
		expect(status()).toBe("active");
	});

	it("refuses an empty owner id", async () => {
		const { billing } = await setup();
		await expect(billing.deleteCustomer("")).rejects.toThrow("owner id");
		await expect(billing.getOrCreateCustomer({ id: "" })).rejects.toThrow("owner id");
	});
});

describe("deletion", () => {
	it("keeps the account when the key is for a Stripe account without the customer", async () => {
		const { billing, fake, subscribed, rows } = await setup();
		const { customerId } = await subscribed();
		fake.customers.delete(customerId);
		await expect(billing.deleteCustomer("u1")).rejects.toThrow("Stripe account");
		expect(await rows()).toHaveLength(1);
	});

	it("finishes when an earlier attempt died after Stripe deleted the customer", async () => {
		const { billing, fake, subscribed, rows } = await setup();
		const { customerId } = await subscribed();
		await fake.stripe.customers.del(customerId);
		await billing.deleteCustomer("u1");
		expect(await rows()).toHaveLength(0);
	});

	it("is not undone by a webhook that is about to write", async () => {
		const { billing, db, fake, subscribed, rows } = await setup();
		const { sub } = await subscribed();
		const execute = db.execute.bind(db);
		let calls = 0;
		vi.spyOn(db, "execute").mockImplementation((async (query: never) => {
			// The first is the clock, the second the write.
			if (++calls === 2) await billing.deleteCustomer("u1");
			return execute(query);
		}) as never);
		await billing.processEvent(fake.events.subscription("updated", sub));
		expect(calls).toBe(2);
		expect(await rows()).toHaveLength(0);
	});

	it("still records a cancellation when only the customer row is gone", async () => {
		const { billing, db, fake, subscribed } = await setup();
		const { sub } = await subscribed();
		await db.delete(tables.customer);
		fake.setSubscription(sub.id, { status: "canceled" });
		await billing.processEvent(fake.events.subscription("deleted", sub));
		expect((await billing.getEntitlement("u1")).status).toBe("canceled");
	});
});

describe("a crash between writes", () => {
	it("keeps the previous state for the hook", async () => {
		const change = vi.fn(async (_: unknown) => {});
		const { billing, client, db, fake } = await setup({ onSubscriptionChange: change });
		const customerId = await billing.getOrCreateCustomer({ id: "u1" });
		const sent = fake.events.subscription("created", fake.subscribe(customerId));
		// Any later, separate write of the context fails, as if the process had died.
		await client.exec(`
			create function die() returns trigger language plpgsql as $$ begin
				if exists (select 1 from subscription) and new.context is distinct from old.context
				then raise exception 'died'; end if;
				return new;
			end $$;
			create trigger die before update on stripe_event for each row execute function die();`);
		await billing.processEvent(sent).catch(() => {});
		await client.exec("drop trigger die on stripe_event");
		await db.update(tables.stripeEvent).set({ claimedAt: null, processedAt: null });
		await billing.processEvent(sent);
		expect(change.mock.lastCall?.[0]).toMatchObject({ previousStatus: null });
	});
});

describe("customer creation", () => {
	it("is not blocked for a day by a 500 that Stripe replays for the same key", async () => {
		const { billing, fake } = await setup();
		const down = Object.assign(new Error("Stripe 500"), { statusCode: 500 });
		fake.failNext("customers.create", down);
		await billing.getOrCreateCustomer({ id: "u1" }).catch(() => {});
		expect(await billing.getOrCreateCustomer({ id: "u1" })).toMatch(/^cus_/);
	});

	it("marks the customer with the app", async () => {
		const { billing, fake } = await setup();
		const id = await billing.getOrCreateCustomer({ id: "u1" });
		expect(fake.customers.get(id)?.metadata).toEqual({ userId: "u1", app: "test-app" });
	});
});

describe("checkout", () => {
	const open = (fake: Awaited<ReturnType<typeof setup>>["fake"]) =>
		[...fake.sessions.values()].filter((s) => s.status === "open");

	it("leaves one open checkout when several start at once, and returns that one", async () => {
		const { billing, fake } = await setup();
		await billing.getOrCreateCustomer({ id: "u1" });
		const create = fake.stripe.checkout.sessions.create.bind(fake.stripe.checkout.sessions);
		let waiting = 0;
		vi.spyOn(fake.stripe.checkout.sessions, "create").mockImplementation((async (p: never) => {
			waiting++;
			await vi.waitFor(() => expect(waiting).toBe(3));
			return create(p);
		}) as never);
		const made = await Promise.all([1, 2, 3].map(() => billing.createCheckoutSession(buy())));
		expect(open(fake)).toHaveLength(1);
		expect(made.map((m) => m.id)).toContain(open(fake)[0]?.id);
	});

	it("does not hand out a checkout when another was paid meanwhile", async () => {
		const { billing, fake } = await setup();
		const first = await billing.createCheckoutSession(buy());
		const create = fake.stripe.checkout.sessions.create.bind(fake.stripe.checkout.sessions);
		vi.spyOn(fake.stripe.checkout.sessions, "create").mockImplementationOnce((async (
			params: never,
		) => {
			fake.completeCheckout(first.id);
			return create(params);
		}) as never);
		await expect(billing.createCheckoutSession(buy())).rejects.toThrow(AlreadySubscribedError);
		expect(open(fake)).toHaveLength(0);
	});

	it("recognises a retired price but does not sell it", async () => {
		const { billing, subscribed } = await setup({ retiredPrices: ["price_pro_old"] });
		await expect(
			billing.createCheckoutSession({ ...buy(), priceId: "price_pro_old" }),
		).rejects.toThrow(UnknownPriceError);
		await subscribed("u2", "price_pro_old");
		expect(await billing.getEntitlement("u2")).toMatchObject({ active: true, plan: "pro" });
	});

	it("refuses a quantity that is not a whole number of at least one", async () => {
		const { billing, fake } = await setup();
		for (const quantity of [0, -1, 1.5, Number.NaN]) {
			await expect(billing.createCheckoutSession({ ...buy(), quantity })).rejects.toThrow(
				"quantity",
			);
		}
		expect(fake.sessions.size).toBe(0);
	});
});

describe("moving from the copied code", () => {
	// The template's tables, as the apps have them today.
	const now = () => new Date();
	const oldCustomer = pgTable("customer", {
		userId: text("user_id")
			.primaryKey()
			.references(() => user.id, { onDelete: "cascade" }),
		stripeCustomerId: text("stripe_customer_id").notNull().unique(),
		createdAt: timestamp("created_at").$defaultFn(now).notNull(),
	});
	const oldSubscription = pgTable("subscription", {
		id: text("id").primaryKey(),
		userId: text("user_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" }),
		stripeCustomerId: text("stripe_customer_id").notNull(),
		status: text("status").notNull(),
		priceId: text("price_id"),
		currentPeriodEnd: timestamp("current_period_end"),
		cancelAtPeriodEnd: boolean("cancel_at_period_end").default(false).notNull(),
		createdAt: timestamp("created_at").$defaultFn(now).notNull(),
		updatedAt: timestamp("updated_at").$defaultFn(now).notNull(),
	});

	it("only adds to the tables, and works with the old code before, after and on rollback", async () => {
		const old = { user, customer: oldCustomer, subscription: oldSubscription };
		const upgrade = await generateMigration(
			generateDrizzleJson(old),
			generateDrizzleJson({ user, ...tables }),
		);
		expect(upgrade).toHaveLength(5);
		for (const statement of upgrade) {
			expect(statement).toMatch(
				/^(CREATE TABLE "stripe_event"|ALTER TABLE "subscription" ADD COLUMN)/,
			);
		}

		const { billing, client, db, fake, rows } = await setup();
		await client.exec('drop table "stripe_event", "subscription", "customer"');
		const start = await generateMigration(generateDrizzleJson({ user }), generateDrizzleJson(old));
		for (const statement of start) await client.exec(statement);
		const cus = await fake.stripe.customers.create({ metadata: { userId: "u1" } });
		const sub = fake.subscribe(cus.id, { priceId: "price_pro" });
		await db.insert(oldCustomer).values({ userId: "u1", stripeCustomerId: cus.id });
		const row = { id: sub.id, userId: "u1", stripeCustomerId: cus.id, priceId: "price_pro" };
		await db.insert(oldSubscription).values({ ...row, status: "active" });
		for (const statement of upgrade) await client.exec(statement);
		expect((await billing.getEntitlement("u1")).active).toBe(true);

		fake.setSubscription(sub.id, { status: "past_due" });
		await billing.processEvent(fake.events.invoice("payment_failed", sub));
		// Rolled back: the old code writes with its own columns, then the package returns.
		await db
			.insert(oldSubscription)
			.values({ ...row, status: "active" })
			.onConflictDoUpdate({ target: oldSubscription.id, set: { status: "active" } });
		await db.insert(oldSubscription).values({ ...row, id: "sub_during", status: "active" });
		fake.setSubscription(sub.id, { status: "canceled" });
		await billing.processEvent(fake.events.subscription("deleted", sub));
		const after = await rows();
		expect(after.find((r) => r.id === sub.id)?.status).toBe("canceled");
		expect(after.find((r) => r.id === "sub_during")?.syncedAtUs).toBe(0);
	});
});

describe("concurrent, different events", () => {
	it("report each change once", async () => {
		const seen: (string | null)[] = [];
		const { billing, db, fake } = await setup({
			onSubscriptionChange: async (c) => void seen.push(c.previousStatus),
		});
		const customerId = await billing.getOrCreateCustomer({ id: "u1" });
		const sub = fake.subscribe(customerId);
		await Promise.all([
			billing.processEvent(fake.events.subscription("created", sub)),
			billing.processEvent(fake.events.invoice("paid", sub)),
		]);
		expect(seen.filter((s) => s === null)).toHaveLength(1);
		const open = await db
			.select()
			.from(tables.stripeEvent)
			.where(eq(tables.stripeEvent.processedAt, sql`null`));
		expect(open).toHaveLength(0);
	});
});

describe("tables shaped by the app", () => {
	it("work with a uuid payer and columns the app added", async () => {
		const company = pgTable("company", { id: uuid("id").primaryKey() });
		const base = billingTables({
			owner: () => company.id,
			ownerColumn: "company_id",
			ownerType: "uuid",
		});
		const subscription = pgTable("subscription", {
			id: text("id").primaryKey(),
			userId: uuid("company_id").notNull(),
			stripeCustomerId: text("stripe_customer_id").notNull(),
			status: text("status").notNull(),
			priceId: text("price_id"),
			quantity: integer("quantity"),
			currentPeriodEnd: timestamp("current_period_end"),
			cancelAtPeriodEnd: boolean("cancel_at_period_end").default(false).notNull(),
			statusBefore: text("status_before"),
			priceIdBefore: text("price_id_before"),
			syncedAtUs: bigint("synced_at_us", { mode: "number" }).default(0).notNull(),
			createdAt: timestamp("created_at")
				.$defaultFn(() => new Date())
				.notNull(),
			updatedAt: timestamp("updated_at")
				.$defaultFn(() => new Date())
				.notNull(),
			note: text("note").default("none").notNull(),
			source: text("source")
				.$defaultFn(() => "stripe")
				.notNull(),
		});
		const client = new PGlite();
		const db = drizzle({ client });
		const made = await generateMigration(
			generateDrizzleJson({}),
			generateDrizzleJson({ company, ...base, subscription }),
		);
		for (const statement of made) await client.exec(statement);
		const id = "0b0e7a52-7f0f-4c4e-9d27-0f7f6d1c1a11";
		await db.insert(company).values({ id });
		const fake = createFakeStripe();
		const billing = createBilling({
			db,
			// The package types every payer id as text, as billingTables() does for uuid.
			tables: {
				...base,
				subscription: subscription as unknown as BillingTables["subscription"],
			},
			app: "test-app",
			stripe: fake.stripe,
			plans: { pro: ["price_pro"] },
		});
		const customerId = await billing.getOrCreateCustomer({ id });
		const periodEnd = 1_900_000_000;
		const sub = fake.subscribe(customerId, { priceId: "price_pro", quantity: 4, periodEnd });
		await billing.processEvent(fake.events.subscription("created", sub));
		const [row] = await db.select().from(subscription);
		expect(row).toMatchObject({ userId: id, quantity: 4, note: "none", source: "stripe" });
		expect(row?.currentPeriodEnd?.getTime()).toBe(periodEnd * 1000);
		await billing.deleteCustomer(id);
		expect(await db.select().from(subscription)).toHaveLength(0);
	});
});
