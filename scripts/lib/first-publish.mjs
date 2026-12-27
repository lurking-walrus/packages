// The owner's one-time steps for a package npm has never seen. A trusted publisher can only
// be attached to a package that exists, so this publishes an empty 0.0.0, attaches the
// publisher, and leaves the first real version to the release workflow (with provenance).
import { REPOSITORY } from "./packages.mjs";
import { publishedVersions } from "./release.mjs";

// `npm trust` needs npm 11.15 or later.
export const NPM = ["-y", "npm@11.21.3"];
export const PLACEHOLDER = "0.0.0";

export function placeholder(manifest) {
	return {
		"package.json": `${JSON.stringify(
			{
				name: manifest.name,
				version: PLACEHOLDER,
				description: `Placeholder. Releases come from https://github.com/${REPOSITORY}.`,
				license: manifest.license,
				repository: manifest.repository,
				publishConfig: { access: "public" },
			},
			null,
			2,
		)}\n`,
		"README.md": `# ${manifest.name}\n\nPlaceholder that reserves the name. Do not install this version.\n`,
	};
}

/** Which packages still need the owner: unknown to npm, or holding only the placeholder. */
export function firstPublishPlan(packages, run) {
	return packages
		.filter((p) => !p.manifest.private)
		.map((p) => ({ ...p, versions: publishedVersions(p.manifest.name, run) }))
		.filter((p) => p.versions === null || p.versions.every((v) => v === PLACEHOLDER))
		.map((p) => ({ ...p, publish: p.versions === null }));
}

export function commandsFor({ manifest, publish }) {
	const { name } = manifest;
	return [
		...(publish ? [{ args: [...NPM, "publish", "--access", "public"], inPlaceholder: true }] : []),
		{
			args: [
				...NPM,
				"trust",
				"github",
				name,
				"--repo",
				REPOSITORY,
				"--file",
				"release.yml",
				"--environment",
				"npm",
				"--allow-publish",
				"--yes",
			],
		},
		// "publish": two-factor required, tokens refused. Trusted publishing is unaffected.
		{ args: [...NPM, "access", "set", "mfa=publish", name] },
	];
}
