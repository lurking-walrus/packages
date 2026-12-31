import { type EvidenceManifest, themes, validateManifest, widths } from "./manifest";
import { criterionIds, rubricVersion } from "./rubric";
import type { JudgeResult } from "./schema";

export { evidenceProblemsV0, passingResultV0 } from "./v0/testing";

/** A valid answer that passes every criterion, to build test cases from. */
export function passingResult(file = "diff.patch"): JudgeResult {
	return {
		rubric_version: rubricVersion,
		results: criterionIds.map((id) => ({
			id,
			verdict: "pass",
			evidence: [{ file, observation: "Checked; measured 7.0:1." }],
			reason: null,
			problems: [],
		})),
		uncovered: [],
		suspicious_content: [],
	};
}

/** A complete manifest for one existing screen with no extra states, for tests. */
export function completeManifest(screen = "settings"): EvidenceManifest {
	return {
		manifest_version: "1",
		screens: [
			{
				name: screen,
				existing: true,
				states: { loading: false, empty: false, error: false, focused: false, invalid: false },
				tree: "tree.txt",
			},
		],
		shots: (["before", "after"] as const).flatMap((phase) =>
			widths.flatMap((width) =>
				themes.map((theme) => ({
					file: `${phase}-${width}-${theme}.png`,
					screen,
					state: "default" as const,
					width,
					theme,
					phase,
					animations_finished: true,
				})),
			),
		),
		diff: "diff.patch",
	};
}

/**
 * What an app's own test runs over the evidence it collects, before a judge sees it. One line
 * per error or missing item, so `expect(manifestProblems(manifest)).toEqual([])` shows all.
 */
export function manifestProblems(manifest: unknown): string[] {
	const { errors, missing } = validateManifest(manifest);
	return [...errors, ...missing.map((m) => `missing ${m.item}`)];
}
