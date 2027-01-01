import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { HttpError } from "../../server/tool.ts";
import { withBrowser } from "./browser.ts";
import { leavesOf } from "./client/group.ts";
import { iconKey } from "./client/icon-source.ts";
import { platforms, sizeOf } from "./client/platforms.ts";
import { followWords } from "./client/text-parts.ts";
import { noAnimation } from "./client/video.ts";
import type { components } from "./generated/api.d.ts";
import { iconSvg, iconVariants } from "./icons.ts";

type Schemas = components["schemas"];
type Design = Schemas["Design"];
type Filled = Extract<
	ReturnType<typeof leavesOf>[number],
	{ placeholder?: string }
> & { kind: "text" | "image" | "icon" };

export type ImageSource = (id: string) => Schemas["ImageFile"];

type Leaf = ReturnType<typeof leavesOf>[number];

const riveTexts = (layer: Extract<Leaf, { kind: "rive" }>) =>
	(layer.values ?? []).flatMap((value) =>
		"text" in value && value.placeholder
			? [
					{
						kind: "text" as const,
						placeholder: value.placeholder as string,
						description: layer.description,
						parts: undefined,
						get text() {
							return value.text;
						},
						set text(text: string) {
							value.text = text;
						},
					},
				]
			: [],
	);

type Slot =
	(Filled & { placeholder: string }) | ReturnType<typeof riveTexts>[number];

const placeholderLayers = (images: Design["images"]) =>
	images
		.flatMap((image) => leavesOf(image.layers))
		.flatMap((layer): Slot[] => {
			if (layer.kind === "rive") return riveTexts(layer);
			return (layer.kind === "text" ||
				layer.kind === "image" ||
				layer.kind === "icon") &&
				layer.placeholder
				? [layer as Filled & { placeholder: string }]
				: [];
		});

export function placeholdersOf(
	images: Design["images"],
): Schemas["DesignSummary"]["placeholders"] {
	const found = new Map<
		string,
		Schemas["DesignSummary"]["placeholders"][number]
	>();
	for (const layer of placeholderLayers(images)) {
		const name = layer.placeholder;
		const summary = found.get(name) ?? {
			name,
			kind: layer.kind,
			current:
				layer.kind === "text"
					? layer.text
					: layer.kind === "icon"
						? layer.name
						: "",
		};
		if (layer.description) summary.description ??= layer.description;
		found.set(name, summary);
	}
	return [...found.values()];
}

const kinds = {
	text: { key: "text", label: "text" },
	image: { key: "imageId", label: "an image" },
	icon: { key: "icon", label: "an icon" },
} as const;

async function swapIcon(
	layer: Extract<Filled, { kind: "icon" }>,
	name: string,
	placeholder: string,
): Promise<void> {
	const variants = await iconVariants(layer.source, name).catch(
		(cause: unknown) => {
			throw cause instanceof HttpError
				? new HttpError(400, `Placeholder "${placeholder}": ${cause.message}`)
				: cause;
		},
	);
	layer.name = name;
	if (layer.variant && !variants.includes(layer.variant)) delete layer.variant;
}

export async function fill(
	images: Design["images"],
	values: Schemas["GenerateRequest"]["values"],
	imageSource: ImageSource,
): Promise<void> {
	const placeholders = placeholdersOf(images);
	const layers = placeholderLayers(images);
	for (const { placeholder, ...given } of values) {
		const found = placeholders.find(({ name }) => name === placeholder);
		if (!found) {
			const names = placeholders.map(({ name }) => name).join(", ");
			throw new HttpError(
				400,
				`The design has no placeholder named "${placeholder}". ${names ? `It has: ${names}` : "It has no placeholders"}`,
			);
		}
		const { key, label } = kinds[found.kind];
		const value = given[key];
		if (value === undefined || Object.keys(given).some((name) => name !== key))
			throw new HttpError(
				400,
				`Placeholder "${placeholder}" is ${label}: give it ${key} only`,
			);
		if (found.kind === "image") stored(value, imageSource);
		for (const layer of layers) {
			if (layer.placeholder !== placeholder) continue;
			if (layer.kind === "text" && found.kind === "text") {
				if (layer.parts)
					layer.parts = followWords(layer.parts, layer.text, value);
				layer.text = value;
			}
			if (layer.kind === "image" && found.kind === "image")
				layer.imageId = value;
			if (layer.kind === "icon" && found.kind === "icon")
				await swapIcon(layer, value, placeholder);
		}
	}
}

function stored(id: string, imageSource: ImageSource): Schemas["ImageFile"] {
	try {
		return imageSource(id);
	} catch (cause) {
		if (cause instanceof HttpError && cause.status === 404)
			throw new HttpError(400, `Image ${id} is not stored`);
		throw cause;
	}
}

function resize(
	images: Design["images"],
	picked: number[],
	{ platform, ratio }: Schemas["GenerateRequest"],
): void {
	const heightOf = (image: Schemas["Image"]) => {
		const { width, height } = sizeOf(image);
		return (1080 * height) / width;
	};
	for (const index of picked) {
		const image = images[index] as Schemas["Image"];
		const before = heightOf(image);
		image.platform = platform ?? image.platform;
		const { sizes, label } = platforms[image.platform];
		if (ratio) {
			if (!sizes[ratio])
				throw new HttpError(
					400,
					`${label} has no ${ratio} ratio, so creative "${nameOf(image, index)}" cannot use it`,
				);
			image.ratio = ratio;
		} else if (!sizes[image.ratio]) image.ratio = "4:5";
		const growth = heightOf(image) - before;
		for (const layer of image.layers)
			layer.y += layer.kind === "text" && layer.growUp ? growth : growth / 2;
	}
}

const videoTimeout = 300_000;

const base64Of = `(file) => new Promise((resolve, reject) => {
	const reader = new FileReader();
	reader.onload = () => resolve(reader.result.slice(reader.result.indexOf(",") + 1));
	reader.onerror = () => reject(reader.error);
	reader.readAsDataURL(file);
})`;

const draw = (input: {
	image: Schemas["Image"];
	sources: [string, string][];
	maxBytes: number;
}) => `(async ({ image, sources, maxBytes }) => {
	const client = "/tools/ad-creative-designer/client/";
	const { drawImage, toFile } = await import(client + "render.js");
	const { sizeOf } = await import(client + "platforms.js");
	const size = sizeOf(image);
	const placed = [];
	let canvas;
	try {
		canvas = await drawImage(image, size, new Map(sources), undefined, placed);
	} catch (error) {
		if (error.message.startsWith("Rive layer ")) return { failed: error.message };
		throw error;
	}
	let file = await toFile(canvas, "image/png");
	if (file.size > maxBytes) file = await toFile(canvas, "image/jpeg");
	return {
		...size,
		mediaType: file.type,
		data: await (${base64Of})(file),
		...(placed.length && { groupChildren: placed }),
	};
})(${JSON.stringify(input)})`;

const film = (input: {
	image: Schemas["Image"];
	sources: [string, string][];
}) => `(async ({ image, sources }) => {
	const client = "/tools/ad-creative-designer/client/";
	const { recordVideo } = await import(client + "film.js");
	const { canvasHeight } = await import(client + "render.js");
	const { sizeOf } = await import(client + "platforms.js");
	let video;
	try {
		video = await recordVideo(image, canvasHeight(sizeOf(image)), new Map(sources));
	} catch (error) {
		return { failed: error.message };
	}
	const { blob, width, height, seconds } = video;
	return { width, height, seconds, data: await (${base64Of})(blob) };
})(${JSON.stringify(input)})`;

const list = (data: string) => `(async (data) => {
	const { listRive, riveBytes } = await import("/tools/ad-creative-designer/client/rive-draw.js");
	try {
		return { artboards: await listRive(riveBytes(data)) };
	} catch {
		return {};
	}
})(${JSON.stringify(data)})`;

export async function riveArtboards(
	data: string,
): Promise<Schemas["RiveArtboards"]> {
	const { artboards } = await withBrowser((evaluate) =>
		evaluate<Partial<Schemas["RiveArtboards"]>>(list(data)),
	);
	if (!artboards) throw new HttpError(400, "The Rive file could not be read");
	return { artboards };
}

const slugOf = (title: string) =>
	title
		.normalize("NFKD")
		.replace(/\p{Mark}/gu, "")
		.toLowerCase()
		.replace(/[^\p{Letter}\p{Number}]+/gu, "-")
		.slice(0, 60)
		.replace(/^-+|-+$/g, "") || "untitled";

export const nameOf = (image: Design["images"][number], index: number) =>
	image.name?.trim() || `Creative ${index + 1}`;

export function creativesOf(
	images: Design["images"],
): Schemas["DesignSummary"]["creatives"] {
	return images.map((image, index) => ({
		name: nameOf(image, index),
		platform: image.platform,
		ratio: image.ratio,
		placeholders: placeholdersOf([image]).map(({ name }) => name),
	}));
}

function chosen(images: Design["images"], creative?: string): number[] {
	const all = images.map((_, index) => index);
	if (creative === undefined) return all;
	const wanted = creative.trim().toLowerCase();
	const found = all.filter(
		(index) =>
			nameOf(images[index] as Design["images"][number], index).toLowerCase() ===
			wanted,
	);
	if (!found.length)
		throw new HttpError(
			400,
			`The design has no creative named "${creative}". It has: ${images.map(nameOf).join(", ")}`,
		);
	return found;
}

async function sourcesOf(
	image: Schemas["Image"],
	ids: string[],
	imageSource: ImageSource,
): Promise<[string, string][]> {
	const files = [...new Set(ids)].map((id): [string, string] => {
		const { mediaType, data } = stored(id, imageSource);
		return [id, `data:${mediaType};base64,${data}`];
	});
	const icons = await Promise.all(
		leavesOf(image.layers)
			.filter((layer) => layer.kind === "icon")
			.map(
				async (layer): Promise<[string, string]> => [
					iconKey(layer),
					await iconSvg(layer),
				],
			),
	);
	return [...files, ...icons];
}

async function exportPaths(title: string) {
	const folder = resolve(
		process.env.SIDEKICKS_EXPORTS ??
			fileURLToPath(new URL("../../../data/exports/", import.meta.url)),
	);
	await mkdir(folder, { recursive: true });
	const slug = slugOf(title);
	return (index: number, extension: string) =>
		join(
			folder,
			`${slug}-${index + 1}-${randomBytes(3).toString("hex")}.${extension}`,
		);
}

export async function generate(
	saved: Design,
	request: Schemas["GenerateRequest"],
	imageSource: ImageSource,
): Promise<Schemas["GeneratedImages"]> {
	const design = structuredClone(saved);
	const picked = chosen(design.images, request.creative);
	await fill(design.images, request.values, imageSource);
	resize(design.images, picked, request);

	const drawn = await withBrowser(async (evaluate) => {
		const files: (Omit<Schemas["GeneratedImage"], "path" | "bytes"> & {
			data: string;
		})[] = [];
		for (const index of picked) {
			const image = design.images[index] as Schemas["Image"];
			const ids = leavesOf(image.layers).flatMap((layer) =>
				layer.kind === "image"
					? [layer.imageId]
					: layer.kind === "rive"
						? [layer.fileId]
						: [],
			);
			const file = await evaluate<(typeof files)[number] | { failed: string }>(
				draw({
					image,
					sources: await sourcesOf(image, ids, imageSource),
					maxBytes: platforms[image.platform].maxBytes,
				}),
			);
			if ("failed" in file) throw new HttpError(400, file.failed);
			files.push(file);
		}
		return files;
	});

	const pathFor = await exportPaths(design.title);
	const images = await Promise.all(
		drawn.map(async ({ data, mediaType, width, height, groupChildren }, at) => {
			const index = picked[at] ?? at;
			const extension = mediaType === "image/png" ? "png" : "jpg";
			const path = pathFor(index, extension);
			const bytes = Buffer.from(data, "base64");
			await writeFile(path, bytes, { flag: "wx" });
			return {
				path,
				mediaType,
				width,
				height,
				bytes: bytes.length,
				...(groupChildren && { groupChildren }),
				...(request.includeData && { data }),
			};
		}),
	);
	return { images };
}

export async function generateVideo(
	saved: Design,
	request: Schemas["GenerateVideoRequest"],
	imageSource: ImageSource,
): Promise<Schemas["GeneratedVideo"]> {
	const design = structuredClone(saved);
	if (request.creative === undefined && design.images.length > 1)
		throw new HttpError(
			400,
			`The design has several creatives. Name the one to film in creative: ${design.images.map(nameOf).join(", ")}`,
		);
	const [index = 0] = chosen(design.images, request.creative);
	await fill(design.images, request.values, imageSource);
	const image = design.images[index] as Schemas["Image"];
	const leaves = leavesOf(image.layers);
	if (!leaves.some((layer) => layer.kind === "rive" && !layer.hidden))
		throw new HttpError(400, noAnimation);

	const ids = leaves.flatMap((layer) =>
		layer.kind === "image"
			? [layer.imageId]
			: layer.kind === "rive"
				? [layer.fileId]
				: [],
	);
	const sources = await sourcesOf(image, ids, imageSource);
	const filmed = await withBrowser(
		(evaluate) =>
			evaluate<
				| { failed: string }
				| { width: number; height: number; seconds: number; data: string }
			>(film({ image, sources })),
		videoTimeout,
	);
	if ("failed" in filmed) {
		const { failed } = filmed;
		if (failed === noAnimation || failed.endsWith("is not in the file"))
			throw new HttpError(400, failed);
		throw new HttpError(500, `The video could not be made: ${failed}`);
	}

	const { data, width, height, seconds } = filmed;
	const path = (await exportPaths(design.title))(index, "mp4");
	const bytes = Buffer.from(data, "base64");
	await writeFile(path, bytes, { flag: "wx" });
	return {
		path,
		mediaType: "video/mp4",
		width,
		height,
		seconds,
		bytes: bytes.length,
		...(request.includeData && { data }),
	};
}
