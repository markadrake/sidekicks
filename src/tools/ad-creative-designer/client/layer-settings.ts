import {
	type GradientLayer,
	type ImageLayer,
	type Layer,
	type RiveLayer,
	type TextLayer,
} from "./api.js";
import { button, find, icon, shadow } from "./element.js";
import type { FocalPoint } from "./focal-point.js";
import "./focal-point.js";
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
};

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
		<form></form>
		<datalist id="fonts"></datalist>`,
	);
	heightOf: (layer: Layer) => number = () => 0;
	sourceOf: (layer: ImageLayer) => string = () => "";
	playingOf: (layer: RiveLayer) => boolean = () => false;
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
	}

	show(selected: Layer[]): void {
		this.hidden = selected.length === 0;
		this.#selected = selected;
		find(this.#root, "nav").hidden = !this.#selected.length;
		this.#showLocks();
		const form = find<HTMLFormElement>(this.#root, "form");
		form.hidden = selected.length !== 1;
		const [layer] = selected;
		if (!layer || form.hidden) {
			this.#shown = undefined;
			return;
		}
		if (this.#shown !== layer) this.#build(form, layer);
		this.#refresh();
	}

	#isLocked(lock: Lock): boolean {
		return (
			this.#selected.length > 0 && this.#selected.every((layer) => layer[lock])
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
			this.#position(
				"Width",
				() => layer.kind === "image" && Boolean(layer.fullWidth),
				() => layer.width,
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
		];
		form.replaceChildren(
			heading,
			...this.#fields(layer, [group(...placement)]),
			this.#description(layer),
		);
	}

	#gradient(layer: GradientLayer): HTMLElement {
		const editor = document.createElement("gradient-editor") as GradientEditor;
		editor.addEventListener("edit", () => this.#edited());
		this.#syncs.push(() => editor.show(layer.gradient, layer));
		return editor;
	}

	#fields(layer: Layer, placement: HTMLElement[]): HTMLElement[] {
		switch (layer.kind) {
			case "text":
				return this.#textFields(layer, placement);
			case "image":
				return this.#imageFields(layer, placement);
			case "rive":
				return this.#riveFields(layer, placement);
			case "gradient":
				return [...placement, this.#gradient(layer)];
		}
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
				"Line height",
				{ min: 0.1 },
				() => layer.lineHeight,
				(value) => {
					layer.lineHeight = value;
				},
			),
			this.#kerning(layer),
			this.#color(
				"Color",
				() => layer.color,
				(value) => {
					layer.color = value;
				},
			),
			this.#textAlign(layer),
			...placement,
			this.#toggle(
				"Grow upward",
				() => Boolean(layer.growUp),
				() => this.dispatchEvent(new CustomEvent("grow-up", { detail: layer })),
			),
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
		return [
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
		];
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
				...(["fullWidth", "fullHeight"] as const).map((key) =>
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
			),
		);
		return picker;
	}

	showFonts(names: string[]): void {
		find(this.#root, "datalist").replaceChildren(
			...names.map((name) => new Option(name, name)),
		);
	}

	#font(layer: TextLayer): HTMLElement {
		const input = document.createElement("input");
		input.required = true;
		input.setAttribute("list", "fonts");
		input.addEventListener("focus", () =>
			this.dispatchEvent(new CustomEvent("choose-font")),
		);
		return this.#bind(
			"Font",
			input,
			() => layer.font,
			(value) => {
				layer.font = value;
			},
		);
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

	#kerning(layer: TextLayer): HTMLLabelElement {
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
			() => layer.letterSpacing ?? 0,
			(value) => {
				const number = Number(value);
				if (number) layer.letterSpacing = number;
				else delete layer.letterSpacing;
			},
		);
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

	#position(
		text: string,
		isLocked: () => boolean,
		get: () => number,
		set: (value: number) => void,
		min?: number,
	): HTMLLabelElement {
		const label = this.#number(text, { min }, get, set);
		this.#syncs.push(() => {
			find<HTMLInputElement>(label, "input").disabled = isLocked();
		});
		return label;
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

	#textAlign(layer: TextLayer): HTMLFieldSetElement {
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
				layer.align = value;
				this.#edited();
			});
			fieldset.append(choice);
			return input;
		});
		fieldset.prepend(legend);
		this.#syncs.push(() => {
			for (const input of inputs) input.checked = input.value === layer.align;
		});
		return fieldset;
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
}

customElements.define("layer-settings", LayerSettings);
