// Release decisions and steps. Every outside command goes through `exec`, so the tests can
// stand in for npm and GitHub.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	changelogSection,
	compareVersions,
	inDependencyOrder,
	listPackages,
	parseVersion,
	workspaceDependencies,
} from "./packages.mjs";

export function exec(command, args, options = {}) {
	const result = spawnSync(command, args, { encoding: "utf8", ...options });
	return {
		code: result.status ?? 1,
		stdout: result.stdout ?? "",
		stderr: `${result.stderr ?? ""}${result.error?.message ?? ""}`,
	};
}

function must(run, command, args, options) {
	const result = run(command, args, options);
	if (result.code !== 0) {
		throw new Error(`${command} ${args.join(" ")} failed:\n${result.stderr || result.stdout}`);
	}
	return result.stdout;
}

export const tagFor = (manifest) => `${manifest.name}@${manifest.version}`;
export const tarballName = (manifest) =>
	`${manifest.name.replace(/^@/, "").replace("/", "-")}-${manifest.version}.tgz`;

/** Every version of `name` on npm, or null when npm has never heard of it. */
export function publishedVersions(name, run = exec) {
	const result = run("npm", ["view", name, "versions", "--json"]);
	if (result.code === 0) return [JSON.parse(result.stdout)].flat();
	// Anything else (registry down, rate limit) must not read as "not published".
	if (/E404/.test(`${result.stderr}${result.stdout}`)) return null;
	throw new Error(`npm view ${name} failed:\n${result.stderr}`);
}

/**
 * What to do for one package:
 * - `publish`: the version is new.
 * - `published`: npm has it (the tag and Release may still be missing).
 * - `first-publish`: npm has no such package; a trusted publisher cannot create one.
 * - `refused`: publishing would be wrong.
 */
export function decide(manifest, versions) {
	if (!parseVersion(manifest.version)) {
		return { action: "refused", reason: `version "${manifest.version}" is not x.y.z` };
	}
	if (versions === null) {
		return {
			action: "first-publish",
			reason: "not on npm yet; the owner runs `pnpm first-publish` once (docs/FIRST-PUBLISH.md)",
		};
	}
	if (versions.includes(manifest.version)) return { action: "published" };
	const newer = versions
		.filter((v) => parseVersion(v) && compareVersions(v, manifest.version) > 0)
		.sort(compareVersions);
	if (newer.length) {
		return {
			action: "refused",
			reason: `npm already has ${newer.at(-1)}; publishing ${manifest.version} would move "latest" backwards`,
		};
	}
	return { action: "publish" };
}

export function plan({ root, run = exec }) {
	const all = listPackages(root);
	return inDependencyOrder(all)
		.filter((pkg) => !pkg.manifest.private)
		.map((pkg) => {
			const needs = workspaceDependencies(pkg, all);
			try {
				return {
					...pkg,
					needs,
					...decide(pkg.manifest, publishedVersions(pkg.manifest.name, run)),
				};
			} catch (error) {
				return { ...pkg, needs, action: "refused", reason: error.message };
			}
		});
}

/**
 * The half that runs without any publishing rights: build, test and pack each package that
 * is due. A failure is recorded against its package and the others carry on.
 */
export function buildReleases({ root, out, run = exec, log = console.log }) {
	mkdirSync(out, { recursive: true });
	const results = {};
	for (const pkg of plan({ root, run }).filter((p) => p.action === "publish")) {
		const { name } = pkg.manifest;
		try {
			// `name...` builds the workspace dependencies first.
			must(run, "pnpm", ["--filter", `${name}...`, "run", "--if-present", "build"], { cwd: root });
			must(run, "pnpm", ["--filter", name, "run", "test"], { cwd: root });
			// pnpm, not npm: it rewrites `workspace:` ranges to real versions.
			must(run, "pnpm", ["pack", "--pack-destination", out], { cwd: join(root, pkg.dir) });
			results[tagFor(pkg.manifest)] = { ok: true };
		} catch (error) {
			results[tagFor(pkg.manifest)] = { ok: false, error: error.message };
			log(`::error::${tagFor(pkg.manifest)} did not build: ${error.message}`);
		}
	}
	writeFileSync(join(out, "build.json"), `${JSON.stringify(results, null, "\t")}\n`);
	return results;
}

function hasRelease(tag, run) {
	const result = run("gh", ["release", "view", tag, "--json", "tagName"]);
	if (result.code === 0) return true;
	if (/release not found/i.test(result.stderr)) return false;
	throw new Error(`gh release view ${tag} failed:\n${result.stderr}`);
}

/** The commit that set this version: what a Release made after the fact should point at. */
export function versionCommit(pkg, { root, run = exec }) {
	const log = must(
		run,
		"git",
		[
			"log",
			"--format=%H",
			`-S"version": "${pkg.manifest.version}"`,
			"--",
			`${pkg.dir}/package.json`,
		],
		{ cwd: root },
	);
	return log.trim().split("\n").filter(Boolean).at(-1) ?? null;
}

function createRelease(pkg, { root, out, target, run }) {
	const tag = tagFor(pkg.manifest);
	const notes = changelogSection(
		readFileSync(join(root, pkg.dir, "CHANGELOG.md"), "utf8"),
		pkg.manifest.version,
	);
	if (!notes)
		throw new Error(`${pkg.dir}/CHANGELOG.md has no "## [${pkg.manifest.version}]" section`);
	mkdirSync(out, { recursive: true });
	const notesFile = join(out, `${tarballName(pkg.manifest)}.md`);
	writeFileSync(notesFile, `${notes}\n`);
	must(run, "gh", [
		"release",
		"create",
		tag,
		"--target",
		target,
		"--title",
		tag,
		"--notes-file",
		notesFile,
	]);
}

/**
 * The half with publishing rights. It runs no package code: it publishes the tarballs the
 * build made, then tags and releases. It works out what is due from its own checkout, not
 * from anything the build wrote beyond pass or fail. Running it again is safe: what is
 * already published is skipped, and a missing tag and Release are made.
 *
 * @returns `expected`: the tags that should now be on npm, for `verifyPublished`
 */
export function publishReleases({
	root,
	out,
	sha,
	dryRun = false,
	built,
	run = exec,
	log = console.log,
}) {
	const results = [];
	const expected = [];
	const failed = new Set();
	for (const pkg of plan({ root, run })) {
		const { name } = pkg.manifest;
		const tag = tagFor(pkg.manifest);
		const record = (status, message) => {
			results.push({ tag, status, message });
			if (status === "failed") failed.add(name);
			log(
				`${status === "failed" ? "::error::" : ""}${tag}: ${status}${message ? `, ${message}` : ""}`,
			);
		};
		try {
			const blocker = pkg.needs.find((dep) => failed.has(dep));
			if (pkg.action === "published") {
				expected.push(tag);
				if (dryRun || hasRelease(tag, run)) {
					record("unchanged");
				} else {
					// An earlier run published and then failed to release.
					const target = versionCommit(pkg, { root, run });
					if (!target) throw new Error("no commit sets this version; create the Release by hand");
					createRelease(pkg, { root, out, target, run });
					record("released", "the missing tag and Release");
				}
			} else if (blocker) {
				record("failed", `not published because ${blocker}, which it depends on, failed`);
			} else if (pkg.action !== "publish") {
				record("failed", pkg.reason);
			} else if (!built[tag]?.ok) {
				record("failed", built[tag]?.error ?? "the build job produced nothing for it");
			} else {
				const tarball = join(out, tarballName(pkg.manifest));
				const args = ["publish", tarball, "--access", "public"];
				// Provenance needs the CI's OIDC token, which a dry run has not got.
				must(run, "npm", [...args, dryRun ? "--dry-run" : "--provenance"]);
				if (!dryRun) {
					expected.push(tag);
					// Only after npm accepts it, so a failed publish never leaves a tag behind.
					createRelease(pkg, { root, out, target: sha, run });
				}
				record(dryRun ? "would publish" : "published");
			}
		} catch (error) {
			record("failed", error.message);
		}
	}
	return { ok: failed.size === 0, results, expected };
}

/** What an app would get: the version installs, and npm holds valid provenance for it. */
function verifyOne(tag, run) {
	const attestation = must(run, "npm", [
		"view",
		tag,
		"dist.attestations.provenance",
		"--json",
		"--prefer-online",
	]);
	if (!attestation.trim()) throw new Error("npm shows no provenance for it");
	const dir = mkdtempSync(join(tmpdir(), "verify-"));
	try {
		writeFileSync(join(dir, "package.json"), '{ "name": "verify", "private": true }\n');
		// Peers are the app's to choose; this checks the package itself.
		must(
			run,
			"npm",
			[
				"install",
				tag,
				"--save-exact",
				"--ignore-scripts",
				"--legacy-peer-deps",
				"--no-audit",
				"--no-fund",
				"--prefer-online",
			],
			{ cwd: dir },
		);
		// Checks the registry signatures and the attestations cryptographically.
		must(run, "npm", ["audit", "signatures"], { cwd: dir });
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

/** Retries, because a new version takes a moment to appear everywhere. */
export async function verifyPublished({
	tags,
	run = exec,
	log = console.log,
	attempts = 10,
	delayMs = 30_000,
	sleep = (ms) => new Promise((done) => setTimeout(done, ms)),
}) {
	const results = [];
	for (const tag of tags) {
		let error;
		for (let attempt = 1; attempt <= attempts; attempt++) {
			try {
				verifyOne(tag, run);
				error = undefined;
				break;
			} catch (caught) {
				error = caught;
				if (attempt < attempts) await sleep(delayMs);
			}
		}
		results.push({ tag, ok: !error, message: error?.message });
		log(
			error
				? `::error::${tag} failed verification: ${error.message}`
				: `${tag}: installs, with provenance`,
		);
	}
	return { ok: results.every((r) => r.ok), results };
}
