import { loadedCss } from "./font-css.js";
import type {
	BoxLayer,
	DesignImage,
	ImageLayer,
	Layer,
	LeafLayer,
	LineLayer,
	RiveLayer,
	Gradient,
	GroupChildPosition,
	TextLayer,
} from "./api.js";
import { type Box, hex, lineOf, toCss, toCssWithin } from "./gradient-line.js";
import {
	type Group,
	isGroup,
	leafWidths,
	leavesOf,
	type Placed,
	placeGroup,
	takesRoom,
} from "./group.js";
import { iconKey, iconUrl } from "./icon-source.js";
import { strokeOf } from "./line-stroke.js";
import type { Size } from "./platforms.js";
import { drawRiveFrame, riveBytes } from "./rive-draw.js";
import { splitText, type TextPiece } from "./text-parts.js";

export const canvasWidth = 1080;
export const canvasHeight = ({ width, height }: Size) =>
	(canvasWidth * height) / width;

export const rotationOf = (layer: Layer) =>
	layer.kind === "gradient" || layer.kind === "line" || layer.kind === "group"
		? 0
		: layer.rotation;

export type Sources = Map<string, string>;

function createLayer({ id, kind }: LeafLayer, still?: string): HTMLElement {
	const element = document.createElement(
		still
			? "img"
			: {
					text: "p",
					image: "div",
					gradient: "div",
					rive: "canvas",
					line: "div",
					box: "div",
					icon: "div",
				}[kind],
	);
	element.dataset.layer = id;
	element.dataset.kind = still ? "still" : kind;
	if (still) element.setAttribute("src", still);
	else if (kind === "image" || kind === "icon")
		element.append(document.createElement("img"));
	return element;
}

const reuse = (
	element: HTMLElement | null | undefined,
	layer: LeafLayer,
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

type Run = { fill: Gradient; words: HTMLElement[]; wholeLayer?: boolean };

const room = 0.15;

function loosen(element: HTMLElement, layer: TextLayer): void {
	const spacing = layer.letterSpacing ?? 0;
	if (spacing >= 0) return;
	const space = `${-spacing / 100}em`;
	element.style.paddingInlineEnd = space;
	element.style.marginInlineEnd = `-${space}`;
	element.style.boxDecorationBreak = "clone";
}

function pad(element: HTMLElement, layer: TextLayer): void {
	const space = `${Math.max(room, -(layer.letterSpacing ?? 0) / 100)}em`;
	element.style.paddingInline = space;
	element.style.marginInline = `-${space}`;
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

function clip(element: HTMLElement): void {
	Object.assign(element.style, {
		backgroundClip: "text",
		color: "transparent",
	});
}

function sameFill(left: TextPiece, right: TextPiece): boolean {
	return (
		JSON.stringify(left.fill ?? null) === JSON.stringify(right.fill ?? null)
	);
}

function wordsOf(layer: TextLayer): {
	nodes: (Node | string)[];
	runs: Run[];
} {
	const nodes: (Node | string)[] = [];
	const runs: Run[] = [];
	const rest: HTMLElement[] = [];
	let previous: TextPiece | undefined;
	for (const piece of splitText(layer.text, layer.parts)) {
		const { fill, bold, italic, underline } = piece;
		const takesLayerFill = !fill && layer.fill !== undefined;
		if (
			bold === undefined &&
			!italic &&
			!underline &&
			!fill &&
			!takesLayerFill
		) {
			nodes.push(piece.text);
			previous = piece;
			continue;
		}
		const words = document.createElement("span");
		words.textContent = piece.text;
		paintMark(words, piece, layer);
		if (fill?.kind === "solid") words.style.color = fill.color;
		else if (fill) {
			clip(words);
			loosen(words, layer);
			if (previous && sameFill(previous, piece)) runs.at(-1)?.words.push(words);
			else runs.push({ fill, words: [words] });
		} else if (takesLayerFill) {
			clip(words);
			pad(words, layer);
			rest.push(words);
		}
		nodes.push(words);
		previous = piece;
	}
	if (layer.fill)
		runs.push({ fill: layer.fill, words: rest, wholeLayer: true });
	return { nodes, runs };
}

const graphemes = new Intl.Segmenter();

function splitAtLines(words: HTMLElement): HTMLElement[] {
	const node = words.firstChild;
	if (!node || words.getClientRects().length < 2) return [words];
	const text = node.textContent ?? "";
	const range = document.createRange();
	const cuts = [0];
	let top: number | undefined;
	for (const { segment, index } of graphemes.segment(text)) {
		range.setStart(node, index);
		range.setEnd(node, index + segment.length);
		const rect = range.getClientRects()[0];
		if (!rect) continue;
		if (top !== undefined && rect.top - top > rect.height / 2) cuts.push(index);
		top = rect.top;
	}
	if (cuts.length === 1) return [words];
	const lines = cuts.map((from, index) => {
		const line = words.cloneNode() as HTMLElement;
		line.textContent = text.slice(from, cuts[index + 1]);
		return line;
	});
	words.replaceWith(...lines);
	return lines;
}

const drawnRect = (words: HTMLElement) =>
	[...words.getClientRects()].find((rect) => rect.width > 0);

function spread(
	{ fill, wholeLayer }: Run,
	words: HTMLElement[],
	holder: HTMLElement,
): void {
	const held = holder.getBoundingClientRect();
	const { width, height } = getComputedStyle(holder);
	const size = {
		width: Number.parseFloat(width),
		height: Number.parseFloat(height),
	};
	const scale = size.width > 0 ? held.width / size.width : 0;
	const lines = words.flatMap((line) => {
		const rect = drawnRect(line);
		return rect && scale > 0 ? [{ line, rect }] : [];
	});
	if (!lines.length) {
		const square: Box = { width: 100, height: 100 };
		for (const line of words) line.style.backgroundImage = toCss(fill, square);
		return;
	}
	const left = wholeLayer
		? held.left
		: Math.min(...lines.map(({ rect }) => rect.left));
	const top = wholeLayer
		? held.top
		: Math.min(...lines.map(({ rect }) => rect.top));
	const box = wholeLayer
		? size
		: {
				width:
					(Math.max(...lines.map(({ rect }) => rect.right)) - left) / scale,
				height:
					(Math.max(...lines.map(({ rect }) => rect.bottom)) - top) / scale,
			};
	for (const { line, rect } of lines)
		line.style.backgroundImage = toCssWithin(fill, box, {
			x: (rect.left - left) / scale,
			y: (rect.top - top) / scale,
			width: rect.width / scale,
			height: rect.height / scale,
		});
}

function paintRuns(
	element: HTMLElement,
	holder: HTMLElement,
	runs: Run[],
): void {
	if (!runs.length) return;
	const turned = [element, holder].map(({ style }) => ({
		style,
		transform: style.transform,
	}));
	for (const { style } of turned) style.transform = "";
	const split = runs.map((run) => ({
		run,
		words: run.words.flatMap(splitAtLines),
	}));
	for (const { run, words } of split) spread(run, words, holder);
	for (const { style, transform } of turned.reverse())
		style.transform = transform;
}

function sizeText(
	element: HTMLElement,
	size: number,
	lineHeight: number,
): void {
	element.style.fontSize = `${size}px`;
	element.style.minHeight = `${size * lineHeight}px`;
}

function fitText(element: HTMLElement, layer: TextLayer): void {
	const { size, lineHeight, maxHeight, minSize = size / 2 } = layer;
	if (maxHeight === undefined) return;
	const overflows = (tried: number) => {
		sizeText(element, tried, lineHeight);
		return Number.parseFloat(getComputedStyle(element).height) > maxHeight;
	};
	if (!overflows(size)) return;
	let low = Math.min(minSize, size);
	let high = size;
	while (high - low > 0.1) {
		const middle = (low + high) / 2;
		if (overflows(middle)) high = middle;
		else low = middle;
	}
	sizeText(element, low, lineHeight);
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
	const { nodes, runs } = wordsOf(layer);
	if (layer.fade) {
		const text = document.createElement("span");
		text.append(...nodes);
		text.style.display = "block";
		text.style.transform = element.style.transform;
		element.style.transform = "";
		element.style.isolation = "isolate";
		element.replaceChildren(fadeBehind(layer, layer.fade, height), text);
		holder = text;
	} else element.replaceChildren(...nodes);
	holders.set(element, holder);
	if (previous !== holder) previous.removeAttribute("contenteditable");
	Object.assign(element.style, {
		fontFamily: `${JSON.stringify(layer.font)}, sans-serif`,
		fontWeight: String(layer.weight),
		lineHeight: String(layer.lineHeight),
		color: layer.color,
		textAlign: layer.align,
		whiteSpace: "pre-wrap",
		overflowWrap: "break-word",
		textTransform: layer.uppercase ? "uppercase" : "",
	});
	sizeText(element, layer.size, layer.lineHeight);
	if (layer.letterSpacing)
		element.style.letterSpacing = `${layer.letterSpacing}%`;
	fitText(element, layer);
	paintRuns(element, holder, runs);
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

function paintEffects(
	element: HTMLElement,
	{ opacity, shadow }: ImageLayer | BoxLayer,
	blur = 0,
): void {
	const filters = blur ? [`blur(${blur}px)`] : [];
	if (shadow)
		filters.push(
			`drop-shadow(${shadow.x}px ${shadow.y}px ${shadow.blur / 2}px ${hex(shadow.color, shadow.opacity)})`,
		);
	element.style.filter = filters.join(" ");
	element.style.opacity = String(opacity ?? "");
}

function cornersOf({ radius, radii }: ImageLayer | BoxLayer): string {
	const corners = radii ?? (radius ? [radius] : []);
	return corners.map((corner) => `${corner}px`).join(" ");
}

function roundPicture(
	picture: HTMLImageElement,
	layer: ImageLayer,
	box: { width: number; height: number | undefined },
): void {
	const { fit, focusX = 50, focusY = 50 } = layer;
	const corners = cornersOf(layer);
	const round = () => {
		const { naturalWidth, naturalHeight } = picture;
		let spareX = 0;
		let spareY = 0;
		if (fit === "contain" && box.height && naturalWidth && naturalHeight) {
			const scale = Math.min(
				box.width / naturalWidth,
				box.height / naturalHeight,
			);
			spareX = box.width - naturalWidth * scale;
			spareY = box.height - naturalHeight * scale;
		}
		const left = (spareX * focusX) / 100;
		const top = (spareY * focusY) / 100;
		picture.style.clipPath = `inset(${top}px ${spareX - left}px ${spareY - top}px ${left}px round ${corners})`;
	};
	picture.onload = corners ? round : null;
	if (corners) round();
	else picture.style.clipPath = "";
}

function paintImage(
	element: HTMLElement,
	layer: ImageLayer,
	source: string,
	frameHeight: number,
	shiftY: string,
): void {
	const picture = element.firstElementChild as HTMLImageElement;
	setSource(picture, source);
	element.style.height = layer.height ? `${layer.height}px` : "auto";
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
	const height = layer.fullHeight ? frameHeight : layer.height;
	Object.assign(picture.style, {
		display: "block",
		width: "100%",
		height: height ? "100%" : "auto",
		objectFit: layer.fit ?? "cover",
		objectPosition: `${layer.focusX ?? 50}% ${layer.focusY ?? 50}%`,
		maxWidth: "none",
	});
	roundPicture(picture, layer, {
		width: layer.fullWidth ? canvasWidth : layer.width,
		height,
	});
	paintEffects(element, layer, layer.blur);
}

function paintIcon(
	element: HTMLElement,
	layer: Extract<Layer, { kind: "icon" }>,
	markup: string | undefined,
): void {
	const picture = element.firstElementChild as HTMLImageElement;
	const strokeWidth = layer.source === "lucide" ? layer.strokeWidth : undefined;
	if (markup) setSource(picture, iconUrl(markup, layer.color, strokeWidth));
	Object.assign(picture.style, {
		display: "block",
		width: "100%",
		height: "auto",
		maxWidth: "none",
	});
}

function paintBox(element: HTMLElement, layer: BoxLayer): void {
	const { fill, stroke } = layer;
	Object.assign(element.style, {
		height: `${layer.height}px`,
		borderRadius: cornersOf(layer) || "0px",
		border: stroke ? `${stroke.width}px solid ${stroke.color}` : "",
		backgroundColor: fill?.kind === "solid" ? fill.color : "",
		backgroundImage: fill && fill.kind !== "solid" ? toCss(fill, layer) : "",
		backgroundOrigin: "border-box",
	});
	paintEffects(element, layer);
}

function paintLayer(
	element: HTMLElement,
	layer: LeafLayer,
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
			paintImage(
				element,
				layer,
				sources.get(layer.imageId) ?? "",
				height,
				shiftY,
			);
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
			break;
		case "box":
			paintBox(element, layer);
			break;
		case "icon":
			paintIcon(element, layer, sources.get(iconKey(layer)));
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

	readonly boxes = new Map<string, Placed>();
	drawn: LeafLayer[] = [];
	onPlace: () => void = () => {};
	#sizes = new ResizeObserver(() => {
		this.#place();
		this.onPlace();
	});

	constructor() {
		this.frame.addEventListener("load", () => this.#place(), true);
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
		const layers = drawnLayers(image);
		this.drawn = layers;
		this.#sizes.disconnect();
		layers.forEach((layer, index) => {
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
		while (this.frame.children.length > layers.length)
			this.frame.lastElementChild?.remove();
		this.#elements = elements;
		this.#place();
		for (const group of image.layers.filter(isGroup))
			for (const child of leavesOf(group.children)) {
				const element = elements.get(child.id);
				if (element) this.#sizes.observe(element);
			}
	}

	#place(): void {
		this.boxes.clear();
		for (const group of this.#image?.layers.filter(isGroup) ?? []) {
			placeGroup(
				group,
				group,
				(id) => {
					const element = this.#elements.get(id);
					if (!element) return 0;
					return Number.parseFloat(getComputedStyle(element).height) || 0;
				},
				this.boxes,
			);
			for (const child of leavesOf(group.children)) {
				const element = this.#elements.get(child.id);
				const box = this.boxes.get(child.id);
				if (!element || !box) continue;
				element.style.left = `${box.x}px`;
				element.style.top = `${box.y}px`;
				element.style.visibility = box.shown ? "" : "hidden";
				const fade = child.kind === "text" && child.fade;
				const backdrop = element.firstElementChild;
				if (fade && backdrop instanceof HTMLElement)
					backdrop.style.left = `${-box.x}px`;
			}
		}
	}

	async loaded(): Promise<void> {
		await Promise.all(
			[...this.frame.querySelectorAll("img")].map((picture) =>
				picture.decode().catch(() => {}),
			),
		);
	}

	elementOf(layer: { id: string }): HTMLElement | undefined {
		return this.#elements.get(layer.id);
	}
}

function drawnLayers({ layers }: DesignImage): LeafLayer[] {
	return layers.flatMap((layer): LeafLayer[] => {
		if (!isGroup(layer)) return [layer];
		return leafWidths(layer, layer.width).map(([child, width]) => ({
			...child,
			x: layer.x,
			y: layer.y,
			width,
			...(takesRoom(layer) && !child.hidden ? {} : { hidden: true }),
		}));
	});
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

function offscreen(): { artwork: Artwork; host: HTMLElement } {
	const artwork = new Artwork();
	const host = document.createElement("div");
	host.style.position = "fixed";
	host.style.left = "0";
	host.style.top = "0";
	host.style.opacity = "0";
	host.style.pointerEvents = "none";
	host.append(artwork.frame);
	document.body.append(host);
	return { artwork, host };
}

export async function flattened(
	image: DesignImage,
	layoutHeight: number,
	sources: Sources,
): Promise<DesignImage & { layers: LeafLayer[] }> {
	if (!image.layers.some(isGroup))
		return { ...image, layers: image.layers as LeafLayer[] };
	const { artwork, host } = offscreen();
	artwork.paint(image, layoutHeight, sources);
	await artwork.loaded();
	artwork.paint(image, layoutHeight, sources);
	const layers = drawnLayers(image).flatMap((layer): LeafLayer[] => {
		const box = artwork.boxes.get(layer.id);
		if (!box) return [layer];
		return box.shown ? [{ ...layer, x: box.x, y: box.y }] : [];
	});
	host.remove();
	return { ...image, layers };
}

const rounded = (value: number) => Math.round(value * 100) / 100;

function childPositions(
	image: DesignImage,
	boxes: ReadonlyMap<string, Placed>,
) {
	const within = (group: Group): GroupChildPosition[] =>
		group.children.flatMap((child) => {
			const box = boxes.get(child.id);
			const inner = isGroup(child) ? within(child) : [];
			if (!box?.shown) return inner;
			const { x, y, width, height } = box;
			return [
				{
					id: child.id,
					groupId: group.id,
					x: rounded(x),
					y: rounded(y),
					width: rounded(width),
					height: rounded(height),
				},
				...inner,
			];
		});
	return image.layers.filter(isGroup).flatMap(within);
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
	layers: LeafLayer[],
	layoutHeight: number,
	size: { width: number; height: number },
	sources: Sources,
	showBackground: boolean,
): Promise<HTMLCanvasElement> {
	const { artwork, host } = offscreen();
	const drawn = { ...image, layers };
	artwork.paint(drawn, layoutHeight, sources);
	await artwork.loaded();
	artwork.paint(drawn, layoutHeight, sources);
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
	placed?: GroupChildPosition[],
): Promise<HTMLCanvasElement> {
	const height = canvasHeight(size);
	const frames = new Map(stills);
	for (const layer of drawnLayers(image)) {
		if (layer.kind !== "rive" || frames.has(layer.id)) continue;
		const still = await stillAt(layer, sources);
		if (still) frames.set(layer.id, still);
	}
	const { artwork, host } = offscreen();
	artwork.paint(image, height, sources, frames);
	await artwork.loaded();
	artwork.paint(image, height, sources, frames);
	placed?.push(...childPositions(image, artwork.boxes));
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
