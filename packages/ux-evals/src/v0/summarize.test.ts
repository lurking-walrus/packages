import { describe, expect, it } from "vitest";
import type { JudgeResult, Verdict } from "./schema";
import { summarize } from "./summarize";
import { passingResultV0 } from "./testing";

function run(id: "D3" | "D4" | "G1", verdict: Verdict): JudgeResult {
	const result = passingResultV0("/dashboard", [id]);
	result.results[0]!.verdict = verdict;
	return result;
}

const runs = (...verdicts: Verdict[]) => summarize(verdicts.map((v) => run("D3", v)));

describe("summarize", () => {
	it("counts a blocking failure that 3 of 3 runs agree on", () => {
		expect(runs("fail", "fail", "fail")).toMatchObject({ overall: "fail", blocking: ["D3"] });
	});

	it("counts a blocking failure that 2 of 3 runs agree on", () => {
		expect(runs("fail", "pass", "fail")).toMatchObject({ overall: "fail", blocking: ["D3"] });
	});

	it("dismisses a blocking failure that only 1 of 3 runs saw", () => {
		expect(runs("fail", "pass", "pass")).toMatchObject({
			overall: "pass",
			blocking: [],
			dismissed: ["D3"],
		});
	});

	it("does not pass a blocking failure that still needs votes", () => {
		expect(runs("fail")).toMatchObject({ overall: "needs_votes", needsVotes: ["D3"] });
		expect(runs("fail", "pass")).toMatchObject({ overall: "needs_votes", needsVotes: ["D3"] });
		expect(runs("fail", "fail").overall).toBe("fail");
	});

	it("never blocks on minor, taste or unknown", () => {
		expect(summarize([run("D4", "fail")])).toMatchObject({ overall: "pass", comments: ["D4"] });
		expect(summarize([run("G1", "fail")])).toMatchObject({ overall: "pass", comments: ["G1"] });
		expect(runs("unknown")).toMatchObject({ overall: "pass", unknown: ["D3"] });
	});

	it("never treats no answer as a pass", () => {
		expect(summarize([]).overall).toBe("did_not_run");
	});

	it("refuses runs it cannot combine", () => {
		const other = passingResultV0("/settings", ["D3"]);
		expect(() => summarize([run("D3", "pass"), other])).toThrow("different routes");
		expect(() => runs("pass", "pass", "pass", "pass")).toThrow("at most 3");
	});
});
