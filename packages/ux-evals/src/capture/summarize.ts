// The L1 gate: measured failures per rubric ID, optionally against a baseline.

import type { Finding, Kind } from "./measure";

export interface Measurements {
	measurements_version: "1";
	findings: Finding[];
	/** Screens and states that could not be captured. */
	errors: string[];
	[more: string]: unknown;
}

// For these a smaller value is worse.
const RISING: readonly Kind[] = ["text-contrast", "control-contrast", "focus-indicator"];
const SMALLER_IS_WORSE: readonly Kind[] = [...RISING, "target-size"];

interface Group {
	count: number;
	worst: number | undefined;
	example: Finding;
}

const worse = (kind: Kind, a: number, b: number) =>
	SMALLER_IS_WORSE.includes(kind) ? a < b : a > b;

function groups(findings: readonly Finding[]): Map<string, Group> {
	const found = new Map<string, Group>();
	for (const f of findings) {
		if (f.status !== "fail" || f.severity !== "major") continue;
		const key = [f.kind, f.screen, f.state, f.width, f.theme].join("|");
		const group = found.get(key) ?? { count: 0, worst: undefined, example: f };
		group.count++;
		if (
			f.value !== undefined &&
			(group.worst === undefined || worse(f.kind, f.value, group.worst))
		) {
			group.worst = f.value;
			group.example = f;
		}
		found.set(key, group);
	}
	return found;
}

/**
 * The major failures that are worse than the baseline: more of a kind on one screen, state,
 * width and theme, or a weaker weakest value. With no baseline, every major failure.
 */
export function regressions(current: Measurements, baseline?: Measurements): Finding[] {
	const old = groups(baseline?.findings ?? []);
	return [...groups(current.findings)].flatMap(([key, group]) => {
		const was = old.get(key);
		const regressed =
			!was ||
			group.count > was.count ||
			(group.worst !== undefined &&
				was.worst !== undefined &&
				worse(group.example.kind, group.worst, was.worst));
		return regressed ? [group.example] : [];
	});
}

export interface Summary {
	text: string;
	/** True when the gate fails. */
	failed: boolean;
}

export function summarizeMeasurements(current: Measurements, baseline?: Measurements): Summary {
	const ids = [...new Set(current.findings.flatMap((f) => f.rubric))].sort((a, b) =>
		a.localeCompare(b, "en", { numeric: true }),
	);
	const bad = regressions(current, baseline);
	const lines = [
		`${"ID".padEnd(10)}${"major".padStart(6)}${"minor".padStart(7)}${"unknown".padStart(9)}  weakest`,
	];
	for (const id of ids) {
		const mine = current.findings.filter((f) => f.rubric.includes(id));
		const fails = mine.filter((f) => f.status === "fail");
		const unknowns = mine.filter((f) => f.status === "unknown");
		const unknown = unknowns.length;
		if (!fails.length && !unknown) continue;
		const first = fails.find((f) => f.severity === "major") ?? fails[0] ?? unknowns[0];
		const example = first
			? `${first.screen}/${first.state} ${first.width} ${first.theme} ${first.locator}: ${first.value ?? ""} ${first.detail}`
			: "";
		const count = (severity: string) => fails.filter((f) => f.severity === severity).length;
		lines.push(
			`${id.padEnd(10)}${String(count("major")).padStart(6)}${String(count("minor")).padStart(7)}${String(unknown).padStart(9)}  ${example}`,
		);
	}
	if (lines.length === 1) lines.push("no failures and nothing unknown");
	const total = (status: Finding["status"]) =>
		current.findings.filter((f) => f.status === status).length;
	lines.push(`total: ${total("pass")} pass, ${total("fail")} fail, ${total("unknown")} unknown`);
	for (const error of current.errors) lines.push(`not captured: ${error}`);
	if (baseline && bad.length) {
		lines.push("", "worse than the baseline:");
		for (const f of bad) {
			lines.push(
				`  ${f.rubric.join(",")} ${f.kind} ${f.screen}/${f.state} ${f.width} ${f.theme} ${f.locator}: ${f.detail}`,
			);
		}
	}
	const failed = bad.length > 0 || current.errors.length > 0;
	lines.push("", failed ? "FAIL" : baseline ? "PASS: nothing worse than the baseline" : "PASS");
	return { text: lines.join("\n"), failed };
}
