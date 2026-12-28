# @kornorg/email

Email for Next.js apps on AWS: sending over SES v2, a base template, one-click unsubscribe,
bounce and complaint handling, and the server side of a support form. It runs inside your app,
on your database. The package logs nothing.

## Install

```bash
pnpm add --save-exact @kornorg/email
pnpm add @aws-sdk/client-sesv2 drizzle-orm zod
pnpm add -D vitest
```

Node 24 or newer.

| Entry point | Use it from |
| --- | --- |
| `@kornorg/email` | server code |
| `@kornorg/email/schema` | your Drizzle schema |
| `@kornorg/email/support` | the support form's server action |
| `@kornorg/email/support/schema` | the form, in the browser too |
| `@kornorg/email/testing` | your tests only |

## Wiring

### 1. Tables

Re-export what you use from your Drizzle schema, then generate the migration in your app.

```ts
export { emailSend, emailSuppression, supportRequest } from "@kornorg/email/schema";
```

### 2. The mailer

```ts
// src/lib/email.ts
import { createMailer, drizzleSendLedger, drizzleSuppressionStore } from "@kornorg/email";
import { db } from "@/db";
import { env } from "@/env";

export const suppressions = drizzleSuppressionStore(db);
export const ledger = drizzleSendLedger(db);

export function makeMailer(overrides = {}) {
	return createMailer({
		from: env.EMAIL_FROM,
		ses: { region: env.AWS_REGION },
		brand: { name: "My App", color: "#1d4ed8", footer: "My App" },
		suppressions,
		ledger,
		unsubscribe: env.UNSUBSCRIBE_SECRET
			? { url: `${env.NEXT_PUBLIC_APP_URL}/api/email/unsubscribe`, secret: env.UNSUBSCRIBE_SECRET }
			: undefined,
		...overrides,
	});
}

export const mailer = makeMailer();
```

Import it from `instrumentation.ts` so a bad setup stops the server when it starts, not at the
first password reset:

```ts
export async function register() {
	if (process.env.NEXT_RUNTIME === "nodejs") await import("@/lib/email");
}
```

| Setup | What happens |
| --- | --- |
| Production (`NODE_ENV=production`) without a sender or region, with an `example.com` sender, with a local transport, or with an `http` unsubscribe URL | Throws at start. `next build` doesn't throw; sending from that build does |
| Development without `from` and a region | Prints the message to the console, or appends it to `localFile` |
| Development with both | Sends through SES |
| `NODE_ENV=test` | Never reaches SES unless you pass `ses.client` |

A preview or CI server running a production build needs `EMAIL_FROM` and `AWS_REGION` too.
Console mode prints addresses and links by design; it can't run in production.

### 3. Sending

```ts
await mailer.sendEmail({
	to: user.email,
	subject: "Your export is ready",
	blocks: [
		{ type: "paragraph", text: "Your export is ready." },
		{ type: "button", label: "Download", url },
	],
});
```

- `blocks` become escaped HTML and plain text. Pass anything a person typed as a block.
  If you pass your own `html`, escaping it is up to you; the plain text is generated.
- One recipient per call. Line breaks in the recipient, subject or a header are refused.
- The result is `sent`, `suppressed` or `duplicate`. Failures throw `EmailSendError`, which
  holds the SES error name and nothing about the message or recipient.
- `onEvent` reports results for metrics, without addresses or content.

With `@kornorg/auth` (neither package depends on the other):

```ts
createAuth({
	...options,
	sendEmail: async (email) => {
		await mailer.sendEmail(email);
	},
});
```

### 4. Mail people can opt out of

Give it a `list`. It gets `List-Unsubscribe` one-click headers, a visible link, and is held
back from people who unsubscribed, complained or bounced. In your own HTML or text,
`{{unsubscribeUrl}}` places the link; otherwise it is added at the end. For marketing mail put
your postal address in the brand `footer`.

```ts
// src/app/api/email/unsubscribe/route.ts
import { createUnsubscribeHandler } from "@kornorg/email";
import { suppressions } from "@/lib/email";

export const { GET, POST } = createUnsubscribeHandler({
	secret: env.UNSUBSCRIBE_SECRET,
	suppressions,
});
```

The route must be reachable without signing in. To rotate the secret pass `[new, old]`; keep
the old one as long as old messages should still unsubscribe. To subscribe someone again, call
`suppressions.remove(email, { list, reason: "unsubscribe" })`.

### 5. Not sending the same thing twice

```ts
await mailer.sendEmail({ ...digest, idempotencyKey: `digest:${week}` });
```

The key is scoped to the recipient. Only throttling and failed connections are retried
automatically. If SES may have accepted a message (a timeout or server error), the key stays
used and the message is not sent again: a missed email is chosen over a double one. So is a
process that dies mid-send, which leaves its `email_send` row at `sending`. Delete old
`email_send` rows on whatever schedule suits you, longer than any job could retry.

### 6. Bounces and complaints

```ts
// src/app/api/email/events/route.ts
import { createSesWebhookHandler } from "@kornorg/email";

export const POST = createSesWebhookHandler({
	topicArns: [env.SES_EVENTS_TOPIC_ARN],
	suppressions,
});
```

It accepts only messages signed by SNS, from those topics, less than a day old. It confirms
the subscription itself. Permanent bounces stop all mail; complaints stop `list` mail.

### 7. The support form

The form's look stays in your app. Its server action:

```ts
"use server";
import { createSupportHandler, drizzleSupportStore, supportSchema } from "@kornorg/email/support";
import { headers } from "next/headers";

const handle = createSupportHandler({
	mailer,
	supportEmail: env.SUPPORT_EMAIL,
	store: drizzleSupportStore(db),
	ipSalt: env.BETTER_AUTH_SECRET,
	// Required. What your hosting sets; see below.
	clientIp: { header: "cloudfront-viewer-address" },
	turnstileSecret: env.TURNSTILE_SECRET_KEY,
	onError: (stage) => console.error(`[support] ${stage} failed`),
});

export const submitSupportRequest = actionClient
	.schema(supportSchema)
	.action(async ({ parsedInput }) => handle(parsedInput, { headers: await headers() }));
```

#### What to tell the person

| Result | Show |
| --- | --- |
| `{ ok: true, emailed: true }` | The message was sent. |
| `{ ok: true, emailed: false }` | Not that it was sent. Say the message was saved but the email to support did not go out, and give another way to reach you, such as your support address. |
| `{ ok: false, error }` | `error`, with the form still filled in so they can try again. |

With `emailed: false` the `support_request` row is the only copy, so read that table or alert on
`onError("email", ...)`. A honeypot hit answers `emailed: true`, so a bot learns nothing.

Defaults: 5 requests per address of the client and 3 per email address each hour. Other
categories: `categories` here and `createSupportSchema` in the form.

#### The visitor's address

`clientIp` is required, because only the app knows what stands in front of it. Name a header
that your CDN, load balancer or host sets itself and overwrites if a visitor sends it, and do
not leave the app reachable around that proxy.

| In front of the app | `clientIp` |
| --- | --- |
| CloudFront, forwarding `CloudFront-Viewer-Address` to the app | `{ header: "cloudfront-viewer-address" }` |
| A proxy or host that sets one address in its own header | `{ header: "<that header>" }` |
| Proxies that append to `X-Forwarded-For` | `{ header: "x-forwarded-for", trustedProxyHops: <how many are yours> }` |

Only the named header is read. When it holds no single address (local development, or a
setup mistake) the handler calls `onError("client-ip", ...)`, and all such requests share one
per-address limit. Check after deploying that this does not happen.

## SES setup

- Verify the sending **domain** (DKIM), set a custom MAIL FROM, publish DMARC, and ask for
  production access.
- The app's role needs `ses:SendEmail` on the identity, and on the configuration set if you
  use `ses.configurationSet`.
- For bounce handling, add an SNS event destination for `BOUNCE` and `COMPLAINT` to the
  configuration set, and subscribe your events route to the topic over HTTPS. Turn on
  `SignatureVersion` 2 for the topic.
- Keep the account-level suppression list on as well.
- From another account's identity, pass `ses.identityArn`.

## Personal data

`email_suppression` and `support_request` hold email addresses. Decide in your account
deletion what happens to them. Keeping a suppression after deletion is usually right; support
requests usually aren't. `email_send` holds only hashes.

## Proving it's wired

```ts
import { defineEmailSuite } from "@kornorg/email/testing";
import { createUnsubscribeHandler } from "@kornorg/email";

defineEmailSuite({
	createMailer: makeMailer,
	unsubscribe: { ...createUnsubscribeHandler({ secret, suppressions }), suppressions },
	ledger,
});
```

It never reaches SES. Run it against a test database, with your migrations applied, to prove
the tables are there. `@kornorg/email/testing` also has `testTransport()`, memory stores and
`createSnsSigner()` for testing your events route.

## Upgrading

Pin an exact version and let Dependabot open the pull request. Read the CHANGELOG section,
generate a migration if it says a table changed, and let your tests run the suite.

## How to stop using it

Copy the parts you need from `src/` into your app, replace the imports, and remove the
package. The tables are ordinary Drizzle tables in your own migrations, so keep or drop them.
Unsubscribe links in mail already sent keep working only if you keep the route, the token
format (`src/unsubscribe.ts`) and the secret.

## Not yet

Notification preferences, quiet hours, digests and web push. `list` and the suppression store
are where preferences will attach.
