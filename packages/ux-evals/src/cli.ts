#!/usr/bin/env node
import { readFile, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { capture } from "./capture/run";
import { type Measurements, summarizeMeasurements } from "./capture/summarize";

const USAGE = `ux-evals <command>

  capture [--config <file>] --out <dir> [--before <dir>] [--diff <file>]
      take pictures, trees and measurements in Chromium
      (config: ux-evals.config.json)
  summarize <dir> [--baseline <dir|measurements.json>]
      measured failures per rubric ID; exit 1 on a major one, or with a
      baseline only on one that is worse`;

async function measurements(path: string): Promise<Measurements> {
	const file = (await stat(path)).isDirectory() ? join(path, "measurements.json") : path;
	const read = JSON.parse(await readFile(file, "utf8")) as Measurements;
	if (read.measurements_version !== "1") throw new Error(`${file} is not a measurements file`);
	return read;
}

async function main(argv: string[]): Promise<number> {
	const { values, positionals } = parseArgs({
		args: argv,
		allowPositionals: true,
		options: {
			config: { type: "string", default: "ux-evals.config.json" },
			out: { type: "string" },
			before: { type: "string" },
			diff: { type: "string" },
			baseline: { type: "string" },
			help: { type: "boolean" },
		},
	});
	const [command, directory] = positionals;
	if (command === "capture" && values.out && !values.help) {
		const file = resolve(values.config);
		const config = JSON.parse(await readFile(file, "utf8"));
		const root = dirname(file);
		const { errors } = await capture({
			config,
			root,
			// Paths on the command line start where the command runs, not at the config.
			out: resolve(values.out),
			...(values.before ? { before: resolve(values.before) } : {}),
			...(values.diff ? { diff: resolve(values.diff) } : {}),
			log: (line) => console.error(line),
		});
		for (const error of errors) console.error(`not captured: ${error}`);
		console.log(`Wrote ${join(resolve(values.out), "manifest.json")}`);
		return errors.length ? 1 : 0;
	}
	if (command === "summarize" && directory && !values.help) {
		const { text, failed } = summarizeMeasurements(
			await measurements(directory),
			values.baseline ? await measurements(values.baseline) : undefined,
		);
		console.log(text);
		return failed ? 1 : 0;
	}
	console.log(USAGE);
	return values.help ? 0 : 2;
}

try {
	process.exitCode = await main(process.argv.slice(2));
} catch (error) {
	console.error(`ux-evals: ${(error as Error).message}`);
	process.exitCode = 2;
}
