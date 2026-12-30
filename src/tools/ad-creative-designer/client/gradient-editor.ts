import type { Gradient, GradientStop } from "./api.js";
import { find, shadow } from "./element.js";
import {
	activeStop,
	addStop,
	fewestStops,
	pickStop,
	removeStop,
	toPosition,
} from "./gradient.js";
import { angleOf, type Box, lineOf, toCss, turnTo } from "./gradient-line.js";

export class GradientEditor extends HTMLElement {
	#root = shadow(
		this,
		"gradient-editor.css",
		`<label><span></span><input type="range" name="angle" min="0" max="360"></label>
		<p>Click the bar to add a color. Drag a color to move it.</p>
		<div role="group" aria-label="Gradient colors"></div>
		<fieldset>
			<label>Color<input type="color" name="color"></label>
			<label>Position %<input type="number" name="position" min="0" max="100" required></label>
			<label>Opacity %<input type="number" name="opacity" min="0" max="100" required></label>
			<button type="button" name="remove" aria-label="Remove color" title="Remove color">✕</button>
		</fieldset>`,
	);
	#bar = find(this.#root, "div");
	#angle = this.#input("angle");
	#color = this.#input("color");
	#position = this.#input("position");
	#opacity = this.#input("opacity");
	#remove = find<HTMLButtonElement>(this.#root, "button");
	#gradient: Gradient | undefined;
	#box: Box = { width: 1, height: 1 };

	constructor() {
		super();
		this.#on(this.#angle, (gradient, value) => {
			turnTo(gradient, this.#box, Number(value));
		});
		this.#on(this.#color, (gradient, value) => {
			activeStop(gradient).color = value;
		});
		this.#on(this.#position, (gradient, value) => {
			activeStop(gradient).position = Number(value);
		});
		this.#on(this.#opacity, (gradient, value) => {
			activeStop(gradient).opacity = Number(value) / 100;
		});
		this.#remove.addEventListener("click", () =>
			this.#change((gradient) => removeStop(gradient, activeStop(gradient))),
		);
		this.#bar.addEventListener("pointerdown", (event) => this.#press(event));
		this.#bar.addEventListener("keydown", (event) => this.#nudge(event));
	}

	show(gradient: Gradient, box: Box): void {
		this.#box = box;
		this.#gradient = gradient;
		const { stops } = gradient;
		const active = activeStop(gradient);
		const isLinear = gradient.kind === "linear";
		find(this.#root, "label").hidden = !isLinear;
		if (isLinear) {
			const angle = angleOf(lineOf(gradient, box));
			this.#fill(this.#angle, String(angle));
			find(this.#root, "span").textContent = `Angle ${Math.round(angle)}°`;
		}
		this.#fill(this.#color, active.color);
		this.#fill(this.#position, String(Math.round(active.position)));
		this.#fill(this.#opacity, String(Math.round(active.opacity * 100)));
		this.#remove.disabled = stops.length <= fewestStops;
		this.#bar.style.setProperty(
			"--gradient",
			toCss({ kind: "linear", angle: 90, stops }, box),
		);
		while (this.#bar.children.length > stops.length)
			this.#bar.lastElementChild?.remove();
		while (this.#bar.children.length < stops.length) {
			const pin = document.createElement("button");
			pin.type = "button";
			this.#bar.append(pin);
		}
		stops.forEach((stop, index) => {
			const pin = this.#bar.children[index] as HTMLButtonElement;
			pin.style.left = `${stop.position}%`;
			pin.style.background = stop.color;
			pin.ariaPressed = String(stop === active);
			pin.ariaLabel = `Color ${stop.color} at ${Math.round(stop.position)}%`;
			pin.title = pin.ariaLabel;
		});
	}

	#input(name: string): HTMLInputElement {
		return find<HTMLInputElement>(this.#root, `[name="${name}"]`);
	}

	#fill(input: HTMLInputElement, value: string): void {
		const isTyping =
			input.type === "number" && this.#root.activeElement === input;
		if (!isTyping && input.value !== value) input.value = value;
	}

	#on(
		input: HTMLInputElement,
		apply: (gradient: Gradient, value: string) => void,
	): void {
		input.addEventListener("input", () => {
			if (input.validity.valid)
				this.#change((gradient) => apply(gradient, input.value));
		});
	}

	#change(action: (gradient: Gradient) => void): void {
		if (!this.#gradient) return;
		action(this.#gradient);
		this.show(this.#gradient, this.#box);
		this.dispatchEvent(new CustomEvent("edit"));
	}

	#stopOf(target: EventTarget | null): GradientStop | undefined {
		const index = [...this.#bar.children].indexOf(target as Element);
		return this.#gradient?.stops[index];
	}

	#press(event: PointerEvent): void {
		if (event.button !== 0) return;
		event.preventDefault();
		const positionAt = ({ clientX }: PointerEvent) => {
			const { left, width } = this.#bar.getBoundingClientRect();
			return toPosition(((clientX - left) / width) * 100);
		};
		let stop = this.#stopOf(event.target);
		this.#change((gradient) => {
			if (stop) pickStop(gradient, stop);
			else stop = addStop(gradient, positionAt(event));
		});
		const index = this.#gradient?.stops.indexOf(stop!) ?? 0;
		(this.#bar.children[index] as HTMLElement).focus();
		const grabbed = stop!.position - positionAt(event);
		this.#bar.setPointerCapture(event.pointerId);
		const end = new AbortController();
		this.#bar.addEventListener(
			"pointermove",
			(move) =>
				this.#change(() => {
					stop!.position = toPosition(positionAt(move) + grabbed);
				}),
			{ signal: end.signal },
		);
		for (const type of ["pointerup", "pointercancel"])
			this.#bar.addEventListener(type, () => end.abort(), {
				signal: end.signal,
			});
	}

	#nudge(event: KeyboardEvent): void {
		const stop = this.#stopOf(event.target);
		if (!stop) return;
		const by = { ArrowLeft: -1, ArrowRight: 1 }[event.key] ?? 0;
		if (!by && event.key !== "Enter" && event.key !== " ") return;
		event.preventDefault();
		this.#change((gradient) => {
			pickStop(gradient, stop);
			stop.position = toPosition(stop.position + by);
		});
	}
}

customElements.define("gradient-editor", GradientEditor);
