// Release decisions and steps. Every outside command goes through `exec`, so the tests can
// stand in for npm and GitHub.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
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
			const tarball = readFileSync(join(out, tarballName(pkg.manifest)));
			const sha256 = createHash("sha256").update(tarball).digest("hex");
			results[tagFor(pkg.manifest)] = { ok: true, sha256 };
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

/**
 * Everything the jobs that can publish or release need to know, worked out from the checkout
 * before any dependency's code has run. They check nothing out and run no script from here.
 * Running it again is safe: what is already published or released is left out.
 *
 * @returns `publish`: packages to publish, dependencies first; one with `error` is reported
 *   instead. `published`: tags npm already has. `releases`: each tag with no GitHub Release
 *   yet, with its commit and the notes file written to `out`.
 */
export function prepare({ root, out, sha, run = exec }) {
	const publish = [];
	const published = [];
	const releases = {};
	mkdirSync(out, { recursive: true });
	for (const pkg of plan({ root, run })) {
		const tag = tagFor(pkg.manifest);
		const file = tarballName(pkg.manifest);
		const item = { tag, name: pkg.manifest.name, needs: pkg.needs, file };
		if (pkg.action !== "publish" && pkg.action !== "published") {
			publish.push({ ...item, error: pkg.reason });
			continue;
		}
		try {
			if (pkg.action === "published") {
				published.push(tag);
				if (hasRelease(tag, run)) continue;
			}
			// Before publishing, because a version on npm can't be taken back to add them.
			const notes = changelogSection(
				readFileSync(join(root, pkg.dir, "CHANGELOG.md"), "utf8"),
				pkg.manifest.version,
			);
			if (!notes) {
				throw new Error(`${pkg.dir}/CHANGELOG.md has no "## [${pkg.manifest.version}]" section`);
			}
			// A missing Release goes on the commit that set the version, which may be older.
			const commit = pkg.action === "publish" ? sha : versionCommit(pkg, { root, run });
			if (!commit) throw new Error("no commit sets this version; create the Release by hand");
			writeFileSync(join(out, `${file}.md`), `${notes}\n`);
			releases[tag] = { commit, notes: `${file}.md` };
			if (pkg.action === "publish") publish.push(item);
		} catch (error) {
			publish.push({ ...item, error: error.message });
		}
	}
	return { publish, published, releases };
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
