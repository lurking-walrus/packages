import { defineConfig } from "tsdown";

export default defineConfig({
	entry: {
		index: "src/index.ts",
		schema: "src/schema.ts",
		testing: "src/testing.ts",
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
		// Peers are resolved by the consumer, never bundled.
		neverBundle: [/^drizzle-orm($|\/)/, /^stripe($|\/)/],
	},
});
