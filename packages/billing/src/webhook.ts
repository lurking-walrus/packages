import { randomUUID } from "node:crypto";
import { and, eq, getTableColumns, type SQL, sql } from "drizzle-orm";
import type Stripe from "stripe";
import { type Context, requireStripe } from "./context";
import { isMissing } from "./errors";
import {
	idOf,
	mapSubscription,
	type SubscriptionSnapshot,
	subscriptionIdOfInvoice,
} from "./subscription";

/** The events the package acts on. Point the Stripe webhook endpoint at these. */
export const HANDLED_EVENTS = [
	"checkout.session.completed",
	"checkout.session.async_payment_succeeded",
	"customer.subscription.created",
	"customer.subscription.updated",
	"customer.subscription.deleted",
	"customer.subscription.paused",
	"customer.subscription.resumed",
	"invoice.paid",
	"invoice.payment_failed",
	"customer.deleted",
] as const satisfies readonly Stripe.Event.Type[];

export type SubscriptionChange = {
	ownerId: string;
	/** The subscription as Stripe has it now. */
	subscription: Stripe.Subscription;
	row: SubscriptionSnapshot;
	/** What the database said before this event; null the first time it was seen. */
	previousStatus: string | null;
	previousPriceId: string | null;
	event: Stripe.Event;
};

export type EventHandlers = {
	[T in Stripe.Event.Type]?: (event: Extract<Stripe.Event, { type: T }>) => Promise<void>;
};

export type WebhookOptions = {
	webhookSecret: string | undefined;
	/** How long a delivery holds an event. Longer than the function can run. */
	leaseSeconds: number;
	onSubscriptionChange?: (change: SubscriptionChange) => Promise<void>;
	/** The app's own handling, for these or any other events. */
	on?: EventHandlers;
	logger: Pick<Console, "error" | "warn">;
};

export type EventOutcome =
	| "processed"
	/** Handled before: nothing was done. */
	| "duplicate"
	/** Another delivery holds it: Stripe should try again. */
	| "in_progress"
	| "ignored";

async function claim(ctx: Context, event: Stripe.Event, token: string, leaseSeconds: number) {
	const { stripeEvent } = ctx.tables;
	const claimed = await ctx.db
		.insert(stripeEvent)
		.values({ id: event.id, type: event.type, claimToken: token, claimedAt: sql`now()` })
		.onConflictDoUpdate({
			target: stripeEvent.id,
			set: {
				claimToken: token,
				claimedAt: sql`now()`,
				attempts: sql`${stripeEvent.attempts} + 1`,
			},
			setWhere: sql`${stripeEvent.processedAt} is null and (${stripeEvent.claimedAt} is null or ${stripeEvent.claimedAt} < now() - make_interval(secs => ${leaseSeconds}))`,
		})
		.returning({ id: stripeEvent.id });
	return claimed.length > 0;
}

/**
 * Handle one verified event. Each is claimed with a single conditional write, so two
 * deliveries at once run it once; one that fails is released for Stripe's retry; one that
 * dies is taken over when its lease runs out.
 */
export async function processEvent(
	ctx: Context,
	event: Stripe.Event,
	options: WebhookOptions,
): Promise<EventOutcome> {
	const builtIn = (HANDLED_EVENTS as readonly string[]).includes(event.type);
	const extra = options.on?.[event.type] as ((e: Stripe.Event) => Promise<void>) | undefined;
	if (!builtIn && !extra) return "ignored";

	const { stripeEvent } = ctx.tables;
	const token = randomUUID();
	const mine = and(eq(stripeEvent.id, event.id), eq(stripeEvent.claimToken, token));
	if (!(await claim(ctx, event, token, options.leaseSeconds))) {
		const [row] = await ctx.db
			.select({ processedAt: stripeEvent.processedAt })
			.from(stripeEvent)
			.where(eq(stripeEvent.id, event.id));
		return row?.processedAt ? "duplicate" : "in_progress";
	}

	try {
		// Connect events are about other accounts' objects: the app's handler only.
		if (builtIn && !event.account) await apply(ctx, event, options);
		await extra?.(event);
	} catch (err) {
		await ctx.db.update(stripeEvent).set({ claimedAt: null }).where(mine);
		throw err;
	}
	await ctx.db.update(stripeEvent).set({ processedAt: sql`now()` }).where(mine);
	return "processed";
}

function subscriptionIdOf(event: Stripe.Event): string | null {
	switch (event.type) {
		case "checkout.session.completed":
		case "checkout.session.async_payment_succeeded": {
			const session = event.data.object;
			return session.mode === "subscription" ? idOf(session.subscription) : null;
		}
		case "customer.subscription.created":
		case "customer.subscription.updated":
		case "customer.subscription.deleted":
		case "customer.subscription.paused":
		case "customer.subscription.resumed":
			return event.data.object.id;
		case "invoice.paid":
		case "invoice.payment_failed":
			return subscriptionIdOfInvoice(event.data.object);
		default:
			return null;
	}
}

async function apply(ctx: Context, event: Stripe.Event, options: WebhookOptions): Promise<void> {
	const { customer, subscription } = ctx.tables;
	if (event.type === "customer.deleted") {
		const id = event.data.object.id;
		// This order, as in deletion: a webhook still running writes only while the row is there.
		await ctx.db.delete(customer).where(eq(customer.stripeCustomerId, id));
		await ctx.db
			.update(subscription)
			.set({ status: "canceled", updatedAt: new Date() })
			.where(eq(subscription.stripeCustomerId, id));
		return;
	}

	const subscriptionId = subscriptionIdOf(event);
	if (!subscriptionId) return;
	const stripe = requireStripe(ctx);

	// Events arrive late and out of order, so the payload is only a prompt to read Stripe.
	// The clock is read first: of two reads, the one that started later is never older.
	const readAt = await databaseClock(ctx);
	let sub: Stripe.Subscription;
	try {
		sub = await stripe.subscriptions.retrieve(subscriptionId);
	} catch (err) {
		if (!isMissing(err)) throw err;
		if (event.type !== "customer.subscription.deleted") {
			options.logger.error(
				`billing: ${event.type} ${event.id} names a subscription Stripe doesn't have; are the key and the webhook secret for the same account and mode?`,
			);
			return;
		}
		sub = event.data.object;
	}
	const row = mapSubscription(sub);

	const ownerId = await writeSubscription(ctx, event, row, readAt);
	if (!ownerId) {
		// A customer this app didn't create, or one whose account was deleted.
		options.logger.warn(`billing: ${event.type} for an unknown customer, ignored`);
		return;
	}

	if (!options.onSubscriptionChange) return;
	const { stripeEvent } = ctx.tables;
	const [seen] = await ctx.db
		.select({ before: stripeEvent.context })
		.from(stripeEvent)
		.where(eq(stripeEvent.id, event.id));
	// Nothing saved: a newer read had already been written, and its event reported the change.
	if (!seen?.before) return;
	const { before } = seen;
	await options.onSubscriptionChange({
		ownerId,
		subscription: sub,
		row,
		previousStatus: before.status,
		previousPriceId: before.priceId,
		event,
	});
}

/**
 * Write what Stripe said, and return whose it is; null if nobody's. One statement also saves
 * the state before it on the event, so a retry after a crash still knows what changed.
 */
async function writeSubscription(
	ctx: Context,
	event: Stripe.Event,
	row: SubscriptionSnapshot,
	readAt: number,
): Promise<string | null> {
	const { customer, subscription, stripeEvent } = ctx.tables;
	const columns = getTableColumns(subscription);
	const set = {
		status: row.status,
		priceId: row.priceId,
		quantity: row.quantity,
		currentPeriodEnd: row.currentPeriodEnd,
		cancelAtPeriodEnd: row.cancelAtPeriodEnd,
		syncedAtUs: readAt,
		updatedAt: new Date(),
	};
	const updates = {
		...set,
		// Read from the row as it was, under the same lock as the write.
		statusBefore: sql`${subscription.status}`,
		priceIdBefore: sql`${subscription.priceId}`,
	};
	// A slower, older read never wins, and `canceled` is final in Stripe.
	const newer = sql`${subscription.syncedAtUs} <= ${readAt} and (${subscription.status} <> 'canceled' or ${row.status} = 'canceled')`;
	const before = { status: subscription.statusBefore, priceId: subscription.priceIdBefore };
	const save = (write: SQL) =>
		ctx.db.execute(sql`with written as (${write} returning ${before.status} as status, ${before.priceId} as price_id)
			update ${stripeEvent} set context = jsonb_build_object('status', written.status, 'priceId', written.price_id)
			from written where ${stripeEvent.id} = ${event.id} and ${stripeEvent.context} is null`);

	const [owner] = await ctx.db
		.select({ id: customer.userId })
		.from(customer)
		.where(eq(customer.stripeCustomerId, row.stripeCustomerId))
		.limit(1);
	const assignments = sql.join(
		Object.entries(updates).map(([key, value]) => {
			const column = columns[key as keyof typeof updates];
			return sql`${sql.identifier(column.name)} = ${value instanceof Object && "queryChunks" in value ? value : sql.param(value, column)}`;
		}),
		sql`, `,
	);
	if (!owner) {
		// The customer row is gone, but a subscription already recorded still gets its news.
		const [known] = await ctx.db
			.select({ id: subscription.userId })
			.from(subscription)
			.where(eq(subscription.id, row.id));
		if (!known) return null;
		await save(
			sql`update ${subscription} set ${assignments} where ${subscription.id} = ${row.id} and ${newer}`,
		);
		return known.id;
	}

	// Columns an app added keep their own defaults, as in any Drizzle insert.
	const given: Record<string, unknown> = {
		...set,
		id: row.id,
		stripeCustomerId: row.stripeCustomerId,
	};
	const names: SQL[] = [];
	const values: SQL[] = [];
	for (const [key, column] of Object.entries(columns)) {
		const value = key in given ? given[key] : column.defaultFn?.();
		if (key !== "userId" && value === undefined) continue;
		names.push(sql`${sql.identifier(column.name)}`);
		values.push(
			key === "userId"
				? sql`${customer.userId}`
				: sql`${sql.param(value, column)}::${sql.raw(column.getSQLType())}`,
		);
	}
	// Taken from the customer row, locked: once an account's deletion has removed that row,
	// nothing is written, so a slow webhook can't bring the subscription back.
	await save(
		sql`insert into ${subscription} (${sql.join(names, sql`, `)}) select ${sql.join(values, sql`, `)} from ${customer} where ${customer.stripeCustomerId} = ${row.stripeCustomerId} for share on conflict (${sql.identifier(columns.id.name)}) do update set ${assignments} where ${newer}`,
	);
	return owner.id;
}

async function databaseClock(ctx: Context): Promise<number> {
	const result = (await ctx.db.execute(
		sql`select (extract(epoch from clock_timestamp()) * 1000000)::bigint as us`,
	)) as unknown as { rows?: { us: string | number }[] } | { us: string | number }[];
	const rows = Array.isArray(result) ? result : (result.rows ?? []);
	const us = Number(rows[0]?.us);
	if (!us) throw new Error("billing: the database clock could not be read.");
	return us;
}

/**
 * The webhook route: `export const POST = billing.handleWebhook;`. 2xx tells Stripe the
 * event is done, so anything unfinished answers otherwise and is delivered again.
 */
export async function handleWebhook(
	ctx: Context,
	request: Request,
	options: WebhookOptions,
): Promise<Response> {
	if (!ctx.stripe || !options.webhookSecret) {
		options.logger.error("billing: webhook received but billing is not configured");
		return Response.json({ error: "billing not configured" }, { status: 503 });
	}
	const signature = request.headers.get("stripe-signature");
	if (!signature) return Response.json({ error: "missing signature" }, { status: 400 });

	let event: Stripe.Event;
	try {
		event = await ctx.stripe.webhooks.constructEventAsync(
			await request.text(),
			signature,
			options.webhookSecret,
		);
	} catch {
		return Response.json({ error: "invalid signature" }, { status: 400 });
	}

	try {
		const outcome = await processEvent(ctx, event, options);
		return Response.json(
			{ received: outcome !== "in_progress", outcome },
			{ status: outcome === "in_progress" ? 409 : 200 },
		);
	} catch (err) {
		options.logger.error(`billing: ${event.type} ${event.id} failed`, err);
		return Response.json({ error: "handler failed" }, { status: 500 });
	}
}
