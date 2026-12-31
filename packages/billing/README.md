# @kornorg/billing

Stripe subscription billing for apps on Drizzle and Postgres: customers without duplicates,
Checkout and portal sessions, a webhook handler that handles each event once, entitlements,
and cancellation when an account is deleted. A library: it runs in your app, on your
database. Prices, plan limits and billing pages stay yours.

## Install

```bash
pnpm add --save-exact @kornorg/billing
pnpm add stripe drizzle-orm
```

Node 24 or later. Any Drizzle Postgres driver, including Neon's HTTP driver: no interactive
transactions are used.

## Wire it up

1. Tables, in your schema, then generate and run your migration.

```ts
// src/db/schema.ts
import { billingTables } from "@kornorg/billing/schema";

export const { customer, subscription, stripeEvent } = billingTables({
	owner: () => user.id,
	// ownerColumn: "company_id", ownerType: "uuid"   when a company pays, not a person
});
```

2. One instance. A function, so tests can pass a fake Stripe.

```ts
// src/lib/billing.ts
import { type CreateBillingOptions, createBilling } from "@kornorg/billing";

export const makeBilling = (overrides: Partial<CreateBillingOptions> = {}) =>
	createBilling({
		db,
		tables: { customer, subscription, stripeEvent },
		app: "my-app", // written on this app's Stripe customers; never change it
		secretKey: env.STRIPE_SECRET_KEY, // billing is off until this is set
		webhookSecret: env.STRIPE_WEBHOOK_SIGNING_SECRET,
		plans: { pro: [env.STRIPE_PRICE_PRO, env.STRIPE_PRICE_PRO_ANNUAL] },
		...overrides,
	});
export const billing = makeBilling();
```

3. The webhook route. In Stripe, send it the events in `HANDLED_EVENTS`.

```ts
// src/app/api/webhooks/stripe/route.ts
export const POST = billing.handleWebhook;
```

4. Checkout, portal and entitlement. Check who is signed in first: the package trusts the
   owner id you give it. Build the two URLs from your own configured address, never from the
   request: the package does not check them and Stripe redirects to them.

```ts
const { url } = await billing.createCheckoutSession({
	owner: { id: user.id, email: user.email, name: user.name },
	priceId, // refused unless it is in `plans` and not in `retiredPrices`
	successUrl: `${appUrl}/dashboard?checkout=success`,
	cancelUrl: `${appUrl}/dashboard?checkout=cancelled`,
	// quantity, and params for anything else Checkout accepts
});
await billing.createPortalSession({ ownerId: user.id, returnUrl: `${appUrl}/dashboard` });
const { active, plan } = await billing.getEntitlement(user.id);
```

5. Account deletion. Do not skip this: without it, a deleted account keeps being charged.

```ts
// With @kornorg/auth
import { AccountDeletionBlockedError } from "@kornorg/auth";

createAuth({
	// ...
	deleteAccountData: billing.accountDeletion({
		BlockedError: AccountDeletionBlockedError,
		then: myOtherCleanup, // optional
	}),
});
```

Without it, call `await billing.deleteCustomer(ownerId)` before deleting the row, and delete
nothing if it throws. Do the same when a company or organization that pays is deleted.

## Promotion codes and cards

Every checkout the package creates:

- accepts promotion codes (`allow_promotion_codes: true`), unless you pass `discounts`:
  Stripe refuses the two together;
- asks for a card only when something is due (`payment_method_collection: "if_required"`),
  unless the checkout has a free trial (`subscription_data.trial_period_days` or `trial_end`),
  where Stripe's default still asks for one.

What you pass in `params` wins. So a live checkout can be tried for nothing with a one-use,
100% off promotion code, without a card. The package does not read the price, so it cannot
see a trial that is only set there: state a trial in `subscription_data`.

**A code that is free only for a while leaves a customer with no card.** With a "first month
free" code, nothing is due at checkout, so no card is asked for, and the second month's
invoice cannot be paid. The subscription goes `past_due`, which is entitled by default, and
stays there until your Stripe retry settings end it. Choose one:

- Offer the free month as a trial (`trial_period_days`) instead of a code, so a card is
  collected.
- Pass `payment_method_collection: "always"` if the app gives out such codes. A $0 checkout
  then asks for a card too.
- Keep the default, set Stripe to cancel the subscription when retries fail, and drop
  `past_due` from `entitledStatuses` if access must stop as soon as a payment fails.

A code for free access forever (coupon duration `forever`) has no such problem while it
covers the whole price.

## Prove it

```ts
import { checkBillingWiring, createFakeStripe } from "@kornorg/billing/testing";
import { POST } from "@/app/api/webhooks/stripe/route";

it("billing is wired", async () => {
	// Mock "@/lib/billing" so the route and the deletion hook use
	// makeBilling({ stripe: fake.stripe, webhookSecret: fake.webhookSecret,
	//   plans: { pro: ["price_test"] } }), on a test database holding one user.
	await checkBillingWiring({
		fake,
		billing,
		ownerId: testUserId,
		priceId: "price_test",
		webhook: POST,
		deleteAccount: (id) => deleteAccountData({ id }), // what the app really runs
	});
});
```

`createFakeStripe()` also makes events (created, updated, deleted, paid, payment failed,
checkout completed) and can fail any call. No Stripe key, live or test, is needed.

## How events are handled

- The signature is checked first. Billing not configured answers 503, so Stripe keeps the
  event.
- Each event is claimed with one conditional write. A second delivery answers 409 while the
  first is running and `duplicate` afterwards.
- A handler that fails releases the event; one that dies is taken over after
  `webhookLeaseSeconds` (default 300, keep it above your function's timeout).
- Order doesn't matter: the subscription is re-read from Stripe, and an older read never
  overwrites a newer one.
- The package's own writes are safe to repeat. Your `onSubscriptionChange` and `on`
  handlers can run again after a failure, so key side effects on `event.id`.

## Settings

| Option | Default |
| --- | --- |
| `entitledStatuses` | `active`, `trialing`, `past_due` |
| `retiredPrices` | none: prices in `plans` that checkout no longer sells |
| `periodEndGraceMs` | 3 days past the paid period, after which a row is not believed |
| `allowMultipleSubscriptions` | `false`: checkout refuses a second one |
| `findOrphanCustomers` | `true`: deletion also searches Stripe for customers with the owner's id and this `app`. Turn off if Customer Search is unavailable to your account (India) |
| `ownsUntaggedCustomers` | `false`: a customer with the owner's id but no `app` (made by the copied code) is left alone, with a warning in the log. Set `true` only if no other app uses this Stripe account |
| `webhookLeaseSeconds` | 300 |

A paused collection reads as status `paused`, which is not entitled. A retired price must
stay listed in `plans` while anyone pays it, or `plan` is `null` for them; list it in
`retiredPrices` too, or anyone can still buy it by sending its id.

Checkout keeps one session open per customer: starting another expires the older one. Of two
started at the same moment one stays open, and both callers are given its URL.

Deletion refuses, and the account stays, when Stripe fails or when the key belongs to a Stripe
account that doesn't have a customer whose subscription is still running. Remove the owner's row
straight after it: a checkout started in between makes a new customer, whose subscription
would go on after the account is gone.

The Stripe API version is pinned (`STRIPE_API_VERSION`); changing it is a release.
`stripe_event` rows hold no personal data; delete old ones when you like, keeping more than
30 days.

## Upgrade

Versions are pinned exactly. Read the CHANGELOG in the Dependabot pull request, run
`drizzle-kit generate` in case a column was added, and merge when your tests pass. Coming
from the template's copied code: [MIGRATING.md](./MIGRATING.md).

## How to stop using it

The tables and data are yours and stay. Copy this package's `src/` into your app (Apache-2.0), point
the imports at the copy, and remove the dependency. Or replace it, keeping the webhook URL,
the `customer` and `subscription` tables, and cancellation on account deletion.

## License

Apache-2.0
