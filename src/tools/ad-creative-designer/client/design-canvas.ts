import type { AnyLayer, DesignImage, Layer } from "./api.js";
import { find, shadow } from "./element.js";
import { Artwork, canvasWidth, type Sources } from "./render.js";

type Point = { x: number; y: number };
export type View = {
	image: DesignImage;
	height: number;
	scale: number;
	sources: Sources;
	selection: Set<string>;
};
type Bounds = { left: number; right: number; top: number; bottom: number };
type Placed = { layer: AnyLayer; top: Layer; rotation: number };

const minimumSize = 10;

function rotate({ x, y }: Point, degrees: number): Point {
	const angle = (degrees * Math.PI) / 180;
	return {
		x: x * Math.cos(angle) - y * Math.sin(angle),
		y: x * Math.sin(angle) + y * Math.cos(angle),
	};
}

function place(layer: AnyLayer, top: Layer, turn: number): Placed[] {
	const rotation = turn + layer.rotation;
	const children: AnyLayer[] = layer.kind === "group" ? layer.children : [];
	return [
		{ layer, top, rotation },
		...children.flatMap((child) => place(child, top, rotation)),
	];
}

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
			() => this.#drawSelection(),
			true,
		);
		this.#artwork.frame.addEventListener("dragstart", (event) =>
			event.preventDefault(),
		);
		this.addEventListener("pointerdown", (event) => this.#press(event));
		this.addEventListener("dblclick", (event) => this.#enter(event));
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
		this.#drawSelection();
	}

	bounds(layer: Layer): Bounds {
		const { height } = this.#sizeOf(layer);
		const angle = (layer.rotation * Math.PI) / 180;
		const cos = Math.abs(Math.cos(angle));
		const sin = Math.abs(Math.sin(angle));
		const halfWidth = (layer.width * cos + height * sin) / 2;
		const halfHeight = (layer.width * sin + height * cos) / 2;
		const x = layer.x + layer.width / 2;
		const y = layer.y + height / 2;
		return {
			left: x - halfWidth,
			right: x + halfWidth,
			top: y - halfHeight,
			bottom: y + halfHeight,
		};
	}

	#sizeOf(layer: AnyLayer): { width: number; height: number } {
		const element = this.#artwork.elementOf(layer);
		if (!element) return { width: 0, height: 0 };
		const { width, height } = getComputedStyle(element);
		return {
			width: Number.parseFloat(width) || 0,
			height: Number.parseFloat(height) || 0,
		};
	}

	#centerOf(layer: AnyLayer): Point {
		const element = this.#artwork.elementOf(layer);
		if (!element) return { x: 0, y: 0 };
		const box = element.getBoundingClientRect();
		return this.#point({
			clientX: box.x + box.width / 2,
			clientY: box.y + box.height / 2,
		});
	}

	#placed(): Placed[] {
		return (
			this.#view?.image.layers.flatMap((layer) => place(layer, layer, 0)) ?? []
		);
	}

	#drawSelection(): void {
		if (!this.#view) return;
		const { selection } = this.#view;
		this.#overlay.replaceChildren(
			...this.#placed()
				.filter(({ layer }) => selection.has(layer.id))
				.map(({ layer, rotation }) => {
					const { width, height } = this.#sizeOf(layer);
					const center = this.#centerOf(layer);
					const box = document.createElement("div");
					Object.assign(box.style, {
						left: `${center.x - width / 2}px`,
						top: `${center.y - height / 2}px`,
						width: `${width}px`,
						height: `${height}px`,
						transform: `rotate(${rotation}deg)`,
					});
					if (selection.size === 1) {
						const sidesOnly = layer.kind === "text" || layer.kind === "group";
						for (const side of [-1, 1]) {
							for (const end of sidesOnly ? [0] : [-1, 1]) {
								const handle = document.createElement("span");
								handle.dataset.side = String(side);
								handle.dataset.end = String(end);
								handle.style.left = `${(side + 1) * 50}%`;
								handle.style.top = `${(end + 1) * 50}%`;
								box.append(handle);
							}
						}
					}
					return box;
				}),
		);
	}

	#point({ clientX, clientY }: { clientX: number; clientY: number }): Point {
		const box = this.#stage.getBoundingClientRect();
		return {
			x: (clientX - box.left) / this.#scale,
			y: (clientY - box.top) / this.#scale,
		};
	}

	#layersAt(path: EventTarget[]): string[] {
		return path.flatMap((node) =>
			node instanceof HTMLElement && node.dataset.layer
				? [node.dataset.layer]
				: [],
		);
	}

	#press(event: PointerEvent): void {
		if (event.button !== 0 || !this.#view) return;
		const path = event.composedPath();
		const target = path[0] as HTMLElement;
		const { selection } = this.#view;
		if (target.dataset.side) {
			const placed = this.#placed().find(({ layer }) =>
				selection.has(layer.id),
			);
			if (placed)
				this.#track(
					event,
					this.#resize(
						placed,
						this.#point(event),
						Number(target.dataset.side),
						Number(target.dataset.end),
					),
				);
			return;
		}
		const ids = this.#layersAt(path);
		const held = ids.find((id) => selection.has(id));
		const id = held ?? ids.at(-1);
		if (!id) {
			this.#select();
			return;
		}
		const wasSelected = held !== undefined;
		if (event.shiftKey || !wasSelected) this.#select(id, event.shiftKey);
		if (event.shiftKey && wasSelected) return;
		this.#track(event, this.#move(this.#point(event)), () => {
			if (wasSelected && !event.shiftKey) this.#select(id);
		});
	}

	#enter(event: MouseEvent): void {
		if (event.shiftKey) return;
		const target = this.#root.elementFromPoint(event.clientX, event.clientY);
		const id = target?.closest<HTMLElement>("[data-layer]")?.dataset.layer;
		if (id) this.#select(id);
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
		const selection = this.#view?.selection;
		const starts = this.#placed()
			.filter(({ layer }) => selection?.has(layer.id))
			.map(({ top }) => top);
		const moving = [...new Set(starts)].map((layer) => ({
			layer,
			x: layer.x,
			y: layer.y,
		}));
		return (point) => {
			for (const { layer, x, y } of moving) {
				layer.x = x + point.x - from.x;
				layer.y = y + point.y - from.y;
			}
		};
	}

	#resize(
		{ layer, top, rotation }: Placed,
		from: Point,
		side: number,
		end: number,
	): (point: Point) => void {
		const { width } = layer;
		const { height } = this.#sizeOf(layer);
		const anchorEnd = end === 0 ? -1 : -end;
		const corner = rotate(
			{ x: (-side * width) / 2, y: (anchorEnd * height) / 2 },
			rotation,
		);
		const anchor = {
			x: top.x + width / 2 + corner.x,
			y: top.y + height / 2 + corner.y,
		};
		const cropped =
			"height" in layer && layer.height !== undefined ? layer : undefined;
		return (point) => {
			const drag = rotate(
				{ x: point.x - from.x, y: point.y - from.y },
				-rotation,
			);
			if (layer.kind === "image" && !cropped) {
				const factor =
					1 +
					(drag.x * side * width + drag.y * end * height) /
						(width ** 2 + height ** 2);
				layer.width = Math.max(minimumSize, width * factor);
			} else layer.width = Math.max(minimumSize, width + side * drag.x);
			if (cropped)
				cropped.height = Math.max(minimumSize, height + end * drag.y);
			if (layer !== top || !this.#view) return;
			const { image, height: canvasHeight, sources } = this.#view;
			this.#artwork.paint(image, canvasHeight, sources);
			const newHeight = this.#sizeOf(layer).height;
			const center = rotate(
				{ x: (side * layer.width) / 2, y: (-anchorEnd * newHeight) / 2 },
				rotation,
			);
			top.x = anchor.x + center.x - layer.width / 2;
			top.y = anchor.y + center.y - newHeight / 2;
		};
	}
}

customElements.define("design-canvas", DesignCanvas);
