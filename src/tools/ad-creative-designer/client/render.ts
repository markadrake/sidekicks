import type { DesignImage, Gradient, Layer, TextLayer } from "./api.js";
import type { Size } from "./platforms.js";

export const canvasWidth = 1080;
export const canvasHeight = ({ width, height }: Size) =>
	(canvasWidth * height) / width;

export const rotationOf = (layer: Layer) =>
	layer.kind === "gradient" ? 0 : layer.rotation;

export type Sources = Map<string, string>;

function createLayer({ id, kind }: Layer): HTMLElement {
	const element = document.createElement(
		{ text: "p", image: "img", gradient: "div" }[kind],
	);
	element.dataset.layer = id;
	element.dataset.kind = kind;
	return element;
}

const reuse = (element: HTMLElement | null | undefined, layer: Layer) =>
	element?.dataset.kind === layer.kind ? element : createLayer(layer);

const hex = (color: string, opacity: number) =>
	`${color}${Math.round(opacity * 255)
		.toString(16)
		.padStart(2, "0")}`;

export function toCss(gradient: Gradient): string {
	const stops = [...gradient.stops]
		.sort((a, b) => a.position - b.position)
		.map(
			({ color, opacity, position }) => `${hex(color, opacity)} ${position}%`,
		)
		.join(", ");
	if (gradient.kind === "linear")
		return `linear-gradient(${gradient.angle}deg, ${stops})`;
	return `radial-gradient(50% 50%, ${stops})`;
}

function paintText(element: HTMLElement, layer: TextLayer): void {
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
}

function setSource(element: HTMLElement, source: string): void {
	if ((element.getAttribute("src") ?? "") !== source)
		element.setAttribute("src", source);
}

function paintLayer(
	element: HTMLElement,
	layer: Layer,
	sources: Sources,
): void {
	element.removeAttribute("style");
	Object.assign(element.style, {
		position: "absolute",
		left: layer.lockCenterX ? "50%" : `${layer.x}px`,
		top: layer.lockCenterY ? "50%" : `${layer.y}px`,
		translate: `${layer.lockCenterX ? "-50%" : "0"} ${layer.lockCenterY ? "-50%" : "0"}`,
		boxSizing: "border-box",
		width: `${layer.width}px`,
		margin: "0",
		transform: `rotate(${rotationOf(layer)}deg)`,
	});
	switch (layer.kind) {
		case "text":
			paintText(element, layer);
			break;
		case "image":
			setSource(element, sources.get(layer.imageId) ?? "");
			element.style.height = "auto";
			element.style.filter = layer.blur ? `blur(${layer.blur}px)` : "";
			break;
		case "gradient":
			element.style.height = `${layer.height}px`;
			element.style.backgroundImage = toCss(layer.gradient);
			if (layer.gradient.kind === "radial") element.style.borderRadius = "50%";
	}
}

function paintFrame(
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
		backgroundColor: image.background.color,
		textRendering: "geometricPrecision",
	});
}

export class Artwork {
	readonly frame = document.createElement("div");
	#elements = new Map<string, HTMLElement>();
	#image: DesignImage | undefined;

	paint(image: DesignImage, height: number, sources: Sources): void {
		if (image !== this.#image) {
			this.#image = image;
			this.#elements.clear();
			this.frame.replaceChildren();
		}
		const { transform } = this.frame.style;
		paintFrame(this.frame, image, height);
		this.frame.style.transform = transform;
		const elements = new Map<string, HTMLElement>();
		image.layers.forEach((layer, index) => {
			const element = reuse(this.#elements.get(layer.id), layer);
			elements.set(layer.id, element);
			if (this.frame.children[index] !== element)
				this.frame.insertBefore(element, this.frame.children[index] ?? null);
			paintLayer(element, layer, sources);
		});
		while (this.frame.children.length > image.layers.length)
			this.frame.lastElementChild?.remove();
		this.#elements = elements;
	}

	elementOf(layer: Layer): HTMLElement | undefined {
		return this.#elements.get(layer.id);
	}
}

export async function drawImage(
	image: DesignImage,
	size: Size,
	sources: Sources,
): Promise<HTMLCanvasElement> {
	const height = canvasHeight(size);
	const artwork = new Artwork();
	artwork.paint(image, height, sources);
	const markup = new XMLSerializer().serializeToString(artwork.frame);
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
