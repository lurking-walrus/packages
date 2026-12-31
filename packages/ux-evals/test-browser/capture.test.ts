// Runs the capture in Chromium against static pages with planted problems.
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CaptureConfig } from "../src/capture/config";
import type { Finding } from "../src/capture/measure";
import { capture } from "../src/capture/run";
import { type Measurements, summarizeMeasurements } from "../src/capture/summarize";
import { manifestFiles, validateManifest } from "../src/manifest";
import { manifestProblems } from "../src/testing";

let server: Server;
let dir: string;
let config: CaptureConfig;

beforeAll(async () => {
	server = createServer((request, response) => {
		const name = (request.url ?? "").slice(1);
		if (!["good.html", "bad.html", "other.html", "focus.html"].includes(name)) {
			response.writeHead(404).end();
			return;
		}
		response.writeHead(200, { "content-type": "text/html" });
		response.end(readFileSync(new URL(`site/${name}`, import.meta.url)));
	});
	await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
	config = {
		baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
		screens: [],
	};
	dir = mkdtempSync(join(tmpdir(), "ux-evals-"));
});

afterAll(() => {
	server.close();
	rmSync(dir, { recursive: true, force: true });
});

const read = <T>(out: string, file: string): T =>
	JSON.parse(readFileSync(join(dir, out, file), "utf8")) as T;
const failures = (m: Measurements) => m.findings.filter((f) => f.status === "fail");

describe("ux-evals capture", () => {
	it("finds nothing wrong on the good page, and the pack is complete", async () => {
		const good: CaptureConfig = {
			...config,
			screens: [
				{
					id: "good",
					path: "/good.html",
					absent: ["loading", "empty", "error"],
					states: [
						{ id: "invalid", steps: [{ click: { role: "button", name: "Save changes" } }] },
					],
				},
			],
		};
		await capture({ config: good, out: "before", root: dir });
		await capture({ config: good, out: "good", root: dir, before: "before" });
		const measurements = read<Measurements>("good", "measurements.json");
		expect(measurements.errors).toEqual([]);
		expect(failures(measurements)).toEqual([]);
		expect(summarizeMeasurements(measurements).failed).toBe(false);

		const manifest = read<{ diff: string | null }>("good", "manifest.json");
		expect(validateManifest(manifest).errors).toEqual([]);
		// Only the diff was not given.
		expect(manifestProblems(manifest)).toEqual(["missing diff"]);
		for (const file of manifestFiles(manifest as never)) {
			expect(existsSync(join(dir, "good", file)), file).toBe(true);
		}
		expect(readFileSync(join(dir, "good/trees/good.txt"), "utf8")).toContain("Save changes");
	});

	it("reports each planted problem under its rubric ID", async () => {
		const screens = [
			{ id: "bad", path: "/bad.html" },
			{ id: "other", path: "/other.html" },
		];
		const { errors } = await capture({
			config: { ...config, screens, schemes: ["light"] },
			out: "bad",
			root: dir,
		});
		expect(errors).toEqual([]);
		const measurements = read<Measurements>("bad", "measurements.json");
		const found = failures(measurements);
		const has = ([screen, id, kind, locator]: readonly [string, string, Finding["kind"], string]) =>
			found.some(
				(f) =>
					f.screen === screen &&
					f.width === 390 &&
					f.kind === kind &&
					f.rubric.includes(id) &&
					f.locator === locator,
			);
		const planted: [string, string, Finding["kind"], string][] = [
			["bad", "E6", "text-contrast", "#faint"],
			["bad", "E8", "control-contrast", "#weak"],
			["bad", "E11", "target-size", "#small"],
			["bad", "E12", "reduced-motion", "body > main > div:nth-of-type(2)"],
			["bad", "E1", "overflow", "document"],
			["bad", "E1", "overflow", "#wide"],
			["other", "uncovered", "page-lang", "document"],
			["other", "A1", "page-title", "document"],
			["other", "E3", "image-alt", "#picture"],
			["other", "D1", "placeholder-label", "#hint"],
			["other", "E9", "focus-indicator", "#quiet"],
			["other", "E9", "focus-obscured", "#under"],
		];
		expect(planted.filter((p) => !has(p))).toEqual([]);
		// Nothing on the planted page beyond what was planted.
		const expected = new Set(planted.filter((p) => p[0] === "bad").map((p) => p[2]));
		expect(found.filter((f) => f.screen === "bad" && !expected.has(f.kind))).toEqual([]);
		// At 1280 the wide block fits.
		expect(found.filter((f) => f.width === 1280 && f.kind === "overflow")).toEqual([]);
		expect(
			measurements.findings.find((f) => f.locator === "#hero" && f.kind === "text-contrast")
				?.status,
		).toBe("unknown");

		const summary = summarizeMeasurements(measurements);
		expect(summary.failed).toBe(true);
		expect(summary.text).toMatch(/^E6 /m);
		expect(summarizeMeasurements(measurements, measurements).failed).toBe(false);
	});

	it("tells covered focus from a rounded corner, and measures the default ring", async () => {
		await capture({
			config: { ...config, screens: [{ id: "focus", path: "/focus.html" }], schemes: ["light"] },
			out: "focus",
			root: dir,
		});
		const { findings } = read<Measurements>("focus", "measurements.json");
		const covered = findings.filter((f) => f.kind === "focus-obscured" && f.width === 390);
		expect(covered.map((f) => [f.locator, f.severity])).toEqual([
			["#half", "minor"],
			["#under", "major"],
		]);
		expect(covered[0]?.coveredBy).toMatchObject({ position: "sticky", dismissible: false });
		expect(covered[1]?.coveredBy).toMatchObject({
			position: "fixed",
			role: "region",
			label: "Cookie notice",
			dismissible: true,
		});
		expect(covered[1]?.detail).toContain('region "Cookie notice", has a button');

		// No style rule for focus: every ring is the browser's own.
		const rings = findings.filter((f) => f.kind === "focus-indicator");
		expect(rings.length).toBeGreaterThanOrEqual(8);
		// The one under the notice cannot be seen, so there is nothing to measure.
		const unknown = rings.filter((f) => f.status === "unknown");
		expect(unknown.map((f) => f.locator)).toEqual(["#under", "#under"]);
		expect(unknown[0]?.detail).toContain("no change seen in the pixels");
		for (const id of ["#half", "#card"]) {
			const ring = rings.find((f) => f.locator === id);
			expect(ring?.status, id).toBe("pass");
			expect(ring?.detail).toContain("from pixels");
		}
	});

	it("records a step that cannot run and leaves the state missing", async () => {
		const screens = [
			{
				id: "good",
				path: "/good.html",
				states: [{ id: "error", steps: [{ click: { text: "No such thing" } }] }],
			},
		];
		const { errors, manifest } = await capture({
			config: { ...config, screens, schemes: ["light"], stableTimeoutMs: 1500 },
			out: "broken",
			root: dir,
		});
		expect(errors.join()).toContain("good/error");
		expect(validateManifest(manifest).unknownCriteria).toContain("C3");
	});
});
