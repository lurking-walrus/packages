import { describe, expect, it } from "vitest";
import { checkResult } from "./check";
import type { EvidenceBundle } from "./evidence";
import { passingResultV0 } from "./testing";

const evidence: EvidenceBundle = {
	route: "/dashboard",
	images: [
		{ number: 1, state: "filled", viewport: "desktop", theme: "light" },
		{ number: 2, state: "filled", viewport: "phone", theme: "dark" },
	],
	tree: 'heading "Dashboard"\nbutton "OK"',
};

// biome-ignore lint/suspicious/noExplicitAny: fixtures break the answer on purpose.
type Loose = any;

const location = { image: 1, place: "top right of the card", visible_text: "OK", tree_name: null };

/** A valid answer, with one criterion's entry and anything else changed. */
function answer(change: (result: Loose, entry: (id: string) => Loose) => void = () => {}) {
	const result: Loose = passingResultV0("/dashboard");
	change(result, (id) => result.results.find((r: Loose) => r.criterion === id));
	return result;
}

const fail = (entry: Loose) =>
	Object.assign(entry, {
		verdict: "fail",
		observation: 'A button says "OK".',
		locations: [{ ...location }],
		user_harm: "The user cannot tell what will happen.",
		what_would_pass: "The button names its action.",
	});

const codes = (result: unknown, bundle = evidence) =>
	checkResult(result, bundle).map((p) => p.code);

describe("checkResult", () => {
	it("accepts a fully valid answer, with passes and a located failure", () => {
		const result = answer((r, entry) => {
			fail(entry("D4"));
			Object.assign(entry("C3"), { verdict: "unknown", missing_evidence: "no error state" });
			entry("F4").verdict = "not_applicable";
			r.visual_changes = [{ image: 1, change: "New card", matches_intent: "yes" }];
			r.uncovered_problems = [{ image: 2, problem: "Something else" }];
			r.overall = "pass";
		});
		expect(checkResult(result, { ...evidence, notCaptured: ["C3"] })).toEqual([]);
		expect(checkResult(passingResultV0("/dashboard"))).toEqual([]);
	});

	const rejections: [string, string, Parameters<typeof answer>[0]][] = [
		["an unknown criterion ID", "unknown_criterion", (_, e) => (e("A1").criterion = "Z9")],
		[
			"a missing criterion",
			"missing_criterion",
			(r) => (r.results = r.results.filter((x: Loose) => x.criterion !== "B2")),
		],
		["a verdict outside the four", "bad_verdict", (_, e) => (e("A1").verdict = "maybe")],
		[
			"a fail with no evidence",
			"fail_without_evidence",
			(_, e) => (fail(e("A1")).user_harm = null),
		],
		["a fail with no location", "fail_without_location", (_, e) => (fail(e("A1")).locations = [])],
		[
			"a location with no place or element",
			"fail_without_location",
			(_, e) => (fail(e("A1")).locations = [{ ...location, place: " ", visible_text: null }]),
		],
		[
			"a location on an image that does not exist",
			"unknown_image",
			(_, e) => (fail(e("A1")).locations[0].image = 9),
		],
		[
			"a quote that is not in the tree",
			"quote_not_in_tree",
			(_, e) => (fail(e("A1")).locations[0].visible_text = "Cancel"),
		],
		["an answer for another route", "wrong_route", (r) => (r.route = "/settings")],
		["an answer with no route", "shape", (r) => (r.route = "")],
		[
			"a criterion answered twice",
			"duplicate_criterion",
			(r) => r.results.push({ ...r.results[0] }),
		],
		[
			"a criterion nobody asked for",
			"unrequested_criterion",
			(r) => r.results.push({ ...r.results[0], criterion: "J3" }),
		],
		[
			"an unknown without a reason",
			"unknown_without_reason",
			(_, e) => (e("A1").verdict = "unknown"),
		],
		["a missing field", "shape", (_, e) => delete e("A1").observation],
		["a field the schema lacks", "shape", (r) => (r.score = 9)],
		["a wrong type", "shape", (r) => (r.results[0].locations = null)],
	];
	it.each(rejections)("rejects %s", (_, code, change) => {
		expect(codes(answer(change))).toContain(code);
	});

	it("rejects a pass on a criterion that was not captured", () => {
		expect(codes(answer(), { ...evidence, notCaptured: ["C3"] })).toEqual(["pass_not_captured"]);
	});

	it.each([
		["D3", "blocker"],
		["D1", "major"],
	])("rejects an overall pass while %s (%s) failed", (id) => {
		const result = answer((r, entry) => {
			fail(entry(id));
			r.overall = "pass";
		});
		expect(codes(result)).toEqual(["overall_pass_with_blocking_failure"]);
	});

	it("rejects something that is not an object", () => {
		expect(codes("looks good")).toEqual(["shape"]);
		expect(codes(null)).toEqual(["shape"]);
	});
});
