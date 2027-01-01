import type {
	BoxLayer,
	GradientLayer,
	GroupLayer,
	IconLayer,
	ImageLayer,
	Layer,
	LineLayer,
	RiveArtboard,
	RiveLayer,
	RiveValue,
	TextLayer,
	TypeStyle,
} from "./api.js";
import { isGroup } from "./group.js";
import { button, find, icon, shadow } from "./element.js";
import { withFill } from "./gradient.js";
import { angleOf } from "./gradient-line.js";
import { newSeed, placeLine, pointsOf } from "./line-stroke.js";
import type { FocalPoint } from "./focal-point.js";
import "./focal-point.js";
import type { FontBrowser } from "./font-browser.js";
import "./font-browser.js";
import type { GradientEditor } from "./gradient-editor.js";
import "./gradient-editor.js";
import type { WordBox } from "./render.js";
import type { TextColors } from "./text-colors.js";
import "./text-colors.js";
import { frameTime, playbackFrame } from "./rive-draw.js";
import { followEdit } from "./text-parts.js";

const edges = ["Left", "Right", "Top", "Bottom"];
const textAligns = [
	["left", "Left", "M21 5H3 M15 12H3 M17 19H3"],
	["center", "Center", "M21 5H3 M17 12H7 M19 19H5"],
	["right", "Right", "M21 5H3 M21 12H9 M21 19H7"],
] as const;
const fits: [NonNullable<RiveLayer["fit"]>, string][] = [
	["contain", "Contain"],
	["cover", "Cover"],
	["fill", "Fill"],
	["fitWidth", "Fit width"],
	["fitHeight", "Fit height"],
	["none", "Actual size"],
	["scaleDown", "Scale down"],
];
const alignments: [NonNullable<RiveLayer["alignment"]>, string][] = [
	["topLeft", "Top left"],
	["topCenter", "Top"],
	["topRight", "Top right"],
	["centerLeft", "Left"],
	["center", "Center"],
	["centerRight", "Right"],
	["bottomLeft", "Bottom left"],
	["bottomCenter", "Bottom"],
	["bottomRight", "Bottom right"],
];
type RiveField = {
	target: "textRun" | "property";
	name: string;
	kind: "text" | "number" | "boolean" | "color";
	own: string | number | boolean | undefined;
};

const riveFieldsOf = ({ textRuns, properties }: RiveArtboard): RiveField[] => [
	...textRuns.map(
		({ name, text }): RiveField => ({
			target: "textRun",
			name,
			kind: "text",
			own: text,
		}),
	),
	...properties.map(
		(property): RiveField => ({
			target: "property",
			name: property.name,
			kind: property.type,
			own: property[property.type],
		}),
	),
];

const isFor = (value: RiveValue, { target, name }: RiveField) =>
	target === "textRun"
		? "textRun" in value && value.textRun === name
		: "property" in value && value.property === name;

const locks = {
	lockCenterX: "Horizontal",
	lockCenterY: "Vertical",
} as const;
type Lock = keyof typeof locks;

const headings: Record<Layer["kind"], string> = {
	text: "Text",
	image: "Image",
	rive: "Rive",
	gradient: "Gradient",
	line: "Line",
	box: "Box",
	icon: "Icon",
	group: "Group",
};

type StyleSet = {
	isBrand: boolean;
	heading: HTMLHeadingElement;
	empty: HTMLParagraphElement;
	list: HTMLUListElement;
};

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
type Attributes = {
	type?: string;
	min?: number;
	max?: number;
	step?: number | "any";
	required?: boolean;
};

function labelled(text: string, control: HTMLElement): HTMLLabelElement {
	const label = document.createElement("label");
	label.append(text, control);
	return label;
}

function stepBy(value: number, delta: number): number {
	return Math.round((value + delta) * 1e10) / 1e10;
}

function group(...children: (Node | string)[]): HTMLDivElement {
	const element = document.createElement("div");
	element.append(...children);
	return element;
}

export class LayerSettings extends HTMLElement {
	#root = shadow(
		this,
		"layer-settings.css",
		`<nav aria-label="Alignment">
			<fieldset><legend>Center on canvas</legend></fieldset>
			<fieldset><legend>Align to edge</legend></fieldset>
		</nav>
		<button type="button" name="group">Group</button>
		<form></form>
		<font-browser></font-browser>`,
	);
	#browser = find<FontBrowser>(this.#root, "font-browser");
	heightOf: (layer: Layer) => number = () => 0;
	widthOf: (layer: Layer) => number = () => 0;
	isChild: (layer: Layer) => boolean = () => false;
	sourceOf: (layer: ImageLayer) => string = () => "";
	colorableOf: (layer: IconLayer) => boolean = () => false;
	loadFont: (name: string) => Promise<boolean> = async () => false;
	playingOf: (layer: RiveLayer) => boolean = () => false;
	artboardsOf: (layer: RiveLayer) => Promise<RiveArtboard[]> = async () => [];
	spanOf: (layer: RiveLayer) => { fps: number; frames: number } = () => ({
		fps: 0,
		frames: 0,
	});
	#syncs: (() => void)[] = [];
	#clockTime: number | undefined;
	#locks = new Map<Lock, HTMLButtonElement>();
	#edges = new Map<string, HTMLButtonElement>();
	#selected: Layer[] = [];
	#text: HTMLTextAreaElement | undefined;
	#colors: TextColors | undefined;
	#shown: Layer | undefined;
	#sharedText = false;
	#styles: TypeStyle[] = [];
	#brand: { name: string; typeStyles: TypeStyle[] } | undefined;
	#styleSets: StyleSet[] = [];

	constructor() {
		super();
		for (const lock of ["lockCenterX", "lockCenterY"] as const) {
			const element = button(
				locks[lock],
				`Lock to the ${locks[lock].toLowerCase()} center`,
				() => this.#toggleLock(lock),
			);
			this.#locks.set(lock, element);
			find(this.#root, "fieldset").append(element);
		}
		for (const edge of edges) {
			const element = button(edge, `Align to edge: ${edge}`, () =>
				this.dispatchEvent(new CustomEvent("align", { detail: edge })),
			);
			this.#edges.set(edge, element);
			find(this.#root, "fieldset:last-child").append(element);
		}
		find<HTMLFormElement>(this.#root, "form").addEventListener(
			"submit",
			(event) => event.preventDefault(),
		);
		find(this.#root, '[name="group"]').addEventListener("click", () =>
			this.dispatchEvent(new CustomEvent("group")),
		);
		this.#browser.load = (name) => this.loadFont(name);
		this.#browser.addEventListener("pick", (event) => {
			const font = (event as CustomEvent<string>).detail;
			if (this.#sharedText) {
				this.#each((layer) => {
					layer.font = font;
				});
				this.#edited();
				return;
			}
			const layer = this.#shown;
			if (layer?.kind !== "text") return;
			layer.font = font;
			this.#edited();
		});
	}

	show(selected: Layer[]): void {
		this.hidden = selected.length === 0;
		this.#selected = selected;
		const isInside = selected.some((layer) => this.isChild(layer));
		find(this.#root, "nav").hidden = !this.#selected.length || isInside;
		find(this.#root, "fieldset").hidden = selected.some(
			(layer) => layer.kind === "group",
		);
		find(this.#root, '[name="group"]').hidden =
			selected.length < 2 ||
			isInside ||
			selected.some(
				(layer) => layer.kind === "group" && layer.children.some(isGroup),
			);
		this.#showLocks();
		const form = find<HTMLFormElement>(this.#root, "form");
		const texts = this.#texts();
		const sharedText = texts.length > 1 && texts.length === selected.length;
		const [layer] = selected;
		form.hidden = !sharedText && selected.length !== 1;
		if (form.hidden || (layer?.kind !== "text" && !sharedText))
			this.#browser.close();
		if (form.hidden) {
			this.#shown = undefined;
			this.#sharedText = false;
			return;
		}
		if (sharedText) {
			if (!this.#sharedText) this.#buildSharedText(form);
			this.#shown = undefined;
			this.#sharedText = true;
			this.#refresh();
			return;
		}
		this.#sharedText = false;
		if (this.#shown !== layer) this.#build(form, layer!);
		this.#refresh();
	}

	#texts(): TextLayer[] {
		return this.#selected.filter((layer) => layer.kind === "text");
	}

	#same<T>(read: (layer: TextLayer) => T): T | undefined {
		const layers = this.#texts();
		if (!layers.length) return undefined;
		const first = read(layers[0]);
		return layers.every((layer) => Object.is(read(layer), first))
			? first
			: undefined;
	}

	#each(apply: (layer: TextLayer) => void): void {
		for (const layer of this.#texts()) apply(layer);
	}

	#buildSharedText(form: HTMLFormElement): void {
		this.#syncs = [];
		this.#text = undefined;
		this.#colors = undefined;
		this.#clockTime = undefined;
		const heading = document.createElement("h2");
		heading.textContent = "Text";
		const placement = [
			this.#position(
				"X",
				() => this.#texts().every((layer) => layer.lockCenterX),
				() => this.#same((layer) => layer.x) ?? 0,
				(value) =>
					this.#each((layer) => {
						layer.x = value;
					}),
				undefined,
				() => this.#same((layer) => layer.x) === undefined,
			),
			this.#position(
				"Y",
				() => this.#texts().every((layer) => layer.lockCenterY),
				() => this.#same((layer) => layer.y) ?? 0,
				(value) =>
					this.#each((layer) => {
						layer.y = value;
					}),
				undefined,
				() => this.#same((layer) => layer.y) === undefined,
			),
			this.#position(
				"Width",
				() => false,
				() => this.#same((layer) => layer.width) ?? 1,
				(value) =>
					this.#each((layer) => {
						layer.width = value;
					}),
				1,
				() => this.#same((layer) => layer.width) === undefined,
			),
			this.#number(
				"Rotation",
				{},
				() => this.#same((layer) => layer.rotation) ?? 0,
				(value) =>
					this.#each((layer) => {
						layer.rotation = value;
					}),
				() => this.#same((layer) => layer.rotation) === undefined,
			),
		];
		const turnOn = (pressed: boolean) => !pressed;
		form.replaceChildren(
			heading,
			this.#fontShared(),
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
				() => String(this.#same((layer) => layer.weight) ?? ""),
				(value) =>
					this.#each((layer) => {
						layer.weight = Number(value);
					}),
				() => this.#same((layer) => layer.weight) === undefined,
			),
			this.#number(
				"Size",
				{ min: 1 },
				() => this.#same((layer) => layer.size) ?? 1,
				(value) =>
					this.#each((layer) => {
						layer.size = value;
					}),
				() => this.#same((layer) => layer.size) === undefined,
			),
			this.#number(
				"Max height",
				{ min: 0 },
				() => this.#same((layer) => layer.maxHeight ?? 0) ?? 0,
				(value) =>
					this.#each((layer) => {
						if (value >= 1) layer.maxHeight = value;
						else delete layer.maxHeight;
					}),
				() => this.#same((layer) => layer.maxHeight ?? 0) === undefined,
			),
			this.#number(
				"Min size",
				{ min: 0 },
				() => this.#same((layer) => layer.minSize ?? 0) ?? 0,
				(value) =>
					this.#each((layer) => {
						if (value >= 1) layer.minSize = value;
						else delete layer.minSize;
					}),
				() => this.#same((layer) => layer.minSize ?? 0) === undefined,
			),
			this.#number(
				"Line height",
				{ min: 0.1 },
				() => this.#same((layer) => layer.lineHeight) ?? 1,
				(value) =>
					this.#each((layer) => {
						layer.lineHeight = value;
					}),
				() => this.#same((layer) => layer.lineHeight) === undefined,
			),
			this.#kerning(
				() => this.#same((layer) => layer.letterSpacing ?? 0) ?? 0,
				(value) =>
					this.#each((layer) => {
						if (value) layer.letterSpacing = value;
						else delete layer.letterSpacing;
					}),
				() => this.#same((layer) => layer.letterSpacing ?? 0) === undefined,
			),
			this.#color(
				"Color",
				() => this.#texts()[0]?.color ?? "#000000",
				(value) =>
					this.#each((layer) => {
						layer.color = value;
					}),
				() => this.#same((layer) => layer.color) === undefined,
			),
			this.#textAlign(
				() => this.#same((layer) => layer.align),
				(value) =>
					this.#each((layer) => {
						layer.align = value;
					}),
			),
			this.#typeStyles(),
			group(...placement),
			this.#toggle(
				"Uppercase",
				() => this.#texts().every((layer) => layer.uppercase),
				() => {
					const enable = !this.#texts().every((layer) => layer.uppercase);
					this.#each((layer) => {
						if (enable) layer.uppercase = true;
						else delete layer.uppercase;
					});
					this.#edited();
				},
			),
			this.#toggle(
				"Grow upward",
				() => this.#texts().every((layer) => layer.growUp),
				() => {
					const enable = turnOn(this.#texts().every((layer) => layer.growUp));
					for (const layer of this.#texts()) {
						if (Boolean(layer.growUp) === enable) continue;
						this.dispatchEvent(new CustomEvent("grow-up", { detail: layer }));
					}
				},
			),
			this.#toggle(
				"Fade behind text",
				() => this.#texts().every((layer) => layer.fade),
				() => {
					const enable = !this.#texts().every((layer) => layer.fade);
					this.#each((layer) => {
						if (enable) {
							if (!layer.fade) layer.fade = { color: "#000000", extra: 60 };
						} else delete layer.fade;
					});
					this.#edited();
				},
			),
			this.#fadeFieldsShared(),
		);
	}

	#fontShared(): HTMLElement {
		const opener = document.createElement("button");
		opener.type = "button";
		const show = () => {
			const font = this.#same((layer) => layer.font);
			opener.textContent = font ?? "Mixed";
			opener.ariaLabel = font
				? `Choose a font. Current font: ${font}`
				: "Choose a font. Selected layers use different fonts";
		};
		show();
		opener.addEventListener("click", () => {
			const layers = this.#texts();
			const layer = layers[0];
			if (!layer) return;
			this.dispatchEvent(new CustomEvent("choose-font"));
			this.#browser.open(
				layer.text,
				this.#same((item) => item.font) ?? layer.font,
				this.#same((item) => item.weight) ?? layer.weight,
			);
		});
		this.#syncs.push(() => {
			show();
			const layer = this.#texts()[0];
			if (!layer) return;
			this.#browser.follow(
				layer.text,
				this.#same((item) => item.font) ?? layer.font,
				this.#same((item) => item.weight) ?? layer.weight,
			);
		});
		return labelled("Font", opener);
	}

	#fadeFieldsShared(): HTMLElement {
		const fading = () => this.#texts().filter((layer) => layer.fade);
		const fields = group(
			this.#color(
				"Fade color",
				() => fading()[0]?.fade?.color ?? "#000000",
				(value) => {
					for (const layer of fading()) layer.fade!.color = value;
				},
				() => new Set(fading().map((layer) => layer.fade!.color)).size > 1,
			),
			this.#number(
				"Extra height",
				{ min: 0 },
				() => {
					const extras = fading().map((layer) => layer.fade!.extra);
					return extras.length && extras.every((extra) => extra === extras[0])
						? extras[0]
						: 0;
				},
				(value) => {
					for (const layer of fading()) layer.fade!.extra = value;
				},
				() => new Set(fading().map((layer) => layer.fade!.extra)).size > 1,
			),
		);
		this.#syncs.push(() => {
			fields.hidden = fading().length === 0;
		});
		return fields;
	}

	#isLocked(lock: Lock): boolean {
		return (
			this.#selected.length > 0 &&
			this.#selected.every((layer) => layer.kind !== "group" && layer[lock])
		);
	}

	#showLocks(): void {
		for (const [lock, element] of this.#locks)
			element.ariaPressed = String(this.#isLocked(lock));
		for (const [edge, element] of this.#edges)
			element.disabled = this.#isLocked(
				edge === "Left" || edge === "Right" ? "lockCenterX" : "lockCenterY",
			);
	}

	#toggleLock(lock: Lock): void {
		const isLocked = this.#isLocked(lock);
		for (const layer of this.#selected) {
			if (layer.kind === "group") continue;
			if (isLocked) delete layer[lock];
			else layer[lock] = true;
		}
		this.#edited();
	}

	focusText(): void {
		this.#text?.select();
	}

	pickForWords(color: string): boolean {
		return this.#shown?.kind === "text" && Boolean(this.#colors?.pick(color));
	}

	markWords(
		start: number,
		end: number,
		readBox?: () => WordBox | undefined,
	): void {
		this.#colors?.mark(start, end, readBox);
	}

	isTyping(): boolean {
		return this.#text !== undefined && this.#root.activeElement === this.#text;
	}

	keepTyping(): void {
		this.#text?.focus();
		this.#text?.setSelectionRange(
			this.#text.value.length,
			this.#text.value.length,
		);
	}

	#refresh(): void {
		for (const sync of this.#syncs) sync();
	}

	#edited(): void {
		this.#refresh();
		this.dispatchEvent(new CustomEvent("edit"));
	}

	clock(id: string, time: number): void {
		const layer = this.#shown;
		if (!layer || layer.kind !== "rive" || layer.id !== id) return;
		this.#clockTime = time;
		this.#refresh();
	}

	#build(form: HTMLFormElement, layer: Layer): void {
		this.#shown = layer;
		this.#clockTime = undefined;
		this.#syncs = [];
		this.#text = undefined;
		this.#colors = undefined;
		const heading = document.createElement("h2");
		heading.textContent = headings[layer.kind];
		if (layer.kind === "group") {
			form.replaceChildren(
				heading,
				...this.#groupFields(layer),
				this.#description(layer),
			);
			return;
		}
		const isChild = this.isChild(layer);
		const placement = [
			this.#position(
				"X",
				() =>
					Boolean(
						layer.lockCenterX || (layer.kind === "image" && layer.fullWidth),
					),
				() => layer.x,
				(value) => {
					layer.x = value;
				},
			),
			this.#position(
				"Y",
				() =>
					Boolean(
						layer.lockCenterY || (layer.kind === "image" && layer.fullHeight),
					),
				() => layer.y,
				(value) => {
					layer.y = value;
				},
			),
		];
		if (isChild) placement.length = 0;
		if (layer.kind !== "line") {
			placement.push(
				this.#position(
					"Width",
					() => layer.kind === "image" && Boolean(layer.fullWidth),
					() => layer.width ?? this.widthOf(layer),
					(value) => {
						layer.width = value;
					},
					1,
				),
				layer.kind === "gradient"
					? this.#number(
							"Height",
							{ min: 1 },
							() => layer.height,
							(value) => {
								layer.height = value;
							},
						)
					: this.#number(
							"Rotation",
							{},
							() => layer.rotation,
							(value) => {
								layer.rotation = value;
							},
						),
			);
		}
		if (layer.kind === "box")
			placement.push(
				this.#number(
					"Height",
					{ min: 1 },
					() => layer.height,
					(value) => {
						layer.height = value;
					},
				),
			);
		form.replaceChildren(
			heading,
			...this.#fields(layer, [group(...placement)]),
			this.#description(layer),
		);
	}

	#gradient(layer: GradientLayer): HTMLElement {
		const editor = document.createElement("gradient-editor") as GradientEditor;
		editor.addEventListener("edit", () => this.#edited());
		this.#syncs.push(() =>
			editor.show(layer.gradient, this.#boxSize(layer, layer.height)),
		);
		return editor;
	}

	#fields(
		layer: Exclude<Layer, GroupLayer>,
		placement: HTMLElement[],
	): HTMLElement[] {
		switch (layer.kind) {
			case "text":
				return this.#textFields(layer, placement);
			case "image":
				return this.#imageFields(layer, placement);
			case "rive":
				return this.#riveFields(layer, placement);
			case "gradient":
				return [...placement, this.#gradient(layer)];
			case "line":
				return this.#lineFields(layer, placement);
			case "box":
				return this.#boxFields(layer, placement);
			case "icon":
				return [
					this.#iconColor(layer),
					...(layer.source === "lucide" ? [this.#strokeWidth(layer)] : []),
					...placement,
					this.#placeholder(layer),
				];
		}
	}

	#iconColor(layer: IconLayer): HTMLElement {
		const label = this.#color(
			"Color",
			() => layer.color ?? "#000000",
			(value) => {
				layer.color = value;
			},
		);
		this.#syncs.push(() => {
			label.hidden = !this.colorableOf(layer);
		});
		return label;
	}

	#strokeWidth(layer: IconLayer): HTMLElement {
		return this.#number(
			"Stroke width",
			{ min: 0.5, max: 3 },
			() => layer.strokeWidth ?? 2,
			(value) => {
				if (value === 2) delete layer.strokeWidth;
				else layer.strokeWidth = value;
			},
		);
	}

	#boxSize(layer: Layer & { width?: number }, height: number) {
		return { width: layer.width ?? this.widthOf(layer), height };
	}

	#refit(layer: LineLayer): void {
		const isChild = this.isChild(layer);
		const placed = isChild ? { ...layer, x: 0, y: 0 } : layer;
		const { start, end, middle } = pointsOf(placed);
		placeLine(placed, start, end, middle);
		if (!isChild) return;
		const { x, y, ...shape } = placed;
		Object.assign(layer, shape);
		if (!shape.points) delete layer.points;
	}

	#lineFields(layer: LineLayer, placement: HTMLElement[]): HTMLElement[] {
		const fill = this.#fillColors(layer);
		return [
			this.#select(
				"Brush",
				[
					["flat", "Flat"],
					["marker", "Marker"],
					["brush", "Brush"],
					["ink", "Ink"],
					["chalk", "Chalk"],
				],
				() => layer.brush,
				(value) => {
					layer.brush = value as LineLayer["brush"];
				},
			),
			this.#select(
				"Fill",
				[
					["solid", "Solid"],
					["linear", "Linear gradient"],
					["radial", "Radial gradient"],
				],
				() => layer.fill.kind,
				(value) => {
					const kind = value as LineLayer["fill"]["kind"];
					if (kind === layer.fill.kind) return;
					const along = angleOf({
						start: { x: layer.ax, y: layer.ay },
						end: { x: layer.bx, y: layer.by },
					});
					layer.fill = withFill(layer.fill, kind, along);
					this.#build(find<HTMLFormElement>(this.#root, "form"), layer);
				},
			),
			fill,
			this.#number(
				"Thickness",
				{ min: 1 },
				() => layer.thickness,
				(value) => {
					layer.thickness = value;
					this.#refit(layer);
				},
			),
			this.#number(
				"Roughness",
				{ min: 0, max: 1, step: 0.01 },
				() => layer.roughness,
				(value) => {
					layer.roughness = Math.min(1, Math.max(0, value));
					this.#refit(layer);
				},
			),
			button("Shuffle", "Draw a new stroke", () => {
				layer.seed = newSeed();
				this.#edited();
			}),
			...placement,
		];
	}

	#fillColors(layer: LineLayer | BoxLayer): HTMLElement {
		if (layer.fill?.kind === "solid")
			return this.#color(
				"Color",
				() => (layer.fill?.kind === "solid" ? layer.fill.color : "#1d2b36"),
				(value) => {
					if (layer.fill?.kind === "solid") layer.fill.color = value;
				},
			);
		const editor = document.createElement("gradient-editor") as GradientEditor;
		editor.addEventListener("edit", () => this.#edited());
		this.#syncs.push(() => {
			if (!layer.fill || layer.fill.kind === "solid") return;
			editor.show(layer.fill, this.#boxSize(layer, layer.height));
		});
		return editor;
	}

	#boxFields(layer: BoxLayer, placement: HTMLElement[]): HTMLElement[] {
		return [
			this.#select(
				"Fill",
				[
					["none", "None"],
					["solid", "Solid"],
					["linear", "Linear gradient"],
					["radial", "Radial gradient"],
				],
				() => layer.fill?.kind ?? "none",
				(value) => {
					const kind = value as NonNullable<BoxLayer["fill"]>["kind"] | "none";
					if (kind === (layer.fill?.kind ?? "none")) return;
					if (kind === "none") delete layer.fill;
					else layer.fill = withFill(layer.fill, kind, 135);
					this.#build(find<HTMLFormElement>(this.#root, "form"), layer);
				},
			),
			...(layer.fill ? [this.#fillColors(layer)] : []),
			this.#toggle(
				"Stroke",
				() => Boolean(layer.stroke),
				() => {
					if (layer.stroke) delete layer.stroke;
					else layer.stroke = { color: "#1d2b36", width: 4 };
					this.#edited();
				},
			),
			this.#strokeFields(layer),
			...this.#effects(layer),
			...placement,
		];
	}

	#strokeFields(layer: BoxLayer): HTMLElement {
		const fields = group(
			this.#color(
				"Stroke color",
				() => layer.stroke?.color ?? "#1d2b36",
				(value) => {
					if (layer.stroke) layer.stroke.color = value;
				},
			),
			this.#number(
				"Stroke width",
				{ min: 1 },
				() => layer.stroke?.width ?? 4,
				(value) => {
					if (layer.stroke) layer.stroke.width = value;
				},
			),
		);
		this.#syncs.push(() => {
			fields.hidden = !layer.stroke;
		});
		return fields;
	}

	#effects(layer: ImageLayer | BoxLayer): HTMLElement[] {
		return [
			...this.#corners(layer),
			this.#number(
				"Opacity %",
				{ min: 0, max: 100 },
				() => (layer.opacity ?? 1) * 100,
				(value) => {
					if (value < 100) layer.opacity = value / 100;
					else delete layer.opacity;
				},
			),
			this.#toggle(
				"Shadow",
				() => Boolean(layer.shadow),
				() => {
					if (layer.shadow) delete layer.shadow;
					else
						layer.shadow = {
							x: 0,
							y: 12,
							blur: 32,
							color: "#000000",
							opacity: 0.3,
						};
					this.#edited();
				},
			),
			this.#shadowFields(layer),
		];
	}

	#corners(layer: ImageLayer | BoxLayer): HTMLElement[] {
		const all = this.#position(
			"Corner radius",
			() => Boolean(layer.radii),
			() => layer.radius ?? 0,
			(value) => {
				if (value) layer.radius = value;
				else delete layer.radius;
			},
			0,
		);
		const separate = this.#toggle(
			"Separate corners",
			() => Boolean(layer.radii),
			() => {
				if (layer.radii) delete layer.radii;
				else layer.radii = Array<number>(4).fill(layer.radius ?? 0);
				this.#edited();
			},
		);
		const fields = group(
			...(
				[
					["Top left", 0],
					["Top right", 1],
					["Bottom left", 3],
					["Bottom right", 2],
				] as const
			).map(([text, at]) =>
				this.#number(
					text,
					{ min: 0 },
					() => layer.radii?.[at] ?? 0,
					(value) => {
						if (layer.radii) layer.radii[at] = value;
					},
				),
			),
		);
		this.#syncs.push(() => {
			fields.hidden = !layer.radii;
		});
		return [all, separate, fields];
	}

	#shadowFields(layer: ImageLayer | BoxLayer): HTMLElement {
		const number = (text: string, key: "x" | "y" | "blur", range: Attributes) =>
			this.#number(
				text,
				range,
				() => layer.shadow?.[key] ?? 0,
				(value) => {
					if (layer.shadow) layer.shadow[key] = value;
				},
			);
		const fields = group(
			number("Shadow X", "x", {}),
			number("Shadow Y", "y", {}),
			number("Shadow blur", "blur", { min: 0 }),
			this.#number(
				"Shadow opacity %",
				{ min: 0, max: 100 },
				() => (layer.shadow?.opacity ?? 0) * 100,
				(value) => {
					if (layer.shadow) layer.shadow.opacity = value / 100;
				},
			),
			this.#color(
				"Shadow color",
				() => layer.shadow?.color ?? "#000000",
				(value) => {
					if (layer.shadow) layer.shadow.color = value;
				},
			),
		);
		this.#syncs.push(() => {
			fields.hidden = !layer.shadow;
		});
		return fields;
	}

	#groupFields(layer: GroupLayer): HTMLElement[] {
		const isChild = this.isChild(layer);
		const isVertical = layer.direction === "vertical";
		const isOverlay = layer.direction === "overlay";
		const rebuild = () =>
			this.#build(find<HTMLFormElement>(this.#root, "form"), layer);
		const position = isChild
			? []
			: (["x", "y"] as const).map((key) =>
					this.#number(
						key.toUpperCase(),
						{},
						() => layer[key],
						(value) => {
							layer[key] = value;
						},
					),
				);
		return [
			this.#select(
				"Direction",
				[
					["vertical", "Vertical"],
					["horizontal", "Horizontal"],
					["overlay", "Overlay"],
				],
				() => layer.direction,
				(value) => {
					if (value === layer.direction) return;
					layer.direction = value as GroupLayer["direction"];
					if (layer.direction !== "overlay") {
						layer.gap ??= 0;
						layer.align ??= "center";
					}
					if (layer.direction === "horizontal") this.#shareWidth(layer);
					rebuild();
				},
			),
			this.#select(
				isOverlay ? "Align horizontally" : "Align",
				[
					["start", isVertical || isOverlay ? "Left" : "Top"],
					["center", isVertical || isOverlay ? "Center" : "Middle"],
					["end", isVertical || isOverlay ? "Right" : "Bottom"],
				],
				() => layer.align ?? "center",
				(value) => {
					layer.align = value as GroupLayer["align"];
				},
			),
			isOverlay
				? this.#select(
						"Align vertically",
						[
							["start", "Top"],
							["center", "Middle"],
							["end", "Bottom"],
						],
						() => layer.alignY ?? "center",
						(value) => {
							layer.alignY = value as GroupLayer["alignY"];
						},
					)
				: this.#number(
						"Gap",
						{ min: 0 },
						() => layer.gap ?? 0,
						(value) => {
							layer.gap = value;
						},
					),
			group(
				...position,
				this.#number(
					"Width",
					{ min: 1 },
					() => layer.width ?? this.widthOf(layer),
					(value) => {
						layer.width = value;
					},
				),
			),
			...(isChild
				? []
				: [
						button("Ungroup", "Ungroup", () =>
							this.dispatchEvent(new CustomEvent("ungroup")),
						),
					]),
		];
	}

	#shareWidth(layer: GroupLayer): void {
		const { children, gap = 0 } = layer;
		const width = layer.width ?? this.widthOf(layer);
		const share = (width - gap * (children.length - 1)) / children.length;
		for (const child of children) child.width ??= Math.max(1, share);
	}

	#textFields(layer: TextLayer, placement: HTMLElement[]): HTMLElement[] {
		const text = document.createElement("textarea");
		text.required = true;
		this.#text = text;
		const colors = document.createElement("text-colors") as TextColors;
		this.#colors = colors;
		colors.watch(text);
		colors.addEventListener("edit", () => this.#edited());
		this.#syncs.push(() => colors.show(layer));
		return [
			this.#bind(
				"Text",
				text,
				() => layer.text,
				(value) => {
					const parts = followEdit(layer.parts, layer.text, value);
					layer.text = value;
					if (parts.length) layer.parts = parts;
					else delete layer.parts;
				},
			),
			colors,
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
				"Max height",
				{ min: 0 },
				() => layer.maxHeight ?? 0,
				(value) => {
					if (value >= 1) layer.maxHeight = value;
					else delete layer.maxHeight;
				},
			),
			this.#number(
				"Min size",
				{ min: 0 },
				() => layer.minSize ?? 0,
				(value) => {
					if (value >= 1) layer.minSize = value;
					else delete layer.minSize;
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
			this.#kerning(
				() => layer.letterSpacing ?? 0,
				(value) => {
					if (value) layer.letterSpacing = value;
					else delete layer.letterSpacing;
				},
			),
			...this.#textColor(layer),
			this.#textAlign(
				() => layer.align,
				(value) => {
					layer.align = value;
				},
			),
			this.#typeStyles(),
			...placement,
			this.#toggle(
				"Uppercase",
				() => Boolean(layer.uppercase),
				() => {
					if (layer.uppercase) delete layer.uppercase;
					else layer.uppercase = true;
					this.#edited();
				},
			),
			...(this.isChild(layer)
				? []
				: [
						this.#toggle(
							"Grow upward",
							() => Boolean(layer.growUp),
							() =>
								this.dispatchEvent(
									new CustomEvent("grow-up", { detail: layer }),
								),
						),
					]),
			this.#toggle(
				"Fade behind text",
				() => Boolean(layer.fade),
				() => {
					if (layer.fade) delete layer.fade;
					else layer.fade = { color: "#000000", extra: 60 };
					this.#edited();
				},
			),
			this.#fadeFields(layer),
			this.#placeholder(layer),
		];
	}

	#textColor(layer: TextLayer): HTMLElement[] {
		const select = this.#select(
			"Fill",
			[
				["solid", "Solid"],
				["linear", "Linear gradient"],
				["radial", "Radial gradient"],
			],
			() => layer.fill?.kind ?? "solid",
			(value) => {
				const kind = value as LineLayer["fill"]["kind"];
				if (kind === (layer.fill?.kind ?? "solid")) return;
				const next = withFill(
					layer.fill ?? { kind: "solid", color: layer.color },
					kind,
					135,
				);
				if (next.kind === "solid") delete layer.fill;
				else layer.fill = next;
				this.#build(find<HTMLFormElement>(this.#root, "form"), layer);
			},
		);
		if (!layer.fill)
			return [
				select,
				this.#color(
					"Color",
					() => layer.color,
					(value) => {
						layer.color = value;
					},
				),
			];
		const editor = document.createElement("gradient-editor") as GradientEditor;
		editor.addEventListener("edit", () => this.#edited());
		this.#syncs.push(() => {
			if (!layer.fill) return;
			editor.show(layer.fill, {
				width: layer.width ?? this.widthOf(layer),
				height: this.heightOf(layer),
			});
		});
		return [select, editor];
	}

	#fadeFields(layer: TextLayer): HTMLElement {
		const fields = group(
			this.#color(
				"Fade color",
				() => layer.fade?.color ?? "#000000",
				(value) => {
					if (layer.fade) layer.fade.color = value;
				},
			),
			this.#number(
				"Extra height",
				{ min: 0 },
				() => layer.fade?.extra ?? 60,
				(value) => {
					if (layer.fade) layer.fade.extra = value;
				},
			),
		);
		this.#syncs.push(() => {
			fields.hidden = !layer.fade;
		});
		return fields;
	}

	#toggle(
		text: string,
		get: () => boolean,
		flip: () => void,
	): HTMLButtonElement {
		const element = button(text, text, flip);
		this.#syncs.push(() => {
			element.ariaPressed = String(get());
		});
		return element;
	}

	#riveFields(layer: RiveLayer, placement: HTMLElement[]): HTMLElement[] {
		const play = button("Play", "Play", () =>
			this.dispatchEvent(new CustomEvent("playback", { detail: layer })),
		);
		const repeat = this.#toggle(
			"Repeat",
			() => layer.repeat,
			() => {
				layer.repeat = !layer.repeat;
				this.#edited();
			},
		);
		const frame = this.#number(
			"Frame",
			{ min: 0, step: 1 },
			() => {
				const { fps } = this.spanOf(layer);
				const time = this.playingOf(layer)
					? (this.#clockTime ?? layer.time)
					: layer.time;
				return playbackFrame(time, fps);
			},
			(value) => {
				const { fps, frames } = this.spanOf(layer);
				if (!(fps > 0)) return;
				const next = frames > 0 ? Math.min(Math.max(value, 0), frames) : value;
				layer.time = Math.round(frameTime(next, fps) * 1000) / 1000;
				this.#clockTime = undefined;
				this.dispatchEvent(new CustomEvent("seek", { detail: layer }));
			},
		);
		this.#syncs.push(() => {
			const playing = this.playingOf(layer);
			const label = playing ? "Pause" : "Play";
			play.textContent = label;
			play.ariaLabel = label;
			play.title = label;
			play.ariaPressed = String(playing);
			const input = find<HTMLInputElement>(frame, "input");
			const max = this.spanOf(layer).frames;
			input.max = max > 0 ? String(max) : "";
			input.title = "Pause on this frame";
		});
		const values = this.#riveValues(layer);
		return [
			...this.#riveChoices(layer, values.show),
			group(play, repeat),
			frame,
			...placement,
			this.#number(
				"Height",
				{ min: 1 },
				() => layer.height,
				(value) => {
					layer.height = value;
				},
			),
			group(
				this.#select(
					"Fit",
					fits,
					() => layer.fit ?? "contain",
					(value) => {
						if (value === "contain") delete layer.fit;
						else layer.fit = value as RiveLayer["fit"];
					},
				),
				this.#select(
					"Alignment",
					alignments,
					() => layer.alignment ?? "center",
					(value) => {
						if (value === "center") delete layer.alignment;
						else layer.alignment = value as RiveLayer["alignment"];
					},
				),
			),
			values.element,
		];
	}

	#riveValues(layer: RiveLayer): {
		element: HTMLElement;
		show: (artboard: RiveArtboard | undefined) => void;
	} {
		const element = document.createElement("section");
		element.ariaLabel = "Animation values";
		element.hidden = true;
		const heading = document.createElement("h3");
		heading.textContent = "Values in the animation";
		const list = document.createElement("ul");
		element.append(heading, list);
		let listed: RiveArtboard | undefined;
		let syncs: (() => void)[] = [];
		this.#syncs.push(() => {
			for (const sync of syncs) sync();
		});
		const show = (artboard: RiveArtboard | undefined) => {
			if (artboard === listed) return;
			listed = artboard;
			const rows = (artboard ? riveFieldsOf(artboard) : []).map((field) =>
				this.#riveValue(layer, field),
			);
			syncs = rows.map(({ sync }) => sync);
			list.replaceChildren(...rows.map(({ item }) => item));
			element.hidden = !rows.length;
			for (const sync of syncs) sync();
		};
		return { element, show };
	}

	#riveValue(
		layer: RiveLayer,
		field: RiveField,
	): { item: HTMLLIElement; sync: () => void } {
		const { target, name, kind, own } = field;
		const control =
			kind === "text" && String(own).includes("\n")
				? document.createElement("textarea")
				: document.createElement("input");
		if (control instanceof HTMLInputElement) {
			control.type = kind === "boolean" ? "checkbox" : kind;
			if (kind === "number") control.step = "any";
			if (kind === "color") control.setAttribute("list", "palette");
		}
		const entry = () =>
			layer.values?.filter((value) => isFor(value, field)).pop() as
				| (Record<string, unknown> & RiveValue)
				| undefined;
		const put = (value: unknown) => {
			const held = entry();
			const next = {
				...(held && "placeholder" in held && { placeholder: held.placeholder }),
				[target]: name,
				[kind]: value,
			} as RiveValue;
			const values = layer.values ?? [];
			const at = values.findIndex((other) => isFor(other, field));
			const others = values.filter((other) => !isFor(other, field));
			others.splice(at < 0 ? others.length : at, 0, next);
			layer.values = others;
		};
		const reset = button("↺", `Use the file's value for ${name}`, () => {
			const held = entry();
			if (held && "placeholder" in held && held.placeholder) put(own ?? "");
			else {
				const others = layer.values?.filter((other) => !isFor(other, field));
				if (others?.length) layer.values = others;
				else delete layer.values;
			}
			this.#edited();
		});
		control.addEventListener("input", () => {
			if (kind === "boolean") put((control as HTMLInputElement).checked);
			else if (kind !== "number") put(control.value);
			else if (control.validity.valid && control.value !== "")
				put(Number(control.value));
			else return;
			this.#edited();
		});
		const sync = () => {
			const held = entry();
			const value = held && kind in held ? held[kind] : own;
			reset.disabled = !held || Boolean("placeholder" in held && value === own);
			if (this.#root.activeElement === control) return;
			if (kind === "boolean")
				(control as HTMLInputElement).checked = Boolean(value);
			else control.value = String(value ?? (kind === "color" ? "#000000" : ""));
		};
		const item = document.createElement("li");
		item.append(labelled(name, control), reset);
		return { item, sync };
	}

	#riveChoices(
		layer: RiveLayer,
		listValues: (artboard: RiveArtboard | undefined) => void,
	): HTMLElement[] {
		const artboard = document.createElement("select");
		const animation = document.createElement("select");
		artboard.name = "artboard";
		animation.name = "animation";
		let artboards: RiveArtboard[] = [];
		let listed: RiveArtboard | undefined;
		const choose = (board: string, name: string) => {
			this.dispatchEvent(new CustomEvent("seek", { detail: layer }));
			const next = artboards.find(({ name }) => name === board);
			if (board !== layer.artboard && next && layer.values) {
				const fields = riveFieldsOf(next);
				const kept = layer.values.filter((value) =>
					fields.some((field) => isFor(value, field) && field.kind in value),
				);
				if (kept.length) layer.values = kept;
				else delete layer.values;
			}
			layer.artboard = board;
			layer.animation = name;
			layer.time = 0;
			this.#clockTime = undefined;
			this.#edited();
		};
		artboard.addEventListener("input", () => {
			const next = artboards.find(({ name }) => name === artboard.value);
			const first = next?.animations[0];
			if (next && first) choose(next.name, first.name);
		});
		animation.addEventListener("input", () =>
			choose(layer.artboard, animation.value),
		);
		const sync = () => {
			const current = artboards.find(({ name }) => name === layer.artboard);
			if (current !== listed) {
				listed = current;
				const groups = (
					[
						["Timelines", "linear"],
						["State machines", "stateMachine"],
					] as const
				).flatMap(([label, kind]) => {
					const names =
						current?.animations.filter((item) => item.kind === kind) ?? [];
					if (!names.length) return [];
					const options = document.createElement("optgroup");
					options.label = label;
					options.append(...names.map(({ name }) => new Option(name)));
					return [options];
				});
				animation.replaceChildren(...groups);
			}
			listValues(current);
			if (!artboards.length) return;
			artboard.value = layer.artboard;
			animation.value = layer.animation;
		};
		this.#syncs.push(sync);
		void this.artboardsOf(layer).then((found) => {
			artboards = found;
			artboard.replaceChildren(
				...found.map(({ name, animations }) => {
					const option = new Option(name);
					option.disabled = !animations.length;
					return option;
				}),
			);
			sync();
		});
		return [labelled("Artboard", artboard), labelled("Animation", animation)];
	}

	#imageFields(layer: ImageLayer, placement: HTMLElement[]): HTMLElement[] {
		return [
			this.#number(
				"Blur",
				{ min: 0 },
				() => layer.blur,
				(value) => {
					layer.blur = value;
				},
			),
			this.#select(
				"Fit in box",
				[
					["cover", "Cover"],
					["contain", "Contain"],
				],
				() => layer.fit ?? "cover",
				(value) => {
					layer.fit = value as ImageLayer["fit"];
				},
			),
			this.#focalPoint(layer),
			...this.#effects(layer),
			...placement,
			this.#position(
				"Height",
				() => Boolean(layer.fullHeight),
				() => layer.height ?? this.heightOf(layer),
				(value) => {
					layer.height = value;
				},
				1,
			),
			group(
				...(this.isChild(layer)
					? []
					: (["fullWidth", "fullHeight"] as const)
				).map((key) =>
					this.#toggle(
						key === "fullWidth" ? "Full width" : "Full height",
						() => Boolean(layer[key]),
						() => {
							if (layer[key]) delete layer[key];
							else layer[key] = true;
							this.#edited();
						},
					),
				),
			),
			this.#placeholder(layer),
		];
	}

	#focalPoint(layer: ImageLayer): HTMLElement {
		const picker = document.createElement("focal-point") as FocalPoint;
		picker.addEventListener("edit", () => this.#edited());
		this.#syncs.push(() =>
			picker.show(
				layer,
				this.sourceOf(layer),
				layer.height ?? this.heightOf(layer),
				layer.width ?? this.widthOf(layer),
			),
		);
		return picker;
	}

	showFonts(names: string[]): void {
		this.#browser.setNames(names);
	}

	showStyles(styles: TypeStyle[]): void {
		this.#styles = styles;
		this.#renderStyles();
	}

	showBrand(brand?: { name: string; typeStyles: TypeStyle[] }): void {
		this.#brand = brand;
		this.#renderStyles();
	}

	#stylesOf(isBrand: boolean): TypeStyle[] {
		return isBrand ? (this.#brand?.typeStyles ?? []) : this.#styles;
	}

	#changeStyles(isBrand: boolean, styles: TypeStyle[]): void {
		if (!isBrand) this.#styles = styles;
		else if (this.#brand) this.#brand = { ...this.#brand, typeStyles: styles };
		this.#renderStyles();
		this.dispatchEvent(
			new CustomEvent(isBrand ? "brand-styles" : "type-styles", {
				detail: styles,
			}),
		);
	}

	#currentStyle(): Omit<TypeStyle, "name"> | undefined {
		const font = this.#same((layer) => layer.font);
		const weight = this.#same((layer) => layer.weight);
		const size = this.#same((layer) => layer.size);
		const lineHeight = this.#same((layer) => layer.lineHeight);
		const color = this.#same((layer) => layer.color);
		const align = this.#same((layer) => layer.align);
		const letterSpacing = this.#same((layer) => layer.letterSpacing ?? 0);
		if (
			font === undefined ||
			weight === undefined ||
			size === undefined ||
			lineHeight === undefined ||
			color === undefined ||
			align === undefined ||
			letterSpacing === undefined
		)
			return undefined;
		const style = { font, weight, size, lineHeight, color, align };
		return letterSpacing ? { ...style, letterSpacing } : style;
	}

	#applyStyle(style: TypeStyle): void {
		this.#each((layer) => {
			layer.font = style.font;
			layer.weight = style.weight;
			layer.size = style.size;
			layer.lineHeight = style.lineHeight;
			layer.color = style.color;
			layer.align = style.align;
			if (style.letterSpacing) layer.letterSpacing = style.letterSpacing;
			else delete layer.letterSpacing;
		});
		this.#edited();
	}

	#renderStyles(): void {
		for (const { isBrand, heading, empty, list } of this.#styleSets) {
			const styles = this.#stylesOf(isBrand);
			const isUsed = !isBrand || Boolean(this.#brand);
			heading.textContent = isBrand ? (this.#brand?.name ?? "") : "Shared";
			heading.hidden = !this.#brand;
			empty.hidden = !isUsed || styles.length > 0;
			list.hidden = !isUsed;
			list.replaceChildren(
				...styles.map((style, index) => {
					const chip = document.createElement("span");
					chip.style.background = style.color;
					const name = document.createElement("span");
					name.textContent = style.name;
					const apply = button("", `Apply ${style.name}`, () =>
						this.#applyStyle(style),
					);
					apply.append(chip, name);
					const item = document.createElement("li");
					item.append(
						apply,
						button("✕", `Remove ${style.name}`, () =>
							this.#changeStyles(
								isBrand,
								this.#stylesOf(isBrand).filter((_, at) => at !== index),
							),
						),
					);
					return item;
				}),
			);
		}
	}

	#typeStyles(): HTMLElement {
		const section = document.createElement("section");
		const heading = document.createElement("h3");
		heading.textContent = "Type styles";
		this.#styleSets = [true, false].map((isBrand) => {
			const empty = document.createElement("p");
			empty.textContent = "No saved type styles yet.";
			return {
				isBrand,
				heading: document.createElement("h4"),
				empty,
				list: document.createElement("ul"),
			};
		});
		const name = document.createElement("input");
		name.placeholder = "Name";
		name.ariaLabel = "Type style name";
		name.autocomplete = "off";
		const save = button("Save", "Save the current type style", () => {
			const label = name.value.trim();
			const style = this.#currentStyle();
			if (!label || !style) return;
			name.value = "";
			const isBrand = Boolean(this.#brand);
			this.#changeStyles(isBrand, [
				...this.#stylesOf(isBrand),
				{ ...style, name: label },
			]);
		});
		this.#syncs.push(() => {
			const ready = this.#currentStyle() !== undefined;
			save.disabled = !ready;
			save.title = ready
				? "Save the current type style"
				: "Selected text uses different styles";
		});
		section.append(
			heading,
			...this.#styleSets.flatMap(({ heading, empty, list }) => [
				heading,
				empty,
				list,
			]),
			group(name, save),
		);
		this.#renderStyles();
		return section;
	}

	#font(layer: TextLayer): HTMLElement {
		const opener = document.createElement("button");
		opener.type = "button";
		const show = () => {
			opener.textContent = layer.font;
			opener.ariaLabel = `Choose a font. Current font: ${layer.font}`;
		};
		show();
		opener.addEventListener("click", () => {
			this.dispatchEvent(new CustomEvent("choose-font"));
			this.#browser.open(layer.text, layer.font, layer.weight);
		});
		this.#syncs.push(() => {
			show();
			this.#browser.follow(layer.text, layer.font, layer.weight);
		});
		return labelled("Font", opener);
	}

	#description(layer: Layer): HTMLElement {
		return this.#bind(
			"Description",
			document.createElement("textarea"),
			() => layer.description ?? "",
			(value) => {
				if (value) layer.description = value;
				else delete layer.description;
			},
		);
	}

	#placeholder(layer: TextLayer | ImageLayer | IconLayer): HTMLElement {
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

	#watch(
		control: Control,
		get: () => string | number,
		set: (value: string) => void,
		mixed?: () => boolean,
	): void {
		control.addEventListener("input", () => {
			if (!control.validity.valid || control.value === "") return;
			set(control.value);
			this.#edited();
		});
		this.#syncs.push(() => {
			if (this.#root.activeElement === control) return;
			const differs = mixed?.() ?? false;
			control.dataset.mixed = String(differs);
			control.title = differs ? "Mixed" : "";
			if (control instanceof HTMLSelectElement) {
				control.value = differs ? "" : String(get());
				return;
			}
			if (differs && control.type !== "color") {
				control.value = "";
				control.placeholder = "Mixed";
				return;
			}
			control.placeholder = "";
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
		mixed?: () => boolean,
	): HTMLLabelElement {
		this.#watch(control, get, set, mixed);
		return labelled(text, control);
	}

	#kerning(
		get: () => number,
		set: (value: number) => void,
		mixed?: () => boolean,
	): HTMLLabelElement {
		const input = document.createElement("input");
		input.type = "number";
		input.required = true;
		input.step = "any";
		let fine = false;
		let from = 0;
		const release = () => {
			fine = false;
			window.removeEventListener("pointerup", release, true);
		};
		input.addEventListener("pointerdown", (event) => {
			release();
			const box = input.getBoundingClientRect();
			from = Number(input.value);
			if (!Number.isFinite(from)) from = 0;
			fine = event.altKey && event.clientX >= box.right - 18;
			if (fine) window.addEventListener("pointerup", release, true);
		});
		input.addEventListener("input", () => {
			if (!fine) return;
			const now = Number(input.value);
			if (!Number.isFinite(now)) return;
			const delta = now - from;
			if (Math.abs(Math.abs(delta) - 1) > 1e-6) {
				from = now;
				return;
			}
			const next = stepBy(from, delta > 0 ? 0.1 : -0.1);
			from = next;
			input.value = String(next);
		});
		input.addEventListener("keydown", (event) => {
			if (!event.altKey || event.metaKey || event.ctrlKey) return;
			const delta =
				event.key === "ArrowUp" ? 0.1 : event.key === "ArrowDown" ? -0.1 : 0;
			if (!delta) return;
			event.preventDefault();
			const current = Number(input.value);
			const next = stepBy(Number.isFinite(current) ? current : 0, delta);
			from = next;
			input.value = String(next);
			input.dispatchEvent(new Event("input", { bubbles: true }));
		});
		return this.#bind(
			"Kerning",
			input,
			get,
			(value) => set(Number(value)),
			mixed,
		);
	}

	#number(
		text: string,
		{ min, max, step = "any" }: Attributes,
		get: () => number,
		set: (value: number) => void,
		mixed?: () => boolean,
	): HTMLLabelElement {
		const input = document.createElement("input");
		input.type = "number";
		input.required = true;
		input.step = String(step);
		if (min !== undefined) input.min = String(min);
		if (max !== undefined) input.max = String(max);
		return this.#bind(text, input, get, (value) => set(Number(value)), mixed);
	}

	#position(
		text: string,
		isLocked: () => boolean,
		get: () => number,
		set: (value: number) => void,
		min?: number,
		mixed?: () => boolean,
	): HTMLLabelElement {
		const label = this.#number(text, { min }, get, set, mixed);
		this.#syncs.push(() => {
			find<HTMLInputElement>(label, "input").disabled = isLocked();
		});
		return label;
	}

	#color(
		text: string,
		get: () => string,
		set: (value: string) => void,
		mixed?: () => boolean,
	): HTMLLabelElement {
		const input = document.createElement("input");
		input.type = "color";
		return this.#bind(text, input, get, set, mixed);
	}

	#textAlign(
		get: () => string | undefined,
		set: (value: TextLayer["align"]) => void,
	): HTMLFieldSetElement {
		const fieldset = document.createElement("fieldset");
		const legend = document.createElement("legend");
		legend.textContent = "Text align";
		const inputs = textAligns.map(([value, label, path]) => {
			const input = document.createElement("input");
			input.type = "radio";
			input.name = "text-align";
			input.value = value;
			input.ariaLabel = label;
			input.title = label;
			const choice = document.createElement("label");
			choice.title = label;
			choice.append(input, icon(path));
			input.addEventListener("change", () => {
				set(value);
				this.#edited();
			});
			fieldset.append(choice);
			return input;
		});
		fieldset.prepend(legend);
		this.#syncs.push(() => {
			const align = get();
			for (const input of inputs) input.checked = input.value === align;
		});
		return fieldset;
	}

	#select(
		text: string,
		options: [value: string, label: string][],
		get: () => string,
		set: (value: string) => void,
		mixed?: () => boolean,
	): HTMLLabelElement {
		const select = document.createElement("select");
		if (mixed) {
			const blank = new Option("Mixed", "");
			blank.disabled = true;
			blank.hidden = true;
			select.add(blank);
		}
		for (const [value, label] of options) select.add(new Option(label, value));
		return this.#bind(text, select, get, set, mixed);
	}
}

customElements.define("layer-settings", LayerSettings);
