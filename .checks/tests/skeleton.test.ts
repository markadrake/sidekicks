import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	Client,
	StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { createApp } from "../../src/server/app.ts";

let temp: string;
let server: Server;
let base: string;

before(async () => {
	temp = await mkdtemp(join(tmpdir(), "sidekicks-"));
	server = await createApp(join(temp, "none"));
	await once(server.listen(0, "127.0.0.1"), "listening");
	base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
	server.closeAllConnections();
	server.close();
	await rm(temp, { recursive: true, force: true });
});

test("home page and shared assets (needs `npm run build`)", async () => {
	for (const [path, type] of [
		["/", "text/html"],
		["/shared/tokens.css", "text/css"],
		["/shared/site-header.css", "text/css"],
		["/shared/site-header.js", "text/javascript"],
		["/shared/tool-menu.css", "text/css"],
		["/shared/tool-menu.js", "text/javascript"],
		["/shared/generated/icons.js", "text/javascript"],
	]) {
		const response = await fetch(base + path);
		assert.equal(response.status, 200, path);
		assert.ok(response.headers.get("content-type")!.startsWith(type!), path);
	}
});

test("a page file added while the server runs is served", async () => {
	const url = `${base}/late/added.css`;
	assert.equal((await fetch(url)).status, 404);
	const client = join(temp, "none", "late", "client");
	await mkdir(client, { recursive: true });
	await writeFile(join(client, "added.css"), "p {}");
	const response = await fetch(url);
	assert.equal(response.status, 200);
	assert.equal(await response.text(), "p {}");
});

test("a tool page is served", async () => {
	const app = await createApp();
	await once(app.listen(0, "127.0.0.1"), "listening");
	try {
		const { port } = app.address() as AddressInfo;
		const response = await fetch(
			`http://127.0.0.1:${port}/ad-creative-designer/`,
		);
		assert.equal(response.status, 200);
		assert.match(await response.text(), /<tool-menu>/);
	} finally {
		app.closeAllConnections();
		app.close();
	}
});

test("unknown paths are 404 JSON", async () => {
	for (const path of [
		"/nothing",
		"/api/nothing",
		"/shared/%2e%2e/%2e%2e/package.json",
	]) {
		const response = await fetch(base + path);
		assert.equal(response.status, 404, path);
		assert.deepEqual(await response.json(), { error: "Not found" });
	}
});

test("a body over 32 MiB is 413 JSON", async () => {
	const response = await fetch(`${base}/api/nothing`, {
		method: "POST",
		body: "a".repeat(32 * 1024 * 1024 + 1),
	});
	assert.equal(response.status, 413);
	assert.deepEqual(await response.json(), { error: "Body is too large" });
});

test("forged Host or Origin is refused", async () => {
	const status = (path: string, headers: Record<string, string>) =>
		new Promise<number>((resolve, reject) => {
			request(base + path, { headers }, (res) => {
				res.resume();
				resolve(res.statusCode!);
			})
				.on("error", reject)
				.end();
		});
	for (const path of ["/", "/mcp", "/api/nothing"]) {
		assert.equal(await status(path, { host: "evil.example" }), 403, path);
		assert.equal(
			await status(path, { origin: "http://evil.example" }),
			403,
			path,
		);
	}
});

test("MCP client connects and lists zero tools", async () => {
	const client = new Client({ name: "test", version: "0.1.0" });
	await client.connect(
		new StreamableHTTPClientTransport(new URL("/mcp", base)),
	);
	assert.deepEqual((await client.listTools()).tools, []);
	await client.close();
});

const operation = (operationId?: string) => ({
	operationId,
	responses: {
		"200": {
			description: "ok",
			content: { "application/json": { schema: { type: "object" } } },
		},
	},
});
const spec = (
	name: string,
	pathItem: object = { get: operation("ping") },
	openapi = "3.0.3",
) => ({
	openapi,
	info: { title: name, version: "1" },
	paths: { [`/api/${name}`]: pathItem },
});
const handlers = (...ids: string[]) =>
	`export const handlers = { ${ids.map((id) => `${id}: () => ({})`).join(", ")} };`;

async function toolsDir(
	tools: Record<string, [spec: object, handlers: string]>,
): Promise<string> {
	const dir = await mkdtemp(join(temp, "tools-"));
	for (const [name, [definition, code]] of Object.entries(tools)) {
		await mkdir(join(dir, name));
		await writeFile(
			join(dir, name, "openapi.json"),
			JSON.stringify(definition),
		);
		await writeFile(join(dir, name, "handlers.ts"), code);
	}
	return dir;
}

test("the fixture the failure cases are built from starts", async () => {
	await createApp(await toolsDir({ one: [spec("one"), handlers("ping")] }));
});

const failures: [
	title: string,
	tools: Parameters<typeof toolsDir>[0],
	message: RegExp,
][] = [
	[
		"no operationId",
		{ one: [spec("one", { get: operation() }), handlers()] },
		/Tool "one": GET \/api\/one has no operationId/,
	],
	[
		"no handler",
		{ one: [spec("one"), handlers()] },
		/Tool "one": operation "ping".*has no handler/,
	],
	[
		"extra handler",
		{ one: [spec("one"), handlers("ping", "pong")] },
		/Tool "one": handler "pong" matches no operation/,
	],
	[
		"duplicate operationId",
		{
			one: [spec("one"), handlers("ping")],
			two: [spec("two"), handlers("ping")],
		},
		/Tool "two": operation "ping".*already used by tool "one"/,
	],
	...["path", "query", "header", "cookie"].map(
		(place): (typeof failures)[number] => [
			`${place} parameter`,
			{
				one: [
					spec("one", {
						get: {
							...operation("ping"),
							parameters: [
								{
									name: "a",
									in: place,
									required: true,
									schema: { type: "string" },
								},
							],
						},
					}),
					handlers("ping"),
				],
			},
			/Tool "one": operation "ping".*parameters are not supported yet/,
		],
	),
	[
		"OpenAPI 3.1",
		{ one: [spec("one", undefined, "3.1.0"), handlers("ping")] },
		/Tool "one": .*must be OpenAPI 3\.0\.x, not "3\.1\.0"/,
	],
	[
		"path outside the prefix",
		{ one: [spec("other"), handlers("ping")] },
		/Tool "one": path "\/api\/other" must be \/api\/one/,
	],
	[
		"path sharing only the first letters",
		{ one: [spec("onex"), handlers("ping")] },
		/Tool "one": path "\/api\/onex" must be/,
	],
];

for (const [title, tools, message] of failures) {
	test(`startup fails: ${title}`, async () => {
		await assert.rejects(createApp(await toolsDir(tools)), message);
	});
}
