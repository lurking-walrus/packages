import type { AnyOperation, OperationContext } from "./define";
import { DRY_RUN_HEADER, endpointOf } from "./endpoint";

/** The request a client sends to call an operation, or null when the API doesn't offer it. */
export function requestFor<Context extends OperationContext>(
	operation: AnyOperation<Context>,
	input: Record<string, unknown>,
	options: { baseUrl: string; headers?: Record<string, string>; dryRun?: boolean },
): Request | null {
	const endpoint = endpointOf(operation);
	if (!endpoint) return null;
	const rest = { ...input };
	const path = endpoint.segments.map(({ value, param }) => {
		if (!param) return value;
		delete rest[value];
		return encodeURIComponent(String(input[value]));
	});
	const url = new URL(`${options.baseUrl}/${path.join("/")}`);
	if (!endpoint.hasBody) {
		for (const [key, value] of Object.entries(rest)) {
			for (const one of [value].flat()) url.searchParams.append(key, String(one));
		}
	}
	return new Request(url, {
		method: endpoint.method,
		headers: {
			"content-type": "application/json",
			...(options.dryRun ? { [DRY_RUN_HEADER]: "true" } : {}),
			...options.headers,
		},
		body: endpoint.hasBody ? JSON.stringify(rest) : undefined,
	});
}
