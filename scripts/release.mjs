#!/usr/bin/env node
// node scripts/release.mjs plan                          what a merge of this tree would do
// node scripts/release.mjs build [--out dir]             build, test and pack what is due
// node scripts/release.mjs publish [--out dir] [--dry-run]
// node scripts/release.mjs verify <name@version>...      installable, with provenance
import { appendFileSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { readJson } from "./lib/packages.mjs";
import {
	buildReleases,
	exec,
	plan,
	publishReleases,
	tagFor,
	verifyPublished,
} from "./lib/release.mjs";

const [mode, ...rest] = process.argv.slice(2);
const root = process.cwd();
const outFlag = rest.indexOf("--out");
const out = resolve(outFlag === -1 ? "release-artifacts" : rest[outFlag + 1]);
const dryRun = rest.includes("--dry-run");
const append = (file, text) => {
	if (file) appendFileSync(file, `${text}\n`);
};

if (mode === "plan") {
	const items = plan({ root });
	for (const p of items)
		console.log(`${tagFor(p.manifest)}: ${p.action}${p.reason ? `, ${p.reason}` : ""}`);
	if (!items.length) console.log("No packages yet.");
} else if (mode === "build") {
	// Always succeeds: the publish job reports each failure, after publishing the rest.
	buildReleases({ root, out });
} else if (mode === "publish") {
	const buildFile = join(out, "build.json");
	const built = existsSync(buildFile) ? readJson(buildFile) : {};
	const sha = process.env.GITHUB_SHA ?? exec("git", ["rev-parse", "HEAD"]).stdout.trim();
	const { ok, results, expected } = publishReleases({ root, out, sha, dryRun, built });
	// Written even when something failed, so the others are still verified.
	append(process.env.GITHUB_OUTPUT, `expected=${expected.join(" ")}`);
	append(
		process.env.GITHUB_STEP_SUMMARY,
		`### Release\n\n| Package | Result |\n| --- | --- |\n${results
			.map((r) => `| ${r.tag} | ${r.status}${r.message ? `: ${r.message.split("\n")[0]}` : ""} |`)
			.join("\n")}`,
	);
	process.exit(ok ? 0 : 1);
} else if (mode === "verify") {
	const { ok } = await verifyPublished({ tags: rest });
	process.exit(ok ? 0 : 1);
} else {
	console.error("usage: release.mjs plan|build|publish|verify");
	process.exit(2);
}
