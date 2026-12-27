import type Stripe from "stripe";
import {
	type CheckoutInput,
	createCheckoutSession,
	createPortalSession,
	type PortalInput,
} from "./checkout";
import { createStripeClient } from "./client";
import type { BillingDatabase, Context } from "./context";
import { type BillingOwner, findCustomerId, getOrCreateCustomer } from "./customer";
import { deleteCustomer } from "./deletion";
import { type Entitlement, getEntitlement, type Plans } from "./entitlement";
import type { BillingTables } from "./schema";
import {
	type EventHandlers,
	type EventOutcome,
	handleWebhook,
	processEvent,
	type SubscriptionChange,
	type WebhookOptions,
} from "./webhook";

export type CreateBillingOptions = {
	db: BillingDatabase;
	/** From `billingTables()`. */
	tables: BillingTables;
	/**
	 * This app's name, e.g. its repository's. Written on its Stripe customers so that deleting
	 * an account never touches a customer of another app on the same Stripe account. Never
	 * change it.
	 */
	app: string;
	/** Billing is off until this (or `stripe`) is set. */
	secretKey?: string;
	webhookSecret?: string;
	/** A client of your own, or the fake from `./testing`, instead of `secretKey`. */
	stripe?: Stripe;
	/** Each plan's price ids, current and retired. Unset values are skipped. */
	plans: Plans;
	/** Prices in `plans` that are still paid by some but no longer sold: checkout refuses them. */
	retiredPrices?: readonly (string | null | undefined)[];
	/** Statuses that count as paid. Default `active`, `trialing`, `past_due`. */
	entitledStatuses?: readonly string[];
	/** How long after the paid period a row is believed. Default 3 days. */
	periodEndGraceMs?: number;
	/** Let one owner hold several subscriptions. Default false. */
	allowMultipleSubscriptions?: boolean;
	/** On deletion, also search Stripe for customers carrying the owner's id. Default true. */
	findOrphanCustomers?: boolean;
	/**
	 * Set true only if no other app uses this Stripe account: customers made by the copied code
	 * carry no app name, and deletion then counts those with the owner's id as this app's.
	 * Default false, which leaves them and logs a warning.
	 */
	ownsUntaggedCustomers?: boolean;
	/** Default 300 seconds. */
	webhookLeaseSeconds?: number;
	/** Runs after a subscription row is written. May run again if it throws. */
	onSubscriptionChange?: (change: SubscriptionChange) => Promise<void>;
	/** The app's own handling of any event, under the same once-only claim. */
	on?: EventHandlers;
	logger?: Pick<Console, "error" | "warn">;
};

export type AccountDeletionHookOptions = {
	/** `AccountDeletionBlockedError` from `@kornorg/auth`, so the person is told why. */
	BlockedError?: new (
		message: string,
	) => Error;
	/** The app's own cleanup, run once billing is cancelled. */
	// biome-ignore lint/suspicious/noExplicitAny: whatever account type the app's auth passes.
	then?: (account: any) => Promise<void>;
};

export const DELETION_BLOCKED_MESSAGE =
	"Your subscription couldn't be cancelled, so the account wasn't deleted. Try again in a minute, or contact support.";

export type Billing = ReturnType<typeof createBilling>;

export function createBilling(options: CreateBillingOptions) {
	const stripe =
		options.stripe ?? (options.secretKey ? createStripeClient(options.secretKey) : null);
	if (!options.app) throw new Error("billing: `app` is required.");
	const ctx: Context = { db: options.db, tables: options.tables, stripe, app: options.app };
	const prices = new Set(
		Object.values(options.plans)
			.flat()
			.filter((p): p is string => Boolean(p) && !options.retiredPrices?.includes(p)),
	);
	const entitlement = {
		plans: options.plans,
		entitledStatuses: options.entitledStatuses ?? ["active", "trialing", "past_due"],
		periodEndGraceMs: options.periodEndGraceMs ?? 3 * 24 * 60 * 60 * 1000,
	};
	const webhook: WebhookOptions = {
		webhookSecret: options.webhookSecret,
		leaseSeconds: options.webhookLeaseSeconds ?? 300,
		onSubscriptionChange: options.onSubscriptionChange,
		on: options.on,
		logger: options.logger ?? console,
	};
	const remove = (ownerId: string) =>
		deleteCustomer(ctx, ownerId, {
			findOrphans: options.findOrphanCustomers ?? true,
			ownsUntagged: options.ownsUntaggedCustomers ?? false,
			logger: webhook.logger,
		});

	return {
		/** False until a secret key is set; hide billing UI on it. */
		enabled: stripe !== null,
		getOrCreateCustomer: (owner: BillingOwner): Promise<string> => getOrCreateCustomer(ctx, owner),
		findCustomerId: (ownerId: string): Promise<string | null> => findCustomerId(ctx, ownerId),
		createCheckoutSession: (input: CheckoutInput) =>
			createCheckoutSession(ctx, input, {
				prices,
				allowMultipleSubscriptions: options.allowMultipleSubscriptions ?? false,
			}),
		createPortalSession: (input: PortalInput) => createPortalSession(ctx, input),
		getEntitlement: (ownerId: string, now?: Date): Promise<Entitlement> =>
			getEntitlement(ctx, ownerId, entitlement, now),
		handleWebhook: (request: Request): Promise<Response> => handleWebhook(ctx, request, webhook),
		/** For an app that verifies events itself. */
		processEvent: (event: Stripe.Event): Promise<EventOutcome> => processEvent(ctx, event, webhook),
		/** Cancel everything before an owner (a user, a company) is deleted. Throws if it can't. */
		deleteCustomer: remove,
		/**
		 * For `createAuth({ deleteAccountData })` in `@kornorg/auth`:
		 *
		 *   deleteAccountData: billing.accountDeletion({ BlockedError: AccountDeletionBlockedError })
		 */
		accountDeletion(hook: AccountDeletionHookOptions = {}) {
			return async (account: { id: string }): Promise<void> => {
				try {
					await remove(account.id);
				} catch (err) {
					webhook.logger.error("billing: cancelling before account deletion failed", err);
					throw hook.BlockedError ? new hook.BlockedError(DELETION_BLOCKED_MESSAGE) : err;
				}
				await hook.then?.(account);
			};
		},
	};
}
