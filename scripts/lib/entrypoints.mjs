// What tsdown builds, what package.json exports and what npm packs must agree.
// A built file with no export cannot be imported once published.
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { exec } from "./release.mjs";

const targets = (value) =>
	typeof value === "string" ? [value] : Object.values(value ?? {}).flatMap(targets);

/** `entries` is tsdown's `entry`, `packed` the paths in the tarball without "package/". */
export function entrypointProblems(entries, manifest, packed) {
	if (!entries || typeof entries !== "object" || Array.isArray(entries)) {
		return ["tsdown.config.mts needs `entry` as an object of name: source"];
	}
	const problems = [];
	const exported = Object.values(manifest.exports ?? {});
	const bins = targets(manifest.bin);
	for (const name of Object.keys(entries)) {
		const file = `./dist/${name}.mjs`;
		if (bins.includes(file)) continue;
		const matches = exported.filter((value) => value?.import === file);
		if (!matches.length) {
			problems.push(`tsdown entry "${name}" has no export or bin for ${file}`);
		} else if (!matches.some((value) => value.types === `./dist/${name}.d.ts`)) {
			problems.push(`the export of tsdown entry "${name}" needs types "./dist/${name}.d.ts"`);
		}
	}
	for (const target of new Set([...targets(manifest.exports), ...bins])) {
		if (!packed.has(target.replace(/^\.\//, ""))) {
			problems.push(`package.json names ${target}, which the tarball does not contain`);
		}
	}
	return problems;
}

/** The same for one package and its packed tarball. */
export async function packedEntrypointProblems(root, { dir, manifest }, tarball) {
	const config = resolve(root, join(dir, "tsdown.config.mts"));
	if (!existsSync(config)) return [];
	const listed = exec("tar", ["-tzf", tarball]);
	if (listed.code !== 0) return [`could not list ${tarball}: ${listed.stderr}`];
	const packed = new Set(listed.stdout.split("\n").map((line) => line.replace(/^package\//, "")));
	const { default: options } = await import(pathToFileURL(config).href);
	return entrypointProblems(options?.entry, manifest, packed);
}
