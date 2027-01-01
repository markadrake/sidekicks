import {
	createMcpHandler,
	ProtocolError,
	ProtocolErrorCode,
	Server,
} from "@modelcontextprotocol/server";
import { toNodeHandler } from "@modelcontextprotocol/node";
import type { ApiOperation } from "./load-tools.ts";

type JsonSchema = {
	properties?: Record<string, JsonSchema>;
	required?: string[];
	items?: JsonSchema;
};
type Picture = { type: "image"; data: string; mimeType: string };

const pictureTypes = ["image/png", "image/jpeg", "image/webp", "image/gif"];

function withoutPictures(
	value: unknown,
	schema: JsonSchema | undefined,
	found: Picture[],
): unknown {
	if (Array.isArray(value))
		return value.map((item) => withoutPictures(item, schema?.items, found));
	if (typeof value !== "object" || value === null) return value;
	const { data, mediaType } = value as Record<string, unknown>;
	const picture =
		typeof data === "string" &&
		typeof mediaType === "string" &&
		pictureTypes.includes(mediaType) &&
		!schema?.required?.includes("data");
	if (picture) found.push({ type: "image", data, mimeType: mediaType });
	return Object.fromEntries(
		Object.entries(value)
			.filter(([key]) => !(picture && key === "data"))
			.map(([key, inner]) => [
				key,
				withoutPictures(inner, schema?.properties?.[key], found),
			]),
	);
}

export function mcpHandler(
	operations: ApiOperation[],
	maxRequestBodySize: number,
) {
	const byId = new Map(
		operations.map((operation) => [operation.id, operation]),
	);
	return toNodeHandler(
		createMcpHandler(
			() => {
				const server = new Server(
					{ name: "sidekicks", version: "0.1.0" },
					{ capabilities: { tools: {} } },
				);
				server.setRequestHandler("tools/list", () => ({
					tools: operations.map(
						({ id, description, inputSchema, outputSchema }) => ({
							name: id,
							description,
							inputSchema,
							outputSchema,
						}),
					),
				}));
				server.setRequestHandler("tools/call", async ({ params }) => {
					const operation = byId.get(params.name);
					if (!operation)
						throw new ProtocolError(
							ProtocolErrorCode.InvalidParams,
							`Tool ${params.name} not found`,
						);
					const { status, body } = await operation.invoke(
						params.arguments ?? {},
					);
					if (status !== 200)
						return {
							content: [
								{ type: "text", text: (body as { error: string }).error },
							],
							isError: true,
						};
					const pictures: Picture[] = [];
					const rest = withoutPictures(
						body,
						operation.outputSchema as JsonSchema | undefined,
						pictures,
					);
					return {
						content: [
							{ type: "text", text: JSON.stringify(rest) },
							...pictures,
						],
						structuredContent: operation.outputSchema
							? (rest as Record<string, unknown>)
							: undefined,
					};
				});
				return server;
			},
			{ maxRequestBodySize },
		),
	);
}
