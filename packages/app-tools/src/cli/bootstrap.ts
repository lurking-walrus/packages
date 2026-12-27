/** One-shot setup of a fresh clone. Runs before `pnpm install` and is safe to re-run. */
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isLocalUrl } from "../url";
import { effectiveEnv, readEnvFile } from "./env";
import { ensureLocalDatabase, localUrl } from "./postgres";
import { CliError, type Context, have, runHooks } from "./run";

function setValue(file: string, key: string, value: string): void {
	const text = readFileSync(file, "utf8");
	const line = `${key}="${value}"`;
	const pattern = new RegExp(`^${key}=.*$`, "m");
	writeFileSync(
		file,
		pattern.test(text)
			? text.replace(pattern, () => line)
			: `${text.replace(/\n?$/, "\n")}${line}\n`,
	);
}

export function packageScripts(root: string): Record<string, string> {
	try {
		return JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")).scripts ?? {};
	} catch {
		return {};
	}
}

export function bootstrap(context: Context): void {
	const { root, config, log } = context;

	log("Checking tooling");
	const missing = ["node", "pnpm", ...config.tools.required].filter((tool) => !have(tool));
	if (missing.length) {
		throw new CliError(`Install and re-run: ${missing.join(", ")} (pnpm: corepack enable)`);
	}
	for (const tool of config.tools.optional) {
		log(have(tool) ? `  ✓ ${tool} (optional)` : `  – ${tool} (optional, for provisioning)`);
	}

	log("Environment files");
	for (const { from, to, when } of config.env.files) {
		if (when && !existsSync(path.join(root, when))) continue;
		if (existsSync(path.join(root, to))) log(`  ✓ ${to} already exists (left alone)`);
		else if (existsSync(path.join(root, from))) {
			copyFileSync(path.join(root, from), path.join(root, to));
			log(`  ✓ created ${to} from ${from}`);
		}
	}

	const envFile = path.join(root, ".env");
	if (existsSync(envFile)) {
		for (const key of config.env.secrets) {
			if (readEnvFile(root)[key] !== "") continue;
			setValue(envFile, key, randomBytes(32).toString("base64"));
			log(`  ✓ generated ${key}`);
		}
	}

	log("Dependencies");
	if (spawnSync("pnpm", ["install"], { cwd: root, stdio: "inherit" }).status !== 0) {
		throw new CliError("pnpm install failed");
	}

	log("Database");
	const current = effectiveEnv(root, context.env).DATABASE_URL ?? "";
	if (current && !isLocalUrl(current)) {
		log("  ✓ DATABASE_URL is a remote database: skipping local Postgres setup");
	} else {
		const name = ensureLocalDatabase(context);
		const example = readEnvFile(root, config.env.files[0]?.from).DATABASE_URL ?? "";
		const inFile = readEnvFile(root).DATABASE_URL ?? "";
		// Only an unset or untouched example value is replaced, never one someone chose.
		if (existsSync(envFile) && (inFile === "" || inFile === example)) {
			setValue(envFile, "DATABASE_URL", localUrl(context.env, name));
			log("  ✓ pointed DATABASE_URL in .env at it");
		}
	}

	log("Schema");
	if (packageScripts(root)[config.schemaScript]) {
		const result = spawnSync("pnpm", ["run", config.schemaScript], { cwd: root, stdio: "inherit" });
		if (result.status !== 0) throw new CliError(`pnpm ${config.schemaScript} failed`);
	} else {
		log(`  – no "${config.schemaScript}" script, skipped`);
	}

	runHooks(context, "bootstrap");
	log("Done. Start the app with:  pnpm dev");
}
