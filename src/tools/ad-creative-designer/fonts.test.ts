import assert from "node:assert/strict";
import { test } from "node:test";
import { fontsOf, toFontCss } from "./client/font-css.ts";
import { getFont, listFonts } from "./fonts.ts";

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
