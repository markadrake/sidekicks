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
import { fill } from "./generate.ts";

let server: Server;
let base: string;
let exports: string;

before(async () => {
	assert.equal(process.env.SIDEKICKS_DB, ":memory:", "run with `npm test`");
	exports = await mkdtemp(join(tmpdir(), "sidekicks-icon-exports-"));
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

const search = async (body: object) =>
	(await call("icons/search", body)).body.icons as {
		name: string;
		title: string;
		variants?: string[];
		previews?: Record<string, string>;
	}[];

const markup = async (icon: object): Promise<string> => {
	const { status, body } = await call("icons/get", icon);
	assert.equal(status, 200, body.error);
	return body.svg;
};

const icon = (extra: object) => ({
	kind: "icon",
	id: "i",
	x: 100,
	y: 100,
	width: 240,
	rotation: 0,
	...extra,
});

const design = (...layers: object[]) => ({
	title: "Icons",
	description: "",
	images: [
		{
			platform: "linkedin",
			ratio: "1:1",
			background: { kind: "solid", color: "#ffffff" },
			layers,
		},
	],
});

async function finished(layer: object): Promise<Buffer> {
	const saved = await call("designs", design(layer));
	assert.equal(saved.status, 200, saved.body.error);
	const reply = await call("generate", { id: saved.body.id, values: [] });
	assert.equal(reply.status, 200, reply.body.error);
	return readFile(reply.body.images[0].path);
}

const inkOf = (png: Buffer, color: string) =>
	withBrowser((evaluate) =>
		evaluate<{
			count: number;
			left: number;
			right: number;
			top: number;
			bottom: number;
		}>(`(async () => {
			const picture = new Image();
			picture.src = "data:image/png;base64,${png.toString("base64")}";
			await picture.decode();
			const canvas = document.createElement("canvas");
			canvas.width = picture.width;
			canvas.height = picture.height;
			const context = canvas.getContext("2d");
			context.drawImage(picture, 0, 0);
			const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
			const wanted = [1, 3, 5].map((at) => parseInt("${color}".slice(at, at + 2), 16));
			const scale = canvas.width / 1080;
			const found = { count: 0, left: Infinity, right: 0, top: Infinity, bottom: 0 };
			for (let at = 0; at < data.length; at += 4) {
				if (wanted.some((value, channel) => Math.abs(data[at + channel] - value) > 8))
					continue;
				const x = (at / 4 % canvas.width) / scale;
				const y = Math.floor(at / 4 / canvas.width) / scale;
				found.count++;
				found.left = Math.min(found.left, x);
				found.right = Math.max(found.right, x);
				found.top = Math.min(found.top, y);
				found.bottom = Math.max(found.bottom, y);
			}
			return found;
		})()`),
	);

const drawing = {
	skip: !findBrowser() && "no browser is installed",
	timeout: 60_000,
};

test("icons are found by name, title and other names", async () => {
	for (const [source, query, name] of [
		["lucide", "alarm-clock", "alarm-clock"],
		["lucide", "Alarm Clock", "alarm-clock"],
		["lucide", "home", "house"],
		["brand", "github", "github"],
		["brand", "about.me", "aboutdotme"],
	]) {
		const [first] = await search({ source, query });
		assert.equal(first?.name, name, `${source} ${query}`);
	}
	const [brand] = await search({ source: "brand", query: "github" });
	assert.equal(brand?.title, "GitHub");
	assert.ok(brand?.variants?.includes("mono"));
	assert.equal(brand?.previews, undefined);
});

test("the limit is respected and an empty search lists in name order", async () => {
	for (const source of ["lucide", "brand"]) {
		const names = (await search({ source, limit: 5 })).map(({ name }) => name);
		assert.equal(names.length, 5);
		assert.deepEqual(names, [...names].sort());
		assert.equal((await search({ source, query: "a", limit: 2 })).length, 2);
		assert.equal((await search({ source })).length, 30);
	}
	assert.equal(
		(await call("icons/search", { source: "lucide", limit: 101 })).status,
		400,
	);
});

test("previews are returned when asked for", async () => {
	const [icon] = await search({
		source: "brand",
		query: "github",
		previews: true,
	});
	assert.deepEqual(Object.keys(icon?.previews ?? {}), icon?.variants);
	assert.match(icon?.previews?.mono ?? "", /<svg /);
});

test("an icon's markup is given as the layer draws it", async () => {
	const house = await markup({ source: "lucide", name: "house" });
	assert.match(house, /stroke="currentColor"/);
	const usual = await markup({ source: "brand", name: "github" });
	const mono = await markup({
		source: "brand",
		name: "github",
		variant: "mono",
	});
	assert.notEqual(usual, mono);
	assert.match(mono, /<svg width="\d+" height="\d+"/);
});

const unknown = [
	[{ source: "lucide", name: "nothing-here" }, /no Lucide icon named/],
	[{ source: "brand", name: "constructor" }, /no brand logo named/],
	[
		{ source: "brand", name: "github", variant: "nope" },
		/no nope variant. It has: default/,
	],
	[{ source: "lucide", name: "house", variant: "mono" }, /no mono variant/],
] as const;

test("an unknown icon or variant is not found, and cannot be saved", async () => {
	for (const [wanted, message] of unknown) {
		const fetched = await call("icons/get", wanted);
		assert.equal(fetched.status, 404);
		assert.match(fetched.body.error, message);
		const saved = await call("designs", design(icon(wanted)));
		assert.equal(saved.status, 400);
		assert.match(saved.body.error, message);
	}
});

test("icon layers are saved and read back", async () => {
	const layers = [
		icon({ source: "lucide", name: "megaphone", color: "#d6336c" }),
		icon({
			id: "b",
			source: "brand",
			name: "github",
			variant: "mono",
			description: "Our logo",
		}),
	];
	const saved = await call("designs", design(...layers));
	assert.equal(saved.status, 200, saved.body.error);
	const read = await call("designs/get", { id: saved.body.id });
	assert.deepEqual(read.body.images[0].layers, layers);
	const wrong = icon({ source: "lucide", name: "house", opacity: 0.5 });
	assert.equal((await call("designs", design(wrong))).status, 400);
});

test("a Lucide icon is drawn in the layer's color", drawing, async () => {
	for (const [color, other] of [
		["#ff0000", "#0000ff"],
		["#0000ff", "#ff0000"],
	] as const) {
		const png = await finished(
			icon({ source: "lucide", name: "square", color }),
		);
		const ink = await inkOf(png, color);
		assert.ok(ink.count > 1000, `${color} drew ${ink.count} pixels`);
		assert.ok(ink.left >= 100 && ink.right <= 340);
		assert.ok(ink.top >= 100 && ink.bottom <= 340);
		assert.equal((await inkOf(png, other)).count, 0);
	}
});

test(
	"a brand icon is drawn with its own colors and shape",
	drawing,
	async () => {
		const png = await finished(
			icon({
				source: "brand",
				name: "github",
				variant: "wordmark",
				color: "#ff0000",
			}),
		);
		const ink = await inkOf(png, "#11110f");
		assert.ok(ink.count > 500, `drew ${ink.count} pixels`);
		assert.ok(ink.left >= 100 && ink.right <= 340);
		assert.ok(ink.top >= 100 && ink.bottom <= 100 + (240 * 139) / 512 + 1);
		assert.ok(ink.right - ink.left > 3 * (ink.bottom - ink.top));
		assert.equal((await inkOf(png, "#ff0000")).count, 0);
	},
);

test(
	"a brand icon that uses currentColor takes the color",
	drawing,
	async () => {
		const wanted = { source: "brand", name: "accountantos" };
		assert.match(await markup(wanted), /currentColor/);
		const png = await finished(icon({ ...wanted, color: "#ff0000" }));
		assert.ok((await inkOf(png, "#ff0000")).count > 0);
	},
);

test("MCP searches icons and saves an icon layer", async () => {
	const client = new Client({ name: "test", version: "0.1.0" });
	await client.connect(
		new StreamableHTTPClientTransport(new URL("/mcp", base)),
	);
	const run = async (name: string, args: Record<string, unknown>) =>
		client.callTool({ name, arguments: args });

	const found = await run("searchIcons", { source: "brand", query: "github" });
	const { icons } = found.structuredContent as { icons: { name: string }[] };
	assert.equal(icons[0]?.name, "github");
	const layer = icon({ source: "lucide", name: "megaphone", color: "#d6336c" });
	const saved = await run("saveDesign", design(layer));
	const { id } = saved.structuredContent as { id: string };
	const read = await run("getDesign", { id });
	assert.deepEqual(
		(read.structuredContent as ReturnType<typeof design>).images[0]?.layers,
		[layer],
	);
	const missing = await run(
		"saveDesign",
		design(icon({ source: "lucide", name: "nope" })),
	);
	assert.equal(missing.isError, true);
	await client.close();
});

async function generated(id: string, values: object[]) {
	const reply = await call("generate", { id, values });
	assert.equal(reply.status, 200, reply.body.error);
	return readFile(reply.body.images[0].path);
}

async function save(...layers: object[]): Promise<string> {
	const saved = await call("designs", design(...layers));
	assert.equal(saved.status, 200, saved.body.error);
	return saved.body.id;
}

const slot = icon({
	source: "lucide",
	name: "square",
	color: "#ff0000",
	placeholder: "symbol",
	description: "What the ad is about",
});

test("an icon placeholder is listed with its current icon", async () => {
	const id = await save(slot);
	const listing = await fetch(`${base}/api/ad-creative-designer/designs`);
	const body = await listing.json();
	const listed = body.designs.find((found: { id: string }) => found.id === id);
	assert.deepEqual(listed.placeholders, [
		{
			name: "symbol",
			kind: "icon",
			current: "square",
			description: "What the ad is about",
		},
	]);
	assert.deepEqual(listed.creatives[0].placeholders, ["symbol"]);
});

const swappedTo = async (layer: object, name: string) => {
	const images = design(structuredClone(layer)).images as Parameters<
		typeof fill
	>[0];
	await fill(images, [{ placeholder: "slot", icon: name }], () => {
		throw new Error("no image is needed");
	});
	return images[0]?.layers[0] as { name: string; variant?: string };
};

test("an icon placeholder takes the new icon and keeps its settings", async () => {
	const layer = { ...slot, placeholder: "slot", strokeWidth: 1.5 };
	assert.deepEqual(await swappedTo(layer, "circle"), {
		...layer,
		name: "circle",
	});
});

test(
	"generateImages draws the new icon and keeps the saved design",
	drawing,
	async () => {
		const id = await save(slot);
		const red = async (png: Buffer) => (await inkOf(png, "#ff0000")).count;
		const square = await red(await generated(id, []));
		const swapped = await red(
			await generated(id, [{ placeholder: "symbol", icon: "circle" }]),
		);
		const circle = await red(
			await finished(
				icon({ source: "lucide", name: "circle", color: "#ff0000" }),
			),
		);
		assert.ok(
			Math.abs(swapped - circle) <= circle * 0.02,
			`${swapped} ${circle}`,
		);
		assert.ok(
			Math.abs(swapped - square) > square * 0.05,
			`${swapped} ${square}`,
		);
		const read = await call("designs/get", { id });
		assert.deepEqual(read.body.images[0].layers, [slot]);
	},
);

test("an unknown icon and a kind mismatch are rejected", async () => {
	const text = {
		kind: "text",
		id: "t",
		x: 0,
		y: 0,
		width: 400,
		rotation: 0,
		text: "Hello",
		font: "Arial",
		weight: 400,
		size: 40,
		lineHeight: 1.2,
		color: "#000000",
		align: "left",
		placeholder: "headline",
	};
	const id = await save(slot, text);
	for (const [value, message] of [
		[
			{ placeholder: "symbol", icon: "nothing-here" },
			/^Placeholder "symbol": There is no Lucide icon named nothing-here$/,
		],
		[
			{ placeholder: "symbol", text: "circle" },
			/is an icon: give it icon only/,
		],
		[
			{ placeholder: "symbol", imageId: "0".repeat(64) },
			/is an icon: give it icon only/,
		],
		[
			{ placeholder: "symbol", icon: "circle", text: "x" },
			/is an icon: give it icon only/,
		],
		[{ placeholder: "headline", icon: "circle" }, /is text: give it text only/],
	] as const) {
		const reply = await call("generate", { id, values: [value] });
		assert.equal(reply.status, 400);
		assert.match(reply.body.error, message);
	}
});

test("a brand icon keeps its variant only when the new icon has it", async () => {
	const variantsOf = async (name: string) =>
		(await search({ source: "brand", query: name }))[0]?.variants ?? [];
	assert.ok((await variantsOf("gitlab")).includes("wordmark"));
	assert.ok(!(await variantsOf("accountantos")).includes("wordmark"));
	const layer = icon({
		source: "brand",
		name: "github",
		variant: "wordmark",
		placeholder: "slot",
	});
	assert.equal((await swappedTo(layer, "gitlab")).variant, "wordmark");
	const plain = await swappedTo(layer, "accountantos");
	assert.equal(plain.name, "accountantos");
	assert.equal(plain.variant, undefined);
});

test("a stroke width is saved, read back and held to its range", async () => {
	const layer = icon({ source: "lucide", name: "house", strokeWidth: 2.5 });
	const id = await save(layer);
	const read = await call("designs/get", { id });
	assert.deepEqual(read.body.images[0].layers, [layer]);
	for (const strokeWidth of [0.25, 3.5]) {
		const wrong = icon({ source: "lucide", name: "house", strokeWidth });
		const saved = await call("designs", design(wrong));
		assert.equal(saved.status, 400);
		assert.match(saved.body.error, /strokeWidth/);
	}

	const client = new Client({ name: "test", version: "0.1.0" });
	await client.connect(
		new StreamableHTTPClientTransport(new URL("/mcp", base)),
	);
	const stored = await client.callTool({
		name: "saveDesign",
		arguments: design(layer),
	});
	const back = await client.callTool({
		name: "getDesign",
		arguments: stored.structuredContent as { id: string },
	});
	assert.deepEqual(
		(back.structuredContent as ReturnType<typeof design>).images[0]?.layers,
		[layer],
	);
	const refused = await client.callTool({
		name: "saveDesign",
		arguments: design({ ...layer, strokeWidth: 4 }),
	});
	assert.equal(refused.isError, true);
	await client.close();
});

test("a thicker stroke colors more of the picture", drawing, async () => {
	const count = async (extra: object) => {
		const layer = icon({
			source: "lucide",
			name: "square",
			color: "#ff0000",
			...extra,
		});
		return (await inkOf(await finished(layer), "#ff0000")).count;
	};
	const usual = await count({});
	assert.ok((await count({ strokeWidth: 3 })) > usual * 1.3);
	assert.ok((await count({ strokeWidth: 1 })) < usual * 0.7);
	assert.equal(await count({ strokeWidth: 2 }), usual);
});

test("a stroke width changes nothing on a brand icon", drawing, async () => {
	const brand = icon({ source: "brand", name: "github", variant: "mono" });
	const ink = async (layer: object) => inkOf(await finished(layer), "#000000");
	const usual = await ink(brand);
	assert.ok(usual.count > 1000, `${usual.count}`);
	assert.deepEqual(await ink({ ...brand, strokeWidth: 0.5 }), usual);
});
