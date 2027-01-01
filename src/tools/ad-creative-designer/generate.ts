import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { HttpError } from "../../server/tool.ts";
import { withBrowser } from "./browser.ts";
import { iconKey } from "./client/icon-source.ts";
import { platforms, sizeOf } from "./client/platforms.ts";
import { followWords } from "./client/text-parts.ts";
import type { components } from "./generated/api.d.ts";
import { iconSvg, iconVariants } from "./icons.ts";

type Schemas = components["schemas"];
type Design = Schemas["Design"];
type Filled =
	Schemas["TextLayer"] | Schemas["ImageLayer"] | Schemas["IconLayer"];

export type ImageSource = (id: string) => Schemas["ImageFile"];

const placeholderLayers = (images: Design["images"]) =>
	images
		.flatMap((image) => image.layers)
		.filter(
			(layer): layer is Filled & { placeholder: string } =>
				(layer.kind === "text" ||
					layer.kind === "image" ||
					layer.kind === "icon") &&
				Boolean(layer.placeholder),
		);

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
	layer: Schemas["IconLayer"],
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
	design: Design,
	{ platform, ratio }: Schemas["GenerateRequest"],
): void {
	const heights = () =>
		design.images.map((image) => {
			const { width, height } = sizeOf(design, image);
			return (1080 * height) / width;
		});
	const before = heights();
	design.platform = platform ?? design.platform;
	const { sizes, label } = platforms[design.platform];
	if (ratio) {
		if (!sizes[ratio])
			throw new HttpError(400, `${label} has no ${ratio} ratio`);
		design.ratio = ratio;
		for (const image of design.images) delete image.ratio;
	} else {
		if (!sizes[design.ratio]) design.ratio = "4:5";
		for (const image of design.images)
			if (image.ratio && !sizes[image.ratio]) delete image.ratio;
	}
	heights().forEach((height, index) => {
		const growth = height - (before[index] ?? 0);
		for (const layer of design.images[index]?.layers ?? [])
			layer.y += layer.kind === "text" && layer.growUp ? growth : growth / 2;
	});
}

const draw = (input: {
	design: Design;
	index: number;
	sources: [string, string][];
	maxBytes: number;
}) => `(async ({ design, index, sources, maxBytes }) => {
	const client = "/tools/ad-creative-designer/client/";
	const { drawImage, toFile } = await import(client + "render.js");
	const { sizeOf } = await import(client + "platforms.js");
	const image = design.images[index];
	const size = sizeOf(design, image);
	const canvas = await drawImage(image, size, new Map(sources));
	let file = await toFile(canvas, "image/png");
	if (file.size > maxBytes) file = await toFile(canvas, "image/jpeg");
	const url = await new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(reader.result);
		reader.onerror = () => reject(reader.error);
		reader.readAsDataURL(file);
	});
	return { ...size, mediaType: file.type, data: url.slice(url.indexOf(",") + 1) };
})(${JSON.stringify(input)})`;

const slugOf = (title: string) =>
	title
		.normalize("NFKD")
		.replace(/\p{Mark}/gu, "")
		.toLowerCase()
		.replace(/[^\p{Letter}\p{Number}]+/gu, "-")
		.slice(0, 60)
		.replace(/^-+|-+$/g, "") || "untitled";

const nameOf = (image: Design["images"][number], index: number) =>
	image.name?.trim() || `Creative ${index + 1}`;

export function creativesOf(
	images: Design["images"],
): Schemas["DesignSummary"]["creatives"] {
	return images.map((image, index) => ({
		name: nameOf(image, index),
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

export async function generate(
	saved: Design,
	request: Schemas["GenerateRequest"],
	imageSource: ImageSource,
): Promise<Schemas["GeneratedImages"]> {
	const design = structuredClone(saved);
	const picked = chosen(design.images, request.creative);
	await fill(design.images, request.values, imageSource);
	resize(design, request);

	const sourceOf = (id: string): [string, string] => {
		const { mediaType, data } = stored(id, imageSource);
		return [id, `data:${mediaType};base64,${data}`];
	};
	const drawn = await withBrowser(async (evaluate) => {
		const files: (Omit<Schemas["GeneratedImage"], "path" | "bytes"> & {
			data: string;
		})[] = [];
		for (const index of picked) {
			const image = design.images[index] as Design["images"][number];
			const sources = image.layers.flatMap((layer) =>
				layer.kind === "image" ? [layer.imageId] : [],
			);
			const icons = await Promise.all(
				image.layers
					.filter((layer) => layer.kind === "icon")
					.map(
						async (layer): Promise<[string, string]> => [
							iconKey(layer),
							await iconSvg(layer),
						],
					),
			);
			files.push(
				await evaluate(
					draw({
						design,
						index,
						sources: [...[...new Set(sources)].map(sourceOf), ...icons],
						maxBytes: platforms[design.platform].maxBytes,
					}),
				),
			);
		}
		return files;
	});

	const folder = resolve(
		process.env.SIDEKICKS_EXPORTS ??
			fileURLToPath(new URL("../../../data/exports/", import.meta.url)),
	);
	await mkdir(folder, { recursive: true });
	const slug = slugOf(design.title);
	const images = await Promise.all(
		drawn.map(async ({ data, mediaType, width, height }, at) => {
			const index = picked[at] ?? at;
			const extension = mediaType === "image/png" ? "png" : "jpg";
			const path = join(
				folder,
				`${slug}-${index + 1}-${randomBytes(3).toString("hex")}.${extension}`,
			);
			const bytes = Buffer.from(data, "base64");
			await writeFile(path, bytes, { flag: "wx" });
			return {
				path,
				mediaType,
				width,
				height,
				bytes: bytes.length,
				...(request.includeData && { data }),
			};
		}),
	);
	return { images };
}
