import { defineConfig } from "tsdown";

export default defineConfig({
	entry: {
		index: "src/index.ts",
		testing: "src/testing.ts",
		"test-db": "src/test-db.ts",
		smoke: "src/smoke.ts",
		"ai-boundary": "src/ai-boundary.ts",
		cli: "src/cli.ts",
	},
	format: ["esm"],
	platform: "node",
	dts: true,
	tsconfig: "tsconfig.build.json",
	clean: true,
	treeshake: true,
	fixedExtension: true,
	deps: {
		// Peers come from the app; the CLI loads them from the app's own node_modules.
		neverBundle: [
			/^@neondatabase\/serverless($|\/)/,
			/^drizzle-orm($|\/)/,
			/^pg($|\/)/,
			/^@electric-sql\/pglite($|\/)/,
			/^vitest($|\/)/,
		],
	},
});
