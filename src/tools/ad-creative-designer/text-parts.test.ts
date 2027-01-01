import assert from "node:assert/strict";
import { test } from "node:test";
import {
	colorRange,
	everyIn,
	followEdit,
	followWords,
	splitText,
	storedBold,
	styleRange,
	type TextPart,
	weightOf,
} from "./client/text-parts.ts";

const red: TextPart["fill"] = { kind: "solid", color: "#ff0000" };
const blue: TextPart["fill"] = { kind: "solid", color: "#0000ff" };
const colorOf = (fill: TextPart["fill"]) =>
	fill?.kind === "solid" ? fill.color : undefined;
const text = "Blow minds not limits";
const parts = colorRange(undefined, 0, 10, red);
const words = (after: string, moved: TextPart[]) =>
	moved.map(({ start, end }) => after.slice(start, end));

test("coloring inside a colored part splits it", () => {
	const split = colorRange(parts, 5, 7, blue);
	assert.deepEqual(
		splitText(text, split).map((piece) => [piece.text, piece.fill?.kind]),
		[
			["Blow ", "solid"],
			["mi", "solid"],
			["nds", "solid"],
			[" not limits", undefined],
		],
	);
	assert.deepEqual(words(text, colorRange(parts, 4, 10)), ["Blow"]);
});

test("colored words follow edits around and inside them", () => {
	for (const [after, expected] of [
		["We Blow minds not limits", ["Blow minds"]],
		["Blow many minds not limits", ["Blow many minds"]],
		["Blow minds! not limits", ["Blow minds!"]],
		["Blow minds not", ["Blow minds"]],
		["not limits", []],
	] as const)
		assert.deepEqual(words(after, followEdit(parts, text, after)), expected);
});

test("colored words are found again in a replaced text", () => {
	const after = "How to BLOW MINDS daily";
	assert.deepEqual(words(after, followWords(parts, text, after)), [
		"BLOW MINDS",
	]);
	assert.deepEqual(followWords(parts, text, "Something else"), []);
});

test("colored words stay on their letters when lower case is longer", () => {
	const before = "İ Hello (now)";
	const colored = colorRange(colorRange(undefined, 2, 7, red), 8, 13, blue);
	for (const [after, expected] of [
		[before, ["Hello", "(now)"]],
		["İİ HELLO (NOW)", ["HELLO", "(NOW)"]],
	] as const)
		assert.deepEqual(
			words(after, followWords(colored, before, after)),
			expected,
		);
});

test("a style keeps the color and a color keeps the style", () => {
	const half = styleRange(parts, 5, 10, (mark) => ({ ...mark, bold: true }));
	assert.equal(colorOf(half[0]?.fill), "#ff0000");
	assert.equal(half[0]?.bold, undefined);
	assert.equal(half[1]?.bold, true);
	assert.equal(colorOf(half[1]?.fill), "#ff0000");
	const colored = colorRange(
		[{ start: 0, end: 10, bold: true, italic: true }],
		0,
		5,
		blue,
	);
	assert.equal(colored[0]?.bold, true);
	assert.equal(colored[0]?.italic, true);
	assert.equal(colorOf(colored[0]?.fill), "#0000ff");
	assert.equal(colored[1]?.bold, true);
	assert.equal(colored[1]?.fill, undefined);
	const cleared = colorRange(half, 5, 10);
	assert.equal(cleared.find((part) => part.start === 5)?.fill, undefined);
	assert.equal(cleared.find((part) => part.start === 5)?.bold, true);
	assert.equal(
		colorOf(cleared.find((part) => part.start === 0)?.fill),
		"#ff0000",
	);
});

test("bold follows the layer weight and is left out when it matches", () => {
	assert.equal(storedBold(700, 700), undefined);
	assert.equal(storedBold(700, 400), false);
	assert.equal(storedBold(400, 700), true);
	assert.equal(storedBold(500, 400), false);
	assert.equal(weightOf(undefined, 500), 500);
	assert.equal(weightOf({ start: 0, end: 1, bold: false }, 700), 400);
	assert.deepEqual(
		styleRange(undefined, 0, 4, (mark) => ({
			...mark,
			bold: storedBold(700, 400),
		})),
		[{ start: 0, end: 4, bold: false }],
	);
	assert.deepEqual(
		styleRange(undefined, 0, 4, (mark) => {
			const bold = storedBold(700, 700);
			const next = { ...mark };
			if (bold === undefined) delete next.bold;
			else next.bold = bold;
			return next;
		}),
		[],
	);
	assert.equal(
		everyIn(
			[{ start: 0, end: 4, italic: true }],
			0,
			8,
			(part) => part?.italic === true,
		),
		false,
	);
	assert.equal(
		everyIn(undefined, 0, 4, (part) => weightOf(part, 700) === 700),
		true,
	);
});

test("edits keep italic, underline and a regular weight", () => {
	const marked: TextPart[] = [
		{
			start: 0,
			end: 10,
			fill: red,
			bold: false,
			italic: true,
			underline: true,
		},
	];
	const edited = followEdit(marked, text, `xx${text}`);
	assert.equal(edited[0]?.bold, false);
	assert.equal(edited[0]?.italic, true);
	assert.equal(edited[0]?.underline, true);
	const found = followWords(marked, text, "see Blow minds");
	assert.equal(found[0]?.underline, true);
	assert.equal(found[0]?.italic, true);
	assert.deepEqual(
		splitText(
			"Blow",
			marked.slice(0, 1).map((part) => ({ ...part, end: 4 })),
		),
		[{ text: "Blow", fill: red, bold: false, italic: true, underline: true }],
	);
});
