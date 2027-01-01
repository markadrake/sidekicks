import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import type { LineLayer } from "./client/api.ts";
import {
	addCorner,
	cornersOf,
	linePadding,
	maxCorners,
	type Point,
	placeLine,
	pointsOf,
	removeCorner,
	strokeOf,
} from "./client/line-stroke.ts";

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
	assert.equal(digestOf(first), digestOf(again));
	assert.notEqual(digestOf(first), digestOf(other));
	for (const brush of ["flat", "marker", "brush", "ink", "chalk"] as const) {
		first.brush = brush;
		assert.ok(strokeOf(first).length > 0);
	}
	first.brush = "flat";
	assert.equal(strokeOf(first).length, 1);
});

const digestOf = (stroke: LineLayer) =>
	createHash("sha256")
		.update(JSON.stringify(strokeOf(stroke)))
		.digest("hex");

const brushes = ["flat", "marker", "brush", "ink", "chalk"] as const;

const near = (actual: number, wanted: number, by = 0.11) =>
	assert.ok(Math.abs(actual - wanted) <= by, `${actual} is not ${wanted}`);

const trace: Point[] = [
	{ x: 100, y: 100 },
	{ x: 400, y: 100 },
	{ x: 400, y: 400 },
	{ x: 700, y: 400 },
	{ x: 700, y: 700 },
];

function traced(points = trace, extra: Partial<LineLayer> = {}): LineLayer {
	const stroke: LineLayer = {
		...layer(),
		thickness: 20,
		roughness: 0,
		brush: "flat",
		...extra,
	};
	placeLine(
		stroke,
		points[0]!,
		points.at(-1)!,
		{ x: 900, y: 50 },
		points.slice(1, -1),
	);
	return stroke;
}

const outlinesOf = (stroke: LineLayer): Point[][] =>
	strokeOf(stroke).flatMap(({ d }) =>
		d
			.split("Z")
			.filter(Boolean)
			.map((part) =>
				part
					.slice(1)
					.split("L")
					.map((pair) => {
						const [x, y] = pair.split(" ").map(Number) as [number, number];
						return { x: x + stroke.x, y: y + stroke.y };
					}),
			),
	);

function covers(outlines: Point[][], { x, y }: Point): boolean {
	let winding = 0;
	for (const outline of outlines)
		outline.forEach((from, index) => {
			const to = outline[(index + 1) % outline.length]!;
			if (from.y <= y === to.y <= y) return;
			const at = from.x + ((y - from.y) / (to.y - from.y)) * (to.x - from.x);
			if (at > x) winding += to.y > from.y ? 1 : -1;
		});
	return winding !== 0;
}

test("a line without corner points draws what it did before they existed", () => {
	const before = {
		flat: "dcdd30feceb0dae55f37c1c498f1e8fbf8c2b8457783f7573a41dc26d665b3b6",
		marker: "149b7746ad87942fd5db6c2b807a378439f06859e135beda5d2affebd8f5b380",
		brush: "9f7710fa2576c504554e7ee714a17de0930e3eb34d12c0b297a89cbcee62367e",
		ink: "dbdfa1339c1b17d5fe3ab70e359a6fc8418cb85d9473c893b8b835c4f18b63a4",
		chalk: "8ff9166e3e24d3cfa5652e562201786e6b0a43a2c2b951ef2b6301ceb11c758b",
	};
	const stroke = layer();
	placeLine(stroke, { x: 80, y: 40 }, { x: 400, y: 120 }, { x: 240, y: 20 });
	near(stroke.x, 41.96, 0.001);
	near(stroke.y, -78.04, 0.001);
	near(stroke.width, 396.08, 0.001);
	near(stroke.height, 236.08, 0.001);
	for (const points of [undefined, []])
		for (const brush of brushes) {
			const drawn = { ...stroke, brush, ...(points && { points }) };
			assert.equal(digestOf(drawn), before[brush], brush);
		}
});

test("a line with corner points runs through each point in order", () => {
	const stroke = traced();
	const [outline, ...more] = outlinesOf(stroke);
	assert.equal(more.length, 0);
	let last = -1;
	for (const [x, y] of [
		[410, 90],
		[410, 390],
		[710, 390],
	] as const) {
		const at = outline!.findIndex(
			(point) => Math.hypot(point.x - x, point.y - y) < 0.2,
		);
		assert.ok(at > last, `the turn at ${x} ${y} is out of order`);
		last = at;
	}
	for (let leg = 0; leg < trace.length - 1; leg++) {
		const from = trace[leg]!;
		const to = trace[leg + 1]!;
		for (const share of [0.01, 0.5, 0.99])
			assert.ok(
				covers([outline!], {
					x: from.x + (to.x - from.x) * share,
					y: from.y + (to.y - from.y) * share,
				}),
				`leg ${leg} at ${share}`,
			);
	}
	assert.ok(!covers([outline!], { x: 250, y: 250 }));
});

test("the flat brush fills the outside and inside of every turn", () => {
	const square = outlinesOf(traced(trace, { thickness: 40 }));
	for (const [x, y] of [
		[418, 82],
		[382, 118],
		[382, 418],
		[418, 382],
		[718, 382],
	] as const)
		assert.ok(covers(square, { x, y }), `${x} ${y}`);
	for (const points of [
		trace,
		[
			{ x: 100, y: 100 },
			{ x: 300, y: 100 },
			{ x: 100, y: 140 },
		],
		[
			{ x: 100, y: 100 },
			{ x: 300, y: 100 },
			{ x: 300, y: 112 },
			{ x: 100, y: 112 },
		],
	]) {
		const outlines = outlinesOf(traced(points, { thickness: 40 }));
		for (const corner of points.slice(1, -1))
			assert.ok(covers(outlines, { x: corner.x - 1, y: corner.y + 1 }));
	}
});

test("every brush reaches every corner and repeats for its seed", () => {
	for (const brush of brushes) {
		const stroke = traced(trace, { brush, thickness: 30, roughness: 0.4 });
		assert.equal(digestOf(stroke), digestOf(structuredClone(stroke)));
		const drawn = outlinesOf(stroke).flat();
		assert.ok(drawn.every(({ x, y }) => Number.isFinite(x + y)));
		for (const corner of trace.slice(1, -1))
			assert.ok(
				drawn.some(
					(point) => Math.hypot(point.x - corner.x, point.y - corner.y) < 45,
				),
				`${brush} misses ${corner.x} ${corner.y}`,
			);
	}
});

test("the box is fitted around all the corner points", () => {
	const points = [
		{ x: 300, y: 300 },
		{ x: 40, y: 320 },
		{ x: 900, y: 20 },
		{ x: 500, y: 980 },
		{ x: 320, y: 300 },
	];
	const stroke = traced(points);
	const pad = linePadding(stroke);
	assert.ok(stroke.x <= 40 - pad + 0.001);
	assert.ok(stroke.y <= 20 - pad + 0.001);
	assert.ok(stroke.x + stroke.width >= 900 + pad - 0.001);
	assert.ok(stroke.y + stroke.height >= 980 + pad - 0.001);
	const square = traced();
	const margin = linePadding(square);
	near(square.x, 100 - margin, 0.001);
	near(square.y, 100 - margin, 0.001);
	near(square.width, 600 + margin * 2, 0.001);
	near(square.height, 600 + margin * 2, 0.001);
	cornersOf(square).forEach((corner, index) => {
		near(corner.x, trace[index + 1]!.x, 0.001);
		near(corner.y, trace[index + 1]!.y, 0.001);
	});
});

test("corner points are added in place and removed", () => {
	const stroke = traced();
	assert.equal(addCorner(stroke, { x: 396, y: 250 }), 1);
	const added = cornersOf(stroke)[1]!;
	near(added.x, 400, 0.001);
	near(added.y, 250, 0.001);
	assert.equal(stroke.points!.length, 4);
	removeCorner(stroke, 1);
	assert.equal(stroke.points!.length, 3);
	while (stroke.points) removeCorner(stroke, 0);
	const { start, end, middle } = pointsOf(stroke);
	near(start.x, 100, 0.001);
	near(end.y, 700, 0.001);
	near(middle.x, 900, 0.001);
	assert.equal(addCorner(stroke, middle), 0);
	assert.equal(stroke.points!.length, 1);
	while (stroke.points!.length < maxCorners)
		assert.notEqual(addCorner(stroke, { x: 200, y: 200 }), undefined);
	assert.equal(addCorner(stroke, { x: 200, y: 200 }), undefined);
	assert.equal(stroke.points!.length, maxCorners);
});
