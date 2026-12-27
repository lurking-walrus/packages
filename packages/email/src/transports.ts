/** Where a finished message goes: SES, or the console or a file while developing. */
import { appendFile } from "node:fs/promises";
import { SESv2Client, type SESv2ClientConfig, SendEmailCommand } from "@aws-sdk/client-sesv2";
import { EmailSendError } from "./errors";

export type OutgoingEmail = {
	from: string;
	to: string;
	subject: string;
	text: string;
	html: string;
	replyTo?: string;
	headers: Record<string, string>;
};

export type Transport = {
	/** True for a transport that doesn't deliver mail. Refused in production. */
	local?: boolean;
	/**
	 * Throw `EmailSendError` with `notSent: true` only when the message certainly did not leave.
	 * Any other error is treated as "may have been sent" and is never retried.
	 */
	send(message: OutgoingEmail): Promise<{ messageId?: string }>;
};

function format(message: OutgoingEmail): string {
	const headers = Object.entries(message.headers).map(([k, v]) => `${k}: ${v}\n`);
	return [
		"--- local email (not delivered) ---\n",
		`from: ${message.from}\nto: ${message.to}\n`,
		message.replyTo ? `reply-to: ${message.replyTo}\n` : "",
		`subject: ${message.subject}\n`,
		...headers,
		`\n${message.text}\n`,
	].join("");
}

/**
 * Local development only: prints the whole message, links included, so sign-up and password
 * reset work with no setup. `createMailer` refuses it in production.
 */
export function consoleTransport(write: (text: string) => void = console.info): Transport {
	return {
		local: true,
		async send(message) {
			write(format(message));
			return {};
		},
	};
}

/** Local development only: appends each message to a file. */
export function fileTransport(path: string): Transport {
	return {
		local: true,
		async send(message) {
			await appendFile(path, `${format(message)}\n`, { mode: 0o600 });
			return {};
		},
	};
}

/** The part of `SESv2Client` this package uses. */
export type SesClientLike = { send(command: SendEmailCommand): Promise<{ MessageId?: string }> };

export type SesTransportOptions = {
	region?: string;
	/** Send through this SES identity, in its own region, even from another account. */
	identityArn?: string;
	configurationSet?: string;
	/** Default: the SDK's provider chain, which on Lambda is the execution role. */
	credentials?: SESv2ClientConfig["credentials"];
	/** For tests. A real client passed here must set `maxAttempts: 1`. */
	client?: SesClientLike;
};

export function regionFromIdentityArn(arn: string): string | undefined {
	return /^arn:[a-z-]+:ses:([a-z0-9-]+):\d+:identity\/.+$/.exec(arn)?.[1];
}

// Errors that mean the request never reached SES.
const NEVER_CONNECTED = new Set(["ENOTFOUND", "ECONNREFUSED", "EAI_AGAIN"]);
const THROTTLED = new Set(["TooManyRequestsException", "ThrottlingException"]);

type ProviderError = {
	name?: string;
	code?: string;
	$metadata?: { httpStatusCode?: number };
};

export function classifySesError(error: unknown): { error: EmailSendError; retry: boolean } {
	const e = (error ?? {}) as ProviderError;
	const name = typeof e.name === "string" ? e.name : "Error";
	const status = e.$metadata?.httpStatusCode;
	const neverConnected = typeof e.code === "string" && NEVER_CONNECTED.has(e.code);
	const throttled = THROTTLED.has(name);
	const refused = status !== undefined && status >= 400 && status < 500;
	const notSent = neverConnected || throttled || refused || name === "CredentialsProviderError";
	return {
		error: new EmailSendError(neverConnected ? (e.code as string) : name, notSent),
		retry: neverConnected || throttled,
	};
}

export function sesTransport(options: SesTransportOptions): Transport {
	const region =
		(options.identityArn ? regionFromIdentityArn(options.identityArn) : undefined) ??
		options.region;
	let client = options.client;
	return {
		async send(message) {
			// maxAttempts 1: the SDK's own retry can deliver twice after a lost response.
			client ??= new SESv2Client({
				...(region ? { region } : {}),
				...(options.credentials ? { credentials: options.credentials } : {}),
				maxAttempts: 1,
			});
			const headers = Object.entries(message.headers).map(([Name, Value]) => ({
				Name,
				Value,
			}));
			const result = await client.send(
				new SendEmailCommand({
					FromEmailAddress: message.from,
					...(options.identityArn ? { FromEmailAddressIdentityArn: options.identityArn } : {}),
					...(options.configurationSet ? { ConfigurationSetName: options.configurationSet } : {}),
					Destination: { ToAddresses: [message.to] },
					...(message.replyTo ? { ReplyToAddresses: [message.replyTo] } : {}),
					Content: {
						Simple: {
							Subject: { Data: message.subject, Charset: "UTF-8" },
							Body: {
								Text: { Data: message.text, Charset: "UTF-8" },
								Html: { Data: message.html, Charset: "UTF-8" },
							},
							...(headers.length ? { Headers: headers } : {}),
						},
					},
				}),
			);
			return { messageId: result.MessageId };
		},
	};
}
