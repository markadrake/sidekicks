import type { DesignImage, Layer, TextLayer } from "./api.js";
import { hex, toCss } from "./gradient-line.js";
import type { Size } from "./platforms.js";
import { splitText } from "./text-parts.js";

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

export const topOf = (layer: Layer, height: number) =>
	layer.kind === "text" && layer.growUp ? layer.y - height : layer.y;

const bleed = 10;

function fadeBehind(
	layer: TextLayer,
	{ color, extra }: NonNullable<TextLayer["fade"]>,
	height: number,
): HTMLElement {
	const reachesBottom = layer.growUp && !layer.lockCenterY;
	const left = layer.lockCenterX ? (canvasWidth - layer.width) / 2 : layer.x;
	const clear = hex(color, 0);
	const element = document.createElement("span");
	Object.assign(element.style, {
		position: "absolute",
		zIndex: "-1",
		left: `${-left}px`,
		width: `${canvasWidth}px`,
		top: `${-extra}px`,
		bottom: `${reachesBottom ? layer.y - height - bleed : -extra}px`,
		backgroundImage: `linear-gradient(${clear}, ${color} ${extra}px, ${
			reachesBottom ? color : `${color} calc(100% - ${extra}px), ${clear}`
		})`,
		pointerEvents: "none",
	});
	return element;
}

function wordsOf(layer: TextLayer): (Node | string)[] {
	return splitText(layer.text, layer.parts).map(({ text, fill }) => {
		if (!fill) return text;
		const words = document.createElement("span");
		words.textContent = text;
		if (fill.kind === "solid") words.style.color = fill.color;
		else
			Object.assign(words.style, {
				backgroundImage: toCss(fill, { width: 100, height: 100 }),
				backgroundClip: "text",
				color: "transparent",
			});
		return words;
	});
}

function paintText(
	element: HTMLElement,
	layer: TextLayer,
	height: number,
): void {
	if (layer.fade) {
		const text = document.createElement("span");
		text.append(...wordsOf(layer));
		text.style.display = "block";
		text.style.transform = element.style.transform;
		element.style.transform = "";
		element.style.isolation = "isolate";
		element.replaceChildren(fadeBehind(layer, layer.fade, height), text);
	} else element.replaceChildren(...wordsOf(layer));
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
	height: number,
): void {
	element.removeAttribute("style");
	const shiftY = layer.lockCenterY
		? "-50%"
		: layer.kind === "text" && layer.growUp
			? "-100%"
			: "0";
	Object.assign(element.style, {
		position: "absolute",
		left: layer.lockCenterX ? "50%" : `${layer.x}px`,
		top: layer.lockCenterY ? "50%" : `${layer.y}px`,
		translate: `${layer.lockCenterX ? "-50%" : "0"} ${shiftY}`,
		boxSizing: "border-box",
		width: `${layer.width}px`,
		margin: "0",
		transform: `rotate(${rotationOf(layer)}deg)`,
	});
	switch (layer.kind) {
		case "text":
			paintText(element, layer, height);
			break;
		case "image":
			setSource(element, sources.get(layer.imageId) ?? "");
			Object.assign(element.style, {
				height: layer.height ? `${layer.height}px` : "auto",
				objectFit: layer.fit ?? "cover",
				objectPosition: `${layer.focusX ?? 50}% ${layer.focusY ?? 50}%`,
				maxWidth: "none",
			});
			if (layer.fullWidth)
				Object.assign(element.style, {
					left: "0",
					width: "100%",
					translate: `0 ${shiftY}`,
				});
			if (layer.fullHeight)
				Object.assign(element.style, {
					top: "0",
					height: "100%",
					translate: element.style.translate.replace(/ .*/, ""),
				});
			element.style.filter = layer.blur ? `blur(${layer.blur}px)` : "";
			break;
		case "gradient":
			element.style.height = `${layer.height}px`;
			element.style.backgroundImage = toCss(layer.gradient, layer);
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
			paintLayer(element, layer, sources, height);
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
