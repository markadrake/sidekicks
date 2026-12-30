import type {
	AnyLayer,
	Border,
	DesignImage,
	Fill,
	Gradient,
	TextLayer,
} from "./api.js";
import { patternSource } from "./pattern.js";
import type { Size } from "./platforms.js";

export const canvasWidth = 1080;
export const canvasHeight = ({ width, height }: Size) =>
	(canvasWidth * height) / width;

export type Sources = Map<string, string>;

function createLayer({ id, kind }: AnyLayer): HTMLElement {
	const tags = {
		text: "p",
		image: "img",
		shape: "div",
		pattern: "img",
		group: "div",
	};
	const element = document.createElement(tags[kind]);
	element.dataset.layer = id;
	element.dataset.kind = kind;
	return element;
}

const reuse = (element: HTMLElement | null | undefined, layer: AnyLayer) =>
	element?.dataset.kind === layer.kind ? element : createLayer(layer);

type ElementFor = (layer: AnyLayer) => HTMLElement;

function paintLayers(
	parent: HTMLElement,
	layers: AnyLayer[],
	sources: Sources,
	elementFor: ElementFor,
): void {
	layers.forEach((layer, index) => {
		const element = elementFor(layer);
		if (parent.children[index] !== element)
			parent.insertBefore(element, parent.children[index] ?? null);
		paintLayer(element, layer, sources, elementFor);
	});
	while (parent.children.length > layers.length)
		parent.lastElementChild?.remove();
}

const hex = (color: string, opacity: number) =>
	`${color}${Math.round(opacity * 255)
		.toString(16)
		.padStart(2, "0")}`;

function toCss(gradient: Gradient): string {
	const stops = [...gradient.stops]
		.sort((a, b) => a.position - b.position)
		.map(
			({ color, opacity, position }) => `${hex(color, opacity)} ${position}%`,
		)
		.join(", ");
	if (gradient.kind === "linear")
		return `linear-gradient(${gradient.angle}deg, ${stops})`;
	const { x, y, width, height } = gradient;
	return `radial-gradient(${width / 2}% ${height / 2}% at ${x}% ${y}%, ${stops})`;
}

export function fillCss(fill: Fill): string {
	if (fill.kind !== "solid") return toCss(fill);
	const color = hex(fill.color, fill.opacity);
	return `linear-gradient(${color}, ${color})`;
}

const borderCss = (border: Border | undefined) =>
	border ? `${border.width}px solid ${border.color}` : "";

function paintSurface(
	element: HTMLElement,
	{
		fill,
		cornerRadius,
		border,
	}: { fill?: Fill; cornerRadius?: number; border?: Border },
): void {
	Object.assign(element.style, {
		backgroundImage: fill ? fillCss(fill) : "",
		backgroundOrigin: "border-box",
		borderRadius: `${cornerRadius ?? 0}px`,
		border: borderCss(border),
	});
}

type Highlight = NonNullable<TextLayer["highlights"]>[number];

function highlighted(text: string, highlights: Highlight[]): Node[] {
	const ranges: { start: number; end: number; fill: Fill }[] = [];
	for (const { text: phrase, fill } of highlights) {
		let start = phrase ? text.indexOf(phrase) : -1;
		while (start >= 0) {
			const end = start + phrase.length;
			if (!ranges.some((range) => start < range.end && end > range.start))
				ranges.push({ start, end, fill });
			start = text.indexOf(phrase, end);
		}
	}
	const nodes: Node[] = [];
	let done = 0;
	for (const { start, end, fill } of ranges.sort((a, b) => a.start - b.start)) {
		const span = document.createElement("span");
		span.textContent = text.slice(start, end);
		span.style.pointerEvents = "none";
		if (fill.kind === "solid") span.style.color = hex(fill.color, fill.opacity);
		else
			Object.assign(span.style, {
				backgroundImage: fillCss(fill),
				backgroundClip: "text",
				webkitBackgroundClip: "text",
				color: "transparent",
			});
		nodes.push(document.createTextNode(text.slice(done, start)), span);
		done = end;
	}
	nodes.push(document.createTextNode(text.slice(done)));
	return nodes;
}

function paintText(element: HTMLElement, layer: TextLayer): void {
	const { box } = layer;
	element.replaceChildren(...highlighted(layer.text, layer.highlights ?? []));
	const inset = box ? box.padding + (box.border?.width ?? 0) : 0;
	Object.assign(element.style, {
		fontFamily: `${JSON.stringify(layer.font)}, sans-serif`,
		fontSize: `${layer.size}px`,
		fontWeight: String(layer.weight),
		lineHeight: String(layer.lineHeight),
		minHeight: `${layer.size * layer.lineHeight + 2 * inset}px`,
		color: layer.color,
		textAlign: layer.align,
		whiteSpace: "pre-wrap",
		overflowWrap: "break-word",
		padding: `${box?.padding ?? 0}px`,
	});
	if (box) paintSurface(element, box);
}

function setSource(element: HTMLElement, source: string): void {
	if ((element.getAttribute("src") ?? "") !== source)
		element.setAttribute("src", source);
}

export function paintLayer(
	element: HTMLElement,
	layer: AnyLayer,
	sources: Sources,
	elementFor: ElementFor = (child) =>
		reuse(
			element.querySelector<HTMLElement>(
				`[data-layer="${CSS.escape(child.id)}"]`,
			),
			child,
		),
): void {
	const inFlow = element.parentElement?.dataset.kind === "group";
	element.removeAttribute("style");
	Object.assign(element.style, {
		position: inFlow ? "relative" : "absolute",
		left: inFlow ? "" : `${layer.x}px`,
		top: inFlow ? "" : `${layer.y}px`,
		flex: inFlow ? "none" : "",
		boxSizing: "border-box",
		width: `${layer.width}px`,
		margin: "0",
		transform: `rotate(${layer.rotation}deg)`,
	});
	switch (layer.kind) {
		case "text":
			paintText(element, layer);
			break;
		case "image":
			setSource(element, sources.get(layer.imageId) ?? "");
			paintSurface(element, {
				cornerRadius: layer.cornerRadius,
				border: layer.border,
			});
			Object.assign(element.style, {
				height: layer.height === undefined ? "auto" : `${layer.height}px`,
				objectFit: "cover",
				objectPosition: `${layer.focusX ?? 50}% ${layer.focusY ?? 50}%`,
				filter: layer.blur ? `blur(${layer.blur}px)` : "",
			});
			break;
		case "shape":
			paintSurface(element, layer);
			element.style.height = `${layer.height}px`;
			if (layer.shape === "ellipse") element.style.borderRadius = "50%";
			break;
		case "pattern":
			setSource(element, patternSource(layer));
			element.style.height = `${layer.height}px`;
			break;
		case "group":
			paintSurface(element, layer);
			Object.assign(element.style, {
				display: "flex",
				flexDirection: layer.direction,
				gap: `${layer.gap}px`,
				padding: `${layer.padding}px`,
				alignItems: {
					start: "flex-start",
					center: "center",
					end: "flex-end",
				}[layer.align],
			});
			paintLayers(element, layer.children, sources, elementFor);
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
		backgroundImage: (image.gradients ?? []).map(toCss).reverse().join(", "),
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
		paintLayers(this.frame, image.layers, sources, (layer) => {
			const element = reuse(this.#elements.get(layer.id), layer);
			elements.set(layer.id, element);
			return element;
		});
		this.#elements = elements;
	}

	elementOf(layer: AnyLayer): HTMLElement | undefined {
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
