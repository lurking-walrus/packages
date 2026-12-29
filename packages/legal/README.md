# @kornorg/legal

Cookie consent, terms acceptance and the parts around legal pages, for Lurking Walrus Next.js
apps. **Behaviour is shared, words are not**: every sentence, label and link text comes from
the app, so an update never changes what an app's pages say. Using it does not make an app
compliant with any law.

Design: [typescript-template#178](https://github.com/lurking-walrus/typescript-template/issues/178).

## Install

```bash
pnpm add --save-exact @kornorg/legal
pnpm add @kornorg/design-system   # peer, if not already there
```

Node 24 or later. ESM only. Apps with an existing copy of this code: see
[MIGRATING.md](./MIGRATING.md).

## Entry points

| Import | What it is | Runs |
| --- | --- | --- |
| `@kornorg/legal` | Config check, consent rules, terms version | anywhere |
| `@kornorg/legal/client` | Banner, settings dialog, script gate, terms dialog | browser |
| `@kornorg/legal/ui` | Disclosure notice, footer links, page frame | server or browser |
| `@kornorg/legal/server` | `readConsent(headers, config)` | server |
| `@kornorg/legal/schema` | Optional `legal_acceptance` table (needs `drizzle-orm`) | server |
| `@kornorg/legal/drizzle` | `createTermsStore()` (needs `drizzle-orm`) | server |
| `@kornorg/legal/testing` | `describeLegalKit()` for Vitest | tests |
| `@kornorg/legal/testing/browser` | `expectNothingBeforeConsent()` for Playwright | tests |
| `@kornorg/legal/styles.css` | Styles on the design system's tokens | |

## Wire it up

### 1. Config

```ts
// src/content/legal/config.ts
import { defineLegalConfig } from "@kornorg/legal";

export const LEGAL_VERSION = "1.0";
export const legalConfig = defineLegalConfig({
	companyName: "...",
	contactEmail: "...",
	privacyEmail: "...",
	effectiveDate: "...",
	lastUpdated: "...",
	// plus anything else the app's pages print
});
```

```ts
// src/content/legal/consent.ts
import { defineConsent } from "@kornorg/legal";

export const consentConfig = defineConsent({
	// Leave categories out if the app sets only strictly necessary cookies: it gets a notice.
	categories: [{ id: "analytics", cookies: ["ph_"] }],
});
```

| Setting | Default | Meaning |
| --- | --- | --- |
| `categories[].id` | | Name stored in the choice |
| `categories[].honorGpc` | `true` | Global Privacy Control switches it off |
| `categories[].cookies` | | Cookie name prefixes to expire on refusal |
| `version` | `1` | Bump to ask everyone again |
| `cookieName` | `consent` | |
| `storage` | `"cookie"` | `"localStorage"`, for a notice only: see below |
| `maxAgeDays` | `180` | |
| `domain` | host only | Share one choice across subdomains |
| `legacy` | | What the app's previous banner stored |

### 2. Banner and scripts

```tsx
// src/app/layout.tsx
import "@kornorg/design-system/themes/modern-neutral.css";
import "@kornorg/legal/styles.css";
import { ConsentBanner, ConsentProvider, ConsentScript, ConsentSettings } from "@kornorg/legal/client";

<ConsentProvider config={consentConfig}>
	{children}
	<ConsentScript category="analytics" src="https://analytics.vendor.test/script.js" />
	<ConsentBanner text={bannerText} />
	<ConsentSettings text={settingsText} />
</ConsentProvider>
```

- `bannerText`: `label`, `message`, then `acknowledge` (notice) or `acceptAll`, `rejectAll`
  and optionally `customize`.
- `settingsText`: `title`, `description?`, `save`, `cancel`, `gpc`, and
  `categories.<id>.{label, description}`.
- Put `<ConsentSettingsButton>` in the footer so a choice can be changed.
- An SDK imported as a module starts from `useConsent("analytics")`; import it dynamically
  inside that effect so it does not load before the choice.
- With a Content-Security-Policy, allow the vendor's hosts, and pass `nonce` for inline
  `code` (prefer `src`).
- Withdrawing expires the category's cookies and reloads the page, because a script that ran
  cannot be unloaded. `onRevoke` and `reloadOnRevoke` change that; pass them from a client
  component.
- The server renders neither banner nor scripts; both appear after hydration, so static pages
  stay static. The bottom banner is fixed, so leave room under the footer.
- The choice is a first-party cookie. Check that the app's cookie page says so.
- A notice with no categories can set `storage: "localStorage"` instead. No cookie is then ever
  set, which also avoids Safari's 7 day limit on cookies set by script, but the server cannot
  tell that the notice was dismissed. An existing dismissal carries over when you switch either
  way. With storage blocked, the notice stays dismissed for that page only.

On the server, before sending anything optional:

```ts
import { hasConsent } from "@kornorg/legal/server";

if (hasConsent(await headers(), consentConfig, "analytics")) await sendEvent();
```

### 3. Terms versions

`@kornorg/auth` refuses a sign-up without the current `legalVersion` and stores it on `user`.
This package asks again when the version changes.

```ts
// src/db/schema.ts (optional: keeps every acceptance, not only the latest)
import { legalAcceptanceTable } from "@kornorg/legal/schema";

export const legalAcceptance = legalAcceptanceTable(() => user.id);
```

Then `pnpm db:generate` and migrate. The rows go when the user row is deleted.

```ts
// server
import { createTermsStore } from "@kornorg/legal/drizzle";

export const terms = createTermsStore({ db, users: user, version: LEGAL_VERSION, history: legalAcceptance });
// signed-in layout:  if (await terms.needsAcceptance(session.user.id)) render the prompt
// server action:     await terms.accept(session.user.id, LEGAL_VERSION_SHOWN)
```

The user id comes from the session, and the time recorded is the server's. The prompt is
`<TermsDialog open text={...} documents={[...]} onAgree={...}>`; without `onCancel` it can
only be answered, so give a way out (a sign-out button) as `children`. Showing the prompt does
not block API access: check `needsAcceptance` in any action that must wait for it.
`useTermsAgreement()` is the same dialog before an account is created.

### 4. The static parts

```tsx
import { DisclosureNotice, LegalLinks, LegalPage } from "@kornorg/legal/ui";

<DisclosureNotice link={{ href: "/ai-disclosure", label: "..." }}>...</DisclosureNotice>
<LegalLinks label="..." links={[{ href: "/terms", label: "..." }]} linkComponent={Link} />
<LegalPage back={{ href: "/", label: "..." }} linkComponent={Link}>{children}</LegalPage>
```

## Prove it is wired

```ts
// src/__tests__/legal.test.ts
import { describeLegalKit } from "@kornorg/legal/testing";

describeLegalKit({ config: legalConfig, version: LEGAL_VERSION, consent: consentConfig });
```

It fails on a missing or placeholder config value and on a service the privacy page does not
name. `describeLegalKit` expects an unset choice to prompt, which holds for notice and
category configs alike.

A template repository has no real details yet. `template: true` reports its placeholder values as
a warning instead of failing; a missing value still fails. A literal `true` is copied into every
app made from the template, so tie it to something a new app changes:

```ts
import packageJson from "../../package.json";

describeLegalKit({
	config: legalConfig,
	version: LEGAL_VERSION,
	consent: consentConfig,
	template: packageJson.name === "my-template",
});
```

An app made from the template then fails until its details are filled in. Leave a literal `true`
only where unfilled details are intended.

```ts
// e2e/consent.spec.ts
import { expectNothingBeforeConsent } from "@kornorg/legal/testing/browser";

test("nothing optional loads before consent", async ({ page }) => {
	await expectNothingBeforeConsent(page, { url: "/", allowedCookies: ["better-auth."] });
});
```

It sees third-party hosts and cookies; name a self-hosted analytics path in `blocked`.

As a deploy guard, `checkLegalConfig(legalConfig)` returns the problems as a list.

### The audit

```bash
pnpm kornorg-legal audit [--privacy <file>]... [--ignore <service>]... [--json]
```

It reads `dependencies` in every `package.json`, names in `.env.example` and known script
hosts in the source, then looks for each service's name in the privacy files (by default the
usual privacy page and content files). Exit 1 means something is not named. It knows a fixed
list of services and cannot judge the wording, so a clean run is not a review. Use `--ignore`
for a dependency that receives no data.

## Taking updates

Pin the exact version. Dependabot opens a PR per release; merge it when the app's tests,
including the two above, pass. Read the release notes first.

## Stop using it

Copy `src/` from this package into the app (it is Apache-2.0), or replace it part by part. The data is
yours: the choice is a cookie with `v`, `t` and one `0`/`1` per category; acceptance is in
`user.legal_accepted_version` and `legal_accepted_at`; `legal_acceptance` is an ordinary table.
Then remove the dependency.
