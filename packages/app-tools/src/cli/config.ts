/** `app.config.json`: every setting is optional. JSON, so it can be read before install. */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

export const CONFIG_FILE = "app.config.json";

export type HookName = "bootstrap" | "preflight" | "beforeDeploy" | "afterDeploy" | "check";

export interface AppConfig {
	database: {
		schema: string;
		migrations: string;
		/** Local development database. Default `<package name>_dev`. */
		name?: string;
		/** When set, `db deploy` refuses any other host. Full host or Neon endpoint id. */
		expectedHosts: string[];
		/** Development commands refuse these (production), unless ALLOW_PRODUCTION_DB=1. */
		protectedHosts: string[];
		/** Extra environment variables that make `db deploy` run, besides FORCE_DB_MIGRATIONS=1. */
		deployWhenEnv: string[];
		destructiveLabel: string;
	};
	env: {
		/** Files bootstrap creates when missing. `when` is a file that must exist. */
		files: { from: string; to: string; when?: string }[];
		/** Keys bootstrap fills with 32 random bytes when empty. */
		secrets: string[];
	};
	tools: { required: string[]; optional: string[] };
	/** Package script bootstrap runs to create the schema. */
	schemaScript: string;
	lockfile: string;
	/** Shell commands run at the end of the named command. */
	hooks: Partial<Record<HookName, string[]>>;
}

export const DEFAULTS: AppConfig = {
	database: {
		schema: "src/db/schema.ts",
		migrations: "drizzle",
		expectedHosts: [],
		protectedHosts: [],
		deployWhenEnv: [],
		destructiveLabel: "destructive-migration",
	},
	env: {
		files: [
			{ from: ".env.example", to: ".env" },
			{ from: "mobile/.env.example", to: "mobile/.env", when: "mobile/package.json" },
		],
		secrets: ["BETTER_AUTH_SECRET"],
	},
	tools: { required: [], optional: ["neonctl", "gcloud", "gh", "stripe"] },
	schemaScript: "db:migrate",
	lockfile: "pnpm-lock.yaml",
	hooks: {},
};

export function loadConfig(root: string): AppConfig {
	const file = path.join(root, CONFIG_FILE);
	if (!existsSync(file)) return structuredClone(DEFAULTS);
	let raw: Record<string, unknown>;
	try {
		raw = JSON.parse(readFileSync(file, "utf8"));
	} catch (error) {
		throw new Error(`${CONFIG_FILE} is not valid JSON: ${(error as Error).message}`);
	}
	const out = structuredClone(DEFAULTS) as unknown as Record<string, unknown>;
	for (const [key, value] of Object.entries(raw)) {
		if (key === "$schema") continue;
		// A misspelt key would silently drop a safeguard such as protectedHosts.
		if (!(key in out)) throw new Error(`${CONFIG_FILE}: unknown setting "${key}"`);
		const base = out[key];
		if (value && typeof value === "object" && !Array.isArray(value)) {
			for (const inner of Object.keys(value)) {
				const known = key === "hooks" || inner in (base as object) || inner === "name";
				if (!known) throw new Error(`${CONFIG_FILE}: unknown setting "${key}.${inner}"`);
			}
			out[key] = { ...(base as object), ...value };
		} else {
			out[key] = value;
		}
	}
	return out as unknown as AppConfig;
}
