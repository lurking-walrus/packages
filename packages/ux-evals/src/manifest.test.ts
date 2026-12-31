import { describe, expect, it } from "vitest";
import { validateManifest } from "./manifest";
import { completeManifest, manifestProblems } from "./testing";

// biome-ignore lint/suspicious/noExplicitAny: fixtures break the manifest on purpose.
type Loose = any;

const manifest = (change: (m: Loose) => void) => {
	const built: Loose = completeManifest();
	change(built);
	return built;
};
const drop = (file: string) => (m: Loose) =>
	(m.shots = m.shots.filter((s: Loose) => s.file !== file));

describe("validateManifest", () => {
	it("accepts a complete pack", () => {
		expect(validateManifest(completeManifest())).toEqual({
			errors: [],
			missing: [],
			unknownCriteria: [],
		});
	});

	it.each([
		["a dark picture", drop("after-390-dark.png"), "F3"],
		["a phone picture", drop("after-390-light.png"), "F1"],
		["a before picture", drop("before-1280-light.png"), "F4"],
		["the tree", (m: Loose) => (m.screens[0].tree = null), "E3"],
		["the diff", (m: Loose) => (m.diff = null), "E12"],
		["a state it says exists", (m: Loose) => (m.screens[0].states.empty = true), "C1"],
		["a picture taken mid-animation", (m: Loose) => (m.shots[4].animations_finished = false), "A1"],
	])("marks criteria unknown without %s", (_, change, id) => {
		const report = validateManifest(manifest(change));
		expect(report.errors).toEqual([]);
		expect(report.unknownCriteria).toContain(id);
	});

	it("needs no before picture for a new screen", () => {
		const built = manifest((m) => {
			m.screens[0].existing = false;
			m.shots = m.shots.filter((s: Loose) => s.phase === "after");
		});
		expect(manifestProblems(built)).toEqual([]);
	});

	it.each([
		["no screens", (m: Loose) => (m.screens = [])],
		["a state left unsaid", (m: Loose) => delete m.screens[0].states.invalid],
		["a shot of an unlisted screen", (m: Loose) => (m.shots[0].screen = "other")],
		["another width", (m: Loose) => (m.shots[0].width = 800)],
		["another version", (m: Loose) => (m.manifest_version = "2")],
	])("rejects %s", (_, change) => {
		expect(validateManifest(manifest(change)).errors).not.toEqual([]);
	});

	it("rejects something that is not an object", () => {
		expect(manifestProblems(null)).toEqual(["the manifest must be an object"]);
	});
});
