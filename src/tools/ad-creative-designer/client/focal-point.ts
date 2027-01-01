import type { ImageLayer } from "./api.js";
import { button, find, shadow } from "./element.js";

const center = 50;
const steps: Record<string, [x: number, y: number]> = {
	ArrowLeft: [-1, 0],
	ArrowRight: [1, 0],
	ArrowUp: [0, -1],
	ArrowDown: [0, 1],
};

const modes = { point: "Focal point", finder: "View finder" } as const;
type Mode = keyof typeof modes;
let mode: Mode = "point";

const within = (value: number) =>
	Math.round(Math.min(100, Math.max(0, value)) * 10) / 10;

export class FocalPoint extends HTMLElement {
	#root = shadow(
		this,
		"focal-point.css",
		`<nav aria-label="Ways to position the image"></nav>
		<header><span></span><button type="button" name="reset">Reset to center</button></header>
		<figure><img alt="" draggable="false"><span></span>
			<button type="button" name="point" aria-label="Focal point"></button>
			<button type="button" name="finder" aria-label="Visible part of the image"></button>
		</figure>`,
	);
	#figure = find(this.#root, "figure");
	#picture = find<HTMLImageElement>(this.#root, "img");
	#handles: Record<Mode, HTMLButtonElement> = {
		point: find(this.#root, '[name="point"]'),
		finder: find(this.#root, '[name="finder"]'),
	};
	#tabs = new Map<Mode, HTMLButtonElement>();
	#reset = find<HTMLButtonElement>(this.#root, '[name="reset"]');
	#layer: ImageLayer | undefined;
	#height = 0;
	#grabbed = { x: 0, y: 0 };

	constructor() {
		super();
		for (const name of ["point", "finder"] as const) {
			const tab = button(modes[name], modes[name], () => {
				mode = name;
				this.#draw();
			});
			this.#tabs.set(name, tab);
			find(this.#root, "nav").append(tab);
			this.#handles[name].addEventListener("keydown", (event) => {
				const step = steps[event.key];
				if (!step) return;
				event.preventDefault();
				const { x, y } = this.#focus();
				this.#set(x + step[0], y + step[1]);
			});
		}
		this.#picture.addEventListener("load", () => this.#draw());
		this.#reset.addEventListener("click", () => this.#set(center, center));
		this.#figure.addEventListener("pointerdown", (event) => {
			if (event.button !== 0) return;
			event.preventDefault();
			this.#handles[mode].focus();
			this.#figure.setPointerCapture(event.pointerId);
			this.#figure.dataset.dragging = "";
			const at = this.#at(event);
			const { left, top, width, height } = this.#visible();
			const isInside =
				at.x >= left &&
				at.x <= left + width &&
				at.y >= top &&
				at.y <= top + height;
			this.#grabbed = isInside
				? { x: at.x - left, y: at.y - top }
				: { x: width / 2, y: height / 2 };
			this.#follow(event);
		});
		for (const type of ["pointerup", "pointercancel"])
			this.#figure.addEventListener(type, () =>
				this.#figure.removeAttribute("data-dragging"),
			);
		this.#figure.addEventListener("pointermove", (event) => {
			if (this.#figure.hasPointerCapture(event.pointerId)) this.#follow(event);
		});
	}

	#width = 0;

	show(
		layer: ImageLayer,
		source: string,
		height: number,
		width = layer.width,
	): void {
		this.#width = width;
		this.#layer = layer;
		this.#height = height;
		if (this.#picture.getAttribute("src") !== source)
			this.#picture.setAttribute("src", source);
		this.#draw();
	}

	#focus(): { x: number; y: number } {
		const { focusX = center, focusY = center } = this.#layer ?? {};
		return { x: focusX, y: focusY };
	}

	#visible(): { left: number; top: number; width: number; height: number } {
		const { naturalWidth, naturalHeight } = this.#picture;
		const layer = this.#layer;
		let width = 100;
		let height = 100;
		if (layer && naturalWidth && this.#height && layer.fit !== "contain") {
			const shape = this.#width / this.#height;
			const pictureShape = naturalWidth / naturalHeight;
			width = Math.min(100, (shape / pictureShape) * 100);
			height = Math.min(100, (pictureShape / shape) * 100);
		}
		const { x, y } = this.#focus();
		return {
			left: ((100 - width) * x) / 100,
			top: ((100 - height) * y) / 100,
			width,
			height,
		};
	}

	#draw(): void {
		const { x, y } = this.#focus();
		const { left, top, width, height } = this.#visible();
		const { point, finder } = this.#handles;
		point.hidden = mode !== "point";
		finder.hidden = mode !== "finder";
		this.#figure.dataset.mode = mode;
		for (const [name, tab] of this.#tabs)
			tab.ariaPressed = String(name === mode);
		point.style.left = `${x}%`;
		point.style.top = `${y}%`;
		for (const [name, value] of Object.entries({
			left,
			top,
			right: left + width,
			bottom: top + height,
		}))
			this.#figure.style.setProperty(`--${name}`, `${value}%`);
		const isCentered = x === center && y === center;
		this.#reset.disabled = isCentered;
		const isWhole = width > 99.9 && height > 99.9;
		find(this.#root, "span").textContent =
			mode === "finder" && isWhole
				? "The whole image is visible"
				: isCentered
					? "Centered"
					: `${Math.round(x)}%, ${Math.round(y)}%`;
	}

	#at({ clientX, clientY }: PointerEvent): { x: number; y: number } {
		const { left, top, width, height } = this.#figure.getBoundingClientRect();
		return {
			x: ((clientX - left) / width) * 100,
			y: ((clientY - top) / height) * 100,
		};
	}

	#follow(event: PointerEvent): void {
		const at = this.#at(event);
		if (mode === "point") {
			this.#set(at.x, at.y);
			return;
		}
		const { width, height } = this.#visible();
		const { x, y } = this.#focus();
		const place = (start: number, size: number, current: number) =>
			size > 99.9 ? current : (start / (100 - size)) * 100;
		this.#set(
			place(at.x - this.#grabbed.x, width, x),
			place(at.y - this.#grabbed.y, height, y),
		);
	}

	#set(x: number, y: number): void {
		const layer = this.#layer;
		if (!layer) return;
		layer.focusX = within(x);
		layer.focusY = within(y);
		if (layer.focusX === center && layer.focusY === center) {
			delete layer.focusX;
			delete layer.focusY;
		}
		this.#draw();
		this.dispatchEvent(new CustomEvent("edit"));
	}
}

customElements.define("focal-point", FocalPoint);
