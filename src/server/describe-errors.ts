import type { Context } from "openapi-backend";

type ValidationError = NonNullable<Context["validation"]["errors"]>[number];
type Value = Record<string, any> | undefined;

export function describeErrors(
	errors: ValidationError[],
	root: unknown,
	prefix = "",
): string {
	const dropped = new Set<ValidationError>();
	const unmatched = new Map<ValidationError, unknown[]>();
	for (const error of errors) {
		const kinds = kindsOf(error);
		if (!kinds || dropped.has(error)) continue;
		const data = (error as any).data;
		const match = kinds.indexOf(data?.kind);
		for (const other of errors) {
			const under =
				other.schemaPath.startsWith(`${error.schemaPath}/`) &&
				`${other.instancePath}/`.startsWith(`${error.instancePath}/`);
			if (
				under &&
				!other.schemaPath.startsWith(`${error.schemaPath}/${match}/`)
			)
				dropped.add(other);
		}
		if (match < 0 && typeof data === "object" && data && !Array.isArray(data))
			unmatched.set(error, kinds);
		else if (match < 0) error.message = "must be object";
		else dropped.add(error);
	}
	const lines = errors
		.filter((error) => !dropped.has(error))
		.map((error) => line(error, root, prefix, unmatched.get(error)));
	return [...new Set(lines)].join("\n");
}

function kindsOf({
	keyword,
	schema,
}: ValidationError & { schema?: any }): unknown[] | undefined {
	if (keyword !== "oneOf") return;
	const kinds = schema.map((branch: any) => {
		const values = branch.properties?.kind?.enum;
		return values?.length === 1 ? values[0] : undefined;
	});
	return kinds.includes(undefined) ? undefined : kinds;
}

function line(
	error: ValidationError,
	root: unknown,
	prefix: string,
	kinds: unknown[] | undefined,
): string {
	const params = error.params as any;
	const path = error.instancePath
		.slice(prefix.length)
		.split("/")
		.slice(1)
		.map((part) => part.replaceAll("~1", "/").replaceAll("~0", "~"));
	let message = error.message ?? "is invalid";
	let onField = true;
	if (error.keyword === "parse") {
		message = `is not valid JSON: ${message}`;
	} else if (kinds) {
		path.push("kind");
		message = `must be one of ${kinds.join(", ")}`;
	} else if (error.keyword === "required") {
		onField = false;
		message = `missing property "${params.missingProperty}"`;
	} else if (error.keyword === "additionalProperties") {
		onField = false;
		message = `unknown property "${params.additionalProperty}"`;
	} else if (error.keyword === "enum") {
		message = `must be one of ${params.allowedValues.join(", ")}`;
	} else if (error.keyword === "type" || message === "must be object") {
		message = message.replace(
			/^must be (.*)$/,
			(_, types: string) =>
				`must be ${types
					.split(",")
					.map((type) =>
						type === "null"
							? type
							: `${/^[aio]/.test(type) ? "an" : "a"} ${type}`,
					)
					.join(" or ")}`,
		);
	}

	const values: Value[] = [root as Value];
	const names = path.map((part) => {
		const parent = values.at(-1);
		values.push(parent?.[part]);
		return Array.isArray(parent) ? `[${part}]` : `.${part}`;
	});
	const join = (from: number, to: number) =>
		names.slice(from, to).join("").replace(/^\./, "");
	const isItem = (i: number) => Array.isArray(values[i - 1]);
	if (onField && isItem(path.length)) onField = false;
	const end = path.length - (onField ? 1 : 0);

	let subject = end;
	while (
		subject > 0 &&
		!(isItem(subject) && typeof values[subject]?.kind === "string")
	)
		subject--;
	if (kinds && subject === path.length - 1) subject = 0;
	const at = subject || end;

	let location = join(0, at);
	if (at > 0 && isItem(at)) {
		const id = values[at]?.id;
		const label = [
			subject ? values[at]?.kind : undefined,
			path[at - 2]?.replace(/s$/, ""),
			typeof id === "string" ? JSON.stringify(id) : undefined,
		];
		if (subject || label[2])
			location += ` (${label.filter(Boolean).join(" ")})`;
	}

	const rest = join(at, path.length);
	const text = onField
		? `${rest} ${message}`.trim()
		: rest
			? `${message} in ${rest}`
			: message;
	if (location) return `${location}: ${text}`;
	return rest || !onField ? text : `request ${text}`;
}
