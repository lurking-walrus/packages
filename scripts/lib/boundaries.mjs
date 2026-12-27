// A package is a library: it may reach its own files and what it declares, never an app's
// code or a sibling's insides.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { isBuiltin } from "node:module";
import { dirname, join, relative, resolve, sep } from "node:path";
import { parseSync } from "oxc-parser";
import { listPackages, readJson } from "./packages.mjs";

const SOURCE = /\.[cm]?[jt]sx?$/;
const SKIP = new Set(["node_modules", "dist", "coverage"]);
const FIXTURE = /(^|\/)(test-fixtures|__tests__|__fixtures__)\//;
const DEV_ONLY =
	/(\.test\.[cm]?[jt]sx?$)|(\.config\.[cm]?[jt]s$)|((^|\/)(test-fixtures|__tests__|__fixtures__)\/)/;

function sourceFiles(dir) {
	return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		if (SKIP.has(entry.name)) return [];
		const path = join(dir, entry.name);
		if (entry.isDirectory()) return sourceFiles(path);
		return SOURCE.test(entry.name) ? [path] : [];
	});
}

/** Every module a file names: imports, re-exports, `import()`, `require()`, `import("x")` types. */
export function specifiers(filename, code) {
	const { program, errors } = parseSync(filename, code);
	if (errors.some((e) => e.severity === "Error")) throw new Error(`${filename} does not parse`);
	const found = [];
	const text = (node) => {
		if (typeof node?.value === "string") return node.value;
		if (node?.type === "TemplateLiteral" && node.expressions.length === 0) {
			return node.quasis[0].value.cooked;
		}
		return null;
	};
	const visit = (node) => {
		if (!node || typeof node !== "object") return;
		if (Array.isArray(node)) {
			for (const child of node) visit(child);
			return;
		}
		let source;
		if (
			/^(ImportDeclaration|ExportNamedDeclaration|ExportAllDeclaration|ImportExpression)$/.test(
				node.type,
			)
		) {
			source = node.source;
		} else if (node.type === "TSImportType") {
			source = node.source ?? node.argument?.literal ?? node.argument;
		} else if (node.type === "CallExpression" && node.callee?.name === "require") {
			source = node.arguments[0];
		}
		const value = text(source);
		if (value !== null) found.push(value);
		for (const key of Object.keys(node)) if (key !== "parent") visit(node[key]);
	};
	visit(program);
	return found;
}

const packageName = (specifier) =>
	specifier
		.split("/")
		.slice(0, specifier.startsWith("@") ? 2 : 1)
		.join("/");

export function checkBoundaries(root) {
	const problems = [];
	const rootDev = existsSync(join(root, "package.json"))
		? Object.keys(readJson(join(root, "package.json")).devDependencies ?? {})
		: [];
	for (const { dir, manifest } of listPackages(root)) {
		const packageRoot = resolve(root, dir);
		const shipped = new Set(
			Object.keys({
				...manifest.dependencies,
				...manifest.peerDependencies,
				...manifest.optionalDependencies,
			}),
		);
		const dev = new Set([...shipped, ...Object.keys(manifest.devDependencies ?? {}), ...rootDev]);
		for (const [name, range] of Object.entries({
			...manifest.dependencies,
			...manifest.devDependencies,
		})) {
			if (/^(file:|link:|git|https?:|\.|\/)/.test(range)) {
				problems.push(
					`${dir}/package.json: "${name}" must come from npm or the workspace, not "${range}"`,
				);
			}
		}
		for (const file of sourceFiles(packageRoot)) {
			const path = relative(packageRoot, file).split(sep).join("/");
			const devOnly = DEV_ONLY.test(path);
			for (const spec of specifiers(file, readFileSync(file, "utf8"))) {
				const bad = (why) => problems.push(`${dir}/${path}: import "${spec}" ${why}`);
				if (spec.startsWith(".")) {
					const target = resolve(dirname(file), spec);
					if (target !== packageRoot && !target.startsWith(packageRoot + sep)) {
						bad("leaves the package folder");
					}
				} else if (spec.startsWith("/") || spec.startsWith("file:")) {
					bad("is an absolute path");
				} else if (spec.startsWith("~/") || spec.startsWith("@/")) {
					// A fixture that stands in for an app may use the app's alias.
					if (!FIXTURE.test(path)) bad("is an app's path alias");
				} else if (spec.startsWith("#")) {
					if (!manifest.imports) bad("has no `imports` entry in package.json");
				} else if (!isBuiltin(spec) && !spec.startsWith("virtual:")) {
					const name = packageName(spec);
					if (name === manifest.name) continue;
					if (/^@kornorg\/[^/]+\/(src|dist)\//.test(spec)) bad("reaches inside another package");
					else if (!(devOnly ? dev : shipped).has(name)) {
						bad(
							`is not declared in ${devOnly ? "package.json" : "dependencies or peerDependencies"}`,
						);
					}
				}
			}
		}
	}
	return problems;
}
