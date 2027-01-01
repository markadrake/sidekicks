import type {
	DesignImage,
	Gradient,
	GradientLayer,
	GradientStop,
	GroupLayer,
	Layer,
	LineLayer,
	RiveLayer,
	TextLayer,
} from "./api.js";
import { find, shadow } from "./element.js";
import {
	activeStop,
	addStop,
	gradientOn,
	pickStop,
	removeStop,
	toPosition,
} from "./gradient.js";
import { type End, lineOf, moveEnd, type Point } from "./gradient-line.js";
import { type Box, everyLayer } from "./group.js";
import {
	addCorner,
	controlOf,
	cornersOf,
	pickCorner,
	pickedCorner,
	placeLine,
	pointsOf,
} from "./line-stroke.js";
import {
	Artwork,
	canvasWidth,
	caretAfter,
	readCaret,
	rotationOf,
	selectionRect,
	type Sources,
	textHolder,
	textOf,
	topOf,
	writeCaret,
} from "./render.js";
import { RivePlayback } from "./rive-playback.js";
import { followEdit } from "./text-parts.js";

export type View = {
	image: DesignImage;
	height: number;
	scale: number;
	sources: Sources;
	selection: Set<string>;
};
type Bounds = { left: number; right: number; top: number; bottom: number };

const minimumSize = 10;

const browserEdits = new Set([
	"insertText",
	"insertCompositionText",
	"insertReplacementText",
	"deleteContentBackward",
	"deleteContentForward",
	"deleteContent",
	"deleteWordBackward",
	"deleteWordForward",
	"deleteSoftLineBackward",
	"deleteSoftLineForward",
	"deleteHardLineBackward",
	"deleteHardLineForward",
	"deleteByCut",
	"deleteByDrag",
]);

const corners = [
	[-1, -1],
	[1, -1],
	[-1, 1],
	[1, 1],
] as const;
const sides = [
	[-1, 0],
	[1, 0],
] as const;
const ends = [
	[0, -1],
	[0, 1],
] as const;

function handlesOf(layer: Layer) {
	if (layer.kind === "line" || layer.kind === "group") return [];
	if (layer.kind === "text") return sides;
	if (layer.kind === "icon") return corners;
	if (
		layer.kind === "gradient" ||
		layer.kind === "rive" ||
		layer.kind === "box"
	)
		return [...corners, ...sides, ...ends];
	return [
		...(layer.fullWidth || layer.fullHeight ? [] : corners),
		...(layer.fullWidth ? [] : sides),
		...(layer.fullHeight ? [] : ends),
	];
}

const canTurn = (
	layer: Layer,
): layer is Exclude<Layer, GradientLayer | GroupLayer | LineLayer> =>
	layer.kind !== "gradient" && layer.kind !== "group" && layer.kind !== "line";

const turnArrow = "M5 17A12 12 0 0 1 17 5M13 1l4 4-4 4M1 13l4 4 4-4";

function turnCursor(degrees: number): string {
	const arrow = (color: string, width: number) =>
		`<path d="${turnArrow}" stroke="${color}" stroke-width="${width}"/>`;
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><g transform="rotate(${degrees} 12 12) translate(2 2)" fill="none" stroke-linecap="round" stroke-linejoin="round">${arrow("#ffffff", 5)}${arrow("#000000", 2)}</g></svg>`;
	return `url("data:image/svg+xml,${encodeURIComponent(svg)}") 12 12, grab`;
}

function rotate({ x, y }: Point, degrees: number): Point {
	const angle = (degrees * Math.PI) / 180;
	return {
		x: x * Math.cos(angle) - y * Math.sin(angle),
		y: x * Math.sin(angle) + y * Math.cos(angle),
	};
}

const pinDistance = 30;
const tipClearance = 18;

type Shaded = {
	gradient: Gradient;
	x: number;
	y: number;
	width: number;
	height: number;
	rotation: number;
};

function unturned({ x, y, width, height, rotation }: Shaded, point: Point) {
	const center = { x: x + width / 2, y: y + height / 2 };
	const turned = rotate(
		{ x: point.x - center.x, y: point.y - center.y },
		-rotation,
	);
	return { x: center.x + turned.x, y: center.y + turned.y };
}

function axisOf(box: Shaded) {
	const { start, end } = lineOf(box.gradient, box);
	const length = Math.hypot(end.x - start.x, end.y - start.y);
	return {
		start: { x: box.x + start.x, y: box.y + start.y },
		direction: {
			x: (end.x - start.x) / length,
			y: (end.y - start.y) / length,
		},
		length,
	};
}

const spot = (part: string, value: string, { x, y }: Point, text = "") => {
	const element = document.createElement("span");
	element.dataset[part] = value;
	element.style.left = `${x}px`;
	element.style.top = `${y}px`;
	element.textContent = text;
	return element;
};

export class DesignCanvas extends HTMLElement {
	#root = shadow(
		this,
		"design-canvas.css",
		`<section><aside aria-hidden="true"></aside></section>`,
	);
	#stage = find(this.#root, "section");
	#artwork = new Artwork();
	#overlay = find(this.#root, "aside");
	#view: View | undefined;
	#rive = new RivePlayback(this.#artwork.frame, (type, detail) => {
		this.dispatchEvent(new CustomEvent(type, { detail }));
	});
	#scale = 1;
	#painting = false;
	#lineClick: { stop: GradientStop; at: number; x: number } | undefined;
	#outside = (event: PointerEvent): void => {
		if (this.#inText(event.composedPath()[0])) return;
		if (
			event
				.composedPath()
				.some(
					(node) => node instanceof Element && node.localName === "text-colors",
				)
		)
			return;
		this.#close();
	};
	#reportWords = (): void => {
		if (this.#painting) return;
		const host = this.#editingHost();
		if (!host) return;
		const caret = readCaret(host);
		if (!caret) return;
		this.dispatchEvent(
			new CustomEvent("words", {
				detail: {
					start: Math.min(caret.anchor, caret.focus),
					end: Math.max(caret.anchor, caret.focus),
					box: () => {
						const current = this.#editingHost();
						return current ? selectionRect(current) : undefined;
					},
				},
			}),
		);
	};

	constructor() {
		super();
		this.#stage.prepend(this.#artwork.frame);
		this.#artwork.onPlace = () => this.#drawSelection();
		this.#artwork.frame.addEventListener(
			"load",
			() => {
				this.#holdCenters();
				this.#drawSelection();
			},
			true,
		);
		this.#artwork.frame.addEventListener("dragstart", (event) =>
			event.preventDefault(),
		);
		this.addEventListener("pointerdown", (event) => this.#press(event));
		this.addEventListener("dblclick", (event) => this.#edit(event));
		this.addEventListener("keydown", (event) => this.#keys(event));
		this.addEventListener("beforeinput", (event) => {
			if (event instanceof InputEvent) this.#before(event);
		});
		this.addEventListener("paste", (event) => this.#paste(event));
		this.addEventListener("copy", (event) => this.#copy(event));
		this.addEventListener("cut", (event) => this.#copy(event));
		this.addEventListener("input", (event) => {
			if (event instanceof InputEvent) this.#input(event);
		});
		this.addEventListener("compositionend", () => this.#changed());
		this.addEventListener("focusout", (event) => this.#left(event));
		this.addEventListener("pointerup", () => this.#reportWords());
		this.addEventListener("keyup", () => this.#reportWords());
	}

	connectedCallback(): void {
		document.addEventListener("selectionchange", this.#reportWords);
	}

	disconnectedCallback(): void {
		document.removeEventListener("selectionchange", this.#reportWords);
		this.#rive.release();
	}

	show(view: View): void {
		const editingId =
			this.#editingHost()?.closest<HTMLElement>("[data-layer]")?.dataset.layer;
		this.#view = view;
		this.#paint(view.image, view.height, view.sources);
		this.#scale = view.scale;
		this.style.width = `${canvasWidth * view.scale}px`;
		this.style.height = `${view.height * view.scale}px`;
		this.#stage.style.width = `${canvasWidth}px`;
		this.#stage.style.height = `${view.height}px`;
		this.#stage.style.transform = `scale(${view.scale})`;
		this.#stage.style.setProperty("--scale", String(view.scale));
		this.#holdCenters();
		this.#drawSelection();
		this.#resume(editingId);
		this.#rive.sync(
			this.#artwork.drawn.filter((layer) => layer.kind === "rive"),
			view.sources,
		);
	}

	playRive(layer: RiveLayer): Promise<void> {
		return this.#rive.play(layer);
	}

	pauseRive(id: string): number | undefined {
		return this.#rive.pause(id);
	}

	stopRive(): void {
		this.#rive.stop();
	}

	isRivePlaying(id: string): boolean {
		return this.#rive.isPlaying(id);
	}

	riveKind(id: string): "linear" | "stateMachine" | undefined {
		return this.#rive.kind(id);
	}

	riveStills(): Map<string, string> {
		const stills = new Map<string, string>();
		for (const canvas of this.#artwork.frame.querySelectorAll("canvas")) {
			if (!(canvas instanceof HTMLCanvasElement) || !canvas.dataset.layer)
				continue;
			if (canvas.width < 1 || canvas.height < 1) continue;
			try {
				stills.set(canvas.dataset.layer, canvas.toDataURL("image/png"));
			} catch {}
		}
		return stills;
	}

	#holdCenters(): void {
		if (!this.#view) return;
		const { image, height } = this.#view;
		for (const layer of image.layers) {
			if (layer.kind === "group") continue;
			if (layer.kind === "image" && layer.fullWidth) {
				layer.x = 0;
				layer.width = canvasWidth;
			}
			if (layer.kind === "image" && layer.fullHeight) {
				layer.y = 0;
				layer.height = height;
			}
			if (layer.lockCenterX) layer.x = (canvasWidth - layer.width) / 2;
			const own = layer.lockCenterY ? this.#sizeOf(layer).height : 0;
			if (own) this.#setTop(layer, (height - own) / 2, own);
		}
	}

	#setTop(layer: Layer, top: number, height: number): void {
		layer.y += top - topOf(layer, height);
	}

	bounds(layer: Layer): Bounds {
		const size = this.#sizeOf(layer);
		const { height } = size;
		const width = layer.kind === "group" ? size.width : layer.width;
		const angle = (rotationOf(layer) * Math.PI) / 180;
		const cos = Math.abs(Math.cos(angle));
		const sin = Math.abs(Math.sin(angle));
		const halfWidth = (width * cos + height * sin) / 2;
		const halfHeight = (width * sin + height * cos) / 2;
		const x = layer.x + width / 2;
		const y = topOf(layer, height) + height / 2;
		return {
			left: x - halfWidth,
			right: x + halfWidth,
			top: y - halfHeight,
			bottom: y + halfHeight,
		};
	}

	heightOf(layer: Layer): number {
		return this.#sizeOf(layer).height;
	}

	boxOf(layer: Layer): Box {
		const placed = this.#artwork.boxes.get(layer.id);
		if (placed) {
			const { x, y, width, height } = placed;
			return { x, y, width, height };
		}
		const { width, height } = this.#sizeOf(layer);
		return { x: layer.x, y: topOf(layer, height), width, height };
	}

	#sizeOf(layer: Layer): { width: number; height: number } {
		if (layer.kind === "group")
			return this.#artwork.boxes.get(layer.id) ?? { width: 0, height: 0 };
		const element = this.#artwork.elementOf(layer);
		if (!element) return { width: 0, height: 0 };
		const { width, height } = getComputedStyle(element);
		return {
			width: Number.parseFloat(width) || 0,
			height: Number.parseFloat(height) || 0,
		};
	}

	#drawSelection(): void {
		if (!this.#view) return;
		const { image, selection } = this.#view;
		const inside = everyLayer(
			image.layers.flatMap((layer) =>
				layer.kind === "group" ? layer.children : [],
			),
		).flatMap((child): HTMLElement[] => {
			const box = selection.has(child.id)
				? this.#artwork.boxes.get(child.id)
				: undefined;
			if (!box) return [];
			const outline = document.createElement("div");
			Object.assign(outline.style, {
				left: `${box.x}px`,
				top: `${box.y}px`,
				width: `${box.width}px`,
				height: `${box.height}px`,
				transform: `rotate(${"rotation" in child ? child.rotation : 0}deg)`,
			});
			return [outline];
		});
		this.#overlay.replaceChildren(
			...inside,
			...image.layers
				.filter((layer) => selection.has(layer.id))
				.flatMap((layer): HTMLElement[] => {
					if (layer.kind === "line")
						return selection.size === 1 ? this.#lineSelection(layer) : [];
					const { width, height } = this.#sizeOf(layer);
					const shaded = this.#isTypedIn(layer)
						? undefined
						: this.#shaded(layer);
					const box = document.createElement("div");
					Object.assign(box.style, {
						left: `${layer.x}px`,
						top: `${topOf(layer, height)}px`,
						width: `${width}px`,
						height: `${height}px`,
						transform: `rotate(${rotationOf(layer)}deg)`,
					});
					if (selection.size === 1) {
						for (const [side, end] of handlesOf(layer)) {
							const handle = document.createElement("span");
							handle.dataset.side = String(side);
							handle.dataset.end = String(end);
							handle.style.left = `${(side + 1) * 50}%`;
							handle.style.top = `${(end + 1) * 50}%`;
							if (shaded && this.#isUnderTip(shaded, side, end))
								handle.style.margin = `calc(${end * tipClearance}px / var(--scale)) 0 0 calc(${side * tipClearance}px / var(--scale))`;
							box.append(handle);
						}
						if (canTurn(layer)) box.append(...this.#turners(layer));
						if (shaded) box.append(...this.#guide(shaded));
					}
					return [box];
				}),
		);
	}

	#turners(layer: Layer): HTMLElement[] {
		return corners.map(([side, end]) => {
			const turner = document.createElement("span");
			turner.dataset.turn = "";
			turner.style.left = `${(side + 1) * 50}%`;
			turner.style.top = `${(end + 1) * 50}%`;
			turner.style.translate = `${(side - 1) * 50}% ${(end - 1) * 50}%`;
			const quarter = side < 0 ? (end < 0 ? 0 : 270) : end < 0 ? 90 : 180;
			turner.style.cursor = turnCursor(quarter + rotationOf(layer));
			return turner;
		});
	}

	#lineSelection(layer: LineLayer): HTMLElement[] {
		const { start, end, middle } = pointsOf(layer);
		const bend = controlOf(start, end, middle);
		const corners = cornersOf(layer);
		const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
		svg.dataset.guide = "";
		svg.dataset.layer = layer.id;
		svg.setAttribute("width", String(canvasWidth));
		svg.setAttribute("height", String(this.#view?.height ?? 0));
		Object.assign(svg.style, {
			position: "absolute",
			left: "0",
			top: "0",
			overflow: "visible",
			pointerEvents: "none",
		});
		const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
		path.setAttribute(
			"d",
			corners.length
				? `M${[start, ...corners, end].map(({ x, y }) => `${x} ${y}`).join("L")}`
				: `M${start.x} ${start.y}Q${bend.x} ${bend.y} ${end.x} ${end.y}`,
		);
		path.setAttribute("fill", "none");
		path.setAttribute("stroke", "#1a8cff");
		path.setAttribute("stroke-width", String(2.5 / this.#scale));
		const grip = path.cloneNode() as SVGPathElement;
		grip.setAttribute("stroke", "transparent");
		grip.setAttribute("stroke-width", String(14 / this.#scale));
		grip.style.pointerEvents = "stroke";
		svg.append(grip, path);
		const dot = (name: string, point: Point) => {
			const handle = document.createElement("span");
			handle.dataset.point = name;
			handle.style.left = `${point.x}px`;
			handle.style.top = `${point.y}px`;
			return handle;
		};
		const picked = pickedCorner(layer);
		return [
			svg as unknown as HTMLElement,
			dot("a", start),
			...(corners.length
				? corners.map((point, index) => {
						const handle = dot("p", point);
						handle.dataset.index = String(index);
						handle.toggleAttribute("data-active", index === picked);
						return handle;
					})
				: [dot("c", middle)]),
			dot("b", end),
		];
	}

	#shaded(layer: Layer | undefined): Shaded | undefined {
		const gradient = gradientOn(layer);
		if (!layer || !gradient) return;
		const { height } = this.#sizeOf(layer);
		return {
			gradient,
			x: layer.x,
			y: topOf(layer, height),
			width: layer.width,
			height,
			rotation: rotationOf(layer),
		};
	}

	#isTypedIn(layer: Layer): boolean {
		const host = this.#editingHost();
		return (
			host?.closest<HTMLElement>("[data-layer]")?.dataset.layer === layer.id
		);
	}

	#isUnderTip(box: Shaded, side: number, end: number): boolean {
		const { width, height } = box;
		const { start, end: finish } = lineOf(box.gradient, box);
		const x = ((side + 1) * width) / 2;
		const y = ((end + 1) * height) / 2;
		return [start, finish].some(
			(tip) => Math.hypot(tip.x - x, tip.y - y) * this.#scale < tipClearance,
		);
	}

	#guide(box: Shaded): HTMLElement[] {
		const { gradient } = box;
		const { start, direction, length } = axisOf(box);
		const origin = { x: start.x - box.x, y: start.y - box.y };
		const at = (share: number, away: number): Point => ({
			x:
				origin.x +
				direction.x * length * share -
				(direction.y * away) / this.#scale,
			y:
				origin.y +
				direction.y * length * share +
				(direction.x * away) / this.#scale,
		});
		const turn = `${Math.atan2(direction.y, direction.x)}rad`;
		const line = spot("line", "", origin);
		line.style.width = `${length}px`;
		line.style.rotate = turn;
		const [first, last] =
			gradient.kind === "linear" ? ["Start", "End"] : ["Center", "Edge"];
		const active = activeStop(gradient);
		return [
			line,
			spot("tip", "start", at(0, 0)),
			spot("tip", "end", at(1, 0)),
			spot("tip", "start", at(0, -pinDistance), first),
			spot("tip", "end", at(1, -pinDistance), last),
			...gradient.stops.map((stop, index) => {
				const pin = spot(
					"stop",
					String(index),
					at(stop.position / 100, pinDistance),
				);
				pin.style.rotate = turn;
				pin.style.backgroundColor = stop.color;
				pin.toggleAttribute("data-active", stop === active);
				return pin;
			}),
		];
	}

	#pressGuide(event: PointerEvent, target: HTMLElement): boolean {
		const { image, selection } = this.#view!;
		const layer = image.layers.find(({ id }) => selection.has(id));
		const box = this.#shaded(layer);
		if (!box) return false;
		const { gradient } = box;
		const from = this.#point(event);
		const grip = unturned(box, from);
		const { start, direction, length } = axisOf(box);
		const along = (at: Point) => {
			const point = unturned(box, at);
			return (
				(((point.x - start.x) * direction.x +
					(point.y - start.y) * direction.y) /
					length) *
				100
			);
		};
		const edited = () => this.dispatchEvent(new CustomEvent("edit"));
		const stop = gradient.stops[Number(target.dataset.stop ?? -1)];
		if (stop) {
			const grabbed = stop.position - along(from);
			pickStop(gradient, stop);
			edited();
			this.#track(event, (point) => {
				stop.position = toPosition(along(point) + grabbed);
			});
			return true;
		}
		const tip = target.dataset.tip as End | undefined;
		if (tip) {
			const held = lineOf(gradient, box)[tip];
			this.#track(event, (at) => {
				const point = unturned(box, at);
				moveEnd(gradient, box, tip, {
					x: held.x + point.x - grip.x,
					y: held.y + point.y - grip.y,
				});
			});
			return true;
		}
		if (target.dataset.line === undefined) return false;
		this.#track(event, this.#move(from), () => {
			const first = this.#lineClick;
			this.#lineClick = undefined;
			if (
				layer?.kind === "text" &&
				first &&
				gradient.stops.includes(first.stop) &&
				event.timeStamp - first.at < 500 &&
				Math.abs(event.clientX - first.x) < 5
			) {
				removeStop(gradient, first.stop);
				edited();
				this.#open(layer, event.clientX, event.clientY);
				return;
			}
			const stop = addStop(gradient, along(from));
			this.#lineClick = { stop, at: event.timeStamp, x: event.clientX };
			edited();
		});
		return true;
	}

	#point({ clientX, clientY }: { clientX: number; clientY: number }): Point {
		const box = this.#stage.getBoundingClientRect();
		return {
			x: (clientX - box.left) / this.#scale,
			y: (clientY - box.top) / this.#scale,
		};
	}

	#paint(image: DesignImage, height: number, sources: Sources): void {
		this.#painting = true;
		try {
			this.#artwork.paint(image, height, sources);
		} finally {
			this.#painting = false;
		}
	}

	#editingHost(): HTMLElement | undefined {
		return (
			this.#root.querySelector<HTMLElement>("[contenteditable='true']") ??
			undefined
		);
	}

	#resume(id: string | undefined): void {
		if (!id || !this.#view) return;
		const layer = this.#view.image.layers.find((item) => item.id === id);
		if (layer?.kind !== "text") {
			this.#close();
			return;
		}
		const host = this.#hostOf(layer);
		if (!host) {
			this.#close();
			return;
		}
		if (!host.isContentEditable) {
			host.contentEditable = "true";
			host.spellcheck = false;
			host.style.caretColor = layer.color;
			window.addEventListener("pointerdown", this.#outside, true);
		}
		const active = this.#root.activeElement;
		if (active === host || (active && host.contains(active))) return;
		writeCaret(
			host,
			readCaret(host) ?? {
				anchor: layer.text.length,
				focus: layer.text.length,
			},
		);
	}

	#hostOf(layer: Layer): HTMLElement | undefined {
		const element = this.#artwork.elementOf(layer);
		return element ? textHolder(element) : undefined;
	}

	#textLayer(host: HTMLElement): TextLayer | undefined {
		const id = host.closest<HTMLElement>("[data-layer]")?.dataset.layer;
		const layer = this.#view?.image.layers.find((item) => item.id === id);
		return layer?.kind === "text" ? layer : undefined;
	}

	#inText(target: EventTarget | null): boolean {
		const host = this.#editingHost();
		return (
			target instanceof Node &&
			host !== undefined &&
			(target === host || host.contains(target))
		);
	}

	#edit(event: MouseEvent): void {
		if (event.button !== 0 || !this.#view || this.#editingHost()) return;
		const id = this.#root
			.elementFromPoint(event.clientX, event.clientY)
			?.closest<HTMLElement>("[data-layer]")?.dataset.layer;
		const layer = this.#view.image.layers.find((item) => item.id === id);
		if (layer?.kind === "line") {
			const added = addCorner(layer, this.#point(event));
			if (added === undefined) return;
			pickCorner(layer, added);
			this.dispatchEvent(new CustomEvent("edit"));
			return;
		}
		if (layer?.kind !== "text") return;
		event.preventDefault();
		this.#open(layer, event.clientX, event.clientY);
	}

	#open(layer: TextLayer, x: number, y: number): void {
		const host = this.#hostOf(layer);
		if (!host || host.isContentEditable) return;
		host.contentEditable = "true";
		host.spellcheck = false;
		host.style.caretColor = layer.color;
		this.#drawSelection();
		const root = host.getRootNode();
		const position =
			root instanceof ShadowRoot
				? document.caretPositionFromPoint(x, y, { shadowRoots: [root] })
				: document.caretPositionFromPoint(x, y);
		host.focus({ preventScroll: true });
		const selection = document.getSelection();
		if (
			position &&
			selection &&
			(position.offsetNode === host || host.contains(position.offsetNode))
		)
			selection.setBaseAndExtent(
				position.offsetNode,
				position.offset,
				position.offsetNode,
				position.offset,
			);
		else
			writeCaret(host, {
				anchor: layer.text.length,
				focus: layer.text.length,
			});
		window.addEventListener("pointerdown", this.#outside, true);
	}

	#close(): void {
		const host = this.#editingHost();
		window.removeEventListener("pointerdown", this.#outside, true);
		if (!host) return;
		const caret = readCaret(host);
		const at = caret ? Math.min(caret.anchor, caret.focus) : 0;
		host.removeAttribute("contenteditable");
		this.#drawSelection();
		if (caret) {
			document.getSelection()?.removeAllRanges();
			const root = host.getRootNode();
			if (root instanceof ShadowRoot)
				(root as ShadowRoot & { getSelection?(): Selection | null })
					.getSelection?.()
					?.removeAllRanges();
		}
		this.dispatchEvent(
			new CustomEvent("words", { detail: { start: at, end: at } }),
		);
	}

	#left(event: FocusEvent): void {
		if (this.#painting) return;
		const host = this.#editingHost();
		if (!host) return;
		const next = event.relatedTarget;
		if (next instanceof Node && (next === host || host.contains(next))) return;
		this.#close();
	}

	#keys(event: KeyboardEvent): void {
		if (!this.#editingHost()) return;
		const key = event.key.toLowerCase();
		if (event.key === "Escape") {
			event.preventDefault();
			this.#close();
		} else if (event.key === "Enter" && !event.isComposing) {
			event.preventDefault();
			const host = this.#editingHost();
			if (host) this.#type(host, "\n");
		} else if (
			(event.metaKey || event.ctrlKey) &&
			!event.altKey &&
			(key === "z" || key === "y")
		)
			return;
		event.stopPropagation();
	}

	#before(event: InputEvent): void {
		if (!this.#editingHost() || event.isComposing) return;
		const { inputType } = event;
		if (inputType === "insertParagraph" || inputType === "insertLineBreak") {
			event.preventDefault();
			return;
		}
		if (inputType === "insertFromPaste" || inputType === "insertFromDrop") {
			event.preventDefault();
			return;
		}
		if (!browserEdits.has(inputType)) event.preventDefault();
	}

	#paste(event: ClipboardEvent): void {
		const host = this.#editingHost();
		if (!host) return;
		event.preventDefault();
		event.stopPropagation();
		const text = event.clipboardData?.getData("text/plain") ?? "";
		this.#type(
			host,
			text
				.replaceAll("\r\n", "\n")
				.replaceAll("\r", "\n")
				.replaceAll("\u00a0", " "),
		);
	}

	#copy(event: ClipboardEvent): void {
		const host = this.#editingHost();
		const layer = host && this.#textLayer(host);
		if (!host || !layer?.uppercase) return;
		const caret = readCaret(host);
		if (!caret || caret.anchor === caret.focus) return;
		event.preventDefault();
		event.stopPropagation();
		event.clipboardData?.setData(
			"text/plain",
			layer.text.slice(
				Math.min(caret.anchor, caret.focus),
				Math.max(caret.anchor, caret.focus),
			),
		);
		if (event.type === "cut") this.#type(host, "");
	}

	#input(event: InputEvent): void {
		if (event.isComposing) return;
		this.#changed();
	}

	#changed(): void {
		const host = this.#editingHost();
		if (host) this.#sync(host);
	}

	#type(host: HTMLElement, insert: string): void {
		const layer = this.#textLayer(host);
		if (!layer) return;
		const caret = readCaret(host) ?? {
			anchor: layer.text.length,
			focus: layer.text.length,
		};
		const start = Math.min(caret.anchor, caret.focus);
		const end = Math.max(caret.anchor, caret.focus);
		const after = layer.text.slice(0, start) + insert + layer.text.slice(end);
		if (after === layer.text) return;
		this.#apply(layer, after);
		this.#restore(layer, start + insert.length, start + insert.length);
	}

	#sync(host: HTMLElement): void {
		const layer = this.#textLayer(host);
		if (!layer) return;
		const after = textOf(host);
		if (after === layer.text) return;
		const caret = readCaret(host) ?? {
			anchor: caretAfter(layer.text, after),
			focus: caretAfter(layer.text, after),
		};
		this.#apply(layer, after);
		this.#restore(layer, caret.anchor, caret.focus);
	}

	#restore(layer: TextLayer, anchor: number, focus: number): void {
		this.#artwork.placeCaret(layer.id, anchor, focus);
		this.dispatchEvent(new CustomEvent("edit"));
		queueMicrotask(() => {
			const host = this.#hostOf(layer);
			if (!host?.isContentEditable) return;
			const live = readCaret(host);
			if (live?.anchor === anchor && live.focus === focus) return;
			writeCaret(host, { anchor, focus });
		});
	}

	#apply(layer: TextLayer, after: string): void {
		const parts = followEdit(layer.parts, layer.text, after);
		layer.text = after;
		if (parts.length) layer.parts = parts;
		else delete layer.parts;
	}

	#press(event: PointerEvent): void {
		if (event.button !== 0 || !this.#view) return;
		const raw = event.composedPath()[0];
		if (this.#inText(raw)) return;
		if (this.#editingHost()) this.#close();
		const target =
			raw instanceof HTMLElement
				? raw
				: raw instanceof Node
					? raw.parentElement
					: null;
		if (!target) return;
		const { image, selection } = this.#view;
		if (this.#pressGuide(event, target)) return;
		const held = target.dataset.point;
		const index = held === "p" ? Number(target.dataset.index) : undefined;
		for (const layer of image.layers)
			if (layer.kind === "line" && pickedCorner(layer) !== index) {
				pickCorner(layer);
				this.#drawSelection();
			}
		if (held === "a" || held === "b" || held === "c" || held === "p") {
			const layer = image.layers.find(({ id }) => selection.has(id));
			if (layer?.kind !== "line") return;
			if (index === undefined)
				this.#bend(event, layer, held as "a" | "b" | "c");
			else this.#turnAt(event, layer, index);
			return;
		}
		if (target.dataset.turn !== undefined) {
			const layer = image.layers.find(({ id }) => selection.has(id));
			if (layer && canTurn(layer))
				this.#turn(event, layer, target.style.cursor);
			return;
		}
		if (target.dataset.side) {
			const layer = image.layers.find(({ id }) => selection.has(id));
			if (layer && layer.kind !== "group")
				this.#track(
					event,
					this.#resize(
						layer,
						this.#point(event),
						Number(target.dataset.side),
						Number(target.dataset.end),
					),
				);
			return;
		}
		const pressed = target.closest<HTMLElement>("[data-layer]")?.dataset.layer;
		const id = image.layers.find((layer) =>
			everyLayer([layer]).some((item) => item.id === pressed),
		)?.id;
		if (!id) {
			this.#select();
			return;
		}
		const wasSelected = selection.has(id);
		if (event.shiftKey || !wasSelected) this.#select(id, event.shiftKey);
		if (event.shiftKey && wasSelected) return;
		this.#track(event, this.#move(this.#point(event)), () => {
			if (!wasSelected || event.shiftKey) return;
			const selected = this.#view?.selection;
			if (selected?.size === 1 && selected.has(id)) return;
			setTimeout(() => this.#select(id));
		});
	}

	#select(id?: string, add = false): void {
		this.dispatchEvent(new CustomEvent("select", { detail: { id, add } }));
	}

	#track(
		start: PointerEvent,
		drag: (point: Point) => void,
		onClick?: () => void,
	): void {
		this.setPointerCapture(start.pointerId);
		const end = new AbortController();
		let moved = false;
		this.addEventListener(
			"pointermove",
			(event) => {
				moved ||=
					Math.hypot(
						event.clientX - start.clientX,
						event.clientY - start.clientY,
					) > 3;
				if (!moved) return;
				drag(this.#point(event));
				this.dispatchEvent(new CustomEvent("edit"));
			},
			{ signal: end.signal },
		);
		const stop = () => {
			end.abort();
			if (!moved) onClick?.();
		};
		this.addEventListener("pointerup", stop, { signal: end.signal });
		this.addEventListener("pointercancel", stop, { signal: end.signal });
	}

	#bend(event: PointerEvent, layer: LineLayer, held: "a" | "b" | "c"): void {
		const from = this.#point(event);
		const origin = pointsOf(layer);
		const key = { a: "start", b: "end", c: "middle" } as const;
		this.#track(event, (point) => {
			const next = {
				...origin,
				[key[held]]: {
					x: origin[key[held]].x + point.x - from.x,
					y: origin[key[held]].y + point.y - from.y,
				},
			};
			placeLine(layer, next.start, next.end, next.middle);
		});
	}

	#turnAt(event: PointerEvent, layer: LineLayer, index: number): void {
		pickCorner(layer, index);
		this.#drawSelection();
		const from = this.#point(event);
		const { start, end, middle } = pointsOf(layer);
		const corners = cornersOf(layer);
		const held = corners[index]!;
		this.#track(event, (point) => {
			corners[index] = {
				x: held.x + point.x - from.x,
				y: held.y + point.y - from.y,
			};
			placeLine(layer, start, end, middle, corners);
		});
	}

	#turn(
		event: PointerEvent,
		layer: Exclude<Layer, GradientLayer | GroupLayer | LineLayer>,
		cursor: string,
	): void {
		const { rotation } = layer;
		const { height } = this.#sizeOf(layer);
		const center = {
			x: layer.x + layer.width / 2,
			y: topOf(layer, height) + height / 2,
		};
		const angleOf = ({ x, y }: Point) =>
			(Math.atan2(y - center.y, x - center.x) * 180) / Math.PI;
		const from = angleOf(this.#point(event));
		this.style.cursor = cursor;
		this.addEventListener(
			"lostpointercapture",
			() => this.style.removeProperty("cursor"),
			{ once: true },
		);
		this.#track(event, (point) => {
			const turned = Math.round(rotation + angleOf(point) - from);
			layer.rotation = ((((turned + 180) % 360) + 360) % 360) - 180;
		});
	}

	#move(from: Point): (point: Point) => void {
		const { image, selection } = this.#view ?? {};
		const moving = (image?.layers ?? [])
			.filter((layer) => selection?.has(layer.id))
			.map((layer) => ({ layer, x: layer.x, y: layer.y }));
		return (point) => {
			for (const { layer, x, y } of moving) {
				layer.x = x + point.x - from.x;
				layer.y = y + point.y - from.y;
			}
		};
	}

	#resize(
		layer: Exclude<Layer, GroupLayer>,
		from: Point,
		side: number,
		end: number,
	): (point: Point) => void {
		const { width } = layer;
		const rotation = rotationOf(layer);
		const { height } = this.#sizeOf(layer);
		const isAnchoredBelow = layer.kind === "text" && layer.growUp;
		const anchorEnd = end === 0 ? (isAnchoredBelow ? 1 : -1) : -end;
		const corner = rotate(
			{ x: (-side * width) / 2, y: (anchorEnd * height) / 2 },
			rotation,
		);
		const anchor = {
			x: layer.x + width / 2 + corner.x,
			y: topOf(layer, height) + height / 2 + corner.y,
		};
		return (point) => {
			const drag = rotate(
				{ x: point.x - from.x, y: point.y - from.y },
				-rotation,
			);
			if (
				(layer.kind === "image" ||
					layer.kind === "rive" ||
					layer.kind === "icon") &&
				side &&
				end
			) {
				const factor =
					1 +
					(drag.x * side * width + drag.y * end * height) /
						(width ** 2 + height ** 2);
				layer.width = Math.max(minimumSize, width * factor);
				if (layer.kind === "rive" || (layer.kind === "image" && layer.height))
					layer.height = (layer.width * height) / width;
			} else {
				const growth = layer.lockCenterX ? 2 : 1;
				layer.width = Math.max(minimumSize, width + side * drag.x * growth);
			}
			if (
				layer.kind === "gradient" ||
				layer.kind === "box" ||
				(layer.kind === "image" && !end !== !side) ||
				(layer.kind === "rive" && !side && !!end)
			) {
				const growth = layer.lockCenterY ? 2 : 1;
				layer.height = Math.max(minimumSize, height + end * drag.y * growth);
			}
			if (!this.#view) return;
			const { image, height: canvasHeight, sources } = this.#view;
			this.#paint(image, canvasHeight, sources);
			const newHeight = this.#sizeOf(layer).height;
			const center = rotate(
				{ x: (side * layer.width) / 2, y: (-anchorEnd * newHeight) / 2 },
				rotation,
			);
			layer.x = anchor.x + center.x - layer.width / 2;
			this.#setTop(layer, anchor.y + center.y - newHeight / 2, newHeight);
		};
	}
}

customElements.define("design-canvas", DesignCanvas);
