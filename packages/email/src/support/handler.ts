/**
 * The server side of the support form: honeypot, optional Turnstile, rate limits, storage, and
 * the email to the app's support inbox. Public by design, so anyone can reach support.
 */
import { createHash } from "node:crypto";
import { EmailConfigError } from "../errors";
import { singleLine } from "../headers";
import type { Mailer } from "../mailer";
import { assertClientIpSource, type ClientIpSource, clientIp, limitKey } from "./ip";
import { createSupportSchema, SUPPORT_CATEGORIES, type SupportInput } from "./schema";
import type { SupportStore } from "./store";

/**
 * `ok` means the request was taken. `emailed` says whether the email to the support inbox left:
 * when it is false, the stored row is the only copy.
 */
export type SupportResult = { ok: true; emailed: boolean } | { ok: false; error: string };

export type SupportRateLimit = { max: number; windowMs: number };

export type SupportHandlerOptions = {
	mailer: Mailer;
	/** The inbox that receives requests. */
	supportEmail: string;
	store: SupportStore;
	/** A server secret of at least 16 characters. Client addresses are stored only hashed. */
	ipSalt: string;
	categories?: readonly [string, ...string[]];
	rateLimits?: { perIp?: SupportRateLimit; perEmail?: SupportRateLimit };
	/** Turns on Turnstile. The form must then send `turnstileToken`. */
	turnstileSecret?: string;
	/** Where the visitor's address comes from, for the per-address limit. */
	clientIp: ClientIpSource;
	/** A failure the person isn't told about. The error never holds their address or message. */
	onError?: (stage: "client-ip" | "rate-limit" | "email", error: unknown) => void;
};

const HOUR = 60 * 60 * 1000;

async function turnstilePasses(secret: string, token: string | undefined, ip: string | undefined) {
	if (!token) return false;
	try {
		const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
			method: "POST",
			signal: AbortSignal.timeout(5000),
			body: new URLSearchParams({
				secret,
				response: token,
				...(ip ? { remoteip: ip } : {}),
			}),
		});
		return ((await response.json()) as { success?: boolean }).success === true;
	} catch {
		return false;
	}
}

export function createSupportHandler(options: SupportHandlerOptions) {
	if (options.ipSalt.length < 16) {
		throw new EmailConfigError("The support form needs a secret `ipSalt`.");
	}
	assertClientIpSource(options.clientIp);
	const schema = createSupportSchema(options.categories ?? SUPPORT_CATEGORIES);
	const perIp = options.rateLimits?.perIp ?? { max: 5, windowMs: HOUR };
	const perEmail = options.rateLimits?.perEmail ?? { max: 3, windowMs: HOUR };

	return async function handleSupportRequest(
		input: SupportInput,
		request: { headers: Headers },
	): Promise<SupportResult> {
		const parsed = schema.safeParse(input);
		if (!parsed.success) {
			return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the form." };
		}
		const { category, message, website, turnstileToken } = parsed.data;
		const name = singleLine(parsed.data.name, 100);
		// Lower-cased so the per-address limit can't be dodged by changing case.
		const email = parsed.data.email.toLowerCase();

		// Honeypot: pretend it worked, so the bot learns nothing.
		if (website) return { ok: true, emailed: true };

		const ip = clientIp(request.headers, options.clientIp);
		if (!ip) {
			// Nothing else is read instead. These requests share one limit until it is fixed.
			const { header } = options.clientIp;
			options.onError?.("client-ip", new Error(`No visitor address in ${header}.`));
		}
		if (
			options.turnstileSecret &&
			!(await turnstilePasses(options.turnstileSecret, turnstileToken, ip))
		) {
			return { ok: false, error: "Verification failed — please try again." };
		}

		const ipHash = createHash("sha256")
			.update(`${options.ipSalt}:${ip ? limitKey(ip) : "unknown"}`)
			.digest("hex");
		try {
			// Store first, then count with this row included: parallel requests can't all
			// slip under the limit, and this needs no transaction.
			const id = await options.store.insert({ name, email, category, message, ipHash });
			const now = Date.now();
			const [byIp, byEmail] = await Promise.all([
				options.store.count({ ipHash }, new Date(now - perIp.windowMs)),
				options.store.count({ email }, new Date(now - perEmail.windowMs)),
			]);
			if (byIp > perIp.max || byEmail > perEmail.max) {
				await options.store.delete(id);
				return { ok: false, error: "Too many messages — please try again later." };
			}
		} catch (error) {
			// The database error can carry the row's values, so only its name is passed on.
			options.onError?.("rate-limit", new Error((error as Error)?.name ?? "Error"));
			return { ok: false, error: "We can't take messages right now — please try again." };
		}

		// The request is stored, so a mail failure is not `ok: false`: `emailed` reports it.
		let emailed = false;
		try {
			const sent = await options.mailer.sendEmail({
				to: options.supportEmail,
				replyTo: email,
				subject: `[Support · ${category}] from ${name}`,
				blocks: [
					{ type: "quote", text: message },
					{ type: "paragraph", text: `From: ${name} (${email})\nCategory: ${category}` },
				],
			});
			emailed = sent.status === "sent";
			if (!emailed) {
				options.onError?.("email", new Error(`Support email ${sent.status}.`));
			}
		} catch (error) {
			options.onError?.("email", error);
		}
		return { ok: true, emailed };
	};
}
