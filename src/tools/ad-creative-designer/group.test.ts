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

const over = (id: string, children: object[], extra: object = {}) => ({
	kind: "group",
	id,
	direction: "overlay",
	children,
	...extra,
});

const button = (label = "Sign up") =>
	over(
		"button",
		[
			{ ...box("pill", undefined, 96), radius: 48 },
			words("label", label, {
				align: "center",
				color: "#ffffff",
				size: 40,
			}),
		],
		{ width: 320 },
	);

test(
	"an overlay is as big as its largest child and places the rest on both axes",
	drawing,
	async () => {
		const edges = ["start", "center", "end"];
		const cases = edges.flatMap((align) =>
			edges.map((alignY) => ({ align, alignY })),
		);
		const id = await save(
			...cases.map((extra) => [
				stack("g", [
					over("o", [box("wide", 400, 50), box("tall", 200, 120)], extra),
					box("next", 100, 40),
				]),
			]),
			[
				stack("g", [
					over("o", [box("wide", 400, 50), box("tall", 200, 120)], { gap: 90 }),
					box("next", 100, 40),
				]),
			],
			[
				stack("g", [over("o", [box("wide", 400, 50), box("tall", 200, 120)])], {
					align: "center",
				}),
			],
			[
				over("o", [box("wide", 400, 50), box("tall", 200, 120)], {
					x: 100,
					y: 200,
					width: 900,
					align: "end",
					alignY: "end",
				}),
			],
			[
				stack(
					"g",
					[
						box("first", 100, 40),
						over("o", [box("wide", 400, 50), box("tall", 200, 120)], {
							width: 500,
						}),
						box("last", 100, 40),
					],
					{ direction: "horizontal", align: "end" },
				),
			],
		);
		const images = (await generate(id)).map((image) =>
			boxesOf(image.groupChildren),
		);
		const share = { start: 0, center: 0.5, end: 1 } as const;
		for (const [at, { align, alignY }] of cases.entries()) {
			const across = share[align as keyof typeof share];
			const down = share[alignY as keyof typeof share];
			assert.deepEqual(
				images[at],
				{
					o: [100, 200, 400, 120],
					wide: [100, 200 + 70 * down, 400, 50],
					tall: [100 + 200 * across, 200, 200, 120],
					next: [100, 340, 100, 40],
				},
				`${align} ${alignY}`,
			);
		}
		const [ignoredGap, centered, top, row] = images.slice(cases.length);
		assert.deepEqual(ignoredGap, images[4]);
		assert.deepEqual(centered, {
			o: [200, 200, 400, 120],
			wide: [200, 235, 400, 50],
			tall: [300, 200, 200, 120],
		});
		assert.deepEqual(top, {
			wide: [100, 270, 400, 50],
			tall: [300, 200, 200, 120],
		});
		assert.deepEqual(row, {
			first: [100, 280, 100, 40],
			o: [220, 200, 400, 120],
			wide: [220, 235, 400, 50],
			tall: [320, 200, 200, 120],
			last: [640, 280, 100, 40],
		});
	},
);

test(
	"a button moves as one item when the text above it grows",
	drawing,
	async () => {
		const long = "a much longer headline that has to wrap onto more lines";
		const id = await save(
			[stack("g", [words("t", "Short"), button()])],
			[stack("g", [words("t", long), button()])],
		);
		const [short, grown] = (await generate(id)).map((image) =>
			boxesOf(image.groupChildren),
		);
		assert.deepEqual(short, {
			t: [100, 200, 600, 60],
			button: [100, 280, 320, 96],
			pill: [100, 280, 320, 96],
			label: [100, 304, 320, 48],
		});
		const tall = grown?.t?.[3] ?? 0;
		assert.ok(tall >= 120, `wrapped to ${tall}`);
		const moved = tall - 60;
		for (const part of ["button", "pill", "label"] as const) {
			const [x, y, width, height]: number[] = short[part];
			assert.deepEqual(grown?.[part], [x, (y ?? 0) + moved, width, height]);
		}
	},
);

test(
	"an overlay takes its size from wrapped and fitted text",
	drawing,
	async () => {
		const long = "a much longer label that has to wrap onto more lines";
		const id = await save([
			stack("g", [
				over("o", [box("a", 100, 40), words("t", long, { width: 300 })]),
				box("next", 100, 40),
			]),
		]);
		const [boxes] = (await generate(id)).map((image) =>
			boxesOf(image.groupChildren),
		);
		const tall = boxes?.t?.[3] ?? 0;
		assert.ok(tall >= 120, `wrapped to ${tall}`);
		assert.deepEqual(boxes?.o, [100, 200, 300, tall]);
		assert.deepEqual(boxes?.a, [200, 200 + (tall - 40) / 2, 100, 40]);
		assert.equal(boxes?.next?.[1], 200 + tall + 20);
	},
);

test(
	"vertical and horizontal groups nest inside an overlay",
	drawing,
	async () => {
		const column = {
			kind: "group",
			id: "column",
			width: 200,
			direction: "vertical",
			gap: 10,
			align: "center",
			children: [box("one", 100, 50), box("two", undefined, 50)],
		};
		const row = inner("row", [box("three", 30, 20), box("four", 30, 20)], {
			width: 80,
		});
		const id = await save([
			over("o", [box("back", 400, 300), column, row], {
				x: 100,
				y: 200,
				width: 600,
			}),
		]);
		const [image] = await generate(id);
		assert.deepEqual(boxesOf(image?.groupChildren), {
			back: [100, 200, 400, 300],
			column: [200, 295, 200, 110],
			one: [250, 295, 100, 50],
			two: [200, 355, 200, 50],
			row: [260, 340, 80, 20],
			three: [260, 340, 30, 20],
			four: [300, 340, 30, 20],
		});
		assert.deepEqual(
			image?.groupChildren?.map(({ groupId }) => groupId),
			["o", "o", "column", "column", "o", "row", "row"],
		);
	},
);

test(
	"hidden and empty children take no part in an overlay",
	drawing,
	async () => {
		const id = await save([
			stack("g", [
				over("o", [
					{ ...box("hidden", 900, 900), hidden: true },
					words("empty", "", { width: 800 }),
					words("blank", "  ", { width: 800 }),
					box("a", 100, 40),
				]),
				over("nothing", [
					{ ...box("gone", 50, 50), hidden: true },
					words("none", ""),
				]),
				box("next", 100, 40),
			]),
		]);
		const [image] = await generate(id);
		assert.deepEqual(boxesOf(image?.groupChildren), {
			o: [100, 200, 100, 40],
			a: [100, 200, 100, 40],
			next: [100, 260, 100, 40],
		});
	},
);

test("the last child of an overlay is drawn on top", drawing, async () => {
	const pill = {
		...box("pill", 320, 96),
		fill: { kind: "solid", color: "#0000ff" },
	};
	const label = words("label", "MMMM", {
		align: "center",
		color: "#ffffff",
		weight: 700,
	});
	const id = await save(
		[over("o", [pill, label], { x: 100, y: 200, width: 320 })],
		[over("o", [label, pill], { x: 100, y: 200, width: 320 })],
	);
	const counts: number[] = [];
	for (const image of await generate(id)) {
		const png = await readFile(image.path);
		counts.push(
			await withBrowser((evaluate) =>
				evaluate<number>(`(async () => {
					const picture = new Image();
					picture.src = "data:image/png;base64,${png.toString("base64")}";
					await picture.decode();
					const canvas = document.createElement("canvas");
					canvas.width = picture.width;
					canvas.height = picture.height;
					const context = canvas.getContext("2d");
					context.drawImage(picture, 0, 0);
					const scale = canvas.width / 1080;
					const { data } = context.getImageData(110 * scale, 210 * scale, 300 * scale, 76 * scale);
					let white = 0;
					for (let at = 0; at < data.length; at += 4)
						if (data[at] > 200 && data[at + 1] > 200) white++;
					return Math.round(white / scale / scale);
				})()`),
			),
		);
	}
	const [labelOnTop, pillOnTop] = counts;
	assert.ok((labelOnTop ?? 0) > 500, `${labelOnTop} white pixels`);
	assert.ok((pillOnTop ?? 99) < 5, `${pillOnTop} white pixels`);
});

test("saved stacks read back as they were and overlays need less", async () => {
	const old = [stack("g", [inner("row", [box("a", 10, 10)])])];
	const plain = [over("o", [box("a", 10, 10)], { x: 0, y: 0, width: 10 })];
	const id = await save(old, plain);
	const { body: saved } = await call("designs/get", { id });
	assert.deepEqual(
		saved.images.map((image: { layers: object[] }) => image.layers),
		JSON.parse(JSON.stringify([old, plain])),
	);
});

test("an overlay and a stack are checked when saved", async () => {
	for (const key of ["gap", "align"]) {
		const { [key as "gap"]: _, ...group } = stack("g", [box("a", 10, 10)]);
		assert.match(await refusal([group]), new RegExp(`"g" needs ${key}`));
		const { [key as "gap"]: __, ...nested } = inner("row", [box("a", 10, 10)]);
		assert.match(
			await refusal([over("o", [nested], { x: 0, y: 0, width: 10 })]),
			new RegExp(`"row" needs ${key}`),
		);
	}
	const plain = { x: 0, y: 0, width: 10 };
	assert.match(
		await refusal([
			over("o", [box("a", 10, 10)], { ...plain, alignY: "middle" }),
		]),
		/alignY/,
	);
	assert.match(
		await refusal([
			over("o", [over("p", [over("q", [box("a", 10, 10)])])], plain),
		]),
		/children\[0\]\.children\[0\]/,
	);
	assert.match(
		await refusal([over("o", [{ ...box("a", 10, 10), x: 5 }], plain)]),
		/unknown property "x"/,
	);
	assert.match(
		await refusal([
			stack("g", [over("o", [box("a", 10, 10)])], {
				direction: "horizontal",
			}),
		]),
		/"o" needs a width/,
	);
});

test(
	"the spec's button example saves and stays centered",
	drawing,
	async () => {
		const spec = JSON.parse(
			await readFile(new URL("openapi.json", import.meta.url), "utf8"),
		);
		const described: string = spec.components.schemas.GroupLayer.description;
		const example = JSON.parse(described.slice(described.indexOf('{"kind"')));
		const [image] = await generate(await save([example]));
		const boxes = boxesOf(image?.groupChildren);
		const center = ([x = 0, y = 0, width = 0, height = 0]: number[] = []) => [
			x + width / 2,
			y + height / 2,
		];
		const [labelX = 0, labelY = 0] = center(boxes.label);
		const [pillX = 0, pillY = 0] = center(boxes.pill);
		assert.ok(Math.abs(labelX - pillX) < 0.1, `${labelX} ${pillX}`);
		assert.ok(Math.abs(labelY - pillY) < 0.1, `${labelY} ${pillY}`);
	},
);
