/** The suite an app runs against its own wiring. It never reaches SES. */
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { EmailConfigError, EmailInputError } from "../errors";
import type { Mailer, MailerOptions } from "../mailer";
import type { SendLedger, SuppressionStore } from "../stores";
import { testTransport } from "./memory";

/** The options the suite overrides. Spread them last in the app's factory. */
export type EmailSuiteOverrides = Partial<
	Pick<MailerOptions, "transport" | "production" | "from" | "ses">
>;

export type EmailSuiteOptions = {
	/** The app's own factory, the one it uses in production. */
	createMailer: (overrides: EmailSuiteOverrides) => Mailer;
	/** The app's unsubscribe route and stores, when it sends mail with a `list`. */
	unsubscribe?: {
		POST: (request: Request) => Promise<Response>;
		suppressions: SuppressionStore;
	};
	/** The app's ledger, when it sends with an `idempotencyKey`. */
	ledger?: SendLedger;
};

export function defineEmailSuite(options: EmailSuiteOptions): void {
	const setup = () => {
		const transport = testTransport();
		const mailer = options.createMailer({
			transport,
			production: false,
			from: "App <noreply@app.example>",
		});
		return { transport, mailer };
	};
	const to = () => `suite-${randomUUID()}@app.example`;

	describe("@kornorg/email wiring", () => {
		it("refuses to start in production without a sender", () => {
			expect(() => options.createMailer({ production: true, from: "", ses: {} })).toThrow(
				EmailConfigError,
			);
		});

		it("refuses a local transport in production", () => {
			expect(() =>
				options.createMailer({
					production: true,
					from: "App <noreply@app.dev>",
					transport: testTransport(),
				}),
			).toThrow(EmailConfigError);
		});

		it("sends a sign-in shaped message with both a text and an HTML part", async () => {
			const { mailer, transport } = setup();
			const url = "https://app.example/verify?token=abc";
			const authEmail = {
				kind: "verify-email",
				to: to(),
				subject: "Verify your email",
				text: `Open this link:\n\n${url}`,
				url,
			};
			// The wrapper an app passes to `createAuth`.
			const sendAuthEmail: (email: typeof authEmail) => Promise<void> = async (email) => {
				await mailer.sendEmail(email);
			};
			await sendAuthEmail(authEmail);
			expect(transport.sent[0]?.text).toContain(url);
			expect(transport.sent[0]?.html).toContain(`href="${url}"`);
		});

		it("refuses a recipient or subject that would add headers", async () => {
			const { mailer, transport } = setup();
			await expect(
				mailer.sendEmail({ to: "a@app.example,b@app.example", subject: "s", text: "t" }),
			).rejects.toThrow(EmailInputError);
			await expect(
				mailer.sendEmail({ to: to(), subject: "s\r\nBcc: b@app.example", text: "t" }),
			).rejects.toThrow(EmailInputError);
			expect(transport.sent).toHaveLength(0);
		});

		const unsubscribe = options.unsubscribe;
		it.runIf(unsubscribe)("unsubscribes in one click and then holds mail back", async () => {
			if (!unsubscribe) return;
			const { mailer, transport } = setup();
			const message = { to: to(), subject: "Digest", text: "News", list: "suite" };
			expect((await mailer.sendEmail(message)).status).toBe("sent");
			const header = transport.sent[0]?.headers["List-Unsubscribe"] ?? "";
			const response = await unsubscribe.POST(
				new Request(header.slice(1, -1), {
					method: "POST",
					body: new URLSearchParams({ "List-Unsubscribe": "One-Click" }),
				}),
			);
			expect(response.status).toBe(200);
			expect((await mailer.sendEmail(message)).status).toBe("suppressed");
			await unsubscribe.suppressions.remove(message.to);
		});

		it.runIf(unsubscribe)("stops mail to an address that bounced", async () => {
			if (!unsubscribe) return;
			const { mailer, transport } = setup();
			const address = to();
			await unsubscribe.suppressions.add({ email: address, reason: "bounce" });
			const result = await mailer.sendEmail({ to: address, subject: "s", text: "t" });
			expect(result.status).toBe("suppressed");
			expect(transport.sent).toHaveLength(0);
			await unsubscribe.suppressions.remove(address);
		});

		it.runIf(options.ledger)("sends once for one idempotency key", async () => {
			const { mailer, transport } = setup();
			const message = { to: to(), subject: "s", text: "t", idempotencyKey: randomUUID() };
			await Promise.all([mailer.sendEmail(message), mailer.sendEmail(message)]);
			expect(transport.sent).toHaveLength(1);
		});
	});
}
