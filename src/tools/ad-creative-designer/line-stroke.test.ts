import assert from "node:assert/strict";
import { test } from "node:test";
import type { LineLayer } from "./client/api.ts";
import { placeLine, pointsOf, strokeOf } from "./client/line-stroke.ts";

const layer = (): LineLayer => ({
	kind: "line",
	id: "line-1",
	x: 0,
	y: 0,
	width: 1,
	height: 1,
	ax: 0,
	ay: 0,
	bx: 0,
	by: 0,
	cx: 0,
	cy: 0,
	thickness: 56,
	roughness: 0.4,
	brush: "marker",
	seed: 4,
	fill: { kind: "solid", color: "#1d2b36" },
});

test("a line keeps its three points when the box is fitted", () => {
	const stroke = layer();
	const start = { x: 110, y: 300 };
	const end = { x: 970, y: 300 };
	const middle = { x: 540, y: 235 };
	placeLine(stroke, start, end, middle);
	assert.deepEqual(pointsOf(stroke), { start, end, middle });
	assert.ok(stroke.width >= 1);
	assert.ok(stroke.height >= 1);
});

test("the same seed draws the same stroke, and a new seed draws another", () => {
	const first = layer();
	placeLine(first, { x: 80, y: 40 }, { x: 400, y: 40 }, { x: 240, y: 20 });
	const again = structuredClone(first);
	again.seed = 4;
	const other = structuredClone(first);
	other.seed = 21;
	assert.deepEqual(strokeOf(first), strokeOf(again));
	assert.notDeepEqual(strokeOf(first), strokeOf(other));
	for (const brush of ["flat", "marker", "brush", "ink", "chalk"] as const) {
		first.brush = brush;
		assert.ok(strokeOf(first).length > 0);
	}
	first.brush = "flat";
	assert.equal(strokeOf(first).length, 1);
});
