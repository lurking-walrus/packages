/**
 * Removes every value of a connection string from a piece of text: the URL, the
 * user, password, host, database name, query values and the Neon endpoint id.
 * Every line taken from a database, a driver or a Postgres tool goes through it.
 */
const REDACTED = "[redacted]";

function valuesOf(url: string): { raw: string[]; token: string[]; password: string } {
	const raw = new Set<string>();
	const token = new Set<string>();
	const add = (set: Set<string>, value: string) => {
		if (!value) return;
		set.add(value);
		try {
			set.add(decodeURIComponent(value));
		} catch {
			// A malformed escape is still redacted in its encoded form.
		}
	};
	add(raw, url);
	let password = "";
	try {
		const parsed = new URL(url);
		password = parsed.password;
		add(raw, parsed.password);
		add(raw, parsed.username);
		add(raw, parsed.host);
		add(token, parsed.hostname);
		add(token, parsed.port);
		add(token, parsed.pathname.replace(/^\/+/, ""));
		const label = parsed.hostname.split(".")[0] ?? "";
		add(token, label);
		add(token, label.replace(/-pooler$/, ""));
		for (const value of parsed.searchParams.values()) add(token, value);
	} catch {
		// Not a URL: the whole string is still redacted.
	}
	return { raw: [...raw], token: [...token], password };
}

const isWordChar = (c: string | undefined) => c !== undefined && /[A-Za-z0-9_]/.test(c);

/** Plain string search, so a value is never read as a pattern. */
function replaceValue(text: string, value: string, standalone: boolean): string {
	let out = "";
	let from = 0;
	for (;;) {
		const at = text.indexOf(value, from);
		if (at === -1) return out + text.slice(from);
		const end = at + value.length;
		if (!standalone || (!isWordChar(text[at - 1]) && !isWordChar(text[end]))) {
			out += text.slice(from, at) + REDACTED;
			from = end;
		} else {
			out += text.slice(from, at + 1);
			from = at + 1;
		}
	}
}

export type Redact = (text: unknown) => string;

export function makeRedactor(url: string | undefined): Redact {
	const { raw, token, password } = valuesOf(url ?? "");
	const keep = (v: string) => v.length >= 3 || (v !== "" && v === password);
	const rules = [
		...raw.filter(keep).map((value) => ({ value, standalone: false })),
		...token.filter(keep).map((value) => ({ value, standalone: true })),
	].sort((a, b) => b.value.length - a.value.length);
	return (text) => {
		let out = text === undefined || text === null ? "" : String(text);
		for (const { value, standalone } of rules) out = replaceValue(out, value, standalone);
		// Any other connection string, and the credentials of any other URL.
		return out
			.replace(/postgres(ql)?:\/\/[^\s"']+/gi, REDACTED)
			.replace(/(\w:\/\/)[^\s/@"']+@/g, `$1${REDACTED}@`);
	};
}

/**
 * The lines that describe a database error. Never the error object itself: a
 * driver error can carry the client configuration, and `TypeError: Invalid URL`
 * carries the URL.
 */
export function describeError(error: unknown, redact: Redact): string[] {
	const lines: string[] = [];
	let current: unknown = error;
	for (let depth = 0; current && depth < 4; depth++) {
		const e = current as Record<string, unknown>;
		const message = typeof e.message === "string" ? e.message : String(current);
		// Drizzle's wrapper message is the whole SQL text; the cause says why.
		let first = message.split("\n")[0] ?? "";
		// Classes 22 (bad value) and 23 (constraint) quote the row itself, which on
		// production is somebody's data: "Failing row contains (…)".
		const state = String(e.code ?? "");
		if (/^22/.test(state)) first = first.replace(/: ".*$/, `: ${REDACTED}`);
		lines.push(`${depth ? "cause: " : ""}${redact(first)}`);
		for (const key of ["code", "detail", "hint", "table", "column", "constraint"]) {
			if (key === "detail" && /^2[23]/.test(state)) continue;
			if (e[key]) lines.push(`  ${key}: ${redact(e[key])}`);
		}
		current = e.cause;
	}
	return lines;
}
