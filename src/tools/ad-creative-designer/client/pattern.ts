import type { PatternLayer } from "./api.js";

type Tile = (main: string, other: string) => string;

const line = 3;
const stripes = Array.from(
	{ length: 29 },
	(_, index) => `M${index * 7 - 98} 0l100 100`,
).join("");
const triangle = "M0 0L100 100H0Z";
const clips = `<defs><clipPath id="triangle"><path d="${triangle}"/></clipPath><clipPath id="circle"><circle cx="50" cy="50" r="49"/></clipPath></defs>`;

const fill = (d: string, color: string) => `<path d="${d}" fill="${color}"/>`;
const stroke = (d: string, color: string) =>
	`<path d="${d}" fill="none" stroke="${color}" stroke-width="${line}"/>`;
const striped = (clip: string, color: string) =>
	`<g clip-path="url(#${clip})">${stroke(stripes, color)}</g>`;
const star = (x: number, y: number, r: number) => {
	const n = r / 8;
	return `M${x} ${y - r}Q${x + n} ${y - n} ${x + r} ${y}Q${x + n} ${y + n} ${x} ${y + r}Q${x - n} ${y + n} ${x - r} ${y}Q${x - n} ${y - n} ${x} ${y - r}Z`;
};

const tiles: Tile[] = [
	(main) => fill(triangle, main),
	(main) => stroke("M2 4L96 98H2Z", main),
	(main) => striped("triangle", main),
	(main) => striped("circle", main),
	(main, other) =>
		fill("M0 100V50A50 50 0 0 1 100 50V100Z", main) +
		fill("M25 100V70A25 25 0 0 1 75 70V100Z", other),
	(main) =>
		stroke(
			[30, 50, 70, 90]
				.map((r) => `M${100 - r} 100A${r} ${r} 0 0 1 100 ${100 - r}`)
				.join(""),
			main,
		),
	(main) => stroke("M50 0V100M0 50H100M8 8L92 92M92 8L8 92", main),
	(main) => stroke(star(50, 50, 48), main),
	(main) =>
		stroke(
			[
				[20, 20],
				[80, 20],
				[50, 50],
				[20, 80],
				[80, 80],
			]
				.map(([x, y]) => star(x, y, 17))
				.join(""),
			main,
		),
	(main, other) =>
		fill("M0 50A50 50 0 0 1 50 0A50 50 0 0 1 0 50Z", main) +
		fill("M50 100A50 50 0 0 1 100 50A50 50 0 0 1 50 100Z", other),
];

function generator(seed: number): () => number {
	let state = seed >>> 0;
	return () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let value = Math.imul(state ^ (state >>> 15), state | 1);
		value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
		return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
	};
}

function draw(layer: PatternLayer): string {
	const { width, height, tileSize, border, density, seed, colors } = layer;
	const random = generator(seed);
	const pick = (count: number) => Math.floor(random() * count);
	const columns = Math.max(1, Math.floor(width / tileSize));
	const rows = Math.max(1, Math.floor(height / tileSize));
	const left = (width - columns * tileSize) / 2;
	const top = (height - rows * tileSize) / 2;
	let body = "";
	for (let row = 0; row < rows; row++) {
		for (let column = 0; column < columns; column++) {
			const depth = Math.min(row, column, rows - 1 - row, columns - 1 - column);
			if (border && depth >= border) continue;
			if (random() >= density) continue;
			const tile = tiles[pick(tiles.length)];
			const first = pick(colors.length);
			const second =
				(first + 1 + pick(Math.max(1, colors.length - 1))) % colors.length;
			const x = left + column * tileSize;
			const y = top + row * tileSize;
			body += `<g transform="translate(${x} ${y}) scale(${tileSize / 100}) rotate(${pick(4) * 90} 50 50)">${tile(colors[first], colors.length > 1 ? colors[second] : "#ffffff")}</g>`;
		}
	}
	return `data:image/svg+xml,${encodeURIComponent(
		`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${clips}${body}</svg>`,
	)}`;
}

const recent = new Map<string, string>();

export function patternSource(layer: PatternLayer): string {
	const key = JSON.stringify([
		layer.width,
		layer.height,
		layer.tileSize,
		layer.border,
		layer.density,
		layer.seed,
		layer.colors,
	]);
	const source = recent.get(key) ?? draw(layer);
	recent.delete(key);
	recent.set(key, source);
	if (recent.size > 8)
		for (const oldest of recent.keys()) {
			recent.delete(oldest);
			break;
		}
	return source;
}
