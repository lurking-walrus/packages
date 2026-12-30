import { z } from "zod/v4";
import type { CanInvalidate, OperationContext } from "./define";
import { endpointOf } from "./endpoint";
import type { OperationRegistry } from "./registry";

export {
	type IsolationCase,
	type IsolationCheck,
	type IsolationOptions,
	isolationChecks,
} from "./isolation";
export {
	type BypassOptions,
	type CliParityOptions,
	cliParityProblems,
	goToolNames,
	registryBypassProblems,
} from "./parity";
export { requestFor } from "./request";

/**
 * What an app's own test runs to prove its registry can be turned into an API and a client.
 * Returns one line per problem, so `expect(registryProblems(registry)).toEqual([])` shows all
 * of them. Not called at startup: building every JSON Schema is wasted work in production.
 */
export function registryProblems<Context extends OperationContext>(
	registry: OperationRegistry<Context>,
): string[] {
	const problems: string[] = [];
	for (const operation of registry.operations) {
		const { name, description, input, output } = operation;
		if (description.trim().length < 20) {
			problems.push(`${name}: describe what it does and when to use it`);
		}
		for (const [label, schema, io] of [
			["input", input, "input"],
			["output", output, "output"],
		] as const) {
			try {
				// A reference points inside this one schema, so it would dangle in the API document.
				if (JSON.stringify(z.toJSONSchema(schema, { io })).includes('"$ref"')) {
					problems.push(`${name}: ${label}: a recursive schema can't be published`);
				}
			} catch (error) {
				problems.push(`${name}: ${label}: ${error instanceof Error ? error.message : error}`);
			}
		}
		if ("items" in output.shape && !("nextCursor" in output.shape && "cursor" in input.shape)) {
			problems.push(`${name}: a list needs pageInput and page()`);
		}
		try {
			endpointOf(operation);
		} catch (error) {
			problems.push(error instanceof Error ? error.message : String(error));
		}
	}
	return problems;
}

/** An `invalidate` for a test's context that records the tags instead of clearing a cache. */
export function recordInvalidate(): CanInvalidate & { tags: string[] } {
	const tags: string[] = [];
	return { tags, invalidate: (tag) => void tags.push(tag) };
}
