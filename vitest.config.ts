import { defineConfig } from "vitest/config";

export default defineConfig({
	test: {
		// Each package keeps its own vitest.config; the repository's scripts are one more
		// project.
		projects: [
			"packages/*/vitest.config.{ts,mts}",
			{
				test: {
					name: "tooling",
					environment: "node",
					include: ["scripts/**/*.test.mjs"],
					testTimeout: 60_000,
				},
			},
		],
	},
});
