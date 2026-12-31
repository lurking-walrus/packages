// The config file of `ux-evals capture`. Steps are a closed list: no code from a config runs.

import { optionalStates, widths } from "../manifest";

export interface Target {
	role?: string;
	/** The accessible name, with `role`. */
	name?: string;
	label?: string;
	text?: string;
	testId?: string;
}

export type Step =
	| { click: Target }
	| { fill: Target; value: string }
	| { press: string; on?: Target }
	| { focus: Target }
	| { hover: Target }
	| { waitFor: Target };

export interface StateConfig {
	/** loading, empty, error, focused or invalid. Another ID is captured as its own screen. */
	id: string;
	/** A different URL for this state, such as one that shows the empty list. */
	path?: string;
	steps?: Step[];
}

export interface ScreenConfig {
	id: string;
	path: string;
	/** True when the screen did not exist before the change. */
	new?: boolean;
	states?: StateConfig[];
	/** States this screen does not have. A state neither listed nor here counts as missing. */
	absent?: string[];
}

export interface CaptureConfig {
	baseUrl: string;
	screens: ScreenConfig[];
	viewports?: { width: 390 | 1280; height: number }[];
	schemes?: ("light" | "dark")[];
	/** The output of an earlier capture, to pair with as before pictures. */
	before?: string;
	/** A Playwright storage state file, for pages behind a sign-in. */
	storageState?: string;
	/** How many Tab presses the focus walk may make. */
	maxTabStops?: number;
	/** The longest wait for a page to stop changing. */
	stableTimeoutMs?: number;
}

export const defaultViewports = [
	{ width: 390, height: 844 },
	{ width: 1280, height: 800 },
] as const;

const ID = /^[a-z0-9][a-z0-9_-]*$/i;
const STEPS = ["click", "fill", "press", "focus", "hover", "waitFor"] as const;
const TARGET_KEYS = ["role", "name", "label", "text", "testId"];

const isObject = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

function targetErrors(target: unknown, at: string): string[] {
	if (!isObject(target)) return [`${at} must be an object`];
	const extra = Object.keys(target).filter((key) => !TARGET_KEYS.includes(key));
	const errors = extra.map((key) => `${at}.${key} is not a way to find an element`);
	if (!["role", "label", "text", "testId"].some((key) => typeof target[key] === "string")) {
		errors.push(`${at} needs role, label, text or testId`);
	}
	return errors;
}

function stepErrors(step: unknown, at: string): string[] {
	if (!isObject(step)) return [`${at} must be an object`];
	const kinds = STEPS.filter((kind) => kind in step);
	const [kind] = kinds;
	if (kinds.length !== 1 || !kind) return [`${at} needs exactly one of ${STEPS.join(", ")}`];
	const allowed: string[] = [
		kind,
		...(kind === "fill" ? ["value"] : []),
		...(kind === "press" ? ["on"] : []),
	];
	const errors = Object.keys(step)
		.filter((key) => !allowed.includes(key))
		.map((key) => `${at}.${key} is not allowed`);
	if (kind === "press") {
		if (typeof step.press !== "string") errors.push(`${at}.press must be a key`);
		if (step.on !== undefined) errors.push(...targetErrors(step.on, `${at}.on`));
	} else errors.push(...targetErrors(step[kind], `${at}.${kind}`));
	if (kind === "fill" && typeof step.value !== "string") errors.push(`${at}.value must be text`);
	return errors;
}

/** Everything wrong with a config, one line each. */
export function configErrors(config: unknown): string[] {
	if (!isObject(config)) return ["the config must be an object"];
	const errors: string[] = [];
	if (typeof config.baseUrl !== "string" || !URL.canParse(config.baseUrl)) {
		errors.push("baseUrl must be a URL");
	}
	const { screens, viewports, schemes } = config;
	if (
		viewports !== undefined &&
		!(
			Array.isArray(viewports) &&
			viewports.length &&
			viewports.every(
				(v) => isObject(v) && widths.includes(v.width as 390) && typeof v.height === "number",
			)
		)
	) {
		errors.push("viewports must have width 390 or 1280 and a height");
	}
	if (
		schemes !== undefined &&
		!(
			Array.isArray(schemes) &&
			schemes.length &&
			schemes.every((s) => s === "light" || s === "dark")
		)
	) {
		errors.push("schemes must list light, dark or both");
	}
	if (!Array.isArray(screens) || !screens.length) return [...errors, "screens must list screens"];
	const names = new Set<string>();
	for (const [i, screen] of screens.entries()) {
		const at = `screens[${i}]`;
		if (!isObject(screen) || typeof screen.id !== "string" || !ID.test(screen.id)) {
			errors.push(`${at}.id must be letters, digits, - or _`);
			continue;
		}
		if (names.has(screen.id)) errors.push(`${at}.id "${screen.id}" is used twice`);
		names.add(screen.id);
		if (typeof screen.path !== "string") errors.push(`${at}.path is missing`);
		const absent = screen.absent ?? [];
		if (!Array.isArray(absent) || !absent.every((s) => optionalStates.includes(s))) {
			errors.push(`${at}.absent may list only ${optionalStates.join(", ")}`);
		}
		const states = screen.states ?? [];
		if (!Array.isArray(states)) {
			errors.push(`${at}.states must be a list`);
			continue;
		}
		const ids = new Set<string>();
		for (const [j, state] of states.entries()) {
			const where = `${at}.states[${j}]`;
			if (!isObject(state) || typeof state.id !== "string" || !ID.test(state.id)) {
				errors.push(`${where}.id must be letters, digits, - or _`);
				continue;
			}
			if (ids.has(state.id) || state.id === "default") {
				errors.push(`${where}.id "${state.id}" is used twice or is "default"`);
			}
			ids.add(state.id);
			const steps = state.steps ?? [];
			if (!Array.isArray(steps)) errors.push(`${where}.steps must be a list`);
			else {
				for (const [k, step] of steps.entries()) {
					errors.push(...stepErrors(step, `${where}.steps[${k}]`));
				}
			}
		}
	}
	return errors;
}
