import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { SHIM } from "./shim";
import { appWiringProblems } from "./testing";

const root = mkdtempSync(path.join(tmpdir(), "app-tools-wiring-"));
const write = (file: string, content: string) => {
	mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
	writeFileSync(path.join(root, file), content);
};
afterAll(() => rmSync(root, { recursive: true, force: true }));

const scripts = {
	bootstrap: "node scripts/app.mjs bootstrap",
	"db:deploy": "node scripts/app.mjs db deploy",
	"db:migrate": "node scripts/app.mjs db migrate",
};

describe("appWiringProblems", () => {
	it("passes a wired app and names what is wrong otherwise", () => {
		write(
			"package.json",
			JSON.stringify({ scripts, dependencies: { "@kornorg/app-tools": "0.1.0" } }),
		);
		write("scripts/app.mjs", SHIM);
		write("src/db/index.ts", 'import { createDb } from "@kornorg/app-tools";');
		write(".env.example", "DATABASE_URL=\n");
		write("drizzle/meta/_journal.json", '{"entries":[{"idx":0,"tag":"0000_a","when":1}]}');
		write("drizzle/meta/0000_snapshot.json", '{"id":"a"}');
		write("drizzle/0000_a.sql", "select 1;");
		expect(appWiringProblems(root)).toEqual([]);

		write("scripts/db-deploy.sh", "");
		write("scripts/app.mjs", `${SHIM}// edited`);
		write(
			"package.json",
			JSON.stringify({ scripts: { "db:deploy": "bash scripts/db-deploy.sh" } }),
		);
		const problems = appWiringProblems(root).join("\n");
		expect(problems).toContain("delete scripts/db-deploy.sh");
		expect(problems).toContain("app init");
		expect(problems).toContain('script "db:deploy"');
		expect(problems).toContain("not in dependencies");
	});
});
