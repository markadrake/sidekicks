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
import { database } from "../../server/database.ts";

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

const green = { name: "Brand green", color: "#0b6e4f" };
const navy = { name: "Navy", color: "#102040" };
const headline = {
	name: "Headline",
	font: "Helvetica Neue",
	weight: 700,
	size: 120,
	lineHeight: 1.1,
	color: "#102040",
	align: "center",
};
const empty = { colors: [], typeStyles: [] };
const design = (extra: object = {}) => ({
	title: "Launch",
	description: "A product launch",
	images: [
		{
			platform: "x",
			ratio: "4:5",
			background: { kind: "solid", color: "#102040" },
			layers: [],
		},
	],
	...extra,
});
const brands = async () => (await call("brands")).body.brands;
const summary = async (id: string) =>
	(await call("designs")).body.designs.find(
		(found: { id: string }) => found.id === id,
	);

test("brands are saved, listed, replaced and deleted on their own", async () => {
	await call("palette", { colors: [navy] });
	await call("type-styles", { styles: [headline] });
	const acme = (
		await call("brands", {
			name: "Acme",
			colors: [green],
			typeStyles: [headline],
		})
	).body;
	const zed = (await call("brands", { name: "Zed", ...empty })).body;
	assert.deepEqual(await brands(), [acme, zed]);

	const replaced = { id: zed.id, name: "Zed 2", ...empty, colors: [navy] };
	assert.deepEqual((await call("brands", replaced)).body, replaced);
	assert.deepEqual(await brands(), [acme, replaced]);
	assert.deepEqual((await call("palette")).body, { colors: [navy] });
	assert.deepEqual((await call("type-styles")).body, { styles: [headline] });

	await call("palette", { colors: [] });
	await call("type-styles", { styles: [] });
	assert.deepEqual(await brands(), [acme, replaced]);

	for (const { id } of [acme, zed])
		assert.deepEqual((await call("brands/delete", { id })).body, { id });
	assert.deepEqual(await brands(), []);
	assert.equal((await call("brands/delete", { id: zed.id })).status, 404);
});

test("duplicate names and bad values are refused", async () => {
	const acme = (await call("brands", { name: "Acme", ...empty })).body;
	const zed = (await call("brands", { name: "Zed", ...empty })).body;
	for (const [body, status, message] of [
		[{ name: "ACME", ...empty }, 400, /A brand named "Acme" already exists/],
		[{ ...zed, name: " acme " }, 400, /already exists/],
		[{ name: "  ", ...empty }, 400, /cannot be blank/],
		[{ name: "", ...empty }, 400, /name/],
		[{ name: "New" }, 400, /colors/],
		[
			{ name: "New", ...empty, colors: [{ name: "Red", color: "red" }] },
			400,
			/color/,
		],
		[{ name: "New", ...empty, logo: "a".repeat(64) }, 400, /is not stored/],
		[{ id: "nope", name: "New", ...empty }, 404, /Brand not found/],
	] as const) {
		const refused = await call("brands", body);
		assert.equal(refused.status, status);
		assert.match(refused.body.error, message);
	}
	assert.deepEqual(await brands(), [acme, zed]);
	assert.equal((await call("brands", { ...acme, name: "ACME" })).status, 200);
	for (const { id } of [acme, zed]) await call("brands/delete", { id });
});

test("a design keeps its brand and folder until the brand is deleted", async () => {
	const brand = (await call("brands", { name: "Acme", ...empty })).body;
	const kept = design({ brand: brand.id, folder: "Launches" });
	const { id } = (await call("designs", kept)).body;
	assert.deepEqual((await call("designs/get", { id })).body, { id, ...kept });
	const listed = await summary(id);
	assert.deepEqual(
		[listed.folder, listed.brand, listed.brandName],
		["Launches", brand.id, "Acme"],
	);

	const unknown = await call("designs", design({ brand: "nope" }));
	assert.equal(unknown.status, 400);
	assert.match(unknown.body.error, /Brand nope does not exist/);
	const blank = await call("designs", design({ folder: "  " }));
	assert.equal(blank.status, 400);
	assert.match(blank.body.error, /folder name cannot be blank/);

	await call("brands/delete", { id: brand.id });
	assert.deepEqual((await call("designs/get", { id })).body, {
		id,
		...design({ folder: "Launches" }),
	});
	const after = await summary(id);
	assert.deepEqual(
		[after.folder, "brand" in after, "brandName" in after],
		["Launches", false, false],
	);
	await call("designs/delete", { id });
});

test("a design stored without a brand or folder still lists and opens", async () => {
	const { title, description, ...content } = design();
	database
		.prepare(
			"INSERT INTO ad_creative_designer_designs (id, title, description, content, saved_at) VALUES (?, ?, ?, ?, ?)",
		)
		.run(
			"old",
			title,
			description,
			JSON.stringify(content),
			"2026-01-01T00:00:00.000Z",
		);
	assert.deepEqual((await call("designs/get", { id: "old" })).body, {
		id: "old",
		...design(),
	});
	const listed = await summary("old");
	assert.equal(listed.title, title);
	for (const key of ["folder", "brand", "brandName"])
		assert.equal(key in listed, false);
	await call("designs/delete", { id: "old" });
});

test("a logo is kept while a brand uses it", async () => {
	const upload = async () =>
		(
			await call("images", {
				mediaType: "image/svg+xml",
				data: Buffer.from("<svg/>").toString("base64"),
			})
		).body.id as string;
	const cleanUp = async () => {
		const { id } = (await call("designs", design())).body;
		await call("designs/delete", { id });
	};
	const logo = await upload();
	const stored = async () =>
		(await call("images/get", { id: logo })).status === 200;
	const first = (await call("brands", { name: "Acme", ...empty, logo })).body;
	const second = (await call("brands", { name: "Zed", ...empty, logo })).body;
	assert.equal(first.logo, logo);

	await cleanUp();
	assert.equal(await stored(), true);
	await call("brands", { id: first.id, name: "Acme", ...empty });
	await cleanUp();
	assert.equal(await stored(), true);
	await call("brands/delete", { id: second.id });
	await cleanUp();
	assert.equal(await stored(), false);
	await call("brands/delete", { id: first.id });
});

test("MCP creates, lists, replaces and deletes brands", async () => {
	const client = new Client({ name: "test", version: "0.1.0" });
	await client.connect(
		new StreamableHTTPClientTransport(new URL("/mcp", base)),
	);
	const run = async (name: string, args: Record<string, unknown> = {}) =>
		await client.callTool({ name, arguments: args });
	const value = async (name: string, args?: Record<string, unknown>) =>
		(await run(name, args)).structuredContent as any;

	const made = await value("saveBrand", { name: "Acme", ...empty });
	assert.deepEqual(await value("listBrands"), { brands: [made] });
	const changed = { ...made, colors: [green], typeStyles: [headline] };
	assert.deepEqual(await value("saveBrand", changed), changed);
	assert.deepEqual(await value("listBrands"), { brands: [changed] });
	const taken = await run("saveBrand", { name: "acme", ...empty });
	assert.equal(taken.isError, true);

	const { id } = await value(
		"saveDesign",
		design({ brand: made.id, folder: "Launches" }),
	);
	const { designs } = await value("listDesigns");
	assert.deepEqual(
		[designs[0].folder, designs[0].brand, designs[0].brandName],
		["Launches", made.id, "Acme"],
	);
	assert.deepEqual(await value("deleteBrand", { id: made.id }), {
		id: made.id,
	});
	assert.deepEqual(await value("listBrands"), { brands: [] });
	assert.equal((await value("getDesign", { id })).brand, undefined);
	await client.close();
});
