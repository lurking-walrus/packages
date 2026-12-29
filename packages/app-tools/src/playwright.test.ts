import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { main } from "./cli";
import { DEFAULTS } from "./cli/config";
import { playwrightVersions } from "./cli/playwright";
import type { Context } from "./cli/run";

const temps: string[] = [];
afterEach(() => {
	for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const lock = (version: string) => `lockfileVersion: '9.0'

importers:

  .:
    devDependencies:
      '@playwright/test':
        specifier: ^1.0.0
        version: ${version}
      vitest:
        specifier: ^5.0.0
        version: 5.0.0

packages:

  '@playwright/test@${version}':
    resolution: {integrity: sha512-x}
`;

/** pnpm 11+: a document for the package manager, then the project's. */
const twoDocuments = (version: string) => `---
lockfileVersion: '9.0'

importers:

  .:
    packageManagerDependencies:
      pnpm:
        specifier: 12.0.0
        version: 12.0.0

packages:

  pnpm@12.0.0:
    resolution: {integrity: sha512-x}

---
${lock(version)}`;

const image = (tag: string) => `mcr.microsoft.com/playwright:${tag}`;
const job = (tag: string) => `jobs:\n  e2e:\n    container: ${image(tag)}\n`;
const WORKFLOW = ".github/workflows/e2e.yml";

function app(files: Record<string, string>) {
	const root = mkdtempSync(path.join(tmpdir(), "app-tools-playwright-"));
	temps.push(root);
	for (const [name, content] of Object.entries(files)) {
		mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
		writeFileSync(path.join(root, name), content);
	}
	const lines: string[] = [];
	const context: Context = {
		root,
		config: structuredClone(DEFAULTS),
		env: {},
		log: (l) => lines.push(l),
		error: (l) => lines.push(l),
	};
	return {
		run: (...args: string[]) => main(["playwright", "check", ...args], context),
		read: (name: string) => readFileSync(path.join(root, name), "utf8"),
		out: () => lines.join("\n"),
	};
}

describe("playwright check", () => {
	it("passes when the image is the locked version", async () => {
		const a = app({ "pnpm-lock.yaml": lock("1.2.3"), [WORKFLOW]: job("v1.2.3-noble") });
		expect(await a.run()).toBe(0);
		expect(a.out()).toContain("match @playwright/test 1.2.3");
	});

	it("names the file, line, current and required tag, and changes nothing", async () => {
		const a = app({ "pnpm-lock.yaml": lock("1.3.0"), [WORKFLOW]: job("v1.2.3-noble") });
		expect(await a.run()).toBe(1);
		expect(a.out()).toContain(
			`${WORKFLOW}:3: Playwright image v1.2.3-noble, required v1.3.0-noble`,
		);
		expect(a.read(WORKFLOW)).toBe(job("v1.2.3-noble"));
	});

	it("finds an input, a .yaml file and a second image on one line", async () => {
		const call = `with:\n  playwright-image: '${image("v1.0.0-jammy")}'\n`;
		const script = `run: docker pull ${image("v1.3.0")} ${image("v1.1.0-noble")}\n`;
		const a = app({
			"pnpm-lock.yaml": lock("1.3.0"),
			".github/workflows/a.yaml": call,
			".github/workflows/b.yml": script,
		});
		expect(await a.run()).toBe(1);
		expect(a.out()).toContain("a.yaml:2: Playwright image v1.0.0-jammy, required v1.3.0-jammy");
		expect(a.out()).toContain("b.yml:1: Playwright image v1.1.0-noble, required v1.3.0-noble");
		expect(a.out().match(/✗/g)).toHaveLength(2);
	});

	it("--fix changes only the version, keeping suffixes, comments and CRLF", async () => {
		const workflow = (first: string, second: string) =>
			`# was ${image("v0.9.0-noble")}\r\na: ${image(first)} b: ${image(second)} # ${image("v0.8.0")}\r\nlast: 1`;
		const a = app({
			"pnpm-lock.yaml": lock("1.10.0"),
			[WORKFLOW]: workflow("v1.9.0-noble", "v1.2.3-jammy-arm64"),
		});
		expect(await a.run("--fix")).toBe(0);
		expect(a.read(WORKFLOW)).toBe(workflow("v1.10.0-noble", "v1.10.0-jammy-arm64"));
		expect(await a.run()).toBe(0);
	});

	it("reports a tag with a digest and never rewrites it", async () => {
		const pinned = job(`v1.2.3-noble@sha256:${"a".repeat(64)}`);
		const a = app({ "pnpm-lock.yaml": lock("1.3.0"), [WORKFLOW]: pinned });
		expect(await a.run("--fix")).toBe(1);
		expect(a.out()).toContain("Pinned by digest");
		expect(a.read(WORKFLOW)).toBe(pinned);

		const current = app({ "pnpm-lock.yaml": lock("1.2.3"), [WORKFLOW]: pinned });
		expect(await current.run()).toBe(0);
		expect(current.out()).toContain("only its tag was checked");
	});

	it("reads the project document of a two-document lockfile, with CRLF", async () => {
		const lockfile = twoDocuments("1.3.0(react@19.0.0)").replaceAll("\n", "\r\n");
		const a = app({ "pnpm-lock.yaml": lockfile, [WORKFLOW]: job("v1.2.3-noble") });
		expect(await a.run()).toBe(1);
		expect(a.out()).toContain("required v1.3.0-noble");
	});

	it("passes without an image (no lockfile needed) and without Playwright", async () => {
		expect(await app({ [WORKFLOW]: "jobs: {}\n" }).run()).toBe(0);
		expect(await app({}).run()).toBe(0);
		const without = lock("1.3.0").replaceAll("@playwright/test", "other");
		const a = app({ "pnpm-lock.yaml": without, [WORKFLOW]: job("v1.2.3-noble") });
		expect(await a.run()).toBe(0);
		expect(a.out()).toContain("no @playwright/test");
	});

	it("fails rather than pass what it cannot decide", async () => {
		const files = { [WORKFLOW]: job("v1.2.3-noble") };
		await expect(app(files).run()).rejects.toThrow(/pnpm-lock.yaml not found/);
		await expect(app({ ...files, "pnpm-lock.yaml": "nonsense" }).run()).rejects.toThrow(
			/not a pnpm lockfile/,
		);
		const two = `${lock("1.2.3")}---\n${lock("1.3.0")}`;
		await expect(app({ ...files, "pnpm-lock.yaml": two }).run()).rejects.toThrow(/use one version/);
		expect(() => playwrightVersions(lock("1.3.0").replace("        version: 1.3.0\n", ""))).toThrow(
			/cannot read/,
		);
		expect(() => playwrightVersions(lock("1.3.0-alpha-1"))).toThrow(/released version/);
	});
});
