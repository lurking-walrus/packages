/** `createMailer`: checks the setup when the app starts, then sends. */
import { EmailConfigError, EmailInputError, EmailSendError } from "./errors";
import { assertAddress, assertCustomHeaders, assertSender, assertSingleLine } from "./headers";
import type { SuppressionReason } from "./stores";
import { ledgerKey, type SendLedger, type SuppressionStore, suppressionFor } from "./stores";
import { type Brand, type EmailBlock, escapeHtml, htmlToText, renderEmail } from "./templates";
import {
	classifySesError,
	consoleTransport,
	fileTransport,
	type SesTransportOptions,
	sesTransport,
	type Transport,
} from "./transports";
import { createUnsubscribeToken, type UnsubscribeSecret, unsubscribeUrl } from "./unsubscribe";

/** Written in your own HTML or text where a list message's unsubscribe link belongs. */
export const UNSUBSCRIBE_PLACEHOLDER = "{{unsubscribeUrl}}";

export type SendEmailInput = {
	to: string;
	subject: string;
	/** Plain text. Built from `blocks` or `html` when left out. */
	text?: string;
	/** Your own HTML, for example from React Email. Built from `blocks` or `text` when left out. */
	html?: string;
	/** Content for the base template. Don't combine with `html`. */
	blocks?: EmailBlock[];
	replyTo?: string;
	headers?: Record<string, string>;
	/**
	 * Set it for anything a person can opt out of, for example "weekly-digest". The message
	 * then gets one-click unsubscribe and is held back from people who opted out or
	 * complained. Leave it unset only for transactional mail.
	 */
	list?: string;
	/**
	 * Sends at most once for this key and recipient, across retries and restarts. Needs a
	 * `ledger`.
	 */
	idempotencyKey?: string;
};

export type SendResult =
	| { status: "sent"; messageId?: string }
	| { status: "suppressed"; reason: SuppressionReason }
	/** This idempotency key was already used for this recipient. Nothing was sent now. */
	| { status: "duplicate" };

/** What `onEvent` reports. It never holds an address, a subject or any content. */
export type EmailEvent = {
	type: SendResult["status"] | "retry" | "failed" | "ledger-error";
	list?: string;
	messageId?: string;
	code?: string;
	attempt?: number;
};

export type MailerOptions = {
	/** `address` or `Name <address>` on a domain SES has verified. Required in production. */
	from?: string;
	/** Default "production" when `NODE_ENV` is. Local transports are refused there. */
	production?: boolean;
	ses?: SesTransportOptions;
	/** Replaces SES, or the console transport used when no sender is configured. */
	transport?: Transport;
	/** With no sender configured outside production, append mail here instead of printing it. */
	localFile?: string;
	brand: Brand;
	suppressions?: SuppressionStore;
	ledger?: SendLedger;
	/** Where the app mounted `createUnsubscribeHandler`, and the secret it uses. */
	unsubscribe?: { url: string; secret: UnsubscribeSecret };
	retry?: { attempts?: number; baseDelayMs?: number; sleep?: (ms: number) => Promise<void> };
	onEvent?: (event: EmailEvent) => void;
};

export type Mailer = {
	sendEmail: (input: SendEmailInput) => Promise<SendResult>;
	/** Whether mail actually leaves. False for the local transports. */
	delivers: boolean;
};

// A build imports server modules with NODE_ENV=production and none of the runtime settings.
const isBuild = () => process.env.NEXT_PHASE === "phase-production-build";

export function createMailer(options: MailerOptions): Mailer {
	const production = options.production ?? process.env.NODE_ENV === "production";
	const { from, ses, brand } = options;
	const senderAddress = from ? assertSender(from, "from") : undefined;
	const hasSes = Boolean(from && (ses?.region || ses?.identityArn || ses?.client));

	let problem: string | undefined;
	if (production) {
		if (!senderAddress) problem = "production has no sender: set `from`.";
		else if (/(^|[@.])(example\.(com|net|org)|test|invalid|localhost)$/i.test(senderAddress))
			problem = "production's sender is a placeholder address.";
		else if (options.transport?.local) problem = "a local transport can't be used in production.";
		else if (!options.transport && !hasSes)
			problem = "production has no SES region: set `ses.region`.";
		else if (options.unsubscribe && !options.unsubscribe.url.startsWith("https://"))
			problem = "the unsubscribe URL must use https in production.";
	}
	if (problem && !isBuild()) throw new EmailConfigError(`Email is not configured: ${problem}`);
	// Fails at start, not at the first digest.
	if (options.unsubscribe)
		createUnsubscribeToken(options.unsubscribe.secret, {
			email: "",
			list: "",
		});

	const local = () => (options.localFile ? fileTransport(options.localFile) : consoleTransport());
	let transport = options.transport;
	if (!transport) {
		if (problem) {
			transport = {
				send: async () => {
					throw new EmailSendError("NotConfigured", true);
				},
			};
		} else if (!hasSes) transport = local();
		// A test run never reaches SES, whatever the environment holds.
		else if (process.env.NODE_ENV === "test" && !ses?.client) transport = local();
		else transport = sesTransport(ses ?? {});
	}
	const active = transport;

	const attempts = options.retry?.attempts ?? 3;
	const baseDelay = options.retry?.baseDelayMs ?? 500;
	const sleep =
		options.retry?.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
	const emit = (event: EmailEvent) => {
		try {
			options.onEvent?.(event);
		} catch {
			// reporting must never change whether mail was sent
		}
	};

	async function deliver(message: Parameters<Transport["send"]>[0], list?: string) {
		for (let attempt = 1; ; attempt++) {
			try {
				return await active.send(message);
			} catch (error) {
				const failure =
					error instanceof EmailSendError ? { error, retry: false } : classifySesError(error);
				if (failure.retry && attempt < attempts) {
					emit({ type: "retry", list, code: failure.error.code, attempt });
					await sleep(baseDelay * 2 ** (attempt - 1) * (0.5 + Math.random() / 2));
					continue;
				}
				emit({ type: "failed", list, code: failure.error.code, attempt });
				throw failure.error;
			}
		}
	}

	function compose(input: SendEmailInput, unsubscribeLink: string | undefined) {
		if (input.blocks && input.html) {
			throw new EmailInputError("Give `blocks` or `html`, not both.");
		}
		const blocks =
			input.blocks ??
			(input.html === undefined && input.text !== undefined
				? [{ type: "paragraph" as const, text: input.text }]
				: undefined);
		const rendered = blocks ? renderEmail({ brand, blocks }) : undefined;
		let html = input.html ?? rendered?.html;
		let text = input.text ?? rendered?.text ?? (input.html ? htmlToText(input.html) : "");
		if (!html || !text) throw new EmailInputError("A message needs content.");

		if (unsubscribeLink) {
			// The placeholder is read only from HTML or text the app wrote. Blocks hold what
			// users typed, so the link is always appended to those.
			const own = !input.blocks;
			if (own && html.includes(UNSUBSCRIBE_PLACEHOLDER)) {
				html = html.replaceAll(UNSUBSCRIBE_PLACEHOLDER, escapeHtml(unsubscribeLink));
			} else {
				const link = `<p style="font-size:12px;text-align:center"><a href="${escapeHtml(unsubscribeLink)}">Unsubscribe</a></p>`;
				html = html.includes("</body>")
					? html.replace(/<\/body>(?![\s\S]*<\/body>)/, () => `${link}</body>`)
					: html + link;
			}
			text =
				own && text.includes(UNSUBSCRIBE_PLACEHOLDER)
					? text.replaceAll(UNSUBSCRIBE_PLACEHOLDER, unsubscribeLink)
					: `${text}\n\nUnsubscribe: ${unsubscribeLink}`;
		}
		return { html, text };
	}

	async function sendEmail(input: SendEmailInput): Promise<SendResult> {
		const to = assertAddress(input.to, "to");
		const subject = assertSingleLine(input.subject, "subject");
		if (!subject.trim()) throw new EmailInputError("A message needs a subject.");
		if (input.replyTo !== undefined) assertAddress(input.replyTo, "replyTo");
		const headers = { ...assertCustomHeaders(input.headers ?? {}) };
		const { list, idempotencyKey } = input;

		let link: string | undefined;
		if (list !== undefined) {
			assertSingleLine(list, "list");
			if (!list || list.length > 100) {
				throw new EmailInputError("`list` must be 1 to 100 characters.");
			}
			if (!options.unsubscribe || !options.suppressions) {
				throw new EmailConfigError(
					"Mail with a `list` needs the `unsubscribe` and `suppressions` options.",
				);
			}
			const token = createUnsubscribeToken(options.unsubscribe.secret, { email: to, list });
			link = unsubscribeUrl(options.unsubscribe.url, token);
			headers["List-Unsubscribe"] = `<${link}>`;
			headers["List-Unsubscribe-Post"] = "List-Unsubscribe=One-Click";
		}
		if (idempotencyKey !== undefined && !options.ledger) {
			throw new EmailConfigError("An `idempotencyKey` needs the `ledger` option.");
		}
		const content = compose(input, link);

		// Database errors quote their parameters, which here are addresses, so they're replaced.
		const stored = async <T>(code: string, query: Promise<T> | undefined) => {
			try {
				return await query;
			} catch {
				emit({ type: "failed", list, code });
				throw new EmailSendError(code, true);
			}
		};
		if (options.suppressions) {
			const entries = await stored("SuppressionLookupFailed", options.suppressions.find(to));
			const reason = suppressionFor(entries ?? [], list);
			if (reason) {
				emit({ type: "suppressed", list, code: reason });
				return { status: "suppressed", reason };
			}
		}

		const key = idempotencyKey === undefined ? undefined : ledgerKey(idempotencyKey, to);
		if (key && !(await stored("LedgerFailed", options.ledger?.claim(key)))) {
			emit({ type: "duplicate", list });
			return { status: "duplicate" };
		}

		let messageId: string | undefined;
		try {
			({ messageId } = await deliver(
				{
					from: from ?? `${brand.name.replace(/[<>,;"\r\n]/g, "")} <app@localhost>`,
					to,
					subject,
					...content,
					...(input.replyTo ? { replyTo: input.replyTo } : {}),
					headers,
				},
				list,
			));
		} catch (error) {
			// Keep the claim when the message may have left: missing one is better than two.
			if (key && error instanceof EmailSendError && error.notSent) {
				await options.ledger?.release(key).catch(() => emit({ type: "ledger-error", list }));
			}
			throw error;
		}
		// The message has left, so a ledger failure must not look like a send failure.
		if (key) {
			await options.ledger
				?.markSent(key, messageId)
				.catch(() => emit({ type: "ledger-error", list }));
		}
		emit({ type: "sent", list, messageId });
		return { status: "sent", messageId };
	}

	return { sendEmail, delivers: !active.local };
}
