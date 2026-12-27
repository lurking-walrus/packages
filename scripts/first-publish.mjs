#!/usr/bin/env node
// pnpm first-publish [--dry-run]     (the owner only, after `npm login`)
// See docs/FIRST-PUBLISH.md.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { commandsFor, firstPublishPlan, placeholder } from "./lib/first-publish.mjs";
import { listPackages, REPOSITORY } from "./lib/packages.mjs";

const dryRun = process.argv.includes("--dry-run");
const todo = firstPublishPlan(listPackages(process.cwd()));
if (!todo.length) {
	console.log("No package here needs a first publish.");
	process.exit(0);
}
// stdio is inherited so npm can ask for the second factor.
const call = (command, args, cwd) => {
	console.log(`$ ${command} ${args.join(" ")}`);
	return dryRun ? 0 : spawnSync(command, args, { cwd, stdio: "inherit" }).status;
};

const failed = [];
for (const item of todo) {
	const dir = mkdtempSync(join(tmpdir(), "first-publish-"));
	for (const [file, body] of Object.entries(placeholder(item.manifest))) {
		writeFileSync(join(dir, file), body);
	}
	for (const step of commandsFor(item)) {
		if (call("npx", step.args, step.inPlaceholder ? dir : tmpdir()) !== 0) {
			failed.push(`${item.manifest.name}: ${step.args.slice(2).join(" ")}`);
			// Without the package there is nothing to configure. A trust that already exists
			// fails too, and must not stop the access setting after it.
			if (step.inPlaceholder) break;
		}
	}
	rmSync(dir, { recursive: true, force: true });
}

// The publisher expires if nothing publishes through it within 48 hours, so release now.
call("gh", ["workflow", "run", "release.yml", "-R", REPOSITORY, "--ref", "main"]);
if (failed.length) {
	console.error(`\nThese steps failed (run this again after fixing):\n  ${failed.join("\n  ")}`);
	process.exit(1);
}
console.log("\nDone. The release run publishes and verifies each package's real version.");
