#!/usr/bin/env node
// Fails a pull request that changes what a package ships without a version bump and a
// changelog entry in that package, or sets a version that is not above all of npm's. Run: node scripts/version-guard.mjs <base-ref>
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { publishedVersions } from "./lib/release.mjs";
import { collect, guard, withPublished } from "./lib/version-guard.mjs";

const baseRef = process.argv[2] ?? "origin/main";
const git = (args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });

// Dependabot moves devDependencies and ranges; asking it for a release would block every
// update. Such a change goes out with the package's next version.
if (process.env.PR_AUTHOR === "dependabot[bot]") {
	console.log("::notice::Dependabot pull request: no version bump asked for.");
	process.exit(0);
}

const { changedFiles, packages } = collect({ git, baseRef });
const { ok, results } = guard({
	changedFiles,
	packages: withPublished(packages, (name) => publishedVersions(name)),
});
for (const r of results) {
	console.log(`${r.status === "error" ? "::error::" : ""}${r.name}: ${r.message}`);
}
if (!results.length) console.log("No packages yet.");
if (!ok && process.env.GITHUB_STEP_SUMMARY) {
	const lines = results
		.filter((r) => r.status === "error")
		.map((r) => `- **${r.name}**: ${r.message}`);
	appendFileSync(
		process.env.GITHUB_STEP_SUMMARY,
		`### Version bump required\n\n${lines.join("\n")}\n\nSemver: patch for a fix (a security fix included), minor for a new option or export, major for anything an app must change.\n`,
	);
}
process.exit(ok ? 0 : 1);
