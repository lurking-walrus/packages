import { eq } from "drizzle-orm";
import type { Context } from "./context";

export type Plans = Record<string, readonly (string | null | undefined)[]>;

export type Entitlement = {
	/** A subscription in an entitled status, whose paid period has not run out. */
	active: boolean;
	/** The configured plan of that subscription's price; null if none or an unlisted price. */
	plan: string | null;
	status: string | null;
	priceId: string | null;
	quantity: number | null;
	subscriptionId: string | null;
	currentPeriodEnd: Date | null;
	cancelAtPeriodEnd: boolean;
};

const NONE: Entitlement = {
	active: false,
	plan: null,
	status: null,
	priceId: null,
	quantity: null,
	subscriptionId: null,
	currentPeriodEnd: null,
	cancelAtPeriodEnd: false,
};

export type EntitlementOptions = {
	plans: Plans;
	entitledStatuses: readonly string[];
	periodEndGraceMs: number;
};

export function planOfPrice(plans: Plans, priceId: string | null): string | null {
	if (!priceId) return null;
	return Object.keys(plans).find((name) => plans[name]?.includes(priceId)) ?? null;
}

/**
 * What the owner has paid for, read from the database. Only the webhook writes it, so
 * nothing a browser says is trusted.
 */
export async function getEntitlement(
	ctx: Context,
	ownerId: string,
	options: EntitlementOptions,
	now: Date = new Date(),
): Promise<Entitlement> {
	const { subscription } = ctx.tables;
	const rows = await ctx.db.select().from(subscription).where(eq(subscription.userId, ownerId));
	const found = rows.map((row): Entitlement => {
		const expired =
			row.currentPeriodEnd !== null &&
			now.getTime() > row.currentPeriodEnd.getTime() + options.periodEndGraceMs;
		return {
			active: options.entitledStatuses.includes(row.status) && !expired,
			plan: planOfPrice(options.plans, row.priceId),
			status: row.status,
			priceId: row.priceId,
			quantity: row.quantity,
			subscriptionId: row.id,
			currentPeriodEnd: row.currentPeriodEnd,
			cancelAtPeriodEnd: row.cancelAtPeriodEnd,
		};
	});
	const rank = (e: Entitlement) =>
		(e.active ? 4 : 0) + (e.plan ? 2 : 0) + (e.status === "canceled" ? 0 : 1);
	found.sort(
		(a, b) =>
			rank(b) - rank(a) ||
			(b.currentPeriodEnd?.getTime() ?? 0) - (a.currentPeriodEnd?.getTime() ?? 0),
	);
	return found[0] ?? NONE;
}
