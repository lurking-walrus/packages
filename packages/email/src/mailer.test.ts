import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EmailConfigError, EmailInputError, EmailSendError } from "./errors";
import { createMailer, type MailerOptions, type SendEmailInput } from "./mailer";
import { htmlToText } from "./templates";
import { memorySendLedger, memorySuppressionStore, testTransport } from "./testing";
import type { SesClientLike } from "./transports";
import { createUnsubscribeToken, readUnsubscribeToken } from "./unsubscribe";

const brand = { name: "Demo", footer: "Demo, 1 Example Road" };
const secret = "s".repeat(32);
const base = { brand, from: "Demo <noreply@demo.dev>" } satisfies MailerOptions;
const message = { to: "ada@demo.dev", subject: "Hello", text: "Hi there" };

afterEach(() => {
	vi.unstubAllEnvs();
});

function ses(...results: (Error | object)[]) {
	const inputs: Record<string, unknown>[] = [];
	const client: SesClientLike = {
		async send(command) {
			inputs.push(command.input as unknown as Record<string, unknown>);
			const next = results.shift() ?? { MessageId: "m1" };
			if (next instanceof Error) throw next;
			return next;
		},
	};
	return { client, inputs };
}

const fail = (name: string, extra: object = {}) =>
	Object.assign(new Error(`rejected ada@demo.dev ${name}`), { name, ...extra });
const noSleep = { sleep: async () => {} };

describe("production setup", () => {
	it.each([
		["no sender", { brand, production: true, ses: { region: "us-east-1" } }],
		["no region", { ...base, production: true }],
		["a placeholder sender", { ...base, production: true, from: "noreply@example.com" }],
		["a local transport", { ...base, production: true, transport: testTransport() }],
	])("fails at start with %s", (_name, options) => {
		expect(() => createMailer(options)).toThrow(EmailConfigError);
	});

	it("treats NODE_ENV=production as production", () => {
		vi.stubEnv("NODE_ENV", "production");
		expect(() => createMailer({ brand })).toThrow(EmailConfigError);
	});

	it("does not throw during a build, and still never falls back to the console", async () => {
		vi.stubEnv("NODE_ENV", "production");
		vi.stubEnv("NEXT_PHASE", "phase-production-build");
		const info = vi.spyOn(console, "info").mockImplementation(() => {});
		await expect(createMailer({ brand }).sendEmail(message)).rejects.toThrow("NotConfigured");
		expect(info).not.toHaveBeenCalled();
		info.mockRestore();
	});

	it("never reaches SES in a test run without an injected client", async () => {
		const info = vi.spyOn(console, "info").mockImplementation(() => {});
		const mailer = createMailer({ ...base, ses: { region: "us-east-1" } });
		expect(mailer.delivers).toBe(false);
		info.mockRestore();
	});
});

describe("local mode", () => {
	it("appends the message to a file", async () => {
		const dir = await mkdtemp(join(tmpdir(), "email-"));
		const localFile = join(dir, "mail.txt");
		await createMailer({ brand, localFile }).sendEmail(message);
		expect(await readFile(localFile, "utf8")).toContain("Hi there");
		await rm(dir, { recursive: true });
	});
});

describe("sending", () => {
	it("maps a message to SES v2 with both parts, escaped", async () => {
		const { client, inputs } = ses();
		const mailer = createMailer({
			...base,
			ses: {
				client,
				identityArn: "arn:aws:ses:us-west-2:123456789012:identity/demo.dev",
				configurationSet: "demo",
			},
		});
		const result = await mailer.sendEmail({
			...message,
			replyTo: "bo@demo.dev",
			blocks: [{ type: "quote", text: '<img src=x onerror="a()">' }],
			text: undefined,
		});
		expect(result).toEqual({ status: "sent", messageId: "m1" });
		expect(inputs[0]).toMatchObject({
			FromEmailAddress: "Demo <noreply@demo.dev>",
			ConfigurationSetName: "demo",
			ReplyToAddresses: ["bo@demo.dev"],
			Destination: { ToAddresses: ["ada@demo.dev"] },
		});
		const simple = (
			inputs[0] as { Content: { Simple: { Body: Record<string, { Data: string }> } } }
		).Content.Simple;
		expect(simple.Body.Html?.Data).not.toContain("<img");
		expect(simple.Body.Html?.Data).toContain("&lt;img");
		expect(simple.Body.Text?.Data).toContain("> <img");
	});

	it("generates text from the app's own HTML", async () => {
		const transport = testTransport();
		await createMailer({ ...base, transport }).sendEmail({
			to: message.to,
			subject: "s",
			html: '<head><style>p{}</style></head><p>One &amp; two</p><a href="https://demo.dev/x">Go</a>',
		});
		expect(transport.sent[0]?.text).toBe("One & two\nGo (https://demo.dev/x)");
	});

	it.each<Partial<SendEmailInput>>([
		{ to: "ada@demo.dev\r\nBcc: x@demo.dev" },
		{ to: "ada@demo.dev, x@demo.dev" },
		{ to: "Ada <ada@demo.dev>" },
		{ subject: "a\nb" },
		{ replyTo: "a@demo.dev>,<b@demo.dev" },
		{ headers: { "X-Tag": "a\r\nBcc: x@demo.dev" } },
		{ headers: { Bcc: "x@demo.dev" } },
	])("refuses header injection: %j", async (bad) => {
		const transport = testTransport();
		const mailer = createMailer({ ...base, transport });
		await expect(mailer.sendEmail({ ...message, ...bad })).rejects.toThrow(EmailInputError);
		expect(transport.sent).toHaveLength(0);
	});
});

describe("retries", () => {
	it("retries throttling and then sends", async () => {
		const { client, inputs } = ses(fail("TooManyRequestsException"));
		const mailer = createMailer({ ...base, ses: { client }, retry: noSleep });
		expect((await mailer.sendEmail(message)).status).toBe("sent");
		expect(inputs).toHaveLength(2);
	});

	it.each([
		["a server error", fail("InternalFailure", { $metadata: { httpStatusCode: 500 } })],
		["a timeout", fail("TimeoutError")],
		["a reset connection", fail("Error", { code: "ECONNRESET" })],
	])("does not retry %s, and keeps the key claimed", async (_name, error) => {
		const { client, inputs } = ses(error);
		const ledger = memorySendLedger();
		const mailer = createMailer({ ...base, ses: { client }, ledger, retry: noSleep });
		const keyed = { ...message, idempotencyKey: "k" };
		await expect(mailer.sendEmail(keyed)).rejects.toMatchObject({ notSent: false });
		expect(await mailer.sendEmail(keyed)).toEqual({ status: "duplicate" });
		expect(inputs).toHaveLength(1);
	});

	it("releases the key when the message certainly did not leave", async () => {
		const { client } = ses(fail("MessageRejected", { $metadata: { httpStatusCode: 400 } }));
		const mailer = createMailer({ ...base, ses: { client }, ledger: memorySendLedger() });
		const keyed = { ...message, idempotencyKey: "k" };
		await expect(mailer.sendEmail(keyed)).rejects.toThrow(EmailSendError);
		expect((await mailer.sendEmail(keyed)).status).toBe("sent");
		expect((await mailer.sendEmail(keyed)).status).toBe("duplicate");
		expect((await mailer.sendEmail({ ...keyed, to: "bo@demo.dev" })).status).toBe("sent");
	});

	it("reports a send as sent even when the ledger can't record it", async () => {
		const ledger = memorySendLedger();
		ledger.markSent = async () => {
			throw new Error("down");
		};
		const mailer = createMailer({ ...base, transport: testTransport(), ledger });
		const result = await mailer.sendEmail({ ...message, idempotencyKey: "k" });
		expect(result.status).toBe("sent");
	});

	it("keeps addresses and content out of errors and events", async () => {
		const events: unknown[] = [];
		const logs = ["log", "info", "warn", "error"].map((m) =>
			vi.spyOn(console, m as "log").mockImplementation(() => {}),
		);
		const { client } = ses(fail("MessageRejected", { $metadata: { httpStatusCode: 400 } }));
		const mailer = createMailer({ ...base, ses: { client }, onEvent: (e) => events.push(e) });
		const error = await mailer.sendEmail(message).catch((e: Error) => e);
		await mailer.sendEmail(message);
		const seen = JSON.stringify([events, String(error), (error as Error).stack, error]);
		for (const secretText of ["ada@demo.dev", "Hello", "Hi there"]) {
			expect(seen).not.toContain(secretText);
		}
		for (const spy of logs) {
			expect(spy).not.toHaveBeenCalled();
			spy.mockRestore();
		}
	});
});

describe("list mail", () => {
	const setup = () => {
		const transport = testTransport();
		const suppressions = memorySuppressionStore();
		const mailer = createMailer({
			...base,
			transport,
			suppressions,
			unsubscribe: { url: "https://demo.dev/api/unsubscribe", secret },
		});
		return { transport, suppressions, mailer };
	};

	it("adds one-click headers and a visible link with no address in it", async () => {
		const { mailer, transport } = setup();
		await mailer.sendEmail({ ...message, list: "digest" });
		const sent = transport.sent[0];
		expect(sent?.headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
		const url = new URL((sent?.headers["List-Unsubscribe"] ?? "").slice(1, -1));
		expect(url.href).not.toContain("ada");
		expect(readUnsubscribeToken(secret, url.searchParams.get("token") ?? "")).toEqual({
			email: "ada@demo.dev",
			list: "digest",
		});
		expect(sent?.text).toContain(`Unsubscribe: ${url.href}`);
		expect(sent?.html).toContain(">Unsubscribe</a></p></body>");
	});

	it("fills a placeholder the app wrote, but not one a user typed into a block", async () => {
		const { mailer, transport } = setup();
		await mailer.sendEmail({
			to: message.to,
			subject: "s",
			list: "digest",
			html: '<a href="{{unsubscribeUrl}}">stop</a>',
		});
		expect(transport.sent[0]?.html).not.toContain("{{");
		expect(transport.sent[0]?.text).not.toContain("{{");
		await mailer.sendEmail({
			to: message.to,
			subject: "s",
			list: "digest",
			blocks: [{ type: "quote", text: "{{unsubscribeUrl}}" }],
		});
		expect(transport.sent[1]?.html).toContain("{{unsubscribeUrl}}");
	});

	it("fills a placeholder in plain text in both parts", async () => {
		const { mailer, transport } = setup();
		const text = "Stop: {{unsubscribeUrl}}";
		await mailer.sendEmail({ to: message.to, subject: "s", text, list: "digest" });
		expect(transport.sent[0]?.text).not.toContain("{{");
		expect(transport.sent[0]?.html).not.toContain("{{");
	});

	it("keeps a database error's address out of the error it throws", async () => {
		const { mailer, suppressions } = setup();
		suppressions.find = async () => {
			throw new Error("Failed query, params: ada@demo.dev");
		};
		const error = await mailer.sendEmail(message).catch((e: Error) => e);
		expect(String(error)).toContain("SuppressionLookupFailed");
		expect(String(error)).not.toContain("ada@demo.dev");
	});

	it("holds back by reason", async () => {
		const { mailer, suppressions } = setup();
		await suppressions.add({ email: "ADA@demo.dev", reason: "complaint" });
		expect((await mailer.sendEmail({ ...message, list: "digest" })).status).toBe("suppressed");
		expect((await mailer.sendEmail(message)).status).toBe("sent");
		await suppressions.add({ email: message.to, reason: "bounce" });
		expect((await mailer.sendEmail(message)).status).toBe("suppressed");
	});

	it("needs unsubscribe settings", async () => {
		const mailer = createMailer({ ...base, transport: testTransport() });
		await expect(mailer.sendEmail({ ...message, list: "digest" })).rejects.toThrow(
			EmailConfigError,
		);
	});

	it("rejects altered tokens and accepts an older secret", () => {
		const token = createUnsubscribeToken(secret, { email: "a@demo.dev", list: "l" });
		const altered = `${token.slice(0, -2)}${token.endsWith("AA") ? "BB" : "AA"}`;
		expect(readUnsubscribeToken(secret, altered)).toBeNull();
		expect(readUnsubscribeToken("x".repeat(32), token)).toBeNull();
		expect(readUnsubscribeToken(["x".repeat(32), secret], token)?.list).toBe("l");
		expect(() => createUnsubscribeToken("short", { email: "", list: "" })).toThrow();
	});
});

describe("htmlToText", () => {
	it("keeps words and links, and drops what is not text", () => {
		expect(
			htmlToText(
				'<head><title>x</title></head><!-- no --><p>a < b, <a href="https://demo.dev/x">read <b>this</b></a></p><ul><li>one</li></ul>',
			),
		).toBe("a < b, read this (https://demo.dev/x)\n\n- one");
	});

	it("does not assemble markup from what is left of other markup", () => {
		expect(htmlToText("<<b></b>script>alert(1)<</b>/script>after")).not.toContain("<script");
		expect(htmlToText("<!<!-- -->-- hidden")).not.toContain("<!--");
		expect(htmlToText("before<script>never closed")).toBe("before");
	});
});
