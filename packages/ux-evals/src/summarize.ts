import { criterion, isBlocking, type JudgeCriterionId } from "./rubric";
import type { JudgeResult } from "./schema";

/** Judge runs per route: one pass, then two more for each blocking failure. */
export const VOTES = 3;
/** How many of them must say fail for a blocking failure to count. */
export const AGREEMENT = 2;

export interface Summary {
	/**
	 * `needs_votes`: a blocking failure is not yet confirmed or dismissed. `did_not_run`: there
	 * is no answer. Only `pass` is a pass.
	 */
	overall: "pass" | "fail" | "needs_votes" | "did_not_run";
	/** Confirmed blocker and major failures. */
	blocking: JudgeCriterionId[];
	/** Ask these again, in fresh contexts. */
	needsVotes: JudgeCriterionId[];
	/** Blocking failures that too few runs agreed on. */
	dismissed: JudgeCriterionId[];
	/** Minor and taste failures. They never block. */
	comments: JudgeCriterionId[];
	/** Answered unknown by at least one run and failed by none. It never blocks. */
	unknown: JudgeCriterionId[];
}

/**
 * The outcome of one route from up to three runs, the first one first. Code decides it, not
 * the judge. Run `checkResult` on every answer before passing it here.
 */
export function summarize(results: readonly JudgeResult[]): Summary {
	if (results.length > VOTES) throw new Error(`at most ${VOTES} runs, not ${results.length}`);
	if (new Set(results.map((r) => r.route)).size > 1) {
		throw new Error("the runs are for different routes");
	}
	const summary: Summary = {
		overall: "did_not_run",
		blocking: [],
		needsVotes: [],
		dismissed: [],
		comments: [],
		unknown: [],
	};
	const answers = results.flatMap((r) => r.results);
	if (!answers.length) return summary;

	for (const id of new Set(answers.map((a) => a.criterion))) {
		const known = criterion(id);
		if (!known) throw new Error(`unknown criterion ${id}`);
		// One vote per run.
		const votes = results.flatMap((r) => r.results.find((a) => a.criterion === id) ?? []);
		const fails = votes.filter((a) => a.verdict === "fail").length;
		if (!fails) {
			if (votes.some((a) => a.verdict === "unknown")) summary.unknown.push(id);
		} else if (!isBlocking(known.severity)) summary.comments.push(id);
		else if (fails >= AGREEMENT) summary.blocking.push(id);
		else if (fails + VOTES - votes.length >= AGREEMENT) summary.needsVotes.push(id);
		else summary.dismissed.push(id);
	}
	summary.overall = summary.blocking.length
		? "fail"
		: summary.needsVotes.length
			? "needs_votes"
			: "pass";
	return summary;
}
