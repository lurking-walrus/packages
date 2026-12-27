/**
 * Duplicate mapping keys in pnpm-lock.yaml, the recurring Dependabot corruption:
 * pnpm 10 installs such a file and stricter parsers reject it. Written for the
 * subset of YAML pnpm emits, with no dependency, so it runs before install.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { CliError, type Context } from "./run";

// A key ends at the first colon that whitespace or the end of the line follows.
const KEY =
	/^('[^']*(?:''[^']*)*'|"[^"\\]*(?:\\.[^"\\]*)*"|(?:[^\s'"{}[\]#&*!|>%@`,?-]|[?-]\S)(?:[^:]|:(?!\s|$))*):(?:\s([\s\S]*))?$/;

function unquote(key: string): string {
	if (key.startsWith("'")) return key.slice(1, -1).replaceAll("''", "'");
	if (!key.startsWith('"')) return key;
	try {
		return JSON.parse(key);
	} catch {
		return key.slice(1, -1);
	}
}

/**
 * Keys that appear twice at one level of an inline `{a: 1, b: {c: 2}}` mapping.
 * Null when the mapping does not end on this line, so it cannot be read here.
 */
function flowDuplicates(value: string): string[] | null {
	const found: string[] = [];
	// A list is a null: what it holds are values, not keys.
	const stack: (Set<string> | null)[] = [];
	let token = "";
	let isKey = false;
	for (let i = 0; i < value.length; i++) {
		const c = value[i] as string;
		const string =
			token === ""
				? /^(?:'[^']*(?:''[^']*)*'|"[^"\\]*(?:\\.[^"\\]*)*")/.exec(value.slice(i))?.[0]
				: undefined;
		const keys = stack.at(-1);
		if (string) {
			token = string;
			i += string.length - 1;
		} else if (c === "{" || c === "[") {
			stack.push(c === "{" ? new Set() : null);
			isKey = c === "{";
			token = "";
		} else if (c === "}" || c === "]") {
			stack.pop();
			isKey = false;
			token = "";
			if (!stack.length) return found;
		} else if (c === ",") {
			isKey = Boolean(keys);
			token = "";
		} else if (c === ":" && isKey && keys && (/^['"]/.test(token) || value[i + 1] === " ")) {
			// Elsewhere a colon is part of a value, such as a URL.
			const key = unquote(token.trim());
			if (keys.has(key)) found.push(key);
			keys.add(key);
			isKey = false;
			token = "";
		} else if (c !== " " || token) {
			token += c;
		}
	}
	return null;
}

export interface Duplicate {
	key: string;
	line: number;
}

/** Duplicate keys, and the lines this reader does not understand (it never skips one). */
export function readLockfile(text: string): { duplicates: Duplicate[]; unreadable: number[] } {
	const found: Duplicate[] = [];
	const unreadable: number[] = [];
	let stack: { indent: number; keys: Set<string> }[] = [];
	let blockIndent: number | null = null;
	// The key before this line, which only a value-less key may indent under.
	let parent = { indent: -1, open: true };
	for (const [index, raw] of text.split(/\r?\n/).entries()) {
		let content = raw.trimStart();
		if (!content || content.startsWith("#")) continue;
		let indent = raw.length - content.length;
		if (blockIndent !== null) {
			if (indent > blockIndent) continue;
			blockIndent = null;
		}
		// pnpm 11+ writes two documents in one file.
		if (indent === 0 && (content === "---" || content.startsWith("--- "))) {
			stack = [];
			parent = { indent: -1, open: true };
			continue;
		}
		let item = false;
		const marked = /^[-:] /.test(content);
		// "- " is a sequence item and ": " the value of a "? " key: a new mapping each.
		while (/^[-:] /.test(content)) {
			item ||= content.startsWith("-");
			stack = stack.filter((frame) => frame.indent <= indent);
			indent += 2;
			content = content.slice(2).trimStart();
		}
		// YAML writes a very long key as "? key", with its value on the next line.
		const long = /^\? (.+)$/.exec(content)?.[1];
		const match = KEY.exec(long ? `${long}:` : content);
		if (!match) {
			if (!item || /^[|>&*!{]/.test(content)) unreadable.push(index + 1);
			continue;
		}
		while (stack.length && (stack[stack.length - 1]?.indent ?? 0) > indent) stack.pop();
		let frame = stack[stack.length - 1];
		if (!frame || frame.indent < indent) {
			const nested = parent.open && indent > parent.indent;
			if (!nested && !marked) unreadable.push(index + 1);
			frame = { indent, keys: new Set() };
			stack.push(frame);
		}
		const key = unquote(match[1] as string);
		if (frame.keys.has(key)) found.push({ key, line: index + 1 });
		frame.keys.add(key);
		const value = match[2]?.trim() ?? "";
		parent = { indent, open: !value };
		if (/^[|>](?:\d?[+-]?|[+-]\d)$/.test(value)) blockIndent = indent;
		if (value.startsWith("{")) {
			const inline = flowDuplicates(value);
			if (!inline) unreadable.push(index + 1);
			for (const k of inline ?? []) found.push({ key: k, line: index + 1 });
		}
	}
	return { duplicates: found, unreadable };
}

export function duplicateKeys(text: string): Duplicate[] {
	return readLockfile(text).duplicates;
}

export function lockfileCheck(context: Context, file = context.config.lockfile): void {
	const full = path.resolve(context.root, file);
	if (!existsSync(full)) throw new CliError(`${file} not found`);
	const text = readFileSync(full, "utf8");
	if (!/^lockfileVersion:/m.test(text)) throw new CliError(`${file} is not a pnpm lockfile`);
	const { duplicates, unreadable } = readLockfile(text);
	const problems = [
		...duplicates.map((d) => `duplicate key in ${file}:${d.line}: '${d.key}'`),
		...unreadable.map((line) => `cannot read ${file}:${line} (a conflict marker or damaged line?)`),
	];
	if (problems.length) throw new CliError(problems.slice(0, 20).join("\n"));
	context.log(`✓ ${file}: no duplicate keys`);
}
