import type { LineLayer } from "./api.js";

export type Point = { x: number; y: number };

export type StrokePath = { d: string; opacity: number };

const noiseSamples = 60;
const miterLimit = 4;

export const maxCorners = 50;

export const newSeed = () => Math.floor(Math.random() * 0x7fffffff) + 1;

export const controlOf = (start: Point, end: Point, middle: Point): Point => ({
	x: 2 * middle.x - (start.x + end.x) / 2,
	y: 2 * middle.y - (start.y + end.y) / 2,
});

export function pointsOf(layer: LineLayer): {
	start: Point;
	end: Point;
	middle: Point;
} {
	return {
		start: { x: layer.x + layer.ax, y: layer.y + layer.ay },
		end: { x: layer.x + layer.bx, y: layer.y + layer.by },
		middle: { x: layer.x + layer.cx, y: layer.y + layer.cy },
	};
}

export const cornersOf = (layer: LineLayer): Point[] =>
	(layer.points ?? []).map(({ x, y }) => ({
		x: layer.x + x,
		y: layer.y + y,
	}));

export function linePadding(layer: Pick<LineLayer, "thickness" | "roughness">) {
	return layer.thickness * 0.59 + (1 + layer.roughness * 5) + 2;
}

export function placeLine(
	layer: LineLayer,
	start: Point,
	end: Point,
	middle: Point,
	corners: Point[] = cornersOf(layer),
): void {
	const pad = linePadding(layer);
	const through = corners.length
		? [start, ...corners, end]
		: [start, end, controlOf(start, end, middle)];
	const tipPad = pad - layer.thickness / 2;
	const tips = corners.length ? miterTips(through, layer.thickness / 2) : [];
	const reach = (side: -1 | 1, of: (point: Point) => number) =>
		side *
		Math.max(
			...through.map((point) => side * of(point) + pad),
			...tips.map((point) => side * of(point) + tipPad),
		);
	const left = reach(-1, ({ x }) => x);
	const top = reach(-1, ({ y }) => y);
	const right = reach(1, ({ x }) => x);
	const bottom = reach(1, ({ y }) => y);
	layer.x = left;
	layer.y = top;
	layer.width = Math.max(1, right - left);
	layer.height = Math.max(1, bottom - top);
	layer.ax = start.x - left;
	layer.ay = start.y - top;
	layer.bx = end.x - left;
	layer.by = end.y - top;
	layer.cx = middle.x - left;
	layer.cy = middle.y - top;
	if (corners.length)
		layer.points = corners.map(({ x, y }) => ({ x: x - left, y: y - top }));
	else delete layer.points;
}

const picked = new WeakMap<LineLayer, number>();

export function pickCorner(layer: LineLayer, index?: number): void {
	if (index === undefined) picked.delete(layer);
	else picked.set(layer, index);
}

export function pickedCorner(layer: LineLayer): number | undefined {
	const index = picked.get(layer);
	return index !== undefined && index < (layer.points?.length ?? 0)
		? index
		: undefined;
}

function nearestOn(at: Point, from: Point, to: Point): Point {
	const x = to.x - from.x;
	const y = to.y - from.y;
	const share = ((at.x - from.x) * x + (at.y - from.y) * y) / (x * x + y * y);
	const held = Math.min(1, Math.max(0, share || 0));
	return { x: from.x + x * held, y: from.y + y * held };
}

export function addCorner(layer: LineLayer, at: Point): number | undefined {
	const { start, end, middle } = pointsOf(layer);
	const corners = cornersOf(layer);
	if (corners.length >= maxCorners) return;
	const bend = controlOf(start, end, middle);
	const curve = [...Array(65)].map((_, step): Point => {
		const t = step / 64;
		const rest = 1 - t;
		return {
			x: rest * rest * start.x + 2 * rest * t * bend.x + t * t * end.x,
			y: rest * rest * start.y + 2 * rest * t * bend.y + t * t * end.y,
		};
	});
	const line = corners.length ? [start, ...corners, end] : curve;
	let nearest = { away: Number.POSITIVE_INFINITY, index: 0, spot: at };
	for (let index = 0; index < line.length - 1; index++) {
		const spot = nearestOn(at, line[index]!, line[index + 1]!);
		const away = Math.hypot(spot.x - at.x, spot.y - at.y);
		if (away < nearest.away) nearest = { away, index, spot };
	}
	const index = corners.length ? nearest.index : 0;
	corners.splice(index, 0, nearest.spot);
	placeLine(layer, start, end, middle, corners);
	return index;
}

export function removeCorner(layer: LineLayer, index: number): void {
	const { start, end, middle } = pointsOf(layer);
	const corners = cornersOf(layer).filter((_, at) => at !== index);
	placeLine(layer, start, end, middle, corners);
	pickCorner(layer);
}

type Segment = {
	from: Point;
	at: number;
	length: number;
	tx: number;
	ty: number;
	nx: number;
	ny: number;
};

type Turn = { angle: number; lean: number; miter: Point | undefined };

function segmentsOf(vertices: Point[]): Segment[] {
	const segments: Segment[] = [];
	let at = 0;
	let from = vertices[0]!;
	for (const to of vertices.slice(1)) {
		const length = Math.hypot(to.x - from.x, to.y - from.y);
		if (length < 0.001) continue;
		const tx = (to.x - from.x) / length;
		const ty = (to.y - from.y) / length;
		segments.push({ from, at, length, tx, ty, nx: -ty, ny: tx });
		at += length;
		from = to;
	}
	if (!segments.length)
		segments.push({ from, at: 0, length: 0, tx: 1, ty: 0, nx: 0, ny: 1 });
	return segments;
}

function turnOf(before: Segment, after: Segment): Turn {
	const cross = before.tx * after.ty - before.ty * after.tx;
	const dot = before.tx * after.tx + before.ty * after.ty;
	const angle = Math.atan2(cross, dot);
	const isSharp = Math.cos(angle / 2) < 1 / miterLimit;
	return {
		angle,
		lean: Math.tan(angle / 2),
		miter: isSharp
			? undefined
			: {
					x: (before.nx + after.nx) / (1 + dot),
					y: (before.ny + after.ny) / (1 + dot),
				},
	};
}

function miterTips(vertices: Point[], half: number): Point[] {
	const segments = segmentsOf(vertices);
	return segments.slice(1).flatMap((after, index) => {
		const { miter } = turnOf(segments[index]!, after);
		if (!miter) return [];
		return [-half, half].map((side) => ({
			x: after.from.x + miter.x * side,
			y: after.from.y + miter.y * side,
		}));
	});
}

const pathOf = (outline: Point[]) =>
	`M${outline.map((point) => `${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join("L")}Z`;

const areaOf = (outline: Point[]) =>
	outline.reduce((sum, point, index) => {
		const next = outline[(index + 1) % outline.length]!;
		return sum + point.x * next.y - next.x * point.y;
	}, 0);

type Rib = {
	offset: number;
	from: number;
	to: number;
	rough: number;
	reach: number;
	slant: number;
	halfAt: (along: number) => number;
	leftNoise: (at: number) => number;
	rightNoise: (at: number) => number;
};

function corneredOutline(segments: Segment[], rib: Rib): string {
	const { offset, from, to, rough, reach, slant } = rib;
	const last = segments.length - 1;
	const total = segments[last]!.at + segments[last]!.length;
	const turns = segments
		.slice(1)
		.map((after, index) => turnOf(segments[index]!, after));
	const isSplit = turns.map(({ miter }) => !miter);
	segments.forEach(({ length }, index) => {
		const leanAt = (corner: number) =>
			turns[corner]?.miter ? turns[corner]!.lean : 0;
		const isShort = [offset - reach, offset + reach].some(
			(side) => side * (leanAt(index - 1) + leanAt(index)) > length,
		);
		if (!isShort) return;
		if (index > 0) isSplit[index - 1] = true;
		if (index < last) isSplit[index] = true;
	});
	const sidesAt = (along: number) => {
		const half = rib.halfAt(along);
		return {
			left: offset - half + rib.leftNoise(along * 8) * rough,
			right: offset + half + rib.rightNoise(along * 8) * rough,
		};
	};
	const alongOf = (at: number) =>
		total ? (at / total - from) / (to - from) : 0;
	const place = (index: number, at: number, side: number): Point => {
		const { from: origin, length, tx, ty, nx, ny } = segments[index]!;
		const before = turns[index - 1];
		const after = turns[index];
		let low = Number.NEGATIVE_INFINITY;
		let high = Number.POSITIVE_INFINITY;
		if (before) low = isSplit[index - 1] ? 0 : side * before.lean;
		if (after) high = isSplit[index] ? length : length - side * after.lean;
		const u = Math.min(high, Math.max(low, at));
		return {
			x: origin.x + tx * u + nx * side,
			y: origin.y + ty * u + ny * side,
		};
	};
	const start = from * total;
	const end = to * total;
	const steps = 44;
	const stops = [...Array(steps + 1)].map(
		(_, step) => (from + (to - from) * (step / steps)) * total,
	);
	const paths: string[] = [];
	let first = 0;
	for (let index = 0; index <= last; index++) {
		if (index < last && !isSplit[index]) continue;
		const low = Math.max(start, segments[first]!.at);
		const high = Math.min(end, segments[index]!.at + segments[index]!.length);
		if (low <= high) {
			const left: Point[] = [];
			const right: Point[] = [];
			const inside = [low, ...stops.filter((s) => s > low && s < high), high];
			for (let part = first; part <= index; part++) {
				const { at, length } = segments[part]!;
				for (const s of inside) {
					if (s > at + length || (part > first && s <= at)) continue;
					const along = alongOf(s);
					const sides = sidesAt(along);
					left.push(place(part, s - at + slant, sides.left));
					right.push(place(part, s - at - slant, sides.right));
				}
				const corner = at + length;
				const miter = turns[part]?.miter;
				if (part === index || !miter || corner <= low || corner >= high)
					continue;
				const sides = sidesAt(alongOf(corner));
				const vertex = segments[part + 1]!.from;
				const tip = (side: number): Point => ({
					x: vertex.x + miter.x * side,
					y: vertex.y + miter.y * side,
				});
				left.push(tip(sides.left));
				right.push(tip(sides.right));
			}
			paths.push(pathOf([...left, ...right.reverse()]));
		}
		const corner = segments[index]!.at + segments[index]!.length;
		const turn = turns[index];
		if (turn && corner > start && corner < end) {
			const sides = sidesAt(alongOf(corner));
			const outer = turn.angle > 0 ? -1 : 1;
			const far = outer < 0 ? sides.left : sides.right;
			const other = outer < 0 ? sides.right : sides.left;
			const near = outer < 0 ? Math.min(other, 0) : Math.max(other, 0);
			if (far * outer > 0) {
				const before = segments[index]!;
				const after = segments[index + 1]!;
				const { x, y } = after.from;
				const beside = (segment: Segment, side: number): Point => ({
					x: x + segment.nx * side,
					y: y + segment.ny * side,
				});
				const tip = (side: number): Point[] =>
					turn.miter
						? [{ x: x + turn.miter.x * side, y: y + turn.miter.y * side }]
						: [];
				const wedge = [
					beside(before, near),
					beside(before, far),
					...tip(far),
					beside(after, far),
					beside(after, near),
					...tip(near),
				];
				paths.push(pathOf(areaOf(wedge) < 0 ? wedge.reverse() : wedge));
			}
		}
		first = index + 1;
	}
	return paths.join("");
}

const randomOf = (seed: number) => {
	let state = seed | 0;
	return () => {
		state = (state + 0x6d2b79f5) | 0;
		let value = Math.imul(state ^ (state >>> 15), 1 | state);
		value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
		return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
	};
};

const noiseOf = (random: () => number) => {
	const samples = [...Array(noiseSamples)].map(() => random() * 2 - 1);
	return (at: number) => {
		const x = Math.abs(at) % (noiseSamples - 2);
		const index = x | 0;
		const fraction = x - index;
		const fade = fraction * fraction * (3 - 2 * fraction);
		const left = samples[index] ?? 0;
		const right = samples[index + 1] ?? left;
		return left * (1 - fade) + right * fade;
	};
};

type Sample = [number, number, number, number, number, number];

function strokePaths(
	start: Point,
	end: Point,
	middle: Point,
	layer: Pick<LineLayer, "thickness" | "roughness" | "brush" | "seed">,
	corners: Point[],
): StrokePath[] {
	const random = randomOf(layer.seed * 7919);
	const bend = controlOf(start, end, middle);
	const at = (t: number): Sample => {
		const rest = 1 - t;
		const x = rest * rest * start.x + 2 * rest * t * bend.x + t * t * end.x;
		const y = rest * rest * start.y + 2 * rest * t * bend.y + t * t * end.y;
		const dx = 2 * rest * (bend.x - start.x) + 2 * t * (end.x - bend.x);
		const dy = 2 * rest * (bend.y - start.y) + 2 * t * (end.y - bend.y);
		const length = Math.hypot(dx, dy) || 1;
		return [x, y, -dy / length, dx / length, dx / length, dy / length];
	};
	const segments = corners.length
		? segmentsOf([start, ...corners, end])
		: undefined;
	const rib = (
		offset: number,
		width: number,
		from: number,
		to: number,
		rough: number,
		profile: (along: number) => number,
		slant = 0,
	) => {
		const leftNoise = noiseOf(random);
		const rightNoise = noiseOf(random);
		if (segments)
			return corneredOutline(segments, {
				offset,
				from,
				to,
				rough,
				reach: width / 2 + rough,
				slant,
				halfAt: (along) => (width / 2) * profile(along),
				leftNoise,
				rightNoise,
			});
		const steps = 44;
		const left: Point[] = [];
		const right: Point[] = [];
		for (let step = 0; step <= steps; step++) {
			const along = step / steps;
			const [x, y, nx, ny, tx, ty] = at(from + (to - from) * along);
			const half = (width / 2) * profile(along);
			const place = (side: number, lean: number): Point => ({
				x: x + nx * (offset + side) + tx * lean,
				y: y + ny * (offset + side) + ty * lean,
			});
			left.push(place(-half + leftNoise(along * 8) * rough, slant));
			right.push(place(half + rightNoise(along * 8) * rough, -slant));
		}
		return pathOf([...left, ...right.reverse()]);
	};
	const paths: StrokePath[] = [];
	const add = (d: string, opacity = 1) => paths.push({ d, opacity });
	const { thickness, roughness } = layer;
	if (layer.brush === "flat") add(rib(0, thickness, 0, 1, 0, () => 1));
	if (layer.brush === "marker")
		add(rib(0, thickness, 0, 1, 1 + roughness * 5, () => 1, thickness * 0.09));
	if (layer.brush === "ink")
		add(
			rib(
				0,
				thickness,
				0,
				1,
				roughness * 4,
				(along) =>
					0.12 +
					0.88 * Math.sin(Math.PI * Math.min(1, along * 0.93 + 0.05)) ** 0.7,
				0,
			),
		);
	if (layer.brush === "brush") {
		const count = Math.max(14, Math.round(thickness / 2.6));
		for (let hair = 0; hair < count; hair++) {
			const across = (hair + 0.5) / count - 0.5;
			const edge = Math.abs(across) * 2;
			const from = random() * 0.035 * (1 + edge * 2);
			const length = 0.8 + random() * 0.2 - edge * 0.07 * random();
			const thin = roughness > 0.2 && random() < roughness * 0.22;
			add(
				rib(
					across * thickness,
					(thickness / count) * (thin ? 0.6 : 1.9),
					from,
					Math.min(1, length + 0.02),
					0.6 + roughness * 1.6,
					(along) =>
						along < 0.72
							? 1
							: 1 - ((along - 0.72) / 0.28) ** 2 * (0.5 + roughness * 0.4),
				),
			);
		}
	}
	if (layer.brush === "chalk") {
		const count = Math.round(thickness * 0.9);
		for (let grain = 0; grain < count; grain++) {
			const across = (grain + 0.5) / count - 0.5;
			let from = random() * 0.02;
			while (from < 0.985) {
				const length = 0.01 + random() * 0.07;
				if (random() < 0.86 - roughness * 0.35 - Math.abs(across) * 0.35)
					add(
						rib(
							across * thickness,
							1.7,
							from,
							Math.min(0.995, from + length),
							0.5,
							() => 1,
						),
						0.95,
					);
				from += length;
			}
		}
	}
	return paths;
}

export function strokeOf(layer: LineLayer): StrokePath[] {
	const { ax, ay, bx, by, cx, cy, points = [] } = layer;
	return strokePaths(
		{ x: ax, y: ay },
		{ x: bx, y: by },
		{ x: cx, y: cy },
		layer,
		points,
	);
}
