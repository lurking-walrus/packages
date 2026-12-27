/**
 * `doctor --drift`: which template files this app has changed, and which are an
 * older template version it has not picked up.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { blobId } from "./blob";
import { makeRedactor } from "./redact";
import { CliError, type Context, capture } from "./run";

export const TEMPLATE_URL = "https://github.com/lurking-walrus/typescript-template.git";

export const DEFAULT_PATHS = [
	"scripts",
	".github",
	"infra",
	"biome.json",
	"tsconfig.json",
	"drizzle.config.ts",
	"next.config.ts",
	"playwright.config.ts",
	"vitest.config.ts",
	"src/db/driver.ts",
	"src/db/index.ts",
];

export interface Drift {
	current: string[];
	behind: string[];
	changed: string[];
	missing: string[];
}

export function drift(context: Context, template: string, paths = DEFAULT_PATHS): Drift {
	let directory = template;
	let scratch: string | undefined;
	if (!existsSync(template)) {
		scratch = mkdtempSync(path.join(tmpdir(), "app-tools-drift-"));
		directory = path.join(scratch, "template");
		const cloned = capture("git", ["clone", "--quiet", "--", template, directory]);
		if (!cloned.ok) {
			rmSync(scratch, { recursive: true, force: true });
			throw new CliError(
				`Could not clone the template: ${makeRedactor(undefined)(cloned.stderr.trim())}`,
			);
		}
	}
	try {
		const git = (args: string[]) => {
			const result = capture("git", ["-C", directory, "-c", "core.quotePath=false", ...args]);
			if (!result.ok) throw new CliError(`git failed in the template: ${result.stderr.trim()}`);
			return result.stdout.split("\n").filter(Boolean);
		};
		const head = new Map<string, string>();
		for (const line of git(["ls-tree", "-r", "HEAD", "--", ...paths])) {
			const [meta = "", file = ""] = line.split("\t");
			head.set(file, meta.split(" ")[2] ?? "");
		}
		const history = new Map<string, Set<string>>();
		for (const line of git(["log", "--format=", "--raw", "--no-abbrev", "--no-renames"])) {
			const [meta = "", file = ""] = line.split("\t");
			if (!head.has(file)) continue;
			const ids = history.get(file) ?? new Set<string>();
			for (const id of meta.split(" ").slice(2, 4)) ids.add(id);
			history.set(file, ids);
		}
		const result: Drift = { current: [], behind: [], changed: [], missing: [] };
		for (const [file, id] of head) {
			const mine = path.join(context.root, file);
			if (!existsSync(mine)) result.missing.push(file);
			else {
				const own = blobId(readFileSync(mine));
				if (own === id) result.current.push(file);
				else if (history.get(file)?.has(own)) result.behind.push(file);
				else result.changed.push(file);
			}
		}
		return result;
	} finally {
		if (scratch) rmSync(scratch, { recursive: true, force: true });
	}
}

export function printDrift(context: Context, result: Drift): void {
	const show = (title: string, files: string[]) => {
		if (!files.length) return;
		context.log(`${title} (${files.length})`);
		for (const file of files.sort()) context.log(`  ${file}`);
	};
	show("Behind the template (an older template version, safe to update)", result.behind);
	show("Changed by this app", result.changed);
	show("In the template, not in this app", result.missing);
	context.log(`${result.current.length} file(s) match the template.`);
}
