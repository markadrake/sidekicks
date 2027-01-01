import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
	OpenAPIBackend,
	type Context,
	type Document,
	type Operation,
} from "openapi-backend";
import { describeErrors } from "./describe-errors.ts";
import { HttpError } from "./tool.ts";

export type Reply = {
	status: number;
	body: unknown;
	headers?: Record<string, string>;
};
type Schema = Record<string, unknown>;

export type ApiOperation = {
	id: string;
	description: string | undefined;
	inputSchema: Schema & { type: "object" };
	outputSchema: (Schema & { type: "object" }) | undefined;
	invoke(input: unknown): Promise<Reply>;
};

export type Tool = {
	name: string;
	operations: ApiOperation[];
	handle(request: {
		method: string;
		path: string;
		headers: Record<string, string | string[]>;
		body?: string;
	}): Promise<Reply>;
};

export const errorReply = (
	status: number,
	message: string,
	headers?: Record<string, string>,
): Reply => ({
	status,
	body: { error: message },
	headers,
});

export async function loadTools(toolsDir: string): Promise<Tool[]> {
	const entries = await readdir(toolsDir, { withFileTypes: true }).catch(
		(cause) => {
			if (cause.code === "ENOENT") return [];
			throw cause;
		},
	);
	const tools: Tool[] = [];
	const owners = new Map<string, string>();
	for (const name of entries
		.filter((e) => e.isDirectory())
		.map((e) => e.name)
		.sort()) {
		const spec = await readFile(
			join(toolsDir, name, "openapi.json"),
			"utf8",
		).catch((cause) => {
			if (cause.code === "ENOENT") return undefined;
			throw cause;
		});
		if (spec === undefined) continue;
		try {
			tools.push(
				await loadTool(name, join(toolsDir, name), JSON.parse(spec), owners),
			);
		} catch (cause) {
			throw new Error(`Tool "${name}": ${(cause as Error).message}`, { cause });
		}
	}
	return tools;
}

async function loadTool(
	name: string,
	dir: string,
	definition: Document,
	owners: Map<string, string>,
): Promise<Tool> {
	if (name === "shared") throw new Error("this folder name is reserved");
	if (!String(definition.openapi).startsWith("3.0.")) {
		throw new Error(
			`openapi.json must be OpenAPI 3.0.x, not "${definition.openapi}"`,
		);
	}
	const prefix = `/api/${name}`;
	for (const path of Object.keys(definition.paths ?? {})) {
		if (path !== prefix && !path.startsWith(`${prefix}/`))
			throw new Error(
				`path "${path}" must be ${prefix} or start with ${prefix}/`,
			);
		if (path.includes("{"))
			throw new Error(`path "${path}": path parameters are not supported yet`);
	}

	const api = new OpenAPIBackend({
		definition: inlineRefs(definition) as Document,
		strict: true,
		ignoreTrailingSlashes: false,
		ajvOpts: { verbose: true },
	});
	await api.init();
	const { handlers = {} } = await import(
		pathToFileURL(join(dir, "handlers.ts")).href
	);

	const operations = api.getOperations().map((operation) => {
		const id = operation.operationId;
		const label = `${operation.method.toUpperCase()} ${operation.path}`;
		if (!id) throw new Error(`${label} has no operationId`);
		try {
			const owner = owners.get(id);
			if (owner)
				throw new Error(`the operationId is already used by tool "${owner}"`);
			owners.set(id, name);
			if (!Object.hasOwn(handlers, id) || typeof handlers[id] !== "function")
				throw new Error("has no handler in handlers.ts");
			return buildOperation(api, operation, id, handlers[id]);
		} catch (cause) {
			throw new Error(
				`operation "${id}" (${label}): ${(cause as Error).message}`,
				{ cause },
			);
		}
	});
	for (const id of Object.keys(handlers)) {
		if (!operations.some((o) => o.id === id))
			throw new Error(`handler "${id}" matches no operation in openapi.json`);
	}

	api.register({
		validationFail: (c: Context) =>
			checked(
				api,
				c.operation as Operation,
				errorReply(400, describe(c.validation.errors, c.request.requestBody)),
			),
		notFound: () => errorReply(404, "Not found"),
		methodNotAllowed: (c: Context) => {
			const allow = c.api
				.getOperations()
				.filter((o) => o.path === c.request.path)
				.map((o) => o.method.toUpperCase());
			return errorReply(405, "Method not allowed", { allow: allow.join(", ") });
		},
	});

	return { name, operations, handle: (request) => api.handleRequest(request) };
}

function inlineRefs(node: any, root: any = node, open: string[] = []): unknown {
	if (Array.isArray(node))
		return node.map((item) => inlineRefs(item, root, open));
	if (typeof node !== "object" || node === null) return node;
	const ref = node.$ref;
	if (typeof ref === "string" && ref.startsWith("#/") && !open.includes(ref)) {
		const target = ref
			.slice(2)
			.split("/")
			.reduce((parent, key) => parent?.[key], root);
		if (target !== undefined) return inlineRefs(target, root, [...open, ref]);
	}
	return Object.fromEntries(
		Object.entries(node).map(([key, value]) => [
			key,
			inlineRefs(value, root, open),
		]),
	);
}

function buildOperation(
	api: OpenAPIBackend,
	operation: Operation,
	id: string,
	handler: (body: unknown) => unknown,
): ApiOperation {
	const { requestBody, responses } = operation as any;
	if (operation.parameters?.length)
		throw new Error(
			"path, query, header and cookie parameters are not supported yet",
		);
	if (operation.security?.length)
		throw new Error("security requirements are not supported yet");
	if (
		requestBody &&
		(requestBody.required !== true ||
			Object.keys(requestBody.content).join() !== "application/json")
	) {
		throw new Error(
			'a request body must have "required": true and application/json as its only content type',
		);
	}
	const request = requestBody?.content["application/json"].schema;
	const response = responses?.["200"]?.content?.["application/json"]?.schema;
	if (requestBody && !request)
		throw new Error("the request body has no schema");
	if (!response)
		throw new Error("there is no 200 application/json response schema");

	const inputSchema = request
		? toJsonSchema(request)
		: { type: "object", properties: {} };
	if (inputSchema.type !== "object")
		throw new Error(
			'the request body schema must have "type": "object" (MCP arguments are an object)',
		);
	const outputSchema = toJsonSchema(response);
	api.validateResponse(null, operation, 200);

	const run = async (input: unknown): Promise<Reply> => {
		let reply: Reply;
		try {
			reply = {
				status: 200,
				body: await handler(requestBody ? input : undefined),
			};
		} catch (cause) {
			if (cause instanceof HttpError)
				reply = errorReply(cause.status, cause.message);
			else {
				console.error(cause);
				reply = errorReply(500, "Internal error");
			}
		}
		return checked(api, operation, reply);
	};
	api.register(id, (c: Context) => run(c.request.requestBody));

	return {
		id,
		description: operation.summary ?? operation.description,
		inputSchema: inputSchema as ApiOperation["inputSchema"],
		outputSchema:
			outputSchema.type === "object"
				? (outputSchema as ApiOperation["outputSchema"])
				: undefined,
		async invoke(input) {
			const { errors } = api.validator.validateRequest(
				{
					method: operation.method,
					path: operation.path,
					headers: { "content-type": "application/json" },
					body: input as object,
				},
				operation,
			);
			return errors
				? checked(api, operation, errorReply(400, describe(errors, input)))
				: run(input);
		},
	};
}

const describe = (
	errors: Context["validation"]["errors"],
	body: unknown,
): string => describeErrors(errors ?? [], body, "/requestBody");

function checked(
	api: OpenAPIBackend,
	operation: Operation,
	reply: Reply,
): Reply {
	const body = JSON.parse(JSON.stringify(reply.body) ?? "null");
	const { errors } = api.validateResponse(body, operation, reply.status);
	if (!errors) return { ...reply, body };
	console.error(
		`Response of "${operation.operationId}" does not match the spec:`,
		describeErrors(errors, body),
	);
	return errorReply(500, "Response does not match the spec");
}

function toJsonSchema(schema: unknown): Schema {
	return JSON.parse(
		JSON.stringify(schema, (_key, value) =>
			value?.nullable === true && typeof value.type === "string"
				? { ...value, type: [value.type, "null"], nullable: undefined }
				: value,
		),
	);
}
