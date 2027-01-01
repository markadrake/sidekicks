import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import {
	Client,
	StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { createApp } from "../../server/app.ts";
import { findBrowser, withBrowser } from "./browser.ts";

let server: Server;
let base: string;
let client: Client;
let exports: string;

before(async () => {
	assert.equal(process.env.SIDEKICKS_DB, ":memory:", "run with `npm test`");
	exports = await mkdtemp(join(tmpdir(), "sidekicks-values-exports-"));
	process.env.SIDEKICKS_EXPORTS = exports;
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

const withValues = Buffer.from([
	...Buffer.from("RIVE"),
	7,
	0,
	0,
	0,
	...object(23),
	...object(435, [557, string("Model")]),
	...object(443, [557, string("title")]),
	...object(431, [557, string("count")]),
	...object(448, [557, string("on")]),
	...object(440, [557, string("accent")]),
	...object(434, [557, string("items")]),
	...object(
		1,
		[583, uint(0)],
		[4, string("Board")],
		[7, float(100)],
		[8, float(50)],
	),
	...object(3, [5, uint(0)], [13, float(20)], [14, float(25)]),
	...object(7, [5, uint(1)], [20, float(30)], [21, float(30)]),
	...object(20, [5, uint(1)]),
	...object(18, [5, uint(3)], [37, [0x33, 0x66, 0xff, 0xff]]),
	...object(134, [4, string("Text")], [5, uint(0)]),
	...object(135, [4, string("headline")], [5, uint(5)], [268, string("Demo")]),
	...object(135, [5, uint(5)], [268, string("unnamed")]),
	...timeline("Slide", 30, 15),
]);

const valuesBoard = {
	name: "Board",
	width: 100,
	height: 50,
	animations: [{ name: "Slide", kind: "linear", seconds: 0.5, fps: 30 }],
	textRuns: [{ name: "headline", text: "Demo" }],
	properties: [
		{ name: "title", type: "text", text: "" },
		{ name: "count", type: "number", number: 0 },
		{ name: "on", type: "boolean", boolean: false },
		{ name: "accent", type: "color", color: "#000000" },
	],
};

const valuesLayer = (fileId: string, more: object = {}) => ({
	kind: "rive",
	id: "lower",
	x: 340,
	y: 100,
	width: 400,
	height: 700,
	rotation: 0,
	fileId,
	artboard: "Board",
	animation: "Slide",
	repeat: true,
	time: 0,
	...more,
});

async function save(layer: object) {
	const { status, body } = await call("designs", {
		title: "Values",
		description: "",
		images: [
			{
				name: "Cover",
				platform: "x",
				ratio: "4:5",
				background: { kind: "solid", color: "#102040" },
				layers: [layer],
			},
		],
	});
	assert.equal(status, 200, body.error);
	return body.id as string;
}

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
			textRuns: [],
			properties: [],
		},
		{
			name: "Other",
			width: 20,
			height: 30,
			animations: [{ name: "Only", kind: "stateMachine" }],
			textRuns: [],
			properties: [],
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

test("named text runs and view model properties, over the API and MCP", {
	skip: !findBrowser(),
}, async () => {
	const id = await upload("application/rive", withValues);
	assert.deepEqual(await call("rive/get", { id }), {
		status: 200,
		body: { artboards: [valuesBoard] },
	});
	assert.deepEqual((await ask(id)).structuredContent, {
		artboards: [valuesBoard],
	});
});

test("generateImages draws values and placeholders, and refuses missing names", {
	skip: !findBrowser(),
}, async () => {
	const fileId = await upload("application/rive", withValues);
	const id = await save(
		valuesLayer(fileId, {
			values: [
				{ textRun: "headline", text: "Now", placeholder: "headline" },
				{ property: "title", text: "Title", placeholder: "title" },
				{ property: "count", number: 3 },
				{ property: "on", boolean: true },
				{ property: "accent", color: "#ff0000" },
			],
		}),
	);
	const listed = await fetch(`${base}/api/ad-creative-designer/designs`);
	const { designs } = await listed.json();
	const summary = designs.find((design: { id: string }) => design.id === id);
	assert.deepEqual(summary.placeholders, [
		{ name: "headline", kind: "text", current: "Now" },
		{ name: "title", kind: "text", current: "Title" },
	]);
	assert.deepEqual(summary.creatives[0].placeholders, ["headline", "title"]);

	const filled = await call("generate", {
		id,
		values: [{ placeholder: "headline", text: "Filled" }],
	});
	assert.equal(filled.status, 200, filled.body.error);
	assert.deepEqual(
		await call("generate", {
			id,
			values: [{ placeholder: "title", icon: "star" }],
		}),
		{
			status: 400,
			body: { error: 'Placeholder "title" is text: give it text only' },
		},
	);

	for (const [value, missing] of [
		[{ textRun: "nosuch", text: "x" }, 'text run "nosuch"'],
		[{ property: "nosuch", text: "x" }, 'text property "nosuch"'],
		[{ property: "title", number: 1 }, 'number property "title"'],
		[{ property: "items", text: "x" }, 'text property "items"'],
	] as const) {
		const refused = await save(valuesLayer(fileId, { values: [value] }));
		const error = `Rive layer "lower": the ${missing} on artboard "Board" is not in the file`;
		for (const path of ["generate", "generate-video"])
			assert.deepEqual(await call(path, { id: refused, values: [] }), {
				status: 400,
				body: { error },
			});
	}
});

test("fit and alignment change the drawing, and contain center is the default", {
	skip: !findBrowser(),
}, async () => {
	const fileId = await upload("application/rive", withValues);
	const still = async (more: object) => {
		const id = await save(valuesLayer(fileId, more));
		const { status, body } = await call("generate", {
			id,
			values: [],
			includeData: true,
		});
		assert.equal(status, 200, body.error);
		return body.images[0].data as string;
	};
	const plain = await still({});
	const covered = await still({ fit: "cover" });
	const pictures = [
		plain,
		await still({ fit: "contain", alignment: "center" }),
		covered,
		await still({ fit: "cover", alignment: "topLeft" }),
	];
	const [same, cover, moved] = await withBrowser((evaluate) =>
		evaluate<number[]>(`(async (sources) => {
			const [plain, named, covered, corner] = await Promise.all(sources.map(async (source) => {
				const picture = new Image();
				picture.src = "data:image/png;base64," + source;
				await picture.decode();
				const canvas = document.createElement("canvas");
				canvas.width = 270;
				canvas.height = Math.round((270 * picture.height) / picture.width);
				const context = canvas.getContext("2d");
				context.drawImage(picture, 0, 0, canvas.width, canvas.height);
				return context.getImageData(0, 0, canvas.width, canvas.height).data;
			}));
			const differing = (a, b) => a.reduce((count, value, at) => count + (Math.abs(value - b[at]) > 24 ? 1 : 0), 0);
			return [differing(plain, named), differing(plain, covered), differing(covered, corner)];
		})(${JSON.stringify(pictures)})`),
	);
	assert.equal(same, 0);
	assert.ok((cover as number) > 100, `${cover} values differ with cover`);
	assert.ok((moved as number) > 100, `${moved} values differ with topLeft`);
});
