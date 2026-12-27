/** Reading `.env` without a dependency, so it works before `pnpm install`. */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

export function parseEnv(text: string): Record<string, string> {
	const out: Record<string, string> = {};
	for (const line of text.split(/\r?\n/)) {
		const match = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
		if (!match) continue;
		let value = (match[2] ?? "").trim();
		const quoted = value.match(/^(["'])(.*?)\1\s*(?:#.*)?$/);
		if (quoted) value = quoted[2] ?? "";
		else value = value.replace(/\s+#.*$/, "");
		out[match[1] as string] = value;
	}
	return out;
}

export function readEnvFile(root: string, file = ".env"): Record<string, string> {
	const full = path.join(root, file);
	return existsSync(full) ? parseEnv(readFileSync(full, "utf8")) : {};
}

/**
 * Switches that turn a safeguard off or decide an approval. They count only when
 * passed to the run itself: a line left in `.env` would switch it off for good.
 */
const PROCESS_ONLY =
	/^(ALLOW_DESTRUCTIVE_MIGRATIONS|ALLOW_PRODUCTION_DB|DATABASE_SSL_NO_VERIFY|DATABASE_SSL_DISABLE|DB_EXPECTED_HOST|GH_TOKEN|GITHUB_.*)$/;

/**
 * The process environment over `.env`. A value passed explicitly (CI's secret, a
 * one-off production run) is never replaced by the development value in the
 * file. An empty one counts as unset.
 */
export function effectiveEnv(
	root: string,
	env: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
	const out: NodeJS.ProcessEnv = { ...env };
	for (const [key, value] of Object.entries(readEnvFile(root))) {
		if (!out[key] && !PROCESS_ONLY.test(key)) out[key] = value;
	}
	return out;
}
