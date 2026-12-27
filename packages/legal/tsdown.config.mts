import { defineConfig } from "tsdown";

export default defineConfig({
	entry: {
		index: "src/index.ts",
		client: "src/client.ts",
		server: "src/server.ts",
		ui: "src/ui.tsx",
		schema: "src/schema.ts",
		drizzle: "src/drizzle.ts",
		testing: "src/testing/index.ts",
		"testing-browser": "src/testing/browser.ts",
		cli: "src/cli.ts",
	},
	format: ["esm"],
	platform: "node",
	dts: true,
	tsconfig: "tsconfig.build.json",
	clean: true,
	treeshake: true,
	// `.mjs` / `.d.mts` (postbuild renames the latter to `.d.ts`).
	fixedExtension: true,
	deps: {
		neverBundle: [
			/^react($|\/)/,
			/^react-dom($|\/)/,
			/^@kornorg\/design-system($|\/)/,
			/^drizzle-orm($|\/)/,
			/^vitest($|\/)/,
		],
	},
});
