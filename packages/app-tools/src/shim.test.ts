/** The shim before install, with a stand-in for `npm pack`. */
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { capture } from "./cli/run";
import { SHIM } from "./shim";

let root: string;
let integrity: string;

function write(file: string, content: string): void {
	mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
	writeFileSync(path.join(root, file), content);
}

function run(pin: string, hash: string) {
	write("app/package.json", JSON.stringify({ dependencies: { "@kornorg/app-tools": pin } }));
	write(
		"app/pnpm-lock.yaml",
		`packages:\n\n  '@kornorg/app-tools@1.2.3':\n    resolution: {integrity: ${hash}}\n`,
	);
	return capture(process.execPath, [path.join(root, "app/scripts/app.mjs"), "hello"], {
		cwd: root,
		env: { ...process.env, PATH: `${path.join(root, "bin")}:${process.env.PATH}` },
	});
}

describe("scripts/app.mjs before install", () => {
	beforeAll(() => {
		root = mkdtempSync(path.join(tmpdir(), "app-tools-shim-"));
		write("package/dist/cli.mjs", 'console.log("ran", process.argv[2], "in", process.cwd())');
		expect(capture("tar", ["-czf", "p.tgz", "package"], { cwd: root }).ok).toBe(true);
		const hash = createHash("sha512").update(readFileSync(path.join(root, "p.tgz")));
		integrity = `sha512-${hash.digest("base64")}`;
		write("bin/npm", `#!/bin/sh\ncp "${root}/p.tgz" ./kornorg-app-tools-1.2.3.tgz\n`);
		chmodSync(path.join(root, "bin/npm"), 0o755);
		write("app/scripts/app.mjs", SHIM);
	});
	afterAll(() => rmSync(root, { recursive: true, force: true }));

	it("runs the release the lockfile names, from the app's folder", () => {
		const result = run("1.2.3", integrity);
		expect(result.stderr).toBe("");
		expect(result.stdout).toMatch(/^ran hello in .*\/app\n$/);
	});
	it("does not run a release with another hash, or one the lockfile does not hold", () => {
		const other = run("1.2.3", `sha512-${"A".repeat(86)}==`);
		expect(other).toMatchObject({ ok: false, stdout: "" });
		expect(other.stderr).toMatch(/does not match the integrity/);
		const absent = run("1.2.4", integrity);
		expect(absent).toMatchObject({ ok: false, stdout: "" });
		expect(absent.stderr).toMatch(/no single integrity/);
	});
	it("refuses a range", () => {
		expect(run("^1.2.3", integrity).stderr).toMatch(/exact version/);
	});
	it("runs a local tarball", () => {
		expect(run("file:../p.tgz", integrity).stdout).toMatch(/^ran hello/);
	});
});
