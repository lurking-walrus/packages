/**
 * For an app's own test: proves the app is wired to this package, that no copied
 * script is left to drift and that what it deploys is pinned (`pinningProblems`).
 *
 *   expect(appWiringProblems(process.cwd())).toEqual([]);
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { loadConfig } from "./cli/config";
import { checkSequence } from "./cli/migrations";
import { pinningProblems } from "./pins";
import { SHIM, SHIM_PATH } from "./shim";

export { destructiveStatements } from "./cli/destructive";
export { duplicateKeys } from "./cli/lockfile";
export { pinningProblems } from "./pins";

/** Script name to the `app` command it must run, when the app has that script. */
const SCRIPTS: Record<string, string> = {
	bootstrap: "bootstrap",
	preflight: "preflight",
	"db:local": "db local",
	"db:deploy": "db deploy",
	"db:migrate:deploy": "db deploy --now",
	"db:migrate": "db migrate",
};

const REPLACED = [
	"scripts/bootstrap.sh",
	"scripts/preflight.sh",
	"scripts/db-local.sh",
	"scripts/db-deploy.sh",
	"scripts/db-migrate.mts",
	"scripts/migrate.mjs",
	"scripts/check-lockfile.sh",
	"scripts/check-migration-added.sh",
	"scripts/check-migration-sequence.mjs",
	"scripts/check-schema-migration.mjs",
	"scripts/check-full-migration.sh",
	"src/db/driver.ts",
];

export function appWiringProblems(root: string): string[] {
	const problems: string[] = [];
	const at = (file: string) => path.join(root, file);
	const read = (file: string) => (existsSync(at(file)) ? readFileSync(at(file), "utf8") : "");

	const config = loadConfig(root);
	const pkg = JSON.parse(read("package.json") || "{}");
	if (!pkg.dependencies?.["@kornorg/app-tools"]) {
		problems.push("@kornorg/app-tools is not in dependencies (createDb is used at runtime)");
	}
	if (read(SHIM_PATH) !== SHIM) {
		problems.push(`${SHIM_PATH} is missing or differs: run 'pnpm exec app init'`);
	}
	const scripts: Record<string, string> = pkg.scripts ?? {};
	for (const [name, command] of Object.entries(SCRIPTS)) {
		const script = scripts[name];
		if (script && !script.includes(`${SHIM_PATH} ${command}`)) {
			problems.push(`script "${name}" should run: node ${SHIM_PATH} ${command}`);
		}
	}
	if (!scripts["db:deploy"] && !scripts["db:migrate:deploy"]) {
		problems.push('no "db:deploy" or "db:migrate:deploy" script');
	}
	problems.push(...pinningProblems(root));
	for (const file of REPLACED) {
		if (existsSync(at(file))) problems.push(`delete ${file}: the package replaces it`);
	}
	if (!/\bcreateDb\b/.test(read("src/db/index.ts"))) {
		problems.push("src/db/index.ts does not use createDb()");
	}
	const example = config.env.files[0]?.from ?? ".env.example";
	if (!/^DATABASE_URL=/m.test(read(example))) problems.push(`${example} has no DATABASE_URL`);
	if (!existsSync(at(path.join(config.database.migrations, "meta", "_journal.json")))) {
		problems.push(`${config.database.migrations}/meta/_journal.json is missing`);
	} else {
		problems.push(...checkSequence(at(config.database.migrations)).problems);
	}
	return problems;
}
