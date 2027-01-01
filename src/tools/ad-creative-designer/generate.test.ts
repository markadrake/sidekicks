import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import {
	Client,
	StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { createApp } from "../../server/app.ts";
import { findBrowser, withBrowser } from "./browser.ts";
import { placeholdersOf } from "./generate.ts";

let server: Server;
let base: string;
let exports: string;

before(async () => {
	assert.equal(process.env.SIDEKICKS_DB, ":memory:", "run with `npm test`");
	exports = await mkdtemp(join(tmpdir(), "sidekicks-exports-"));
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

const picture = (color: string) => ({
	mediaType: "image/svg+xml",
	data: Buffer.from(
		`<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20" fill="${color}"/></svg>`,
	).toString("base64"),
});

const box = { x: 90, width: 900, rotation: 0 };
const text = (id: string, placeholder: string, current: string) => ({
	...box,
	kind: "text" as const,
	id,
	y: 150,
	text: current,
	font: "Helvetica",
	size: 90,
	weight: 700,
	color: "#ffffff",
	align: "center" as const,
	lineHeight: 1.2,
	placeholder,
});
const photo = (imageId: string) => ({
	...box,
	kind: "image" as const,
	id: "photo",
	y: 500,
	imageId,
	blur: 0,
	placeholder: "photo",
});
async function save(ratio = "1.91:1", secondRatio = "1:1") {
	const { id: imageId } = (await call("images", picture("#f4b342"))).body;
	const background = { kind: "solid", color: "#102040" };
	const { body } = await call("designs", {
		title: "Été: Launch!",
		description: "",
		images: [
			{
				platform: "linkedin",
				ratio,
				background,
				layers: [text("a", "headline", "Hello"), photo(imageId)],
			},
			{
				platform: "linkedin",
				background,
				ratio: secondRatio,
				layers: [text("b", "headline", "Again")],
			},
		],
	});
	return { id: body.id as string, imageId: imageId as string };
}

test("placeholders are listed once each, in order", () => {
	const creative = {
		platform: "x" as const,
		ratio: "4:5" as const,
		background: { kind: "solid" as const, color: "#000000" },
	};
	assert.deepEqual(
		placeholdersOf([
			{
				...creative,
				layers: [text("deep", "caption", "Deep"), photo("0".repeat(64))],
			},
			{ ...creative, layers: [text("a", "caption", "Later")] },
		]),
		[
			{ name: "caption", kind: "text", current: "Deep" },
			{ name: "photo", kind: "image", current: "" },
		],
	);
});

test("a layer's description is kept and listed with its placeholder", async () => {
	const { id: imageId } = (await call("images", picture("#f4b342"))).body;
	const layers = [
		text("a", "headline", "Hello"),
		{ ...text("b", "headline", "Again"), description: "40 characters at most" },
		{ ...photo(imageId), description: "A photo of a person" },
		{
			kind: "gradient",
			id: "g",
			description: "Darkens the photo",
			x: 0,
			y: 0,
			width: 100,
			height: 100,
			gradient: {
				kind: "linear",
				angle: 0,
				stops: [
					{ color: "#000000", opacity: 1, position: 0 },
					{ color: "#000000", opacity: 0, position: 100 },
				],
			},
		},
	];
	const { id } = (
		await call("designs", {
			title: "Described",
			description: "",
			images: [
				{
					platform: "x",
					ratio: "4:5",
					background: { kind: "solid", color: "#ffffff" },
					layers,
				},
			],
		})
	).body;
	const { body } = await call("designs/get", { id });
	assert.deepEqual(body.images[0].layers, layers);
	const { designs } = await (
		await fetch(`${base}/api/ad-creative-designer/designs`)
	).json();
	assert.deepEqual(
		designs.find((design: { id: string }) => design.id === id).placeholders,
		[
			{
				name: "headline",
				kind: "text",
				current: "Hello",
				description: "40 characters at most",
			},
			{
				name: "photo",
				kind: "image",
				current: "",
				description: "A photo of a person",
			},
		],
	);
});

test("values that do not fit the design are refused", async () => {
	const { id, imageId } = await save();
	for (const [request, message] of [
		[{ values: [{ placeholder: "nope", text: "x" }] }, /no placeholder/],
		[{ values: [{ placeholder: "headline" }] }, /give it text/],
		[{ values: [{ placeholder: "headline", imageId }] }, /give it text/],
		[{ values: [{ placeholder: "photo", text: "x" }] }, /give it imageId/],
		[
			{ values: [{ placeholder: "photo", imageId: "0".repeat(64) }] },
			/not stored/,
		],
		[{ values: [], platform: "x", ratio: "1.91:1" }, /X has no 1.91:1/],
	] as const) {
		const reply = await call("generate", { id, ...request });
		assert.equal(reply.status, 400);
		assert.match(reply.body.error, message);
	}
});

test("finished images are written", {
	skip: !findBrowser() && "no browser is installed",
	timeout: 60_000,
}, async () => {
	const { id } = await save();
	const { id: imageId } = (await call("images", picture("#0b6e4f"))).body;
	const request = {
		id,
		values: [
			{ placeholder: "headline", text: "Big news" },
			{ placeholder: "photo", imageId },
		],
	};
	const [own, moved] = await Promise.all([
		call("generate", request),
		call("generate", { ...request, platform: "x" }),
	]);
	for (const [reply, sizes] of [
		[own, ["1200x627", "2160x2160"]],
		[moved, ["3276x4095", "4096x4096"]],
	] as const) {
		assert.equal(reply.status, 200, reply.body.error);
		const { images } = reply.body;
		assert.deepEqual(
			images.map(
				(image: { width: number; height: number }) =>
					`${image.width}x${image.height}`,
			),
			sizes,
		);
		for (const image of images) {
			assert.equal(dirname(image.path), exports);
			assert.match(image.path, /ete-launch-[12]-[0-9a-f]{6}\.(png|jpg)$/);
			assert.equal((await readFile(image.path)).length, image.bytes);
			assert.ok(image.bytes <= 5_000_000);
		}
	}
});

test("a ratio the new platform lacks falls back to 4:5", {
	skip: !findBrowser() && "no browser is installed",
	timeout: 60_000,
}, async () => {
	const { id } = await save("16:9", "1.91:1");
	const reply = await call("generate", { id, values: [], platform: "x" });
	assert.equal(reply.status, 200, reply.body.error);
	assert.deepEqual(
		reply.body.images.map(
			({ width, height }: { width: number; height: number }) => [width, height],
		),
		[
			[4096, 2304],
			[3276, 4095],
		],
	);
});

const colorsAt = (png: Buffer, points: [x: number, y: number][]) =>
	withBrowser((evaluate) =>
		evaluate<number[][]>(`(async () => {
			const picture = new Image();
			picture.src = "data:image/png;base64,${png.toString("base64")}";
			await picture.decode();
			const canvas = document.createElement("canvas");
			canvas.width = picture.width;
			canvas.height = picture.height;
			const context = canvas.getContext("2d");
			context.drawImage(picture, 0, 0);
			return ${JSON.stringify(points)}.map(([x, y]) =>
				[...context.getImageData(x * 2, y * 2, 1, 1).data.slice(0, 3)]);
		})()`),
	);

test("boxes and image effects show in the finished image", {
	skip: !findBrowser() && "no browser is installed",
	timeout: 60_000,
}, async () => {
	const { id: imageId } = (await call("images", picture("#ff0000"))).body;
	const solid = (color: string) => ({ kind: "solid", color });
	const at = (id: string, x: number, y: number, width: number) => ({
		id,
		x,
		y,
		width,
		rotation: 0,
	});
	const drop = (y: number) => ({
		x: 0,
		y,
		blur: 0,
		color: "#000000",
		opacity: 1,
	});
	const shot = { kind: "image", imageId, blur: 0 };
	const layers = [
		{
			...at("card", 100, 100, 400),
			kind: "box",
			height: 300,
			fill: solid("#f4b342"),
			radius: 80,
			stroke: { color: "#0b6e4f", width: 20 },
		},
		{ ...at("cover", 600, 100, 400), ...shot, height: 200, radius: 60 },
		{
			...at("contain", 100, 500, 300),
			...shot,
			height: 300,
			fit: "contain",
			radius: 40,
			shadow: drop(30),
		},
		{
			...at("faded", 600, 450, 200),
			kind: "box",
			height: 200,
			fill: solid("#ffffff"),
			opacity: 0.5,
		},
		{ ...at("ghost", 850, 450, 200), ...shot, opacity: 0.5 },
		{
			...at("lifted", 600, 750, 200),
			kind: "box",
			height: 100,
			fill: solid("#ffffff"),
			shadow: drop(40),
		},
		{
			...at("blend", 100, 900, 400),
			kind: "box",
			height: 100,
			fill: {
				kind: "linear",
				angle: 90,
				stops: [
					{ color: "#ff0000", opacity: 1, position: 0 },
					{ color: "#0000ff", opacity: 1, position: 100 },
				],
			},
		},
	];
	const { id } = (
		await call("designs", {
			title: "Boxes",
			description: "",
			images: [
				{
					platform: "linkedin",
					ratio: "1:1",
					background: solid("#102040"),
					layers,
				},
			],
		})
	).body;
	const reply = await call("generate", { id, values: [] });
	assert.equal(reply.status, 200, reply.body.error);
	const background = [16, 32, 64];
	const red = [255, 0, 0];
	const black = [0, 0, 0];
	const expected: [string, [number, number], number[]][] = [
		["inside the fill", [300, 250], [244, 179, 66]],
		["on the stroke", [110, 250], [11, 110, 79]],
		["outside the rounded corner", [104, 104], background],
		["a rounded image", [800, 200], red],
		["the corner of a rounded image", [604, 104], background],
		["a contained picture", [106, 650], red],
		["the corner of a contained picture", [104, 579], background],
		["the shadow of a contained picture", [250, 740], black],
		["a faded box", [700, 550], [136, 144, 160]],
		["a faded image", [950, 500], [136, 16, 32]],
		["the shadow of a box", [700, 870], black],
	];
	const png = await readFile(reply.body.images[0].path);
	const colors = await colorsAt(png, [
		...expected.map(([, point]) => point),
		[110, 950],
		[490, 950],
	]);
	for (const [index, [name, , color]] of expected.entries())
		for (const [channel, value] of color.entries())
			assert.ok(
				Math.abs((colors[index]?.[channel] ?? -99) - value) <= 2,
				`${name}: ${colors[index]} is not ${color}`,
			);
	const [left, right] = colors.slice(-2);
	assert.ok(
		(left?.[0] ?? 0) > 240 && (right?.[2] ?? 0) > 240,
		`${left} ${right}`,
	);
});

test("the finished files come back only when asked for", {
	skip: !findBrowser() && "no browser is installed",
	timeout: 60_000,
}, async () => {
	const { id } = await save();
	const client = new Client({ name: "test", version: "0.1.0" });
	await client.connect(
		new StreamableHTTPClientTransport(new URL("/mcp", base)),
	);
	const sent = await call("generate", { id, values: [], includeData: true });
	assert.equal(sent.body.images.length, 2);
	for (const image of sent.body.images)
		assert.ok(
			Buffer.from(image.data, "base64").equals(await readFile(image.path)),
			"the files differ",
		);
	const told = (await client.callTool({
		name: "generateImages",
		arguments: { id, values: [], includeData: true },
	})) as {
		content: {
			type: string;
			text?: string;
			data?: string;
			mimeType?: string;
		}[];
		structuredContent: { images: { path: string; mediaType: string }[] };
	};
	const [words, ...pictures] = told.content;
	assert.deepEqual(JSON.parse(words?.text ?? ""), told.structuredContent);
	assert.equal(pictures.length, 2);
	for (const [index, image] of told.structuredContent.images.entries()) {
		assert.equal(Object.hasOwn(image, "data"), false);
		assert.equal(pictures[index]?.type, "image");
		assert.equal(pictures[index]?.mimeType, image.mediaType);
		assert.ok(
			Buffer.from(pictures[index]?.data ?? "", "base64").equals(
				await readFile(image.path),
			),
			"the files differ",
		);
	}
	for (const request of [{}, { includeData: false }]) {
		const reply = await call("generate", { id, values: [], ...request });
		for (const image of reply.body.images)
			assert.equal(Object.hasOwn(image, "data"), false);
		const plain = await client.callTool({
			name: "generateImages",
			arguments: { id, values: [], ...request },
		});
		assert.equal((plain.content as unknown[]).length, 1);
	}
	const { id: imageId } = (await call("images", picture("#123456"))).body;
	const kept = await client.callTool({
		name: "getImage",
		arguments: { id: imageId },
	});
	assert.equal((kept.content as unknown[]).length, 1);
	assert.ok((kept.structuredContent as { data: string }).data.length > 0);
	await client.close();
});

const long =
	"A much longer replacement headline that keeps going until it needs many more lines than the template left room for";

const inkOf = (png: Buffer) =>
	withBrowser((evaluate) =>
		evaluate<{ top: number; bottom: number }>(`(async () => {
			const picture = new Image();
			picture.src = "data:image/png;base64,${png.toString("base64")}";
			await picture.decode();
			const canvas = document.createElement("canvas");
			canvas.width = picture.width;
			canvas.height = picture.height;
			const context = canvas.getContext("2d");
			context.drawImage(picture, 0, 0);
			const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
			const rows = [];
			for (let at = 0; at < data.length; at += 4)
				if ([16, 32, 64].some((value, channel) => Math.abs(data[at + channel] - value) > 24))
					rows.push(Math.floor(at / 4 / canvas.width));
			const scale = canvas.width / 1080;
			return { top: rows[0] / scale, bottom: (rows.at(-1) + 1) / scale };
		})()`),
	);

async function drawnWith(extra: object, replacement?: string) {
	const layer = { ...text("a", "headline", "Hello"), y: 100, ...extra };
	const { id } = (
		await call("designs", {
			title: "Fit",
			description: "",
			images: [
				{
					platform: "linkedin",
					ratio: "1:1",
					background: { kind: "solid", color: "#102040" },
					layers: [layer],
				},
			],
		})
	).body;
	const values = replacement
		? [{ placeholder: "headline", text: replacement }]
		: [];
	const reply = await call("generate", { id, values });
	assert.equal(reply.status, 200, reply.body.error);
	const { body } = await call("designs/get", { id });
	assert.deepEqual(body.images[0].layers, [layer]);
	return inkOf(await readFile(reply.body.images[0].path));
}

test("a long replacement text shrinks to stay within maxHeight", {
	skip: !findBrowser() && "no browser is installed",
	timeout: 60_000,
}, async () => {
	const free = await drawnWith({}, long);
	const limited = await drawnWith({ maxHeight: 240 }, long);
	assert.ok(free.bottom > 340, `${free.bottom}`);
	assert.ok(limited.bottom <= 340, `${limited.bottom}`);
	assert.ok(limited.bottom > 280, `${limited.bottom}`);
});

test("text that fits within maxHeight keeps its size", {
	skip: !findBrowser() && "no browser is installed",
	timeout: 60_000,
}, async () => {
	assert.deepEqual(await drawnWith({ maxHeight: 600 }), await drawnWith({}));
});

test("text is not shrunk below minSize", {
	skip: !findBrowser() && "no browser is installed",
	timeout: 60_000,
}, async () => {
	const limited = await drawnWith({ maxHeight: 100, minSize: 60 }, long);
	assert.deepEqual(limited, await drawnWith({ size: 60 }, long));
	assert.ok(limited.bottom > 200, `${limited.bottom}`);
	assert.deepEqual(
		await drawnWith({ maxHeight: 100 }, long),
		await drawnWith({ size: 45 }, long),
	);
});

test("growUp text with maxHeight keeps its bottom edge in place", {
	skip: !findBrowser() && "no browser is installed",
	timeout: 60_000,
}, async () => {
	const layer = { y: 900, growUp: true, maxHeight: 240 };
	const short = await drawnWith(layer);
	const limited = await drawnWith(layer, long);
	const free = await drawnWith({ y: 900, growUp: true }, long);
	for (const { bottom } of [short, limited])
		assert.ok(bottom > 860 && bottom <= 900, `${bottom}`);
	assert.ok(limited.top >= 660, `${limited.top}`);
	assert.ok(free.top < 660, `${free.top}`);
});

test("one creative can be created by its name", {
	timeout: 60_000,
}, async () => {
	const { id } = await save();
	const design = (await call("designs/get", { id })).body;
	design.images[1].name = "Cover";
	await call("designs", design);
	const { designs } = await (
		await fetch(`${base}/api/ad-creative-designer/designs`)
	).json();
	assert.deepEqual(
		designs.find((found: { id: string }) => found.id === id).creatives,
		[
			{
				name: "Creative 1",
				platform: "linkedin",
				ratio: "1.91:1",
				placeholders: ["headline", "photo"],
			},
			{
				name: "Cover",
				platform: "linkedin",
				ratio: "1:1",
				placeholders: ["headline"],
			},
		],
	);
	const all = await call("generate", { id, values: [] });
	assert.equal(all.body.images.length, 2);
	for (const [creative, square, number] of [
		["cover", true, 2],
		["Creative 1", false, 1],
	] as const) {
		const one = await call("generate", { id, values: [], creative });
		assert.equal(one.status, 200);
		assert.equal(one.body.images.length, 1);
		const [image] = one.body.images;
		assert.equal(image.width === image.height, square);
		assert.match(image.path, new RegExp(`-${number}-[0-9a-f]+\\.`));
	}
	const none = await call("generate", { id, values: [], creative: "Back" });
	assert.equal(none.status, 400);
	assert.equal(
		none.body.error,
		'The design has no creative named "Back". It has: Creative 1, Cover',
	);
});

const sizesOf = (images: { width: number; height: number }[]) =>
	images.map(({ width, height }) => `${width}x${height}`);

test("creatives on different platforms keep their own sizes, and overrides apply to all", {
	skip: !findBrowser() && "no browser is installed",
	timeout: 60_000,
}, async () => {
	const background = { kind: "solid", color: "#102040" };
	const images = [
		{ platform: "x", ratio: "4:5", background, layers: [] },
		{ platform: "linkedin", ratio: "1.91:1", background, layers: [] },
	];
	const saved = await call("designs", {
		title: "Mixed",
		description: "",
		images,
	});
	assert.equal(saved.status, 200, saved.body.error);
	const { id } = saved.body;
	assert.deepEqual((await call("designs/get", { id })).body, {
		id,
		title: "Mixed",
		description: "",
		images,
	});
	const { designs } = await (
		await fetch(`${base}/api/ad-creative-designer/designs`)
	).json();
	const listed = designs.find((found: { id: string }) => found.id === id);
	assert.equal(Object.hasOwn(listed, "platform"), false);
	assert.equal(Object.hasOwn(listed, "ratio"), false);
	assert.deepEqual(
		listed.creatives.map(
			({ platform, ratio }: { platform: string; ratio: string }) =>
				`${platform} ${ratio}`,
		),
		["x 4:5", "linkedin 1.91:1"],
	);
	for (const [overrides, sizes] of [
		[{}, ["3276x4095", "1200x627"]],
		[{ platform: "linkedin" }, ["2160x2700", "1200x627"]],
		[{ ratio: "1:1" }, ["4096x4096", "2160x2160"]],
		[{ platform: "x", ratio: "16:9" }, ["4096x2304", "4096x2304"]],
	] as const) {
		const reply = await call("generate", { id, values: [], ...overrides });
		assert.equal(reply.status, 200, reply.body.error);
		assert.deepEqual(sizesOf(reply.body.images), sizes);
	}
	const refused = await call("generate", { id, values: [], ratio: "1.91:1" });
	assert.equal(refused.status, 400);
	assert.equal(
		refused.body.error,
		'X has no 1.91:1 ratio, so creative "Creative 1" cannot use it',
	);
	const one = await call("generate", {
		id,
		values: [],
		creative: "Creative 2",
		ratio: "1.91:1",
	});
	assert.deepEqual(sizesOf(one.body.images), ["1200x627"]);
});
