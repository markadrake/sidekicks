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
	exports = await mkdtemp(join(tmpdir(), "sidekicks-group-exports-"));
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

const box = (id: string, width: number | undefined, height: number) => ({
	kind: "box",
	id,
	...(width && { width }),
	height,
	rotation: 0,
	fill: { kind: "solid", color: "#ff0000" },
});

const words = (id: string, text: string, extra: object = {}) => ({
	kind: "text",
	id,
	rotation: 0,
	text,
	font: "Helvetica",
	size: 50,
	weight: 400,
	color: "#000000",
	align: "left",
	lineHeight: 1.2,
	...extra,
});

const stack = (id: string, children: object[], extra: object = {}) => ({
	kind: "group",
	id,
	x: 100,
	y: 200,
	width: 600,
	direction: "vertical",
	gap: 20,
	align: "start",
	children,
	...extra,
});

const inner = (id: string, children: object[], extra: object = {}) => ({
	kind: "group",
	id,
	direction: "horizontal",
	gap: 10,
	align: "start",
	children,
	...extra,
});

const design = (...creatives: object[][]) => ({
	title: "Groups",
	description: "",
	images: creatives.map((layers) => ({
		platform: "linkedin",
		ratio: "1:1",
		background: { kind: "solid", color: "#ffffff" },
		layers,
	})),
});

async function save(...creatives: object[][]): Promise<string> {
	const { status, body } = await call("designs", design(...creatives));
	assert.equal(status, 200, body.error);
	return body.id;
}

async function refusal(layers: object[]): Promise<string> {
	const { status, body } = await call("designs", design(layers));
	assert.equal(status, 400);
	return body.error;
}

type Position = {
	id: string;
	groupId: string;
	x: number;
	y: number;
	width: number;
	height: number;
};

async function generate(id: string, values: object[] = []) {
	const { status, body } = await call("generate", { id, values });
	assert.equal(status, 200, body.error);
	return body.images as { path: string; groupChildren?: Position[] }[];
}

const boxesOf = (positions: Position[] = []) =>
	Object.fromEntries(
		positions.map(({ id, x, y, width, height }) => [id, [x, y, width, height]]),
	);

const drawing = {
	skip: !findBrowser() && "no browser is installed",
	timeout: 90_000,
};

test("stacks place children by direction, gap and align", drawing, async () => {
	const children = () => [box("a", 200, 100), box("b", 400, 50)];
	const id = await save(
		[stack("g", children())],
		[stack("g", children(), { align: "center" })],
		[stack("g", children(), { align: "end" })],
		[stack("g", children(), { direction: "horizontal" })],
		[stack("g", children(), { direction: "horizontal", align: "center" })],
		[stack("g", children(), { direction: "horizontal", align: "end" })],
		[stack("g", [box("a", undefined, 100)])],
		[box("plain", 100, 100)].map((layer) => ({ ...layer, x: 0, y: 0 })),
	);
	const images = await generate(id);
	assert.deepEqual(
		images.slice(0, 7).map((image) => boxesOf(image.groupChildren)),
		[
			{ a: [100, 200, 200, 100], b: [100, 320, 400, 50] },
			{ a: [300, 200, 200, 100], b: [200, 320, 400, 50] },
			{ a: [500, 200, 200, 100], b: [300, 320, 400, 50] },
			{ a: [100, 200, 200, 100], b: [320, 200, 400, 50] },
			{ a: [100, 200, 200, 100], b: [320, 225, 400, 50] },
			{ a: [100, 200, 200, 100], b: [320, 250, 400, 50] },
			{ a: [100, 200, 600, 100] },
		],
	);
	assert.equal(images[7]?.groupChildren, undefined);
	assert.deepEqual(
		images[0]?.groupChildren?.map(({ groupId }) => groupId),
		["g", "g"],
	);
});

test("text moves what follows it as it grows or shrinks", drawing, async () => {
	const after = () => box("next", 100, 40);
	const long = "a much longer headline that has to wrap onto more lines";
	const id = await save(
		[stack("g", [words("t", "Short"), after()])],
		[stack("g", [words("t", long), after()])],
		[stack("g", [words("t", long, { maxHeight: 70, minSize: 10 }), after()])],
	);
	const [short, grown, fitted] = (await generate(id)).map((image) =>
		boxesOf(image.groupChildren),
	);
	assert.deepEqual(short?.t, [100, 200, 600, 60]);
	assert.deepEqual(short?.next, [100, 280, 100, 40]);
	const tall = grown?.t?.[3] ?? 0;
	assert.ok(tall >= 120, `wrapped to ${tall}`);
	assert.equal(grown?.next?.[1], 200 + tall + 20);
	const shrunk = fitted?.t?.[3] ?? 0;
	assert.ok(shrunk > 0 && shrunk <= 70, `fitted to ${shrunk}`);
	assert.equal(fitted?.next?.[1], 200 + shrunk + 20);
});

test("hidden and empty children take no space or gap", drawing, async () => {
	const id = await save([
		stack("g", [
			words("empty", ""),
			box("a", 100, 40),
			{ ...box("hidden", 100, 500), hidden: true },
			words("blank", "  "),
			inner("nothing", [words("none", "", { width: 100 })]),
			box("b", 100, 40),
		]),
		stack("off", [box("c", 100, 40)], { hidden: true }),
	]);
	const [image] = await generate(id);
	assert.deepEqual(boxesOf(image?.groupChildren), {
		a: [100, 200, 100, 40],
		b: [100, 260, 100, 40],
	});
});

test("a row nests inside a stack", drawing, async () => {
	const row = inner("row", [box("one", 50, 50), box("two", 50, 80)], {
		align: "end",
	});
	const id = await save([
		stack("g", [box("top", 100, 40), row, box("below", 100, 40)]),
	]);
	const [image] = await generate(id);
	assert.deepEqual(boxesOf(image?.groupChildren), {
		top: [100, 200, 100, 40],
		row: [100, 260, 600, 80],
		one: [100, 290, 50, 50],
		two: [160, 260, 50, 80],
		below: [100, 360, 100, 40],
	});
	assert.equal(
		image?.groupChildren?.find(({ id }) => id === "one")?.groupId,
		"row",
	);
});

test("a group child is drawn where it is reported", drawing, async () => {
	const id = await save([
		stack("g", [box("a", 200, 100), box("b", 200, 100)], { align: "center" }),
	]);
	const [image] = await generate(id);
	const png = await readFile((image as { path: string }).path);
	const ink = await withBrowser((evaluate) =>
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
			return [[400, 250], [400, 310], [400, 370], [290, 250]].map(([x, y]) =>
				context.getImageData(x * scale, y * scale, 1, 1).data[1]);
		})()`),
	);
	assert.deepEqual(
		ink.map((green) => green < 40),
		[true, false, true, false],
	);
});

test("placeholders inside groups are listed and filled", drawing, async () => {
	const picture = (
		await call("images", {
			mediaType: "image/svg+xml",
			data: Buffer.from(
				`<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20" fill="#000000"/></svg>`,
			).toString("base64"),
		})
	).body.id;
	const wide = (
		await call("images", {
			mediaType: "image/svg+xml",
			data: Buffer.from(
				`<svg xmlns="http://www.w3.org/2000/svg" width="40" height="10"><rect width="40" height="10" fill="#000000"/></svg>`,
			).toString("base64"),
		})
	).body.id;
	const id = await save([
		stack("g", [
			words("t", "Hi", { placeholder: "headline" }),
			{
				kind: "image",
				id: "p",
				width: 200,
				rotation: 0,
				blur: 0,
				imageId: picture,
				placeholder: "photo",
			},
			inner("row", [
				{
					kind: "icon",
					id: "i",
					width: 40,
					rotation: 0,
					source: "lucide",
					name: "megaphone",
					placeholder: "mark",
				},
			]),
		]),
	]);
	const { body } = await (async () => {
		const response = await fetch(`${base}/api/ad-creative-designer/designs`);
		return { body: await response.json() };
	})();
	const listed = body.designs.find((item: { id: string }) => item.id === id);
	assert.deepEqual(
		listed.placeholders.map(({ name }: { name: string }) => name),
		["headline", "photo", "mark"],
	);
	assert.equal(listed.groupChildren, undefined);
	const [image] = await generate(id, [
		{ placeholder: "headline", text: "Hi\nthere" },
		{ placeholder: "photo", imageId: wide },
		{ placeholder: "mark", icon: "bell" },
	]);
	const boxes = boxesOf(image?.groupChildren);
	assert.deepEqual(boxes.t, [100, 200, 600, 120]);
	assert.deepEqual(boxes.p, [100, 340, 200, 50]);
	assert.deepEqual(boxes.i, [100, 410, 40, 40]);
});

test("one level of nesting is saved and two are refused", async () => {
	await save([stack("g", [inner("row", [box("a", 10, 10)])])]);
	const error = await refusal([
		stack("g", [inner("row", [inner("deep", [box("a", 10, 10)])])]),
	]);
	assert.match(error, /children\[0\]\.children\[0\]/);
	assert.match(error, /must be one of text, image, rive/);
	assert.doesNotMatch(error, /group,|, group$/m);
});

test("a group is checked when it is saved", async () => {
	assert.match(
		await refusal([
			{ ...box("a", 10, 10), x: 0, y: 0 },
			stack("g", [box("a", 10, 10)]),
		]),
		/unique/,
	);
	assert.match(
		await refusal([
			stack("g", [inner("row", [box("a", 10, 10)]), box("a", 10, 10)]),
		]),
		/unique/,
	);
	assert.match(
		await refusal([
			stack("g", [words("t", "Wide")], { direction: "horizontal" }),
		]),
		/"t" needs a width.*"g"/,
	);
	assert.match(
		await refusal([stack("g", [{ ...box("a", 10, 10), x: 5 }])]),
		/unknown property "x"/,
	);
	assert.match(
		await refusal([
			stack("g", [
				{
					kind: "icon",
					id: "i",
					rotation: 0,
					source: "lucide",
					name: "no-such-icon",
				},
			]),
		]),
		/no-such-icon/,
	);
});

test("a child takes every setting its layer has but its place", async () => {
	const spec = JSON.parse(
		await readFile(new URL("openapi.json", import.meta.url), "utf8"),
	);
	const schemas = spec.components.schemas;
	const placing = [
		"x",
		"y",
		"lockCenterX",
		"lockCenterY",
		"growUp",
		"fullWidth",
		"fullHeight",
	];
	for (const kind of [
		"TextLayer",
		"ImageLayer",
		"RiveLayer",
		"GradientLayer",
		"LineLayer",
		"BoxLayer",
		"IconLayer",
	])
		assert.deepEqual(
			Object.keys(schemas[`Child${kind}`].properties).sort(),
			Object.keys(schemas[kind].properties)
				.filter((name) => !placing.includes(name))
				.sort(),
			kind,
		);
});
