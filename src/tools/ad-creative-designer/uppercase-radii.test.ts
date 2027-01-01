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

const design = (layers: object[]) => ({
	title: "Corners",
	description: "",
	images: [
		{
			platform: "linkedin",
			ratio: "1:1",
			background: { kind: "solid", color: "#102040" },
			layers,
		},
	],
});

const words = {
	kind: "text",
	id: "t",
	x: 100,
	y: 100,
	width: 500,
	rotation: 0,
	text: "quiet harbour lights",
	font: "Helvetica",
	size: 90,
	weight: 700,
	color: "#ffffff",
	align: "left",
	lineHeight: 1.2,
};

const box = {
	kind: "box",
	id: "card",
	x: 100,
	y: 100,
	width: 400,
	height: 400,
	rotation: 0,
	fill: { kind: "solid", color: "#ffffff" },
};

const picture = async () =>
	(
		await call("images", {
			mediaType: "image/svg+xml",
			data: Buffer.from(
				`<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20" fill="#ffffff"/></svg>`,
			).toString("base64"),
		})
	).body.id as string;

const shot = (id: string, imageId: string) => ({
	kind: "image",
	id,
	x: 100,
	y: 100,
	width: 400,
	height: 400,
	rotation: 0,
	blur: 0,
	imageId,
});

type Spot = [x: number, y: number];
type Ink = { count: number; bounds: number[] };
type Seen = { spots: string[]; ink: Ink; red: Ink };

const measure = (source: string, spots: Spot[]) => `
	const picture = ${source};
	const canvas = document.createElement("canvas");
	canvas.width = picture.width;
	canvas.height = picture.height;
	const context = canvas.getContext("2d");
	context.drawImage(picture, 0, 0);
	const scale = canvas.width / 1080;
	const { width, height } = canvas;
	const { data } = context.getImageData(0, 0, width, height);
	const inkOf = (holds) => {
		const bounds = [Infinity, Infinity, 0, 0];
		let count = 0;
		for (let at = 0; at < data.length; at += 4) {
			if (!holds(data[at], data[at + 1], data[at + 2])) continue;
			const x = (at / 4) % width;
			const y = Math.floor(at / 4 / width);
			count++;
			bounds[0] = Math.min(bounds[0], x);
			bounds[1] = Math.min(bounds[1], y);
			bounds[2] = Math.max(bounds[2], x);
			bounds[3] = Math.max(bounds[3], y);
		}
		return { count, bounds };
	};
	return {
		spots: ${JSON.stringify(spots)}.map(([x, y]) => {
			const at = (Math.round(y * scale) * width + Math.round(x * scale)) * 4;
			const [red, green, blue] = data.slice(at, at + 3);
			if (red > 200 && green > 200 && blue > 200) return "white";
			if (red > 200 && green < 60 && blue < 60) return "red";
			if (red < 40 && green < 55 && blue < 90) return "ground";
			return [red, green, blue].join();
		}),
		ink: inkOf((red, green, blue) => Math.abs(red - 16) > 60 || Math.abs(green - 32) > 60 || Math.abs(blue - 64) > 60),
		red: inkOf((red, green, blue) => red > 180 && green < 80 && blue < 80),
	};
`;

async function generated(
	layers: object[],
	spots: Spot[] = [],
	values: object[] = [],
): Promise<Seen & { id: string }> {
	const { id } = (await call("designs", design(layers))).body;
	const reply = await call("generate", { id, values });
	assert.equal(reply.status, 200, reply.body.error);
	const png = await readFile(reply.body.images[0].path);
	const seen = await withBrowser((evaluate) =>
		evaluate<Seen>(`(async () => {
			const source = new Image();
			source.src = "data:image/png;base64,${png.toString("base64")}";
			await source.decode();
			${measure("source", spots)}
		})()`),
	);
	return { id, ...seen };
}

const still = (layer: object) =>
	withBrowser((evaluate) =>
		evaluate<Seen>(`(async () => {
			const { drawStill } = await import("/tools/ad-creative-designer/client/render.js");
			const image = ${JSON.stringify(design([layer]).images[0])};
			const drawn = await drawStill(image, image.layers, 1080, { width: 1080, height: 1080 }, new Map(), true);
			${measure("drawn", [])}
		})()`),
	);

function sameInk(ink: Ink, wanted: Ink) {
	assert.ok(wanted.count > 0, "no ink there");
	assert.ok(
		Math.abs(ink.count - wanted.count) <= Math.max(2, wanted.count / 1000),
		`${ink.count} ${wanted.count}`,
	);
	assert.ok(
		ink.bounds.every(
			(edge, at) => Math.abs(edge - (wanted.bounds[at] ?? 0)) <= 1,
		),
		`${ink.bounds.join()} ${wanted.bounds.join()}`,
	);
}

const differs = (ink: Ink, other: Ink) =>
	assert.notEqual(
		[ink.count, ...ink.bounds].join(),
		[other.count, ...other.bounds].join(),
	);

const options = {
	skip: !findBrowser() && "no browser is installed",
	timeout: 90_000,
};

test("uppercase and radii are saved and read back", async () => {
	const imageId = await picture();
	const radii = [120, 0, 24.5, 8];
	const layers = [
		{ ...words, uppercase: true },
		{ ...words, id: "plain" },
		{ ...box, radius: 10, radii },
		{ ...box, id: "round", radius: 10 },
		{ ...shot("shot", imageId), radii },
		shot("square", imageId),
	];
	const client = new Client({ name: "test", version: "0.1.0" });
	await client.connect(
		new StreamableHTTPClientTransport(new URL("/mcp", base)),
	);
	const run = async (name: string, args: Record<string, unknown>) =>
		(await client.callTool({ name, arguments: args })).structuredContent as any;

	const { id } = (await call("designs", design(layers))).body;
	const saved = await run("saveDesign", design(layers));
	for (const read of [
		(await call("designs/get", { id })).body,
		await run("getDesign", saved),
	])
		assert.deepEqual(read.images[0].layers, layers);
	await client.close();
});

test("uppercase and radii that do not fit are refused", async () => {
	const imageId = await picture();
	const client = new Client({ name: "test", version: "0.1.0" });
	await client.connect(
		new StreamableHTTPClientTransport(new URL("/mcp", base)),
	);
	const cases: [object, RegExp][] = [
		[{ ...words, uppercase: "yes" }, /uppercase must be a boolean/],
		[{ ...box, uppercase: true }, /unknown property "uppercase"/],
	];
	for (const layer of [box, shot("shot", imageId)])
		cases.push(
			[{ ...layer, radii: [1, 2, 3] }, /radii must NOT have fewer than 4/],
			[{ ...layer, radii: [1, 2, 3, 4, 5] }, /radii must NOT have more than 4/],
			[{ ...layer, radii: [1, -2, 3, 4] }, /must be >= 0 in radii\[1\]/],
			[{ ...layer, radii: [1, "2", 3, 4] }, /must be a number in radii\[1\]/],
			[{ ...layer, radii: 12 }, /radii must be an array/],
		);
	for (const [layer, message] of cases) {
		const reply = await call("designs", design([layer]));
		assert.equal(reply.status, 400);
		assert.match(reply.body.error, message);
		const result = await client.callTool({
			name: "saveDesign",
			arguments: design([layer]),
		});
		assert.equal(result.isError, true);
		assert.match((result.content as { text: string }[])[0]!.text, message);
	}
	await client.close();
});

test(
	"uppercase draws like typed capitals and keeps the stored text",
	options,
	async () => {
		const filled = (text: string) => [{ placeholder: "words", text }];
		const slot = { ...words, placeholder: "words" };
		const values = filled("small kicker line");
		const upper = await generated([{ ...slot, uppercase: true }], [], values);
		const typed = await generated([slot], [], filled("SMALL KICKER LINE"));
		const lower = await generated([slot], [], values);
		sameInk(upper.ink, typed.ink);
		differs(upper.ink, lower.ink);
		const read = (await call("designs/get", { id: upper.id })).body;
		assert.equal(read.images[0].layers[0].text, words.text);
	},
);

test(
	"uppercase works with fitting, growing up, fade, spacing and gradient",
	options,
	async () => {
		const styled = {
			...words,
			y: 900,
			growUp: true,
			maxHeight: 200,
			minSize: 20,
			letterSpacing: -3,
			fade: { color: "#000000", extra: 40 },
			fill: {
				kind: "linear",
				angle: 90,
				stops: [
					{ color: "#ff0000", opacity: 1, position: 0 },
					{ color: "#00ff00", opacity: 1, position: 100 },
				],
			},
		};
		const upper = await generated([{ ...styled, uppercase: true }]);
		const typed = await generated([
			{ ...styled, text: styled.text.toUpperCase() },
		]);
		sameInk(upper.ink, typed.ink);
		sameInk(upper.red, typed.red);
		differs(upper.ink, (await generated([styled])).ink);
	},
);

test("video stills draw uppercase like typed capitals", options, async () => {
	const upper = await still({ ...words, uppercase: true });
	sameInk(
		upper.ink,
		(await still({ ...words, text: "QUIET HARBOUR LIGHTS" })).ink,
	);
	differs(upper.ink, (await still(words)).ink);
});

test(
	"colored parts stay on their characters, also after a sharp s",
	options,
	async () => {
		const red = { kind: "solid", color: "#ff0000" };
		const gradient = {
			kind: "linear",
			angle: 90,
			stops: [
				{ color: "#ff0000", opacity: 1, position: 0 },
				{ color: "#ff0000", opacity: 1, position: 100 },
			],
		};
		for (const fill of [red, gradient]) {
			const upper = await generated([
				{
					...words,
					text: "straße zum see",
					uppercase: true,
					parts: [{ start: 7, end: 10, fill }],
				},
			]);
			const typed = await generated([
				{
					...words,
					text: "STRASSE ZUM SEE",
					parts: [{ start: 8, end: 11, fill }],
				},
			]);
			sameInk(upper.ink, typed.ink);
			sameInk(upper.red, typed.red);
		}
	},
);

const cornerSpots = (
	left: number,
	top: number,
	right: number,
	bottom: number,
): Spot[] => [
	[left + 6, top + 6],
	[right - 6, top + 6],
	[right - 6, bottom - 6],
	[left + 6, bottom - 6],
];
const square = cornerSpots(100, 100, 500, 500);
const only = (index: number) =>
	[0, 1, 2, 3].map((at) => (at === index ? 150 : 0));
const cut = (index: number) =>
	[0, 1, 2, 3].map((at) => (at === index ? "ground" : "white")).join();

test("each radius rounds its own corner of a box", options, async () => {
	for (const index of [0, 1, 2, 3]) {
		const seen = await generated([{ ...box, radii: only(index) }], square);
		assert.equal(seen.spots.join(), cut(index));
	}
});

test("each radius rounds its own corner of a picture", options, async () => {
	const imageId = await picture();
	for (const index of [0, 2]) {
		const seen = await generated(
			[{ ...shot("s", imageId), radii: only(index) }],
			square,
		);
		assert.equal(seen.spots.join(), cut(index));
	}
	const contained = await generated(
		[{ ...shot("s", imageId), fit: "contain", radii: only(0) }],
		cornerSpots(100, 200, 500, 400),
	);
	assert.equal(contained.spots.join(), cut(0));
});

test(
	"radii win over radius, and radius alone rounds all",
	options,
	async () => {
		const imageId = await picture();
		for (const layer of [box, shot("s", imageId)]) {
			const alone = await generated([{ ...layer, radius: 150 }], square);
			assert.equal(alone.spots.join(), "ground,ground,ground,ground");
			const both = await generated(
				[{ ...layer, radius: 150, radii: only(0) }],
				square,
			);
			assert.equal(both.spots.join(), cut(0));
			const none = await generated(
				[{ ...layer, radius: 150, radii: [0, 0, 0, 0] }],
				square,
			);
			assert.equal(none.spots.join(), "white,white,white,white");
		}
	},
);

test("a box's stroke and rotation follow radii", options, async () => {
	const stroked = await generated(
		[{ ...box, radii: only(0), stroke: { color: "#ff0000", width: 20 } }],
		[...square, [145, 145]],
	);
	assert.equal(stroked.spots.join(), "ground,red,red,red,red");
	const turned = await generated(
		[{ ...box, radii: only(0), rotation: 90 }],
		square,
	);
	assert.equal(turned.spots.join(), cut(1));
});
