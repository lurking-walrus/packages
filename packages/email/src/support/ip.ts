import { isIP } from "node:net";
import { EmailConfigError } from "../errors";

/**
 * Where the visitor's address comes from. It depends on what stands in front of the app, so
 * the app says: there is no default and no second header is tried.
 */
export type ClientIpSource = {
	/** The request header your CDN, load balancer or host sets to the visitor's address. */
	header: string;
	/**
	 * Required with `x-forwarded-for`, a list that each proxy appends to: how many of your own
	 * proxies add to it. The entry that many places from the right is used.
	 */
	trustedProxyHops?: number;
};

const FORWARDED_FOR = "x-forwarded-for";
/** CloudFront always appends the port, without brackets around an IPv6 address. */
const ALWAYS_HAS_PORT = "cloudfront-viewer-address";

/** Throws for a choice that could not name one address. */
export function assertClientIpSource(source: ClientIpSource | undefined): void {
	const header = source?.header?.toLowerCase();
	if (!header || !/^[a-z0-9-]+$/.test(header)) {
		throw new EmailConfigError(
			"Name the header that holds the visitor's address: `clientIp.header`.",
		);
	}
	const hops = source?.trustedProxyHops;
	if (header === FORWARDED_FOR) {
		if (hops === undefined || !Number.isInteger(hops) || hops < 1) {
			throw new EmailConfigError(
				"With x-forwarded-for, set `clientIp.trustedProxyHops` (1 or more).",
			);
		}
	} else if (hops !== undefined) {
		throw new EmailConfigError("`clientIp.trustedProxyHops` applies to x-forwarded-for only.");
	}
}

function address(value: string, hasPort: boolean): string | undefined {
	const bracketed = /^\[(.+)\](?::\d+)?$/.exec(value)?.[1];
	const withPort = hasPort || /^[\d.]+:\d+$/.test(value);
	const ip = bracketed ?? (withPort ? value.replace(/:\d+$/, "") : value);
	return isIP(ip) ? ip : undefined;
}

/** The visitor's address from the named header, or `undefined` when it does not hold one. */
export function clientIp(headers: Headers, source: ClientIpSource): string | undefined {
	assertClientIpSource(source);
	const header = source.header.toLowerCase();
	const value = headers.get(header)?.trim();
	if (!value) return undefined;
	if (header !== FORWARDED_FOR) return address(value, header === ALWAYS_HAS_PORT);
	const entries = value.split(",").map((e) => e.trim());
	const entry = entries[entries.length - (source.trustedProxyHops as number)];
	return entry ? address(entry, false) : undefined;
}
