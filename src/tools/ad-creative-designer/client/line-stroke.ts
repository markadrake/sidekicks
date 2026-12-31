import type { LineLayer } from "./api.js";

export type Point = { x: number; y: number };

export type StrokePath = { d: string; opacity: number };

const noiseSamples = 60;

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

export function linePadding(layer: Pick<LineLayer, "thickness" | "roughness">) {
	return layer.thickness * 0.59 + (1 + layer.roughness * 5) + 2;
}

export function placeLine(
	layer: LineLayer,
	start: Point,
	end: Point,
	middle: Point,
): void {
	const bend = controlOf(start, end, middle);
	const pad = linePadding(layer);
	const left = Math.min(start.x, end.x, bend.x) - pad;
	const top = Math.min(start.y, end.y, bend.y) - pad;
	const right = Math.max(start.x, end.x, bend.x) + pad;
	const bottom = Math.max(start.y, end.y, bend.y) + pad;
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
		const outline = [...left, ...right.reverse()];
		return `M${outline.map((point) => `${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join("L")}Z`;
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

export function withFill(
	layer: LineLayer,
	kind: LineLayer["fill"]["kind"],
): LineLayer["fill"] {
	const color =
		layer.fill.kind === "solid"
			? layer.fill.color
			: (layer.fill.stops[0]?.color ?? "#1d2b36");
	if (kind === "solid") return { kind: "solid", color };
	const stops =
		layer.fill.kind === "solid"
			? [
					{ color, opacity: 1, position: 0 },
					{ color: "#102040", opacity: 1, position: 100 },
				]
			: layer.fill.stops.map((stop) => ({ ...stop }));
	if (kind === "radial") return { kind, stops };
	const degrees =
		(Math.atan2(layer.bx - layer.ax, layer.ay - layer.by) * 180) / Math.PI;
	return {
		kind: "linear",
		angle: (Math.round((degrees + 360) * 10) / 10) % 360,
		stops,
	};
}

export function strokeOf(layer: LineLayer): StrokePath[] {
	const { ax, ay, bx, by, cx, cy } = layer;
	return strokePaths(
		{ x: ax, y: ay },
		{ x: bx, y: by },
		{ x: cx, y: cy },
		layer,
	);
}
