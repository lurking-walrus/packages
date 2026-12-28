// Which pull requests have to bump a package's version, decided per package.
import { changelogSection, compareVersions, PACKAGES_DIR, parseVersion } from "./packages.mjs";

// package.json fields that change what an app installs or how it resolves.
export const SHAPE_KEYS = [
	"name",
	"exports",
	"imports",
	"files",
	"main",
	"types",
	"bin",
	"type",
	"sideEffects",
	"engines",
	"publishConfig",
	"dependencies",
	"optionalDependencies",
	"peerDependencies",
	"peerDependenciesMeta",
];

const TEST_ONLY = /(\.test\.[cm]?[jt]sx?$)|((^|\/)(test-fixtures|__tests__|__fixtures__)\/)/;
// Ships with the tarball, but changing it changes nothing an app runs.
const DOCS = /^(README|CHANGELOG|MIGRATING)\.md$/;
const BUILD_INPUT = /^((src|bin|scripts)\/|tsdown\.config\.[cm]?[jt]s$|tsconfig[^/]*\.json$)/;

/** `path` is relative to the package folder. */
export function isShippedPath(path, manifest = {}) {
	if (TEST_ONLY.test(path) || DOCS.test(path)) return false;
	if (BUILD_INPUT.test(path)) return true;
	// Anything else `files` puts in the tarball (templates, a stylesheet).
	return (manifest.files ?? []).some((entry) => {
		const clean = entry.replace(/^\.\//, "").replace(/\/(\*\*?)?$/, "");
		return clean !== "dist" && (path === clean || path.startsWith(`${clean}/`));
	});
}

/**
 * @param changedFiles repository-relative paths, renames as a delete plus an add
 * @param packages `{ dir, base, head, changelog, published }`; `base` is null for a new
 *   package and `head` null for a removed one. `published` is every version npm has of a
 *   package whose version this pull request sets, or null when npm has none.
 * @returns `{ ok, results: [{ name, status: "ok" | "unchanged" | "error", message }] }`
 */
export function guard({ changedFiles, packages }) {
	const results = [];
	for (const { dir, base, head, changelog, published } of packages) {
		if (!head || head.private) continue;
		const name = head.name;
		const prefix = `${dir}/`;
		const touched = changedFiles
			.filter((file) => file.startsWith(prefix))
			.map((file) => file.slice(prefix.length))
			.filter((path) => isShippedPath(path, head) || isShippedPath(path, base ?? {}));
		const reshaped = SHAPE_KEYS.filter(
			(key) => JSON.stringify(base?.[key] ?? null) !== JSON.stringify(head[key] ?? null),
		);
		const isNew = !base || base.private || base.name !== name;
		const bumped = !isNew && base.version !== head.version;
		if (!isNew && !bumped && touched.length === 0 && reshaped.length === 0) {
			results.push({ name, status: "unchanged", message: "nothing that ships changed" });
			continue;
		}
		const fail = (message) => results.push({ name, status: "error", message });
		const what = [
			...touched,
			...(reshaped.length ? [`package.json (${reshaped.join(", ")})`] : []),
		];
		// Merging publishes a new version, so it has to be above all of them, not just above main's.
		const highest = (isNew || bumped ? (published ?? []) : [])
			.filter((v) => parseVersion(v))
			.sort(compareVersions)
			.at(-1);
		if (!parseVersion(head.version)) {
			fail(`version "${head.version}" is not x.y.z`);
		} else if (!isNew && !bumped) {
			fail(
				`ships a change but stays at ${head.version}, so merging would publish nothing. ` +
					`Bump ${dir}/package.json. Changed: ${what.join(", ")}`,
			);
		} else if (
			bumped &&
			parseVersion(base.version) &&
			compareVersions(head.version, base.version) < 0
		) {
			fail(`version went down, ${base.version} to ${head.version}`);
		} else if (highest && compareVersions(head.version, highest) <= 0) {
			fail(`${head.version} is not higher than ${highest}, the highest version on npm`);
		} else if (!changelogSection(changelog ?? "", head.version)) {
			fail(`${dir}/CHANGELOG.md has no "## [${head.version}]" section with text in it`);
		} else {
			results.push({
				name,
				status: "ok",
				message: isNew ? `new at ${head.version}` : `${base.version} to ${head.version}`,
			});
		}
	}
	return { ok: results.every((r) => r.status !== "error"), results };
}

/** Adds npm's versions to each package whose version differs from the base's. */
export function withPublished(packages, versionsOf) {
	return packages.map((pkg) => {
		const { base, head } = pkg;
		const set =
			head && !head.private && (base?.version !== head.version || base.name !== head.name);
		return set ? { ...pkg, published: versionsOf(head.name) } : pkg;
	});
}

/** Reads the two sides of a pull request out of git. `git` runs a git command, returns stdout. */
export function collect({ git, baseRef }) {
	const mergeBase = git(["merge-base", baseRef, "HEAD"]).trim();
	const changedFiles = git(["diff", "--name-only", "--no-renames", "-z", mergeBase, "HEAD"])
		.split("\0")
		.filter(Boolean);
	const dirsAt = (ref) =>
		git(["ls-tree", "-r", "--name-only", "-z", ref, "--", PACKAGES_DIR])
			.split("\0")
			.filter((path) => /^packages\/[^/]+\/package\.json$/.test(path))
			.map((path) => path.slice(0, -"/package.json".length));
	const atBase = new Set(dirsAt(mergeBase));
	const atHead = new Set(dirsAt("HEAD"));
	const show = (ref, path) => git(["show", `${ref}:${path}`]);
	const packages = [...new Set([...atBase, ...atHead])].sort().map((dir) => {
		let changelog = "";
		if (atHead.has(dir) && git(["ls-tree", "--name-only", "HEAD", "--", `${dir}/CHANGELOG.md`])) {
			changelog = show("HEAD", `${dir}/CHANGELOG.md`);
		}
		return {
			dir,
			base: atBase.has(dir) ? JSON.parse(show(mergeBase, `${dir}/package.json`)) : null,
			head: atHead.has(dir) ? JSON.parse(show("HEAD", `${dir}/package.json`)) : null,
			changelog,
		};
	});
	return { changedFiles, packages };
}
