import {
	createMcpHandler,
	ProtocolError,
	ProtocolErrorCode,
	Server,
} from "@modelcontextprotocol/server";
import { toNodeHandler } from "@modelcontextprotocol/node";
import type { ApiOperation } from "./load-tools.ts";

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
					return {
						content: [{ type: "text", text: JSON.stringify(body) }],
						structuredContent: operation.outputSchema
							? (body as Record<string, unknown>)
							: undefined,
					};
				});
				return server;
			},
			{ maxRequestBodySize },
		),
	);
}
