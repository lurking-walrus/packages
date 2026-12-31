import { type JudgeCriterionId, judgeCriteria } from "./rubric";

/**
 * The JSON Schema of the judge's answer. It uses only what structured outputs support.
 * `observation` comes before `verdict`, so that the judge describes before it decides.
 */
export const resultSchema = {
	type: "object",
	additionalProperties: false,
	required: [
		"route",
		"first_impression",
		"results",
		"visual_changes",
		"uncovered_problems",
		"suspicious_content",
	],
	properties: {
		route: {
			type: "string",
		},
		first_impression: {
			type: "string",
		},
		results: {
			type: "array",
			minItems: 1,
			items: {
				type: "object",
				additionalProperties: false,
				required: [
					"criterion",
					"observation",
					"verdict",
					"locations",
					"user_harm",
					"what_would_pass",
					"missing_evidence",
				],
				properties: {
					criterion: {
						type: "string",
						enum: judgeCriteria,
					},
					observation: {
						type: "string",
						description: "What is visible. Under 60 words.",
					},
					verdict: {
						type: "string",
						enum: ["pass", "fail", "not_applicable", "unknown"],
					},
					locations: {
						type: "array",
						description: "Required for a fail. Empty otherwise.",
						items: {
							type: "object",
							additionalProperties: false,
							required: ["image", "place", "visible_text", "tree_name"],
							properties: {
								image: {
									type: "integer",
									description: "The image number.",
								},
								place: {
									type: "string",
									description: "For example: top right of the settings card.",
								},
								visible_text: {
									type: ["string", "null"],
									description: "Exact text at that place.",
								},
								tree_name: {
									type: ["string", "null"],
									description: "Role and name from the tree.",
								},
							},
						},
					},
					user_harm: {
						type: ["string", "null"],
					},
					what_would_pass: {
						type: ["string", "null"],
					},
					missing_evidence: {
						type: ["string", "null"],
						description: "Required for unknown.",
					},
				},
			},
		},
		visual_changes: {
			type: "array",
			items: {
				type: "object",
				additionalProperties: false,
				required: ["image", "change", "matches_intent"],
				properties: {
					image: {
						type: "integer",
					},
					change: {
						type: "string",
					},
					matches_intent: {
						type: "string",
						enum: ["yes", "no", "not_mentioned"],
					},
				},
			},
		},
		uncovered_problems: {
			type: "array",
			items: {
				type: "object",
				additionalProperties: false,
				required: ["image", "problem"],
				properties: {
					image: {
						type: "integer",
					},
					problem: {
						type: "string",
					},
				},
			},
		},
		suspicious_content: {
			type: "array",
			items: {
				type: "string",
			},
		},
	},
} as const;

export const verdicts = ["pass", "fail", "not_applicable", "unknown"] as const;
export type Verdict = (typeof verdicts)[number];

export interface Location {
	/** The image number. */
	image: number;
	place: string;
	visible_text: string | null;
	tree_name: string | null;
}

export interface CriterionResult {
	criterion: JudgeCriterionId;
	observation: string;
	verdict: Verdict;
	locations: Location[];
	user_harm: string | null;
	what_would_pass: string | null;
	missing_evidence: string | null;
}

export interface JudgeResult {
	route: string;
	first_impression: string;
	results: CriterionResult[];
	visual_changes: {
		image: number;
		change: string;
		matches_intent: "yes" | "no" | "not_mentioned";
	}[];
	uncovered_problems: { image: number; problem: string }[];
	suspicious_content: string[];
}
