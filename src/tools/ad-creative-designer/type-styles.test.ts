import assert from "node:assert/strict";
import { once } from "node:events";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import {
	Client,
	StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { createApp } from "../../server/app.ts";

let server: Server;
let base: string;

before(async () => {
	assert.equal(process.env.SIDEKICKS_DB, ":memory:", "run with `npm test`");
	server = await createApp();
	await once(server.listen(0, "127.0.0.1"), "listening");
	base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => {
	server.closeAllConnections();
	server.close();
});

async function call(body?: object) {
	const response = await fetch(`${base}/api/ad-creative-designer/type-styles`, {
		method: body ? "POST" : "GET",
		headers: { "content-type": "application/json" },
		body: body && JSON.stringify(body),
	});
	return { status: response.status, body: await response.json() };
}

const headline = {
	name: "Headline",
	font: "Inter",
	weight: 700,
	size: 72,
	lineHeight: 0.95,
	letterSpacing: -2,
	color: "#102040",
	align: "left",
};
const caption = {
	name: "Caption",
	font: "Inter",
	weight: 400,
	size: 28,
	lineHeight: 1.2,
	color: "#0b6e4f",
	align: "center",
};

test("type styles are saved in order and replaced as a whole", async () => {
	assert.deepEqual((await call()).body, { styles: [] });
	for (const styles of [[headline, caption], [caption], []]) {
		const saved = await call({ styles });
		assert.equal(saved.status, 200);
		assert.deepEqual(saved.body, { styles });
		assert.deepEqual((await call()).body, { styles });
	}
});

test("an invalid type style is refused and the saved ones are kept", async () => {
	await call({ styles: [caption] });
	for (const bad of [
		{},
		{ styles: [{ ...headline, name: "" }] },
		{ styles: [{ ...headline, color: "navy" }] },
		{ styles: [{ ...headline, align: "justify" }] },
		{ styles: [{ ...headline, weight: 1000 }] },
		{ styles: [{ ...caption, extra: true }] },
	])
		assert.equal((await call(bad)).status, 400);
	assert.deepEqual((await call()).body, { styles: [caption] });
});

test("MCP saves and gets type styles", async () => {
	const client = new Client({ name: "test", version: "0.1.0" });
	await client.connect(
		new StreamableHTTPClientTransport(new URL("/mcp", base)),
	);
	const run = async (name: string, args: Record<string, unknown> = {}) =>
		(await client.callTool({ name, arguments: args })).structuredContent;

	const typeStyles = { styles: [headline] };
	assert.deepEqual(await run("saveTypeStyles", typeStyles), typeStyles);
	assert.deepEqual(await run("getTypeStyles"), typeStyles);
	await client.close();
});
