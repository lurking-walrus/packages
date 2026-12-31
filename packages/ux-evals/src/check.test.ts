import { describe, expect, it } from "vitest";
import { computeVerdict, validateResult } from "./check";
import { criterionIds } from "./rubric";
import type { Problem } from "./schema";
import { completeManifest, passingResult } from "./testing";

// biome-ignore lint/suspicious/noExplicitAny: fixtures break the answer on purpose.
type Loose = any;

const problem = (over: Partial<Problem> = {}): Problem => ({
	severity: "major",
	change: "new",
	problem: "The label is cut off.",
	fix: "The whole label shows.",
	basis: null,
	...over,
});

function answer(change: (result: Loose, entry: (id: string) => Loose) => void = () => {}) {
	const result: Loose = passingResult();
	change(result, (id) => result.results.find((r: Loose) => r.id === id));
	return result;
}

const fail = (entry: Loose, over: Partial<Problem> = {}) =>
	Object.assign(entry, { verdict: "fail", problems: [problem(over)] });
const unknown = (entry: Loose) =>
	Object.assign(entry, { verdict: "unknown", evidence: [], reason: "not captured" });
const uncovered = (over: Partial<Problem> = {}) => ({
	...problem(over),
	evidence: [{ file: "after-390-light.png", observation: "Two scrollbars." }],
	suggested_id: "E15: one scroll region",
});
const codes = (result: unknown) => validateResult(result, completeManifest()).map((p) => p.code);

describe("validateResult", () => {
	it("accepts a full answer", () => {
		const result = answer((r, entry) => {
			fail(entry("D4"), { severity: "minor" });
			unknown(entry("C3"));
			Object.assign(entry("C1"), { verdict: "not_applicable", evidence: [], reason: "no list" });
			r.uncovered = [uncovered()];
		});
		expect(validateResult(result, completeManifest())).toEqual([]);
		expect(validateResult(passingResult())).toEqual([]);
	});

	const rejections: [string, string, Parameters<typeof answer>[0]][] = [
		["a missing ID", "missing_criterion", (r) => r.results.pop()],
		["a duplicate ID", "duplicate_criterion", (r) => r.results.push({ ...r.results[0] })],
		["an unknown ID", "unknown_criterion", (_, e) => (e("A1").id = "Z9")],
		["a verdict outside the four", "bad_verdict", (_, e) => (e("A1").verdict = "maybe")],
		["a pass without evidence", "without_evidence", (_, e) => (e("A1").evidence = [])],
		[
			"a fail without evidence",
			"without_evidence",
			(_, e) => (fail(e("A1")).evidence = [{ file: "tree.txt", observation: " " }]),
		],
		["an unknown without a reason", "without_reason", (_, e) => (unknown(e("A1")).reason = null)],
		[
			"not_applicable without a reason",
			"without_reason",
			(_, e) => (e("A1").verdict = "not_applicable"),
		],
		[
			"a measured pass without numbers",
			"without_numbers",
			(_, e) => (e("E6").evidence = [{ file: "tree.txt", observation: "Looks readable." }]),
		],
		["a fail without a problem", "fail_without_problem", (_, e) => (e("A1").verdict = "fail")],
		["a pass with a problem", "problem_without_fail", (_, e) => (e("A1").problems = [problem()])],
		[
			"a minor WCAG failure",
			"severity_below_floor",
			(_, e) => fail(e("E6"), { severity: "minor" }),
		],
		[
			"existing with no basis",
			"existing_without_basis",
			(_, e) => fail(e("A1"), { change: "existing" }),
		],
		["a file outside the pack", "unknown_file", (_, e) => (e("A1").evidence[0].file = "x.png")],
		[
			"an uncovered problem with no suggestion",
			"shape",
			(r) => (r.uncovered = [{ ...uncovered(), suggested_id: "" }]),
		],
		["another rubric version", "shape", (r) => (r.rubric_version = "0")],
		["a missing field", "shape", (_, e) => delete e("A1").reason],
		["an extra field", "shape", (r) => (r.score = 9)],
	];
	it.each(rejections)("rejects %s", (_, code, change) => {
		expect(codes(answer(change))).toContain(code);
	});

	it("rejects a pass the evidence pack cannot show", () => {
		const manifest = { ...completeManifest(), diff: null };
		const result = passingResult("tree.txt");
		expect(validateResult(result, manifest).map((p) => p.code)).toContain("pass_not_captured");
	});

	it("rejects a broken manifest and a non-object", () => {
		const manifest = { ...completeManifest(), screens: [] };
		expect(validateResult(passingResult(), manifest).map((p) => p.code)).toContain("bad_manifest");
		expect(validateResult("looks good").map((p) => p.code)).toEqual(["shape"]);
	});
});

describe("computeVerdict", () => {
	it("passes a clean answer", () => {
		expect(computeVerdict(passingResult())).toMatchObject({ verdict: "pass", unknownShare: 0 });
	});

	it.each(["blocker", "major"] as const)("fails on a new %s", (severity) => {
		const review = computeVerdict(answer((_, e) => fail(e("A1"), { severity })));
		expect(review).toMatchObject({ verdict: "fail", blocking: [{ id: "A1", severity }] });
	});

	it("passes on new minor problems", () => {
		const review = computeVerdict(answer((_, e) => fail(e("A1"), { severity: "minor" })));
		expect(review).toMatchObject({ verdict: "pass", minor: [{ id: "A1" }] });
	});

	it("passes when every problem existed before, and reports them", () => {
		const old = { change: "existing", basis: "before-390-light.png" } as const;
		const review = computeVerdict(
			answer((r, e) => {
				fail(e("A1"), { ...old, severity: "blocker" });
				r.uncovered = [uncovered(old)];
			}),
		);
		expect(review.verdict).toBe("pass");
		expect(review.existing.map((p) => p.id)).toEqual(["A1", "uncovered"]);
	});

	it("fails on an uncovered major", () => {
		const review = computeVerdict(answer((r) => (r.uncovered = [uncovered()])));
		expect(review).toMatchObject({ verdict: "fail", blocking: [{ id: "uncovered" }] });
	});

	const unknowns = (count: number, notApplicable = 0) =>
		answer((r) => {
			for (const entry of r.results.slice(0, count)) unknown(entry);
			for (const entry of r.results.slice(count, count + notApplicable)) {
				Object.assign(entry, { verdict: "not_applicable", evidence: [], reason: "none here" });
			}
		});

	it("needs more than a fifth unknown to call the evidence insufficient", () => {
		const fifth = Math.floor(criterionIds.length * 0.2);
		expect(computeVerdict(unknowns(fifth)).verdict).toBe("pass");
		expect(computeVerdict(unknowns(fifth + 1)).verdict).toBe("insufficient_evidence");
		// Not applicable criteria do not dilute the share.
		expect(computeVerdict(unknowns(fifth, 10)).verdict).toBe("insufficient_evidence");
		expect(computeVerdict(unknowns(0, criterionIds.length)).verdict).toBe("insufficient_evidence");
	});

	it("fails rather than asking for evidence when something is already wrong", () => {
		const result = unknowns(20);
		fail(result.results[30]);
		expect(computeVerdict(result).verdict).toBe("fail");
	});

	it("gives no verdict for an answer it cannot trust", () => {
		expect(() => computeVerdict(answer((r) => r.results.pop()))).toThrow("cannot be used");
	});
});
