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
	const response = await fetch(`${base}/api/ad-creative-designer/palette`, {
		method: body ? "POST" : "GET",
		headers: { "content-type": "application/json" },
		body: body && JSON.stringify(body),
	});
	return { status: response.status, body: await response.json() };
}

const green = { name: "Brand green", color: "#0b6e4f" };
const navy = { name: "Navy", color: "#102040" };
const gold = { name: "Gold", color: "#F4B342" };

test("the palette is saved in order and replaced as a whole", async () => {
	assert.deepEqual((await call()).body, { colors: [] });
	for (const colors of [[green, navy, gold], [gold, green], []]) {
		const saved = await call({ colors });
		assert.equal(saved.status, 200);
		assert.deepEqual(saved.body, { colors });
		assert.deepEqual((await call()).body, { colors });
	}
});

test("an invalid palette is refused and the saved one is kept", async () => {
	await call({ colors: [green] });
	for (const bad of [
		{},
		{ colors: [{ name: "Red", color: "red" }] },
		{ colors: [{ color: "#000000" }] },
		{ colors: [{ ...navy, extra: true }] },
	])
		assert.equal((await call(bad)).status, 400);
	assert.deepEqual((await call()).body, { colors: [green] });
});

test("MCP saves and gets the palette", async () => {
	const client = new Client({ name: "test", version: "0.1.0" });
	await client.connect(
		new StreamableHTTPClientTransport(new URL("/mcp", base)),
	);
	const run = async (name: string, args: Record<string, unknown> = {}) =>
		(await client.callTool({ name, arguments: args })).structuredContent;

	const palette = { colors: [navy, green] };
	assert.deepEqual(await run("savePalette", palette), palette);
	assert.deepEqual(await run("getPalette"), palette);
	await client.close();
});
