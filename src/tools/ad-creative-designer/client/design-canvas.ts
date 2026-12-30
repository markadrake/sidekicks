import type { DesignImage, GradientLayer, Layer } from "./api.js";
import { find, shadow } from "./element.js";
import { activeStop, addStop, pickStop, toPosition } from "./gradient.js";
import { type End, lineOf, moveEnd, type Point } from "./gradient-line.js";
import {
	Artwork,
	canvasWidth,
	rotationOf,
	type Sources,
	topOf,
} from "./render.js";

export type View = {
	image: DesignImage;
	height: number;
	scale: number;
	sources: Sources;
	selection: Set<string>;
};
type Bounds = { left: number; right: number; top: number; bottom: number };

const minimumSize = 10;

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
	if (layer.kind === "text") return sides;
	if (layer.kind === "gradient") return [...corners, ...sides, ...ends];
	return [
		...(layer.fullWidth || layer.fullHeight ? [] : corners),
		...(layer.fullWidth ? [] : sides),
		...(layer.fullHeight ? [] : ends),
	];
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

function axisOf(layer: GradientLayer) {
	const { start, end } = lineOf(layer.gradient, layer);
	const length = Math.hypot(end.x - start.x, end.y - start.y);
	return {
		start: { x: layer.x + start.x, y: layer.y + start.y },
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
	#scale = 1;

	constructor() {
		super();
		this.#stage.prepend(this.#artwork.frame);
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
	}

	show(view: View): void {
		this.#view = view;
		this.#artwork.paint(view.image, view.height, view.sources);
		this.#scale = view.scale;
		this.style.width = `${canvasWidth * view.scale}px`;
		this.style.height = `${view.height * view.scale}px`;
		this.#stage.style.width = `${canvasWidth}px`;
		this.#stage.style.height = `${view.height}px`;
		this.#stage.style.transform = `scale(${view.scale})`;
		this.#stage.style.setProperty("--scale", String(view.scale));
		this.#holdCenters();
		this.#drawSelection();
	}

	#holdCenters(): void {
		if (!this.#view) return;
		const { image, height } = this.#view;
		for (const layer of image.layers) {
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
		const { height } = this.#sizeOf(layer);
		const angle = (rotationOf(layer) * Math.PI) / 180;
		const cos = Math.abs(Math.cos(angle));
		const sin = Math.abs(Math.sin(angle));
		const halfWidth = (layer.width * cos + height * sin) / 2;
		const halfHeight = (layer.width * sin + height * cos) / 2;
		const x = layer.x + layer.width / 2;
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

	#sizeOf(layer: Layer): { width: number; height: number } {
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
		this.#overlay.replaceChildren(
			...image.layers
				.filter((layer) => selection.has(layer.id))
				.map((layer) => {
					const { width, height } = this.#sizeOf(layer);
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
							if (this.#isUnderTip(layer, width, height, side, end))
								handle.style.margin = `calc(${end * tipClearance}px / var(--scale)) 0 0 calc(${side * tipClearance}px / var(--scale))`;
							box.append(handle);
						}
						if (layer.kind === "gradient") box.append(...this.#guide(layer));
					}
					return box;
				}),
		);
	}

	#isUnderTip(
		layer: Layer,
		width: number,
		height: number,
		side: number,
		end: number,
	): boolean {
		if (layer.kind !== "gradient") return false;
		const { start, end: finish } = lineOf(layer.gradient, layer);
		const x = ((side + 1) * width) / 2;
		const y = ((end + 1) * height) / 2;
		return [start, finish].some(
			(tip) => Math.hypot(tip.x - x, tip.y - y) * this.#scale < tipClearance,
		);
	}

	#guide(layer: GradientLayer): HTMLElement[] {
		const { gradient } = layer;
		const { start, direction, length } = axisOf(layer);
		const origin = { x: start.x - layer.x, y: start.y - layer.y };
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
		if (layer?.kind !== "gradient") return false;
		const { gradient } = layer;
		const from = this.#point(event);
		const { start, direction, length } = axisOf(layer);
		const along = (point: Point) =>
			(((point.x - start.x) * direction.x + (point.y - start.y) * direction.y) /
				length) *
			100;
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
			const held = lineOf(gradient, layer)[tip];
			this.#track(event, (point) =>
				moveEnd(gradient, layer, tip, {
					x: held.x + point.x - from.x,
					y: held.y + point.y - from.y,
				}),
			);
			return true;
		}
		if (target.dataset.line === undefined) return false;
		this.#track(event, this.#move(from), () => {
			addStop(gradient, along(from));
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

	#press(event: PointerEvent): void {
		if (event.button !== 0 || !this.#view) return;
		const target = event.composedPath()[0] as HTMLElement;
		const { image, selection } = this.#view;
		if (this.#pressGuide(event, target)) return;
		if (target.dataset.side) {
			const layer = image.layers.find(({ id }) => selection.has(id));
			if (layer)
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
		const id = target.closest<HTMLElement>("[data-layer]")?.dataset.layer;
		if (!id) {
			this.#select();
			return;
		}
		const wasSelected = selection.has(id);
		if (event.shiftKey || !wasSelected) this.#select(id, event.shiftKey);
		if (event.shiftKey && wasSelected) return;
		this.#track(event, this.#move(this.#point(event)), () => {
			if (wasSelected && !event.shiftKey) this.#select(id);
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
		layer: Layer,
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
			if (layer.kind === "image" && side && end) {
				const factor =
					1 +
					(drag.x * side * width + drag.y * end * height) /
						(width ** 2 + height ** 2);
				layer.width = Math.max(minimumSize, width * factor);
				if (layer.height) layer.height = (layer.width * height) / width;
			} else {
				const growth = layer.lockCenterX ? 2 : 1;
				layer.width = Math.max(minimumSize, width + side * drag.x * growth);
			}
			if (
				layer.kind === "gradient" ||
				(layer.kind === "image" && !end !== !side)
			) {
				const growth = layer.lockCenterY ? 2 : 1;
				layer.height = Math.max(minimumSize, height + end * drag.y * growth);
			}
			if (!this.#view) return;
			const { image, height: canvasHeight, sources } = this.#view;
			this.#artwork.paint(image, canvasHeight, sources);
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
