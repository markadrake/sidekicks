import type { DesignImage, Layer } from "./api.js";
import { find, shadow } from "./element.js";
import {
	canvasWidth,
	createLayer,
	paintFrame,
	paintLayer,
	type Sources,
} from "./render.js";

type Point = { x: number; y: number };
export type View = {
	image: DesignImage;
	height: number;
	sources: Sources;
	selection: Set<string>;
};
type Bounds = { left: number; right: number; top: number; bottom: number };

const minimumWidth = 10;

function rotate({ x, y }: Point, degrees: number): Point {
	const angle = (degrees * Math.PI) / 180;
	return {
		x: x * Math.cos(angle) - y * Math.sin(angle),
		y: x * Math.sin(angle) + y * Math.cos(angle),
	};
}

export class DesignCanvas extends HTMLElement {
	#root = shadow(
		this,
		"design-canvas.css",
		`<section><div></div><aside aria-hidden="true"></aside></section>`,
	);
	#stage = find(this.#root, "section");
	#frame = find(this.#root, "div");
	#overlay = find(this.#root, "aside");
	#elements = new Map<string, HTMLElement>();
	#view: View | undefined;
	#scale = 1;

	constructor() {
		super();
		new ResizeObserver(() => this.#fit()).observe(this);
		this.#frame.addEventListener("load", () => this.#drawSelection(), true);
		this.#frame.addEventListener("dragstart", (event) =>
			event.preventDefault(),
		);
		this.addEventListener("pointerdown", (event) => this.#press(event));
	}

	show(view: View): void {
		this.#view = view;
		paintFrame(this.#frame, view.image, view.height);
		const current = new Set(view.image.layers.map((layer) => layer.id));
		for (const [id, element] of this.#elements) {
			if (current.has(id)) continue;
			element.remove();
			this.#elements.delete(id);
		}
		view.image.layers.forEach((layer, index) => {
			const element = this.#elements.get(layer.id) ?? createLayer(layer);
			this.#elements.set(layer.id, element);
			paintLayer(element, layer, view.sources);
			if (this.#frame.children[index] !== element)
				this.#frame.insertBefore(element, this.#frame.children[index] ?? null);
		});
		this.#fit();
	}

	bounds(layer: Layer): Bounds {
		const height = this.#heightOf(layer);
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

	#heightOf(layer: Layer): number {
		const element = this.#elements.get(layer.id);
		return element ? Number.parseFloat(getComputedStyle(element).height) : 0;
	}

	#fit(): void {
		if (!this.#view) return;
		const margin = 24;
		const { height } = this.#view;
		this.#scale = Math.max(
			0.05,
			Math.min(
				(this.clientWidth - margin * 2) / canvasWidth,
				(this.clientHeight - margin * 2) / height,
			),
		);
		Object.assign(this.#stage.style, {
			width: `${canvasWidth}px`,
			height: `${height}px`,
			left: `${(this.clientWidth - canvasWidth * this.#scale) / 2}px`,
			top: `${(this.clientHeight - height * this.#scale) / 2}px`,
			transform: `scale(${this.#scale})`,
		});
		this.#stage.style.setProperty("--scale", String(this.#scale));
		this.#drawSelection();
	}

	#drawSelection(): void {
		if (!this.#view) return;
		const { image, selection } = this.#view;
		this.#overlay.replaceChildren(
			...image.layers
				.filter((layer) => selection.has(layer.id))
				.map((layer) => {
					const box = document.createElement("div");
					Object.assign(box.style, {
						left: `${layer.x}px`,
						top: `${layer.y}px`,
						width: `${layer.width}px`,
						height: `${this.#heightOf(layer)}px`,
						transform: `rotate(${layer.rotation}deg)`,
					});
					if (selection.size === 1) {
						for (const side of [-1, 1]) {
							for (const end of layer.kind === "text" ? [0] : [-1, 1]) {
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

	#point(event: PointerEvent): Point {
		const box = this.#stage.getBoundingClientRect();
		return {
			x: (event.clientX - box.left) / this.#scale,
			y: (event.clientY - box.top) / this.#scale,
		};
	}

	#press(event: PointerEvent): void {
		if (event.button !== 0 || !this.#view) return;
		const target = event.composedPath()[0] as HTMLElement;
		const { image, selection } = this.#view;
		if (target.dataset.side) {
			const layer = image.layers.find(({ id }) => selection.has(id));
			if (layer)
				this.#track(
					event,
					this.#resize(
						layer,
						Number(target.dataset.side),
						Number(target.dataset.end),
					),
				);
			return;
		}
		const id = target.dataset.layer;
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
		const { image, selection } = this.#view!;
		const starts = image.layers
			.filter((layer) => selection.has(layer.id))
			.map((layer) => ({ layer, x: layer.x, y: layer.y }));
		return (point) => {
			for (const { layer, x, y } of starts) {
				layer.x = x + point.x - from.x;
				layer.y = y + point.y - from.y;
			}
		};
	}

	#resize(layer: Layer, side: number, end: number): (point: Point) => void {
		const { width, rotation } = layer;
		const height = this.#heightOf(layer);
		const anchorEnd = end === 0 ? -1 : -end;
		const corner = rotate(
			{ x: (-side * width) / 2, y: (anchorEnd * height) / 2 },
			rotation,
		);
		const anchor = {
			x: layer.x + width / 2 + corner.x,
			y: layer.y + height / 2 + corner.y,
		};
		const reach = rotate({ x: side * width, y: end * height }, rotation);
		const length = reach.x ** 2 + reach.y ** 2;
		return (point) => {
			const factor =
				((point.x - anchor.x) * reach.x + (point.y - anchor.y) * reach.y) /
				length;
			layer.width = Math.max(minimumWidth, width * factor);
			paintLayer(this.#elements.get(layer.id)!, layer, this.#view!.sources);
			const newHeight = this.#heightOf(layer);
			const center = rotate(
				{ x: (side * layer.width) / 2, y: (-anchorEnd * newHeight) / 2 },
				rotation,
			);
			layer.x = anchor.x + center.x - layer.width / 2;
			layer.y = anchor.y + center.y - newHeight / 2;
		};
	}
}

customElements.define("design-canvas", DesignCanvas);
