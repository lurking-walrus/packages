# Moving an app off its copied email code

For an app that has `src/lib/email/` and maybe `src/lib/support/` from the template. Do it in
one pull request. Wiring details are in the [README](./README.md).

## Before you start

List what your copy changed, and carry each change over:

| Your copy has | Use |
| --- | --- |
| Another From variable or a support address setting | `from`, `supportEmail` |
| An SES identity in another account or region | `ses.identityArn` |
| A configuration set | `ses.configurationSet` |
| Explicit AWS credentials, or the SES v1 client | `ses.credentials`; remove `@aws-sdk/client-ses` |
| `List-Unsubscribe` headers and unsubscribe tokens of your own | `list`; see "Old unsubscribe links" |
| Extra support categories | `categories` |
| Another way to deliver (a relay, another provider) | a custom `transport` |
| React Email or other HTML templates | keep them; pass `html` |
| A `delivered: false` or "is email configured" check | `mailer.delivers` |

## Steps

1. Install the package and add the tables to your Drizzle schema. `support_request` is
   unchanged, so if you have it, delete your definition and re-export the package's. Generate a
   migration: it should only create `email_suppression` and `email_send`. If it alters
   `support_request`, stop and compare the two definitions.
2. Replace `src/lib/email/index.ts` with the `makeMailer` file from the README and import it in
   `instrumentation.ts`.
3. Change calls to `sendEmail(...)` into `mailer.sendEmail(...)`. Differences:
   - `text` alone still works and now gets an HTML part with your brand.
   - A line break in `to`, `subject` or `replyTo` now throws.
   - The result can be `suppressed`. Don't report that as sent.
4. Make sure every place that runs a production build has `EMAIL_FROM` and `AWS_REGION`:
   production, previews, and CI jobs that run `next start`. They now refuse to start without.
   Check your deploy config (for SST, the `environment` block in `sst.config.ts`): the
   template's passes `AWS_REGION` but no `EMAIL_FROM`. The role also needs `ses:SendEmail`.
5. Replace `src/lib/support/actions.ts` with the action in the README and import the schema in
   the form from `@kornorg/email/support/schema`. Delete `anti-spam.ts`, `schema.ts` and their
   tests. Keep your form and page.
6. Set `clientIp`: name the header that holds the visitor's address in your setup, and for
   `x-forwarded-for` also `trustedProxyHops` (README, "The visitor's address"). It is required.
   Saved rate-limit hashes may differ for an hour.
7. Add the events route, the SNS topic and, for `list` mail, the unsubscribe route.
8. Add `defineEmailSuite` to your tests, run them, then delete the old code and its tests.
9. Update your account deletion for `email_suppression` (see "Personal data" in the README).

## Old unsubscribe links

Mail already delivered points at your old route. Keep that route until those messages are old
enough not to matter (at least 30 days), and have it call
`suppressions.add({ email, list, reason: "unsubscribe" })`. Before sending the first message
through the package, copy existing opt-outs into `email_suppression` the same way, or keep
filtering on your own preference table.

## Check before merging

- With `NODE_ENV=production` and no `EMAIL_FROM`, the server does not start.
- A sign-up or password reset in development prints the link.
- The support form stores a row and, on a deployed preview, reaches the support inbox.
