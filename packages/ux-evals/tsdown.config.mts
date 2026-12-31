import { defineConfig } from "tsdown";

export default defineConfig({
	entry: { index: "src/index.ts", testing: "src/testing.ts", cli: "src/cli.ts" },
	format: ["esm"],
	platform: "node",
	dts: true,
	tsconfig: "tsconfig.build.json",
	clean: true,
	treeshake: true,
	fixedExtension: true,
	// Playwright is the app's, loaded only by `ux-evals capture`.
	deps: { neverBundle: [/^playwright($|\/)/, /^@playwright\//] },
});
