/**
 * Server side: read the visitor's choice from the request, so server actions and route
 * handlers honour it too (for example before sending an analytics event).
 */
import {
	type ConsentConfig,
	type ConsentState,
	readConsentRecord,
	resolveConsent,
} from "./consent";

/** Anything with `get(name)`: `Headers`, or Next's `await headers()`. */
export type HeaderSource = { get(name: string): string | null | undefined };

export function readConsent(headers: HeaderSource, config: ConsentConfig): ConsentState {
	return resolveConsent(
		config,
		readConsentRecord(config, headers.get("cookie") ?? ""),
		headers.get("sec-gpc") === "1",
	);
}

export function hasConsent(
	headers: HeaderSource,
	config: ConsentConfig,
	category: string,
): boolean {
	return readConsent(headers, config).granted[category] === true;
}
