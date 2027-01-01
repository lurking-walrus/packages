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

/**
 * What a per-visitor limit counts against: an IPv4 address as it is, an IPv6 address by its /64,
 * the block one connection is usually given. An IPv4 address written as IPv6 counts as IPv4.
 */
export function limitKey(ip: string): string {
	if (isIP(ip) !== 6) return ip;
	// URL writes an IPv6 address in one canonical, compressed form.
	const canonical = new URL(`http://[${ip.replace(/%.*$/, "")}]`).hostname.slice(1, -1);
	const [head = "", tail] = canonical.split("::");
	const left = head ? head.split(":") : [];
	const right = tail ? tail.split(":") : [];
	const gap = tail === undefined ? 0 : 8 - left.length - right.length;
	const groups = [...left, ...Array<string>(gap).fill("0"), ...right].map((group) =>
		Number.parseInt(group, 16),
	);
	if (groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff) {
		const [high = 0, low = 0] = groups.slice(6);
		return [high >> 8, high & 255, low >> 8, low & 255].join(".");
	}
	const network = groups.slice(0, 4).map((group) => group.toString(16));
	return `${network.join(":")}::/64`;
}
