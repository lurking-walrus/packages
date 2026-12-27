/**
 * `db check`: the migration sequence, a migration for every schema change, no
 * unapproved destructive SQL, and the whole chain applied to an empty scratch
 * database. Never touches an existing database.
 */
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { isLocalUrl } from "../url";
import { destructiveStatements, envApprovals } from "./destructive";
import { effectiveEnv } from "./env";
import { migrate } from "./migrate";
import { checkSequence } from "./migrations";
import { createDatabase, dropDatabase, localDatabaseName, localUrl, server } from "./postgres";
import { CliError, type Context, capture, have, runHooks } from "./run";

export type Status = "pass" | "fail" | "skip";

export function evaluateDiff(input: {
	changed: string[];
	added: string[];
	schema: string;
	migrations: string;
}): { status: Status; message: string } {
	const schema = input.schema.replace(/\/$/, "");
	const changed = input.changed.some((f) => f === schema || f.startsWith(`${schema}/`));
	if (!changed) return { status: "pass", message: `${schema} unchanged: no migration required` };
	if (input.added.some((f) => f.startsWith(`${input.migrations}/`) && f.endsWith(".sql"))) {
		return { status: "pass", message: "schema changed and a migration was added" };
	}
	return {
		status: "fail",
		message: `${schema} changed but no migration was added under ${input.migrations}/. Run pnpm db:generate.`,
	};
}

function against(context: Context, base: string): { status: Status; message: string }[] {
	const git = (args: string[]) => capture("git", args, { cwd: context.root });
	if (!git(["rev-parse", "--verify", "-q", `${base}^{commit}`]).ok) {
		return [{ status: "skip", message: `"${base}" does not resolve: nothing to compare with` }];
	}
	const list = (filter: string[]) => {
		const result = git([
			"diff",
			"--name-only",
			"--relative",
			"--no-renames",
			...filter,
			`${base}...HEAD`,
		]);
		if (!result.ok) throw new CliError(`git diff failed: ${result.stderr.trim()}`);
		return result.stdout.split("\n").filter(Boolean);
	};
	const { schema, migrations, destructiveLabel } = context.config.database;
	const added = list(["--diff-filter=A"]);
	// A merged migration may not have been deployed yet, so an edited one counts too.
	const touched = list(["--diff-filter=AM"]);
	const results = [evaluateDiff({ changed: list([]), added, schema, migrations })];
	const approvals = envApprovals(context.env);
	for (const file of touched) {
		if (!file.startsWith(`${migrations}/`) || !file.endsWith(".sql")) continue;
		const kinds = destructiveStatements(readFileSync(path.join(context.root, file), "utf8"));
		if (!kinds.length) continue;
		const approved = approvals.has(path.basename(file, ".sql"));
		results.push({
			status: approved ? "pass" : "fail",
			message: `${file}: ${kinds.join(", ")}${
				approved
					? " (approved)"
					: `. Make it additive, or approve it: "${destructiveLabel}" label, or ALLOW_DESTRUCTIVE_MIGRATIONS`
			}`,
		});
	}
	return results;
}

/** Applies every migration from empty to a new local database, then drops it. */
async function fromEmpty(context: Context): Promise<{ status: Status; message: string }> {
	const configured = effectiveEnv(context.root, context.env).DATABASE_URL;
	if (configured && !isLocalUrl(configured)) {
		return { status: "skip", message: "DATABASE_URL is not local: no scratch database created" };
	}
	const missing = ["psql", "createdb", "dropdb"].filter((tool) => !have(tool));
	if (missing.length) return { status: "skip", message: `${missing.join(", ")} not found` };

	const target = server(context.env, configured);
	const name = `${localDatabaseName(context).slice(0, 36)}_check_${randomBytes(4).toString("hex")}`;
	try {
		createDatabase(context, target, name);
	} catch (error) {
		return { status: "skip", message: (error as Error).message };
	}
	// The configured URL with only the database swapped, so the credentials carry over.
	let url = localUrl(context.env, name);
	if (configured && URL.canParse(configured)) {
		const parsed = new URL(configured);
		parsed.pathname = `/${name}`;
		url = parsed.toString();
	}
	const onSignal = () => {
		dropDatabase(context, target, name);
		process.exit(130);
	};
	process.once("SIGINT", onSignal);
	process.once("SIGTERM", onSignal);
	try {
		await migrate(context, url, "scratch");
		runHooks(context, "check", { DATABASE_URL: url });
		return { status: "pass", message: "every migration applies to an empty database" };
	} catch (error) {
		return { status: "fail", message: (error as Error).message };
	} finally {
		process.off("SIGINT", onSignal);
		process.off("SIGTERM", onSignal);
		dropDatabase(context, target, name);
	}
}

/** Exit code: 0 passed, 1 failed, 3 something was skipped and nothing failed. */
export async function check(
	context: Context,
	options: { base?: string; database?: boolean },
): Promise<number> {
	const results: { status: Status; message: string }[] = [];
	const folder = path.resolve(context.root, context.config.database.migrations);
	const { problems, count } = checkSequence(folder);
	results.push(
		...(problems.length
			? problems.map((message) => ({ status: "fail" as const, message }))
			: [{ status: "pass" as const, message: `migration sequence is coherent (${count})` }]),
	);
	results.push(...against(context, options.base || context.env.VERIFY_BASE_REF || "origin/main"));
	if (options.database !== false) results.push(await fromEmpty(context));

	const marks = { pass: "✓", fail: "✗", skip: "⚠ SKIPPED:" };
	for (const { status, message } of results) context.log(`${marks[status]} ${message}`);
	if (results.some((r) => r.status === "fail")) return 1;
	return results.some((r) => r.status === "skip") ? 3 : 0;
}
