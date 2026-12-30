# @kornorg/operations

Define an action once, with Zod, and call it from server actions, an HTTP API, a CLI and AI
agents. The checks (signed in, valid input, allowed) run in front of the work for every caller.

It is a library: no service, no tables, no framework. Its only dependency is `zod`.

## Install

```bash
pnpm add --save-exact @kornorg/operations
pnpm add zod
```

Node 24 or newer, Zod 4.

| Entry point | Use it from |
| --- | --- |
| `@kornorg/operations` | server code |
| `@kornorg/operations/testing` | your tests only; it reads files |

## Wiring

### 1. A context and a scope

The context is what every caller supplies. A scope decides who may act.

```ts
// src/operations/scope.ts
import { type AuthorizeRequest, defineScope, type OperationContext, OperationError } from "@kornorg/operations";

export type AppContext = OperationContext & { user: { id: string; name: string; role: string } };

export const defineOperation = defineScope({
	name: "account",
	roles: ["user", "admin"],
	authorize(context: AppContext, { role }: AuthorizeRequest<"user" | "admin", unknown>) {
		if (role === "admin" && context.user.role !== "admin") {
			throw new OperationError("forbidden", "Only an admin can do that.");
		}
		return context;
	},
});
```

`mapError` on the scope turns your own error classes into an `OperationError`. Any other error
is treated as a bug: callers log it and show a generic message.

### 2. Operations

```ts
// src/lib/devices/operations.ts
export const signOutDevice = defineOperation({
	name: "devices.signOut",
	description: "Sign one device out of this account.",
	role: "user",
	effect: "destructive", // or "read", "write"
	http: { method: "DELETE", path: "/devices/{id}" }, // leave out to keep it off the API
	input: z.object({ id: z.string() }),
	output: z.object({ device: z.object({ id: z.string(), name: z.string() }) }),
	async run({ actor }, { id }) {
		// Limit every query to the caller. The scope can't know which rows are theirs.
	},
	async dryRun({ actor }, { id }) {
		// Optional: the same checks and answer, without the change.
	},
});
```

- `await signOutDevice.run(context, input)` is the only way to call it. Pass `null` when nobody
  is signed in, and the input as it arrived.
- Fields missing from `output` never leave the operation. Use `timestamp()` for a `Date`.
- Lists use `pageInput`, `page(item)`, `decodeCursor()` and `toPage()`.

### 3. The registry and the API

```ts
// src/operations/registry.ts
export const registry = createRegistry<AppContext>([signOutDevice /* … */]);

// src/app/api/v1/[...path]/route.ts
const handle = createHttpHandler({
	registry,
	basePath: "/api/v1",
	authenticate: async (request) => contextFromBearerToken(request), // null when not signed in
	onError: (error, operation) => console.error(operation, error),
});
export { handle as DELETE, handle as GET, handle as PATCH, handle as POST, handle as PUT };
```

Accept bearer tokens only. If `authenticate` accepts a session cookie, another website can make
a signed-in browser call your API.

`buildOpenApi(registry, { title, version, basePath })` returns the OpenAPI document. Commit it,
and let a test compare the two.

| | |
| --- | --- |
| Errors | `{ code, error, issues?, hint? }`. `code` is for programs, `error` for people |
| Lists | `{ items, nextCursor }`, with `limit` and `cursor` |
| Dry run | Header `Dry-Run: true`, repeated on the answer. Refused when the operation has none, when the header is not `true` or `false`, and (400) when asked for in the query, as `?dryRun=true` |

Both say the sign-in is a bearer token unless told otherwise. For another kind, set them together:

```ts
createHttpHandler({ /* … */ challenge: null }); // or the value your 401 should carry
buildOpenApi(registry, {
	/* … */
	securitySchemes: { session: { type: "apiKey", in: "cookie", name: "session" } },
});
```

These only change what the API says about itself. `authenticate` still decides who gets in, and
if it reads a cookie it also has to refuse requests other websites make the browser send.

### 4. A test

```ts
import { registryProblems } from "@kornorg/operations/testing";

it("can be published", () => expect(registryProblems(registry)).toEqual([]));
```

### 5. Every operation has a command, and nothing writes around them

```ts
import { cliParityProblems, goToolNames, registryBypassProblems } from "@kornorg/operations/testing";

it("has a CLI command for every operation", () => {
	const tools = goToolNames(readFileSync("cli/operations.go", "utf8"));
	const exempt = { "billing.openPortal": "The portal is a web page, so the CLI has no use for it." };
	expect(cliParityProblems(registry, { tools, exempt })).toEqual([]);
});

it("writes only through operations", () => {
	const exempt = { "src/lib/auth.ts": "Decides who is signed in, so there is no caller yet." };
	expect(registryBypassProblems(registry, { root: process.cwd(), exempt })).toEqual([]);
});
```

`tools` can come from anywhere. A command's tool is named after its operation: `me.setName` is
`me_set_name`.

`registryBypassProblems` starts at every route handler and server action and follows their
imports, stopping at files that define operations and at exempt files. Anything else on the way
that writes with Drizzle is reported, with how it was reached. So is an operation that isn't in
the registry. Name other writing calls in `writes`, such as `[/\bbilling\.create/]`. Other
options: `sources` (default `["src"]`) and `aliases` (default `{ "@/": "src/" }`).

It reads source text, so it is a net and not a proof. It doesn't follow packages, a database
client that isn't called `db`, `tx`, `trx` or `getDb()`, or a plain writing function exported
from a file that also defines operations. The functions that define operations must be named
`define…Operation`, with `name` before any other object in the definition.

### 6. Another account, and a read-only credential

```ts
import { isolationChecks } from "@kornorg/operations/testing";

const checks = isolationChecks<AppContext>(registry, {
	attacker: () => contextFor(attacker),
	cases: {
		"devices.signOut": () => ({ id: victim.deviceId }),
		"me.setName": () => ({ name: "Someone" }),
	},
	victimData: () => rowsNaming(victim),
	secrets: () => [victim.id, victim.email, victim.deviceId],
	readOnly: () => ({ ...contextFor(attacker), readOnly: true }),
	http: {
		handle: handleApiRequest,
		baseUrl: "http://localhost:3000/api/v1",
		attacker: () => ({ authorization: `Bearer ${attacker.token}` }),
		readOnly: () => ({ authorization: `Bearer ${attacker.readOnlyToken}` }),
	},
});

it.each(checks)("$name", (check) => check.run());
```

For every operation, and again for its dry run and over HTTP, the attacker calls it and:

- the victim's data must be the same afterwards,
- the answer must contain none of `secrets()`,
- a refusal must be an `OperationError`, and not one that stops short of the data (`invalid`,
  `unauthenticated`, `two_factor_required`, `unavailable`), since that would check nothing. Where
  one of these is the real refusal, use `{ input, refusedWith: ["invalid"] }`.

A new operation is covered at once: one that needs input fails until it has a case. Only an input
of nothing, or `limit` and `cursor`, is called as it is. `{ skip: "why" }` leaves one out.

`readOnly` is for apps with credentials that may only read. Every operation that writes must then
answer `forbidden`. The package doesn't know which credentials those are, so the scope decides,
from the context and the `effect` it is given:

```ts
authorize(context, { effect }) {
	if (context.readOnly && effect !== "read") {
		throw new OperationError("forbidden", "This token may only read.");
	}
	return context;
}
```

`requestFor(operation, input, { baseUrl, headers })` builds the request a client would send, for
tests of your own.

## Scopes that depend on the input

When access depends on a record the input names, such as a team, add a second scope. It looks up
the membership and passes on what it found.

```ts
const ROLES = ["viewer", "member", "owner"] as const; // least to most
type TeamRole = (typeof ROLES)[number];
type TeamContext = AppContext & { team: { id: string; role: TeamRole } };

export const defineTeamOperation = defineScope({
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
```

- An operation of this scope whose input has no `team` doesn't compile.
- Answer `not_found` to someone who isn't a member, so they can't learn which teams exist.
- In `run`, limit queries by `team.id` from the context, never by `input.team`.
- Check **every** id in the input against the team, also where something is moved **to**. The
  scope has only checked the team.
- One query for the membership is enough. Don't redirect or render from `authorize`: it also runs
  for the API.
- Both scopes go in the same registry, as long as they start from the same `AppContext`.

## Clearing cached data

If the app caches by tag, a change made through the API has to clear that cache too. Add
`CanInvalidate` to the context, and call it after the writes:

```ts
export type AppContext = OperationContext & CanInvalidate & { user: … };

async run({ team, invalidate }, input) {
	// … write …
	invalidate(`tasks:${team.id}`);
}
```

Each interface fills it in. In Next.js 16:

| Where the context is made | `invalidate` |
| --- | --- |
| Server action | `updateTag` |
| API route | `(tag) => revalidateTag(tag, { expire: 0 })` |
| Page that only reads | `() => { throw new Error("A page can't change data."); }` |
| Script or job without a cache | `() => {}` |

Call it after the transaction has finished, and never in `dryRun`. In tests, `recordInvalidate()`
gives an `invalidate` and the `tags` it received.

## Upgrade

Before 1.0.0 a minor version may change the interface; the [changelog](CHANGELOG.md) says how.
Error codes, the error body and the list format only ever gain fields, because installed clients
read them.

## Stop using it

Each `run` is an ordinary function of a context and an input. Copy `src/` into your app and
change the imports, or move the bodies out and call them directly.
