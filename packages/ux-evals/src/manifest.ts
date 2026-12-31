// The evidence pack: what the judge must be given, described by a manifest.

import { type EvidenceKey, rubric } from "./rubric";

export const widths = [390, 1280] as const;
export const themes = ["light", "dark"] as const;
/** States beyond the default one. Each screen says for each whether it exists. */
export const optionalStates = ["loading", "empty", "error", "focused", "invalid"] as const;
export type State = "default" | (typeof optionalStates)[number];

export interface Screen {
	name: string;
	/** True when the screen existed before the change: before pictures are then required. */
	existing: boolean;
	/** Which states the screen has. All five are stated, so that none is left out by accident. */
	states: Record<(typeof optionalStates)[number], boolean>;
	/** The accessibility tree of the screen, or null when it could not be captured. */
	tree: string | null;
}

export interface Shot {
	file: string;
	screen: string;
	state: State;
	width: (typeof widths)[number];
	theme: (typeof themes)[number];
	phase: "before" | "after";
	/** Captured after animations ended. A picture without it does not count. */
	animations_finished: boolean;
}

export interface EvidenceManifest {
	manifest_version: "1";
	/** The changed screens. */
	screens: Screen[];
	shots: Shot[];
	/** The diff of the change, or null. */
	diff: string | null;
	/** Measurements made by code, such as contrast ratios or target sizes. */
	measurements?: string[];
}

export interface MissingItem {
	/** Such as `settings: empty, 390, dark, after`. */
	item: string;
	/** The criteria that cannot pass without it. */
	affects: string[];
}

export interface ManifestReport {
	/** The manifest is wrong. Do not judge with it. */
	errors: string[];
	missing: MissingItem[];
	/** Every criterion named by a missing item: answer `unknown`. */
	unknownCriteria: string[];
}

const isObject = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);
const filled = (value: unknown): value is string =>
	typeof value === "string" && value.trim() !== "";
const oneOf = (values: readonly unknown[], value: unknown) => values.includes(value);

function shapeErrors(manifest: unknown): string[] {
	if (!isObject(manifest)) return ["the manifest must be an object"];
	const errors: string[] = [];
	if (manifest.manifest_version !== "1") errors.push('manifest_version must be "1"');
	if (manifest.diff !== null && !filled(manifest.diff)) errors.push("diff must be a file or null");
	const { measurements, screens, shots } = manifest;
	if (measurements !== undefined && !(Array.isArray(measurements) && measurements.every(filled))) {
		errors.push("measurements must be a list of files");
	}
	const names: unknown[] = [];
	if (!Array.isArray(screens) || !screens.length)
		errors.push("screens must list the changed screens");
	else {
		for (const [i, screen] of screens.entries()) {
			const at = `screens[${i}]`;
			if (!isObject(screen) || !filled(screen.name)) {
				errors.push(`${at} needs a name`);
				continue;
			}
			if (names.includes(screen.name)) errors.push(`${at}: "${screen.name}" is listed twice`);
			names.push(screen.name);
			if (typeof screen.existing !== "boolean") errors.push(`${at}.existing must be true or false`);
			if (screen.tree !== null && !filled(screen.tree))
				errors.push(`${at}.tree must be a file or null`);
			const states = isObject(screen.states) ? screen.states : {};
			for (const state of optionalStates) {
				if (typeof states[state] !== "boolean") {
					errors.push(`${at}.states.${state} must be true or false`);
				}
			}
		}
	}
	if (!Array.isArray(shots)) return [...errors, "shots must be a list"];
	for (const [i, shot] of shots.entries()) {
		const at = `shots[${i}]`;
		if (!isObject(shot)) {
			errors.push(`${at} must be an object`);
			continue;
		}
		if (!filled(shot.file)) errors.push(`${at}.file is missing`);
		if (!names.includes(shot.screen)) errors.push(`${at}.screen is not a listed screen`);
		if (!oneOf(["default", ...optionalStates], shot.state))
			errors.push(`${at}.state is not a state`);
		if (!oneOf(widths, shot.width)) errors.push(`${at}.width must be 390 or 1280`);
		if (!oneOf(themes, shot.theme)) errors.push(`${at}.theme must be light or dark`);
		if (!oneOf(["before", "after"], shot.phase)) errors.push(`${at}.phase must be before or after`);
		if (typeof shot.animations_finished !== "boolean") {
			errors.push(`${at}.animations_finished must be true or false`);
		}
	}
	return errors;
}

/** Every file the manifest names: what a judge's evidence may cite. */
export function manifestFiles(manifest: EvidenceManifest): string[] {
	return [
		...manifest.shots.map((shot) => shot.file),
		...manifest.screens.flatMap((screen) => screen.tree ?? []),
		...(manifest.diff ? [manifest.diff] : []),
		...(manifest.measurements ?? []),
	];
}

const affected = (...keys: EvidenceKey[]) =>
	rubric.filter((c) => c.needs.some((need) => keys.includes(need))).map((c) => c.id);

/**
 * Checks a manifest. A missing item does not make it invalid: it names the criteria that are
 * then unknown. It reads no file, so the caller checks that the named files exist.
 *
 * Required per screen: the default state and every state it has, each at 390 and 1280 in light
 * and dark; before pictures of the default state (same four) if the screen existed; its
 * accessibility tree. Required once: the diff.
 */
export function validateManifest(manifest: unknown): ManifestReport {
	const errors = shapeErrors(manifest);
	if (errors.length) return { errors, missing: [], unknownCriteria: [] };
	const { screens, shots, diff } = manifest as EvidenceManifest;
	const missing: MissingItem[] = [];
	const add = (item: string, affects: string[]) => missing.push({ item, affects });
	const has = (screen: string, state: State, width: number, theme: string, phase: string) =>
		shots.some(
			(s) =>
				s.animations_finished &&
				s.screen === screen &&
				s.state === state &&
				s.width === width &&
				s.theme === theme &&
				s.phase === phase,
		);
	for (const screen of screens) {
		const states: State[] = ["default", ...optionalStates.filter((s) => screen.states[s])];
		for (const state of states) {
			for (const width of widths) {
				for (const theme of themes) {
					if (has(screen.name, state, width, theme, "after")) continue;
					// Another state's picture holds back only that state's criteria: the variant
					// is still shown by the default state.
					const keys: EvidenceKey[] =
						state === "default" ? ["shots", width === 390 ? "phone" : "desktop", theme] : [state];
					add(`${screen.name}: ${state}, ${width}, ${theme}, after`, affected(...keys));
				}
			}
		}
		if (screen.existing) {
			for (const width of widths) {
				for (const theme of themes) {
					if (has(screen.name, "default", width, theme, "before")) continue;
					add(`${screen.name}: default, ${width}, ${theme}, before`, affected("before"));
				}
			}
		}
		if (screen.tree === null) add(`${screen.name}: accessibility tree`, affected("tree"));
	}
	if (diff === null) add("diff", affected("diff"));
	const unknown = new Set(missing.flatMap((m) => m.affects));
	return {
		errors,
		missing,
		unknownCriteria: rubric.map((c) => c.id).filter((id) => unknown.has(id)),
	};
}
