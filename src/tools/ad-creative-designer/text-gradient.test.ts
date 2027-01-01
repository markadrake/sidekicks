import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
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

type Area = [left: number, top: number, right: number, bottom: number];
type Ink = { count: number; color: [number, number, number]; bounds: Area };

const words = {
	kind: "text",
	id: "t",
	x: 100,
	y: 100,
	width: 300,
	rotation: 0,
	text: "HHHH HHHH HHHH HHHH HHHH",
	font: "Helvetica",
	size: 90,
	weight: 700,
	color: "#ffffff",
	align: "left",
	lineHeight: 1.2,
};
const stops = (from: string, to: string) => [
	{ color: from, opacity: 1, position: 0 },
	{ color: to, opacity: 1, position: 100 },
];
const linear = (angle: number, from = "#ff0000", to = "#00ff00") => ({
	kind: "linear",
	angle,
	stops: stops(from, to),
});
const all = (fill: object, text = words.text) => [
	{ start: 0, end: text.length, fill },
];
const line = (index: number, left = 100, right = 400): Area => [
	left,
	100 + index * 108,
	right,
	100 + (index + 1) * 108,
];
const canvas: Area = [0, 0, 1080, 1080];

async function inked(
	layer: object,
	areas: Area[],
	replacement?: string,
): Promise<Ink[]> {
	const { id } = (
		await call("designs", {
			title: "Shade",
			description: "",
			images: [
				{
					platform: "linkedin",
					ratio: "1:1",
					background: { kind: "solid", color: "#102040" },
					layers: [{ ...layer, placeholder: "words" }],
				},
			],
		})
	).body;
	const values = replacement
		? [{ placeholder: "words", text: replacement }]
		: [];
	const reply = await call("generate", { id, values });
	assert.equal(reply.status, 200, reply.body.error);
	const png = await readFile(reply.body.images[0].path);
	return withBrowser((evaluate) =>
		evaluate<Ink[]>(`(async () => {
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
				const width = right - left;
				const { data } = context.getImageData(left, top, width, bottom - top);
				const far = (at, other, by) =>
					[0, 1, 2].some((channel) => Math.abs(data[at + channel] - other(channel)) > by);
				const sum = [0, 0, 0];
				const bounds = [Infinity, Infinity, 0, 0];
				let count = 0;
				let solid = 0;
				for (let at = 0; at < data.length; at += 4) {
					if (!far(at, (channel) => [16, 32, 64][channel], 60)) continue;
					const x = (at / 4) % width;
					const y = Math.floor(at / 4 / width);
					count++;
					bounds[0] = Math.min(bounds[0], (left + x) / scale);
					bounds[1] = Math.min(bounds[1], (top + y) / scale);
					bounds[2] = Math.max(bounds[2], (left + x + 1) / scale);
					bounds[3] = Math.max(bounds[3], (top + y + 1) / scale);
					const inside = [-4, 4, -width * 4, width * 4].every(
						(step) => data[at + step] !== undefined && !far(at + step, (channel) => data[at + channel], 24),
					);
					if (!inside) continue;
					solid++;
					for (const channel of [0, 1, 2]) sum[channel] += data[at + channel];
				}
				return { count, color: sum.map((value) => Math.round(value / solid)), bounds };
			});
		})()`),
	);
}

const near = (ink: Ink | undefined, wanted: number[], by: number) => {
	assert.ok(ink && ink.count > 0, "no ink there");
	for (const [channel, value] of wanted.entries())
		assert.ok(
			Math.abs((ink.color[channel] ?? -999) - value) <= by,
			`${ink.color} is not near ${wanted}`,
		);
};
const reddish = (ink: Ink | undefined) =>
	assert.ok(
		ink && ink.color[0] > 200 && ink.color[1] < 60,
		`${ink?.color} is not red`,
	);
const greenish = (ink: Ink | undefined) =>
	assert.ok(
		ink && ink.color[1] > 200 && ink.color[0] < 60,
		`${ink?.color} is not green`,
	);
const sameShape = (ink: Ink | undefined, plain: Ink | undefined) => {
	assert.ok(ink && plain && plain.count > 0, "no ink there");
	assert.ok(
		Math.abs(ink.count - plain.count) <= plain.count * 0.01,
		`${ink.count} pixels instead of ${plain.count}`,
	);
	for (const [index, value] of plain.bounds.entries())
		assert.ok(
			Math.abs((ink.bounds[index] ?? -999) - value) <= 1,
			`${ink.bounds} is not ${plain.bounds}`,
		);
};

const options = {
	skip: !findBrowser() && "no browser is installed",
	timeout: 60_000,
};

test(
	"a wrapped run has one gradient from its first line to its last",
	options,
	async () => {
		const [first, , middle, , last] = await inked(
			{ ...words, parts: all(linear(180)) },
			[0, 1, 2, 3, 4].map((index) => line(index)),
		);
		reddish(first);
		near(middle, [128, 127, 0], 20);
		greenish(last);
	},
);

test(
	"a wrapped run has the same color at the same place across on every line",
	options,
	async () => {
		const text = "HHHHHHHH HHHH HHHHHHH";
		const [top, second, third, end] = await inked(
			{ ...words, width: 600, text, parts: all(linear(90), text) },
			[
				line(0, 230, 290),
				line(1, 230, 290),
				line(2, 230, 290),
				line(0, 560, 620),
			],
		);
		assert.ok(top && end);
		near(second, top.color, 6);
		near(third, top.color, 6);
		greenish(end);
	},
);

test(
	"a single-line run spans its own words, in one piece or several",
	options,
	async () => {
		const text = "HHHHHH";
		const layer = { ...words, width: 900, text };
		const areas: Area[] = [
			line(0, 100, 165),
			line(0, 262, 327),
			line(0, 425, 490),
		];
		const whole = await inked(
			{ ...layer, parts: all(linear(90), text) },
			areas,
		);
		near(whole[0], [233, 22, 0], 12);
		near(whole[1], [128, 127, 0], 12);
		near(whole[2], [22, 233, 0], 12);
		const pieces = await inked(
			{
				...layer,
				parts: [
					{ start: 0, end: 2, fill: linear(90) },
					{ start: 2, end: 4, fill: linear(90), underline: true },
					{ start: 4, end: 6, fill: linear(90) },
				],
			},
			areas,
		);
		near(pieces[0], whole[0]?.color ?? [], 6);
		near(pieces[2], whole[2]?.color ?? [], 6);
	},
);

test(
	"a layer gradient spans the layer box, not each line",
	options,
	async () => {
		const areas = [0, 1, 2, 3, 4].map((index) => line(index));
		const [first, , middle, , last] = await inked(
			{ ...words, fill: linear(180) },
			areas,
		);
		reddish(first);
		near(middle, [128, 127, 0], 20);
		greenish(last);
		const across = await inked({ ...words, width: 600, fill: linear(90) }, [
			line(0, 100, 160),
			line(1, 100, 160),
			line(0, 300, 360),
		]);
		near(across[0], [242, 13, 0], 14);
		near(across[1], across[0]?.color ?? [], 6);
		near(across[2], [140, 115, 0], 20);
	},
);

test(
	"a radial layer gradient runs out from the middle of the layer box",
	options,
	async () => {
		const [corner, middle] = await inked(
			{
				...words,
				fill: { kind: "radial", stops: stops("#ff0000", "#00ff00") },
			},
			[line(0, 100, 165), line(2, 220, 280)],
		);
		greenish(corner);
		reddish(middle);
	},
);

test(
	"a layer gradient follows auto-fit, growUp, a fade and rotation",
	options,
	async () => {
		const [fitted] = await inked(
			{ ...words, fill: linear(180) },
			[canvas],
			"HH",
		);
		assert.ok(fitted);
		const shrunk = await inked(
			{ ...words, fill: linear(180), maxHeight: 300 },
			[
				[100, 100, 400, 160],
				[100, 340, 400, 400],
			],
		);
		reddish(shrunk[0]);
		greenish(shrunk[1]);
		const grown = await inked(
			{
				...words,
				y: 700,
				growUp: true,
				fill: linear(180),
				fade: { color: "#102040", extra: 20 },
			},
			[
				[100, 160, 400, 268],
				[100, 592, 400, 700],
			],
		);
		reddish(grown[0]);
		greenish(grown[1]);
		const turned = await inked(
			{
				...words,
				x: 240,
				y: 300,
				width: 600,
				rotation: 90,
				text: "HHHHHHHH HHHHHHHH HHHHHHHH",
				fill: linear(180),
			},
			[
				[594, 60, 702, 660],
				[378, 60, 486, 660],
			],
		);
		reddish(turned[0]);
		greenish(turned[1]);
	},
);

test(
	"words with their own fill keep it inside a layer with a gradient",
	options,
	async () => {
		const text = "HHHH HHHH HHHH HHHH";
		const [first, solid, shaded, last] = await inked(
			{
				...words,
				text,
				fill: linear(180),
				parts: [
					{ start: 5, end: 9, fill: { kind: "solid", color: "#ffffff" } },
					{ start: 10, end: 14, fill: linear(90, "#0000ff", "#ff00ff") },
				],
			},
			[line(0), line(1), line(2, 100, 165), line(3)],
		);
		reddish(first);
		near(solid, [255, 255, 255], 2);
		near(shaded, [32, 0, 255], 14);
		greenish(last);
	},
);

test(
	"a gradient leaves the shape of the letters as solid text draws it",
	options,
	async () => {
		const layer = {
			...words,
			width: 520,
			text: "fjord jiffy WAVY Toffee gyp fluff",
			lineHeight: 0.9,
			letterSpacing: -6,
			parts: [
				{ start: 0, end: 11, italic: true },
				{ start: 12, end: 23, underline: true },
			],
		};
		const white = linear(180, "#ffffff", "#ffffff");
		const [plain] = await inked(layer, [canvas]);
		const [shaded] = await inked({ ...layer, fill: white }, [canvas]);
		sameShape(shaded, plain);
		const upright = { ...layer, parts: [] };
		const [solid] = await inked(upright, [canvas]);
		const [run] = await inked({ ...upright, parts: all(white, upright.text) }, [
			canvas,
		]);
		sameShape(run, solid);
	},
);

test(
	"a text layer without a gradient is drawn as plain text in its color",
	options,
	async () => {
		const [ink] = await inked(words, [line(0)]);
		near(ink, [255, 255, 255], 1);
		const drawn = await withBrowser((evaluate) =>
			evaluate<{ elements: number; styled: boolean }>(`(async () => {
			const { Artwork } = await import("/tools/ad-creative-designer/client/render.js");
			const artwork = new Artwork();
			document.body.append(artwork.frame);
			artwork.paint({ background: { kind: "solid", color: "#102040" }, layers: [${JSON.stringify(words)}] }, 1080, new Map());
			const text = artwork.frame.firstElementChild;
			return { elements: text.querySelectorAll("*").length, styled: text.style.cssText.includes("background") };
		})()`),
		);
		assert.deepEqual(drawn, { elements: 0, styled: false });
	},
);
