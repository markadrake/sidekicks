import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import {
	Client,
	StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { createApp } from "../../server/app.ts";
import { findBrowser, withBrowser } from "./browser.ts";

let server: Server;
let base: string;
let exports: string;

before(async () => {
	assert.equal(process.env.SIDEKICKS_DB, ":memory:", "run with `npm test`");
	exports = await mkdtemp(join(tmpdir(), "sidekicks-line-exports-"));
	process.env.SIDEKICKS_EXPORTS = exports;
	server = await createApp();
	await once(server.listen(0, "127.0.0.1"), "listening");
	base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
	server.closeAllConnections();
	server.close();
	await rm(exports, { recursive: true, force: true });
});

async function call(path: string, body: object) {
	const response = await fetch(`${base}/api/ad-creative-designer/${path}`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body),
	});
	return { status: response.status, body: await response.json() };
}

const line = (extra: object = {}) => ({
	kind: "line",
	id: "trace",
	x: 174,
	y: 174,
	width: 652,
	height: 652,
	ax: 26,
	ay: 26,
	bx: 626,
	by: 626,
	cx: 326,
	cy: 326,
	points: [{ x: 626, y: 26 }],
	thickness: 40,
	roughness: 0,
	brush: "flat",
	seed: 3,
	fill: { kind: "solid", color: "#ff0000" },
	...extra,
});

const design = (layer: object) => ({
	title: "Trace",
	description: "",
	images: [
		{
			platform: "linkedin",
			ratio: "1:1",
			background: { kind: "solid", color: "#ffffff" },
			layers: [layer],
		},
	],
});

const many = (count: number) =>
	[...Array(count)].map((_, index) => ({ x: index * 10, y: index % 2 }));

const refusals: [points: unknown, message: RegExp][] = [
	[many(51), /points must NOT have more than 50 items/],
	[[{ x: 1 }], /missing property .{0,2}y/],
	[[{ x: "1", y: 2 }], /x must be a number/],
	[[{ x: 1, y: 2, z: 3 }], /unknown property .{0,2}z/],
	[{ x: 1, y: 2 }, /points must be an array/],
];

test("corner points are saved and read back through the API", async () => {
	for (const points of [[{ x: 626, y: 26 }], many(50), []]) {
		const layer = line({ points });
		const saved = await call("designs", design(layer));
		assert.equal(saved.status, 200, saved.body.error);
		const read = await call("designs/get", { id: saved.body.id });
		assert.deepEqual(read.body.images[0].layers, [layer]);
	}
});

test("bad or too many corner points are refused through the API", async () => {
	for (const [points, message] of refusals) {
		const refused = await call("designs", design(line({ points })));
		assert.equal(refused.status, 400);
		assert.match(refused.body.error, message);
	}
});

test("MCP saves, reads and refuses corner points", async () => {
	const client = new Client({ name: "test", version: "0.1.0" });
	await client.connect(
		new StreamableHTTPClientTransport(new URL("/mcp", base)),
	);
	const saved = await client.callTool({
		name: "saveDesign",
		arguments: design(line()),
	});
	const read = await client.callTool({
		name: "getDesign",
		arguments: saved.structuredContent as { id: string },
	});
	assert.deepEqual(
		(read.structuredContent as ReturnType<typeof design>).images[0]?.layers,
		[line()],
	);
	for (const [points, message] of refusals) {
		const refused = await client.callTool({
			name: "saveDesign",
			arguments: design(line({ points })),
		});
		assert.equal(refused.isError, true);
		assert.match(JSON.stringify(refused.content).slice(0, 500), message);
	}
	await client.close();
});

type Area = [left: number, top: number, right: number, bottom: number];

async function inkIn(layer: object, areas: Area[]): Promise<number[]> {
	const saved = await call("designs", design(layer));
	assert.equal(saved.status, 200, saved.body.error);
	const reply = await call("generate", { id: saved.body.id, values: [] });
	assert.equal(reply.status, 200, reply.body.error);
	const png = await readFile(reply.body.images[0].path);
	return withBrowser((evaluate) =>
		evaluate<number[]>(`(async () => {
			const picture = new Image();
			picture.src = "data:image/png;base64,${png.toString("base64")}";
			await picture.decode();
			const canvas = document.createElement("canvas");
			canvas.width = picture.width;
			canvas.height = picture.height;
			const context = canvas.getContext("2d");
			context.drawImage(picture, 0, 0);
			const scale = canvas.width / 1080;
			return ${JSON.stringify(areas)}.map((area) => {
				const [left, top, right, bottom] = area.map((value) => Math.round(value * scale));
				const { data } = context.getImageData(left, top, right - left, bottom - top);
				let inked = 0;
				for (let at = 0; at < data.length; at += 4)
					if (data[at] > 200 && data[at + 1] < 60) inked++;
				return inked / (data.length / 4);
			});
		})()`),
	);
}

test("a generated L has ink on both legs and the corner, not across them", {
	skip: !findBrowser() && "no browser is installed",
	timeout: 60_000,
}, async () => {
	const [top, side, outer, inner, across, beyond] = await inkIn(line(), [
		[480, 184, 520, 216],
		[784, 480, 816, 520],
		[808, 184, 816, 192],
		[784, 208, 792, 216],
		[440, 440, 560, 560],
		[824, 168, 840, 176],
	]);
	for (const share of [top, side, outer, inner]) assert.ok(share! > 0.95);
	assert.equal(across, 0);
	assert.equal(beyond, 0);
});
