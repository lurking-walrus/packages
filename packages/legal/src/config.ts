/**
 * The typed legal config: facts an app's own legal pages print. The package holds no values
 * and no wording; it only checks that the app filled its own in.
 */

export type LegalConfig = {
	companyName: string;
	contactEmail: string;
	privacyEmail: string;
	effectiveDate: string;
	lastUpdated: string;
};

/** Keeps the app's extra fields and their literal types, and requires the common ones. */
export function defineLegalConfig<const T extends LegalConfig>(config: T): T {
	return config;
}

export type ConfigProblem = { field: string; problem: "missing" | "placeholder" };

export type CheckLegalConfigOptions = {
	/** Fields that must be present besides the `LegalConfig` ones. */
	required?: readonly string[];
	/** Extra values or patterns this app treats as unfilled. */
	placeholders?: readonly (string | RegExp)[];
	/** Fields whose value is deliberate even though it looks like a placeholder. */
	allow?: readonly string[];
};

const REQUIRED = ["companyName", "contactEmail", "privacyEmail", "effectiveDate", "lastUpdated"];

const PLACEHOLDERS: readonly RegExp[] = [
	/\byour (company|name|app|domain|address)\b/i,
	/@example\.(com|org|net)\b/i,
	/(^|[@./])example\.(com|org|net)\b/i,
	/[@.][\w-]+\.(example|invalid)$/i,
	/\b(TODO|TBD|FIXME|CHANGEME|PLACEHOLDER)\b/i,
	/\blorem ipsum\b/i,
	/\{\{.*\}\}|<[^>]+>|^\[.*\]$/,
];

/** The starter template's dummy dates. */
const PLACEHOLDER_DATES = new Set(["January 1, 2026"]);

export function checkLegalConfig(
	config: object,
	options: CheckLegalConfigOptions = {},
): ConfigProblem[] {
	const values = config as Record<string, unknown>;
	const allow = new Set(options.allow ?? []);
	const problems: ConfigProblem[] = [];

	for (const field of [...REQUIRED, ...(options.required ?? [])]) {
		const value = values[field];
		if (value === undefined || value === null || (typeof value === "string" && !value.trim())) {
			problems.push({ field, problem: "missing" });
		}
	}

	const isPlaceholder = (field: string, text: string) =>
		(/date|updated/i.test(field) && PLACEHOLDER_DATES.has(text)) ||
		PLACEHOLDERS.some((pattern) => pattern.test(text)) ||
		(options.placeholders ?? []).some((pattern) =>
			typeof pattern === "string" ? text === pattern : new RegExp(pattern).test(text),
		);

	const walk = (field: string, value: unknown) => {
		if (typeof value === "string") {
			if (isPlaceholder(field, value.trim())) problems.push({ field, problem: "placeholder" });
		} else if (value && typeof value === "object") {
			for (const [key, child] of Object.entries(value)) walk(`${field}.${key}`, child);
		}
	};
	for (const [field, value] of Object.entries(values)) {
		if (!allow.has(field)) walk(field, value);
	}
	return problems;
}
