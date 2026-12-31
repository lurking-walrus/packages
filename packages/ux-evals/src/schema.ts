// The JSON Schema of the v1 judge's answer (draft 2020-12).

import { criterionIds, rubricVersion, severities } from "./rubric";

export const verdicts = ["pass", "fail", "not_applicable", "unknown"] as const;
export type Verdict = (typeof verdicts)[number];

export const changes = ["new", "existing"] as const;
export type Change = (typeof changes)[number];

export interface Evidence {
	/** A file of the evidence pack. */
	file: string;
	/** What was seen or measured there. */
	observation: string;
}

export interface Problem {
	severity: (typeof severities)[number];
	/** `new`: introduced or made worse by this change. */
	change: Change;
	problem: string;
	/** What would make it pass. */
	fix: string;
	/** For `existing`: what shows it was there before (a before picture, or the diff). */
	basis: string | null;
}

export interface CriterionResult {
	id: string;
	verdict: Verdict;
	evidence: Evidence[];
	/** Required for `unknown` and `not_applicable`. */
	reason: string | null;
	/** At least one for `fail`, none otherwise. */
	problems: Problem[];
}

export interface UncoveredProblem extends Problem {
	evidence: Evidence[];
	/** A rubric ID to add, with a few words for its question. */
	suggested_id: string;
}

export interface JudgeResult {
	rubric_version: typeof rubricVersion;
	results: CriterionResult[];
	uncovered: UncoveredProblem[];
	suspicious_content: string[];
}

const object = <P extends Record<string, unknown>>(properties: P) => ({
	type: "object" as const,
	additionalProperties: false,
	required: Object.keys(properties),
	properties,
});
const string = { type: "string" as const };
const nullable = { type: ["string", "null"] as const };
const evidence = { type: "array" as const, items: object({ file: string, observation: string }) };
const problemFields = {
	severity: { type: "string" as const, enum: severities },
	change: { type: "string" as const, enum: changes },
	problem: string,
	fix: string,
	basis: nullable,
};

/**
 * Exactly one result for each ID of this rubric version: `minItems`, `maxItems` and one
 * `contains` per ID say so. A structured-output API may not support those three keywords; drop
 * them there, as `validateResult` enforces the same.
 */
export const resultSchema = object({
	rubric_version: { type: "string" as const, enum: [rubricVersion] },
	results: {
		type: "array" as const,
		minItems: criterionIds.length,
		maxItems: criterionIds.length,
		allOf: criterionIds.map((id) => ({
			contains: { type: "object", required: ["id"], properties: { id: { const: id } } },
		})),
		items: object({
			id: { type: "string" as const, enum: criterionIds },
			evidence,
			verdict: { type: "string" as const, enum: verdicts },
			reason: nullable,
			problems: { type: "array" as const, items: object(problemFields) },
		}),
	},
	uncovered: {
		type: "array" as const,
		items: object({ ...problemFields, evidence, suggested_id: string }),
	},
	suspicious_content: { type: "array" as const, items: string },
});
