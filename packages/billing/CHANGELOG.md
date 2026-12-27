# Changelog

All notable changes to `@kornorg/billing` are recorded here, newest first. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/).

## [0.1.1]

### Fixed

- Every export now also answers `require` (a `default` condition), so tools that load files that
  way, such as drizzle-kit and `tsx` in a CommonJS app, no longer fail with
  `ERR_PACKAGE_PATH_NOT_EXPORTED`.

## [0.1.0]

The first release: the Stripe billing code of `typescript-template` (its ADR-0013), as a
package an app pins instead of copying. Stripe API version `2026-11-18.endive`.

### Added

- `createBilling()`: customers, Checkout and portal sessions, a webhook route,
  `getEntitlement()`, and `deleteCustomer()` / `accountDeletion()`.
- `@kornorg/billing/schema`: `billingTables()` with the template's `customer` and
  `subscription` tables, four new columns and a `stripe_event` table.
- `@kornorg/billing/testing`: a fake Stripe, events and `checkBillingWiring()`.

### Changed from the copied code

- Each event is handled once; events out of order can't restore an older state.
- Requests made at once get one Stripe customer.
- Checkout refuses a second subscription for the same owner, and leaves one session open.
- Checkout sells only the prices in `plans` that are not in `retiredPrices`, and refuses a
  quantity below 1.
- Stripe customers carry the app's name, and deletion leaves other apps' customers alone.
- Account deletion is refused when the Stripe key can't see a running subscription's customer.
- The portal is refused when there is no customer, instead of creating one.
- The webhook answers 503, not 200, when billing is not configured.
- A paused collection is not entitled; a scheduled `cancel_at` shows as cancelling.
