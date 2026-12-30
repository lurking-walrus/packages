import { describe, expect, it } from "vitest";
import { z } from "zod/v4";
import {
	type AuthorizeRequest,
	createHttpHandler,
	createRegistry,
	defineScope,
	type OperationContext,
	OperationError,
} from ".";
import { type IsolationOptions, isolationChecks } from "./testing";

/** A made-up app of notes, correct unless a test turns one of its mistakes on. */

type Context = OperationContext & { readOnly?: boolean };
type Mistake = "unscoped" | "leaks" | "dryRunWrites" | "ignoresReadOnly" | "crashes";

function app(mistake?: Mistake) {
	const notes = new Map([
		["note-victim", { owner: "victim", text: "private words" }],
		["note-attacker", { owner: "attacker", text: "mine" }],
	]);
	const define = defineScope({
		name: "account",
		roles: ["user"],
		authorize(context: Context, { effect }: AuthorizeRequest<"user", unknown>) {
			if (context.readOnly && effect !== "read" && mistake !== "ignoresReadOnly") {
				throw new OperationError("forbidden", "This token may only read.");
			}
			return context;
		},
	});
	function owned(context: Context, id: string) {
		const note = notes.get(id);
		if (mistake === "crashes" && !note?.text.startsWith("mine")) throw new TypeError("boom");
		if (!note || (note.owner !== context.actor.userId && mistake !== "unscoped")) {
			const why = mistake === "leaks" ? `It belongs to ${note?.owner}.` : "No such note.";
			throw new OperationError("not_found", why);
		}
		return note;
	}
	const listNotes = define({
		name: "notes.list",
		description: "The signed-in person's own notes.",
		role: "user",
		effect: "read",
		http: { method: "GET", path: "/notes" },
		input: z.object({ limit: z.number().optional() }),
		output: z.object({ ids: z.array(z.string()) }),
		run: async ({ actor }) => ({
			ids: [...notes].filter(([, note]) => note.owner === actor.userId).map(([id]) => id),
		}),
	});
	const removeNote = define({
		name: "notes.remove",
		description: "Delete one of the person's own notes.",
		role: "user",
		effect: "destructive",
		http: { method: "DELETE", path: "/notes/{id}" },
		input: z.object({ id: z.string() }),
		output: z.object({}),
		async run(context, { id }) {
			owned(context, id);
			notes.delete(id);
			return {};
		},
		async dryRun(context, { id }) {
			// The mistake: a dry run that skips the checks and does the work.
			if (mistake === "dryRunWrites") notes.delete(id);
			else owned(context, id);
			return {};
		},
	});
	const registry = createRegistry<Context>([listNotes, removeNote]);
	const as = (readOnly?: boolean): Context => ({
		actor: { userId: "attacker", via: "token", credentialId: "t" },
		readOnly,
	});
	const options: IsolationOptions<Context> = {
		attacker: () => as(),
		readOnly: () => as(true),
		cases: { "notes.remove": () => ({ id: "note-victim" }) },
		victimData: () => [...notes].filter(([, note]) => note.owner === "victim"),
		secrets: () => ["victim", "private words"],
		http: {
			handle: createHttpHandler({
				registry,
				basePath: "/api",
				authenticate: async (request) =>
					as(request.headers.get("authorization") === "Bearer read-only"),
			}),
			baseUrl: "http://localhost/api",
			attacker: () => ({ authorization: "Bearer full" }),
			readOnly: () => ({ authorization: "Bearer read-only" }),
		},
	};
	return { registry, options };
}

async function failures({ registry, options }: ReturnType<typeof app>) {
	const failed: string[] = [];
	for (const check of isolationChecks(registry, options)) {
		await check.run().catch(() => failed.push(check.name));
	}
	return failed;
}

describe("isolationChecks", () => {
	it("covers every operation, directly and over HTTP", () => {
		const { registry, options } = app();
		expect(isolationChecks(registry, options).map((check) => check.name)).toEqual([
			"every case names an operation",
			"notes.list: another account",
			"notes.list: another account over HTTP",
			"notes.remove: read-only credential",
			"notes.remove: another account, dry run",
			"notes.remove: another account",
			"notes.remove: read-only credential over HTTP",
			"notes.remove: another account over HTTP, dry run",
			"notes.remove: another account over HTTP",
		]);
	});

	it("passes an app that keeps accounts apart", async () => {
		expect(await failures(app())).toEqual([]);
	});

	it.each<[Mistake, string]>([
		["unscoped", "notes.remove: another account"],
		["leaks", "notes.remove: another account"],
		["dryRunWrites", "notes.remove: another account, dry run"],
		["ignoresReadOnly", "notes.remove: read-only credential"],
		["crashes", "notes.remove: another account"],
	])("catches an app that %s", async (mistake, name) => {
		const overHttp = name.replace(/(another account|credential)/, "$1 over HTTP");
		for (const wanted of [name, overHttp]) {
			// A fresh app each time: a mistake may delete what the next check needs.
			const { registry, options } = app(mistake);
			const check = isolationChecks(registry, options).find((one) => one.name === wanted);
			await expect(check?.run()).rejects.toThrow("notes.remove");
		}
	});

	it("fails an operation nobody said how to call, and a case that reaches nothing", async () => {
		const missing = app();
		missing.options.cases = {};
		expect(await failures(missing)).toContain("notes.remove: another account");

		const wrong = app();
		wrong.options.cases = { "notes.remove": () => ({ wrong: 1 }), "notes.gone": () => ({}) };
		const failed = await failures(wrong);
		expect(failed).toContain("every case names an operation");
		expect(failed).toContain("notes.remove: another account");
	});

	it("skips only with a reason", async () => {
		const skipped = app();
		skipped.options.cases = { "notes.remove": { skip: "no" } };
		expect(await failures(skipped)).toEqual(["notes.remove: skipped"]);
		skipped.options.cases = { "notes.remove": { skip: "Covered by the billing tests instead." } };
		expect(await failures(skipped)).toEqual([]);
	});

	it("fails a handler that doesn't serve the operation", async () => {
		const { registry, options } = app();
		options.http!.handle = createHttpHandler({
			registry: createRegistry<Context>([]),
			basePath: "/api",
			authenticate: async () => null,
		});
		expect(await failures({ registry, options })).toContain(
			"notes.remove: another account over HTTP",
		);
	});
});
