import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod/v4";
import { createRegistry, defineScope, type OperationContext } from ".";
import { cliParityProblems, goToolNames, registryBypassProblems } from "./testing";

const define = defineScope({
	name: "account",
	roles: ["user"],
	authorize: (context: OperationContext) => context,
});
const operation = (name: string) =>
	define({
		name,
		description: "Only used by this test, never called.",
		role: "user",
		effect: "write",
		input: z.object({}),
		output: z.object({}),
		run: async () => ({}),
	});
const registry = createRegistry([operation("me.setName"), operation("devices.signOut")]);

describe("cliParityProblems", () => {
	const reason = "Signing out is done in the browser.";

	it("names each operation without a command", () => {
		expect(cliParityProblems(registry, { tools: ["me_set_name"] })).toEqual([
			'devices.signOut: no CLI command with the tool "devices_sign_out"',
		]);
	});

	it("accepts a command for each, or a reason", () => {
		const tools = ["me_set_name"];
		expect(cliParityProblems(registry, { tools, exempt: { "devices.signOut": reason } })).toEqual(
			[],
		);
	});

	it("refuses exemptions that are stale or say nothing", () => {
		expect(
			cliParityProblems(registry, {
				tools: ["me_set_name"],
				exempt: { "me.setName": reason, "devices.signOut": "later", "gone.away": reason },
			}),
		).toEqual([
			"me.setName: has a command, so remove it from the exemptions",
			"devices.signOut: say why it is exempt",
			"gone.away: exempt, but no operation has this name",
		]);
	});

	it("reads the tool names out of Go source", () => {
		const source = `var operations = []clikit.Operation{
	{
		Command: "me set-name",
		Tool:    "me_set_name",
	},
	// {Tool: "commented_out"},
	{Command: "x", Tool: "devices_sign_out"},
}`;
		expect(goToolNames(source)).toEqual(["me_set_name", "devices_sign_out"]);
	});
});

describe("registryBypassProblems", () => {
	let root = "";
	afterEach(() => rmSync(root, { recursive: true, force: true }));

	function app(files: Record<string, string>) {
		root = mkdtempSync(join(tmpdir(), "operations-parity-"));
		for (const [path, text] of Object.entries(files)) {
			mkdirSync(dirname(join(root, path)), { recursive: true });
			writeFileSync(join(root, path), text);
		}
		return root;
	}

	const operations = `import { db } from "@/db";
export const setMyName = defineOperation({
	name: "me.setName",
	async run() { await db.update(user).set({}); },
});`;
	const good = {
		"src/db/index.ts": "export const db = {};",
		"src/lib/operations.ts": operations,
		"src/lib/actions.ts": `"use server"; // the web's way in
import {
	setMyName, // it's the only one (today)
} from "./operations";
import type { Row } from "./types-that-are-not-there";
export const rename = () => setMyName.run(null, {});`,
		"src/app/api/me/route.ts": `import { db } from "@/db";
import "./styles.css";
// await db.delete(user);
export const GET = () => db.select();`,
	};

	it("passes reads, and writes inside operations", () => {
		expect(registryBypassProblems(registry, { root: app(good) })).toEqual([]);
	});

	it("fails a server action or route that writes, however indirectly", () => {
		const found = registryBypassProblems(registry, {
			root: app({
				...good,
				"src/lib/actions.ts": `"use server";
import {
	helper, // it's used (here)
} from "./other";
export async function remove() {
	await db
		.delete(user);
}`,
				"src/lib/other.ts": `export const helper = () => tx.update(user);`,
				"src/app/api/me/route.ts": `export { PATCH } from "../../../lib/helper.js";`,
				"src/lib/helper.ts": `export const PATCH = () => getDb().insert(user);`,
			}),
		});
		expect(found.sort()).toEqual([
			"src/lib/actions.ts: writes outside the registry",
			"src/lib/helper.ts: writes outside the registry (reached from src/app/api/me/route.ts > src/lib/helper.ts)",
			"src/lib/other.ts: writes outside the registry (reached from src/lib/actions.ts > src/lib/other.ts)",
		]);
	});

	it("finds a server action written inside a component, and app's own writing calls", () => {
		const found = registryBypassProblems(registry, {
			root: app({
				...good,
				"src/app/page.tsx": `export default function Page() {
	async function save() {
		"use server";
		await billing.createCustomer();
	}
}`,
			}),
			writes: [/\bbilling\.create/g],
		});
		expect(found).toEqual(["src/app/page.tsx: writes outside the registry"]);
	});

	it("lets an exempt file write, and refuses a stale or empty exemption", () => {
		const root = app({
			...good,
			"src/app/api/webhooks/route.ts": `export const POST = () => db.insert(event);`,
		});
		const webhook = "src/app/api/webhooks/route.ts";
		expect(
			registryBypassProblems(registry, {
				root,
				exempt: { [webhook]: "Signed by the payment provider, no person." },
			}),
		).toEqual([]);
		expect(
			registryBypassProblems(registry, {
				root,
				exempt: { [webhook]: "webhook", "src/lib/gone.ts": "Signed by the provider, no person." },
			}),
		).toEqual([
			`${webhook}: say why it is exempt`,
			"src/lib/gone.ts: exempt, but no route or action reaches it",
		]);
	});

	it("names an operation that isn't in the registry", () => {
		const found = registryBypassProblems(registry, {
			root: app({
				...good,
				"src/lib/extra.ts": `export const hidden = defineTeamOperation({\n\tname: "team.hidden",\n});`,
			}),
		});
		expect(found).toEqual(['src/lib/extra.ts: the operation "team.hidden" isn\'t in the registry']);
	});

	it("doesn't pass when it can't see the code", () => {
		expect(registryBypassProblems(registry, { root: app({}) })).toEqual([
			"no route handler or server action found in src: check root and sources",
		]);
		rmSync(root, { recursive: true, force: true });
		expect(
			registryBypassProblems(registry, {
				root: app({ "src/app/route.ts": `import { x } from "@/missing";` }),
			}),
		).toEqual(["src/app/route.ts: can't find \"@/missing\", so it isn't checked"]);
	});
});
