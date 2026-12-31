import { checkResult } from "./check";
import { judgePrompt, type PromptEvidence } from "./prompt";
import { screenCriteria } from "./rubric";
import type { CriterionResult, JudgeResult } from "./schema";

/** An answer that passes every requested criterion, to build test cases from. */
export function passingResultV0(
	route: string,
	criteria: readonly CriterionResult["criterion"][] = screenCriteria,
): JudgeResult {
	return {
		route,
		first_impression: "A page for an example.",
		results: criteria.map((criterion) => ({
			criterion,
			observation: "Looked in every image.",
			verdict: "pass",
			locations: [],
			user_harm: null,
			what_would_pass: null,
			missing_evidence: null,
		})),
		visual_changes: [],
		uncovered_problems: [],
		suspicious_content: [],
	};
}

/**
 * What an app's own test runs over the evidence it collects, before a judge sees it. One line
 * per problem, so `expect(evidenceProblems(evidence)).toEqual([])` shows all of them.
 */
export function evidenceProblemsV0(evidence: PromptEvidence): string[] {
	const problems: string[] = [];
	if (!evidence.images.length) problems.push("there are no images");
	const numbers = evidence.images.map((image) => image.number);
	if (numbers.some((number, i) => number !== i + 1)) {
		problems.push("images must be numbered 1, 2, 3 and so on");
	}
	for (const state of evidence.statesRequired) {
		if (!evidence.images.some((image) => image.state === state)) {
			problems.push(`no image shows the required state "${state}"`);
		}
	}
	for (const key of ["route", "pagePurpose", "tree", "facts"] as const) {
		if (!evidence[key].trim()) problems.push(`${key} is empty`);
	}
	if (!problems.length) {
		const { criteria, route } = evidence;
		const answer = passingResultV0(route, criteria);
		for (const problem of checkResult(answer, { route, criteria })) {
			problems.push(problem.message);
		}
		judgePrompt(evidence);
	}
	return problems;
}
