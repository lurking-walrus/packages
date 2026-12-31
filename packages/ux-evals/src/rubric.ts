// The rubric, version 1: the default. It has not been calibrated yet. rubric.md and
// rubric.json are generated from this file: run `pnpm rubric:md` after a change.

export type Severity = "blocker" | "major" | "minor";

export const severities = ["blocker", "major", "minor"] as const;

/** Severity follows from what happens to a user, not from how it feels to the judge. */
export const severityDefinitions = {
	blocker: "Data loss, a task cannot be completed, or content is unreadable.",
	major:
		"In ordinary use a user is blocked from, or likely to miss, something they need; or a WCAG 2.2 level AA (or A) requirement fails.",
	minor: "Everything else, including edge cases.",
} as const satisfies Record<Severity, string>;

/** What a criterion needs from the evidence pack. A missing item makes it unknown. */
export type EvidenceKey =
	| "shots"
	| "phone"
	| "desktop"
	| "light"
	| "dark"
	| "loading"
	| "empty"
	| "error"
	| "focused"
	| "invalid"
	| "before"
	| "tree"
	| "diff";

export interface Criterion {
	/** Stable: a changed meaning gets a new ID, and a retired ID is not reused. */
	id: string;
	section: string;
	/** A yes/no question. Yes means pass. */
	text: string;
	needs: readonly EvidenceKey[];
	/** What to measure. A pass or fail must report the numbers when `numbers` is true. */
	measure?: string;
	numbers?: boolean;
	/** The lowest severity a failure may have: the question is a WCAG level A or AA requirement. */
	floor?: "major";
	/** Rule numbers in the UI standard of @kornorg/design-system (docs/UI-STANDARD.md). */
	ui: readonly string[];
	/** WCAG 2.2 success criteria. Empty for our own rules. */
	wcag: readonly string[];
}

export const rubricVersion = "1";

export const sections = [
	{ id: "A", title: "Purpose and hierarchy" },
	{ id: "B", title: "Consistency" },
	{ id: "C", title: "States" },
	{ id: "D", title: "Forms and risky actions" },
	{ id: "E", title: "Readability and access" },
	{ id: "F", title: "Variants" },
	{ id: "H", title: "Look and feel" },
] as const;

type Row = [
	id: string,
	text: string,
	needs: EvidenceKey[],
	ui: string[],
	wcag: string[],
	extra?: Pick<Criterion, "measure" | "numbers" | "floor">,
];

const rows: Row[] = [
	[
		"A1",
		"Does a visible heading or title say what this screen is?",
		["shots", "tree"],
		["1.9"],
		["2.4.2"],
	],
	[
		"A2",
		"Where there is a main task, does exactly one action stand out as primary in each view or dialog?",
		["shots"],
		["1.10"],
		[],
	],
	[
		"A3",
		"Is the main content or action visible without scrolling at 1280 wide?",
		["desktop"],
		["1.11"],
		[],
	],
	[
		"A4",
		"Can you see where you are: an active menu item, breadcrumb or back link? (not_applicable on single-page flows)",
		["shots", "tree"],
		["1.8"],
		[],
	],
	[
		"A5",
		"Are related items grouped, with more space between groups than inside them?",
		["shots"],
		["1.12"],
		[],
	],
	[
		"B1",
		"Do buttons with the same role look the same (variant, shape, height, colour)?",
		["shots"],
		["3.5"],
		[],
	],
	[
		"B2",
		"Do inputs, cards, tables and badges look like the library's components in this product's theme?",
		["shots", "diff"],
		["2.1", "3.6"],
		[],
	],
	["B3", "Do edges of stacked or side-by-side blocks line up?", ["shots"], ["1.13"], []],
	[
		"B4",
		"Is there one font family, with heading levels that step down in size?",
		["shots", "tree"],
		["3.4"],
		[],
	],
	["B5", "Do icons share one style, and does each match its meaning?", ["shots"], ["3.7"], []],
	[
		"B6",
		"Is the same thing called by the same name everywhere, in sentence case?",
		["shots", "tree"],
		["3.8", "8.1"],
		["3.2.4"],
	],
	[
		"C1",
		"Empty state: does it say what will appear here, and offer a next step?",
		["empty"],
		["5.3"],
		[],
	],
	[
		"C2",
		"Loading state: is there a sign of work that keeps the page layout?",
		["loading"],
		["5.1"],
		[],
	],
	[
		"C3",
		"Error state: does it say in plain words what went wrong and what to do, and stay on the page?",
		["error"],
		["5.2", "5.11", "8.3"],
		[],
	],
	[
		"C4",
		"Is the screen free of raw errors, stack traces, `undefined`, `null`, `NaN` and placeholder text?",
		["shots", "tree"],
		["5.4", "8.4"],
		[],
	],
	[
		"C5",
		"Does a completed action get a visible confirmation, and does a button that starts slow work show progress and refuse a second press?",
		["shots", "diff"],
		["5.6", "5.7"],
		[],
	],
	[
		"C6",
		"Do disabled controls look disabled, with the reason visible or nearby?",
		["shots", "tree"],
		["5.9"],
		[],
	],
	[
		"D1",
		"Does every field have a visible label that is not only a placeholder?",
		["shots", "tree"],
		["6.1"],
		["3.3.2"],
		{ floor: "major" },
	],
	[
		"D2",
		"Is each field error text with an icon, beside its field, saying how to fix it?",
		["invalid", "tree"],
		["6.2", "6.3"],
		["3.3.1", "3.3.3"],
	],
	[
		"D3",
		"Does a destructive action look different from the primary one, and ask for confirmation or offer undo?",
		["shots", "diff"],
		["5.10", "6.7"],
		["3.3.4"],
	],
	[
		"D4",
		'Does each button say what it does ("Save changes", not "OK" or "Submit")?',
		["shots", "tree"],
		["6.8"],
		[],
	],
	[
		"E1",
		"Is all content readable at 390 and 1280 wide, with nothing cut off, overlapped or hidden and no sideways scroll?",
		["phone", "desktop"],
		["1.1", "1.2", "1.5", "3.2"],
		["1.4.4", "1.4.10", "1.4.12"],
		{ measure: "Page scrollWidth against clientWidth at 390 wide.", numbers: true },
	],
	[
		"E2",
		"Is state and meaning never shown by colour alone?",
		["shots"],
		["2.6", "6.4"],
		["1.4.1"],
		{ floor: "major" },
	],
	[
		"E3",
		"Do controls have names, and do link and button names make sense read alone?",
		["tree"],
		["4.7", "4.8"],
		["2.4.4", "4.1.2"],
		{ floor: "major" },
	],
	[
		"E4",
		"Does the reading order in the tree match the visual order?",
		["shots", "tree"],
		["4.6"],
		["1.3.2"],
		{ floor: "major" },
	],
	[
		"E5",
		"Is the wording plain, without internal terms, codes or IDs that a user would not know?",
		["shots"],
		["8.2"],
		[],
	],
	[
		"E6",
		"Is text on page and card surfaces at least 4.5:1 (3:1 for large text), in light and dark?",
		["light", "dark"],
		["2.2"],
		["1.4.3"],
		{ measure: "Contrast ratio of the weakest text in each theme.", numbers: true, floor: "major" },
	],
	[
		"E7",
		"Is text on coloured fills (buttons, badges, banners, selected and hovered items) at least 4.5:1 (3:1 for large text), in light and dark?",
		["light", "dark"],
		["2.2", "2.8"],
		["1.4.3"],
		{
			measure: "Contrast ratio of text against its fill in each theme.",
			numbers: true,
			floor: "major",
		},
	],
	[
		"E8",
		"Are control boundaries, and icons and marks that carry meaning, at least 3:1 against what is next to them?",
		["light", "dark"],
		["2.3", "2.4"],
		["1.4.11"],
		{
			measure: "Contrast ratio of the weakest border or graphic in each theme.",
			numbers: true,
			floor: "major",
		},
	],
	[
		"E9",
		"Is the focus indicator visible on every focused control, at least 3:1, in every state, and not hidden behind other content?",
		["focused"],
		["2.5", "4.1", "4.2", "4.3"],
		["1.4.11", "2.4.7", "2.4.11"],
		{
			measure: "Contrast ratio of the focus indicator against adjacent colours.",
			numbers: true,
			floor: "major",
		},
	],
	[
		"E10",
		"Can every control be reached and used by keyboard, in an order that matches the screen, without getting stuck?",
		["tree", "diff", "focused"],
		["4.4", "4.5", "4.6", "4.11"],
		["2.1.1", "2.1.2", "2.4.3"],
		{ floor: "major" },
	],
	[
		"E11",
		"Is every pointer target at least 24 by 24 CSS px, or within a WCAG spacing or inline exception?",
		["phone"],
		["4.9", "4.10"],
		["2.5.8"],
		{
			measure: "Width and height in CSS px of the smallest target.",
			numbers: true,
			floor: "major",
		},
	],
	[
		"E12",
		"With reduced motion requested, does nothing slide, zoom, spin or pulse, and do transitions stay at 200 ms or less?",
		["diff"],
		["7.1", "7.2"],
		[],
		{ measure: "Read the supplied measurement or the motion classes in the diff." },
	],
	[
		"E13",
		"Do dialogs, sheets and menus fit a 390 wide screen, with their title and actions reachable?",
		["phone"],
		["1.1"],
		["1.4.10"],
	],
	[
		"E14",
		"Are toasts, status messages and errors announced to assistive technology without moving focus?",
		["tree", "diff"],
		["5.8"],
		["4.1.3"],
		{ floor: "major" },
	],
	[
		"F1",
		"At 390 wide, is the content rearranged for the width, not just shrunk or squeezed?",
		["phone"],
		["1.3"],
		[],
	],
	[
		"F2",
		"At 390 wide, can you still reach every main action seen at 1280?",
		["phone", "desktop", "tree"],
		["1.4"],
		[],
	],
	[
		"F3",
		"In dark mode, does every panel, image, icon and border fit the dark theme?",
		["dark"],
		["2.7"],
		[],
	],
	[
		"F4",
		"Does each visual change match the stated intent, with nothing else changed? (not_applicable when nothing existing changed)",
		["before", "diff"],
		["9.2"],
		[],
	],
	[
		"H1",
		"Does the changed screen look finished and at home in the product? Pass: what matters most is noticed first; spacing has the same rhythm as neighbouring screens; new or changed parts have the same weight, density and style as what is around them; nothing looks broken. Fail: you name the element, which of these four it breaks, and the neighbour or screen you compared it with. A preference of yours is not a fail.",
		["shots"],
		["1.12", "3.9"],
		[],
	],
];

export const rubric: readonly Criterion[] = rows.map(([id, text, needs, ui, wcag, extra]) => ({
	id,
	section: id.slice(0, 1),
	text,
	needs,
	ui,
	wcag,
	...extra,
}));

export const criterionIds: readonly string[] = rubric.map((c) => c.id);

export function criterion(id: string): Criterion | undefined {
	return rubric.find((c) => c.id === id);
}

/** The rubric as data: the content of rubric.json. */
export const rubricData = {
	version: rubricVersion,
	severities: severityDefinitions,
	sections,
	criteria: rubric,
};

export function renderRubricJson(): string {
	return `${JSON.stringify(rubricData, null, "\t")}\n`;
}

/** The rubric as Markdown: the content of rubric.md. */
export function renderRubric(): string {
	const list = (values: readonly string[]) => values.join(", ") || "none";
	const parts = [
		`# Rubric v${rubricVersion}`,
		"Generated from `src/rubric.ts` by `pnpm rubric:md`. Do not edit by hand.",
		"Not calibrated yet. Each line is a yes/no question. Yes means pass. Rule numbers are those of the UI standard in `@kornorg/design-system`. WCAG numbers are WCAG 2.2; none means a rule of our own.",
		"## Severity",
		severities.map((s) => `- **${s}**: ${severityDefinitions[s]}`).join("\n"),
		"The verdict is `fail` if any `new` problem is a blocker or major. `existing` problems never fail a change.",
	];
	for (const section of sections) {
		parts.push(`## ${section.id}. ${section.title}`);
		const table = rubric
			.filter((c) => c.section === section.id)
			.map((c) => {
				const measured = c.measure
					? ` Measure: ${c.measure}${c.numbers ? " Report the numbers." : ""}`
					: "";
				return `| ${c.id} | ${c.text}${measured} | ${c.floor ?? "any"} | ${c.needs.join(", ")} |`;
			});
		parts.push(
			[
				"| ID | Question | Lowest severity | Evidence |",
				"| --- | --- | --- | --- |",
				...table,
			].join("\n"),
		);
	}
	parts.push(
		"## Mapping",
		[
			"| ID | UI standard rules | WCAG 2.2 |",
			"| --- | --- | --- |",
			...rubric.map((c) => `| ${c.id} | ${list(c.ui)} | ${list(c.wcag)} |`),
		].join("\n"),
	);
	return `${parts.join("\n\n")}\n`;
}
