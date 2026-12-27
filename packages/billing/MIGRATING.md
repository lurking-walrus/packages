# Moving from the template's copied billing code

For an app with `src/lib/stripe/`, `src/app/api/webhooks/stripe/route.ts` and `customer` /
`subscription` tables. Your rows stay; nothing is backfilled.

## Before you start

- List every price id anyone still pays, retired ones too. They all go in `plans`.
- Note where your copy differs from the template: redirect URLs, extra Checkout options,
  extra webhook events, your own entitlement rules.
- Test-mode rows (`cus_…` made with a test key) break checkout after a move to live keys, and
  one with a running subscription stops that account being deleted. Delete them before going
  live.
- Retired prices go in `retiredPrices` as well, so nobody new can buy them.
- If your copy did not count `past_due` as paid, set `entitledStatuses`, or people whose
  payment failed gain access.
- Is this the only app on its Stripe account? Then set `ownsUntaggedCustomers: true`: your
  existing customers carry no app name. If not, leave it off, and check by hand the customers
  that deletion warns about.
- The package stops believing a row 3 days after its paid period. A subscriber whose renewal
  your old webhook missed would lose access at the switch. Find them first:

  ```sql
  SELECT id, status, current_period_end FROM subscription
  WHERE status IN ('active', 'trialing', 'past_due')
    AND current_period_end < now() - interval '3 days';
  ```

  For each that Stripe says is still running, edit its metadata in the Stripe Dashboard once the
  new webhook is live: that sends an event, and the row is read again. Until then set
  `periodEndGraceMs` high enough to cover them.

## Steps

1. Install and add the tables (README steps 1 and 2), replacing your `customer` and
   `subscription` definitions. The property names (`userId`, `stripeCustomerId`, …) are the
   same, so queries you keep still compile.
2. `drizzle-kit generate`. From the template's tables the migration should only be:

   ```sql
   CREATE TABLE "stripe_event" (...);
   ALTER TABLE "subscription" ADD COLUMN "quantity" integer;
   ALTER TABLE "subscription" ADD COLUMN "status_before" text;
   ALTER TABLE "subscription" ADD COLUMN "price_id_before" text;
   ALTER TABLE "subscription" ADD COLUMN "synced_at_us" bigint DEFAULT 0 NOT NULL;
   ```

   Stop and look if it drops or renames anything. Keep your own extra columns in the
   definition: if you have them, copy the package's table into your schema and add to it (with
   a uuid payer, pass it as `subscription as unknown as BillingTables["subscription"]`).
   Run the migration before deploying the new code. The old code runs unchanged on the new
   tables, so there is no need for downtime.
3. Replace the route with `export const POST = billing.handleWebhook;`. The URL and the two
   environment variables don't change.
4. Replace the actions' bodies; keep your sign-in check and redirect URLs:

   | Copied code | Package |
   | --- | --- |
   | `getOrCreateStripeCustomer({ userId, … })` | `billing.getOrCreateCustomer({ id, … })` |
   | checkout action | `billing.createCheckoutSession(…)`, extra options in `params` |
   | portal action | `billing.createPortalSession(…)`, only offered to subscribers |
   | dashboard query, `hasActiveSubscription` | `billing.getEntitlement(userId)` |
   | `deleteStripeCustomerFor(userId)` | `billing.accountDeletion(…)` or `billing.deleteCustomer(id)` |
   | `resolveSubscriptionFromEvent` | not needed |

5. Extra events and side effects go in `on` (by event type, for example one-time payments on
   `checkout.session.completed`) and `onSubscriptionChange` (mail, analytics; it gives the
   previous status and price).
6. Account deletion (README step 5). If your app has no way to delete an account yet, add it
   through `@kornorg/auth`; if an operator deletes users by hand, have them call
   `billing.deleteCustomer(id)` first. If you use better-auth's own `deleteUser`:

   ```ts
   beforeDelete: async (user) => {
   	try {
   		await billing.deleteCustomer(user.id);
   	} catch {
   		throw new APIError("BAD_REQUEST", { message: DELETION_BLOCKED_MESSAGE });
   	}
   },
   ```

7. Delete `src/lib/stripe/` and its tests; add the `checkBillingWiring` test.
8. In the Stripe Dashboard, add these events to the endpoint: `invoice.paid`,
   `invoice.payment_failed`, `customer.subscription.paused`,
   `customer.subscription.resumed`, `checkout.session.async_payment_succeeded`,
   `customer.deleted`. Any time will do: the copied route ignores events it doesn't know.
   Do it before relying on the package, since without `customer.deleted` a customer deleted in
   the Dashboard can't check out again.

Deploy to a test-mode environment first, and watch the endpoint's failed deliveries in Stripe
after the live deploy. The package answers 503 when a variable is missing, where the copied
route answered 200 and lost the event; Stripe retries for up to three days.

## Rolling back

Redeploy the previous version. Leave the new columns, the `stripe_event` table and the extra
endpoint events: the old code ignores them, its writes still work, and dropping them would only
break the next attempt. Subscribers, customers and prices in Stripe are untouched by either
direction. While rolled back:

- A row may say `paused`; the old code reads it as not subscribed, until Stripe's next event.
- The old code can again write events out of order. After you return to the package, the next
  event for a subscription corrects its row.
- Account deletion is the old code's again. If it doesn't cancel subscriptions, turn deletion
  off, or cancel by hand.

An account deleted through the package is gone from Stripe too: rolling back does not bring its
subscription back.

## Check what is already there

Do this once, reading only, then fix by hand.

- **Accounts deleted without cancelling.** In Stripe, list subscriptions that are not
  canceled and read each customer's `metadata.userId`. Any id with no row in your user table
  is still being billed for a deleted account: cancel it, and refund as you see fit.
- **Duplicate customers.** Two Stripe customers with the same `metadata.userId`: the one not
  in your `customer` table may hold a subscription your app never saw. Cancel or move it.

## Apps shaped differently

- **A company pays:** use `ownerColumn` and `ownerType`, and backfill one `customer` row per
  company with a Stripe customer before switching the webhook, or their events are ignored as
  unknown. Call `billing.deleteCustomer(companyId)` when a company is deleted.
- **A different subscription table:** write a migration that copies it into the new shape.
- **Without Drizzle:** not supported.
