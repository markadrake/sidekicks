import type {
	AnyLayer,
	Border,
	Fill,
	GroupLayer,
	ImageLayer,
	PatternLayer,
	ShapeLayer,
	TextLayer,
} from "./api.js";
import { button, find, shadow } from "./element.js";
import type { FillEditor } from "./fill-editor.js";
import "./fill-editor.js";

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

const edges = ["Left", "Center", "Right", "Top", "Middle", "Bottom"];

const headings: Record<AnyLayer["kind"], string> = {
	text: "Text",
	image: "Image",
	shape: "Shape",
	pattern: "Pattern",
	group: "Group",
};

const ink = "#1d2b36";
const solid = (color: string): Fill => ({ kind: "solid", color, opacity: 1 });

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
type Attributes = {
	type?: string;
	min?: number;
	max?: number;
	step?: number | "any";
	required?: boolean;
};

function labelled(text: string, control: Control): HTMLLabelElement {
	const label = document.createElement("label");
	label.append(text, control);
	return label;
}

function group(...children: (Node | string)[]): HTMLDivElement {
	const element = document.createElement("div");
	element.append(...children);
	return element;
}

function section(title: string, ...children: Node[]): HTMLDetailsElement {
	const summary = document.createElement("summary");
	summary.textContent = title;
	const details = document.createElement("details");
	details.append(summary, group(...children));
	return details;
}

export class LayerSettings extends HTMLElement {
	#root = shadow(
		this,
		"layer-settings.css",
		`<fieldset><legend>Align on canvas</legend></fieldset>
		<form></form>
		<datalist id="fonts"></datalist>`,
	);
	#syncs: (() => void)[] = [];
	#position: HTMLElement[] = [];
	#text: HTMLTextAreaElement | undefined;
	#shown: AnyLayer | undefined;

	constructor() {
		super();
		const fieldset = find(this.#root, "fieldset");
		for (const edge of edges) {
			const element = document.createElement("button");
			element.type = "button";
			element.textContent = edge;
			element.addEventListener("click", () =>
				this.dispatchEvent(new CustomEvent("align", { detail: edge })),
			);
			fieldset.append(element);
		}
		find(this.#root, "datalist").append(
			...fonts.map((font) => new Option(font, font)),
		);
		find<HTMLFormElement>(this.#root, "form").addEventListener(
			"submit",
			(event) => event.preventDefault(),
		);
	}

	show(selected: AnyLayer[], isChild = false): void {
		this.hidden = selected.length === 0;
		find(this.#root, "fieldset").hidden = isChild;
		const form = find<HTMLFormElement>(this.#root, "form");
		form.hidden = selected.length !== 1;
		const [layer] = selected;
		if (!layer || form.hidden) {
			this.#shown = undefined;
			return;
		}
		if (this.#shown !== layer) this.#build(form, layer);
		for (const element of this.#position) element.hidden = isChild;
		this.#refresh();
	}

	focusText(): void {
		this.#text?.select();
	}

	#refresh(): void {
		for (const sync of this.#syncs) sync();
	}

	#edited(): void {
		this.#refresh();
		this.dispatchEvent(new CustomEvent("edit"));
	}

	#build(form: HTMLFormElement, layer: AnyLayer): void {
		this.#shown = layer;
		this.#syncs = [];
		this.#text = undefined;
		const heading = document.createElement("h2");
		heading.textContent = headings[layer.kind];
		this.#position = [
			this.#number(
				"X",
				{},
				() => layer.x,
				(value) => {
					layer.x = value;
				},
			),
			this.#number(
				"Y",
				{},
				() => layer.y,
				(value) => {
					layer.y = value;
				},
			),
		];
		const placement = [
			...this.#position,
			this.#number(
				"Width",
				{ min: 1 },
				() => layer.width,
				(value) => {
					layer.width = value;
				},
			),
			...(layer.kind === "shape" || layer.kind === "pattern"
				? [
						this.#number(
							"Height",
							{ min: 1 },
							() => layer.height,
							(value) => {
								layer.height = value;
							},
						),
					]
				: []),
			this.#number(
				"Rotation",
				{},
				() => layer.rotation,
				(value) => {
					layer.rotation = value;
				},
			),
		];
		form.replaceChildren(
			heading,
			...this.#fields(layer, [group(...placement)]),
		);
	}

	#fields(layer: AnyLayer, placement: HTMLElement[]): HTMLElement[] {
		switch (layer.kind) {
			case "text":
				return this.#textFields(layer, placement);
			case "image":
				return this.#imageFields(layer, placement);
			case "shape":
				return this.#shapeFields(layer, placement);
			case "pattern":
				return this.#patternFields(layer, placement);
			case "group":
				return this.#groupFields(layer, placement);
		}
	}

	#textFields(layer: TextLayer, placement: HTMLElement[]): HTMLElement[] {
		const text = document.createElement("textarea");
		text.required = true;
		this.#text = text;
		return [
			this.#bind(
				"Text",
				text,
				() => layer.text,
				(value) => {
					layer.text = value;
				},
			),
			this.#font(layer),
			this.#select(
				"Weight",
				[
					["300", "Light"],
					["400", "Regular"],
					["500", "Medium"],
					["600", "Semibold"],
					["700", "Bold"],
					["900", "Black"],
				],
				() => String(layer.weight),
				(value) => {
					layer.weight = Number(value);
				},
			),
			this.#number(
				"Size",
				{ min: 1 },
				() => layer.size,
				(value) => {
					layer.size = value;
				},
			),
			this.#number(
				"Line height",
				{ min: 0.1 },
				() => layer.lineHeight,
				(value) => {
					layer.lineHeight = value;
				},
			),
			this.#color(
				"Color",
				() => layer.color,
				(value) => {
					layer.color = value;
				},
			),
			this.#select(
				"Text align",
				[
					["left", "Left"],
					["center", "Center"],
					["right", "Right"],
				],
				() => layer.align,
				(value) => {
					layer.align = value as TextLayer["align"];
				},
			),
			...placement,
			this.#placeholder(layer),
			this.#highlights(layer),
			this.#box(layer),
		];
	}

	#imageFields(layer: ImageLayer, placement: HTMLElement[]): HTMLElement[] {
		const crop = group(
			this.#number(
				"Height",
				{ min: 1 },
				() => layer.height ?? layer.width,
				(value) => {
					layer.height = value;
				},
			),
			this.#number(
				"Focus X",
				{ min: 0, max: 100 },
				() => layer.focusX ?? 50,
				(value) => {
					layer.focusX = value;
				},
			),
			this.#number(
				"Focus Y",
				{ min: 0, max: 100 },
				() => layer.focusY ?? 50,
				(value) => {
					layer.focusY = value;
				},
			),
		);
		return [
			this.#number(
				"Blur",
				{ min: 0 },
				() => layer.blur,
				(value) => {
					layer.blur = value;
				},
			),
			this.#cornerRadius(layer),
			...placement,
			this.#placeholder(layer),
			this.#toggle(
				"Crop",
				crop,
				() => layer.height !== undefined,
				(on) => {
					if (on) layer.height = Math.round(layer.width);
					else delete layer.height;
				},
			),
			crop,
			this.#borderSection(layer),
		];
	}

	#shapeFields(layer: ShapeLayer, placement: HTMLElement[]): HTMLElement[] {
		return [
			this.#select(
				"Shape",
				[
					["rectangle", "Rectangle"],
					["ellipse", "Ellipse"],
				],
				() => layer.shape,
				(value) => {
					layer.shape = value as ShapeLayer["shape"];
				},
			),
			this.#cornerRadius(layer),
			...placement,
			group(
				"Fill",
				this.#fill(
					() => layer.fill,
					(fill) => {
						layer.fill = fill;
					},
				),
			),
			this.#borderSection(layer),
		];
	}

	#patternFields(layer: PatternLayer, placement: HTMLElement[]): HTMLElement[] {
		const caption = document.createElement("span");
		const density = document.createElement("input");
		density.type = "range";
		density.min = "0";
		density.max = "100";
		const slider = this.#bind(
			"",
			density,
			() => Math.round(layer.density * 100),
			(value) => {
				layer.density = Number(value) / 100;
			},
		);
		slider.prepend(caption);
		this.#syncs.push(() => {
			caption.textContent = `Density ${Math.round(layer.density * 100)}%`;
		});

		const colors = this.#list(
			() => layer.colors.map((_, index) => index),
			(index) => {
				const name = `Color ${index + 1}`;
				const input = document.createElement("input");
				input.type = "color";
				input.ariaLabel = name;
				this.#watch(
					input,
					() => layer.colors[index] ?? ink,
					(value) => {
						layer.colors[index] = value;
					},
				);
				const remove = button("✕", `Remove ${name}`, () => {
					layer.colors.splice(index, 1);
					this.#edited();
				});
				this.#syncs.push(() => {
					remove.disabled = layer.colors.length <= 1;
				});
				const item = document.createElement("li");
				item.append(input, remove);
				return item;
			},
		);

		return [
			...placement,
			this.#number(
				"Tile size",
				{ min: 20 },
				() => layer.tileSize,
				(value) => {
					layer.tileSize = value;
				},
			),
			this.#number(
				"Border depth",
				{ min: 0, step: 1 },
				() => layer.border,
				(value) => {
					layer.border = value;
				},
			),
			group(slider),
			this.#number(
				"Seed",
				{ step: 1 },
				() => layer.seed,
				(value) => {
					layer.seed = value;
				},
			),
			button("Shuffle", "Shuffle the arrangement", () => {
				layer.seed = Math.floor(Math.random() * 1_000_000);
				this.#edited();
			}),
			group(
				"Colors",
				colors,
				button("Add color", "Add color", () => {
					layer.colors.push(layer.colors.at(-1) ?? ink);
					this.#edited();
				}),
			),
		];
	}

	#groupFields(
		layer: Pick<
			GroupLayer,
			| "direction"
			| "gap"
			| "padding"
			| "align"
			| "fill"
			| "cornerRadius"
			| "border"
		>,
		placement: HTMLElement[],
	): HTMLElement[] {
		const fill = group(
			this.#fill(
				() => layer.fill,
				(value) => {
					layer.fill = value;
				},
			),
		);
		return [
			this.#select(
				"Direction",
				[
					["column", "Column"],
					["row", "Row"],
				],
				() => layer.direction,
				(value) => {
					layer.direction = value as GroupLayer["direction"];
				},
			),
			this.#select(
				"Align",
				[
					["start", "Start"],
					["center", "Center"],
					["end", "End"],
				],
				() => layer.align,
				(value) => {
					layer.align = value as GroupLayer["align"];
				},
			),
			this.#number(
				"Gap",
				{ min: 0 },
				() => layer.gap,
				(value) => {
					layer.gap = value;
				},
			),
			this.#number(
				"Padding",
				{ min: 0 },
				() => layer.padding,
				(value) => {
					layer.padding = value;
				},
			),
			this.#cornerRadius(layer),
			...placement,
			section(
				"Fill",
				this.#toggle(
					"Show fill",
					fill,
					() => layer.fill !== undefined,
					(on) => {
						if (on) layer.fill = solid("#ffffff");
						else delete layer.fill;
					},
				),
				fill,
			),
			this.#borderSection(layer),
		];
	}

	#font(layer: TextLayer): HTMLElement {
		const input = document.createElement("input");
		input.required = true;
		input.setAttribute("list", "fonts");
		return this.#bind(
			"Font",
			input,
			() => layer.font,
			(value) => {
				layer.font = value;
			},
		);
	}

	#placeholder(layer: TextLayer | ImageLayer): HTMLElement {
		return this.#bind(
			"Placeholder name",
			document.createElement("input"),
			() => layer.placeholder ?? "",
			(value) => {
				if (value) layer.placeholder = value;
				else delete layer.placeholder;
			},
		);
	}

	#highlights(layer: TextLayer): HTMLElement {
		const list = this.#list(
			() => layer.highlights ?? [],
			(index) => {
				const highlight = layer.highlights?.[index];
				const item = document.createElement("li");
				if (!highlight) return item;
				const phrase = document.createElement("input");
				phrase.required = true;
				item.append(
					this.#bind(
						"Phrase",
						phrase,
						() => highlight.text,
						(value) => {
							highlight.text = value;
						},
					),
					button("✕", "Remove highlight", () => {
						layer.highlights?.splice(index, 1);
						if (!layer.highlights?.length) delete layer.highlights;
						this.#edited();
					}),
					this.#fill(
						() => highlight.fill,
						(fill) => {
							highlight.fill = fill;
						},
					),
				);
				return item;
			},
		);
		return section(
			"Highlights",
			list,
			button("Add highlight", "Add highlight", () => {
				layer.highlights ??= [];
				layer.highlights.push({
					text: layer.text.trim().split(/\s+/)[0] || "text",
					fill: solid("#0b6e4f"),
				});
				this.#edited();
			}),
		);
	}

	#box(layer: TextLayer): HTMLElement {
		const fields = group(
			this.#number(
				"Padding",
				{ min: 0 },
				() => layer.box?.padding ?? 0,
				(value) => {
					if (layer.box) layer.box.padding = value;
				},
			),
			this.#number(
				"Corner radius",
				{ min: 0 },
				() => layer.box?.cornerRadius ?? 0,
				(value) => {
					if (layer.box) layer.box.cornerRadius = value;
				},
			),
			group(
				"Fill",
				this.#fill(
					() => layer.box?.fill,
					(fill) => {
						if (layer.box) layer.box.fill = fill;
					},
				),
			),
			...this.#border(() => layer.box),
		);
		return section(
			"Box",
			this.#toggle(
				"Show box",
				fields,
				() => layer.box !== undefined,
				(on) => {
					if (on)
						layer.box = {
							padding: 24,
							cornerRadius: 16,
							fill: solid("#ffffff"),
						};
					else delete layer.box;
				},
			),
			fields,
		);
	}

	#cornerRadius(layer: { cornerRadius?: number }): HTMLElement {
		return this.#number(
			"Corner radius",
			{ min: 0 },
			() => layer.cornerRadius ?? 0,
			(value) => {
				layer.cornerRadius = value;
			},
		);
	}

	#borderSection(layer: { border?: Border }): HTMLElement {
		return section("Border", ...this.#border(() => layer));
	}

	#border(owner: () => { border?: Border } | undefined): HTMLElement[] {
		let color = owner()?.border?.color ?? ink;
		return [
			this.#number(
				"Border width",
				{ min: 0 },
				() => owner()?.border?.width ?? 0,
				(width) => {
					const target = owner();
					if (!target) return;
					color = target.border?.color ?? color;
					if (width > 0) target.border = { width, color };
					else delete target.border;
				},
			),
			this.#color(
				"Border color",
				() => owner()?.border?.color ?? color,
				(value) => {
					color = value;
					const border = owner()?.border;
					if (border) border.color = value;
				},
			),
		];
	}

	#watch(
		control: Control,
		get: () => string | number,
		set: (value: string) => void,
	): void {
		control.addEventListener("input", () => {
			if (!control.validity.valid) return;
			set(control.value);
			this.#edited();
		});
		this.#syncs.push(() => {
			if (this.#root.activeElement === control) return;
			const value = get();
			control.value = String(
				typeof value === "number" ? Math.round(value * 100) / 100 : value,
			);
		});
	}

	#bind(
		text: string,
		control: Control,
		get: () => string | number,
		set: (value: string) => void,
	): HTMLLabelElement {
		this.#watch(control, get, set);
		return labelled(text, control);
	}

	#number(
		text: string,
		{ min, max, step = "any" }: Attributes,
		get: () => number,
		set: (value: number) => void,
	): HTMLLabelElement {
		const input = document.createElement("input");
		input.type = "number";
		input.required = true;
		input.step = String(step);
		if (min !== undefined) input.min = String(min);
		if (max !== undefined) input.max = String(max);
		return this.#bind(text, input, get, (value) => set(Number(value)));
	}

	#color(
		text: string,
		get: () => string,
		set: (value: string) => void,
	): HTMLLabelElement {
		const input = document.createElement("input");
		input.type = "color";
		return this.#bind(text, input, get, set);
	}

	#select(
		text: string,
		options: [value: string, label: string][],
		get: () => string,
		set: (value: string) => void,
	): HTMLLabelElement {
		const select = document.createElement("select");
		for (const [value, label] of options) select.add(new Option(label, value));
		return this.#bind(text, select, get, set);
	}

	#toggle(
		text: string,
		fields: HTMLElement,
		get: () => boolean,
		set: (on: boolean) => void,
	): HTMLLabelElement {
		const input = document.createElement("input");
		input.type = "checkbox";
		input.addEventListener("input", () => {
			set(input.checked);
			this.#edited();
		});
		this.#syncs.push(() => {
			input.checked = get();
			fields.hidden = !input.checked;
		});
		const label = document.createElement("label");
		label.append(input, text);
		return label;
	}

	#fill(get: () => Fill | undefined, set: (fill: Fill) => void): FillEditor {
		const editor = document.createElement("fill-editor") as FillEditor;
		let shown: Fill | undefined;
		editor.addEventListener("change", (event) => {
			shown = (event as CustomEvent<Fill>).detail;
			set(shown);
			this.#edited();
		});
		this.#syncs.push(() => {
			const fill = get();
			if (!fill || fill === shown) return;
			shown = fill;
			editor.show(fill);
		});
		return editor;
	}

	#list(
		keys: () => unknown[],
		row: (index: number) => HTMLElement,
	): HTMLUListElement {
		const list = document.createElement("ul");
		let shown: unknown[] = [];
		let syncs: (() => void)[] = [];
		this.#syncs.push(() => {
			const next = keys();
			if (
				next.length !== shown.length ||
				next.some((key, index) => key !== shown[index])
			) {
				shown = [...next];
				const outer = this.#syncs;
				syncs = [];
				this.#syncs = syncs;
				list.replaceChildren(...shown.map((_, index) => row(index)));
				this.#syncs = outer;
			}
			for (const sync of syncs) sync();
		});
		return list;
	}
}

customElements.define("layer-settings", LayerSettings);
