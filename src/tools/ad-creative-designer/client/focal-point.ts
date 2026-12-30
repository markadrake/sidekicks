import type { ImageLayer } from "./api.js";
import { find, shadow } from "./element.js";

const center = 50;
const steps: Record<string, [x: number, y: number]> = {
	ArrowLeft: [-1, 0],
	ArrowRight: [1, 0],
	ArrowUp: [0, -1],
	ArrowDown: [0, 1],
};

export class FocalPoint extends HTMLElement {
	#root = shadow(
		this,
		"focal-point.css",
		`<header><span></span><button type="button" name="reset">Reset to center</button></header>
		<figure><img alt="" draggable="false"><button type="button" name="point" aria-label="Focal point"></button></figure>`,
	);
	#figure = find(this.#root, "figure");
	#picture = find<HTMLImageElement>(this.#root, "img");
	#point = find<HTMLButtonElement>(this.#root, '[name="point"]');
	#reset = find<HTMLButtonElement>(this.#root, '[name="reset"]');
	#layer: ImageLayer | undefined;

	constructor() {
		super();
		this.#reset.addEventListener("click", () => this.#set(center, center));
		this.#figure.addEventListener("pointerdown", (event) => {
			if (event.button !== 0) return;
			event.preventDefault();
			this.#point.focus();
			this.#figure.setPointerCapture(event.pointerId);
			this.#follow(event);
		});
		this.#figure.addEventListener("pointermove", (event) => {
			if (this.#figure.hasPointerCapture(event.pointerId)) this.#follow(event);
		});
		this.#point.addEventListener("keydown", (event) => {
			const step = steps[event.key];
			if (!step) return;
			event.preventDefault();
			const { focusX = center, focusY = center } = this.#layer ?? {};
			this.#set(focusX + step[0], focusY + step[1]);
		});
	}

	show(layer: ImageLayer, source: string): void {
		this.#layer = layer;
		const { focusX = center, focusY = center } = layer;
		if (this.#picture.getAttribute("src") !== source)
			this.#picture.setAttribute("src", source);
		this.#point.style.left = `${focusX}%`;
		this.#point.style.top = `${focusY}%`;
		const isCentered = focusX === center && focusY === center;
		this.#reset.disabled = isCentered;
		find(this.#root, "span").textContent = isCentered
			? "Focal point: center"
			: `Focal point: ${focusX}%, ${focusY}%`;
	}

	#follow({ clientX, clientY }: PointerEvent): void {
		const { left, top, width, height } = this.#figure.getBoundingClientRect();
		this.#set(
			((clientX - left) / width) * 100,
			((clientY - top) / height) * 100,
		);
	}

	#set(x: number, y: number): void {
		const layer = this.#layer;
		if (!layer) return;
		const within = (value: number) =>
			Math.round(Math.min(100, Math.max(0, value)));
		layer.focusX = within(x);
		layer.focusY = within(y);
		if (layer.focusX === center && layer.focusY === center) {
			delete layer.focusX;
			delete layer.focusY;
		}
		this.dispatchEvent(new CustomEvent("edit"));
	}
}

customElements.define("focal-point", FocalPoint);
