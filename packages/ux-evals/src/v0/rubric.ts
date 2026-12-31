// The rubric, version 0, kept as it was. It has not been calibrated. rubric-v0.md is
// generated from this file: run `pnpm rubric:md` after a change.

export type Severity = "blocker" | "major" | "minor" | "comment";
export type EvidenceKind = "pictures" | "tree" | "facts" | "journey";

export interface Criterion {
	/** Stable: a changed meaning gets a new ID, and a retired ID is not reused. */
	id: string;
	section: string;
	/** A yes/no question. Yes means pass. */
	text: string;
	/** What a failure does. `comment` never blocks. */
	severity: Severity;
	needs: readonly EvidenceKind[];
	/** `code` criteria are measured, and never asked of the judge. */
	decidedBy: "judge" | "code";
	/** N1 to N10 are Nielsen's heuristics; DS is the design system. */
	source: string;
}

export const rubricVersion = "0";

export const sections = [
	{
		id: "A",
		title: "Purpose and hierarchy",
		note: "",
	},
	{
		id: "B",
		title: "Consistency with the design system",
		note: "",
	},
	{
		id: "C",
		title: "States",
		note: "Use only the states in the evidence. If a required state is missing, answer `unknown` and name it.",
	},
	{
		id: "D",
		title: "Forms and risky actions",
		note: "",
	},
	{
		id: "E",
		title: "Readability and access",
		note: "Contrast, target size, focus and overflow are measured in L1. Do not judge them here.",
	},
	{
		id: "F",
		title: "Variants",
		note: "",
	},
	{
		id: "G",
		title: "Taste: comment only, never blocks",
		note: "",
	},
	{
		id: "J",
		title: "Journeys: from the live run",
		note: "---",
	},
] as const;

export const rubric = [
	{
		id: "A1",
		section: "A",
		text: "Does a visible heading or title say what this page is?",
		severity: "major",
		needs: ["pictures", "tree"],
		decidedBy: "judge",
		source: "N1",
	},
	{
		id: "A2",
		section: "A",
		text: "If the page has a main task, does exactly one action stand out as primary in each view or dialog?",
		severity: "major",
		needs: ["pictures"],
		decidedBy: "judge",
		source: "N8, DS",
	},
	{
		id: "A3",
		section: "A",
		text: "Is the main content or action visible without scrolling at desktop size?",
		severity: "minor",
		needs: ["pictures"],
		decidedBy: "judge",
		source: "N8",
	},
	{
		id: "A4",
		section: "A",
		text: "Can you see where you are: an active menu item, breadcrumb or back link? (n/a on single-page flows)",
		severity: "major",
		needs: ["pictures", "tree"],
		decidedBy: "judge",
		source: "N1, N3",
	},
	{
		id: "A5",
		section: "A",
		text: "Are related items grouped, with more space between groups than inside them?",
		severity: "minor",
		needs: ["pictures"],
		decidedBy: "judge",
		source: "N8",
	},
	{
		id: "B1",
		section: "B",
		text: "Do buttons with the same role look the same on the page (shape, height, color)?",
		severity: "major",
		needs: ["pictures"],
		decidedBy: "judge",
		source: "N4, DS",
	},
	{
		id: "B2",
		section: "B",
		text: "Do inputs, cards, tables and badges match the design-system reference picture?",
		severity: "major",
		needs: ["pictures"],
		decidedBy: "judge",
		source: "DS",
	},
	{
		id: "B3",
		section: "B",
		text: "Do edges of stacked or side-by-side blocks line up?",
		severity: "minor",
		needs: ["pictures"],
		decidedBy: "judge",
		source: "DS",
	},
	{
		id: "B4",
		section: "B",
		text: "Is there one font family, with heading levels that step down in size?",
		severity: "minor",
		needs: ["pictures", "tree"],
		decidedBy: "judge",
		source: "DS",
	},
	{
		id: "B5",
		section: "B",
		text: "Do icons share one style, and does each match its meaning?",
		severity: "minor",
		needs: ["pictures"],
		decidedBy: "judge",
		source: "N4",
	},
	{
		id: "B6",
		section: "B",
		text: "Is the same thing called by the same name throughout the page?",
		severity: "minor",
		needs: ["pictures", "tree"],
		decidedBy: "judge",
		source: "N4",
	},
	{
		id: "C1",
		section: "C",
		text: "Empty state: does it say what will appear here, and offer a next step?",
		severity: "major",
		needs: ["pictures"],
		decidedBy: "judge",
		source: "N1",
	},
	{
		id: "C2",
		section: "C",
		text: "Loading state: is there a visible sign of work that keeps the page layout?",
		severity: "major",
		needs: ["pictures"],
		decidedBy: "judge",
		source: "N1",
	},
	{
		id: "C3",
		section: "C",
		text: "Error state: does it say in plain words what went wrong and what to do?",
		severity: "major",
		needs: ["pictures"],
		decidedBy: "judge",
		source: "N9",
	},
	{
		id: "C4",
		section: "C",
		text: "Is the page free of raw errors, stack traces, `undefined`, `null`, `NaN` and placeholder text?",
		severity: "blocker",
		needs: ["pictures", "tree"],
		decidedBy: "judge",
		source: "N2, N9",
	},
	{
		id: "C5",
		section: "C",
		text: "After a completed action, does the page confirm it?",
		severity: "major",
		needs: ["pictures", "tree"],
		decidedBy: "judge",
		source: "N1",
	},
	{
		id: "C6",
		section: "C",
		text: "Do disabled controls look disabled, with the reason visible or nearby?",
		severity: "minor",
		needs: ["pictures", "tree"],
		decidedBy: "judge",
		source: "N5",
	},
	{
		id: "D1",
		section: "D",
		text: "Does every field have a visible label that is not only a placeholder?",
		severity: "major",
		needs: ["pictures", "tree"],
		decidedBy: "judge",
		source: "WCAG 3.3.2",
	},
	{
		id: "D2",
		section: "D",
		text: "Do field errors sit beside their field and say how to fix it?",
		severity: "major",
		needs: ["pictures", "tree"],
		decidedBy: "judge",
		source: "WCAG 3.3.1, 3.3.3",
	},
	{
		id: "D3",
		section: "D",
		text: "Does a destructive action look different from the primary one, and ask for confirmation or offer undo?",
		severity: "blocker",
		needs: ["pictures", "tree"],
		decidedBy: "judge",
		source: "N3, N5",
	},
	{
		id: "D4",
		section: "D",
		text: 'Does each button say what it does ("Save changes", not "OK" or "Submit")?',
		severity: "minor",
		needs: ["pictures", "tree"],
		decidedBy: "judge",
		source: "N2",
	},
	{
		id: "E1",
		section: "E",
		text: "Is all text readable, with none cut off, overlapped or hidden in any variant?",
		severity: "blocker",
		needs: ["pictures"],
		decidedBy: "judge",
		source: "N8",
	},
	{
		id: "E2",
		section: "E",
		text: "Is meaning never carried by color alone?",
		severity: "major",
		needs: ["pictures"],
		decidedBy: "judge",
		source: "WCAG 1.4.1",
	},
	{
		id: "E3",
		section: "E",
		text: "Do link and button names make sense when read alone in the tree?",
		severity: "major",
		needs: ["tree"],
		decidedBy: "judge",
		source: "WCAG 2.4.4",
	},
	{
		id: "E4",
		section: "E",
		text: "Does the reading order in the tree match the visual order?",
		severity: "major",
		needs: ["pictures", "tree"],
		decidedBy: "judge",
		source: "WCAG 1.3.2",
	},
	{
		id: "E5",
		section: "E",
		text: "Is the wording plain, without internal terms, codes or IDs that a user would not know?",
		severity: "major",
		needs: ["pictures"],
		decidedBy: "judge",
		source: "N2",
	},
	{
		id: "F1",
		section: "F",
		text: "Phone: is the content rearranged for the width, not just shrunk or squeezed?",
		severity: "major",
		needs: ["pictures"],
		decidedBy: "judge",
		source: "DS",
	},
	{
		id: "F2",
		section: "F",
		text: "Phone: can you still reach every main action seen on desktop?",
		severity: "blocker",
		needs: ["pictures", "tree"],
		decidedBy: "judge",
		source: "N7",
	},
	{
		id: "F3",
		section: "F",
		text: "Dark: does every panel, image, icon and border fit the dark theme?",
		severity: "major",
		needs: ["pictures"],
		decidedBy: "judge",
		source: "DS",
	},
	{
		id: "F4",
		section: "F",
		text: "Does each visual change match the stated intent, with nothing else changed? (only with a diff)",
		severity: "major",
		needs: ["pictures"],
		decidedBy: "judge",
		source: "process",
	},
	{
		id: "G1",
		section: "G",
		text: 'Does the page look closer to the owner\'s "good" examples than to the "bad" ones?',
		severity: "comment",
		needs: ["pictures"],
		decidedBy: "judge",
		source: "",
	},
	{
		id: "G2",
		section: "G",
		text: "Is there at least one deliberate choice that makes this product recognizable?",
		severity: "comment",
		needs: ["pictures"],
		decidedBy: "judge",
		source: "",
	},
	{
		id: "J1",
		section: "J",
		text: "Was the goal reached? (decided by code)",
		severity: "blocker",
		needs: ["journey"],
		decidedBy: "code",
		source: "",
	},
	{
		id: "J2",
		section: "J",
		text: "Was it reached within the step limit? (decided by code)",
		severity: "major",
		needs: ["journey"],
		decidedBy: "code",
		source: "",
	},
	{
		id: "J3",
		section: "J",
		text: "Was the next step always visible, with no guessing or typed URLs?",
		severity: "major",
		needs: ["journey"],
		decidedBy: "judge",
		source: "",
	},
	{
		id: "J4",
		section: "J",
		text: "Did every action give visible feedback?",
		severity: "major",
		needs: ["journey"],
		decidedBy: "judge",
		source: "",
	},
	{
		id: "J5",
		section: "J",
		text: "Could you go back or cancel at each step without losing work?",
		severity: "major",
		needs: ["journey"],
		decidedBy: "judge",
		source: "",
	},
	{
		id: "J6",
		section: "J",
		text: "Was every request for information needed at that point?",
		severity: "minor",
		needs: ["journey"],
		decidedBy: "judge",
		source: "",
	},
] as const satisfies readonly Criterion[];

export type CriterionId = (typeof rubric)[number]["id"];
export type JudgeCriterionId = Exclude<CriterionId, "J1" | "J2">;

const ids = (keep: (c: Criterion) => boolean) =>
	rubric.filter(keep).map((c) => c.id as JudgeCriterionId);

/** Every criterion a judge may be asked about. */
export const judgeCriteria = ids((c) => c.decidedBy === "judge");
/** What one screen review of a route answers: sections A to F. */
export const screenCriteria = ids((c) => "ABCDEF".includes(c.section));
/** What a judge answers from its notes after a journey. J1 and J2 are decided by code. */
export const journeyCriteria = ids((c) => c.section === "J" && c.decidedBy === "judge");

export function criterion(id: string): Criterion | undefined {
	return rubric.find((c) => c.id === id);
}

export function isBlocking(severity: Severity): boolean {
	return severity === "blocker" || severity === "major";
}

/** The rubric as Markdown: the content of rubric-v0.md. */
export function renderRubric(): string {
	const parts = [
		`# Rubric v${rubricVersion}`,
		"Generated from `src/rubric.ts` by `pnpm rubric:md`. Do not edit by hand.",
		"A first version, not calibrated yet. Each line is a yes/no question. Yes means pass.",
		"Sources: N1 to N10 are Nielsen's heuristics, WCAG is WCAG 2.2, DS is the design system.",
	];
	for (const section of sections) {
		parts.push(`## ${section.id}. ${section.title}`);
		if (section.note) parts.push(section.note);
		const rows = rubric
			.filter((c) => c.section === section.id)
			.map(
				(c: Criterion) =>
					`| ${c.id} | ${c.text} | ${c.severity} | ${c.needs.join(", ")} | ${c.decidedBy} | ${c.source} |`,
			);
		parts.push(
			[
				"| ID | Question | Severity | Evidence | Decided by | Source |",
				"| --- | --- | --- | --- | --- | --- |",
				...rows,
			].join("\n"),
		);
	}
	return `${parts.join("\n\n")}\n`;
}
