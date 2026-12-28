#!/usr/bin/env node
// node scripts/release.mjs plan                          what a merge of this tree would do
// node scripts/release.mjs prepare [--out dir]           what is due, and the release notes
// node scripts/release.mjs build [--out dir]             build, test and pack what is due
// node scripts/release.mjs verify <name@version>...      installable, with provenance
import { appendFileSync } from "node:fs";
import { resolve } from "node:path";
import { buildReleases, exec, plan, prepare, tagFor, verifyPublished } from "./lib/release.mjs";

const [mode, ...rest] = process.argv.slice(2);
const root = process.cwd();
const outFlag = rest.indexOf("--out");
const out = resolve(outFlag === -1 ? "release-artifacts" : rest[outFlag + 1]);
const append = (file, text) => {
	if (file) appendFileSync(file, `${text}\n`);
};

if (mode === "plan") {
	const items = plan({ root });
	for (const p of items)
		console.log(`${tagFor(p.manifest)}: ${p.action}${p.reason ? `, ${p.reason}` : ""}`);
	if (!items.length) console.log("No packages yet.");
} else if (mode === "prepare") {
	const sha = process.env.GITHUB_SHA ?? exec("git", ["rev-parse", "HEAD"]).stdout.trim();
	const { publish, published, releases } = prepare({ root, out, sha });
	append(process.env.GITHUB_OUTPUT, `publish=${JSON.stringify(publish)}`);
	append(process.env.GITHUB_OUTPUT, `published=${published.join(" ")}`);
	append(process.env.GITHUB_OUTPUT, `releases=${JSON.stringify(releases)}`);
	for (const p of publish) console.log(`${p.tag}: ${p.error ?? "to publish"}`);
	console.log(`On npm already: ${published.join(" ") || "none"}.`);
	console.log(`Without a Release: ${Object.keys(releases).join(" ") || "none"}.`);
} else if (mode === "build") {
	// Always succeeds: the publish job reports each failure, after publishing the rest.
	const built = buildReleases({ root, out });
	const hashes = Object.entries(built)
		.filter(([, result]) => result.ok)
		.map(([tag, result]) => [tag, result.sha256]);
	append(process.env.GITHUB_OUTPUT, `built=${JSON.stringify(Object.fromEntries(hashes))}`);
} else if (mode === "verify") {
	const { ok, results } = await verifyPublished({ tags: rest });
	const verified = results.filter((r) => r.ok).map((r) => r.tag);
	// Written even when one failed, so the others still get their Release.
	append(process.env.GITHUB_OUTPUT, `verified=${verified.join(" ")}`);
	process.exit(ok ? 0 : 1);
} else {
	console.error("usage: release.mjs plan|prepare|build|verify");
	process.exit(2);
}
