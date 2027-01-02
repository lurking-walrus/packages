import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { SHIM } from "./shim";
import { appWiringProblems, pinningProblems } from "./testing";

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

	it("includes the pin checks", () => {
		write("package.json", JSON.stringify({ dependencies: { "@kornorg/app-tools": "^0.1.0" } }));
		expect(appWiringProblems(root).join("\n")).toContain("one exact version");
	});
});

/** A fresh app folder holding only these files. */
function app(files: Record<string, string | object>): string {
	const dir = mkdtempSync(path.join(root, "pins-"));
	for (const [file, content] of Object.entries(files)) {
		const full = path.join(dir, file);
		mkdirSync(path.dirname(full), { recursive: true });
		writeFileSync(full, typeof content === "string" ? content : JSON.stringify(content));
	}
	return dir;
}

describe("pinningProblems: @kornorg/*", () => {
	const check = (spec: unknown, section = "dependencies") =>
		pinningProblems(app({ "package.json": { [section]: { "@kornorg/auth": spec } } }));

	it.each(["1.2.3", "0.10.0", "1.2.3-rc.1", "1.0.0-beta-2.x"])("accepts %s", (spec) => {
		expect(check(spec)).toEqual([]);
	});

	it.each([
		"^1.2.3",
		"~1.2.3",
		">=1.2.3",
		"1.2.3 || 1.2.4",
		"1.2.3 - 2.0.0",
		"1.2",
		"1.x",
		"*",
		"",
		"=1.2.3",
		"v1.2.3",
		"latest",
		"workspace:*",
		"workspace:1.2.3",
		"file:../auth",
		"link:../auth",
		"catalog:",
		"npm:@kornorg/other@1.2.3",
		"git+https://example.com/auth.git#v1.2.3",
		"github:example/auth",
		"https://example.com/auth-1.2.3.tgz",
	])("refuses %s", (spec) => {
		expect(check(spec)).toEqual([
			`package.json: pin @kornorg/auth in dependencies to one exact version, not "${spec}"`,
		]);
	});

	it("reads each dependency section, and leaves peers and other scopes alone", () => {
		expect(check("^1.0.0", "devDependencies")[0]).toContain("in devDependencies");
		expect(check("^1.0.0", "optionalDependencies")[0]).toContain("in optionalDependencies");
		expect(check("^1.0.0", "peerDependencies")).toEqual([]);
		expect(
			pinningProblems(
				app({ "package.json": { dependencies: { react: "^19", "@app/shared": "workspace:*" } } }),
			),
		).toEqual([]);
	});

	const loose = { dependencies: { "@kornorg/auth": "^1.0.0" } };

	it("reads the packages of a pnpm workspace", () => {
		const dir = app({
			"pnpm-workspace.yaml":
				'# c\npackages:\n  - "."\n  # c\n  - mobile # c\n  - \'libs/*\'\n  - "!**/test/**"\n  - gone\nallowBuilds:\n  - other\n',
			"package.json": {},
			"mobile/package.json": loose,
			"libs/a/package.json": loose,
			"other/package.json": loose,
		});
		expect(pinningProblems(dir).map((problem) => problem.split(":")[0])).toEqual([
			"mobile/package.json",
			"libs/a/package.json",
		]);
	});

	it("reads an inline list and reports a pattern it cannot follow", () => {
		const dir = app({
			"pnpm-workspace.yaml": 'packages: ["shared", "apps/*/web"]\n',
			"shared/package.json": loose,
		});
		const problems = pinningProblems(dir);
		expect(problems[0]).toContain('pattern "apps/*/web"');
		expect(problems[1]).toContain("shared/package.json");
	});
});

describe("pinningProblems: OpenNext", () => {
	const pinned = { devDependencies: { "@opennextjs/aws": "4.1.0" } };
	const viaSst = {
		"package.json": { ...pinned, scripts: { "build:open-next": "open-next build" } },
		"sst.config.ts": 'new sst.aws.Nextjs("Web", { buildCommand: "pnpm run build:open-next" });',
	};
	const viaShell = {
		"package.json": pinned,
		"scripts/deploy-aws.sh": "build() {\n\tpnpm exec open-next build\n}\n",
	};
	const check = (files: Record<string, string | object>) => pinningProblems(app(files)).join("\n");

	it("passes both ways of running the installed copy, and an app without OpenNext", () => {
		expect(check(viaSst)).toBe("");
		expect(check(viaShell)).toBe("");
		expect(check({ "package.json": {}, "scripts/deploy.sh": "npx cdk@latest deploy" })).toBe("");
	});

	it("refuses a loose or missing pin", () => {
		const range = { devDependencies: { "@opennextjs/aws": "^4.1.0" } };
		expect(check({ ...viaShell, "package.json": range })).toContain('not "^4.1.0"');
		expect(check({ ...viaShell, "package.json": {} })).toContain("not nothing");
	});

	it("refuses a deploy that does not run the installed copy", () => {
		const message = "does not run the installed OpenNext";
		expect(check({ ...viaSst, "package.json": pinned })).toContain(message);
		expect(check({ ...viaSst, "sst.config.ts": "new sst.aws.Nextjs()" })).toContain(message);
		expect(
			check({ ...viaShell, "scripts/deploy-aws.sh": "# pnpm exec open-next build\n" }),
		).toContain(message);
	});

	it("refuses openNextVersion, @latest and npx", () => {
		const sst = `${viaSst["sst.config.ts"]}\n// openNextVersion: "4"`;
		expect(check({ ...viaSst, "sst.config.ts": sst })).toContain("openNextVersion");
		expect(check({ ...viaSst, ".github/workflows/deploy.yml": "run: npx sst@latest" })).toContain(
			".github/workflows/deploy.yml: names @latest",
		);
		expect(check({ ...viaShell, "scripts/deploy-web.sh": "\tnpx open-next build\n" })).toContain(
			"scripts/deploy-web.sh: runs OpenNext with npx",
		);
		expect(
			check({ ...viaShell, ".github/workflows/deploy.yml": "  - run: npx -y open-next build" }),
		).toContain("runs OpenNext with npx");
	});
});
