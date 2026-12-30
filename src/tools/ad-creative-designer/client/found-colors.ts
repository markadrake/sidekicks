type Shade = { red: number; green: number; blue: number; share: number };

const sampleSize = 96;
const mostColors = 8;
const smallestShare = 0.003;
const smallestDifference = 45;

const shadesBySource = new Map<string, Promise<Map<number, Shade>>>();

async function readShades(source: string): Promise<Map<number, Shade>> {
	const picture = new Image();
	picture.src = source;
	await picture.decode();
	const canvas = document.createElement("canvas");
	canvas.width = sampleSize;
	canvas.height = sampleSize;
	const context = canvas.getContext("2d", { willReadFrequently: true })!;
	context.drawImage(picture, 0, 0, sampleSize, sampleSize);
	const { data } = context.getImageData(0, 0, sampleSize, sampleSize);
	const shades = new Map<number, Shade>();
	for (let at = 0; at < data.length; at += 4) {
		if (data[at + 3]! < 128) continue;
		add(shades, {
			red: data[at]!,
			green: data[at + 1]!,
			blue: data[at + 2]!,
			share: 1 / sampleSize ** 2,
		});
	}
	return shades;
}

function add(shades: Map<number, Shade>, shade: Shade): void {
	const key =
		((shade.red >> 4) << 8) | ((shade.green >> 4) << 4) | (shade.blue >> 4);
	const known = shades.get(key);
	if (!known) {
		shades.set(key, { ...shade });
		return;
	}
	const share = known.share + shade.share;
	for (const channel of ["red", "green", "blue"] as const)
		known[channel] =
			(known[channel] * known.share + shade[channel] * shade.share) / share;
	known.share = share;
}

function weight({ red, green, blue, share }: Shade): number {
	const vividness =
		(Math.max(red, green, blue) - Math.min(red, green, blue)) / 255;
	return share * (1 + 3 * vividness);
}

const difference = (a: Shade, b: Shade) =>
	Math.hypot(a.red - b.red, a.green - b.green, a.blue - b.blue);

const toHex = ({ red, green, blue }: Shade) =>
	`#${[red, green, blue]
		.map((value) => Math.round(value).toString(16).padStart(2, "0"))
		.join("")}`;

export async function findColors(sources: string[]): Promise<string[]> {
	const all = new Map<number, Shade>();
	for (const source of sources) {
		let shades = shadesBySource.get(source);
		if (!shades) {
			shades = readShades(source);
			shadesBySource.set(source, shades);
		}
		for (const shade of (await shades).values()) add(all, shade);
	}
	const found: Shade[] = [];
	for (const shade of [...all.values()].sort((a, b) => weight(b) - weight(a))) {
		if (found.length === mostColors) break;
		if (
			shade.share >= smallestShare &&
			found.every((other) => difference(shade, other) >= smallestDifference)
		)
			found.push(shade);
	}
	return found.map(toHex);
}
