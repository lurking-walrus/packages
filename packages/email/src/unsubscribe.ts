/**
 * One-click unsubscribe (RFC 8058). The link carries an encrypted, authenticated token, so
 * nobody can unsubscribe another person and no address shows up in a URL or an access log.
 * Tokens don't expire: a link in an old message has to keep working.
 */
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { EmailConfigError } from "./errors";
import { normalizeAddress } from "./headers";
import type { SuppressionStore } from "./stores";
import { escapeHtml } from "./templates";

/** The newest secret first. Older ones still read the links they made. */
export type UnsubscribeSecret = string | string[];

function keys(secret: UnsubscribeSecret): Buffer[] {
	const secrets = [secret].flat();
	if (secrets.length === 0 || secrets.some((s) => s.length < 32)) {
		throw new EmailConfigError("An unsubscribe secret needs at least 32 characters.");
	}
	return secrets.map((s) =>
		Buffer.from(hkdfSync("sha256", s, "", "@kornorg/email unsubscribe v1", 32)),
	);
}

export function createUnsubscribeToken(
	secret: UnsubscribeSecret,
	data: { email: string; list: string },
): string {
	const iv = randomBytes(12);
	const cipher = createCipheriv("aes-256-gcm", keys(secret)[0] as Buffer, iv);
	const body = Buffer.concat([
		cipher.update(JSON.stringify([normalizeAddress(data.email), data.list]), "utf8"),
		cipher.final(),
	]);
	return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url");
}

export function readUnsubscribeToken(
	secret: UnsubscribeSecret,
	token: string,
): { email: string; list: string } | null {
	if (!/^[A-Za-z0-9_-]{40,1000}$/.test(token)) return null;
	const raw = Buffer.from(token, "base64url");
	for (const key of keys(secret)) {
		try {
			const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12), {
				authTagLength: 16,
			});
			decipher.setAuthTag(raw.subarray(12, 28));
			const plain = Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]);
			const [email, list] = JSON.parse(plain.toString("utf8")) as [string, string];
			return { email, list };
		} catch {
			// wrong key or altered token
		}
	}
	return null;
}

export function unsubscribeUrl(base: string, token: string): string {
	const url = new URL(base);
	url.searchParams.set("token", token);
	return url.toString();
}

function page(body: string, status: number): Response {
	return new Response(
		`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="referrer" content="no-referrer"><title>Unsubscribe</title></head><body style="font-family:system-ui,sans-serif;max-width:480px;margin:64px auto;padding:0 24px">${body}</body></html>`,
		{
			status,
			headers: {
				"content-type": "text/html; charset=utf-8",
				"cache-control": "no-store",
				"referrer-policy": "no-referrer",
			},
		},
	);
}

/**
 * The route the unsubscribe links point at. POST unsubscribes (mail providers call it with no
 * session). GET only shows a button, because mail scanners open every link.
 */
export function createUnsubscribeHandler(options: {
	secret: UnsubscribeSecret;
	suppressions: SuppressionStore;
	/** Also update the app's own preference. Runs after the suppression is stored. */
	onUnsubscribe?: (data: { email: string; list: string }) => Promise<void>;
}): {
	GET: (request: Request) => Promise<Response>;
	POST: (request: Request) => Promise<Response>;
} {
	keys(options.secret);
	const read = (request: Request) => {
		const token = new URL(request.url).searchParams.get("token") ?? "";
		return { token, data: readUnsubscribeToken(options.secret, token) };
	};
	const invalid = () => page("<p>This unsubscribe link isn't valid.</p>", 400);
	return {
		async GET(request) {
			const { token, data } = read(request);
			if (!data) return invalid();
			return page(
				`<h1>Unsubscribe?</h1><p>You'll stop getting these emails.</p><form method="post" action="?token=${escapeHtml(token)}"><button type="submit">Unsubscribe</button></form>`,
				200,
			);
		},
		async POST(request) {
			const { data } = read(request);
			if (!data) return invalid();
			try {
				await options.suppressions.add({ ...data, reason: "unsubscribe" });
				await options.onUnsubscribe?.(data);
			} catch {
				// The error is dropped because it can quote the address.
				return page("<p>Something went wrong. Please try again.</p>", 500);
			}
			return page("<p>You're unsubscribed.</p>", 200);
		},
	};
}
