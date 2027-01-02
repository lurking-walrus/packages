import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** Follows relative imports, so a shared chunk is checked too. */
function imports(file: URL, seen = new Set<string>()): string[] {
	if (seen.has(file.href)) return [];
	seen.add(file.href);
	const source = readFileSync(file, "utf8");
	const found = [
		...source.matchAll(/^(?:(?:import|export)\b[^'"]*?|\}\s*)from\s+["']([^"']+)["']/gm),
	].map((m) => m[1] as string);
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

describe("./ai-boundary", () => {
	it("has no dependencies and nothing of the command", () => {
		const url = new URL("./ai-boundary.ts", import.meta.url);
		const seen = new Set<string>();
		expect(imports(url, seen)).toEqual([]);
		expect([...seen].filter((file) => file.includes("/cli"))).toEqual([]);
	});
});

describe("the command and ./testing", () => {
	it("import only Node, so they run before install and never load PGlite or vitest", () => {
		for (const entry of ["./cli.ts", "./testing.ts"]) {
			const names = imports(new URL(entry, import.meta.url));
			expect(names.filter((name) => !name.startsWith("node:"))).toEqual([]);
		}
	});
});
