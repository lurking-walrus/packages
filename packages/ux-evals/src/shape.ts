// The small JSON Schema checker both result validators use.

export type ShapeCode = "shape" | "unknown_criterion" | "bad_verdict";

export interface ShapeProblem {
	code: ShapeCode;
	path: string;
	message: string;
}

export interface Schema {
	type?: string | readonly string[];
	enum?: readonly unknown[];
	required?: readonly string[];
	properties?: Readonly<Record<string, Schema>>;
	additionalProperties?: boolean;
	items?: Schema;
	minItems?: number;
}

export const isObject = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

function typeOf(value: unknown): string {
	if (value === null) return "null";
	if (Array.isArray(value)) return "array";
	return Number.isInteger(value) ? "integer" : typeof value;
}

/** Only the keywords the result schemas need checked here, so there is no validator to depend on. */
export function checkShape(
	value: unknown,
	schema: Schema,
	path: string,
	problems: { push(problem: ShapeProblem): unknown },
): void {
	const add = (message: string, code: ShapeCode = "shape", at = path) =>
		problems.push({ code, path: at, message });
	const types = schema.type === undefined ? [] : [schema.type].flat();
	if (types.length && !types.includes(typeOf(value))) {
		add(`must be ${types.join(" or ")}, not ${typeOf(value)}`);
		return;
	}
	if (schema.enum && !schema.enum.includes(value)) {
		const key = path.slice(path.lastIndexOf(".") + 1);
		const code =
			key === "criterion" || key === "id"
				? "unknown_criterion"
				: key === "verdict"
					? "bad_verdict"
					: "shape";
		add(`${JSON.stringify(value)} is not an allowed value`, code);
	}
	if (Array.isArray(value)) {
		if (value.length < (schema.minItems ?? 0)) add(`needs at least ${schema.minItems} item`);
		if (schema.items) {
			for (const [i, item] of value.entries()) {
				checkShape(item, schema.items, `${path}[${i}]`, problems);
			}
		}
	}
	if (isObject(value) && schema.properties) {
		const at = (key: string) => (path ? `${path}.${key}` : key);
		for (const key of schema.required ?? []) {
			if (!Object.hasOwn(value, key)) add("is required", "shape", at(key));
		}
		for (const [key, child] of Object.entries(value)) {
			const known = Object.hasOwn(schema.properties, key) ? schema.properties[key] : undefined;
			if (known) checkShape(child, known, at(key), problems);
			else if (schema.additionalProperties === false) add("is not allowed", "shape", at(key));
		}
	}
}

export const filled = (value: unknown): value is string =>
	typeof value === "string" && value.trim() !== "";

export const squash = (text: string) => text.replace(/\s+/g, " ").trim();
