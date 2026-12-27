// What the release, the version guard and the checks all need to know about a package.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const PACKAGES_DIR = "packages";
export const REPOSITORY = "lurking-walrus/packages";

export function readJson(path) {
	return JSON.parse(readFileSync(path, "utf8"));
}

/** Every `packages/<dir>` that has a package.json, private ones included. */
export function listPackages(root) {
	const base = join(root, PACKAGES_DIR);
	if (!existsSync(base)) return [];
	return readdirSync(base, { withFileTypes: true })
		.filter((e) => e.isDirectory() && existsSync(join(base, e.name, "package.json")))
		.map((e) => ({
			dir: `${PACKAGES_DIR}/${e.name}`,
			manifest: readJson(join(base, e.name, "package.json")),
		}))
		.sort((a, b) => a.dir.localeCompare(b.dir));
}

/** Names of the other workspace packages an install of `pkg` pulls in. */
export function workspaceDependencies(pkg, all) {
	const names = new Set(all.map((p) => p.manifest.name));
	const { dependencies, peerDependencies, optionalDependencies } = pkg.manifest;
	return Object.keys({ ...dependencies, ...peerDependencies, ...optionalDependencies }).filter(
		(name) => names.has(name) && name !== pkg.manifest.name,
	);
}

/** Dependencies before dependents, so a package is never published ahead of what it needs. */
export function inDependencyOrder(all) {
	const byName = new Map(all.map((p) => [p.manifest.name, p]));
	const done = new Set();
	const out = [];
	const visit = (pkg, trail) => {
		const { name } = pkg.manifest;
		if (done.has(name)) return;
		if (trail.has(name)) throw new Error(`dependency cycle: ${[...trail, name].join(" -> ")}`);
		trail.add(name);
		for (const dep of workspaceDependencies(pkg, all)) visit(byName.get(dep), trail);
		trail.delete(name);
		done.add(name);
		out.push(pkg);
	};
	for (const pkg of all) visit(pkg, new Set());
	return out;
}

/** Plain x.y.z only. A pre-release needs its own dist-tag, which this pipeline has not got. */
export function parseVersion(version) {
	const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version ?? "");
	return match ? match.slice(1).map(Number) : null;
}

export function compareVersions(a, b) {
	const x = parseVersion(a);
	const y = parseVersion(b);
	if (!x || !y) throw new Error(`not an x.y.z version: ${x ? b : a}`);
	for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return Math.sign(x[i] - y[i]);
	return 0;
}

/** The text under `## [version]`, up to the next version heading. Empty when there is none. */
export function changelogSection(changelog, version) {
	const lines = changelog.split("\n");
	const start = lines.findIndex((line) => line.startsWith(`## [${version}]`));
	if (start === -1) return "";
	const rest = lines.slice(start + 1);
	const end = rest.findIndex((line) => line.startsWith("## ["));
	return rest
		.slice(0, end === -1 ? rest.length : end)
		.join("\n")
		.trim();
}
