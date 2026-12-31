// Turns what the page reported into findings, each with the rubric IDs it informs.

import {
	blend,
	chromatic,
	contrast,
	effectiveBackground,
	hex,
	type Rgba,
	textThreshold,
} from "./color";
import type {
	CoveredBy,
	PixelChange,
	RawAnimation,
	RawControl,
	RawFocus,
	RawPage,
	RawText,
} from "./page";

export type Status = "pass" | "fail" | "unknown" | "exempt";

export type Kind =
	| "text-contrast"
	| "control-contrast"
	| "focus-indicator"
	| "focus-obscured"
	| "focus-unreached"
	| "target-size"
	| "overflow"
	| "clipped"
	| "page-lang"
	| "page-title"
	| "image-alt"
	| "control-name"
	| "placeholder-label"
	| "reduced-motion";

export interface Where {
	screen: string;
	state: string;
	width: number;
	theme: "light" | "dark";
}

export interface Finding extends Where {
	kind: Kind;
	/** Rubric IDs. `uncovered` when no criterion covers it. */
	rubric: string[];
	severity: "major" | "minor";
	status: Status;
	locator: string;
	/** The ratio or size measured, and what it must reach. */
	value?: number;
	threshold?: number;
	detail: string;
	/** For `focus-obscured`: what lies over the element. */
	coveredBy?: CoveredBy;
}

type Found = Omit<Finding, keyof Where>;

function textFinding(raw: RawText): Found {
	const threshold = textThreshold(raw.size, raw.weight);
	const background = effectiveBackground(raw.layers, raw.canvas);
	const onFill = raw.onControl || ("color" in background && chromatic(background.color));
	const base = {
		kind: "text-contrast" as const,
		rubric: [onFill ? "E7" : "E6"],
		severity: "major" as const,
		locator: raw.locator,
		threshold,
	};
	const type = `${raw.size}px/${raw.weight} "${raw.text}"`;
	if ("unknown" in background) {
		return { ...base, status: "unknown", detail: `${type}: ${background.unknown}` };
	}
	const color = blend(raw.color, background.color);
	const value = contrast(color, background.color);
	return {
		...base,
		status: raw.disabled ? "exempt" : value >= threshold ? "pass" : "fail",
		value,
		detail: `${type}: ${hex(color)} on ${hex(background.color)}`,
	};
}

function controlFinding(raw: RawControl): Found {
	const base = {
		kind: "control-contrast" as const,
		rubric: ["E8"],
		severity: "major" as const,
		locator: raw.locator,
		threshold: 3,
	};
	const around = effectiveBackground(raw.around, raw.canvas);
	if (raw.native)
		return { ...base, status: "unknown", detail: `${raw.kind}: drawn by the browser` };
	if ("unknown" in around || raw.fillImage) {
		return { ...base, status: "unknown", detail: `${raw.kind}: over an image or gradient` };
	}
	const surface = around.color;
	const fill = blend(raw.fill, surface);
	const edges = raw.borders.map((border) => blend(border, fill));
	const value = Math.max(...[fill, ...edges].map((color) => contrast(color, surface)));
	const best = [fill, ...edges].find((color) => contrast(color, surface) === value) as Rgba;
	return {
		...base,
		status: raw.disabled ? "exempt" : value >= 3 ? "pass" : "fail",
		value,
		detail: `${raw.kind}: ${edges.length ? "boundary" : "fill"} ${hex(best)} on ${hex(surface)}`,
	};
}

export function pageFindings(raw: RawPage, where: Where): Finding[] {
	const found: Found[] = [
		...raw.texts.map(textFinding),
		...raw.controls.map(controlFinding),
		...raw.targets.map((t): Found => {
			return {
				kind: "target-size",
				rubric: ["E11"],
				severity: "major",
				status: t.exception ? "exempt" : "fail",
				locator: t.locator,
				value: Math.min(t.width, t.height),
				threshold: 24,
				detail: `${t.width}x${t.height} CSS px${t.exception ? `, ${t.exception} exception` : ""}`,
			};
		}),
		...raw.overflow.map((o): Found => {
			const past = o.kind === "past-viewport";
			return {
				kind: past ? "overflow" : "clipped",
				rubric: o.inDialog ? ["E1", "E13"] : ["E1"],
				severity: past ? "major" : "minor",
				status: "fail",
				locator: o.locator,
				value: o.by,
				detail: past ? `${o.by}px past the viewport` : `${o.by}px of content cut off`,
			};
		}),
		...raw.imagesWithoutAlt.map(
			(locator): Found => ({
				kind: "image-alt",
				rubric: ["E3"],
				severity: "major",
				status: "fail",
				locator,
				detail: "img without alt",
			}),
		),
		...raw.unnamed.map(
			(u): Found => ({
				kind: u.placeholderOnly ? "placeholder-label" : "control-name",
				rubric: u.field ? ["D1", "E3"] : ["E3"],
				severity: "major",
				status: "fail",
				locator: u.locator,
				detail: u.placeholderOnly ? "only a placeholder names it" : "no accessible name",
			}),
		),
	];
	if (raw.scrollWidth > raw.clientWidth) {
		found.push({
			kind: "overflow",
			rubric: ["E1"],
			severity: "major",
			status: "fail",
			locator: "document",
			value: raw.scrollWidth - raw.clientWidth,
			detail: `scrollWidth ${raw.scrollWidth}, clientWidth ${raw.clientWidth}`,
		});
	}
	const basics = [
		["page-lang", "uncovered", raw.lang, "html has no lang"],
		["page-title", "A1", raw.title, "the page has no title"],
	] as const;
	for (const [kind, id, value, detail] of basics) {
		if (value.trim()) continue;
		found.push({
			kind,
			rubric: [id],
			severity: "major",
			status: "fail",
			locator: "document",
			detail,
		});
	}
	return found.map((finding) => ({ ...where, ...finding }));
}

/**
 * The contrast an indicator seen in pixels reaches: that of the change at least a fifth of the
 * changed pixels meet, so that a few antialiased pixels decide nothing. Null when nothing changed.
 */
export function pixelContrast(
	changes: readonly PixelChange[],
): { value: number; after: Rgba; before: Rgba } | null {
	const total = changes.reduce((sum, c) => sum + c.count, 0);
	if (total < 8) return null;
	const sorted = changes
		.map((c) => ({ ...c, value: contrast(c.after, c.before) }))
		.sort((a, b) => b.value - a.value);
	const needed = Math.max(8, total / 5);
	let seen = 0;
	for (const change of sorted) {
		seen += change.count;
		if (seen >= needed) return change;
	}
	return null;
}

function describeCover(by: CoveredBy): string {
	const what = [by.role, by.label && `"${by.label}"`].filter(Boolean).join(" ");
	const traits = [by.position, what, by.dismissible ? "has a button" : "no button"];
	return `${by.locator} (${traits.filter(Boolean).join(", ")})`;
}

function obscured(raw: RawFocus): Pick<Finding, "severity" | "detail" | "coveredBy"> | null {
	if (!raw.inView) return { severity: "major", detail: "outside the viewport when focused" };
	const { points, covered, centre, by } = raw.coverage;
	if (!covered || !by) return null;
	const most = centre || covered * 2 > points;
	return {
		severity: most ? "major" : "minor",
		detail: `${most ? "covered" : "partly covered"} (${covered} of ${points} points) by ${describeCover(by)}`,
		coveredBy: by,
	};
}

/** Why the computed style alone cannot give the indicator's contrast, or null when it can. */
export function unreadable(raw: RawFocus): string | null {
	if (raw.indicator === "none") return null;
	if (raw.indicator === "default") return "the browser's default ring";
	if (raw.indicator === "other") return "the indicator is not an outline, ring, border or fill";
	return "unknown" in effectiveBackground(raw.around, raw.canvas)
		? "over an image or gradient"
		: null;
}

export function focusFinding(raw: RawFocus, where: Where): Finding[] {
	const base = {
		...where,
		rubric: ["E9"],
		severity: "major" as const,
		locator: raw.locator,
	};
	const found: Finding[] = [];
	const cover = obscured(raw);
	if (cover) found.push({ ...base, kind: "focus-obscured", status: "fail", ...cover });
	const indicator = { ...base, kind: "focus-indicator" as const, threshold: 3 };
	const around = effectiveBackground(raw.around, raw.canvas);
	const why = unreadable(raw);
	if (raw.indicator === "none") {
		found.push({ ...indicator, status: "fail", value: 1, detail: "nothing changes on focus" });
	} else if (why || !raw.color || "unknown" in around) {
		const seen = pixelContrast(raw.changes ?? []);
		found.push(
			seen
				? {
						...indicator,
						status: seen.value >= 3 ? "pass" : "fail",
						value: seen.value,
						detail: `${raw.indicator} ${hex(seen.after)} against ${hex(seen.before)}, from pixels`,
					}
				: {
						...indicator,
						status: "unknown",
						detail: `${why}; ${raw.changes ? "no change seen in the pixels" : "pixels not read"}`,
					},
		);
	} else {
		const fill = blend(raw.fill, around.color);
		// A border or fill change is judged against what it was; a ring against what it lies on.
		const next = raw.was
			? blend(raw.was, around.color)
			: raw.indicator === "outline" && raw.offset < 0
				? fill
				: around.color;
		const color = blend(raw.color, next);
		const value = contrast(color, next);
		found.push({
			...indicator,
			status: value >= 3 ? "pass" : "fail",
			value,
			detail: `${raw.indicator} ${hex(color)} against ${hex(next)}`,
		});
	}
	return found;
}

export function unreachedFinding(expected: number, reached: number, where: Where): Finding {
	return {
		...where,
		kind: "focus-unreached",
		rubric: ["E10"],
		severity: "major",
		status: "fail",
		locator: "document",
		value: expected - reached,
		detail: `Tab reached ${reached} of ${expected} focusable elements`,
	};
}

/** What still moved with reduced motion requested. Over 200 ms, or endless, fails. */
export function motionFindings(animations: RawAnimation[], where: Where): Finding[] {
	return animations.map((a) => {
		const total = a.iterations < 0 ? null : Math.round(a.durationMs * a.iterations);
		return {
			...where,
			kind: "reduced-motion",
			rubric: ["E12"],
			severity: "minor",
			status: total === null || total > 200 ? "fail" : "pass",
			locator: a.locator,
			...(total === null ? {} : { value: total }),
			threshold: 200,
			detail: `${a.name} (${a.properties.join(", ")}): ${total === null ? "never ends" : `${total}ms`}`,
		};
	});
}
