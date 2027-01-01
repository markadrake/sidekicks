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
	images: [
		{
			platform: "x",
			ratio: "4:5",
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
	const { body: image } = await call("images/get", { id: imageId });
	assert.ok(image.mediaType === source.mediaType && image.data === source.data);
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
		{ ...design(), platform: "x" },
		{ ...design(), ratio: "4:5" },
		{ ...design(), images: [{ ...design().images[0], ratio: "9:16" }] },
		{ ...design(), images: [{ ...design().images[0], platform: undefined }] },
		{ ...design(), images: [{ ...design().images[0], ratio: undefined }] },
		{ ...design(), images: [] },
		{ ...design(), images: Array(21).fill(design().images[0]) },
	])
		assert.equal((await call("designs", bad)).status, 400);
});

test("1.91:1 on an x creative is refused, naming the creative", async () => {
	const [image] = design().images;
	const images = [
		{ ...image, platform: "linkedin", ratio: "1.91:1" },
		{ ...image, name: "Wide", ratio: "1.91:1" },
	];
	const reply = await call("designs", { ...design(), images });
	assert.equal(reply.status, 400);
	assert.equal(
		reply.body.error,
		'Creative "Wide": the 1.91:1 ratio is only for linkedin, and this creative is on x',
	);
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

test("a wrong layer is named with only the errors of its kind", async () => {
	const client = new Client({ name: "test", version: "0.1.0" });
	await client.connect(
		new StreamableHTTPClientTransport(new URL("/mcp", base)),
	);
	const [gradient] = design().images[0]!.layers;
	const text = {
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
	};
	const kinds =
		"kind must be one of text, image, rive, gradient, line, box, icon, group";
	const cases: [object[], string][] = [
		[
			[{ ...text, letterSpacing: "0.12em" }],
			'images[0].layers[0] (text layer "t"): letterSpacing must be a number',
		],
		[
			[{ ...text, tracking: 12 }],
			'images[0].layers[0] (text layer "t"): unknown property "tracking"',
		],
		[
			[{ ...gradient, tracking: 12 }],
			'images[0].layers[0] (gradient layer "g"): unknown property "tracking"',
		],
		[
			[{ ...gradient, gradient: { kind: "conic" } }],
			'images[0].layers[0] (gradient layer "g"): gradient.kind must be one of linear, radial',
		],
		[
			[gradient!, { ...text, kind: undefined }],
			`images[0].layers[1] (layer "t"): ${kinds}`,
		],
		[
			[{ ...text, kind: "shape", id: undefined }],
			`images[0].layers[0]: ${kinds}`,
		],
	];
	for (const [layers, error] of cases) {
		const body = {
			...design(),
			images: [{ ...design().images[0], layers }],
		};
		assert.deepEqual(await call("designs", body), {
			status: 400,
			body: { error },
		});
		const result = await client.callTool({
			name: "saveDesign",
			arguments: body,
		});
		assert.equal(result.isError, true);
		assert.deepEqual(result.content, [{ type: "text", text: error }]);
	}
	await client.close();
});

const shadow = { x: 0, y: 12, blur: 32, color: "#000000", opacity: 0.3 };
const card = {
	kind: "box",
	id: "card",
	description: "Holds the quote",
	x: 40,
	y: 60,
	width: 500,
	height: 300,
	rotation: -8,
	fill: {
		kind: "linear",
		angle: 90,
		stops: [
			{ color: "#0b6e4f", opacity: 1, position: 0 },
			{ color: "#102040", opacity: 0, position: 100 },
		],
	},
	radius: 999,
	stroke: { color: "#ffffff", width: 6 },
	opacity: 0.8,
	shadow,
	lockCenterX: true,
	lockCenterY: true,
	hidden: true,
};
const outline = {
	kind: "box",
	id: "frame",
	x: 0,
	y: 0,
	width: 100,
	height: 100,
	rotation: 0,
};
const rounded = (imageId: string) => ({
	kind: "image",
	id: "shot",
	x: 0,
	y: 0,
	width: 100,
	rotation: 0,
	blur: 0,
	imageId,
	radius: 24,
	opacity: 0.5,
	shadow,
});
const holding = (...layers: object[]) => ({
	...design(),
	images: [{ ...design().images[0], layers }],
});

test("box layers and image effects are saved and read back", async () => {
	const { id: imageId } = (await call("images", file("<svg/>"))).body;
	const layers = [card, outline, rounded(imageId)];
	const client = new Client({ name: "test", version: "0.1.0" });
	await client.connect(
		new StreamableHTTPClientTransport(new URL("/mcp", base)),
	);
	const run = async (name: string, args: Record<string, unknown>) =>
		(await client.callTool({ name, arguments: args })).structuredContent as any;

	const { id } = (await call("designs", holding(...layers))).body;
	assert.deepEqual(
		(await call("designs/get", { id })).body.images[0].layers,
		layers,
	);
	const saved = await run("saveDesign", holding(...layers));
	assert.deepEqual((await run("getDesign", saved)).images[0].layers, layers);
	await client.close();
	await call("designs/delete", { id });
	await call("designs/delete", saved);
});

test("box and image values out of range are refused", async () => {
	const { id: imageId } = (await call("images", file("<svg/>"))).body;
	const effects = [
		{ radius: -1 },
		{ opacity: -0.1 },
		{ opacity: 1.1 },
		{ shadow: { ...shadow, blur: -1 } },
		{ shadow: { ...shadow, opacity: 2 } },
		{ shadow: { ...shadow, color: "black" } },
		{ shadow: { x: 0, y: 0, blur: 0, color: "#000000" } },
	];
	for (const layer of [
		...effects.map((bad) => ({ ...card, ...bad })),
		...effects.map((bad) => ({ ...rounded(imageId), ...bad })),
		{ ...card, width: 0 },
		{ ...card, height: 0 },
		{ ...card, rotation: undefined },
		{ ...card, stroke: { color: "#ffffff", width: 0 } },
		{ ...card, stroke: { color: "#ffffff" } },
		{ ...card, fill: { kind: "solid", color: "red" } },
	])
		assert.equal(
			(await call("designs", holding(layer))).status,
			400,
			JSON.stringify(layer),
		);
});

const fitted = {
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
};

test("a text layer's height limit is saved and read back", async () => {
	const layers = [
		{ ...fitted, maxHeight: 240, minSize: 40 },
		{ ...fitted, id: "limit", maxHeight: 240 },
		{ ...fitted, id: "free" },
	];
	const client = new Client({ name: "test", version: "0.1.0" });
	await client.connect(
		new StreamableHTTPClientTransport(new URL("/mcp", base)),
	);
	const run = async (name: string, args: Record<string, unknown>) =>
		(await client.callTool({ name, arguments: args })).structuredContent as any;

	const { id } = (await call("designs", holding(...layers))).body;
	assert.deepEqual(
		(await call("designs/get", { id })).body.images[0].layers,
		layers,
	);
	const saved = await run("saveDesign", holding(...layers));
	assert.deepEqual((await run("getDesign", saved)).images[0].layers, layers);
	await client.close();
	await call("designs/delete", { id });
	await call("designs/delete", saved);
});

test("a text layer's height limit out of range is refused", async () => {
	const client = new Client({ name: "test", version: "0.1.0" });
	await client.connect(
		new StreamableHTTPClientTransport(new URL("/mcp", base)),
	);
	for (const bad of [
		{ maxHeight: 0 },
		{ maxHeight: -10 },
		{ maxHeight: "240" },
		{ minSize: 0 },
		{ minSize: "40" },
	]) {
		const body = holding({ ...fitted, ...bad });
		assert.equal((await call("designs", body)).status, 400);
		const result = await client.callTool({
			name: "saveDesign",
			arguments: body,
		});
		assert.equal(result.isError, true, JSON.stringify(bad));
	}
	await client.close();
});

const shade = {
	kind: "linear",
	angle: 180,
	stops: [
		{ color: "#ff0000", opacity: 1, position: 0 },
		{ color: "#00ff00", opacity: 1, position: 100 },
	],
};

test("a text layer's gradient is saved and read back", async () => {
	const layers = [
		{ ...fitted, fill: shade },
		{
			...fitted,
			id: "radial",
			fill: {
				kind: "radial",
				stops: shade.stops,
				centerX: 20,
				centerY: 80,
				reach: 140,
			},
		},
		{ ...fitted, id: "plain" },
	];
	const client = new Client({ name: "test", version: "0.1.0" });
	await client.connect(
		new StreamableHTTPClientTransport(new URL("/mcp", base)),
	);
	const run = async (name: string, args: Record<string, unknown>) =>
		(await client.callTool({ name, arguments: args })).structuredContent as any;

	const { id } = (await call("designs", holding(...layers))).body;
	assert.deepEqual(
		(await call("designs/get", { id })).body.images[0].layers,
		layers,
	);
	const saved = await run("saveDesign", holding(...layers));
	assert.deepEqual((await run("getDesign", saved)).images[0].layers, layers);
	await client.close();
	await call("designs/delete", { id });
	await call("designs/delete", saved);
});

test("a text layer's gradient that does not fit is refused", async () => {
	const client = new Client({ name: "test", version: "0.1.0" });
	await client.connect(
		new StreamableHTTPClientTransport(new URL("/mcp", base)),
	);
	for (const fill of [
		"#ff0000",
		{ kind: "solid", color: "#ff0000" },
		{ kind: "conic", stops: shade.stops },
		{ kind: "linear", stops: shade.stops },
		{ ...shade, stops: shade.stops.slice(1) },
		{ ...shade, stops: [shade.stops[0], { ...shade.stops[1], color: "red" }] },
		{ kind: "radial", stops: shade.stops, reach: 0 },
	]) {
		const body = holding({ ...fitted, fill });
		assert.equal((await call("designs", body)).status, 400);
		const result = await client.callTool({
			name: "saveDesign",
			arguments: body,
		});
		assert.equal(result.isError, true, JSON.stringify(fill));
	}
	assert.deepEqual(
		await call(
			"designs",
			holding({ ...fitted, fill: { kind: "solid", color: "#ff0000" } }),
		),
		{
			status: 400,
			body: {
				error:
					'images[0].layers[0] (text layer "t"): fill.kind must be one of linear, radial',
			},
		},
	);
	await client.close();
});
