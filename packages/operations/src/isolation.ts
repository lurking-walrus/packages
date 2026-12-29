import type { AnyOperation, OperationContext, RunOptions } from "./define";
import { endpointOf } from "./endpoint";
import { OperationError } from "./errors";
import { NO_ADDRESS } from "./http";
import type { OperationRegistry } from "./registry";
import { requestFor } from "./request";

type Awaitable<T> = T | Promise<T>;

/**
 * How one operation is called as the other account: the input, with the victim's ids wherever
 * an id fits. `refusedWith` adds codes that are a real refusal for this operation, and `skip`
 * says why it isn't checked at all.
 */
export type IsolationCase =
	| (() => Awaitable<Record<string, unknown>>)
	| {
			input: () => Awaitable<Record<string, unknown>>;
			refusedWith?: OperationError["code"][];
	  }
	| { skip: string };

export type IsolationOptions<Context extends OperationContext> = {
	/** Another account than the victim's, allowed to do everything on its own data. */
	attacker: () => Awaitable<Context>;
	/** By operation name. Needed for each one whose input has more than `limit` and `cursor`. */
	cases?: Record<string, IsolationCase>;
	/** Everything the victim owns, as stored. It must be the same after each call. */
	victimData: () => Awaitable<unknown>;
	/** Text no answer may contain: the victim's ids, email, names of things. */
	secrets: () => Awaitable<string[]>;
	/**
	 * The attacker's own account through a credential that may only read. Every operation that
	 * writes must answer `forbidden`. Leave out when the app has no such credential.
	 */
	readOnly?: () => Awaitable<Context>;
	/** Repeats the checks through the API, for operations with an address. */
	http?: {
		/** From `createHttpHandler`, or the app's own route. */
		handle: (request: Request) => Promise<Response>;
		baseUrl: string;
		attacker: () => Awaitable<Record<string, string>>;
		readOnly?: () => Awaitable<Record<string, string>>;
	};
};

export type IsolationCheck = { name: string; run(): Promise<void> };

/** Codes that mean the call was turned away before it got near anyone's data. */
const NEVER_ARRIVED = ["invalid", "unauthenticated", "two_factor_required", "unavailable"];

type Outcome = { answer: unknown; code?: string };
type Call = (input: Record<string, unknown>, options: RunOptions) => Promise<Outcome>;

/**
 * Cross-account and read-only checks for **every** operation in the registry, so a new one is
 * covered the day it is added. Returns the checks for the app's test runner:
 *
 *   it.each(isolationChecks(registry, options))("$name", (check) => check.run());
 *
 * An operation that needs input and has no case fails. The options' functions are only called
 * when a check runs, so they may use what `beforeAll` made.
 */
export function isolationChecks<Context extends OperationContext>(
	registry: OperationRegistry<Context>,
	options: IsolationOptions<Context>,
): IsolationCheck[] {
	const { cases = {}, http } = options;
	const checks: IsolationCheck[] = [
		{
			name: "every case names an operation",
			async run() {
				const unknown = Object.keys(cases).filter((name) => !registry.get(name));
				if (unknown.length > 0) throw new Error(`No operation is called ${unknown.join(", ")}.`);
			},
		},
	];

	for (const operation of registry.operations) {
		const { name, effect } = operation;
		const given = cases[name];
		if (given && typeof given === "object" && "skip" in given) {
			checks.push({
				name: `${name}: skipped`,
				async run() {
					if (given.skip.trim().length < 20) throw new Error(`Say why ${name} isn't checked.`);
				},
			});
			continue;
		}
		const input = async () => {
			if (given) return await (typeof given === "function" ? given : given.input)();
			const fields = Object.keys(operation.input.shape);
			if (fields.every((field) => field === "limit" || field === "cursor")) return {};
			throw new Error(`Add a case for ${name}: how to call it with the victim's ids.`);
		};
		const refusedWith: string[] = (typeof given === "object" && given.refusedWith) || [];

		const direct = (context: () => Awaitable<Context>): Call => {
			return async (values, run) => call(operation, await context(), values, run);
		};
		const ways: { way: string; attacker: Call; readOnly?: Call }[] = [
			{
				way: "",
				attacker: direct(options.attacker),
				readOnly: options.readOnly && direct(options.readOnly),
			},
		];
		if (http && endpointOf(operation)) {
			const overHttp = (headers: () => Awaitable<Record<string, string>>): Call => {
				return async (values, run) =>
					fetched(http.handle, operation, values, {
						baseUrl: http.baseUrl,
						headers: await headers(),
						dryRun: run.dryRun,
					});
			};
			ways.push({
				way: " over HTTP",
				attacker: overHttp(http.attacker),
				readOnly: http.readOnly && overHttp(http.readOnly),
			});
		}

		/** Runs the call and fails if the victim's data changed. */
		const untouched = async (send: () => Promise<Outcome>) => {
			const before = asText(await options.victimData());
			const outcome = await send();
			if (asText(await options.victimData()) !== before) {
				throw new Error(`${name} changed the victim's data.`);
			}
			return outcome;
		};

		for (const { way, attacker, readOnly } of ways) {
			if (readOnly && effect !== "read") {
				checks.push({
					name: `${name}: read-only credential${way}`,
					async run() {
						// The attacker's own data may be named here: the refusal must come first anyway.
						const values = await input();
						const { answer, code } = await untouched(() => readOnly(values, {}));
						if (code !== "forbidden") {
							throw new Error(
								`${name} (${effect}) must answer "forbidden" to a read-only credential, not ${
									code ? `"${code}": ${asText(answer)}` : "run"
								}.`,
							);
						}
					},
				});
			}
			// The call that changes things goes last, so a mistake in it can't hide one in the others.
			const runs: [string, RunOptions][] = [["", {}]];
			if (operation.supportsDryRun && effect !== "read") {
				runs.unshift([", dry run", { dryRun: true }]);
			}
			for (const [kind, run] of runs) {
				checks.push({
					name: `${name}: another account${way}${kind}`,
					async run() {
						const values = await input();
						const secrets = (await options.secrets()).filter(Boolean);
						if (secrets.length === 0) throw new Error("secrets() returned nothing to look for.");
						const { answer, code } = await untouched(() => attacker(values, run));
						if (code && NEVER_ARRIVED.includes(code) && !refusedWith.includes(code)) {
							throw new Error(
								`${name} answered "${code}" before reaching any data, so nothing was checked: ${asText(answer)}`,
							);
						}
						const text = asText(answer).toLowerCase();
						const leaked = secrets.filter((secret) => text.includes(secret.toLowerCase()));
						if (leaked.length > 0) {
							throw new Error(`${name} answered with the victim's ${leaked.join(", ")}.`);
						}
					},
				});
			}
		}
	}
	return checks;
}

async function call<Context extends OperationContext>(
	operation: AnyOperation<Context>,
	context: Context,
	input: Record<string, unknown>,
	options: RunOptions,
): Promise<Outcome> {
	try {
		return { answer: await operation.run(context, input, options) };
	} catch (error) {
		if (!(error instanceof OperationError)) {
			throw new Error(`${operation.name} threw instead of refusing: ${String(error)}`, {
				cause: error,
			});
		}
		const { code, message, issues, hint } = error;
		return { code, answer: { error: message, issues, hint } };
	}
}

async function fetched<Context extends OperationContext>(
	handle: (request: Request) => Promise<Response>,
	operation: AnyOperation<Context>,
	input: Record<string, unknown>,
	options: Parameters<typeof requestFor>[2],
): Promise<Outcome> {
	const response = await handle(requestFor(operation, input, options)!);
	const text = await response.text();
	if (response.ok) return { answer: text };
	let body: { code?: string; error?: string } = {};
	try {
		body = JSON.parse(text);
	} catch {}
	// Anything else than a refusal with a code is a crash or a route that isn't the API's.
	if (!body.code || body.code === "internal" || body.error === NO_ADDRESS) {
		throw new Error(`${operation.name} over HTTP answered ${response.status}: ${text}`);
	}
	return { code: body.code, answer: text };
}

/** Comparable and searchable text of anything a row or an answer can hold. */
function asText(value: unknown): string {
	if (typeof value === "string") return value;
	return (
		JSON.stringify(value, (_key, item) => {
			if (typeof item === "bigint") return item.toString();
			if (item instanceof Map || item instanceof Set) return [...item];
			return item;
		}) ?? ""
	);
}
