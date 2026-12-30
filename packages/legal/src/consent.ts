/**
 * The consent rules, with no React, DOM or Node in them, so the browser, the server and the
 * tests all decide the same way. Everything fails closed: no readable choice means every
 * optional category is off.
 */

export type ConsentCategory = {
	/** Stored in the cookie, so renaming it asks everyone again. */
	id: string;
	/** Global Privacy Control switches this category off. Default true. */
	honorGpc?: boolean;
	/** Name prefixes of cookies this category sets; expired when it is refused or withdrawn. */
	cookies?: readonly string[];
};

/** A yes/no cookie an app's own banner wrote before it used this package. */
export type LegacyChoiceCookie = {
	name: string;
	category: string;
	granted: string;
	denied: string;
};

/**
 * Where the choice is remembered. A real choice stays in the cookie, where the server can read
 * it, so `localStorage` is allowed only for a notice with no optional category.
 */
type ConsentStorage =
	| {
			/** Optional categories. None means a notice only: nothing to accept or refuse. */
			categories?: readonly ConsentCategory[];
			/** Default "cookie". */
			storage?: "cookie";
	  }
	| {
			categories?: readonly [];
			/**
			 * Remember a dismissed notice in localStorage and never set the cookie. The server
			 * then can't tell that it was dismissed.
			 */
			storage: "localStorage";
	  };

export type ConsentConfig = ConsentStorage & {
	/** Bump to ask everyone again, for example when a category starts doing something new. */
	version?: number;
	/** Default "consent". */
	cookieName?: string;
	/** How long a choice is remembered. Default 180. */
	maxAgeDays?: number;
	/** Cookie Domain, to share one choice across subdomains. */
	domain?: string;
	/** What the app's previous banner stored, so nobody is asked twice. */
	legacy?: {
		/**
		 * localStorage keys holding "1" once a notice was dismissed. A dismissed notice is
		 * not consent: these are ignored as soon as there is an optional category.
		 */
		noticeKeys?: readonly string[];
		choiceCookies?: readonly LegacyChoiceCookie[];
	};
};

export type ConsentRecord = {
	version: number;
	/** Unix seconds; null for a choice carried over from a legacy cookie. */
	decidedAt: number | null;
	choices: Readonly<Record<string, boolean>>;
};

export type ConsentState = {
	/** Every configured category, true only when it may run now. */
	granted: Readonly<Record<string, boolean>>;
	/** The banner should be shown. */
	needsChoice: boolean;
	/** The browser sent Global Privacy Control. */
	gpc: boolean;
	record: ConsentRecord | null;
};

const ID = /^[a-z][a-z0-9_-]*$/;
const RESERVED = new Set(["necessary", "essential", "v", "t"]);
/** Legacy choices count as version 1, so a later bump asks again. */
const LEGACY_VERSION = 1;

export function consentCookieName(config: ConsentConfig): string {
	return config.cookieName ?? "consent";
}

/** Validates the config at start-up rather than failing quietly in a visitor's browser. */
export function defineConsent<const T extends ConsentConfig>(config: T): T {
	if (config.storage === "localStorage" && config.categories?.length) {
		throw new Error('Consent: storage "localStorage" is not allowed with optional categories.');
	}
	const seen = new Set<string>();
	for (const { id } of config.categories ?? []) {
		if (!ID.test(id) || RESERVED.has(id)) {
			throw new Error(`Consent category id "${id}" is not allowed.`);
		}
		if (seen.has(id)) throw new Error(`Consent category "${id}" is listed twice.`);
		seen.add(id);
	}
	for (const legacy of config.legacy?.choiceCookies ?? []) {
		if (!seen.has(legacy.category)) {
			throw new Error(`Legacy cookie "${legacy.name}" maps to an unknown category.`);
		}
		if (legacy.name === consentCookieName(config)) {
			throw new Error("The new consent cookie needs a different name from the legacy one.");
		}
	}
	return config;
}

export function cookieValue(cookieString: string, name: string): string | null {
	for (const part of cookieString.split(";")) {
		const at = part.indexOf("=");
		if (at > -1 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
	}
	return null;
}

export function parseConsentValue(value: string | null): ConsentRecord | null {
	if (!value) return null;
	const params = new URLSearchParams(value);
	const version = Number(params.get("v"));
	if (!Number.isInteger(version) || version < 1) return null;
	const at = Number(params.get("t"));
	const choices: Record<string, boolean> = {};
	for (const [key, choice] of params) {
		if (key === "v" || key === "t") continue;
		if (choice === "1" || choice === "0") choices[key] = choice === "1";
	}
	return { version, decidedAt: Number.isFinite(at) && at > 0 ? at : null, choices };
}

export function serializeConsentValue(record: ConsentRecord): string {
	const params = new URLSearchParams({ v: String(record.version) });
	if (record.decidedAt) params.set("t", String(record.decidedAt));
	for (const [id, choice] of Object.entries(record.choices)) params.set(id, choice ? "1" : "0");
	return params.toString();
}

/** The stored choice from a `Cookie` header or `document.cookie`, legacy cookies included. */
export function readConsentRecord(
	config: ConsentConfig,
	cookieString: string,
): ConsentRecord | null {
	const own = parseConsentValue(cookieValue(cookieString, consentCookieName(config)));
	if (own) return own;
	const choices: Record<string, boolean> = {};
	for (const legacy of config.legacy?.choiceCookies ?? []) {
		const value = cookieValue(cookieString, legacy.name);
		if (value === legacy.granted) choices[legacy.category] = true;
		else if (value === legacy.denied) choices[legacy.category] = false;
	}
	return Object.keys(choices).length ? { version: LEGACY_VERSION, decidedAt: null, choices } : null;
}

export function resolveConsent(
	config: ConsentConfig,
	record: ConsentRecord | null,
	gpc: boolean,
): ConsentState {
	const version = config.version ?? 1;
	const current = record?.version === version ? record : null;
	const categories = config.categories ?? [];
	const granted: Record<string, boolean> = {};
	let undecided = false;
	for (const category of categories) {
		const blocked = gpc && category.honorGpc !== false;
		const choice = current?.choices[category.id];
		granted[category.id] = !blocked && choice === true;
		if (!blocked && choice === undefined) undecided = true;
	}
	return {
		granted,
		needsChoice: categories.length ? undecided : !current,
		gpc,
		record,
	};
}

/** `Set-Cookie` / `document.cookie` text for the choice. */
export function consentCookie(
	config: ConsentConfig,
	record: ConsentRecord,
	secure: boolean,
): string {
	const maxAge = Math.round((config.maxAgeDays ?? 180) * 86_400);
	const domain = config.domain ? `; Domain=${config.domain}` : "";
	return `${consentCookieName(config)}=${serializeConsentValue(record)}; Path=/; Max-Age=${maxAge}; SameSite=Lax${domain}${secure ? "; Secure" : ""}`;
}
