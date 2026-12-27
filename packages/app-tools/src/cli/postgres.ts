/**
 * The local Postgres server, through `psql`, `createdb` and `dropdb`, so that
 * creating a database works before any dependency is installed.
 */
import { readFileSync } from "node:fs";
import { userInfo } from "node:os";
import path from "node:path";
import { hostOf, isLocalUrl } from "../url";
import { makeRedactor } from "./redact";
import { CliError, type Context, capture, have } from "./run";

export interface Server {
	args: string[];
	env: NodeJS.ProcessEnv;
	/** For error output only. */
	source: string | undefined;
}

/** The server a local URL names, else the one the PG* variables or defaults name. */
export function server(env: NodeJS.ProcessEnv, url?: string): Server {
	const args: string[] = [];
	const childEnv = { ...env };
	if (url && isLocalUrl(url) && URL.canParse(url)) {
		const parsed = new URL(url);
		args.push("-h", hostOf(url).replace(/^\[|\]$/g, ""));
		if (parsed.port) args.push("-p", parsed.port);
		if (parsed.username) args.push("-U", decodeURIComponent(parsed.username));
		if (parsed.password) childEnv.PGPASSWORD = decodeURIComponent(parsed.password);
	}
	return { args, env: childEnv, source: url };
}

function run(context: Context, target: Server, command: string, args: string[]): string {
	const result = capture(command, [...target.args, ...args], {
		cwd: context.root,
		env: target.env,
	});
	if (!result.ok) {
		const redact = makeRedactor(target.source);
		throw new CliError(`${command} failed: ${redact(result.stderr.trim())}`);
	}
	return result.stdout;
}

export function requirePostgresTools(tools = ["psql", "createdb"]): void {
	const missing = tools.filter((tool) => !have(tool));
	if (missing.length) {
		throw new CliError(
			`${missing.join(", ")} not found. macOS: brew install postgresql@17 && ` +
				"brew services start postgresql@17. Linux: your distribution's postgresql packages.",
		);
	}
}

export function databaseExists(context: Context, target: Server, name: string): boolean {
	const list = run(context, target, "psql", [
		"-d",
		"postgres",
		"-Atc",
		"select datname from pg_database",
	]);
	return list.split("\n").includes(name);
}

export function createDatabase(context: Context, target: Server, name: string): void {
	run(context, target, "createdb", [name]);
}

export function dropDatabase(context: Context, target: Server, name: string): void {
	run(context, target, "dropdb", ["--if-exists", "--force", name]);
}

export function localDatabaseName(context: Context): string {
	const chosen = context.env.DB_NAME || context.config.database.name;
	if (chosen) return chosen;
	let name = "app";
	try {
		name = JSON.parse(readFileSync(path.join(context.root, "package.json"), "utf8")).name ?? name;
	} catch {
		// No package.json: keep the default.
	}
	return `${name.replace(/^@[^/]+\//, "").replace(/[^A-Za-z0-9_]/g, "_")}_dev`;
}

export function localUser(env: NodeJS.ProcessEnv): string {
	return env.PGUSER || env.USER || env.USERNAME || userInfo().username;
}

export function localUrl(env: NodeJS.ProcessEnv, name: string): string {
	const user = encodeURIComponent(localUser(env));
	return `postgresql://${user}@localhost:${env.PGPORT || "5432"}/${name}`;
}

/** `db local`: create the development database if it is missing. */
export function ensureLocalDatabase(context: Context, target = server(context.env)): string {
	requirePostgresTools();
	const name = localDatabaseName(context);
	if (databaseExists(context, target, name)) {
		context.log(`✓ database '${name}' exists`);
	} else {
		createDatabase(context, target, name);
		context.log(`✓ created database '${name}'`);
	}
	return name;
}
