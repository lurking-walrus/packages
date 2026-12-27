import { defineConfig } from "tsdown";

export default defineConfig({
	entry: {
		index: "src/index.ts",
		schema: "src/schema.ts",
		support: "src/support.ts",
		"support-schema": "src/support/schema.ts",
		testing: "src/testing.ts",
	},
	format: ["esm"],
	platform: "node",
	dts: true,
	tsconfig: "tsconfig.build.json",
	clean: true,
	treeshake: true,
	fixedExtension: true,
	deps: {
		// Peers are resolved by the app, never bundled.
		neverBundle: [/^@aws-sdk\//, /^drizzle-orm($|\/)/, /^zod($|\/)/, /^vitest($|\/)/],
	},
});
