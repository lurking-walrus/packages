/** Output, subprocesses and hooks shared by the commands. */
import { spawnSync } from "node:child_process";
import { accessSync, constants, statSync } from "node:fs";
import path from "node:path";
import type { AppConfig, HookName } from "./config";

export interface Context {
	root: string;
	config: AppConfig;
	env: NodeJS.ProcessEnv;
	log: (line: string) => void;
	error: (line: string) => void;
}

/** A refusal or failure whose message is safe to print. */
export class CliError extends Error {}

export function have(command: string): boolean {
	if (process.platform === "win32") {
		return spawnSync("where", [command], { stdio: "ignore" }).status === 0;
	}
	// Not `which`: slim Linux images do not have it.
	return (process.env.PATH ?? "").split(path.delimiter).some((dir) => {
		try {
			const file = path.join(dir || ".", command);
			accessSync(file, constants.X_OK);
			return statSync(file).isFile();
		} catch {
			return false;
		}
	});
}

export function capture(
	command: string,
	args: string[],
	options: { cwd?: string; env?: NodeJS.ProcessEnv } = {},
): { ok: boolean; stdout: string; stderr: string } {
	const result = spawnSync(command, args, { ...options, encoding: "utf8" });
	return {
		ok: result.status === 0,
		stdout: result.stdout ?? "",
		stderr: result.stderr ?? "",
	};
}

export function runHooks(context: Context, name: HookName, extraEnv: NodeJS.ProcessEnv = {}): void {
	for (const command of context.config.hooks[name] ?? []) {
		context.log(`→ ${name} hook: ${command}`);
		const result = spawnSync(command, {
			cwd: context.root,
			env: { ...context.env, ...extraEnv },
			shell: true,
			stdio: "inherit",
		});
		if (result.status !== 0) throw new CliError(`${name} hook failed: ${command}`);
	}
}
