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
import { findBrowser } from "./browser.ts";

let server: Server;
let base: string;
let client: Client;

before(async () => {
	assert.equal(process.env.SIDEKICKS_DB, ":memory:", "run with `npm test`");
	server = await createApp();
	await once(server.listen(0, "127.0.0.1"), "listening");
	base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	client = new Client({ name: "test", version: "0.0.0" });
	await client.connect(
		new StreamableHTTPClientTransport(new URL(`${base}/mcp`)),
	);
});
after(async () => {
	await client.close();
	server.closeAllConnections();
	server.close();
});

async function call(path: string, body: object) {
	const response = await fetch(`${base}/api/ad-creative-designer/${path}`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body),
	});
	return { status: response.status, body: await response.json() };
}

async function upload(mediaType: string, bytes: Buffer) {
	const { body } = await call("images", {
		mediaType,
		data: bytes.toString("base64"),
	});
	return body.id as string;
}

const uint = (value: number): number[] =>
	value < 128 ? [value] : [(value & 127) | 128, ...uint(value >>> 7)];
const float = (value: number) => {
	const bytes = Buffer.alloc(4);
	bytes.writeFloatLE(value);
	return [...bytes];
};
const string = (value: string) => [
	...uint(Buffer.byteLength(value)),
	...Buffer.from(value),
];
const object = (type: number, ...properties: [number, number[]][]) => [
	...uint(type),
	...properties.flatMap(([key, value]) => [...uint(key), ...value]),
	0,
];
const artboard = (name: string, width: number, height: number) =>
	object(1, [4, string(name)], [7, float(width)], [8, float(height)]);
const timeline = (name: string, fps: number, frames: number) =>
	object(31, [55, string(name)], [56, uint(fps)], [57, uint(frames)]);
const machine = (name: string) => object(53, [55, string(name)]);

const twoBoards = Buffer.from([
	...Buffer.from("RIVE"),
	7,
	0,
	0,
	0,
	...object(23),
	...artboard("Board", 100, 50),
	...timeline("Slide", 30, 15),
	...timeline("Rest", 60, 120),
	...machine("Machine"),
	...machine("Slide"),
	...artboard("Other", 20, 30),
	...machine("Only"),
]);

const contents = {
	artboards: [
		{
			name: "Board",
			width: 100,
			height: 50,
			animations: [
				{ name: "Slide", kind: "linear", seconds: 0.5, fps: 30 },
				{ name: "Rest", kind: "linear", seconds: 2, fps: 60 },
				{ name: "Machine", kind: "stateMachine" },
			],
		},
		{
			name: "Other",
			width: 20,
			height: 30,
			animations: [{ name: "Only", kind: "stateMachine" }],
		},
	],
};

const ask = (id: string) =>
	client.callTool({ name: "getRiveArtboards", arguments: { id } });

test("getRiveArtboards is an MCP tool that uploadImage and the rive layer point to", async () => {
	const { tools } = await client.listTools();
	const tool = tools.find(({ name }) => name === "getRiveArtboards");
	assert.deepEqual(tool?.inputSchema.required, ["id"]);
	assert.deepEqual(Object.keys(tool?.outputSchema?.properties ?? {}), [
		"artboards",
	]);
	const uploadTool = tools.find(({ name }) => name === "uploadImage");
	assert.match(uploadTool?.description ?? "", /getRiveArtboards/);
});

test("a file that is unknown or not a Rive file is refused", async () => {
	const unknown = "0".repeat(64);
	assert.deepEqual(await call("rive/get", { id: unknown }), {
		status: 404,
		body: { error: "Rive file not found" },
	});
	const svg = await upload("image/svg+xml", Buffer.from("<svg/>"));
	const error = `File ${svg} is not a Rive file`;
	assert.deepEqual(await call("rive/get", { id: svg }), {
		status: 400,
		body: { error },
	});
	const result = await ask(svg);
	assert.equal(result.isError, true);
	assert.deepEqual(result.content, [{ type: "text", text: error }]);
});

test("the artboards and animations of a Rive file, over the API and MCP", {
	skip: !findBrowser(),
}, async () => {
	const id = await upload("application/rive", twoBoards);
	assert.deepEqual(await call("rive/get", { id }), {
		status: 200,
		body: contents,
	});
	assert.deepEqual((await ask(id)).structuredContent, contents);
});

test("a stored Rive file that cannot be read is refused", {
	skip: !findBrowser(),
}, async () => {
	const id = await upload("application/rive", Buffer.from("RIVE"));
	assert.deepEqual(await call("rive/get", { id }), {
		status: 400,
		body: { error: "The Rive file could not be read" },
	});
});
