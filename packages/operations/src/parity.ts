import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import type { OperationContext } from "./define";
import { type OperationRegistry, toolName } from "./registry";

/**
 * The two parity checks an app runs in its own tests: every operation has a CLI command, and
 * nothing a person can call writes to the database outside an operation. Each returns one line
 * per problem, so `expect(…).toEqual([])` shows all of them.
 */

/** An exemption without a real reason is a to-do nobody can review. */
const REASON_LENGTH = 20;

export type CliParityOptions = {
	/** The CLI's tool names, such as `me_set_name`. See `goToolNames`. */
	tools: Iterable<string>;
	/** Operations that are meant to have no command: name to reason. */
	exempt?: Record<string, string>;
};

/** Every operation is a CLI command (and so an agent tool), or says why not. */
export function cliParityProblems<Context extends OperationContext>(
	registry: OperationRegistry<Context>,
	{ tools, exempt = {} }: CliParityOptions,
): string[] {
	const problems: string[] = [];
	const has = new Set(tools);
	for (const { name } of registry.operations) {
		const tool = toolName(name);
		const reason = exempt[name];
		if (has.has(tool)) {
			if (reason !== undefined)
				problems.push(`${name}: has a command, so remove it from the exemptions`);
		} else if (reason === undefined) {
			problems.push(`${name}: no CLI command with the tool "${tool}"`);
		}
	}
	for (const [name, reason] of Object.entries(exempt)) {
		if (!registry.get(name)) problems.push(`${name}: exempt, but no operation has this name`);
		else if (reason.trim().length < REASON_LENGTH) problems.push(`${name}: say why it is exempt`);
	}
	return problems;
}

/**
 * The tool names in the Go source of a CLI whose operations are written as literals with a
 * `Tool: "…"` field, as cli-kit's are. Lines commented out with `//` don't count.
 */
export function goToolNames(source: string): string[] {
	const code = source.replace(/^\s*\/\/.*$/gm, "");
	return [...code.matchAll(/(?:^|[{,])[ \t]*Tool:[ \t]*"([^"]+)"/gm)].map((match) => match[1]!);
}

export type BypassOptions = {
	/** The app's folder, usually `process.cwd()`. */
	root: string;
	/** Folders with the app's code, from `root`. */
	sources?: string[];
	/** Import prefixes and the folders they stand for. */
	aliases?: Record<string, string>;
	/** Files that may write without an operation: path from `root` to reason. */
	exempt?: Record<string, string>;
	/** More than Drizzle's own calls that write, such as `/\bbilling\.create/`. */
	writes?: RegExp[];
};

const DRIZZLE_WRITE =
	/(?:\b(?:db|tx|trx)|\bgetDb\(\))\s*\.\s*(?:insert|update|delete|batch|transaction|execute)\s*\(/;
/** A file that defines operations: `defineOperation(`, `defineTeamOperation(` and so on. */
const DEFINES = /\bdefine\w*Operation\s*(?:<[^()]*>)?\(/;
const DEFINED_NAME =
	/\bdefine\w*Operation\s*(?:<[^()]*>)?\(\s*\{[^{}]*?\bname:\s*["'`]([^"'`]+)["'`]/g;
const CODE = /\.(?:[cm]?[jt]sx?)$/;
const ASSET = /\.(?:css|scss|svg|png|jpe?g|gif|webp|ico|json|md|sql|txt|wasm)(?:\?.*)?$/;
const TEST = /(?:^|\/)__(?:tests|mocks)__\/|\.(?:test|spec)\.[cm]?[jt]sx?$/;
// Two patterns for a route, not one with a wildcard between: that one backtracks.
const APP_DIR = /(?:^|\/)app\//;
const ROUTE_FILE = /(?:^|\/)route\.[cm]?[jt]sx?$/;
const PAGES_API = /(?:^|\/)pages\/api\//;
const isRoute = (path: string) =>
	(APP_DIR.test(path) && ROUTE_FILE.test(path)) || PAGES_API.test(path);
const SERVER_ACTION = /^[ \t]*(["'])use server\1;?[ \t]*(?:\/\/.*)?\r?$/m;

/** Without the comments that start a line, so commented-out code doesn't count. */
const codeOf = (file: string) =>
	readFileSync(file, "utf8")
		.replace(/^[ \t]*\/\*[\s\S]*?\*\//gm, "")
		.replace(/^[ \t]*\/\/.*$/gm, "")
		// After a name in a multi-line import, where a quote would hide the import.
		.replace(/([{,][ \t]*)\/\/.*$/gm, "$1");

function importsOf(code: string): string[] {
	const patterns = [
		// `import type` is left out: a type can't write.
		/^[ \t]*(?:import|export)(?!\s+type\s)\s*(?:[^"';=()]*?\bfrom\s*)?["']([^"']+)["']/gm,
		/\b(?:import|require)\(\s*["']([^"']+)["']/g,
	];
	return patterns.flatMap((p) => [...code.matchAll(p)].map((match) => match[1]!));
}

function filesIn(dir: string): string[] {
	if (!existsSync(dir)) return [];
	return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		if (entry.name === "node_modules" || entry.name.startsWith(".")) return [];
		const path = join(dir, entry.name);
		return entry.isDirectory() ? filesIn(path) : CODE.test(entry.name) ? [path] : [];
	});
}

const isFile = (path: string) => existsSync(path) && statSync(path).isFile();

/** The file a specifier names in the app, null for a package or an asset. */
function resolveLocal(
	from: string,
	specifier: string,
	root: string,
	aliases: Record<string, string>,
): string | null | undefined {
	const alias = Object.keys(aliases).find((prefix) => specifier.startsWith(prefix));
	const base = alias
		? join(root, aliases[alias]!, specifier.slice(alias.length))
		: specifier.startsWith(".")
			? resolve(dirname(from), specifier)
			: null;
	if (!base) return null;
	// `./x.js` is how an ES module names `./x.ts`.
	const stem = base.replace(/\.[cm]?jsx?$/, "");
	const found = [
		base,
		...[".ts", ".tsx", ".js", ".jsx", ".mts", ".mjs"].flatMap((extension) => [
			`${base}${extension}`,
			`${stem}${extension}`,
			join(base, `index${extension}`),
		]),
	].find((path) => CODE.test(path) && isFile(path));
	if (found) return found;
	return ASSET.test(specifier) ? null : undefined;
}

/**
 * Nothing a person can call writes outside the registry (ADR-0033 of typescript-template).
 *
 * It starts at every route handler and server action and follows their imports. It stops at a
 * file that defines operations, because the work in there is behind the checks, and at an
 * exempt file. Any other file on the way that writes to the database is a problem. It also
 * reports an operation that is defined but not in the registry, which the API, the CLI and the
 * tests would never see.
 *
 * It reads source text, so it is a net and not a proof. It doesn't follow packages (name their
 * writing calls in `writes`), a database client under another name, or a plain function that
 * writes and is exported from a file that also defines operations.
 */
export function registryBypassProblems<Context extends OperationContext>(
	registry: OperationRegistry<Context>,
	options: BypassOptions,
): string[] {
	const root = resolve(options.root);
	const { sources = ["src"], aliases = { "@/": "src/" }, exempt = {} } = options;
	// A global flag would make `test` remember where it was, and skip the next file.
	const writes = [DRIZZLE_WRITE, ...(options.writes ?? [])].map(
		(pattern) => new RegExp(pattern.source, pattern.flags.replace(/[gy]/g, "")),
	);
	const nameOf = (file: string) => relative(root, file).split(sep).join("/");
	const problems: string[] = [];

	const files = sources
		.flatMap((source) => filesIn(join(root, source)))
		.filter((file) => !TEST.test(nameOf(file)));
	const entries: string[] = [];
	for (const file of files) {
		const code = codeOf(file);
		if (isRoute(nameOf(file)) || SERVER_ACTION.test(code)) entries.push(file);
		for (const match of code.matchAll(DEFINED_NAME)) {
			if (!registry.get(match[1]!)) {
				problems.push(`${nameOf(file)}: the operation "${match[1]}" isn't in the registry`);
			}
		}
	}
	if (entries.length === 0) {
		problems.push(
			`no route handler or server action found in ${sources.join(", ")}: check root and sources`,
		);
	}

	const used = new Set<string>();
	const reported = new Set<string>();
	for (const entry of entries) {
		const seen = new Set<string>();
		const queue: string[][] = [[entry]];
		for (let path = queue.shift(); path; path = queue.shift()) {
			const file = path.at(-1)!;
			if (seen.has(file)) continue;
			seen.add(file);
			const name = nameOf(file);
			if (Object.hasOwn(exempt, name)) {
				used.add(name);
				continue;
			}
			const code = codeOf(file);
			// An entry point is checked even if it defines operations itself.
			if (file !== entry && DEFINES.test(code)) continue;
			if (!reported.has(name) && writes.some((pattern) => pattern.test(code))) {
				reported.add(name);
				const via = path.length > 1 ? ` (reached from ${path.map(nameOf).join(" > ")})` : "";
				problems.push(`${name}: writes outside the registry${via}`);
			}
			for (const specifier of importsOf(code)) {
				const next = resolveLocal(file, specifier, root, aliases);
				if (next) queue.push([...path, next]);
				else if (next === undefined && !reported.has(`${name} ${specifier}`)) {
					reported.add(`${name} ${specifier}`);
					problems.push(`${name}: can't find "${specifier}", so it isn't checked`);
				}
			}
		}
	}

	for (const [name, reason] of Object.entries(exempt)) {
		if (!used.has(name)) problems.push(`${name}: exempt, but no route or action reaches it`);
		else if (reason.trim().length < REASON_LENGTH) problems.push(`${name}: say why it is exempt`);
	}
	return problems;
}
