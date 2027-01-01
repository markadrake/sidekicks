import assert from "node:assert/strict";
import { test } from "node:test";
import { fontsOf, toFontCss } from "./client/font-css.ts";
import { getFont, listFonts, weightsIn } from "./fonts.ts";

const skip = process.platform !== "darwin" && "fonts are read from macOS";

test("installed fonts are listed without the hidden system ones", {
	skip,
}, async () => {
	const { names } = await listFonts();
	assert.ok(names.includes("Helvetica Neue"));
	assert.ok(names.every((name) => !name.startsWith(".")));
});

test("fonts of macOS and unknown fonts have no files", { skip }, async () => {
	for (const name of ["Helvetica Neue", 'No such "font"'])
		assert.deepEqual(await getFont({ name }), { files: [] });
});

test("san francisco and new york are listed and served", { skip }, async () => {
	const { names } = await listFonts();
	for (const name of [
		"SF Pro",
		"SF Mono",
		"SF Pro Rounded",
		"SF Compact",
		"SF Compact Rounded",
		"New York",
	])
		assert.ok(names.includes(name), name);
	const pro = await getFont({ name: "SF Pro" });
	assert.ok(
		pro.files.some(
			(file) =>
				file.style === undefined &&
				file.minWeight <= 400 &&
				file.maxWeight >= 700,
		),
	);
	assert.ok(pro.files.some((file) => file.style === "italic"));
	const york = await getFont({ name: "New York" });
	assert.ok(york.files.some((file) => file.style === "italic"));
	assert.ok(york.files.every((file) => file.minWeight >= 400));
	assert.ok(pro.files.every((file) => file.data.length > 1000));
});

test("a font's files become font faces", () => {
	const css = toFontCss("Some Font", {
		files: [{ minWeight: 400, maxWeight: 700, data: "AAEA" }],
	});
	assert.match(
		css,
		/font-family: "Some Font"; font-style: normal; font-weight: 400 700;/,
	);
	assert.match(css, /base64,AAEA/);
	assert.match(
		toFontCss("Some Font", {
			files: [
				{ minWeight: 400, maxWeight: 400, style: "italic", data: "AAEA" },
			],
		}),
		/font-style: italic;/,
	);
	assert.deepEqual(fontsOf([]), []);
});

test("an italic face is returned with its style", { skip }, async () => {
	const { files } = await getFont({ name: "Instrument Sans" });
	const faces = files.map(({ style, minWeight, maxWeight }) => ({
		style,
		minWeight,
		maxWeight,
	}));
	assert.ok(faces.some((face) => face.style === undefined));
	assert.ok(faces.some((face) => face.style === "italic"));
});

function fontWith(tables: [string, Buffer][]): Buffer {
	const head = Buffer.alloc(12 + tables.length * 16);
	head.writeUInt16BE(tables.length, 4);
	let offset = head.length;
	tables.forEach(([tag, data], index) => {
		const at = 12 + index * 16;
		head.write(tag, at, "latin1");
		head.writeUInt32BE(offset, at + 8);
		head.writeUInt32BE(data.length, at + 12);
		offset += data.length;
	});
	return Buffer.concat([head, ...tables.map(([, data]) => data)]);
}

test("a font file's own weight is used", () => {
	const os2 = (weight: number) => {
		const table = Buffer.alloc(8);
		table.writeUInt16BE(weight, 4);
		return table;
	};
	for (const weight of [100, 200, 300, 800, 900])
		assert.deepEqual(weightsIn(fontWith([["OS/2", os2(weight)]])), {
			minWeight: weight,
			maxWeight: weight,
		});
	const fvar = Buffer.alloc(36);
	fvar.writeUInt16BE(1, 8);
	fvar.writeUInt16BE(20, 10);
	fvar.write("wght", 16, "latin1");
	fvar.writeInt32BE(100 * 65536, 20);
	fvar.writeInt32BE(900 * 65536, 28);
	assert.deepEqual(
		weightsIn(
			fontWith([
				["OS/2", os2(400)],
				["fvar", fvar],
			]),
		),
		{ minWeight: 100, maxWeight: 900 },
	);
	assert.equal(weightsIn(fontWith([])), undefined);
});
