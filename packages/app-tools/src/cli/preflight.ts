/** Read-only: is this machine ready to develop this app? Never writes anything. */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { isLocalUrl } from "../url";
import { readEnvFile } from "./env";
import { CliError, type Context, capture, have, runHooks } from "./run";

export function preflight(context: Context): void {
	const { root, config, log } = context;
	let failed = false;
	const ok = (text: string) => log(`  ✓ ${text}`);
	const bad = (text: string) => {
		failed = true;
		log(`  ✗ ${text}`);
	};
	const warn = (text: string) => log(`  ! ${text}`);
	const skip = (text: string) => log(`  – ${text}`);
	const at = (file: string) => path.join(root, file);

	log("Runtime");
	const required = existsSync(at(".nvmrc"))
		? Number.parseInt(readFileSync(at(".nvmrc"), "utf8").replace(/^v/, ""), 10) || 24
		: 24;
	const major = Number(process.versions.node.split(".")[0]);
	if (major >= required) ok(`node ${process.version} (>= ${required})`);
	else bad(`node ${process.version}: need >= ${required} (see .nvmrc)`);

	let pinned = "";
	try {
		const pkg = JSON.parse(readFileSync(at("package.json"), "utf8"));
		pinned = pkg.packageManager?.split("@")[1]?.split("+")[0] ?? "";
	} catch {
		bad("package.json is missing or unreadable");
	}
	if (have("pnpm")) {
		const current = capture("pnpm", ["--version"], { cwd: root }).stdout.trim();
		if (pinned && current !== pinned) {
			warn(`pnpm ${current} active, package.json pins ${pinned}: run 'corepack enable'`);
		} else ok(`pnpm ${current}`);
	} else bad("pnpm not found: run 'corepack enable'");

	const env = readEnvFile(root);
	const url = context.env.DATABASE_URL || env.DATABASE_URL || "";

	log("Postgres");
	if (url && !isLocalUrl(url)) {
		skip("DATABASE_URL is remote: local Postgres is not needed");
	} else {
		for (const tool of ["psql", "createdb"]) {
			if (have(tool)) ok(tool);
			else bad(`${tool} (required): brew install postgresql@17`);
		}
		if (have("pg_isready")) {
			if (capture("pg_isready", []).ok) ok("Postgres is accepting connections");
			else bad("Postgres not reachable: brew services start postgresql@17");
		} else skip("pg_isready not found, so the server was not checked");
	}

	log("Project");
	if (!existsSync(at(".env"))) bad(".env missing: run 'pnpm bootstrap'");
	else {
		ok(".env exists");
		if (/^postgres(ql)?:\/\//.test(env.DATABASE_URL ?? "")) ok("DATABASE_URL is set");
		else bad("DATABASE_URL missing or empty in .env");
		for (const key of config.env.secrets) {
			if (env[key]) ok(`${key} is set`);
			else bad(`${key} is empty or missing in .env: run 'pnpm bootstrap'`);
		}
	}
	if (existsSync(at("node_modules"))) ok("dependencies installed");
	else bad("node_modules missing: run 'pnpm install'");

	log("Tools");
	for (const tool of config.tools.required) {
		if (have(tool)) ok(tool);
		else bad(`${tool} (required)`);
	}
	for (const tool of config.tools.optional) {
		if (have(tool)) ok(`${tool} (optional)`);
		else skip(`${tool} (optional, for provisioning)`);
	}
	if (existsSync(at("mobile/package.json"))) {
		if (existsSync(at("mobile/.env")) || existsSync(at("mobile/.env.local"))) ok("mobile env file");
		else warn("mobile/.env missing: run 'pnpm bootstrap'");
		if (existsSync(at("mobile/node_modules"))) ok("mobile dependencies installed");
		else warn("mobile dependencies missing: run 'pnpm install'");
	}

	runHooks(context, "preflight");
	if (failed) throw new CliError("Some required tools or settings are missing: see ✗ above.");
	log("All required tooling is in place.");
}
