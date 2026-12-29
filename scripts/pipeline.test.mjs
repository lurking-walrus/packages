// A throwaway package, taken through the guard, the checks and a dry-run release in a
// temporary repository. npm's registry and GitHub are stood in for; nothing is published.
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkBoundaries, specifiers } from "./lib/boundaries.mjs";
import { manifestProblems, untypedEntrypoints } from "./lib/conformance.mjs";
import { entrypointProblems } from "./lib/entrypoints.mjs";
import { commandsFor, firstPublishPlan, placeholder } from "./lib/first-publish.mjs";
import { changelogSection, inDependencyOrder, listPackages } from "./lib/packages.mjs";
import {
	buildReleases,
	decide,
	exec,
	prepare,
	tarballName,
	verifyPublished,
} from "./lib/release.mjs";
import { collect, guard, isShippedPath, withPublished } from "./lib/version-guard.mjs";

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

	it("wants a version above every one npm has, package by package", () => {
		for (const dir of ["one", "two"]) {
			write(`packages/${dir}/package.json`, manifest(dir, { version: "0.2.0" }));
			write(`packages/${dir}/CHANGELOG.md`, "## [0.2.0]\n\nMore.\n");
		}
		commit("bump both");
		const npm = { "@kornorg/one": ["0.1.0", "0.10.0"], "@kornorg/two": ["0.1.0"] };
		const { changedFiles, packages } = collect({ git, baseRef: "main" });
		const results = guard({
			changedFiles,
			packages: withPublished(packages, (name) => npm[name]),
		}).results;
		expect(results.map((r) => r.status)).toEqual(["error", "ok"]);
		expect(results[0].message).toContain("not higher than 0.10.0");
		for (const [versions, status] of [
			[["0.2.0"], "error"],
			[null, "ok"],
		]) {
			const again = guard({ changedFiles, packages: withPublished(packages, () => versions) });
			expect(again.results[0].status).toBe(status);
		}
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

describe("entry points", () => {
	const built = new Set([
		"dist/index.mjs",
		"dist/index.d.ts",
		"dist/testing.mjs",
		"dist/testing.d.ts",
		"dist/smoke.mjs",
		"dist/smoke.d.ts",
		"package.json",
	]);
	const entries = { index: "src/index.ts", testing: "src/testing.ts" };

	it("accepts entries that are exported and packed", () => {
		expect(entrypointProblems(entries, manifest("a"), built)).toEqual([]);
	});

	it("refuses a built entry with no export, unless it is a bin", () => {
		const extra = { ...entries, smoke: "src/smoke.ts" };
		expect(entrypointProblems(extra, manifest("a"), built)).toEqual([
			'tsdown entry "smoke" has no export or bin for ./dist/smoke.mjs',
		]);
		const bin = manifest("a", { bin: { a: "./dist/smoke.mjs" } });
		expect(entrypointProblems(extra, bin, built)).toEqual([]);
	});

	it("refuses an export without types, or one the tarball lacks", () => {
		const { exports } = manifest("a");
		const untyped = manifest("a", {
			exports: { ...exports, ".": { import: "./dist/index.mjs" } },
		});
		expect(entrypointProblems(entries, untyped, built)).toHaveLength(1);
		expect(entrypointProblems(entries, manifest("a"), new Set(["package.json"]))).toHaveLength(4);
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

// The publish and release jobs run scripts written in the workflow itself; these run them.
const workflowScript = (step) => {
	const yaml = readFileSync(join(repo, ".github/workflows/release.yml"), "utf8");
	const from = yaml.indexOf("run: |\n", yaml.indexOf(`- name: ${step}\n`)) + "run: |\n".length;
	const lines = [];
	for (const line of yaml.slice(from).split("\n")) {
		if (line && !line.startsWith(" ".repeat(10))) break;
		lines.push(line.slice(10));
	}
	return lines.join("\n");
};

// Stands in for npm and gh on PATH: records each call, fails those matching FAIL, finds
// nothing on the registry, and passes only `publish --dry-run` to the real npm.
const stub = `#!/usr/bin/env node
const { appendFileSync } = require("node:fs");
const { spawnSync } = require("node:child_process");
const args = process.argv.slice(2);
appendFileSync(process.env.CALLS, \`\${require("node:path").basename(process.argv[1])} \${args.join(" ")}\\n\`);
if (process.env.FAIL && args.join(" ").includes(process.env.FAIL)) {
	process.stderr.write("ENEEDAUTH");
	process.exit(1);
}
if (args[0] === "view") {
	process.stderr.write("E404");
	process.exit(1);
}
if (args.includes("--dry-run")) {
	const env = { ...process.env, PATH: process.env.REAL_PATH };
	process.exit(spawnSync("npm", args, { stdio: "inherit", env }).status);
}
`;

const runStep = (step, env) => {
	for (const name of ["npm", "gh"]) {
		write(`bin/${name}`, stub);
		chmodSync(join(root, "bin", name), 0o755);
	}
	write("step.cjs", workflowScript(step));
	write("calls", "");
	write("output", "");
	const result = spawnSync(process.execPath, [join(root, "step.cjs")], {
		cwd: root,
		encoding: "utf8",
		env: {
			...process.env,
			PATH: `${join(root, "bin")}:${process.env.PATH}`,
			REAL_PATH: process.env.PATH,
			// An empty user config: no token of whoever runs the tests is ever read.
			npm_config_userconfig: join(root, "npmrc"),
			CALLS: join(root, "calls"),
			GITHUB_OUTPUT: join(root, "output"),
			GITHUB_STEP_SUMMARY: join(root, "summary"),
			GITHUB_REPOSITORY: "lurking-walrus/packages",
			...env,
		},
	});
	const read = (file) => readFileSync(join(root, file), "utf8").trim();
	return {
		code: result.status,
		log: result.stdout,
		calls: read("calls").split("\n").filter(Boolean),
		output: read("output"),
	};
};

describe("release", () => {
	// npm view and gh are faked; pnpm is real.
	const fake = ({ npm = {}, releases = [] } = {}) => {
		return (command, args, options) => {
			if (command === "npm" && args[0] === "view") {
				const versions = npm[args[1]];
				if (versions === "down") return { code: 1, stdout: "", stderr: "E500" };
				return versions
					? { code: 0, stdout: JSON.stringify(versions), stderr: "" }
					: { code: 1, stdout: "", stderr: "npm error code E404" };
			}
			if (command === "gh") {
				const found = releases.includes(args[2]);
				return { code: found ? 0 : 1, stdout: "", stderr: found ? "" : "release not found" };
			}
			if (command === "git") return { code: 0, stdout: "abc123\n", stderr: "" };
			return exec(command, args, options);
		};
	};
	const prepared = (run) => prepare({ root, out: join(root, "release-notes"), sha: "head", run });
	const packed = (run) =>
		Object.fromEntries(
			Object.entries(
				buildReleases({ root, out: join(root, "release-artifacts"), run, log: () => {} }),
			).map(([tag, result]) => [tag, result.sha256]),
		);
	const publish = (items, built, env) =>
		runStep("Publish each package", {
			ITEMS: JSON.stringify(items),
			BUILT: JSON.stringify(built),
			...env,
		});

	it("publishes the packed tarball with provenance, after a real dry run", () => {
		addPackage("one");
		const run = fake({ npm: { "@kornorg/one": ["0.0.0"] } });
		const { publish: items, releases } = prepared(run);
		expect(releases["@kornorg/one@0.1.0"]).toEqual({
			commit: "head",
			notes: "kornorg-one-0.1.0.tgz.md",
		});
		const result = publish(items, packed(run));
		expect(result.log).toContain("@kornorg/one@0.1.0: published");
		expect(result.output).toBe("published=@kornorg/one@0.1.0");
		expect(result.code).toBe(0);
		const sent = result.calls.filter((c) => c.startsWith("npm publish"));
		expect(sent).toEqual([
			expect.stringContaining("--dry-run"),
			expect.stringContaining("--provenance"),
		]);
		expect(sent.every((c) => c.includes("--ignore-scripts"))).toBe(true);
	});

	it("refuses a tarball the build did not report, or one that is another version", () => {
		addPackage("one");
		const run = fake({ npm: { "@kornorg/one": ["0.0.0"] } });
		const [item] = prepared(run).publish;
		const built = packed(run);
		const swapped = publish([item], { [item.tag]: "0".repeat(64) });
		expect(swapped.log).toContain("not the one the build packed");
		const tag = "@kornorg/one@0.2.0";
		const renamed = publish([{ ...item, tag }], { [tag]: built[item.tag] });
		expect(renamed.log).toContain("the tarball is @kornorg/one@0.1.0, not @kornorg/one@0.2.0");
		for (const result of [swapped, renamed]) {
			expect(result.code).toBe(1);
			expect(result.output).toBe("published=");
			expect(result.calls.some((c) => c.includes("--provenance"))).toBe(false);
		}
	});

	it("keeps one failure to its own package, and blocks only its dependents", () => {
		addPackage("one");
		addPackage("two", { dependencies: { "@kornorg/one": "workspace:*" } });
		addPackage("three");
		addPackage("four");
		const run = fake({
			npm: { "@kornorg/one": ["0.0.0"], "@kornorg/two": ["0.0.0"], "@kornorg/three": ["0.0.0"] },
		});
		const { publish: items } = prepared(run);
		const result = publish(items, packed(run), { FAIL: "kornorg-one" });
		expect(result.output).toBe("published=@kornorg/three@0.1.0");
		expect(result.log).toContain("first-publish");
		expect(result.log).toContain("which it depends on");
		expect(result.code).toBe(1);
	});

	it("can be run again: publishes nothing twice and releases only what is missing", () => {
		addPackage("one");
		addPackage("two");
		const npm = { "@kornorg/one": ["0.1.0"], "@kornorg/two": ["0.1.0"] };
		const due = prepared(fake({ npm, releases: ["@kornorg/one@0.1.0"] }));
		expect(due.publish).toEqual([]);
		expect(due.published).toEqual(["@kornorg/one@0.1.0", "@kornorg/two@0.1.0"]);
		expect(Object.keys(due.releases)).toEqual(["@kornorg/two@0.1.0"]);
		const result = runStep("Tag and release", {
			RELEASES: JSON.stringify(due.releases),
			VERIFIED: due.published.join(" "),
		});
		expect(result.calls).toEqual([
			"gh release create @kornorg/two@0.1.0 --repo lurking-walrus/packages --target abc123 " +
				"--title @kornorg/two@0.1.0 --notes-file release-notes/kornorg-two-0.1.0.tgz.md",
		]);
	});

	it("releases the others when one Release fails", () => {
		const releases = { a: { commit: "1", notes: "a.md" }, b: { commit: "2", notes: "b.md" } };
		const result = runStep("Tag and release", {
			RELEASES: JSON.stringify(releases),
			VERIFIED: "a b",
			FAIL: "create a",
		});
		expect(result.code).toBe(1);
		expect(result.calls).toHaveLength(2);
	});

	it("publishes nothing without changelog notes", () => {
		addPackage("one");
		write("packages/one/CHANGELOG.md", "# Changelog\n");
		const [item] = prepared(fake({ npm: { "@kornorg/one": ["0.0.0"] } })).publish;
		expect(item.error).toContain("CHANGELOG.md");
	});

	it("gives only the publish job an id-token, and only the release job write access", () => {
		const yaml = readFileSync(join(repo, ".github/workflows/release.yml"), "utf8");
		const jobs = Object.fromEntries(
			yaml
				.slice(yaml.indexOf("\njobs:\n"))
				.split(/\n {2}(?=[a-z]+:\n)/)
				.slice(1)
				.map((job) => [job.slice(0, job.indexOf(":")), job]),
		);
		const holding = (right) => Object.keys(jobs).filter((name) => jobs[name].includes(right));
		expect(holding("id-token: write")).toEqual(["publish"]);
		expect(holding("contents: write")).toEqual(["release"]);
		for (const name of ["publish", "release"]) {
			expect(jobs[name]).not.toMatch(/actions\/checkout|pnpm |node scripts/);
		}
	});

	it("never reads a registry error as unpublished, or moves latest backwards", () => {
		addPackage("one");
		expect(prepared(fake({ npm: { "@kornorg/one": "down" } })).publish[0].error).toContain(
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
