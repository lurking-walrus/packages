/**
 * What an app installs and deploys is fixed by its repository and lockfile, never by what was
 * published last.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const EXACT = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;
const SECTIONS = ["dependencies", "devDependencies", "optionalDependencies"] as const;
const OPEN_NEXT = "@opennextjs/aws";

type Manifest = Partial<Record<(typeof SECTIONS)[number], Record<string, unknown>>> & {
	scripts?: Record<string, string>;
};

export function pinningProblems(root: string): string[] {
	const read = (file: string) => {
		const full = path.join(root, file);
		return existsSync(full) ? readFileSync(full, "utf8") : "";
	};
	const manifest = (dir: string): Manifest =>
		JSON.parse(read(path.join(dir, "package.json")) || "{}");
	const problems: string[] = [];

	const workspace = workspaceDirs(root, read("pnpm-workspace.yaml"));
	problems.push(...workspace.problems);
	for (const dir of new Set(["", ...workspace.dirs])) {
		const pkg = manifest(dir);
		const file = path.posix.join(dir, "package.json");
		for (const section of SECTIONS) {
			for (const [name, spec] of Object.entries(pkg[section] ?? {})) {
				if (name.startsWith("@kornorg/") && !(typeof spec === "string" && EXACT.test(spec))) {
					problems.push(
						`${file}: pin ${name} in ${section} to one exact version, not ${JSON.stringify(spec)}`,
					);
				}
			}
		}
	}

	problems.push(...openNextProblems(root, manifest(""), read));
	return problems;
}

/** For an app that builds with OpenNext: the deploy runs the copy in the lockfile. */
function openNextProblems(root: string, pkg: Manifest, read: (file: string) => string): string[] {
	const list = (dir: string, pattern: RegExp) =>
		existsSync(path.join(root, dir))
			? readdirSync(path.join(root, dir))
					.filter((name) => pattern.test(name))
					.map((name) => `${dir}/${name}`)
			: [];
	const sst = read("sst.config.ts");
	const shell = list("scripts", /deploy.*\.sh$/);
	const deployFiles = [...shell, ...list(".github/workflows", /deploy.*\.ya?ml$/)];
	const runsInShell = shell.some((file) => /^[ \t]*pnpm exec open-next build\b/m.test(read(file)));
	const declared = pkg.devDependencies?.[OPEN_NEXT] ?? pkg.dependencies?.[OPEN_NEXT];
	if (declared === undefined && !runsInShell && !sst.includes("sst.aws.Nextjs")) return [];

	const problems: string[] = [];
	const pin = pkg.devDependencies?.[OPEN_NEXT];
	if (!(typeof pin === "string" && EXACT.test(pin))) {
		problems.push(
			`package.json: pin ${OPEN_NEXT} in devDependencies to one exact version, not ${JSON.stringify(pin) ?? "nothing"}`,
		);
	}
	const script = /\bbuildCommand:\s*["']pnpm run ([\w:.-]+)["']/.exec(sst)?.[1];
	const runsInSst = script !== undefined && pkg.scripts?.[script] === "open-next build";
	if (!runsInSst && !runsInShell) {
		problems.push(
			'the deploy does not run the installed OpenNext: use buildCommand "pnpm run build:open-next" (script "open-next build") in sst.config.ts, or "pnpm exec open-next build" in scripts/deploy*.sh',
		);
	}
	if (sst.includes("openNextVersion")) {
		problems.push("sst.config.ts: remove openNextVersion, which makes SST download OpenNext");
	}
	for (const file of deployFiles) {
		const text = read(file);
		if (text.includes("@latest")) problems.push(`${file}: names @latest`);
		if (/^[ \t]*(-[ \t]+)?(run:[ \t]*)?npx .*open-?next/m.test(text)) {
			problems.push(`${file}: runs OpenNext with npx`);
		}
	}
	return problems;
}

/** The `packages:` list of pnpm-workspace.yaml: folders, and `folder/*` patterns. */
function workspaceDirs(root: string, yaml: string): { dirs: string[]; problems: string[] } {
	const dirs: string[] = [];
	const problems: string[] = [];
	const lines = yaml.split(/\r?\n/);
	const start = lines.findIndex((line) => /^packages:/.test(line));
	if (start < 0) return { dirs, problems };
	const items: string[] = [];
	const flow = /^packages:\s*\[(.*)\]/.exec(lines[start] as string)?.[1];
	if (flow !== undefined) items.push(...flow.split(","));
	else {
		for (const line of lines.slice(start + 1)) {
			if (/^\s*(#.*)?$/.test(line)) continue;
			const item = /^\s*-\s+([^#]+)/.exec(line)?.[1];
			if (item === undefined) break;
			items.push(item);
		}
	}
	for (const raw of items) {
		const item = raw.trim().replace(/^["']|["']$/g, "");
		if (!item || item.startsWith("!")) continue;
		const parent = /^(.*?)\/\*\*?$/.exec(item)?.[1];
		if (parent !== undefined && !parent.includes("*")) {
			const full = path.join(root, parent);
			if (!existsSync(full)) continue;
			for (const entry of readdirSync(full, { withFileTypes: true })) {
				if (entry.isDirectory()) dirs.push(`${parent}/${entry.name}`);
			}
		} else if (item.includes("*")) {
			problems.push(`pnpm-workspace.yaml: cannot check the packages of pattern "${item}"`);
		} else {
			dirs.push(path.posix.normalize(item));
		}
	}
	return { dirs, problems };
}
