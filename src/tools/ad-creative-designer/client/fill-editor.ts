import type { Fill, Gradient, GradientStop } from "./api.js";
import { button, find, shadow } from "./element.js";

export function gradientOf(
	kind: Gradient["kind"],
	stops: GradientStop[],
): Gradient {
	return kind === "linear"
		? { kind, angle: 135, stops }
		: { kind, x: 50, y: 50, width: 100, height: 100, stops };
}

export function gradientControls(
	gradient: Gradient,
	name: string,
	edited: () => void,
	change: (action: () => void) => void,
): HTMLElement[] {
	const controls: HTMLElement[] = [];
	if (gradient.kind === "linear")
		controls.push(
			slider("Angle", "°", 0, 360, gradient.angle, (value) => {
				gradient.angle = value;
				edited();
			}),
		);
	else
		for (const [key, label, min, max] of [
			["x", "Horizontal position", -50, 150],
			["y", "Vertical position", -50, 150],
			["width", "Width", 1, 300],
			["height", "Height", 1, 300],
		] as const)
			controls.push(
				slider(label, "%", min, max, gradient[key], (value) => {
					gradient[key] = value;
					edited();
				}),
			);

	const stops = document.createElement("ul");
	stops.append(
		...gradient.stops.map((stop) =>
			stopRow(gradient.stops, stop, edited, change),
		),
	);
	controls.push(
		stops,
		button("Add stop", `Add stop to ${name}`, () =>
			change(() => {
				const last = gradient.stops.at(-1) as GradientStop;
				gradient.stops.push({ ...last, position: 100 });
			}),
		),
	);
	return controls;
}

function stopRow(
	stops: GradientStop[],
	stop: GradientStop,
	edited: () => void,
	change: (action: () => void) => void,
): HTMLElement {
	const color = colorInput("Stop color", stop.color, (value) => {
		stop.color = value;
		edited();
	});
	const remove = button("✕", "Remove stop", () =>
		change(() => stops.splice(stops.indexOf(stop), 1)),
	);
	remove.disabled = stops.length <= 2;
	const item = document.createElement("li");
	item.append(
		color,
		slider("At", "%", 0, 100, stop.position, (value) => {
			stop.position = value;
			edited();
		}),
		opacitySlider(stop, edited),
		remove,
	);
	return item;
}

function colorInput(
	label: string,
	value: string,
	apply: (value: string) => void,
): HTMLInputElement {
	const input = document.createElement("input");
	input.type = "color";
	input.ariaLabel = label;
	input.value = value;
	input.addEventListener("input", () => apply(input.value));
	return input;
}

function opacitySlider(
	target: { opacity: number },
	edited: () => void,
): HTMLElement {
	return slider(
		"Opacity",
		"%",
		0,
		100,
		Math.round(target.opacity * 100),
		(value) => {
			target.opacity = value / 100;
			edited();
		},
	);
}

function slider(
	text: string,
	unit: string,
	min: number,
	max: number,
	value: number,
	apply: (value: number) => void,
): HTMLElement {
	const input = document.createElement("input");
	input.type = "range";
	input.min = String(min);
	input.max = String(max);
	input.value = String(value);
	const caption = document.createElement("span");
	const describe = () => {
		caption.textContent = `${text} ${input.value}${unit}`;
	};
	describe();
	input.addEventListener("input", () => {
		describe();
		apply(Number(input.value));
	});
	const label = document.createElement("label");
	label.append(caption, input);
	return label;
}

function convert(fill: Fill, kind: Fill["kind"]): Fill {
	if (fill.kind === "solid") {
		if (kind === "solid") return fill;
		const { color, opacity } = fill;
		return gradientOf(kind, [
			{ color, opacity, position: 0 },
			{ color, opacity: 0, position: 100 },
		]);
	}
	if (kind !== "solid") return gradientOf(kind, fill.stops);
	const { color, opacity } = fill.stops.reduce((best, stop) =>
		stop.opacity > best.opacity ? stop : best,
	);
	return { kind, color, opacity };
}

function same(a: unknown, b: unknown): boolean {
	if (typeof a !== "object" || typeof b !== "object" || !a || !b)
		return a === b;
	const keys = Object.keys(a);
	return (
		keys.length === Object.keys(b).length &&
		keys.every((key) =>
			same(
				(a as Record<string, unknown>)[key],
				(b as Record<string, unknown>)[key],
			),
		)
	);
}

export class FillEditor extends HTMLElement {
	#root = shadow(
		this,
		"fill-editor.css",
		`<select aria-label="Fill type">
			<option value="solid">Solid</option>
			<option value="linear">Linear gradient</option>
			<option value="radial">Radial gradient</option>
		</select>
		<fieldset></fieldset>`,
	);
	#select = find<HTMLSelectElement>(this.#root, "select");
	#fill: Fill | undefined;

	constructor() {
		super();
		this.#select.addEventListener("change", () => {
			if (!this.#fill) return;
			this.#fill = convert(this.#fill, this.#select.value as Fill["kind"]);
			this.#build();
			this.#changed();
		});
	}

	show(fill: Fill): void {
		if (same(fill, this.#fill)) return;
		this.#fill = structuredClone(fill);
		this.#build();
	}

	#changed(): void {
		this.dispatchEvent(
			new CustomEvent("change", { detail: structuredClone(this.#fill) }),
		);
	}

	#build(): void {
		const fill = this.#fill;
		if (!fill) return;
		this.#select.value = fill.kind;
		const edited = () => this.#changed();
		let controls: HTMLElement[];
		if (fill.kind === "solid") {
			const label = document.createElement("label");
			label.append(
				"Color",
				colorInput("Color", fill.color, (value) => {
					fill.color = value;
					edited();
				}),
			);
			controls = [label, opacitySlider(fill, edited)];
		} else
			controls = gradientControls(fill, "gradient", edited, (action) => {
				action();
				this.#build();
				edited();
			});
		find(this.#root, "fieldset").replaceChildren(...controls);
	}
}

customElements.define("fill-editor", FillEditor);
