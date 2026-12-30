import assert from "node:assert/strict";
import { test } from "node:test";
import {
	colorRange,
	followEdit,
	followWords,
	splitText,
	type TextPart,
} from "./client/text-parts.ts";

const red: TextPart["fill"] = { kind: "solid", color: "#ff0000" };
const blue: TextPart["fill"] = { kind: "solid", color: "#0000ff" };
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
