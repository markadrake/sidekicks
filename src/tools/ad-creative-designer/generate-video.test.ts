import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";
import {
	Client,
	StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { createApp } from "../../server/app.ts";
import { findBrowser, withBrowser } from "./browser.ts";

let server: Server;
let base: string;
let exports: string;
let client: Client;

before(async () => {
	assert.equal(process.env.SIDEKICKS_DB, ":memory:", "run with `npm test`");
	exports = await mkdtemp(join(tmpdir(), "sidekicks-video-exports-"));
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
const keyframe = (frame: number, x: number) =>
	object(30, [67, uint(frame)], [68, uint(1)], [70, float(x)]);

function slidingSquare(): Buffer {
	const parent = (id: number): [number, number[]] => [5, uint(id)];
	return Buffer.from([
		...Buffer.from("RIVE"),
		7,
		0,
		0,
		0,
		...object(23),
		...object(1, [4, string("Board")], [7, float(100)], [8, float(100)]),
		...object(3, parent(0), [13, float(20)], [14, float(50)]),
		...object(7, parent(1), [20, float(30)], [21, float(30)]),
		...object(20, parent(1)),
		...object(18, parent(3), [37, [0x33, 0x66, 0xff, 0xff]]),
		...object(31, [55, string("Slide")], [56, uint(30)], [57, uint(15)]),
		...object(25, [51, uint(1)]),
		...object(26, [53, uint(13)]),
		...keyframe(0, 20),
		...keyframe(15, 80),
	]);
}

const riveLayer = (fileId: string) => ({
	kind: "rive",
	id: "r",
	x: 340,
	y: 400,
	width: 400,
	height: 400,
	rotation: 0,
	fileId,
	artboard: "Board",
	animation: "Slide",
	repeat: true,
	time: 0,
});
const stripe = {
	kind: "box",
	id: "stripe",
	x: 90,
	y: 60,
	width: 900,
	height: 120,
	rotation: 0,
	fill: { kind: "solid", color: "#f4b342" },
};
const creative = (name: string, layers: object[]) => ({
	name,
	platform: "linkedin",
	ratio: "1.91:1",
	plays: 2,
	background: { kind: "solid", color: "#102040" },
	layers,
});

async function save(...images: object[]) {
	const { status, body } = await call("designs", {
		title: "Film",
		description: "",
		images,
	});
	assert.equal(status, 200);
	return body.id as string;
}

async function uploadRiv() {
	const { body } = await call("images", {
		mediaType: "application/rive",
		data: slidingSquare().toString("base64"),
	});
	return body.id as string;
}

const film = (args: object) =>
	client.callTool({
		name: "generateVideo",
		arguments: args as Record<string, unknown>,
	});

const noAnimation =
	"A video plays a Rive animation. This creative has none with a length.";

test("generateVideo is an MCP tool with the spec's shape", async () => {
	const { tools } = await client.listTools();
	const tool = tools.find(({ name }) => name === "generateVideo");
	assert.ok(tool);
	assert.deepEqual(Object.keys(tool.inputSchema.properties ?? {}).sort(), [
		"creative",
		"id",
		"includeData",
		"values",
	]);
	assert.deepEqual(tool.inputSchema.required, ["id", "values"]);
	assert.deepEqual(Object.keys(tool.outputSchema?.properties ?? {}).sort(), [
		"bytes",
		"data",
		"height",
		"mediaType",
		"path",
		"seconds",
		"width",
	]);
	const stills = tools.find(({ name }) => name === "generateImages");
	assert.match(stills?.description ?? "", /generateVideo/);
});

test("a creative that cannot be filmed is refused, over the API and MCP", async () => {
	const fileId = await uploadRiv();
	const still = await save(creative("Still", [stripe]));
	const hidden = await save(
		creative("Hidden", [{ ...riveLayer(fileId), hidden: true }]),
	);
	for (const id of [still, hidden]) {
		const refused = await call("generate-video", { id, values: [] });
		assert.deepEqual(refused, { status: 400, body: { error: noAnimation } });
		const result = await film({ id, values: [] });
		assert.equal(result.isError, true);
		assert.deepEqual(result.content, [{ type: "text", text: noAnimation }]);
	}

	const two = await save(
		creative("One", [stripe]),
		creative("Two", [riveLayer(fileId)]),
	);
	const unnamed = await call("generate-video", { id: two, values: [] });
	assert.equal(unnamed.status, 400);
	assert.match(
		unnamed.body.error,
		/Name the one to film in creative: One, Two/,
	);
	const unknown = await call("generate-video", {
		id: two,
		values: [],
		creative: "Three",
	});
	assert.deepEqual(unknown, {
		status: 400,
		body: {
			error: 'The design has no creative named "Three". It has: One, Two',
		},
	});
	const other = await call("generate-video", {
		id: two,
		values: [],
		creative: "one",
	});
	assert.deepEqual(other.body, { error: noAnimation });
});

const boxesIn = (file: Buffer, from = 0, to = file.length) => {
	const found: { type: string; start: number; end: number }[] = [];
	for (let at = from; at + 8 <= to; ) {
		const size = file.readUInt32BE(at);
		if (size < 8) break;
		found.push({
			type: file.toString("latin1", at + 4, at + 8),
			start: at + 8,
			end: at + size,
		});
		at += size;
	}
	return found;
};

function factsOf(file: Buffer) {
	const within = (path: string) => {
		let from = 0;
		let to = file.length;
		for (const type of path.split("/")) {
			const box = boxesIn(file, from, to).find((found) => found.type === type);
			assert.ok(box, `the file has no ${type} box`);
			from = box.start;
			to = box.end;
		}
		return from;
	};
	const header = within("moov/mvhd");
	const track = within("moov/trak/tkhd");
	const table = "moov/trak/mdia/minf/stbl";
	return {
		boxes: boxesIn(file).map(({ type }) => type),
		handler: file.toString(
			"latin1",
			within("moov/trak/mdia/hdlr") + 8,
			within("moov/trak/mdia/hdlr") + 12,
		),
		codec: file.toString(
			"latin1",
			within(`${table}/stsd`) + 12,
			within(`${table}/stsd`) + 16,
		),
		frames: file.readUInt32BE(within(`${table}/stsz`) + 8),
		seconds: file.readUInt32BE(header + 16) / file.readUInt32BE(header + 12),
		width: file.readUInt32BE(track + 76) / 65536,
		height: file.readUInt32BE(track + 80) / 65536,
	};
}

const movement = (data: string) =>
	withBrowser((evaluate) =>
		evaluate<{ square: number; stripe: number }>(`(async () => {
			const video = document.createElement("video");
			video.muted = true;
			video.src = "data:video/mp4;base64,${data}";
			await new Promise((resolve, reject) => {
				video.onloadeddata = resolve;
				video.onerror = () => reject(new Error("The video does not play"));
			});
			const frame = async (time) => {
				await new Promise((resolve) => {
					video.onseeked = resolve;
					video.currentTime = time;
				});
				const canvas = document.createElement("canvas");
				canvas.width = video.videoWidth;
				canvas.height = video.videoHeight;
				const context = canvas.getContext("2d");
				context.drawImage(video, 0, 0);
				return context;
			};
			const first = await frame(0.01);
			const later = await frame(0.4);
			const differing = (x, y, width, height) => {
				const one = first.getImageData(x, y, width, height).data;
				const two = later.getImageData(x, y, width, height).data;
				let count = 0;
				for (let index = 0; index < one.length; index += 4)
					if (Math.abs(one[index] - two[index]) > 40) count += 1;
				return count;
			};
			return {
				square: differing(340, 82, 400, 400),
				stripe: differing(90, 20, 900, 40),
			};
		})()`),
	);

test("a Rive creative is filmed as a moving MP4", {
	skip: !findBrowser(),
}, async () => {
	const fileId = await uploadRiv();
	const id = await save(
		creative("Moving", [
			stripe,
			{
				kind: "group",
				id: "g",
				x: 340,
				y: 82,
				width: 400,
				direction: "vertical",
				gap: 0,
				align: "center",
				children: [(({ x, y, ...layer }) => layer)(riveLayer(fileId))],
			},
		]),
	);

	const { status, body } = await call("generate-video", {
		id,
		values: [],
		includeData: true,
	});
	assert.equal(status, 200, body.error);
	const { path, data, ...rest } = body;
	const file = await readFile(path);
	assert.ok(file.toString("base64") === data, "data is the file at path");
	assert.deepEqual(rest, {
		mediaType: "video/mp4",
		width: 1080,
		height: 564,
		seconds: rest.seconds,
		bytes: file.length,
	});
	const facts = factsOf(file);
	assert.deepEqual(facts, {
		boxes: ["ftyp", "moov", "mdat"],
		handler: "vide",
		codec: "avc1",
		frames: 30,
		seconds: facts.seconds,
		width: 1080,
		height: 564,
	});
	assert.ok(Math.abs(facts.seconds - 1) < 0.001);
	assert.ok(Math.abs(rest.seconds - 1) < 0.001);

	const moved = await movement(data);
	assert.ok(moved.square > 1000, `${moved.square} pixels moved`);
	assert.equal(moved.stripe, 0);

	const without = await film({ id, values: [] });
	assert.deepEqual(
		without.content.map(({ type }) => type),
		["text"],
	);
	const result = await film({ id, values: [], includeData: true });
	assert.deepEqual(
		result.content.map(({ type }) => type),
		["text", "resource"],
	);
	const told = result.structuredContent as { path: string; bytes: number };
	assert.equal("data" in told, false);
	const [text, attached] = result.content as unknown as [
		{ text: string },
		{ resource: { uri: string; mimeType: string; blob: string } },
	];
	assert.equal("data" in JSON.parse(text.text), false);
	assert.equal(attached.resource.uri, pathToFileURL(told.path).href);
	assert.equal(attached.resource.mimeType, "video/mp4");
	assert.equal(
		Buffer.from(attached.resource.blob, "base64").length,
		told.bytes,
	);
	assert.equal((await stat(told.path)).size, told.bytes);
});
