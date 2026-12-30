import type { DesignImage, Layer } from "./api.js";
import type { Size } from "./platforms.js";

export const canvasWidth = 1080;
export const canvasHeight = ({ width, height }: Size) =>
	(canvasWidth * height) / width;

export type Sources = Map<string, string>;

export function createLayer(layer: Layer): HTMLElement {
	const element = document.createElement(layer.kind === "text" ? "p" : "img");
	element.dataset.layer = layer.id;
	return element;
}

export function paintLayer(
	element: HTMLElement,
	layer: Layer,
	sources: Sources,
): void {
	Object.assign(element.style, {
		position: "absolute",
		left: `${layer.x}px`,
		top: `${layer.y}px`,
		width: `${layer.width}px`,
		margin: "0",
		transform: `rotate(${layer.rotation}deg)`,
	});
	if (layer.kind === "text") {
		element.textContent = layer.text;
		Object.assign(element.style, {
			fontFamily: `${JSON.stringify(layer.font)}, sans-serif`,
			fontSize: `${layer.size}px`,
			fontWeight: String(layer.weight),
			lineHeight: String(layer.lineHeight),
			minHeight: `${layer.size * layer.lineHeight}px`,
			color: layer.color,
			textAlign: layer.align,
			whiteSpace: "pre-wrap",
			overflowWrap: "break-word",
		});
	} else {
		const image = element as HTMLImageElement;
		const source = sources.get(layer.imageId) ?? "";
		if (image.src !== source) image.src = source;
		image.style.height = "auto";
		image.style.filter = layer.blur ? `blur(${layer.blur}px)` : "";
	}
}

export function paintFrame(
	frame: HTMLElement,
	image: DesignImage,
	height: number,
): void {
	Object.assign(frame.style, {
		all: "initial",
		display: "block",
		position: "relative",
		width: `${canvasWidth}px`,
		height: `${height}px`,
		overflow: "hidden",
		background: image.background.color,
		textRendering: "geometricPrecision",
	});
}

export async function drawImage(
	image: DesignImage,
	size: Size,
	sources: Sources,
): Promise<HTMLCanvasElement> {
	const height = canvasHeight(size);
	const frame = document.createElement("div");
	paintFrame(frame, image, height);
	for (const layer of image.layers) {
		const element = createLayer(layer);
		paintLayer(element, layer, sources);
		frame.append(element);
	}
	const markup = new XMLSerializer().serializeToString(frame);
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size.width}" height="${size.height}" viewBox="0 0 ${canvasWidth} ${height}"><foreignObject width="${canvasWidth}" height="${height}">${markup}</foreignObject></svg>`;
	const picture = new Image();
	picture.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
	await picture.decode();
	const canvas = document.createElement("canvas");
	canvas.width = size.width;
	canvas.height = size.height;
	canvas.getContext("2d")!.drawImage(picture, 0, 0);
	return canvas;
}

export function toFile(
	canvas: HTMLCanvasElement,
	type: "image/png" | "image/jpeg",
): Promise<Blob> {
	return new Promise((resolve, reject) =>
		canvas.toBlob(
			(blob) =>
				blob
					? resolve(blob)
					: reject(new Error("The image could not be created")),
			type,
			0.92,
		),
	);
}
