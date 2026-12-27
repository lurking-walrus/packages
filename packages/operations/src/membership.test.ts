import { describe, expect, it } from "vitest";
import { z } from "zod/v4";
import {
	type AuthorizeRequest,
	type CanInvalidate,
	createHttpHandler,
	createRegistry,
	defineScope,
	type OperationContext,
	OperationError,
} from ".";
import { recordInvalidate, registryProblems, requestFor } from "./testing";

/**
 * The README's pattern for access that depends on the input, run as written there: the scope
 * looks up the membership, and one registry holds operations of both scopes.
 */

type AppContext = OperationContext & CanInvalidate;

const ROLES = ["viewer", "member", "owner"] as const;
type TeamRole = (typeof ROLES)[number];
type TeamContext = AppContext & { team: { id: string; role: TeamRole } };

const members = [
	{ slug: "acme", teamId: "t1", userId: "ada", role: "member" },
	{ slug: "acme", teamId: "t1", userId: "bob", role: "viewer" },
	{ slug: "other", teamId: "t2", userId: "eve", role: "owner" },
] as const;
const tasks = new Map([
	["1", { id: "1", teamId: "t1", name: "Paint" }],
	["2", { id: "2", teamId: "t2", name: "Not theirs" }],
]);

const findMembership = async (slug: string, userId: string) =>
	members.find((m) => m.slug === slug && m.userId === userId);

const defineTeamOperation = defineScope({
	name: "team",
	roles: ROLES,
	async authorize(
		context: AppContext,
		{ role, input }: AuthorizeRequest<TeamRole, { team: string }>,
	): Promise<TeamContext> {
		const found = await findMembership(input.team, context.actor.userId);
		if (!found) throw new OperationError("not_found", "Team not found.");
		if (ROLES.indexOf(found.role) < ROLES.indexOf(role)) {
			throw new OperationError("forbidden", `Only a ${role} of this team can do that.`);
		}
		return { ...context, team: { id: found.teamId, role: found.role } };
	},
});

const renameTask = defineTeamOperation({
	name: "tasks.rename",
	description: "Rename one task of a team.",
	role: "member",
	effect: "write",
	http: { method: "PATCH", path: "/teams/{team}/tasks/{id}" },
	input: z.object({ team: z.string(), id: z.string(), name: z.string().trim().min(1) }),
	output: z.object({ id: z.string(), name: z.string() }),
	async run({ team, invalidate }, { id, name }) {
		const task = tasks.get(id);
		if (!task || task.teamId !== team.id) throw new OperationError("not_found", "Task not found.");
		task.name = name;
		invalidate(`tasks:${team.id}`);
		return task;
	},
	async dryRun({ team }, { id, name }) {
		if (tasks.get(id)?.teamId !== team.id) throw new OperationError("not_found", "Task not found.");
		return { id, name };
	},
});

const whoAmI = defineScope({
	name: "account",
	roles: ["user"],
	authorize: (context: AppContext) => context,
})({
	name: "me.get",
	description: "Return the id of the signed-in account.",
	role: "user",
	effect: "read",
	http: { method: "GET", path: "/me" },
	input: z.object({}),
	output: z.object({ id: z.string() }),
	run: async ({ actor }) => ({ id: actor.userId }),
});

const registry = createRegistry<AppContext>([whoAmI, renameTask]);

function clientOf(userId: string) {
	const cache = recordInvalidate();
	const handler = createHttpHandler({
		registry,
		basePath: "/api",
		authenticate: async () => ({
			actor: { userId, via: "cli", credentialId: "c1" },
			invalidate: cache.invalidate,
		}),
	});
	const rename = async (input: { team: string; id: string; name: string }, dryRun = false) => {
		const request = requestFor(renameTask, input, { baseUrl: "http://localhost/api", dryRun });
		if (!request) throw new Error("no address");
		return (await handler(request)).status;
	};
	return { cache, rename };
}

describe("a scope that looks up membership from the input", () => {
	it("lets a member in, and clears the cache only for a real change", async () => {
		const ada = clientOf("ada");
		expect(await ada.rename({ team: "acme", id: "1", name: "Draft" }, true)).toBe(200);
		expect(tasks.get("1")?.name).toBe("Paint");
		expect(ada.cache.tags).toEqual([]);
		expect(await ada.rename({ team: "acme", id: "1", name: "Sand" })).toBe(200);
		expect(tasks.get("1")?.name).toBe("Sand");
		expect(ada.cache.tags).toEqual(["tasks:t1"]);
	});

	it("refuses a low role, a stranger, and a record of another team", async () => {
		expect(await clientOf("bob").rename({ team: "acme", id: "1", name: "x" })).toBe(403);
		expect(await clientOf("eve").rename({ team: "acme", id: "1", name: "x" })).toBe(404);
		expect(await clientOf("ada").rename({ team: "acme", id: "2", name: "x" })).toBe(404);
		expect(tasks.get("2")?.name).toBe("Not theirs");
	});

	it("keeps both scopes in one registry", () => {
		expect(registryProblems(registry)).toEqual([]);
		expect(registry.operations.map((o) => o.scope)).toEqual(["account", "team"]);
	});
});
