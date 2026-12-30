import type { Layer } from "./api.js";
import { find, shadow } from "./element.js";

type Field = {
	key: string;
	label: string;
	type: "textarea" | "number" | "color" | "font" | "select";
	min?: number;
	options?: [value: string, label: string][];
};

const fonts = [
	"Arial",
	"Arial Black",
	"Avenir Next",
	"Avenir Next Condensed",
	"Futura",
	"Georgia",
	"Helvetica Neue",
	"Impact",
	"Menlo",
	"Times New Roman",
];

const fields: Record<Layer["kind"], Field[]> = {
	text: [
		{ key: "text", label: "Text", type: "textarea" },
		{ key: "font", label: "Font", type: "font" },
		{
			key: "weight",
			label: "Weight",
			type: "select",
			options: [
				["300", "Light"],
				["400", "Regular"],
				["500", "Medium"],
				["600", "Semibold"],
				["700", "Bold"],
				["900", "Black"],
			],
		},
		{ key: "size", label: "Size", type: "number", min: 1 },
		{
			key: "lineHeight",
			label: "Line height",
			type: "number",
			min: 0.1,
		},
		{ key: "color", label: "Color", type: "color" },
		{
			key: "align",
			label: "Text align",
			type: "select",
			options: [
				["left", "Left"],
				["center", "Center"],
				["right", "Right"],
			],
		},
	],
	image: [{ key: "blur", label: "Blur", type: "number", min: 0 }],
};
const placement: Field[] = [
	{ key: "x", label: "X", type: "number" },
	{ key: "y", label: "Y", type: "number" },
	{ key: "width", label: "Width", type: "number", min: 1 },
	{ key: "rotation", label: "Rotation", type: "number" },
];

const edges = ["Left", "Center", "Right", "Top", "Middle", "Bottom"];

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

function createControl({ type, min, options }: Field): Control {
	if (type === "textarea") return document.createElement("textarea");
	if (type === "select") {
		const select = document.createElement("select");
		for (const [value, label] of options ?? [])
			select.add(new Option(label, value));
		return select;
	}
	const input = document.createElement("input");
	input.type = type === "font" ? "text" : type;
	input.required = true;
	if (type === "font") input.setAttribute("list", "fonts");
	if (type === "number") {
		input.step = "any";
		if (min !== undefined) input.min = String(min);
	}
	return input;
}

export class LayerSettings extends HTMLElement {
	#root = shadow(
		this,
		"layer-settings.css",
		`<fieldset><legend>Align on canvas</legend></fieldset>
		<form><h2></h2></form>
		<datalist id="fonts"></datalist>`,
	);
	#controls = new Map<string, Control>();
	#shown = "";

	constructor() {
		super();
		const group = find(this.#root, "fieldset");
		for (const edge of edges) {
			const button = document.createElement("button");
			button.type = "button";
			button.textContent = edge;
			button.addEventListener("click", () =>
				this.dispatchEvent(new CustomEvent("align", { detail: edge })),
			);
			group.append(button);
		}
		find(this.#root, "datalist").append(
			...fonts.map((font) => new Option(font, font)),
		);
		find<HTMLFormElement>(this.#root, "form").addEventListener(
			"submit",
			(event) => event.preventDefault(),
		);
	}

	show(selected: Layer[]): void {
		this.hidden = selected.length === 0;
		const form = find<HTMLFormElement>(this.#root, "form");
		form.hidden = selected.length !== 1;
		const [layer] = selected;
		if (!layer || form.hidden) {
			this.#shown = "";
			return;
		}
		if (this.#shown !== layer.id) this.#build(form, layer);
		for (const [key, control] of this.#controls) {
			if (this.#root.activeElement === control) continue;
			const value = layer[key as keyof Layer] as string | number;
			control.value = String(
				typeof value === "number" ? Math.round(value * 100) / 100 : value,
			);
		}
	}

	focusText(): void {
		const control = this.#controls.get("text");
		if (control instanceof HTMLTextAreaElement) control.select();
	}

	#build(form: HTMLFormElement, layer: Layer): void {
		this.#shown = layer.id;
		this.#controls.clear();
		const heading = find(form, "h2");
		heading.textContent = layer.kind === "text" ? "Text" : "Image";
		form.replaceChildren(
			heading,
			...[...fields[layer.kind], ...placement].map((field) => {
				const control = createControl(field);
				this.#controls.set(field.key, control);
				control.addEventListener("input", () => {
					if (!control.validity.valid) return;
					const numeric = field.type === "number" || field.key === "weight";
					Object.assign(layer, {
						[field.key]: numeric ? Number(control.value) : control.value,
					});
					this.dispatchEvent(new CustomEvent("edit"));
				});
				const label = document.createElement("label");
				label.append(field.label, control);
				return label;
			}),
		);
	}
}

customElements.define("layer-settings", LayerSettings);
