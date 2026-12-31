import { loadedCss } from "./font-css.js";
import type {
	DesignImage,
	Layer,
	LineLayer,
	RiveLayer,
	TextLayer,
} from "./api.js";
import { hex, lineOf, toCss } from "./gradient-line.js";
import { strokeOf } from "./line-stroke.js";
import type { Size } from "./platforms.js";
import { drawRiveFrame, riveBytes } from "./rive-draw.js";
import { splitText, type TextPiece } from "./text-parts.js";

export const canvasWidth = 1080;
export const canvasHeight = ({ width, height }: Size) =>
	(canvasWidth * height) / width;

export const rotationOf = (layer: Layer) =>
	layer.kind === "gradient" || layer.kind === "line" ? 0 : layer.rotation;

export type Sources = Map<string, string>;

function createLayer({ id, kind }: Layer, still?: string): HTMLElement {
	const element = document.createElement(
		still
			? "img"
			: {
					text: "p",
					image: "img",
					gradient: "div",
					rive: "canvas",
					line: "div",
				}[kind],
	);
	element.dataset.layer = id;
	element.dataset.kind = still ? "still" : kind;
	if (still) element.setAttribute("src", still);
	return element;
}

const reuse = (
	element: HTMLElement | null | undefined,
	layer: Layer,
	still?: string,
) =>
	element?.dataset.kind === (still ? "still" : layer.kind)
		? element
		: createLayer(layer, still);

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

type Caret = { anchor: number; focus: number };

export function caretAfter(before: string, after: string): number {
	const shorter = Math.min(before.length, after.length);
	let from = 0;
	while (from < shorter && before[from] === after[from]) from++;
	let same = 0;
	while (
		same < shorter - from &&
		before[before.length - 1 - same] === after[after.length - 1 - same]
	)
		same++;
	return after.length - same;
}

const holders = new WeakMap<HTMLElement, HTMLElement>();

export function textHolder(element: HTMLElement): HTMLElement {
	return holders.get(element) ?? element;
}

export function textOf(root: Node): string {
	let text = "";
	const walk = (node: Node): void => {
		if (node.nodeType === Node.TEXT_NODE) text += node.textContent ?? "";
		else node.childNodes.forEach(walk);
	};
	walk(root);
	return text.replaceAll("\u00a0", " ");
}

function held(holder: Node, node: Node | null): node is Node {
	return node !== null && (node === holder || holder.contains(node));
}

function offsetIn(root: Node, target: Node, offset: number): number {
	let count = 0;
	const visit = (node: Node): boolean => {
		if (node === target) {
			if (node.nodeType === Node.TEXT_NODE)
				count += Math.min(offset, node.textContent?.length ?? 0);
			else
				for (const child of [...node.childNodes].slice(0, offset))
					count += textOf(child).length;
			return true;
		}
		if (node.nodeType === Node.TEXT_NODE) {
			count += node.textContent?.length ?? 0;
			return false;
		}
		for (const child of node.childNodes) if (visit(child)) return true;
		return false;
	};
	visit(root);
	return count;
}

function ownedSelection(node: Node): Selection | null {
	const root = node.getRootNode();
	if (!(root instanceof ShadowRoot)) return null;
	const owner = root as ShadowRoot & { getSelection?(): Selection | null };
	return owner.getSelection?.() ?? null;
}

function selectionOf(holder: HTMLElement): Selection | null {
	const owned = ownedSelection(holder);
	if (owned && held(holder, owned.anchorNode)) return owned;
	return document.getSelection();
}

export function readCaret(holder: HTMLElement): Caret | undefined {
	const selection = selectionOf(holder);
	if (!selection || !held(holder, selection.anchorNode)) return;
	if (!held(holder, selection.focusNode)) return;
	return {
		anchor: offsetIn(holder, selection.anchorNode, selection.anchorOffset),
		focus: offsetIn(holder, selection.focusNode, selection.focusOffset),
	};
}

export type WordBox = {
	left: number;
	top: number;
	width: number;
	height: number;
};

export function selectionRect(holder: HTMLElement): WordBox | undefined {
	const selection = selectionOf(holder);
	if (!selection || selection.isCollapsed || selection.rangeCount === 0) return;
	if (!held(holder, selection.anchorNode)) return;
	if (!held(holder, selection.focusNode)) return;
	const line = [...selection.getRangeAt(0).getClientRects()].find(
		(rect) => rect.width > 0 || rect.height > 0,
	);
	if (!line) return;
	return {
		left: line.left,
		top: line.top,
		width: line.width,
		height: line.height,
	};
}

function pointAt(
	root: HTMLElement,
	index: number,
): { node: Node; offset: number } {
	const rest = { index };
	const visit = (node: Node): { node: Node; offset: number } | undefined => {
		if (node.nodeType === Node.TEXT_NODE) {
			const length = node.textContent?.length ?? 0;
			if (rest.index <= length) return { node, offset: rest.index };
			rest.index -= length;
			return;
		}
		for (const child of node.childNodes) {
			const found = visit(child);
			if (found) return found;
		}
		return;
	};
	return visit(root) ?? { node: root, offset: root.childNodes.length };
}

const endsBreak = (
	point: { node: Node; offset: number },
	holder: HTMLElement,
) =>
	offsetIn(holder, point.node, point.offset) === textOf(holder).length &&
	textOf(holder).endsWith("\n") &&
	holder.lastChild?.nodeName === "BR";

function place(
	holder: HTMLElement,
	point: { node: Node; offset: number },
): { node: Node; offset: number } {
	return endsBreak(point, holder)
		? { node: holder, offset: holder.childNodes.length }
		: point;
}

export function writeCaret(holder: HTMLElement, caret: Caret): void {
	if (textOf(holder).endsWith("\n") && holder.lastChild?.nodeName !== "BR")
		holder.append(document.createElement("br"));
	const anchor = place(holder, pointAt(holder, caret.anchor));
	const focus = place(holder, pointAt(holder, caret.focus));
	holder.focus({ preventScroll: true });
	for (const selection of [document.getSelection(), ownedSelection(holder)])
		selection?.setBaseAndExtent(
			anchor.node,
			anchor.offset,
			focus.node,
			focus.offset,
		);
}

const sharedFills = new Set<HTMLElement>();

function loosen(element: HTMLElement, layer: TextLayer): void {
	const spacing = layer.letterSpacing ?? 0;
	if (spacing >= 0) return;
	const room = `${-spacing / 100}em`;
	element.style.paddingInlineEnd = room;
	element.style.marginInlineEnd = `-${room}`;
	element.style.boxDecorationBreak = "clone";
}

function lineColor(fill: TextPiece["fill"], layer: TextLayer): string {
	if (!fill || fill.kind === "solid") return fill?.color ?? layer.color;
	return (
		[...fill.stops].sort((left, right) => left.position - right.position)[0]
			?.color ?? layer.color
	);
}

function paintMark(
	element: HTMLElement,
	piece: TextPiece,
	layer: TextLayer,
): void {
	if (piece.bold === true) element.style.fontWeight = "700";
	else if (piece.bold === false) element.style.fontWeight = "400";
	if (piece.italic) element.style.fontStyle = "italic";
	if (!piece.underline) return;
	element.style.textDecorationLine = "underline";
	element.style.textDecorationColor = lineColor(piece.fill, layer);
}

function paintFill(
	element: HTMLElement,
	fill: NonNullable<TextPiece["fill"]>,
	layer: TextLayer,
): void {
	if (fill.kind === "solid") {
		element.style.color = fill.color;
		return;
	}
	Object.assign(element.style, {
		backgroundImage: toCss(fill, { width: 100, height: 100 }),
		backgroundClip: "text",
		color: "transparent",
	});
	loosen(element, layer);
}

function nodeOf(piece: TextPiece, layer: TextLayer): Node | string {
	if (
		piece.bold === undefined &&
		!piece.italic &&
		!piece.underline &&
		!piece.fill
	)
		return piece.text;
	const words = document.createElement("span");
	words.textContent = piece.text;
	paintMark(words, piece, layer);
	if (piece.fill) paintFill(words, piece.fill, layer);
	return words;
}

function sameFill(left: TextPiece, right: TextPiece): boolean {
	return (
		JSON.stringify(left.fill ?? null) === JSON.stringify(right.fill ?? null)
	);
}

function grouped(pieces: TextPiece[], layer: TextLayer): HTMLElement {
	const fill = pieces[0]?.fill;
	const outer = document.createElement("span");
	for (const piece of pieces) {
		const inner = document.createElement("span");
		inner.textContent = piece.text;
		paintMark(inner, piece, layer);
		if (fill?.kind === "solid") inner.style.color = fill.color;
		outer.append(inner);
	}
	if (fill && fill.kind !== "solid") {
		outer.style.backgroundImage = toCss(fill, { width: 100, height: 100 });
		for (const inner of outer.children)
			if (inner instanceof HTMLElement) loosen(inner, layer);
		sharedFills.add(outer);
	}
	return outer;
}

function wordsOf(layer: TextLayer): (Node | string)[] {
	const pieces = splitText(layer.text, layer.parts);
	const nodes: (Node | string)[] = [];
	for (let index = 0; index < pieces.length; ) {
		const piece = pieces[index];
		if (!piece) break;
		let next = index + 1;
		if (piece.fill)
			while (next < pieces.length) {
				const following = pieces[next];
				if (!following || !sameFill(piece, following)) break;
				next++;
			}
		const group = pieces.slice(index, next);
		nodes.push(group.length > 1 ? grouped(group, layer) : nodeOf(piece, layer));
		index = next;
	}
	return nodes;
}

function clip(element: HTMLElement, image: string): void {
	Object.assign(element.style, {
		backgroundImage: image,
		backgroundClip: "text",
		color: "transparent",
	});
}

function shareFill(outer: HTMLElement): void {
	const image = outer.style.backgroundImage;
	const kids = [...outer.children].filter(
		(node): node is HTMLElement => node instanceof HTMLElement,
	);
	outer.style.backgroundImage = "";
	if (!image || kids.length === 0) return;
	const width = outer.offsetWidth;
	const height = outer.offsetHeight;
	const box = outer.getBoundingClientRect();
	const scale = width > 0 && box.width > 0 ? box.width / width : 0;
	const wrapped =
		outer.getClientRects().length !== 1 ||
		kids.some((kid) => kid.getClientRects().length !== 1);
	if (wrapped || scale === 0 || height === 0) {
		for (const kid of kids) clip(kid, image);
		return;
	}
	for (const kid of kids) {
		const rect = kid.getBoundingClientRect();
		clip(kid, image);
		kid.style.backgroundRepeat = "no-repeat";
		kid.style.backgroundSize = `${width}px ${height}px`;
		const x = -(rect.left - box.left) / scale;
		const y = -(rect.top - box.top) / scale;
		kid.style.backgroundPosition = `${x}px ${y}px`;
	}
}

function settleFills(): void {
	for (const outer of sharedFills) shareFill(outer);
	sharedFills.clear();
}

function paintText(
	element: HTMLElement,
	layer: TextLayer,
	height: number,
	placed?: Caret,
): void {
	const previous = holders.get(element) ?? element;
	const shown = previous.isContentEditable ? textOf(previous) : undefined;
	const moved =
		shown !== undefined && shown !== layer.text
			? caretAfter(shown, layer.text)
			: undefined;
	const caret =
		placed ??
		(moved !== undefined
			? { anchor: moved, focus: moved }
			: shown !== undefined
				? readCaret(previous)
				: undefined);
	const editing = previous.isContentEditable || placed !== undefined;
	let holder = element;
	if (layer.fade) {
		const text = document.createElement("span");
		text.append(...wordsOf(layer));
		text.style.display = "block";
		text.style.transform = element.style.transform;
		element.style.transform = "";
		element.style.isolation = "isolate";
		element.replaceChildren(fadeBehind(layer, layer.fade, height), text);
		holder = text;
	} else element.replaceChildren(...wordsOf(layer));
	holders.set(element, holder);
	if (previous !== holder) previous.removeAttribute("contenteditable");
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
	if (layer.letterSpacing)
		element.style.letterSpacing = `${layer.letterSpacing}%`;
	settleFills();
	if (!editing) return;
	holder.contentEditable = "true";
	holder.spellcheck = false;
	holder.style.caretColor = layer.color;
	writeCaret(
		holder,
		caret ?? { anchor: layer.text.length, focus: layer.text.length },
	);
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
	caret?: Caret,
	still?: string,
): void {
	element.removeAttribute("style");
	const shiftY = layer.lockCenterY
		? "-50%"
		: layer.kind === "text" && layer.growUp
			? "-100%"
			: "0";
	Object.assign(element.style, {
		position: "absolute",
		visibility: layer.hidden ? "hidden" : "",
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
			paintText(element, layer, height, caret);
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
		case "rive":
			element.style.height = `${layer.height}px`;
			element.style.display = "block";
			if (still && element instanceof HTMLImageElement)
				setSource(element, still);
			break;
		case "gradient":
			element.style.height = `${layer.height}px`;
			element.style.backgroundImage = toCss(layer.gradient, layer);
			if (layer.gradient.kind === "radial") element.style.borderRadius = "50%";
			break;
		case "line":
			element.style.height = `${layer.height}px`;
			element.style.overflow = "visible";
			element.style.pointerEvents = "none";
			element.replaceChildren(strokeSvg(layer));
	}
}

const svgNs = "http://www.w3.org/2000/svg";

function strokeSvg(layer: LineLayer): SVGSVGElement {
	const svg = document.createElementNS(svgNs, "svg");
	svg.setAttribute("width", String(layer.width));
	svg.setAttribute("height", String(layer.height));
	svg.style.display = "block";
	svg.style.overflow = "visible";
	svg.style.pointerEvents = "none";
	svg.style.stroke = "none";
	const paint = strokePaint(svg, layer);
	for (const path of strokeOf(layer)) {
		const drawn = document.createElementNS(svgNs, "path");
		drawn.setAttribute("d", path.d);
		drawn.setAttribute("fill", paint);
		if (path.opacity !== 1) drawn.setAttribute("opacity", String(path.opacity));
		drawn.style.pointerEvents = "auto";
		svg.append(drawn);
	}
	return svg;
}

function strokePaint(svg: SVGSVGElement, layer: LineLayer): string {
	const { fill } = layer;
	if (fill.kind === "solid") return fill.color;
	const id = `line-${layer.id}`;
	const box = { width: layer.width, height: layer.height };
	const gradient =
		fill.kind === "linear"
			? document.createElementNS(svgNs, "linearGradient")
			: document.createElementNS(svgNs, "radialGradient");
	gradient.id = id;
	gradient.setAttribute("gradientUnits", "userSpaceOnUse");
	if (fill.kind === "linear") {
		const { start, end } = lineOf(fill, box);
		gradient.setAttribute("x1", String(start.x));
		gradient.setAttribute("y1", String(start.y));
		gradient.setAttribute("x2", String(end.x));
		gradient.setAttribute("y2", String(end.y));
	} else {
		const { centerX = 50, centerY = 50, reach = 100 } = fill;
		const cx = (box.width * centerX) / 100;
		const cy = (box.height * centerY) / 100;
		const rx = (box.width * reach) / 200;
		const ry = (box.height * reach) / 200;
		gradient.setAttribute("cx", String(cx));
		gradient.setAttribute("cy", String(cy));
		gradient.setAttribute("r", "1");
		gradient.setAttribute(
			"gradientTransform",
			`translate(${cx} ${cy}) scale(${rx} ${ry}) translate(${-cx} ${-cy})`,
		);
	}
	for (const stop of [...fill.stops].sort((a, b) => a.position - b.position)) {
		const node = document.createElementNS(svgNs, "stop");
		node.setAttribute("offset", String(stop.position / 100));
		node.setAttribute("stop-color", stop.color);
		node.setAttribute("stop-opacity", String(stop.opacity));
		gradient.append(node);
	}
	svg.append(gradient);
	return `url(#${id})`;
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
	#caret: (Caret & { id: string }) | undefined;

	placeCaret(id: string, anchor: number, focus: number): void {
		this.#caret = { id, anchor, focus };
	}

	paint(
		image: DesignImage,
		height: number,
		sources: Sources,
		stills?: ReadonlyMap<string, string>,
	): void {
		if (image !== this.#image) {
			this.#image = image;
			this.#elements.clear();
			this.frame.replaceChildren();
		}
		const caret = this.#caret;
		this.#caret = undefined;
		const { transform } = this.frame.style;
		paintFrame(this.frame, image, height);
		this.frame.style.transform = transform;
		const elements = new Map<string, HTMLElement>();
		image.layers.forEach((layer, index) => {
			const still = stills?.get(layer.id);
			const element = reuse(this.#elements.get(layer.id), layer, still);
			elements.set(layer.id, element);
			if (this.frame.children[index] !== element)
				this.frame.insertBefore(element, this.frame.children[index] ?? null);
			paintLayer(
				element,
				layer,
				sources,
				height,
				caret?.id === layer.id ? caret : undefined,
				still,
			);
		});
		while (this.frame.children.length > image.layers.length)
			this.frame.lastElementChild?.remove();
		this.#elements = elements;
	}

	elementOf(layer: Layer): HTMLElement | undefined {
		return this.#elements.get(layer.id);
	}
}

async function stillAt(layer: RiveLayer, sources: Sources): Promise<string> {
	const source = sources.get(layer.fileId);
	if (!source) return "";
	const canvas = document.createElement("canvas");
	await drawRiveFrame({
		fileId: layer.fileId,
		bytes: riveBytes(source),
		artboard: layer.artboard,
		animation: layer.animation,
		time: layer.time,
		canvas,
		width: layer.width,
		height: layer.height,
	});
	return canvas.toDataURL("image/png");
}

async function rasterize(
	frame: HTMLElement,
	width: number,
	height: number,
	layoutHeight: number,
	fontCss: string,
): Promise<HTMLCanvasElement> {
	const fonts = document.createElement("style");
	fonts.textContent = fontCss;
	const serializer = new XMLSerializer();
	const markup =
		serializer.serializeToString(fonts) + serializer.serializeToString(frame);
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${canvasWidth} ${layoutHeight}"><foreignObject width="${canvasWidth}" height="${layoutHeight}">${markup}</foreignObject></svg>`;
	const picture = new Image();
	picture.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
	await picture.decode();
	const canvas = document.createElement("canvas");
	canvas.width = width;
	canvas.height = height;
	const context = canvas.getContext("2d");
	if (!context) throw new Error("The image could not be created");
	context.drawImage(picture, 0, 0);
	return canvas;
}

export async function drawStill(
	image: DesignImage,
	layers: Layer[],
	layoutHeight: number,
	size: { width: number; height: number },
	sources: Sources,
	showBackground: boolean,
): Promise<HTMLCanvasElement> {
	const artwork = new Artwork();
	const host = document.createElement("div");
	host.style.position = "fixed";
	host.style.left = "0";
	host.style.top = "0";
	host.style.opacity = "0";
	host.style.pointerEvents = "none";
	host.append(artwork.frame);
	document.body.append(host);
	artwork.paint({ ...image, layers }, layoutHeight, sources);
	if (!showBackground) artwork.frame.style.backgroundColor = "transparent";
	const canvas = await rasterize(
		artwork.frame,
		size.width,
		size.height,
		layoutHeight,
		loadedCss({ ...image, layers }),
	);
	host.remove();
	return canvas;
}

export async function drawImage(
	image: DesignImage,
	size: Size,
	sources: Sources,
	stills?: ReadonlyMap<string, string>,
): Promise<HTMLCanvasElement> {
	const height = canvasHeight(size);
	const frames = new Map(stills);
	for (const layer of image.layers) {
		if (layer.kind !== "rive" || frames.has(layer.id)) continue;
		const still = await stillAt(layer, sources);
		if (still) frames.set(layer.id, still);
	}
	const artwork = new Artwork();
	const host = document.createElement("div");
	host.style.position = "fixed";
	host.style.left = "0";
	host.style.top = "0";
	host.style.opacity = "0";
	host.style.pointerEvents = "none";
	host.append(artwork.frame);
	document.body.append(host);
	artwork.paint(image, height, sources, frames);
	const canvas = await rasterize(
		artwork.frame,
		size.width,
		size.height,
		height,
		loadedCss(image),
	);
	host.remove();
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
