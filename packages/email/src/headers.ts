/** Checks that stop anything a user typed from adding recipients or headers to a message. */
import { EmailInputError } from "./errors";

// Control characters (which include CR, LF and NUL) and the Unicode line separators.
const BREAKS = /[\p{Cc}\u2028\u2029]/u;
const ADDRESS = /^[^\s@<>(),;:"\\[\]]+@[\p{L}\p{N}.-]+\.[\p{L}\p{N}-]{2,}$/u;

/** Turns text a person typed into something safe for a single line, such as a subject. */
export function singleLine(value: string, maxLength = 200): string {
	return value
		.replace(/[\p{Cc}\u2028\u2029]+/gu, " ")
		.replace(/\s+/g, " ")
		.trim()
		.slice(0, maxLength);
}

export function assertSingleLine(value: string, field: string): string {
	if (BREAKS.test(value))
		throw new EmailInputError(`${field} must not contain control characters.`);
	return value;
}

/** One bare address. Lists and display names are refused. */
export function assertAddress(value: string, field: string): string {
	assertSingleLine(value, field);
	if (value.length > 320 || !ADDRESS.test(value)) {
		throw new EmailInputError(`${field} must be a single email address.`);
	}
	return value;
}

/** `address` or `Name <address>`. Returns the address part. */
export function assertSender(value: string, field: string): string {
	assertSingleLine(value, field);
	const named = /^[^<>,;]*<([^<>]+)>$/.exec(value.trim());
	return assertAddress(named?.[1] ?? value.trim(), field);
}

/** Addresses are compared and stored in this form. */
export function normalizeAddress(value: string): string {
	return value.trim().toLowerCase();
}

const RESERVED =
	/^(from|to|cc|bcc|subject|reply-to|sender|return-path|date|message-id|mime-version|content-.*|dkim-signature|list-unsubscribe|list-unsubscribe-post)$/i;

export function assertCustomHeaders(headers: Record<string, string>): Record<string, string> {
	for (const [name, value] of Object.entries(headers)) {
		if (!/^[A-Za-z0-9-]{1,100}$/.test(name) || RESERVED.test(name)) {
			throw new EmailInputError("A custom header has a reserved or invalid name.");
		}
		if (!/^[\x20-\x7e]{1,870}$/.test(value)) {
			throw new EmailInputError(`Header ${name} must be one line of printable ASCII.`);
		}
	}
	return headers;
}
