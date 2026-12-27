// What every package here has in common, checked so a new one cannot drift.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join, resolve, sep } from "node:path";
import { changelogSection, parseVersion, REPOSITORY } from "./packages.mjs";

export function manifestProblems(root, { dir, manifest }) {
	const problems = [];
	const need = (ok, message) => {
		if (!ok) problems.push(`${dir}: ${message}`);
	};
	need(manifest.name === `@kornorg/${basename(dir)}`, `name must be @kornorg/${basename(dir)}`);
	need(parseVersion(manifest.version), "version must be x.y.z");
	need(manifest.license === "Apache-2.0", 'license must be "Apache-2.0"');
	need(manifest.type === "module", 'type must be "module"');
	need(manifest.engines?.node === ">=24", 'engines.node must be ">=24"');
	need(manifest.publishConfig?.access === "public", 'publishConfig.access must be "public"');
	// npm refuses provenance when this does not name the repository that built the tarball.
	need(
		manifest.repository?.url === `git+https://github.com/${REPOSITORY}.git` &&
			manifest.repository?.directory === dir,
		`repository must be { type: "git", url: "git+https://github.com/${REPOSITORY}.git", directory: "${dir}" }`,
	);
	need(manifest.files?.includes("dist"), 'files must include "dist"');
	need(manifest.exports?.["./testing"], 'exports must have a "./testing" entry');
	// Config loaders (drizzle-kit, tsx in a CommonJS app) `require` an export, which `import`
	// alone does not answer. `default` comes last, or it would shadow the conditions after it.
	for (const [key, value] of Object.entries(manifest.exports ?? {})) {
		if (typeof value !== "object" || !value.import) continue;
		need(
			value.default === value.import && Object.keys(value).at(-1) === "default",
			`exports["${key}"] must end with "default", the same file as "import"`,
		);
	}
	for (const script of ["build", "test", "typecheck"]) {
		need(manifest.scripts?.[script], `needs a "${script}" script`);
	}
	const packageRoot = resolve(root, dir);
	need(existsSync(join(packageRoot, "README.md")), "needs a README.md");
	// The root `pnpm test` finds a package by this file; without it the tests never run in CI.
	need(
		["vitest.config.ts", "vitest.config.mts"].some((f) => existsSync(join(packageRoot, f))),
		"needs a vitest.config.ts",
	);
	const changelog = join(packageRoot, "CHANGELOG.md");
	need(
		existsSync(changelog) && changelogSection(readFileSync(changelog, "utf8"), manifest.version),
		`CHANGELOG.md needs a "## [${manifest.version}]" section`,
	);
	// Self-contained build settings: a change outside the folder must not change what ships,
	// or the version guard would miss it.
	for (const file of existsSync(packageRoot) ? readdirSync(packageRoot) : []) {
		if (!/^tsconfig.*\.json$/.test(file)) continue;
		const match = /"extends"\s*:\s*"([^"]+)"/.exec(readFileSync(join(packageRoot, file), "utf8"));
		if (match && !resolve(packageRoot, match[1]).startsWith(packageRoot + sep)) {
			problems.push(`${dir}: ${file} must not extend anything outside the package folder`);
		}
	}
	return problems;
}

/** Export paths that are not JavaScript, which are-the-types-wrong cannot type. */
export function untypedEntrypoints(manifest) {
	return Object.entries(manifest.exports ?? {})
		.filter(
			([key, value]) =>
				key !== "./package.json" && /\.(css|json|sql|md)"/.test(`${JSON.stringify(value)}`),
		)
		.map(([key]) => key);
}
