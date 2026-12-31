import type { EvidenceBundle } from "./evidence";
import { criterion, isBlocking, screenCriteria } from "./rubric";
import { resultSchema, verdicts } from "./schema";

export type ProblemCode =
	| "shape"
	| "wrong_route"
	| "unknown_criterion"
	| "missing_criterion"
	| "unrequested_criterion"
	| "duplicate_criterion"
	| "bad_verdict"
	| "fail_without_evidence"
	| "fail_without_location"
	| "unknown_image"
	| "quote_not_in_tree"
	| "unknown_without_reason"
	| "pass_not_captured"
	| "overall_pass_with_blocking_failure";

export interface Problem {
	code: ProblemCode;
	/** Where in the answer, such as `results[2].verdict`. */
	path: string;
	message: string;
}

interface Schema {
	type?: string | readonly string[];
	enum?: readonly unknown[];
	required?: readonly string[];
	properties?: Readonly<Record<string, Schema>>;
	additionalProperties?: boolean;
	items?: Schema;
	minItems?: number;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

function typeOf(value: unknown): string {
	if (value === null) return "null";
	if (Array.isArray(value)) return "array";
	return Number.isInteger(value) ? "integer" : typeof value;
}

/** Only the keywords `resultSchema` uses, so there is no validator to depend on. */
function checkShape(value: unknown, schema: Schema, path: string, problems: Problem[]): void {
	const add = (message: string, code: ProblemCode = "shape", at = path) =>
		problems.push({ code, path: at, message });
	const types = schema.type === undefined ? [] : [schema.type].flat();
	if (types.length && !types.includes(typeOf(value))) {
		add(`must be ${types.join(" or ")}, not ${typeOf(value)}`);
		return;
	}
	if (schema.enum && !schema.enum.includes(value)) {
		const key = path.slice(path.lastIndexOf(".") + 1);
		const code =
			key === "criterion" ? "unknown_criterion" : key === "verdict" ? "bad_verdict" : "shape";
		add(`${JSON.stringify(value)} is not an allowed value`, code);
	}
	if (Array.isArray(value)) {
		if (value.length < (schema.minItems ?? 0)) add(`needs at least ${schema.minItems} item`);
		if (schema.items) {
			for (const [i, item] of value.entries()) {
				checkShape(item, schema.items, `${path}[${i}]`, problems);
			}
		}
	}
	if (isObject(value) && schema.properties) {
		const at = (key: string) => (path ? `${path}.${key}` : key);
		for (const key of schema.required ?? []) {
			if (!Object.hasOwn(value, key)) add("is required", "shape", at(key));
		}
		for (const [key, child] of Object.entries(value)) {
			const known = Object.hasOwn(schema.properties, key) ? schema.properties[key] : undefined;
			if (known) checkShape(child, known, at(key), problems);
			else if (schema.additionalProperties === false) add("is not allowed", "shape", at(key));
		}
	}
}

const filled = (value: unknown): value is string =>
	typeof value === "string" && value.trim() !== "";

const squash = (text: string) => text.replace(/\s+/g, " ").trim();

/**
 * Every reason not to trust a judge's answer. An empty list means it can be summarized.
 *
 * The answer may also carry `overall`, which the schema never asks the judge for: it is what
 * an orchestrator records, and it is checked against the verdicts.
 */
export function checkResult(answer: unknown, evidence: EvidenceBundle = {}): Problem[] {
	const problems: Problem[] = [];
	const add = (code: ProblemCode, path: string, message: string) =>
		problems.push({ code, path, message });
	if (!isObject(answer)) {
		add("shape", "", "the answer must be an object");
		return problems;
	}
	const { overall, ...result } = answer;
	checkShape(result, resultSchema, "", problems);
	if (overall !== undefined && overall !== "pass" && overall !== "fail") {
		add("shape", "overall", 'must be "pass" or "fail"');
	}
	if (!filled(result.route)) add("shape", "route", "must name the route");
	else if (evidence.route !== undefined && result.route !== evidence.route) {
		add("wrong_route", "route", `the evidence is for ${evidence.route}`);
	}

	const requested: readonly string[] = evidence.criteria ?? screenCriteria;
	const notCaptured: readonly string[] = evidence.notCaptured ?? [];
	const images = evidence.images && new Set(evidence.images.map((image) => image.number));
	const tree = evidence.tree === undefined ? undefined : squash(evidence.tree);
	const seen = new Set<string>();
	const entries: unknown[] = Array.isArray(result.results) ? result.results : [];

	for (const [i, entry] of entries.entries()) {
		if (!isObject(entry) || typeof entry.criterion !== "string") continue;
		const id = entry.criterion;
		const path = `results[${i}]`;
		if (seen.has(id)) add("duplicate_criterion", path, `${id} is answered more than once`);
		seen.add(id);
		const known = criterion(id);
		// An ID the rubric lacks was already reported against the schema.
		if (known && !requested.includes(id)) {
			add("unrequested_criterion", path, `${id} was not asked for`);
		}
		if (!(verdicts as readonly unknown[]).includes(entry.verdict)) continue;

		if (entry.verdict === "pass" && notCaptured.includes(id)) {
			add("pass_not_captured", path, `${id} passed, but the evidence does not show it`);
		}
		if (entry.verdict === "unknown" && !filled(entry.missing_evidence)) {
			add("unknown_without_reason", path, `${id} is unknown without saying what is missing`);
		}
		if (entry.verdict !== "fail") continue;

		if (overall === "pass" && known && isBlocking(known.severity)) {
			add(
				"overall_pass_with_blocking_failure",
				"overall",
				`is "pass" while ${id} (${known.severity}) failed`,
			);
		}
		if (![entry.observation, entry.user_harm, entry.what_would_pass].every(filled)) {
			add(
				"fail_without_evidence",
				path,
				`${id} failed without an observation, the harm and what would pass`,
			);
		}
		const locations: unknown[] = Array.isArray(entry.locations) ? entry.locations : [];
		if (!locations.length) add("fail_without_location", path, `${id} failed without a location`);
		for (const [j, location] of locations.entries()) {
			if (!isObject(location)) continue;
			const at = `${path}.locations[${j}]`;
			// The image gives the viewport and theme; `place` or an element gives the spot.
			if (![location.place, location.tree_name, location.visible_text].some(filled)) {
				add("fail_without_location", at, `${id} names no place or element`);
			}
			if (images && !images.has(location.image as number)) {
				add("unknown_image", at, `there is no image ${String(location.image)}`);
			}
			if (
				tree !== undefined &&
				filled(location.visible_text) &&
				!tree.includes(squash(location.visible_text))
			) {
				add("quote_not_in_tree", at, `"${location.visible_text}" is not in the tree`);
			}
		}
	}
	for (const id of requested) {
		if (!seen.has(id)) add("missing_criterion", "results", `${id} has no result`);
	}
	return problems;
}
