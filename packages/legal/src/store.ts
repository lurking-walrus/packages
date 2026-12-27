/** The browser's copy of the consent state. Used by `./client`; not exported. */
import {
	type ConsentConfig,
	type ConsentRecord,
	type ConsentState,
	consentCookie,
	consentCookieName,
	cookieValue,
	readConsentRecord,
	resolveConsent,
	serializeConsentValue,
} from "./consent";

export type ConsentStoreOptions = {
	/** Called with the categories that were granted and no longer are. */
	onRevoke?: (categories: string[]) => void;
	/** A script that ran cannot be unloaded, so reload when consent is withdrawn. Default true. */
	reloadOnRevoke?: boolean;
};

function globalPrivacyControl(): boolean {
	return (navigator as { globalPrivacyControl?: unknown }).globalPrivacyControl === true;
}

function expire(name: string, domain?: string) {
	// biome-ignore lint/suspicious/noDocumentCookie: the Cookie Store API is not in every browser.
	document.cookie = `${name}=; Path=/; Max-Age=0${domain ? `; Domain=${domain}` : ""}`;
}

/** A tracker may have set its cookie on the host or on any parent domain. */
function expireEverywhere(name: string) {
	expire(name);
	const labels = location.hostname.split(".");
	for (let i = 0; i < labels.length - 1; i++) expire(name, labels.slice(i).join("."));
}

export function createConsentStore(config: ConsentConfig, options: ConsentStoreOptions = {}) {
	const listeners = new Set<() => void>();
	/** Used when the browser refuses the cookie: the choice then lasts for this page. */
	let memory: ConsentRecord | null = null;
	let cached: { key: string; state: ConsentState } | null = null;

	function noticeDismissed(): boolean {
		if (config.categories?.length) return false;
		try {
			return (config.legacy?.noticeKeys ?? []).some((key) => localStorage.getItem(key) === "1");
		} catch {
			return false;
		}
	}

	function snapshot(): ConsentState {
		const record =
			memory ??
			readConsentRecord(config, document.cookie) ??
			(noticeDismissed() ? { version: 1, decidedAt: null, choices: {} } : null);
		const gpc = globalPrivacyControl();
		const key = JSON.stringify([record, gpc]);
		if (cached?.key !== key) cached = { key, state: resolveConsent(config, record, gpc) };
		return cached.state;
	}

	function clearCookies(state: ConsentState) {
		const names = document.cookie.split(";").map((part) => part.split("=")[0]?.trim() ?? "");
		for (const category of config.categories ?? []) {
			if (state.granted[category.id]) continue;
			for (const prefix of category.cookies ?? []) {
				for (const name of names) {
					if (name.startsWith(prefix)) expireEverywhere(name);
				}
			}
		}
	}

	let previous: ConsentState | null = null;
	function refresh() {
		const next = snapshot();
		const before = previous;
		previous = next;
		for (const listener of listeners) listener();
		if (!before) return;
		const revoked = Object.keys(before.granted).filter(
			(id) => before.granted[id] && !next.granted[id],
		);
		if (!revoked.length) return;
		clearCookies(next);
		options.onRevoke?.(revoked);
		// Never reload when the choice could not be saved: it would be forgotten.
		if (options.reloadOnRevoke !== false && !memory) location.reload();
	}

	return {
		snapshot,
		save(choices: Record<string, boolean>) {
			previous ??= snapshot();
			const gpc = globalPrivacyControl();
			const record: ConsentRecord = {
				version: config.version ?? 1,
				decidedAt: Math.floor(Date.now() / 1000),
				// A yes given under Global Privacy Control must not wake up if it is later turned off.
				choices: Object.fromEntries(
					(config.categories ?? []).map(({ id, honorGpc }) => [
						id,
						choices[id] === true && !(gpc && honorGpc !== false),
					]),
				),
			};
			const name = consentCookieName(config);
			// A host-only cookie from before `domain` was set would shadow the shared one.
			if (config.domain) expire(name);
			// biome-ignore lint/suspicious/noDocumentCookie: the server must read it too.
			document.cookie = consentCookie(config, record, location.protocol === "https:");
			const saved = cookieValue(document.cookie, name) === serializeConsentValue(record);
			memory = saved ? null : record;
			for (const legacy of config.legacy?.choiceCookies ?? []) expireEverywhere(legacy.name);
			clearCookies(resolveConsent(config, record, gpc));
			refresh();
		},
		subscribe(listener: () => void) {
			listeners.add(listener);
			previous ??= snapshot();
			// Another tab may have changed the choice.
			const sync = () => {
				if (document.visibilityState === "visible") refresh();
			};
			window.addEventListener("focus", sync);
			document.addEventListener("visibilitychange", sync);
			return () => {
				listeners.delete(listener);
				window.removeEventListener("focus", sync);
				document.removeEventListener("visibilitychange", sync);
			};
		},
	};
}
