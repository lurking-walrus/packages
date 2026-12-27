// A throwaway package, taken through the guard, the checks and a dry-run release in a
// temporary repository. npm's registry and GitHub are stood in for; nothing is published.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkBoundaries, specifiers } from "./lib/boundaries.mjs";
import { manifestProblems, untypedEntrypoints } from "./lib/conformance.mjs";
import { commandsFor, firstPublishPlan, placeholder } from "./lib/first-publish.mjs";
import { changelogSection, inDependencyOrder, listPackages } from "./lib/packages.mjs";
import {
	buildReleases,
	decide,
	exec,
	publishReleases,
	tarballName,
	verifyPublished,
} from "./lib/release.mjs";
import { collect, guard, isShippedPath } from "./lib/version-guard.mjs";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
let root;

const write = (path, content) => {
	mkdirSync(dirname(join(root, path)), { recursive: true });
	writeFileSync(
		join(root, path),
		typeof content === "string" ? content : JSON.stringify(content, null, 2),
	);
};

const manifest = (dir, extra = {}) => ({
	name: `@kornorg/${dir}`,
	version: "0.1.0",
	description: "A throwaway fixture.",
	license: "Apache-2.0",
	type: "module",
	repository: {
		type: "git",
		url: "git+https://github.com/lurking-walrus/packages.git",
		directory: `packages/${dir}`,
	},
	engines: { node: ">=24" },
	publishConfig: { access: "public" },
	files: ["dist"],
	exports: {
		".": { types: "./dist/index.d.ts", import: "./dist/index.mjs", default: "./dist/index.mjs" },
		"./testing": {
			types: "./dist/testing.d.ts",
			import: "./dist/testing.mjs",
			default: "./dist/testing.mjs",
		},
		"./package.json": "./package.json",
	},
	scripts: { build: "true", test: "true", typecheck: "true" },
	...extra,
});

// Ready-made dist files, so the fixture needs no install or build.
function addPackage(dir, extra = {}) {
	write(`packages/${dir}/package.json`, manifest(dir, extra));
	write(`packages/${dir}/README.md`, `# @kornorg/${dir}\n`);
	write(`packages/${dir}/CHANGELOG.md`, "# Changelog\n\n## [0.1.0]\n\nFirst.\n");
	write(`packages/${dir}/src/index.ts`, "export const one = 1;\n");
	write(`packages/${dir}/vitest.config.ts`, "export default {};\n");
	for (const entry of ["index", "testing"]) {
		write(`packages/${dir}/dist/${entry}.mjs`, "export const one = 1;\n");
		write(`packages/${dir}/dist/${entry}.d.ts`, "export declare const one = 1;\n");
	}
}

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "packages-fixture-"));
	write("package.json", { name: "fixture-root", private: true });
	write("pnpm-workspace.yaml", 'packages:\n  - "packages/*"\n');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("version guard", () => {
	const git = (args) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
	const commit = (message) => {
		git(["add", "-A"]);
		git([
			"-c",
			"user.name=t",
			"-c",
			"user.email=t@example.invalid",
			"-c",
			"commit.gpgsign=false",
			"-c",
			"core.hooksPath=/dev/null",
			"commit",
			"-qm",
			message,
		]);
	};
	const run = () => guard(collect({ git, baseRef: "main" }));
	const statuses = () => Object.fromEntries(run().results.map((r) => [r.name, r.status]));

	beforeEach(() => {
		git(["init", "-q", "-b", "main"]);
		addPackage("one");
		addPackage("two");
		commit("base");
		git(["checkout", "-qb", "change"]);
	});

	it("asks only the package whose shipped code changed", () => {
		write("packages/one/src/index.ts", "export const one = 2;\n");
		commit("change one");
		expect(statuses()).toEqual({ "@kornorg/one": "error", "@kornorg/two": "unchanged" });
	});

	it("passes with a higher version and its changelog section, and needs both", () => {
		write("packages/one/src/index.ts", "export const one = 2;\n");
		write("packages/one/package.json", manifest("one", { version: "0.1.1" }));
		commit("bump");
		expect(run().ok).toBe(false);
		write("packages/one/CHANGELOG.md", "## [0.1.1]\n\nFix.\n\n## [0.1.0]\n\nFirst.\n");
		commit("changelog");
		expect(run().ok).toBe(true);
	});

	it("ignores tests, docs and devDependencies", () => {
		write("packages/one/src/index.test.ts", "// test\n");
		write("packages/one/README.md", "changed\n");
		write("packages/one/package.json", manifest("one", { devDependencies: { x: "1" } }));
		commit("quiet");
		expect(run().ok).toBe(true);
	});

	it("sees a dependency change, a deleted file and a lower version", () => {
		write("packages/one/package.json", manifest("one", { dependencies: { x: "1" } }));
		rmSync(join(root, "packages/two/src/index.ts"));
		commit("reshape");
		expect(statuses()).toEqual({ "@kornorg/one": "error", "@kornorg/two": "error" });
		write("packages/one/package.json", manifest("one", { version: "0.0.9" }));
		commit("down");
		expect(run().results[0].message).toContain("went down");
	});

	it("asks a new package for its changelog section", () => {
		addPackage("three");
		write("packages/three/CHANGELOG.md", "# Changelog\n");
		commit("new");
		expect(statuses()["@kornorg/three"]).toBe("error");
	});

	it("counts whatever `files` ships", () => {
		expect(isShippedPath("templates/a.txt", { files: ["dist", "templates"] })).toBe(true);
		expect(isShippedPath("src/__fixtures__/a.ts")).toBe(false);
		expect(isShippedPath("CHANGELOG.md", { files: ["dist", "CHANGELOG.md"] })).toBe(false);
	});
});

describe("boundaries", () => {
	it("finds every way of naming a module", () => {
		const code =
			'import a from "a"; export * from "b"; await import("c"); require("d"); type E = import("e").E;';
		expect(specifiers("x.ts", code).sort()).toEqual(["a", "b", "c", "d", "e"]);
	});

	it("passes a package that keeps to itself", () => {
		addPackage("one", { peerDependencies: { next: "^16" } });
		write(
			"packages/one/src/index.ts",
			'import "next/server";\nimport "node:fs";\nimport "./other";\n',
		);
		expect(checkBoundaries(root)).toEqual([]);
	});

	it("refuses an app's alias, a path out, a sibling's insides and an undeclared package", () => {
		addPackage("one");
		write(
			"packages/one/src/index.ts",
			'import "@/db";\nimport "../../../src/app";\nimport "@kornorg/two/src/x";\nimport "left-pad";\n',
		);
		expect(checkBoundaries(root)).toHaveLength(4);
	});
});

describe("manifest rules", () => {
	it("accepts the fixture and names what a package lacks", () => {
		addPackage("one");
		expect(manifestProblems(root, listPackages(root)[0])).toEqual([]);
		write("packages/one/tsconfig.json", { extends: "../../tsconfig.json" });
		write("packages/one/package.json", manifest("one", { exports: {}, publishConfig: {} }));
		expect(manifestProblems(root, listPackages(root)[0])).toHaveLength(3);
	});

	it("wants every export to answer `require` too", () => {
		const exports = {
			".": { import: "./dist/index.mjs" },
			"./testing": { default: "./dist/testing.mjs", import: "./dist/testing.mjs" },
		};
		addPackage("one", { exports });
		expect(manifestProblems(root, listPackages(root)[0])).toHaveLength(2);
	});

	it("leaves stylesheets out of the type check", () => {
		expect(
			untypedEntrypoints({ exports: { "./a.css": "./dist/a.css", ".": "./dist/i.mjs" } }),
		).toEqual(["./a.css"]);
	});

	it("passes publint and are-the-types-wrong on the packed fixture", () => {
		addPackage("one");
		const out = join(root, "out");
		expect(
			exec("pnpm", ["pack", "--pack-destination", out], { cwd: join(root, "packages/one") }).code,
		).toBe(0);
		const tarball = join(out, tarballName(manifest("one")));
		const bin = join(repo, "node_modules", ".bin");
		expect(exec(join(bin, "publint"), ["run", tarball, "--strict"])).toMatchObject({ code: 0 });
		expect(exec(join(bin, "attw"), [tarball, "--profile", "esm-only"])).toMatchObject({ code: 0 });
	});
});

describe("release", () => {
	// npm view and gh are faked; pnpm and `npm publish --dry-run` are real.
	const fake = ({ npm = {}, releases = [], calls = [], failPublish = [] } = {}) => {
		return (command, args, options) => {
			calls.push([command, ...args].join(" "));
			if (command === "npm" && args[0] === "view") {
				const versions = npm[args[1]];
				if (versions === "down") return { code: 1, stdout: "", stderr: "E500" };
				return versions
					? { code: 0, stdout: JSON.stringify(versions), stderr: "" }
					: { code: 1, stdout: "", stderr: "npm error code E404" };
			}
			if (command === "gh") {
				const found = args[1] !== "view" || releases.includes(args[2]);
				return { code: found ? 0 : 1, stdout: "", stderr: found ? "" : "release not found" };
			}
			if (command === "git") return { code: 0, stdout: "abc123\n", stderr: "" };
			if (command === "npm" && failPublish.some((n) => args[1].includes(n))) {
				return { code: 1, stdout: "", stderr: "ENEEDAUTH" };
			}
			if (command === "npm" && !args.includes("--dry-run"))
				return { code: 0, stdout: "", stderr: "" };
			// An empty user config: no token of whoever runs the tests is ever read.
			const env = { ...process.env, npm_config_userconfig: join(root, "npmrc") };
			return exec(command, args, { ...options, env });
		};
	};
	const release = (run, options = {}) => {
		const out = join(root, "out");
		const built = buildReleases({ root, out, run, log: () => {} });
		return publishReleases({ root, out, run, built, sha: "head", log: () => {}, ...options });
	};
	const byTag = (result) => Object.fromEntries(result.results.map((r) => [r.tag, r.status]));

	it("dry-runs a new version of the throwaway package", () => {
		addPackage("one");
		const calls = [];
		const result = release(fake({ npm: { "@kornorg/one": ["0.0.0"] }, calls }), { dryRun: true });
		expect(byTag(result)).toEqual({ "@kornorg/one@0.1.0": "would publish" });
		expect(result.ok).toBe(true);
		expect(calls.filter((c) => c.startsWith("npm publish"))).toEqual([
			expect.stringContaining("--dry-run"),
		]);
		expect(calls.some((c) => c.startsWith("gh"))).toBe(false);
	});

	it("publishes with provenance, then releases under <name>@<version>", () => {
		addPackage("one");
		const calls = [];
		const result = release(fake({ npm: { "@kornorg/one": ["0.0.0"] }, calls }));
		expect(result.expected).toEqual(["@kornorg/one@0.1.0"]);
		const publish = calls.findIndex(
			(c) => c.startsWith("npm publish") && c.endsWith("--provenance"),
		);
		const create = calls.findIndex((c) =>
			c.startsWith("gh release create @kornorg/one@0.1.0 --target head"),
		);
		expect(publish).toBeGreaterThan(-1);
		expect(create).toBeGreaterThan(publish);
	});

	it("keeps one failure to its own package, and blocks only its dependents", () => {
		addPackage("one");
		addPackage("two", { dependencies: { "@kornorg/one": "workspace:*" } });
		addPackage("three");
		addPackage("four");
		const calls = [];
		const result = release(
			fake({
				npm: { "@kornorg/one": ["0.0.0"], "@kornorg/two": ["0.0.0"], "@kornorg/three": ["0.0.0"] },
				failPublish: ["kornorg-one"],
				calls,
			}),
		);
		expect(byTag(result)).toEqual({
			"@kornorg/four@0.1.0": "failed",
			"@kornorg/one@0.1.0": "failed",
			"@kornorg/two@0.1.0": "failed",
			"@kornorg/three@0.1.0": "published",
		});
		expect(result.results.find((r) => r.tag.includes("four")).message).toContain("first-publish");
		expect(result.ok).toBe(false);
		expect(result.expected).toEqual(["@kornorg/three@0.1.0"]);
		expect(calls.filter((c) => c.startsWith("gh release create"))).toHaveLength(1);
	});

	it("can be run again: skips what is released and completes what is not", () => {
		addPackage("one");
		addPackage("two");
		const calls = [];
		const npm = { "@kornorg/one": ["0.1.0"], "@kornorg/two": ["0.1.0"] };
		const result = release(fake({ npm, releases: ["@kornorg/one@0.1.0"], calls }));
		expect(byTag(result)).toEqual({
			"@kornorg/one@0.1.0": "unchanged",
			"@kornorg/two@0.1.0": "released",
		});
		expect(calls.some((c) => c.startsWith("npm publish"))).toBe(false);
		expect(calls).toContainEqual(
			expect.stringContaining("gh release create @kornorg/two@0.1.0 --target abc123"),
		);
	});

	it("never reads a registry error as unpublished, or moves latest backwards", () => {
		addPackage("one");
		expect(release(fake({ npm: { "@kornorg/one": "down" } })).results[0].message).toContain(
			"npm view",
		);
		expect(decide(manifest("one"), ["0.2.0"]).action).toBe("refused");
		expect(decide(manifest("one", { version: "1.0.0-rc.1" }), []).action).toBe("refused");
	});

	it("verifies an install and provenance, retrying, and fails loudly", async () => {
		const ran = [];
		let views = 0;
		const run = (_command, args) => {
			ran.push(args[0]);
			const provenance = args[0] === "view" && ++views > 1 ? '{"predicateType":"x"}' : "";
			return { code: 0, stdout: provenance, stderr: "" };
		};
		const options = { tags: ["@kornorg/one@0.1.0"], run, log: () => {}, sleep: async () => {} };
		expect((await verifyPublished(options)).ok).toBe(true);
		expect(ran).toEqual(["view", "view", "install", "audit"]);
		views = -100;
		expect((await verifyPublished({ ...options, attempts: 2 })).ok).toBe(false);
	});

	it("orders dependencies first", () => {
		addPackage("a", { dependencies: { "@kornorg/b": "workspace:*" } });
		addPackage("b");
		expect(inDependencyOrder(listPackages(root)).map((p) => p.dir)).toEqual([
			"packages/b",
			"packages/a",
		]);
		expect(changelogSection("## [1.0.0]\n\n## [0.9.0]\nold", "1.0.0")).toBe("");
	});
});

describe("first publish", () => {
	const unknown = () => ({ code: 1, stdout: "", stderr: "E404" });

	it("reserves the name with an empty 0.0.0, so the real version comes from CI", () => {
		addPackage("one");
		const [item] = firstPublishPlan(listPackages(root), unknown);
		expect(JSON.parse(placeholder(item.manifest)["package.json"]).version).toBe("0.0.0");
		const steps = commandsFor(item).map((s) => s.args.slice(2).join(" "));
		expect(steps[0]).toBe("publish --access public");
		expect(steps[1]).toContain(
			"trust github @kornorg/one --repo lurking-walrus/packages --file release.yml",
		);
	});

	it("resumes after the placeholder, and leaves a released package alone", () => {
		addPackage("one");
		const having = (versions) => () => ({ code: 0, stdout: JSON.stringify(versions), stderr: "" });
		const [item] = firstPublishPlan(listPackages(root), having(["0.0.0"]));
		expect(commandsFor(item).some((s) => s.inPlaceholder)).toBe(false);
		expect(firstPublishPlan(listPackages(root), having(["0.0.0", "0.1.0"]))).toEqual([]);
	});
});
