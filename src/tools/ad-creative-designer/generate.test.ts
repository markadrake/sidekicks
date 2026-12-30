import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { createApp } from "../../server/app.ts";
import { findBrowser } from "./browser.ts";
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
		platform: "linkedin",
		ratio,
		images: [
			{
				background,
				layers: [text("a", "headline", "Hello"), photo(imageId)],
			},
			{
				background,
				ratio: secondRatio,
				layers: [text("b", "headline", "Again")],
			},
		],
	});
	return { id: body.id as string, imageId: imageId as string };
}

test("placeholders are listed once each, in order", () => {
	const background = { kind: "solid" as const, color: "#000000" };
	assert.deepEqual(
		placeholdersOf([
			{
				background,
				layers: [text("deep", "caption", "Deep"), photo("0".repeat(64))],
			},
			{ background, layers: [text("a", "caption", "Later")] },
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
			platform: "x",
			ratio: "4:5",
			images: [{ background: { kind: "solid", color: "#ffffff" }, layers }],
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

test("a ratio the new platform lacks falls back to the design's ratio", {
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
			[4096, 2304],
		],
	);
});
