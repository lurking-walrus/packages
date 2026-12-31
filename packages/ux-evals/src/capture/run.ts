// Drives Chromium over every screen, state, width and colour scheme and writes the pack.

import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import type { Browser, BrowserContext, Page } from "playwright";
import {
	type EvidenceManifest,
	manifestFiles,
	optionalStates,
	type Screen,
	type Shot,
	type State,
	validateManifest,
} from "../manifest";
import { rubric } from "../rubric";
import {
	type CaptureConfig,
	configErrors,
	defaultViewports,
	type ScreenConfig,
	type Step,
	type Target,
} from "./config";
import {
	type Finding,
	focusFinding,
	motionFindings,
	pageFindings,
	unreachedFinding,
	unreadable,
	type Where,
} from "./measure";
import { installPageHelpers, type PixelChange, type RawFocus } from "./page";
import type { Measurements } from "./summarize";

export interface CaptureOptions {
	config: CaptureConfig;
	out: string;
	/** Relative paths in the config start here. */
	root?: string;
	before?: string;
	diff?: string;
	log?: (line: string) => void;
}

interface Capture {
	/** The name of the screen in the manifest. */
	name: string;
	state: State;
	path: string;
	steps: Step[];
}

async function playwright(): Promise<typeof import("playwright")> {
	// Either package carries the browser API; an app usually has only the test runner.
	for (const name of ["playwright", "@playwright/test"]) {
		try {
			return await import(name);
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "ERR_MODULE_NOT_FOUND") throw error;
		}
	}
	throw new Error(
		"Playwright is not installed. Run: pnpm add -D playwright && pnpm exec playwright install chromium",
	);
}

/** What the config asks to capture, and what each screen says about its states. */
export function plan(screens: readonly ScreenConfig[]) {
	const captures: Capture[] = [];
	const listed: Screen[] = [];
	for (const screen of screens) {
		const states = screen.states ?? [];
		const known = Object.fromEntries(
			optionalStates.map((s) => [s, !(screen.absent ?? []).includes(s)]),
		) as Screen["states"];
		listed.push({ name: screen.id, existing: !screen.new, states: known, tree: null });
		captures.push({ name: screen.id, state: "default", path: screen.path, steps: [] });
		for (const state of states) {
			const path = state.path ?? screen.path;
			const steps = state.steps ?? [];
			if ((optionalStates as readonly string[]).includes(state.id)) {
				known[state.id as keyof Screen["states"]] = true;
				captures.push({ name: screen.id, state: state.id as State, path, steps });
			} else {
				// The manifest has five states; any other one is shown as a screen of its own.
				const name = `${screen.id}--${state.id}`;
				const none = Object.fromEntries(optionalStates.map((s) => [s, false])) as Screen["states"];
				listed.push({ name, existing: !screen.new, states: none, tree: null });
				captures.push({ name, state: "default", path, steps });
			}
		}
	}
	return { captures, screens: listed };
}

function find(page: Page, target: Target) {
	if (target.testId) return page.getByTestId(target.testId);
	if (target.role) {
		return page.getByRole(target.role as "button", target.name ? { name: target.name } : {});
	}
	if (target.label) return page.getByLabel(target.label);
	return page.getByText(target.text ?? "");
}

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** A page that knows how many requests are open. */
async function open(context: BrowserContext) {
	const page = await context.newPage();
	const pending = new Set<unknown>();
	page.on("request", (request) => pending.add(request));
	page.on("requestfinished", (request) => pending.delete(request));
	page.on("requestfailed", (request) => pending.delete(request));
	return { page, pending };
}

/**
 * Waits until the page stops changing: no open requests, fonts loaded, finite animations over,
 * and two pictures in a row the same. False when the time ran out first.
 */
async function settle(page: Page, pending: Set<unknown>, timeout: number): Promise<boolean> {
	const end = Date.now() + timeout;
	const wait = async (done: () => Promise<boolean>) => {
		while (Date.now() < end) {
			if (await done()) return true;
			await pause(50);
		}
		return false;
	};
	let quietSince = Date.now();
	// A request that never ends (a stream, a held loading state) does not hold the pictures back.
	await wait(async () => {
		if (pending.size) quietSince = Date.now();
		return Date.now() - quietSince >= 300;
	});
	await page.evaluate(
		(ms) => Promise.race([document.fonts.ready, new Promise((done) => setTimeout(done, ms))]),
		Math.max(end - Date.now(), 100),
	);
	const animated = await wait(
		async () => (await page.evaluate(() => window.__uxe.running())) === 0,
	);
	let last: Buffer | undefined;
	const still = await wait(async () => {
		const next = await page.screenshot({ animations: "disabled" });
		const same = last?.equals(next) ?? false;
		last = next;
		return same;
	});
	return animated && still;
}

async function visit(
	page: Page,
	pending: Set<unknown>,
	url: string,
	steps: readonly Step[],
	timeout: number,
): Promise<boolean> {
	const response = await page.goto(url, { waitUntil: "load" });
	if (response && response.status() >= 500) throw new Error(`${url} answered ${response.status()}`);
	let stable = await settle(page, pending, timeout);
	for (const step of steps) {
		const options = { timeout };
		if ("click" in step) await find(page, step.click).click(options);
		else if ("fill" in step) await find(page, step.fill).fill(step.value, options);
		else if ("focus" in step) await find(page, step.focus).focus(options);
		else if ("hover" in step) await find(page, step.hover).hover(options);
		else if ("waitFor" in step) await find(page, step.waitFor).first().waitFor(options);
		else if (step.on) await find(page, step.on).press(step.press, options);
		else await page.keyboard.press(step.press);
		stable = await settle(page, pending, timeout);
	}
	return stable;
}

async function animationsOver(page: Page) {
	for (let t = 0; t < 40 && (await page.evaluate(() => window.__uxe.running())); t++) {
		await pause(25);
	}
}

/**
 * Pictures the surroundings of the focused element with and without focus, and returns what
 * differs. Undefined when it is off screen.
 */
async function focusPixels(page: Page, { box }: RawFocus): Promise<PixelChange[] | undefined> {
	const size = page.viewportSize();
	if (!size) return undefined;
	// Room for a ring outside the box.
	const x = Math.max(Math.floor(box.x) - 8, 0);
	const y = Math.max(Math.floor(box.y) - 8, 0);
	const width = Math.min(Math.ceil(box.x + box.width) + 8, size.width) - x;
	const height = Math.min(Math.ceil(box.y + box.height) + 8, size.height) - y;
	if (width <= 0 || height <= 0) return undefined;
	const clip = { x, y, width, height };
	const picture = async () =>
		(await page.screenshot({ clip, animations: "disabled" })).toString("base64");
	const focused = await picture();
	await page.evaluate(() => window.__uxe.blur());
	await animationsOver(page);
	const blurred = await picture();
	await page.evaluate(() => window.__uxe.refocus());
	await animationsOver(page);
	return page.evaluate(([a, b]) => window.__uxe.changes(a, b), [blurred, focused] as const);
}

/** Tabs through the page and judges each stop. */
async function focusWalk(
	page: Page,
	where: Where,
	max: number,
): Promise<{ findings: Finding[]; order: string[]; expected: number }> {
	const { expected } = await page.evaluate(() => window.__uxe.focusStart());
	const findings: Finding[] = [];
	const order: string[] = [];
	for (let i = 0; i < max; i++) {
		await page.keyboard.press("Tab");
		await animationsOver(page);
		const stop = await page.evaluate(() => window.__uxe.focused());
		if (!stop) break;
		order.push(stop.locator);
		if (unreadable(stop)) stop.changes = await focusPixels(page, stop);
		findings.push(...focusFinding(stop, where));
	}
	if (order.length < Math.min(expected, max)) {
		findings.push(unreachedFinding(expected, order.length, where));
	}
	return { findings, order, expected };
}

/** Focus on the first form control or button, for the picture of a focused state. */
async function focusOne(page: Page): Promise<boolean> {
	const { expected } = await page.evaluate(() => window.__uxe.focusStart());
	if (!expected) return false;
	for (let i = 0; i < Math.min(expected, 15); i++) {
		await page.keyboard.press("Tab");
		if ((await page.evaluate(() => window.__uxe.focused()))?.field) return true;
	}
	await page.evaluate(() => window.__uxe.focusStart());
	await page.keyboard.press("Tab");
	return true;
}

/** Copies the after pictures of an earlier capture in as before pictures. */
async function pairBefore(from: string, out: string, names: readonly string[]) {
	const manifest = JSON.parse(
		await readFile(join(from, "manifest.json"), "utf8"),
	) as EvidenceManifest;
	const shots: Shot[] = [];
	await mkdir(join(out, "before", "shots"), { recursive: true });
	for (const shot of manifest.shots) {
		if (shot.phase !== "after" || !names.includes(shot.screen)) continue;
		const file = `before/${shot.file}`;
		await copyFile(join(from, shot.file), join(out, file));
		shots.push({ ...shot, file, phase: "before" });
	}
	const files: string[] = [];
	try {
		await copyFile(join(from, "measurements.json"), join(out, "before", "measurements.json"));
		files.push("before/measurements.json");
	} catch {
		// A pack put together by hand has no measurements.
	}
	return { shots, files };
}

export async function capture({
	config,
	out,
	root = process.cwd(),
	before,
	diff,
	log = () => {},
}: CaptureOptions): Promise<{ manifest: EvidenceManifest; errors: string[] }> {
	const wrong = configErrors(config);
	if (wrong.length) throw new Error(`bad config:\n  ${wrong.join("\n  ")}`);
	const target = resolve(root, out);
	const previous = before ?? config.before;
	const from = previous ? resolve(root, previous) : undefined;
	if (from === target) throw new Error("the before directory cannot be the output directory");
	const { chromium } = await playwright();
	// Only what an earlier capture wrote.
	for (const part of ["shots", "trees", "before", "manifest.json", "measurements.json"]) {
		await rm(join(target, part), { recursive: true, force: true });
	}
	await mkdir(join(target, "shots"), { recursive: true });
	await mkdir(join(target, "trees"), { recursive: true });

	const viewports = config.viewports ?? defaultViewports;
	const schemes = config.schemes ?? (["light", "dark"] as const);
	const timeout = config.stableTimeoutMs ?? 5000;
	const maxTabs = config.maxTabStops ?? 50;
	const { captures, screens } = plan(config.screens);
	const shots: Shot[] = [];
	const findings: Finding[] = [];
	const pages: unknown[] = [];
	const focus: unknown[] = [];
	const errors: string[] = [];
	const trees = new Map<string, Map<string, string[]>>();

	let browser: Browser | undefined;
	try {
		browser = await chromium.launch();
		const context = async (
			viewport: { width: number; height: number },
			colorScheme: "light" | "dark",
			reducedMotion: "reduce" | "no-preference",
		) => {
			const made = await (browser as Browser).newContext({
				viewport,
				colorScheme,
				reducedMotion,
				...(config.storageState ? { storageState: resolve(root, config.storageState) } : {}),
			});
			await made.addInitScript(installPageHelpers);
			return made;
		};
		const url = (path: string) => new URL(path, config.baseUrl).href;

		const shoot = async (page: Page, where: Where, finished: boolean) => {
			const file = `shots/${where.screen}.${where.state}.${where.width}.${where.theme}.png`;
			await page.screenshot({ path: join(target, file), fullPage: true, animations: "disabled" });
			shots.push({
				file,
				screen: where.screen,
				state: where.state as State,
				width: where.width as 390,
				theme: where.theme,
				phase: "after",
				animations_finished: finished,
			});
		};

		for (const viewport of viewports) {
			for (const theme of schemes) {
				const shared = await context(viewport, theme, "no-preference");
				for (const item of captures) {
					const where: Where = {
						screen: item.name,
						state: item.state,
						width: viewport.width,
						theme,
					};
					const label = `${item.name}/${item.state} ${viewport.width} ${theme}`;
					log(label);
					const { page, pending } = await open(shared);
					try {
						const finished = await visit(page, pending, url(item.path), item.steps, timeout);
						await shoot(page, where, finished);
						const tree = await page.locator("body").ariaSnapshot();
						const byTree = trees.get(item.name) ?? new Map<string, string[]>();
						byTree.set(tree, [...(byTree.get(tree) ?? []), label]);
						trees.set(item.name, byTree);
						const raw = await page.evaluate(() => window.__uxe.collect());
						findings.push(...pageFindings(raw, where));
						const { lang, title, headings, landmarks, clientWidth, scrollWidth } = raw;
						pages.push({
							...where,
							height: viewport.height,
							lang,
							title,
							headings,
							landmarks,
							clientWidth,
							scrollWidth,
							stable: finished,
						});
						if (item.state !== "default") continue;
						const walk = await focusWalk(page, where, maxTabs);
						findings.push(...walk.findings);
						focus.push({ ...where, expected: walk.expected, order: walk.order });
						const screen = screens.find((s) => s.name === item.name);
						const auto =
							screen?.states.focused &&
							!captures.some((c) => c.name === item.name && c.state === "focused");
						if (auto && screen) {
							await visit(page, pending, url(item.path), item.steps, timeout);
							if (await focusOne(page)) {
								const settled = await settle(page, pending, timeout);
								await shoot(page, { ...where, state: "focused" }, settled);
							} else screen.states.focused = false;
						}
					} catch (error) {
						errors.push(`${label}: ${(error as Error).message.split("\n")[0]}`);
					} finally {
						await page.close();
					}
				}
				await shared.close();
			}
		}

		// A second pass with reduced motion, at the narrowest width, to see what still moves.
		const narrow = [...viewports].sort((a, b) => a.width - b.width)[0] ?? defaultViewports[0];
		const theme = schemes[0] ?? "light";
		const reduced = await context(narrow, theme, "reduce");
		for (const item of captures) {
			const { page, pending } = await open(reduced);
			try {
				await visit(page, pending, url(item.path), item.steps, timeout);
				const animations = await page.evaluate(() => window.__uxe.animations());
				const where = { screen: item.name, state: item.state, width: narrow.width, theme };
				findings.push(...motionFindings(animations, where));
			} catch (error) {
				errors.push(
					`${item.name}/${item.state} reduced motion: ${(error as Error).message.split("\n")[0]}`,
				);
			} finally {
				await page.close();
			}
		}
		await reduced.close();
	} finally {
		await browser?.close();
	}

	for (const screen of screens) {
		const found = trees.get(screen.name);
		if (!found) continue;
		screen.tree = `trees/${screen.name}.txt`;
		const text = [...found].map(([tree, labels]) => `# ${labels.join("; ")}\n${tree}\n`).join("\n");
		await writeFile(join(target, screen.tree), text);
	}

	const measured = ["measurements.json"];
	if (from) {
		const paired = await pairBefore(
			from,
			target,
			screens.filter((s) => s.existing).map((s) => s.name),
		);
		shots.push(...paired.shots);
		measured.push(...paired.files);
	}
	if (diff) await copyFile(resolve(root, diff), join(target, "diff.patch"));

	const manifest: EvidenceManifest = {
		manifest_version: "1",
		screens,
		shots,
		diff: diff ? "diff.patch" : null,
		measurements: measured,
	};
	const report = validateManifest(manifest);
	const satisfied = [...new Set(rubric.flatMap((c) => c.needs))].filter((need) =>
		rubric.every((c) => !c.needs.includes(need) || !report.unknownCriteria.includes(c.id)),
	);
	const measurements: Measurements = {
		measurements_version: "1",
		findings,
		errors,
		pages,
		focus,
	};
	const write = async (file: string, value: unknown) => {
		const path = join(target, file);
		await mkdir(dirname(path), { recursive: true });
		await writeFile(path, `${JSON.stringify(value, null, "\t")}\n`);
	};
	await write("measurements.json", measurements);
	await write("manifest.json", {
		...manifest,
		files: manifestFiles(manifest),
		needs_satisfied: satisfied,
		missing: report.missing,
		unknown_criteria: report.unknownCriteria,
		capture_errors: errors,
	});
	if (report.errors.length) throw new Error(`bad manifest: ${report.errors.join("; ")}`);
	return { manifest, errors };
}
