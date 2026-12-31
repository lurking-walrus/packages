import { describe, expect, it } from "vitest";
import { type CaptureConfig, configErrors } from "./config";
import {
	type Finding,
	focusFinding,
	motionFindings,
	pageFindings,
	pixelContrast,
	type Where,
} from "./measure";
import type { RawFocus, RawPage } from "./page";
import { plan } from "./run";
import { type Measurements, summarizeMeasurements } from "./summarize";

const where: Where = { screen: "home", state: "default", width: 390, theme: "light" };
const config: CaptureConfig = {
	baseUrl: "http://localhost:3000",
	screens: [
		{
			id: "home",
			path: "/",
			absent: ["loading"],
			states: [
				{ id: "invalid", steps: [{ click: { role: "button", name: "Save" } }] },
				{ id: "menu", steps: [{ press: "Enter", on: { testId: "menu" } }] },
			],
		},
	],
};

describe("config", () => {
	it("accepts the documented shape", () => {
		expect(configErrors(config)).toEqual([]);
	});

	it.each([
		["code as a step", { evaluate: "alert(1)" }],
		["two actions in one step", { click: { text: "a" }, hover: { text: "a" } }],
		["a CSS selector", { click: { selector: ".x" } }],
		["a fill with no value", { fill: { label: "Email" } }],
	])("rejects %s", (_, step) => {
		const screens = [{ id: "a", path: "/", states: [{ id: "error", steps: [step] }] }];
		expect(configErrors({ ...config, screens })).not.toEqual([]);
	});

	it("rejects another width and a bad ID", () => {
		const viewports = [{ width: 800, height: 600 }];
		expect(configErrors({ ...config, viewports })).not.toEqual([]);
		expect(configErrors({ ...config, screens: [{ id: "../x", path: "/" }] })).not.toEqual([]);
	});

	it("counts an unmentioned state as existing, and another state as its own screen", () => {
		const { screens, captures } = plan(config.screens);
		expect(screens[0]?.states).toEqual({
			loading: false,
			empty: true,
			error: true,
			focused: true,
			invalid: true,
		});
		expect(screens[1]?.name).toBe("home--menu");
		expect(captures.map((c) => `${c.name}:${c.state}`)).toEqual([
			"home:default",
			"home:invalid",
			"home--menu:default",
		]);
	});
});

const empty: RawPage = {
	lang: "en",
	title: "Home",
	clientWidth: 390,
	scrollWidth: 390,
	headings: [],
	landmarks: [],
	imagesWithoutAlt: [],
	unnamed: [],
	texts: [],
	controls: [],
	targets: [],
	overflow: [],
};

describe("findings", () => {
	const text = {
		locator: "p",
		text: "Hello",
		color: [170, 170, 170, 1] as const,
		layers: [],
		canvas: [255, 255, 255, 1] as const,
		size: 16,
		weight: 400,
		onControl: false,
		disabled: false,
	};

	it("tags text on a surface E6 and on a fill E7, and exempts disabled text", () => {
		const fill = { color: [37, 99, 235, 1] as const, image: false };
		const found = pageFindings(
			{ ...empty, texts: [text, { ...text, layers: [fill] }, { ...text, disabled: true }] },
			where,
		);
		expect(found.map((f) => [f.rubric[0], f.status])).toEqual([
			["E6", "fail"],
			["E7", "fail"],
			["E6", "exempt"],
		]);
	});

	it("reports a missing lang, title and document overflow", () => {
		const found = pageFindings({ ...empty, lang: "", title: "", scrollWidth: 500 }, where);
		expect(found.map((f) => f.kind)).toEqual(["overflow", "page-lang", "page-title"]);
	});

	it("fails motion over 200 ms or endless", () => {
		const animation = { name: "a", locator: "div", properties: ["transform"] };
		const found = motionFindings(
			[
				{ ...animation, durationMs: 150, iterations: 1 },
				{ ...animation, durationMs: 300, iterations: 1 },
				{ ...animation, durationMs: 100, iterations: -1 },
			],
			where,
		);
		expect(found.map((f) => f.status)).toEqual(["pass", "fail", "fail"]);
	});
});

const stop: RawFocus = {
	locator: "a",
	inView: true,
	box: { x: 0, y: 0, width: 100, height: 20 },
	coverage: { points: 9, covered: 0, centre: false, by: null },
	indicator: "default",
	color: null,
	was: null,
	offset: 0,
	fill: [0, 0, 0, 0],
	around: [],
	canvas: [255, 255, 255, 1],
	field: false,
};

describe("focus", () => {
	const by = { locator: "div", position: "fixed", role: "", label: "", dismissible: false };
	const obscured = (covered: number, centre: boolean) =>
		focusFinding({ ...stop, coverage: { points: 9, covered, centre, by } }, where).find(
			(f) => f.kind === "focus-obscured",
		)?.severity;

	it("is major when the centre or most points are covered, minor when a few are", () => {
		expect(obscured(0, false)).toBeUndefined();
		expect(obscured(4, false)).toBe("minor");
		expect(obscured(5, false)).toBe("major");
		expect(obscured(1, true)).toBe("major");
	});

	it("measures changed pixels, not the few antialiased ones", () => {
		const white = [255, 255, 255, 1] as const;
		const changes = [
			{ after: [0, 0, 0, 1] as const, before: white, count: 2 },
			{ after: [200, 200, 200, 1] as const, before: white, count: 98 },
		];
		expect(pixelContrast(changes)?.value).toBeLessThan(3);
		expect(pixelContrast([])).toBeNull();
		expect(focusFinding({ ...stop, changes: [] }, where)[0]).toMatchObject({
			status: "unknown",
			detail: "the browser's default ring; no change seen in the pixels",
		});
	});
});

describe("summarize", () => {
	it("lists an ID with only unknowns, and the totals", () => {
		const unknown: Finding = {
			...where,
			kind: "text-contrast",
			rubric: ["E6"],
			severity: "major",
			status: "unknown",
			locator: "p",
			detail: "over an image or gradient",
		};
		const { text } = summarizeMeasurements({
			measurements_version: "1",
			findings: [unknown],
			errors: [],
		});
		expect(text).toMatch(/^E6 .*over an image/m);
		expect(text).toContain("total: 0 pass, 0 fail, 1 unknown");
	});

	const finding = (value: number, locator = "p"): Finding => ({
		...where,
		kind: "text-contrast",
		rubric: ["E6"],
		severity: "major",
		status: "fail",
		locator,
		value,
		threshold: 4.5,
		detail: "",
	});
	const run = (...findings: Finding[]): Measurements => ({
		measurements_version: "1",
		findings,
		errors: [],
	});

	it("fails on a major failure, not on a minor one", () => {
		expect(summarizeMeasurements(run(finding(2))).failed).toBe(true);
		expect(summarizeMeasurements(run({ ...finding(2), severity: "minor" })).failed).toBe(false);
	});

	it("with a baseline fails only on worse", () => {
		const baseline = run(finding(3));
		expect(summarizeMeasurements(run(finding(3, "moved")), baseline).failed).toBe(false);
		expect(summarizeMeasurements(run(finding(4)), baseline).failed).toBe(false);
		expect(summarizeMeasurements(run(finding(2.9)), baseline).failed).toBe(true);
		expect(summarizeMeasurements(run(finding(3), finding(3, "q")), baseline).failed).toBe(true);
	});

	it("fails when something was not captured", () => {
		expect(summarizeMeasurements({ ...run(), errors: ["home: no"] }).failed).toBe(true);
	});
});
