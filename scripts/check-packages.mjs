#!/usr/bin/env node
// Manifest rules, then publint and are-the-types-wrong on the tarball npm would receive.
// Needs `pnpm build` first.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { manifestProblems, untypedEntrypoints } from "./lib/conformance.mjs";
import { packedEntrypointProblems } from "./lib/entrypoints.mjs";
import { listPackages } from "./lib/packages.mjs";
import { exec, tarballName } from "./lib/release.mjs";
import { schemaEntrypoints, schemaExportProblems } from "./lib/schema-exports.mjs";

const root = process.cwd();
const bin = join(dirname(fileURLToPath(import.meta.url)), "..", "node_modules", ".bin");
const out = mkdtempSync(join(tmpdir(), "check-packages-"));
let failures = 0;
const fail = (message) => {
	failures++;
	console.error(`::error::${message}`);
};

for (const pkg of listPackages(root).filter((p) => !p.manifest.private)) {
	for (const problem of manifestProblems(root, pkg)) fail(problem);
	const packed = exec("pnpm", ["pack", "--pack-destination", out], { cwd: join(root, pkg.dir) });
	if (packed.code !== 0) {
		fail(`${pkg.dir}: pnpm pack failed\n${packed.stderr}${packed.stdout}`);
		continue;
	}
	const tarball = join(out, tarballName(pkg.manifest));
	for (const problem of await packedEntrypointProblems(root, pkg, tarball)) {
		fail(`${pkg.dir}: ${problem}`);
	}
	const app = join(out, `app-${basename(pkg.dir)}`);
	for (const problem of schemaExportProblems(root, pkg, tarball, app)) {
		fail(`${pkg.dir}: ${problem}`);
	}
	const schemas = schemaEntrypoints(pkg.manifest);
	if (schemas.length) console.log(`--- drizzle-kit ${pkg.manifest.name}: ${schemas.join(" ")}`);
	const skip = untypedEntrypoints(pkg.manifest);
	for (const [tool, args] of [
		["publint", ["run", tarball, "--strict"]],
		[
			"attw",
			[
				tarball,
				"--profile",
				"esm-only",
				...(skip.length ? ["--exclude-entrypoints", ...skip] : []),
			],
		],
	]) {
		const result = exec(join(bin, tool), args, { cwd: root });
		console.log(`--- ${tool} ${pkg.manifest.name}\n${result.stdout}${result.stderr}`);
		if (result.code !== 0) fail(`${pkg.dir}: ${tool} failed`);
	}
}
rmSync(out, { recursive: true, force: true });
console.log(failures ? `${failures} problem(s).` : "Packages are sound.");
process.exit(failures ? 1 : 0);
