import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** Follows relative imports, so a shared chunk is checked too. */
function imports(file: URL, seen = new Set<string>()): string[] {
	if (seen.has(file.href)) return [];
	seen.add(file.href);
	const source = readFileSync(file, "utf8");
	const found = [...source.matchAll(/^\s*(?:import|export)[^'"\n]*?from\s+["']([^"']+)["']/gm)].map(
		(m) => m[1] as string,
	);
	return found.flatMap((name) =>
		name.startsWith(".") ? imports(new URL(name.replace(/(\.js)?$/, ".ts"), file), seen) : [name],
	);
}

describe("runtime entry point", () => {
	it("imports the drivers and nothing of the command", () => {
		const names = imports(new URL("./index.ts", import.meta.url));
		expect(names.sort()).toEqual([
			"@neondatabase/serverless",
			"drizzle-orm/neon-http",
			"drizzle-orm/node-postgres",
			"pg",
		]);
	});
});
