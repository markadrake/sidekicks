import assert from "node:assert/strict";
import { once } from "node:events";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createHash } from "node:crypto";
import { after, before, test } from "node:test";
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

const bytes = (text: string) => Buffer.from(text).toString("base64");
const idOf = (text: string) => createHash("sha256").update(text).digest("hex");

const riv = { mediaType: "application/rive", data: bytes("RIVE") };
const svg = { mediaType: "image/svg+xml", data: bytes("<svg/>") };

function design(layer: object) {
	return {
		title: "Launch",
		description: "A product launch",
		images: [
			{
				platform: "x",
				ratio: "4:5",
				background: { kind: "solid", color: "#102040" },
				layers: [layer],
			},
		],
	};
}

const riveLayer = (fileId: string) => ({
	kind: "rive",
	id: "r",
	x: 10,
	y: 20,
	width: 400,
	height: 300,
	rotation: 0,
	fileId,
	artboard: "Board",
	animation: "Idle",
	repeat: true,
	time: 1.5,
});

test("a rive file lives as long as a design uses it", async () => {
	const { id: fileId } = (await call("images", riv)).body;
	assert.equal(fileId, idOf("RIVE"));
	const first = (await call("designs", design(riveLayer(fileId)))).body;
	const second = (await call("designs", design(riveLayer(fileId)))).body;
	assert.deepEqual(
		(await call("designs/get", first)).body.images[0].layers[0],
		riveLayer(fileId),
	);
	assert.ok((await call("images/get", { id: fileId })).body.data === riv.data);
	await call("designs/delete", first);
	assert.ok((await call("images/get", { id: fileId })).body.data === riv.data);
	await call("designs/delete", second);
	assert.equal((await call("images/get", { id: fileId })).status, 404);
});

test("an image layer and a rive layer cannot share a file", async () => {
	const { id: fileId } = (await call("images", riv)).body;
	const { id: imageId } = (await call("images", svg)).body;
	const image = {
		kind: "image",
		id: "a",
		x: 0,
		y: 0,
		width: 100,
		rotation: 0,
		blur: 0,
		imageId: fileId,
	};
	assert.equal((await call("designs", design(image))).status, 400);
	assert.equal(
		(await call("designs", design({ ...riveLayer(imageId) }))).status,
		400,
	);
	assert.equal(
		(await call("designs", design(riveLayer("0".repeat(64))))).status,
		400,
	);
});

test("fit, alignment and values are stored, and bad ones are refused", async () => {
	const { id: fileId } = (await call("images", riv)).body;
	const layer = {
		...riveLayer(fileId),
		fit: "fitWidth",
		alignment: "bottomRight",
		values: [
			{ textRun: "headline", text: "Hi", placeholder: "headline" },
			{ property: "title", text: "Hello" },
			{ property: "count", number: 2.5 },
			{ property: "on", boolean: false },
			{ property: "accent", color: "#0b6e4f" },
		],
	};
	const saved = await call("designs", design(layer));
	assert.equal(saved.status, 200, saved.body.error);
	assert.deepEqual(
		(await call("designs/get", saved.body)).body.images[0].layers[0],
		layer,
	);
	for (const bad of [
		{ fit: "layout" },
		{ alignment: "middle" },
		{ values: [{ textRun: "a", number: 1 }] },
		{ values: [{ textRun: "a", property: "b", text: "x" }] },
		{ values: [{ property: "a" }] },
		{ values: [{ property: "a", text: "x", number: 1 }] },
		{ values: [{ property: "a", number: 1, placeholder: "n" }] },
		{ values: [{ property: "a", color: "red" }] },
	])
		assert.equal(
			(await call("designs", design({ ...riveLayer(fileId), ...bad }))).status,
			400,
			JSON.stringify(bad),
		);
	await call("designs/delete", saved.body);
});

test("upload rejects a rive payload that does not match its type", async () => {
	assert.equal(
		(
			await call("images", {
				mediaType: "application/rive",
				data: bytes("<svg/>"),
			})
		).status,
		400,
	);
	assert.equal(
		(await call("images", { mediaType: "image/svg+xml", data: bytes("RIVE") }))
			.status,
		400,
	);
	assert.equal((await call("images", riv)).status, 200);
});
