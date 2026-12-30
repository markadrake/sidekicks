import {
	createServer,
	type IncomingMessage,
	type Server,
	type ServerResponse,
} from "node:http";
import { fileURLToPath } from "node:url";
import {
	localhostHostValidation,
	localhostOriginValidation,
} from "@modelcontextprotocol/node";
import { errorReply, loadTools } from "./load-tools.ts";
import { mcpHandler } from "./mcp.ts";
import { sendJson, staticFiles } from "./static.ts";

const MAX_BODY = 1024 * 1024;

async function readBody(req: IncomingMessage): Promise<string | undefined> {
	const chunks: Buffer[] = [];
	let size = 0;
	for await (const chunk of req) {
		size += chunk.length;
		if (size <= MAX_BODY) chunks.push(chunk);
	}
	return size > MAX_BODY ? undefined : Buffer.concat(chunks).toString("utf8");
}

export async function createApp(
	toolsDir: string = fileURLToPath(new URL("../tools", import.meta.url)),
): Promise<Server> {
	const tools = await loadTools(toolsDir);
	const byName = new Map(tools.map((tool) => [tool.name, tool]));
	const mcp = mcpHandler(
		tools.flatMap((tool) => tool.operations),
		MAX_BODY,
	);
	const serveStatic = await staticFiles(toolsDir, [...byName.keys()]);
	const hostAllowed = localhostHostValidation();
	const originAllowed = localhostOriginValidation();

	async function handle(
		req: IncomingMessage,
		res: ServerResponse,
	): Promise<void> {
		if (!hostAllowed(req, res) || !originAllowed(req, res)) return;
		const path = (req.url ?? "/").split("?", 1)[0]!;
		if (path === "/mcp") return mcp(req, res);
		if (await serveStatic(req, res, path)) return;

		const body = await readBody(req);
		if (body === undefined)
			return sendJson(res, 413, { error: "Body is too large" });
		const tool = byName.get(/^\/api\/([^/]+)/.exec(path)?.[1] ?? "");
		const reply = tool
			? await tool.handle({
					method: req.method!,
					path,
					headers: req.headers as Record<string, string | string[]>,
					body: body || undefined,
				})
			: errorReply(404, "Not found");
		sendJson(res, reply.status, reply.body, reply.headers);
	}

	return createServer((req, res) => {
		handle(req, res).catch((cause) => {
			console.error(cause);
			if (res.headersSent) res.destroy();
			else sendJson(res, 500, { error: "Internal error" });
		});
	});
}
