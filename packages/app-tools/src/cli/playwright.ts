/**
 * `playwright check`: the Playwright container image a workflow pins must be the version of
 * `@playwright/test` the lockfile resolves, or the browsers are missing from the image.
 * No dependency, so it runs before install.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { CliError, type Context } from "./run";

const WORKFLOWS = ".github/workflows";
// Version, then whatever names the image ("-noble", "-jammy-arm64"), then an optional digest.
const IMAGE = /mcr\.microsoft\.com\/playwright:v(\d+\.\d+\.\d+)((?:-[\w.]+)*)(@sha256:[0-9a-f]+)?/g;

/**
 * The versions of `@playwright/test` the importers resolve, read from every YAML document of
 * the lockfile (pnpm 11+ writes two).
 */
export function playwrightVersions(lockfile: string): string[] {
	const found = new Set<string>();
	let importers = false;
	// The line of an `@playwright/test` entry whose version has not been read yet.
	let pending = 0;
	const unread = () => {
		if (pending)
			throw new CliError(`cannot read the version of @playwright/test (line ${pending})`);
	};
	for (const [index, line] of lockfile.split(/\r?\n/).entries()) {
		if (!line.trim()) continue;
		const indent = line.length - line.trimStart().length;
		if (indent <= 6) unread();
		if (indent === 0) {
			importers = line.startsWith("importers:");
		} else if (importers && /^ {6}(['"]?)@playwright\/test\1:/.test(line)) {
			pending = index + 1;
		} else if (pending && indent === 8) {
			// A peer suffix such as "1.2.3(x@1)" is not part of the version.
			const version = /^ {8}version: ['"]?([^'"(\s]+)/.exec(line)?.[1];
			if (!version) continue;
			if (!/^\d+\.\d+\.\d+$/.test(version)) {
				throw new CliError(`@playwright/test ${version}: only a released version has an image`);
			}
			found.add(version);
			pending = 0;
		}
	}
	unread();
	return [...found];
}

interface Workflow {
	file: string;
	/** Split at "\n" only, so a "\r" stays on its line and is written back. */
	lines: string[];
}

/** The literal image tags of a line; one in a comment is not used by anything. */
function images(line: string): RegExpExecArray[] {
	const comment = line.search(/(^|\s)#/);
	return [...line.matchAll(IMAGE)].filter((match) => comment === -1 || match.index < comment);
}

function workflows(root: string): Workflow[] {
	const folder = path.join(root, WORKFLOWS);
	if (!existsSync(folder)) return [];
	return readdirSync(folder)
		.filter((name) => /\.ya?ml$/.test(name))
		.sort()
		.map((name) => ({
			file: `${WORKFLOWS}/${name}`,
			lines: readFileSync(path.join(folder, name), "utf8").split("\n"),
		}))
		.filter(({ lines }) => lines.some((line) => images(line).length));
}

/** Exit code: 0 the images match (or there is nothing to match), 1 they do not. */
export function playwrightCheck(context: Context, { fix = false } = {}): number {
	const found = workflows(context.root);
	if (!found.length) {
		context.log(`✓ no Playwright image in ${WORKFLOWS}`);
		return 0;
	}
	const { lockfile } = context.config;
	const full = path.resolve(context.root, lockfile);
	if (!existsSync(full)) throw new CliError(`${lockfile} not found`);
	const text = readFileSync(full, "utf8");
	if (!/^importers:/m.test(text)) throw new CliError(`${lockfile} is not a pnpm lockfile`);
	const versions = playwrightVersions(text);
	const [required] = versions;
	if (!required) {
		context.log(`✓ no @playwright/test in ${lockfile}: no image to match`);
		return 0;
	}
	if (versions.length > 1) {
		throw new CliError(
			`${lockfile} resolves @playwright/test ${versions.join(" and ")}: use one version`,
		);
	}

	let wrong = 0;
	let fixable = 0;
	for (const { file, lines } of found) {
		let changed = false;
		for (const [index, line] of lines.entries()) {
			const at = `${file}:${index + 1}`;
			// From the right, so an earlier match keeps its position.
			for (const match of images(line).reverse()) {
				const [image, version, suffix = "", digest] = match;
				if (version === required) {
					if (digest) context.log(`! ${at}: pinned by digest, only its tag was checked`);
					continue;
				}
				const change = `Playwright image v${version}${suffix}, required v${required}${suffix}`;
				if (digest) {
					wrong++;
					context.error(
						`✗ ${at}: ${change}. Pinned by digest: change the tag and the digest by hand`,
					);
				} else if (fix) {
					const current = lines[index] as string;
					lines[index] =
						current.slice(0, match.index) +
						image.replace(`:v${version}`, `:v${required}`) +
						current.slice(match.index + image.length);
					changed = true;
					context.log(`✓ fixed ${at}: ${change}`);
				} else {
					wrong++;
					fixable++;
					context.error(`✗ ${at}: ${change}`);
				}
			}
		}
		if (changed) writeFileSync(path.join(context.root, file), lines.join("\n"));
	}
	if (fixable) context.error("Run: node scripts/app.mjs playwright check --fix");
	if (wrong) return 1;
	context.log(`✓ Playwright images match @playwright/test ${required}`);
	return 0;
}
