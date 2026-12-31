// Whether a v1 answer can be trusted, and the verdict that follows from it.

import { type EvidenceManifest, manifestFiles, validateManifest } from "./manifest";
import { criterion, criterionIds, severities } from "./rubric";
import { type JudgeResult, type Problem, resultSchema, type UncoveredProblem } from "./schema";
import { checkShape, filled, isObject } from "./shape";

/** The verdict is `insufficient_evidence` when more than this share of criteria is unknown. */
export const UNKNOWN_SHARE_LIMIT = 0.2;
/** Fix rounds allowed for one change before the orchestrator decides. */
export const MAX_FIX_ROUNDS = 3;

export type ProblemCode =
	| "shape"
	| "bad_manifest"
	| "unknown_criterion"
	| "missing_criterion"
	| "duplicate_criterion"
	| "bad_verdict"
	| "without_evidence"
	| "without_numbers"
	| "without_reason"
	| "fail_without_problem"
	| "problem_without_fail"
	| "severity_below_floor"
	| "existing_without_basis"
	| "unknown_file"
	| "pass_not_captured";

export interface ResultProblem {
	code: ProblemCode;
	/** Where in the answer, such as `results[2].verdict`. */
	path: string;
	message: string;
}

/**
 * Every reason not to trust a judge's answer. Pass the evidence manifest so that cited files
 * are checked and a pass on something the pack does not show is rejected.
 */
export function validateResult(answer: unknown, manifest?: EvidenceManifest): ResultProblem[] {
	const problems: ResultProblem[] = [];
	const add = (code: ProblemCode, path: string, message: string) =>
		problems.push({ code, path, message });
	checkShape(answer, resultSchema, "", problems);
	if (!isObject(answer)) return problems;

	let files: Set<string> | undefined;
	let notCaptured: readonly string[] = [];
	if (manifest !== undefined) {
		const report = validateManifest(manifest);
		for (const error of report.errors) add("bad_manifest", "", error);
		if (!report.errors.length) {
			files = new Set(manifestFiles(manifest));
			notCaptured = report.unknownCriteria;
		}
	}

	const checkEvidence = (entry: Record<string, unknown>, path: string, required: boolean) => {
		const evidence = Array.isArray(entry.evidence) ? entry.evidence.filter(isObject) : [];
		if (required && !evidence.some((e) => filled(e.file) && filled(e.observation))) {
			add("without_evidence", path, "needs a file and what was seen or measured there");
		}
		for (const [i, item] of evidence.entries()) {
			if (files && filled(item.file) && !files.has(item.file)) {
				add("unknown_file", `${path}.evidence[${i}]`, `${item.file} is not in the evidence pack`);
			}
		}
		return evidence;
	};
	const checkProblem = (problem: Record<string, unknown>, path: string) => {
		if (!filled(problem.problem) || !filled(problem.fix)) {
			add("shape", path, "a problem says what is wrong and what would pass");
		}
		if (problem.change === "existing" && !filled(problem.basis)) {
			add("existing_without_basis", path, "say what shows it was there before, or mark it new");
		}
	};

	const seen = new Set<string>();
	const results: unknown[] = Array.isArray(answer.results) ? answer.results : [];
	for (const [i, entry] of results.entries()) {
		if (!isObject(entry) || typeof entry.id !== "string") continue;
		const path = `results[${i}]`;
		const { id, verdict } = entry;
		if (seen.has(id)) add("duplicate_criterion", path, `${id} is answered more than once`);
		seen.add(id);
		const known = criterion(id);
		const decided = verdict === "pass" || verdict === "fail";
		const evidence = checkEvidence(entry, path, decided);
		if (decided && known?.numbers && !evidence.some((e) => /\d/.test(String(e.observation)))) {
			add("without_numbers", path, `${id} is measured: report the numbers`);
		}
		if ((verdict === "unknown" || verdict === "not_applicable") && !filled(entry.reason)) {
			add("without_reason", path, `${id} is ${verdict} without a reason`);
		}
		if (verdict === "pass" && notCaptured.includes(id)) {
			add("pass_not_captured", path, `${id} passed, but the evidence pack cannot show it`);
		}
		const found = Array.isArray(entry.problems) ? entry.problems.filter(isObject) : [];
		if (verdict === "fail" && !found.length) {
			add("fail_without_problem", path, `${id} failed without a problem`);
		}
		if (verdict !== "fail" && found.length) {
			add("problem_without_fail", path, `${id} lists a problem but did not fail`);
		}
		for (const [j, problem] of found.entries()) {
			checkProblem(problem, `${path}.problems[${j}]`);
			if (known?.floor && problem.severity === "minor") {
				add(
					"severity_below_floor",
					`${path}.problems[${j}]`,
					`${id} is a WCAG requirement: a failure is at least ${known.floor}`,
				);
			}
		}
	}
	for (const id of criterionIds) {
		if (!seen.has(id)) add("missing_criterion", "results", `${id} has no result`);
	}
	const uncovered: unknown[] = Array.isArray(answer.uncovered) ? answer.uncovered : [];
	for (const [i, entry] of uncovered.entries()) {
		if (!isObject(entry)) continue;
		const path = `uncovered[${i}]`;
		checkEvidence(entry, path, true);
		checkProblem(entry, path);
		if (!filled(entry.suggested_id)) add("shape", path, "suggest a rubric ID to add");
	}
	return problems;
}

export interface FoundProblem extends Problem {
	/** The rubric ID, or `uncovered`. */
	id: string;
}

export interface Review {
	/** Only `pass` is a pass. */
	verdict: "pass" | "fail" | "insufficient_evidence";
	/** New blocker and major problems: why it failed. */
	blocking: FoundProblem[];
	/** New minor problems. They never fail the change. */
	minor: FoundProblem[];
	/** Problems that were there before. Report them for follow-up. */
	existing: FoundProblem[];
	uncovered: UncoveredProblem[];
	unknown: string[];
	/** Unknown criteria among those that apply (pass, fail and unknown). */
	unknownShare: number;
}

/**
 * The outcome of one answer. Code decides it, not the judge. It throws on an answer that
 * `validateResult` rejects, so that no verdict comes from one.
 */
export function computeVerdict(answer: unknown, manifest?: EvidenceManifest): Review {
	const invalid = validateResult(answer, manifest);
	if (invalid.length) {
		const list = invalid.map((p) => `${p.path || "answer"}: ${p.message}`).join("; ");
		throw new Error(`the answer cannot be used: ${list}`);
	}
	const { results, uncovered } = answer as JudgeResult;
	const found: FoundProblem[] = [
		...results.flatMap((r) => r.problems.map((p) => ({ id: r.id, ...p }))),
		...uncovered.map(({ severity, change, problem, fix, basis }) => ({
			id: "uncovered",
			severity,
			change,
			problem,
			fix,
			basis,
		})),
	].sort((a, b) => severities.indexOf(a.severity) - severities.indexOf(b.severity));
	const added = found.filter((p) => p.change === "new");
	const blocking = added.filter((p) => p.severity !== "minor");
	const unknown = results.filter((r) => r.verdict === "unknown").map((r) => r.id);
	const applicable = results.filter((r) => r.verdict !== "not_applicable").length;
	const unknownShare = applicable ? unknown.length / applicable : 1;
	return {
		verdict: blocking.length
			? "fail"
			: unknownShare > UNKNOWN_SHARE_LIMIT
				? "insufficient_evidence"
				: "pass",
		blocking,
		minor: added.filter((p) => p.severity === "minor"),
		existing: found.filter((p) => p.change === "existing"),
		uncovered,
		unknown,
		unknownShare,
	};
}
