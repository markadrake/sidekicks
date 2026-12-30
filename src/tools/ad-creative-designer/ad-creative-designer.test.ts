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

async function call(path: string, body?: object) {
	const response = await fetch(`${base}/api/ad-creative-designer/${path}`, {
		method: body ? "POST" : "GET",
		headers: { "content-type": "application/json" },
		body: body && JSON.stringify(body),
	});
	return { status: response.status, body: await response.json() };
}

const file = (text: string) => ({
	mediaType: "image/svg+xml",
	data: Buffer.from(text).toString("base64"),
});
const design = (imageId?: string) => ({
	title: "Launch",
	description: "A product launch",
	platform: "x",
	ratio: "4:5",
	images: [
		{
			background: { kind: "solid", color: "#102040" },
			layers: [
				{
					kind: "gradient",
					id: "g",
					x: 40,
					y: 60,
					width: 500,
					height: 300,
					gradient: {
						kind: "linear",
						angle: 135,
						stops: [
							{ color: "#0b6e4f", opacity: 1, position: 0 },
							{ color: "#102040", opacity: 0, position: 100 },
						],
					},
				},
				...(imageId
					? [
							{
								kind: "image",
								id: "a",
								x: 0,
								y: 0,
								width: 100,
								rotation: 0,
								blur: 0,
								imageId,
							},
						]
					: []),
			],
		},
	],
});

test("a design is saved, listed, read, replaced and deleted", async () => {
	const saved = await call("designs", design());
	assert.equal(saved.status, 200);
	const { id } = saved.body;
	assert.deepEqual((await call("designs/get", { id })).body, {
		id,
		...design(),
	});

	await call("designs", { ...design(), id, title: "Renamed" });
	const { designs } = (await call("designs")).body;
	assert.equal(designs.length, 1);
	assert.equal(designs[0].title, "Renamed");

	assert.equal((await call("designs/delete", { id })).status, 200);
	assert.deepEqual((await call("designs")).body, { designs: [] });
	for (const path of ["designs/get", "designs/delete"])
		assert.equal((await call(path, { id })).status, 404);
	assert.equal((await call("designs", { ...design(), id })).status, 404);
});

test("an image lives as long as a design uses it", async () => {
	const source = file("<svg/>");
	const { id: imageId } = (await call("images", source)).body;
	const first = (await call("designs", design(imageId))).body;
	const second = (await call("designs", design(imageId))).body;

	await call("designs/delete", first);
	assert.deepEqual((await call("images/get", { id: imageId })).body, source);
	await call("designs/delete", second);
	assert.equal((await call("images/get", { id: imageId })).status, 404);
});

test("a design keeps several images in order", async () => {
	const [image] = design().images;
	const images = [image, { ...image, ratio: "1:1" }];
	const { id } = (await call("designs", { ...design(), images })).body;
	assert.deepEqual((await call("designs/get", { id })).body.images, images);
	await call("designs/delete", { id });
});

test("a text layer keeps its kerning", async () => {
	const layer = {
		kind: "text",
		id: "t",
		x: 90,
		y: 150,
		width: 900,
		rotation: 0,
		text: "Hello",
		font: "Helvetica",
		size: 90,
		weight: 700,
		color: "#ffffff",
		align: "center",
		lineHeight: 1.2,
		letterSpacing: -4,
	};
	const body = {
		...design(),
		images: [{ ...design().images[0], layers: [layer] }],
	};
	const { id } = (await call("designs", body)).body;
	assert.deepEqual((await call("designs/get", { id })).body.images[0].layers, [
		layer,
	]);
	await call("designs/delete", { id });
});

test("invalid designs are refused", async () => {
	for (const bad of [
		design("0".repeat(64)),
		{ ...design(), title: "" },
		{ ...design(), ratio: "9:16" },
		{ ...design(), ratio: "1.91:1" },
		{ ...design(), images: [{ ...design().images[0], ratio: "1.91:1" }] },
		{ ...design(), images: [] },
		{ ...design(), images: Array(21).fill(design().images[0]) },
	])
		assert.equal((await call("designs", bad)).status, 400);
});

test("MCP saves, lists and deletes a design", async () => {
	const client = new Client({ name: "test", version: "0.1.0" });
	await client.connect(
		new StreamableHTTPClientTransport(new URL("/mcp", base)),
	);
	const run = async (name: string, args: Record<string, unknown> = {}) =>
		(await client.callTool({ name, arguments: args })).structuredContent as any;

	const { id } = await run("saveDesign", design());
	assert.equal((await run("listDesigns")).designs[0].id, id);
	assert.equal((await run("getDesign", { id })).title, "Launch");
	assert.deepEqual(await run("deleteDesign", { id }), { id });
	assert.deepEqual(await run("listDesigns"), { designs: [] });
	await client.close();
});
