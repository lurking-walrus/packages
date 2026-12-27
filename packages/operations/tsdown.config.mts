import { defineConfig } from "tsdown";

export default defineConfig({
	entry: { index: "src/index.ts", testing: "src/testing.ts" },
	format: ["esm"],
	platform: "node",
	dts: true,
	tsconfig: "tsconfig.build.json",
	clean: true,
	treeshake: true,
	fixedExtension: true,
	deps: {
		// The peer is resolved by the app, never bundled.
		neverBundle: [/^zod($|\/)/],
	},
});
