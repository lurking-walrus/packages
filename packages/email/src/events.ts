/**
 * SES bounce and complaint notifications, delivered by SNS to a route in the app. The route is
 * public, so every message must carry a valid SNS signature and come from one of the app's own
 * topics before anything is written.
 */
import { createPublicKey, createVerify } from "node:crypto";
import { EmailConfigError } from "./errors";
import type { SuppressionReason, SuppressionStore } from "./stores";

export type SnsMessage = {
	Type: string;
	MessageId: string;
	TopicArn: string;
	Message: string;
	Timestamp: string;
	Signature: string;
	SignatureVersion: string;
	SigningCertURL: string;
	Subject?: string;
	SubscribeURL?: string;
	Token?: string;
};

const SNS_HOST = /^sns\.[a-z0-9-]+\.amazonaws\.com(\.cn)?$/;

export function isSnsUrl(value: string): boolean {
	try {
		const url = new URL(value);
		return (
			url.protocol === "https:" &&
			url.port === "" &&
			url.username === "" &&
			url.password === "" &&
			SNS_HOST.test(url.hostname)
		);
	} catch {
		return false;
	}
}

/** The exact text SNS signs. */
export function snsStringToSign(message: SnsMessage): string {
	const fields =
		message.Type === "Notification"
			? ["Message", "MessageId", "Subject", "Timestamp", "TopicArn", "Type"]
			: ["Message", "MessageId", "SubscribeURL", "Timestamp", "Token", "TopicArn", "Type"];
	return fields
		.filter((f) => message[f as keyof SnsMessage] !== undefined)
		.map((f) => `${f}\n${message[f as keyof SnsMessage]}\n`)
		.join("");
}

const certificates = new Map<string, string>();

async function fetchCertificate(url: string): Promise<string> {
	const cached = certificates.get(url);
	if (cached) return cached;
	const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(5000) });
	if (!response.ok) throw new Error("certificate unavailable");
	const pem = await response.text();
	if (certificates.size > 20) certificates.clear();
	certificates.set(url, pem);
	return pem;
}

export async function verifySnsSignature(
	message: SnsMessage,
	getCertificate: (url: string) => Promise<string> = fetchCertificate,
): Promise<boolean> {
	const algorithm = { "1": "RSA-SHA1", "2": "RSA-SHA256" }[message.SignatureVersion];
	if (!algorithm || !isSnsUrl(message.SigningCertURL)) return false;
	if (!new URL(message.SigningCertURL).pathname.endsWith(".pem")) return false;
	try {
		const key = createPublicKey(await getCertificate(message.SigningCertURL));
		return createVerify(algorithm)
			.update(snsStringToSign(message), "utf8")
			.verify(key, message.Signature, "base64");
	} catch {
		return false;
	}
}

type SesEvent = {
	notificationType?: string;
	eventType?: string;
	bounce?: { bounceType?: string; bouncedRecipients?: { emailAddress?: string }[] };
	complaint?: {
		complaintFeedbackType?: string;
		complainedRecipients?: { emailAddress?: string }[];
	};
};

/** The addresses an SES event says to stop emailing. Temporary bounces are ignored. */
export function suppressionsFromSesEvent(
	event: SesEvent,
): { email: string; reason: SuppressionReason }[] {
	const kind = event.notificationType ?? event.eventType;
	let recipients: { emailAddress?: string }[] = [];
	let reason: SuppressionReason = "bounce";
	if (kind === "Bounce" && event.bounce?.bounceType === "Permanent") {
		recipients = event.bounce.bouncedRecipients ?? [];
	} else if (kind === "Complaint" && event.complaint?.complaintFeedbackType !== "not-spam") {
		recipients = event.complaint?.complainedRecipients ?? [];
		reason = "complaint";
	}
	return recipients.flatMap(({ emailAddress }) => {
		const email = /<([^<>]+)>\s*$/.exec(emailAddress ?? "")?.[1] ?? emailAddress;
		return email ? [{ email, reason }] : [];
	});
}

const MAX_BODY = 512 * 1024;
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

export function createSesWebhookHandler(options: {
	/** The app's own SNS topics. A valid signature alone only proves it came from SNS. */
	topicArns: string[];
	suppressions: SuppressionStore;
	/** For tests. Default: fetch from the SNS host named in the message. */
	getCertificate?: (url: string) => Promise<string>;
	/** For tests. Confirms an SNS subscription by opening its URL. */
	confirmSubscription?: (url: string) => Promise<void>;
}): (request: Request) => Promise<Response> {
	if (options.topicArns.length === 0 || options.topicArns.some((arn) => !arn)) {
		throw new EmailConfigError("The SES webhook needs the ARN of each SNS topic it accepts.");
	}
	const confirm =
		options.confirmSubscription ??
		(async (url: string) => {
			const response = await fetch(url, {
				redirect: "error",
				signal: AbortSignal.timeout(5000),
			});
			if (!response.ok) throw new Error("subscription not confirmed");
		});
	const reply = (status: number) => new Response(null, { status });

	return async (request) => {
		const body = await request.text();
		if (body.length > MAX_BODY) return reply(413);
		let message: SnsMessage;
		try {
			message = JSON.parse(body) as SnsMessage;
		} catch {
			return reply(400);
		}
		if (!message || typeof message.Message !== "string") return reply(400);
		if (!options.topicArns.includes(message.TopicArn)) return reply(403);
		if (!(await verifySnsSignature(message, options.getCertificate))) return reply(403);
		// Stops an old captured message from being replayed later.
		if (!(Math.abs(Date.now() - Date.parse(message.Timestamp)) <= MAX_AGE_MS)) return reply(403);

		if (message.Type === "SubscriptionConfirmation") {
			if (!message.SubscribeURL || !isSnsUrl(message.SubscribeURL)) return reply(400);
			await confirm(message.SubscribeURL);
			return reply(200);
		}
		if (message.Type !== "Notification") return reply(200);

		let event: SesEvent;
		try {
			event = JSON.parse(message.Message) as SesEvent;
		} catch {
			return reply(200);
		}
		try {
			for (const entry of suppressionsFromSesEvent(event ?? {})) {
				await options.suppressions.add(entry);
			}
		} catch {
			// SNS delivers it again. The error is dropped because it can quote the address.
			return reply(500);
		}
		return reply(200);
	};
}
